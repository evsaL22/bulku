import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  Max,
  Min,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import { cleanText } from './security';

/** Nilai harus sama dengan properti lain (untuk confirmPassword). */
export function Match(property: string, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'match',
      target: object.constructor,
      propertyName,
      options: { message: 'Konfirmasi tidak cocok', ...options },
      validator: {
        validate: (value: unknown, args: ValidationArguments) =>
          value === (args.object as Record<string, unknown>)[property],
      },
    });
}

/** Rapikan string: trim + buang karakter kontrol. */
export const Trim = () =>
  Transform(({ value }) => (typeof value === 'string' ? cleanText(value) : value));

/** Email/username disimpan huruf kecil. */
export const Lower = () =>
  Transform(({ value }) => (typeof value === 'string' ? cleanText(value).toLowerCase() : value));

export const PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
export const PASSWORD_MESSAGE = 'Kata sandi 8-72 karakter dan mengandung huruf serta angka';

export class PageQuery {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export interface Paged<T> {
  items: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export function paged<T>(items: T[], total: number, q: PageQuery): Paged<T> {
  return {
    items,
    meta: { page: q.page, limit: q.limit, total, totalPages: Math.max(1, Math.ceil(total / q.limit)) },
  };
}

export const skipTake = (q: PageQuery) => ({ skip: (q.page - 1) * q.limit, take: q.limit });
