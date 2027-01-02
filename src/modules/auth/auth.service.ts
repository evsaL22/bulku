import {
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt, randomUUID } from 'node:crypto';
import { IsNull, Repository } from 'typeorm';
import { PasswordResetToken, RefreshToken, Role, User } from '../../entities/account.entity';
import { AuditService } from '../../common/common.module';
import { ClientInfoType } from '../../common/decorators';
import { DUMMY_HASH, hashPassword, randomToken, sha256, verifyPassword } from '../../common/security';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  GoogleLoginDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
} from './auth.dto';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MINUTES = 15;

export function publicUser(u: User) {
  return {
    id: u.id,
    fullName: u.fullName,
    username: u.username,
    email: u.email,
    phone: u.phone ?? null,
    location: u.location ?? null,
    placeOfBirth: u.placeOfBirth ?? null,
    dateOfBirth: u.dateOfBirth ?? null,
    hasPhoto: !!u.photoPath,
    createdAt: u.createdAt,
  };
}
import { assertMailReady, sendResetCode } from './mailer';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(RefreshToken) private readonly refreshTokens: Repository<RefreshToken>,
    @InjectRepository(PasswordResetToken) private readonly resetTokens: Repository<PasswordResetToken>,
    private readonly jwt: JwtService,
    private readonly cfg: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private async issueTokens(userId: string, client: ClientInfoType, familyId?: string) {
    const accessToken = await this.jwt.signAsync({ sub: userId, typ: 'access' });
    const refreshToken = randomToken(32); // 64 karakter hex
    const days = Number(this.cfg.get('REFRESH_TTL_DAYS') ?? 30);
    await this.refreshTokens.insert({
      userId,
      tokenHash: sha256(refreshToken),
      familyId: familyId ?? randomUUID(),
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

  private async revokeAll(userId: string) {
    await this.refreshTokens.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  async register(dto: RegisterDto, client: ClientInfoType) {
    const exists = await this.users.findOne({ where: { email: dto.email }, withDeleted: true });
    if (exists) throw new ConflictException('Email sudah terdaftar');

    const role = await this.roles.findOne({ where: { name: 'user' } });
    if (!role) {
      this.logger.error('Role "user" belum ada. Jalankan: npm run seed');
      throw new InternalServerErrorException();
    }

    let username = dto.username;
    if (!username) {
      const base = dto.fullName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'user';
      username = base.length >= 3 ? base : `${base}${randomInt(100, 999)}`;
    }
    for (let i = 0; i < 6; i++) {
      const taken = await this.users.exists({ where: { username }, withDeleted: true });
      if (!taken) break;
      if (dto.username) throw new ConflictException('Username sudah dipakai');
      username = `${username.slice(0, 24)}${randomInt(100, 9999)}`;
    }

    const user = await this.users.save(
      this.users.create({
        fullName: dto.fullName,
        email: dto.email,
        username,
        phone: dto.phone ?? null,
        passwordHash: await hashPassword(dto.password),
        roles: [role],
      }),
    );
    await this.audit.log(user.id, 'auth.register', 'user', user.id, undefined, client);
    return { user: publicUser(user), ...(await this.issueTokens(user.id, client)) };
  }

  async login(dto: LoginDto, client: ClientInfoType) {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect(['u.passwordHash', 'u.failedLoginCount', 'u.lockedUntil'])
      .where('u.email = :email', { email: dto.email })
      .getOne();

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException(
        'Terlalu banyak percobaan gagal. Coba lagi beberapa menit lagi.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // selalu hitung hash agar waktu respons tidak membocorkan apakah email terdaftar
    const ok = await verifyPassword(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      if (user) {
        const failed = user.failedLoginCount + 1;
        await this.users.update(user.id, {
          failedLoginCount: failed >= MAX_FAILED ? 0 : failed,
          lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        });
        await this.audit.log(user.id, 'auth.login_failed', 'user', user.id, { failed }, client);
      }
      throw new UnauthorizedException('Email atau kata sandi salah');
    }
    if (!user.isActive) throw new UnauthorizedException('Akun tidak aktif');

    await this.users.update(user.id, { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() });
    return { user: publicUser(user), ...(await this.issueTokens(user.id, client)) };
  }

  /** Menukar ID token Firebase (login Google) dengan token BulKu. */
  async googleLogin(dto: GoogleLoginDto, client: ClientInfoType) {
    const key = this.cfg.get<string>('FIREBASE_API_KEY');
    if (!key) throw new InternalServerErrorException('Login Google belum diatur di server');

    // Firebase sendiri yang memeriksa keaslian dan masa berlaku token
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: dto.idToken }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new UnauthorizedException('Token Google tidak valid');
    const account = ((await res.json()) as {
      users?: {
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
        providerUserInfo?: { providerId: string }[];
      }[];
    }).users?.[0];
    const fromGoogle = account?.providerUserInfo?.some((p) => p.providerId === 'google.com');
    if (!account?.email || !account.emailVerified || !fromGoogle) {
      throw new UnauthorizedException('Akun Google tidak terverifikasi');
    }

    const email = account.email.toLowerCase();
    let user = await this.users.findOne({ where: { email }, withDeleted: true });
    if (user && (!user.isActive || user.deletedAt)) throw new UnauthorizedException('Akun tidak aktif');

    if (!user) {
      const role = await this.roles.findOne({ where: { name: 'user' } });
      if (!role) throw new InternalServerErrorException();
      const fullName = (account.displayName || email.split('@')[0]).slice(0, 120);
      const base = fullName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'user';
      user = await this.users.save(
        this.users.create({
          fullName,
          email,
          username: `${base}${randomInt(1000, 999999)}`,
          passwordHash: await hashPassword(randomToken(32)),
          roles: [role],
        }),
      );
      await this.audit.log(user.id, 'auth.register_google', 'user', user.id, undefined, client);
    }

    await this.users.update(user.id, { lastLoginAt: new Date() });
    return { user: publicUser(user), ...(await this.issueTokens(user.id, client)) };
  }

  async refresh(dto: RefreshDto, client: ClientInfoType) {
    const row = await this.refreshTokens.findOne({ where: { tokenHash: sha256(dto.refreshToken) } });
    if (!row) throw new UnauthorizedException('Sesi tidak valid');

    const reuse = async () => {
      // token lama dipakai lagi = kemungkinan dicuri; matikan seluruh sesi satu keluarga
      await this.refreshTokens.update({ familyId: row.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
      await this.audit.log(row.userId, 'auth.refresh_reuse', 'user', row.userId, undefined, client);
      throw new UnauthorizedException('Sesi tidak valid, silakan login ulang');
    };
    if (row.revokedAt) return reuse();
    if (row.expiresAt < new Date()) throw new UnauthorizedException('Sesi kedaluwarsa, silakan login ulang');

    const claimed = await this.refreshTokens.update({ id: row.id, revokedAt: IsNull() }, { revokedAt: new Date() });
    if (claimed.affected !== 1) return reuse();

    const user = await this.users.findOne({ where: { id: row.userId } });
    if (!user || !user.isActive) throw new UnauthorizedException('Akun tidak aktif');
    return this.issueTokens(user.id, client, row.familyId);
  }

  async logout(dto: RefreshDto) {
    const row = await this.refreshTokens.findOne({ where: { tokenHash: sha256(dto.refreshToken) } });
    if (row) {
      await this.refreshTokens.update({ familyId: row.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
    }
    return null;
  }

  async forgotPassword(dto: ForgotPasswordDto, client: ClientInfoType) {
    const dev = this.cfg.get('NODE_ENV') === 'development';
    if (!dev) assertMailReady();
    const user = await this.users.findOne({ where: { email: dto.email } });
    let resetToken: string | undefined;
    if (user?.isActive) {
      await this.resetTokens.update({ userId: user.id, usedAt: IsNull() }, { usedAt: new Date() });
      const raw = randomToken(32);
      await this.resetTokens.insert({
        userId: user.id,
        tokenHash: sha256(raw),
        expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
      });
      await this.audit.log(user.id, 'auth.forgot_password', 'user', user.id, undefined, client);
      if (dev) {
        resetToken = raw;
      } else {
        try {
          await sendResetCode(user.email, raw, RESET_TTL_MINUTES);
        } catch (error) {
          console.error('Gagal mengirim email reset', error);
        }
      }
    }
    // jawaban sama apa pun hasilnya, supaya email terdaftar tidak bisa ditebak
    return resetToken ? { resetToken } : null;
  }

  async resetPassword(dto: ResetPasswordDto, client: ClientInfoType) {
    const row = await this.resetTokens.findOne({ where: { tokenHash: sha256(dto.token) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      throw new BadRequestException('Token reset tidak valid atau sudah kedaluwarsa');
    }
    const claimed = await this.resetTokens.update({ id: row.id, usedAt: IsNull() }, { usedAt: new Date() });
    if (claimed.affected !== 1) throw new BadRequestException('Token reset tidak valid atau sudah kedaluwarsa');

    await this.users.update(row.userId, {
      passwordHash: await hashPassword(dto.newPassword),
      failedLoginCount: 0,
      lockedUntil: null,
    });
    await this.revokeAll(row.userId);
    await this.audit.log(row.userId, 'auth.reset_password', 'user', row.userId, undefined, client);
    return null;
  }

  async changePassword(userId: string, dto: ChangePasswordDto, client: ClientInfoType) {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :id', { id: userId })
      .getOne();
    if (!user || !(await verifyPassword(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Kata sandi saat ini salah');
    }
    await this.users.update(userId, { passwordHash: await hashPassword(dto.newPassword) });
    await this.revokeAll(userId);
    await this.audit.log(userId, 'auth.change_password', 'user', userId, undefined, client);
    return this.issueTokens(userId, client);
  }
}
