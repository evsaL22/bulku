import { FilesService } from './files.service';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Global,
  Injectable,
  Module,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ThrottlerGuard } from '@nestjs/throttler';
import { InjectDataSource, InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuditLog } from '../entities/audit.entity';
import { User } from '../entities/account.entity';
import { ClientInfoType, IS_PUBLIC, PERMISSIONS } from './decorators';

@Injectable()
export class AuditService {
  constructor(@InjectRepository(AuditLog) private readonly repo: Repository<AuditLog>) {}

  /** Catat aksi. Kegagalan mencatat tidak boleh menggagalkan permintaan utama. */
  async log(
    actorId: string | null,
    action: string,
    entity: string,
    entityId?: string | null,
    meta?: Record<string, unknown>,
    client?: ClientInfoType,
  ): Promise<void> {
    try {
      await this.repo.insert({
        actorId,
        action,
        entity,
        entityId: entityId ?? null,
        meta: (meta ?? null) as never,
        ip: client?.ip ?? null,
        userAgent: client?.userAgent ?? null,
      });
    } catch {
      /* diabaikan dengan sengaja */
    }
  }
}

/** Semua endpoint wajib login kecuali ditandai @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const [scheme, token] = header?.split(' ') ?? [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException('Token tidak ada');
    }
    let payload: { sub?: string; typ?: string };
    try {
      payload = await this.jwt.verifyAsync(token, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Token tidak valid atau kedaluwarsa');
    }
    if (payload.typ !== 'access' || !payload.sub) {
      throw new UnauthorizedException('Token tidak valid');
    }
    // user harus masih ada dan aktif (akun yang dinonaktifkan langsung terkunci)
    const user = await this.users.findOne({
      where: { id: payload.sub },
      select: { id: true, isActive: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('Akun tidak aktif');
    req.user = { id: user.id };
    return true;
  }
}

/** Endpoint dengan @Permissions('x.y') hanya untuk user yang rolenya punya permission itu. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const needed = this.reflector.getAllAndOverride<string[]>(PERMISSIONS, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!needed?.length) return true;
    const req = ctx.switchToHttp().getRequest();
    if (!req.user?.id) throw new UnauthorizedException();
    const rows: Array<{ name: string }> = await this.ds.query(
      `SELECT DISTINCT p.name
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id AND r.is_active AND r.deleted_at IS NULL
         JOIN role_permissions rp ON rp.role_id = r.id
         JOIN permissions p ON p.id = rp.permission_id AND p.deleted_at IS NULL
        WHERE ur.user_id = $1`,
      [req.user.id],
    );
    const have = new Set(rows.map((r) => r.name));
    if (!needed.every((n) => have.has(n))) {
      throw new ForbiddenException('Kamu tidak punya izin untuk aksi ini');
    }
    return true;
  }
}

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([User, AuditLog]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        secret: cfg.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          algorithm: 'HS256',
          expiresIn: Number(cfg.get('JWT_ACCESS_TTL_SECONDS') ?? 900),
        },
      }),
    }),
  ],
  providers: [
    AuditService,
    FilesService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [AuditService, FilesService, JwtModule],
})
export class CommonModule {}
