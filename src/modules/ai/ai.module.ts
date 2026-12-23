import {
  BadGatewayException, BadRequestException, Controller, HttpCode, Module, Post,
  ServiceUnavailableException, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';

// Vercel membatasi ukuran request sekitar 4.5 MB
const MAX_BYTES = 4 * 1024 * 1024;

@Controller('ai')
export class AiController {
  /** Meneruskan foto ke layanan AI. Foto tidak disimpan. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('breed')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }))
  async breed(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Foto wajib dikirim');
    const url = process.env.AI_URL;
    const key = process.env.AI_KEY;
    if (!url || !key) throw new ServiceUnavailableException('AI belum diatur di server');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), 'foto.jpg');

    let res: Response;
    try {
      res = await fetch(`${url.replace(/\/$/, '')}/predict`, {
        method: 'POST',
        headers: { 'x-api-key': key },
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new ServiceUnavailableException('Layanan AI sedang tidak aktif');
    }
    if (res.status === 400) throw new BadRequestException('Berkas bukan gambar yang bisa dibaca');
    if (!res.ok) throw new BadGatewayException('Layanan AI gagal memproses foto');
    return res.json();
  }
}

@Module({ controllers: [AiController] })
export class AiModule {}
