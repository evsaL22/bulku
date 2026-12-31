import {
  BadRequestException, Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Put,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { DataSource } from 'typeorm';
import { AuthUser, CurrentUser } from '../../common/decorators';

const MAX_BYTES = 700 * 1024;

/** Foto kecil hewan disimpan di database, karena disk Vercel tidak permanen. */
@Controller('avatars')
export class AvatarController {
  private ready?: Promise<unknown>;

  constructor(private readonly db: DataSource) {}

  private table() {
    this.ready ??= this.db
      .query(
        `CREATE TABLE IF NOT EXISTS pet_avatars (
          pet_id uuid PRIMARY KEY REFERENCES pets(id) ON DELETE CASCADE,
          data text NOT NULL
        )`,
      )
      .catch((error) => {
        this.ready = undefined;
        throw error;
      });
    return this.ready;
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    await this.table();
    return this.db.query(
      `SELECT a.pet_id AS "petId", a.data FROM pet_avatars a
       JOIN pets p ON p.id = a.pet_id WHERE p.owner_id = $1`,
      [user.id],
    );
  }

  private async userTable() {
    await this.db.query(
      'CREATE TABLE IF NOT EXISTS user_avatars (user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data text NOT NULL)',
    );
  }

  private toDataUri(file?: Express.Multer.File) {
    const bytes = file?.buffer;
    const isPng = bytes?.subarray(0, 4).toString('hex') === '89504e47';
    const isJpeg = bytes?.subarray(0, 3).toString('hex') === 'ffd8ff';
    if (!bytes || (!isPng && !isJpeg)) throw new BadRequestException('Foto harus JPG atau PNG');
    return `data:image/${isPng ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
  }

  @Get('me')
  async mine(@CurrentUser() user: AuthUser) {
    await this.userTable();
    const rows = await this.db.query('SELECT data FROM user_avatars WHERE user_id = $1', [user.id]);
    return { data: rows[0]?.data ?? null };
  }

  @Put('me')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }))
  async saveMine(@CurrentUser() user: AuthUser, @UploadedFile() file?: Express.Multer.File) {
    const data = this.toDataUri(file);
    await this.userTable();
    await this.db.query(
      'INSERT INTO user_avatars (user_id, data) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data',
      [user.id, data],
    );
    return { saved: true };
  }

  @Delete('me')
  async removeMine(@CurrentUser() user: AuthUser) {
    await this.userTable();
    await this.db.query('DELETE FROM user_avatars WHERE user_id = $1', [user.id]);
    return { removed: true };
  }

  @Put(':petId')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }))
  async save(
    @CurrentUser() user: AuthUser,
    @Param('petId', ParseUUIDPipe) petId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const bytes = file?.buffer;
    const isPng = bytes?.subarray(0, 4).toString('hex') === '89504e47';
    const isJpeg = bytes?.subarray(0, 3).toString('hex') === 'ffd8ff';
    if (!bytes || (!isPng && !isJpeg)) throw new BadRequestException('Foto harus JPG atau PNG');

    const owned = await this.db.query('SELECT 1 FROM pets WHERE id = $1 AND owner_id = $2', [petId, user.id]);
    if (owned.length === 0) throw new NotFoundException('Hewan tidak ditemukan');

    await this.table();
    const data = `data:image/${isPng ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
    await this.db.query(
      `INSERT INTO pet_avatars (pet_id, data) VALUES ($1, $2)
       ON CONFLICT (pet_id) DO UPDATE SET data = EXCLUDED.data`,
      [petId, data],
    );
    return { petId };
  }
}

@Module({ controllers: [AvatarController] })
export class AvatarModule {}
