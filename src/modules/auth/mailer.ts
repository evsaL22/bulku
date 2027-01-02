import { ServiceUnavailableException } from '@nestjs/common';
import { createTransport } from 'nodemailer';

export function assertMailReady() {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    throw new ServiceUnavailableException('Pengiriman email belum diatur di server');
  }
}

export async function sendResetCode(to: string, code: string, minutes: number) {
  const transport = createTransport({
    service: 'gmail',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transport.sendMail({
    from: `BulKu <${process.env.SMTP_USER}>`,
    to,
    subject: 'Kode reset password BulKu',
    text:
      `Salin kode ini ke halaman "Lupa password" di aplikasi BulKu:\n\n${code}\n\n` +
      `Kode berlaku ${minutes} menit dan hanya bisa dipakai sekali. ` +
      'Abaikan email ini kalau kamu tidak memintanya.',
  });
}
