import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
/** Endpoint tanpa login (register, login, dll.) */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSIONS = 'permissions';
/** Endpoint admin: user harus punya SEMUA permission yang disebut. */
export const Permissions = (...names: string[]) => SetMetadata(PERMISSIONS, names);

export const RESPONSE_MESSAGE = 'responseMessage';
export const ResponseMessage = (message: string) => SetMetadata(RESPONSE_MESSAGE, message);

export interface AuthUser {
  id: string;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest().user,
);

/** Alamat IP dan user agent untuk audit/token. */
export const ClientInfo = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest();
    return {
      ip: (req.ip as string | undefined)?.slice(0, 64),
      userAgent: (req.headers['user-agent'] as string | undefined)?.slice(0, 255),
    };
  },
);
export type ClientInfoType = { ip?: string; userAgent?: string };
