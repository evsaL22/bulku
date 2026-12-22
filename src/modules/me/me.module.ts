import { Body, Controller, Get, Module, Patch, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectDataSource, InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { IsDateString, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { memoryStorage } from 'multer';
import { DataSource, Repository } from 'typeorm';
import { Injectable, NotFoundException } from '@nestjs/common';
import { User } from '../../entities/account.entity';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { FilesService, MAX_UPLOAD_BYTES } from '../../common/files.service';
import { Lower, Trim } from '../../common/validation';
import { publicUser } from '../auth/auth.service';
import { StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

export class UpdateMeDto {
  @IsOptional() @Trim() @IsString() @Length(2, 120) fullName?: string;

  @IsOptional() @Lower() @IsString()
  @Matches(/^[a-z0-9_]{3,30}$/, { message: 'Username 3-30 karakter: huruf kecil, angka, garis bawah' })
  username?: string;

  @IsOptional() @Trim() @IsString() @Matches(/^[0-9+][0-9\s-]{6,23}$/, { message: 'Nomor telepon tidak valid' })
  phone?: string;

  @IsOptional() @Trim() @IsString() @MaxLength(160) location?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) placeOfBirth?: string;
  @IsOptional() @IsDateString({ strict: true }) dateOfBirth?: string;
}

@Injectable()
export class MeService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly files: FilesService,
  ) {}

  async get(userId: string) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    const rows: Array<{ role: string; permission: string | null }> = await this.ds.query(
      `SELECT r.name AS role, p.name AS permission
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id AND r.is_active AND r.deleted_at IS NULL
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions p ON p.id = rp.permission_id AND p.deleted_at IS NULL
        WHERE ur.user_id = $1`,
      [userId],
    );
    return {
      ...publicUser(user),
      roles: [...new Set(rows.map((r) => r.role))],
      permissions: [...new Set(rows.map((r) => r.permission).filter(Boolean))].sort(),
    };
  }

  async update(userId: string, dto: UpdateMeDto) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    if (dto.username && dto.username !== user.username) {
      const taken = await this.users.exists({ where: { username: dto.username }, withDeleted: true });
      if (taken) {
        const { ConflictException } = await import('@nestjs/common');
        throw new ConflictException('Username sudah dipakai');
      }
    }
    Object.assign(user, dto);
    await this.users.save(user);
    return this.get(userId);
  }

  async setPhoto(userId: string, file: Express.Multer.File | undefined) {
    const saved = await this.files.saveImage(file, `users/${userId}`);
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    const old = user.photoPath;
    user.photoPath = saved.filePath;
    await this.users.save(user);
    await this.files.remove(old);
    return this.get(userId);
  }

  async photo(userId: string): Promise<StreamableFile> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user?.photoPath) throw new NotFoundException('Belum ada foto');
    const ext = user.photoPath.split('.').pop();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return this.files.stream(user.photoPath, mime);
  }
}

@Controller('me')
export class MeController {
  constructor(private readonly me: MeService) {}

  @Get()
  get(@CurrentUser() u: AuthUser) {
    return this.me.get(u.id);
  }

  @Patch()
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateMeDto) {
    return this.me.update(u.id, dto);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('photo')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  photo(@CurrentUser() u: AuthUser, @UploadedFile() file?: Express.Multer.File) {
    return this.me.setPhoto(u.id, file);
  }

  @Get('photo')
  getPhoto(@CurrentUser() u: AuthUser) {
    return this.me.photo(u.id);
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([User])],
  controllers: [MeController],
  providers: [MeService],
})
export class MeModule {}
