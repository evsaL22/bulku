import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { DataSource } from 'typeorm';
import { AuthUser, CurrentUser } from '../../common/decorators';

export class CreateCheckDto {
  @IsIn(['gejala', 'foto'])
  jenis: string;

  @IsString() @MinLength(1) @MaxLength(30)
  hewan: string;

  @IsString() @MinLength(1) @MaxLength(200)
  hasil: string;

  @IsString() @MaxLength(3000)
  detail: string;
}

/** Riwayat pengecekan per pengguna. */
@Controller('checks')
export class HistoryController {
  private ready?: Promise<unknown>;

  constructor(private readonly db: DataSource) {}

  private table() {
    this.ready ??= this.db
      .query(
        `CREATE TABLE IF NOT EXISTS check_histories (
          id bigserial PRIMARY KEY,
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          jenis text NOT NULL,
          hewan text NOT NULL,
          hasil text NOT NULL,
          detail text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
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
      `SELECT jenis, hewan, hasil, detail, created_at AS "createdAt"
       FROM check_histories WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`,
      [user.id],
    );
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateCheckDto) {
    await this.table();
    await this.db.query(
      'INSERT INTO check_histories (user_id, jenis, hewan, hasil, detail) VALUES ($1, $2, $3, $4, $5)',
      [user.id, dto.jenis, dto.hewan, dto.hasil, dto.detail],
    );
    return { saved: true };
  }
}

@Module({ controllers: [HistoryController] })
export class HistoryModule {}
