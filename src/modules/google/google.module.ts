import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Injectable,
  InternalServerErrorException,
  Logger,
  Module,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { createVerify, randomInt, randomUUID, X509Certificate } from 'node:crypto';
import { Repository } from 'typeorm';
import { RefreshToken, Role, User } from '../../entities/account.entity';
import { AuditService } from '../../common/common.module';
import { ClientInfo, ClientInfoType, Public, ResponseMessage } from '../../common/decorators';
import { hashPassword, randomToken, sha256 } from '../../common/security';
import { publicUser } from '../auth/auth.service';

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export class GoogleLoginDto {
  @IsString()
  @MinLength(100)
  @MaxLength(4096)
  idToken: string;
}

const b64 = (s: string) => Buffer.from(s, 'base64url');

@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);
  private certs: Record<string, string> = {};
  private certsExpire = 0;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(RefreshToken) private readonly refreshTokens: Repository<RefreshToken>,
    private readonly jwt: JwtService,
    private readonly cfg: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private get projectId() {
    return this.cfg.get<string>('FIREBASE_PROJECT_ID') || 'bulku-94d24';
  }

  private certsUrl() {
    const override = this.cfg.get<string>('GOOGLE_CERTS_URL');
    // override hanya untuk tes lokal; diabaikan di production
    if (override && process.env.NODE_ENV !== 'production') return override;
    return CERTS_URL;
  }

  private async getCerts(force = false) {
    if (!force && Date.now() < this.certsExpire && Object.keys(this.certs).length) return this.certs;
    const res = await fetch(this.certsUrl(), { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new InternalServerErrorException('Tidak bisa memeriksa token Google');
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
    this.certs = (await res.json()) as Record<string, string>;
    this.certsExpire = Date.now() + Math.min(maxAge, 86_400) * 1000;
    return this.certs;
  }

  /** Verifikasi ID token Firebase (RS256) tanpa library tambahan. */
  async verify(idToken: string) {
    const bad = () => new UnauthorizedException('Token Google tidak valid');
    const parts = idToken.split('.');
    if (parts.length !== 3) throw bad();
    let header: any, payload: any;
    try {
      header = JSON.parse(b64(parts[0]).toString());
      payload = JSON.parse(b64(parts[1]).toString());
    } catch {
      throw bad();
    }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw bad();

    let certs = await this.getCerts();
    if (!certs[header.kid]) certs = await this.getCerts(true); // kunci baru dirotasi
    const pem = certs[header.kid];
    if (!pem) throw bad();

    const v = createVerify('RSA-SHA256');
    v.update(`${parts[0]}.${parts[1]}`);
    const key = new X509Certificate(pem).publicKey;
    if (!v.verify(key, b64(parts[2]))) throw bad();

    const now = Math.floor(Date.now() / 1000);
    const pid = this.projectId;
    if (
      payload.aud !== pid ||
      payload.iss !== `https://securetoken.google.com/${pid}` ||
      typeof payload.sub !== 'string' || !payload.sub ||
      typeof payload.exp !== 'number' || payload.exp <= now ||
      typeof payload.iat !== 'number' || payload.iat > now + 300 ||
      typeof payload.auth_time !== 'number' || payload.auth_time > now + 300
    ) {
      throw bad();
    }
    if (payload.firebase?.sign_in_provider !== 'google.com') throw bad();
    if (typeof payload.email !== 'string' || payload.email_verified !== true) {
      throw new UnauthorizedException('Email Google belum terverifikasi');
    }
    return {
      email: payload.email.toLowerCase() as string,
      name: (typeof payload.name === 'string' && payload.name.trim()) || payload.email.split('@')[0],
    };
  }

  private async issueTokens(userId: string, client: ClientInfoType) {
    const accessToken = await this.jwt.signAsync({ sub: userId, typ: 'access' });
    const refreshToken = randomToken(32);
    const days = Number(this.cfg.get('REFRESH_TTL_DAYS') ?? 30);
    await this.refreshTokens.insert({
      userId,
      tokenHash: sha256(refreshToken),
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + days * 86_400_000),
      userAgent: client.userAgent ?? null,
      ip: client.ip ?? null,
    });
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: Number(this.cfg.get('JWT_ACCESS_TTL_SECONDS') ?? 900),
      refreshToken,
    };
  }

  async login(idToken: string, client: ClientInfoType) {
    const g = await this.verify(idToken);

    let user = await this.users.findOne({ where: { email: g.email }, withDeleted: true });
    let created = false;
    if (user?.deletedAt) throw new ForbiddenException('Akun tidak aktif');
    if (user && !user.isActive) throw new ForbiddenException('Akun tidak aktif');

    if (!user) {
      const role = await this.roles.findOne({ where: { name: 'user' } });
      if (!role) {
        this.logger.error('Role "user" belum ada. Jalankan seed.');
        throw new InternalServerErrorException();
      }
      let base = g.name.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'user';
      if (base.length < 3) base = `${base}${randomInt(100, 999)}`;
      let username = base;
      for (let i = 0; i < 6; i++) {
        if (!(await this.users.exists({ where: { username }, withDeleted: true }))) break;
        username = `${base.slice(0, 24)}${randomInt(100, 9999)}`;
      }
      user = await this.users.save(
        this.users.create({
          fullName: g.name.slice(0, 120),
          email: g.email,
          username,
          // kata sandi acak: akun Google tidak bisa login lewat email+sandi kecuali reset
          passwordHash: await hashPassword(randomToken(32)),
          roles: [role],
        }),
      );
      created = true;
    }

    await this.users.update(user.id, { lastLoginAt: new Date() });
    await this.audit.log(user.id, created ? 'auth.google.register' : 'auth.google.login', 'user', user.id, undefined, client);
    return { user: publicUser(user), isNewUser: created, ...(await this.issueTokens(user.id, client)) };
  }
}

@Controller('auth')
export class GoogleController {
  constructor(private readonly svc: GoogleAuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @ResponseMessage('Login Google berhasil')
  @Post('google')
  google(@Body() dto: GoogleLoginDto, @ClientInfo() c: ClientInfoType) {
    return this.svc.login(dto.idToken, c);
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([User, Role, RefreshToken])],
  controllers: [GoogleController],
  providers: [GoogleAuthService],
})
export class GoogleModule {}
