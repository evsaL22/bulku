import {
  BadGatewayException, BadRequestException, Body, Controller, HttpCode, Module, Post,
  ServiceUnavailableException, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';

// Vercel membatasi ukuran request sekitar 4.5 MB
const MAX_BYTES = 4 * 1024 * 1024;
const HEWAN = ['kucing', 'anjing', 'kelinci', 'hamster'];
const upload = () =>
  FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

/** Meneruskan foto ke layanan AI. Foto tidak disimpan. */
async function forward(path: string, file: Express.Multer.File, fields: Record<string, string> = {}) {
  const url = process.env.AI_URL;
  const key = process.env.AI_KEY;
  if (!url || !key) throw new ServiceUnavailableException('AI belum diatur di server');

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), 'foto.jpg');
  for (const [name, value] of Object.entries(fields)) form.append(name, value);

  let res: Response;
  try {
    res = await fetch(`${url.replace(/\/$/, '')}/${path}`, {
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

@Controller('ai')
export class AiController {
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('breed')
  @UseInterceptors(upload())
  breed(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Foto wajib dikirim');
    return forward('predict', file);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('disease')
  @UseInterceptors(upload())
  disease(@UploadedFile() file?: Express.Multer.File, @Body('hewan') hewan?: string) {
    if (!file) throw new BadRequestException('Foto wajib dikirim');
    if (!hewan || !HEWAN.includes(hewan)) throw new BadRequestException('Jenis hewan tidak didukung');
    return forward('penyakit', file, { hewan });
  }
}

@Module({ controllers: [AiController] })
export class AiModule {}
