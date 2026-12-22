import { BadRequestException, Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { sha256 } from './security';

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024;

export interface StoredFile {
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Penyimpanan foto PRIVAT. Folder upload tidak dilayani sebagai file statis;
 * satu-satunya jalan baca adalah endpoint yang memeriksa kepemilikan.
 * Jenis file ditentukan dari isi file (magic bytes), bukan dari nama atau header klien.
 */
@Injectable()
export class FilesService {
  private readonly root: string;

  constructor(cfg: ConfigService) {
    this.root = resolve(cfg.get<string>('UPLOAD_DIR') ?? './uploads');
  }

  private detect(buf: Buffer): { mime: string; ext: string } | null {
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { mime: 'image/jpeg', ext: 'jpg' };
    }
    if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return { mime: 'image/png', ext: 'png' };
    }
    if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      return { mime: 'image/webp', ext: 'webp' };
    }
    return null;
  }

  async saveImage(file: Express.Multer.File | undefined, folder: string): Promise<StoredFile> {
    if (!file?.buffer?.length) throw new BadRequestException('File foto wajib diisi (field "file")');
    if (file.size > MAX_UPLOAD_BYTES) throw new BadRequestException('Ukuran foto terlalu besar');
    const type = this.detect(file.buffer);
    if (!type) throw new BadRequestException('Hanya foto JPEG, PNG, atau WebP yang diterima');

    const name = `${randomBytes(16).toString('hex')}.${type.ext}`;
    const rel = `${folder}/${name}`;
    const abs = this.absolute(rel);
    await mkdir(join(this.root, folder), { recursive: true });
    await writeFile(abs, file.buffer, { flag: 'wx', mode: 0o600 });
    return { filePath: rel, mimeType: type.mime, sizeBytes: file.size, sha256: sha256(file.buffer) };
  }

  /** Cegah path traversal: hasil harus tetap di dalam folder upload. */
  private absolute(rel: string): string {
    const abs = resolve(this.root, rel);
    if (!abs.startsWith(this.root + sep)) throw new BadRequestException('Path tidak valid');
    return abs;
  }

  async stream(rel: string, mime: string): Promise<StreamableFile> {
    const abs = this.absolute(rel);
    try {
      await stat(abs);
    } catch {
      throw new NotFoundException('File tidak ditemukan');
    }
    return new StreamableFile(createReadStream(abs), {
      type: mime,
      disposition: 'inline',
    });
  }

  async remove(rel?: string | null): Promise<void> {
    if (!rel) return;
    try {
      await unlink(this.absolute(rel));
    } catch {
      /* file sudah tidak ada */
    }
  }
}
