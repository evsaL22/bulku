import { HistoryModule } from './modules/history/history.module';
import { AvatarModule } from './modules/avatar/avatar.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from './common/common.module';
import { buildDataSourceOptions } from './config/data-source';
import { AiModule } from './modules/ai/ai.module';
import { GoogleModule } from './modules/google/google.module';
import { AuthModule } from './modules/auth/auth.controller';
import { MeModule } from './modules/me/me.module';
import { AdminModule } from './modules/admin/admin.module';
import { CareModule } from './modules/care/care.module';
import { ChatModule } from './modules/chat/chat.module';
import { ScreeningsModule } from './modules/screenings/screenings.module';
import { PetsModule } from './modules/pets/pets.module';

function validateEnv(env: Record<string, unknown>) {
  const missing = ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_NAME', 'JWT_SECRET'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Env belum diisi: ${missing.join(', ')}`);
  if (String(env.JWT_SECRET).length < 32) throw new Error('JWT_SECRET minimal 32 karakter');
  if (String(env.JWT_SECRET).startsWith('ganti-dengan')) throw new Error('JWT_SECRET masih nilai contoh. Ganti dengan string acak.');
  return env;
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 120 }],
      // HANYA untuk uji otomatis; diabaikan bila NODE_ENV=production
      skipIf: () => process.env.THROTTLE_OFF === 'true' && process.env.NODE_ENV !== 'production',
    }),
    TypeOrmModule.forRoot({ ...buildDataSourceOptions(), autoLoadEntities: true }),
    CommonModule,
    AuthModule,
    MeModule,
    PetsModule,
    ScreeningsModule,
    ChatModule,
    CareModule,
    AdminModule,
    AiModule,
    GoogleModule,
    HistoryModule,
    AvatarModule,
  ],
})
export class AppModule {}
