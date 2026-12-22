import {
  ArgumentsHost,
  CallHandler,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map } from 'rxjs';
import { QueryFailedError } from 'typeorm';
import { RESPONSE_MESSAGE } from './decorators';

const DEFAULT_MESSAGES: Record<string, string> = {
  GET: 'Data berhasil diambil',
  POST: 'Data berhasil dibuat',
  PUT: 'Data berhasil diperbarui',
  PATCH: 'Data berhasil diperbarui',
  DELETE: 'Data berhasil dihapus',
};

/** Format sukses seragam: { success, message, statusCode, data } */
@Injectable()
export class TransformResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = ctx.switchToHttp().getResponse();
    const req = ctx.switchToHttp().getRequest();
    const custom = this.reflector.getAllAndOverride<string>(RESPONSE_MESSAGE, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    return next.handle().pipe(
      map((data) => {
        if (data instanceof StreamableFile) return data;
        return {
          success: true,
          message: custom ?? DEFAULT_MESSAGES[req.method] ?? 'Berhasil',
          statusCode: res.statusCode,
          data: data ?? null,
        };
      }),
    );
  }
}

/** Error seragam. Detail internal (SQL, stack) tidak pernah dikirim ke client. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Terjadi kesalahan pada server';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message =
        typeof body === 'string'
          ? body
          : ((body as { message?: string | string[] }).message ?? exception.message);
    } else if (exception instanceof QueryFailedError) {
      const code = (exception as unknown as { driverError?: { code?: string } }).driverError?.code;
      switch (code) {
        case '23505':
          status = HttpStatus.CONFLICT;
          message = 'Data duplikat atau slot sudah terisi';
          break;
        case '23503':
          status = HttpStatus.CONFLICT;
          message = 'Data terhubung dengan data lain atau referensi tidak valid';
          break;
        case '23514':
        case '23502':
          status = HttpStatus.BAD_REQUEST;
          message = 'Data tidak memenuhi aturan database';
          break;
        case '22P02':
        case '22007':
        case '22008':
          status = HttpStatus.BAD_REQUEST;
          message = 'Format data tidak valid';
          break;
        default:
          this.logger.error(`${req.method} ${req.url} -> ${exception.message}`);
      }
    } else {
      this.logger.error(
        `${req.method} ${req.url}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    res.status(status).json({
      success: false,
      statusCode: status,
      error: HttpStatus[status] ?? 'Error',
      message,
    });
  }
}
