import {
  Body, ConflictException, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Type, ValidationPipe, NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityTarget, ObjectLiteral, Repository } from 'typeorm';
import { AuditService } from '../../common/common.module';
import { AuthUser, ClientInfo, ClientInfoType, CurrentUser, Permissions } from '../../common/decorators';
import { PageQuery, paged, skipTake } from '../../common/validation';

/**
 * Pabrik controller CRUD admin. Setiap resource punya DTO sendiri (whitelist),
 * izin RBAC sendiri, dan setiap perubahan dicatat di audit log.
 * DTO dipilih lewat ValidationPipe({ expectedType }) agar field tak dikenal ditolak.
 */
export function crudController<T extends ObjectLiteral>(opts: {
  path: string; permission: string; entity: EntityTarget<T>; create: Type<unknown>; update: Type<unknown>;
  order?: Record<string, 'ASC' | 'DESC'>;
}) {
  const pipe = (t: Type<unknown>) =>
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, expectedType: t });

  @Controller(`admin/${opts.path}`)
  @Permissions(opts.permission)
  class AdminCrud {
    repo: Repository<T>;
    constructor(@InjectDataSource() ds: DataSource, readonly audit: AuditService) {
      this.repo = ds.getRepository(opts.entity);
    }

    @Get()
    async list(@Query() q: PageQuery) {
      const [items, total] = await this.repo.findAndCount({ order: (opts.order ?? { createdAt: 'DESC' }) as never, ...skipTake(q) });
      return paged(items, total, q);
    }

    @Get(':id')
    async get(@Param('id', ParseUUIDPipe) id: string) {
      const row = await this.repo.findOne({ where: { id } as never });
      if (!row) throw new NotFoundException('Data tidak ditemukan');
      return row;
    }

    @Post()
    async create(@Body(pipe(opts.create)) dto: object, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
      const row = await this.repo.save(this.repo.create(dto as never) as never) as unknown as { id: string };
      await this.audit.log(u.id, 'create', opts.path, row.id, { fields: Object.keys(dto) }, c);
      return row;
    }

    @Patch(':id')
    async update(
      @Param('id', ParseUUIDPipe) id: string, @Body(pipe(opts.update)) dto: object,
      @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType,
    ) {
      const row = await this.repo.findOne({ where: { id } as never });
      if (!row) throw new NotFoundException('Data tidak ditemukan');
      Object.assign(row, dto);
      const saved = await this.repo.save(row as never);
      await this.audit.log(u.id, 'update', opts.path, id, { fields: Object.keys(dto) }, c);
      return saved;
    }

    @Delete(':id')
    async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
      const row = await this.repo.findOne({ where: { id } as never });
      if (!row) throw new NotFoundException('Data tidak ditemukan');
      const soft = this.repo.metadata.deleteDateColumn;
      if (soft) await this.repo.softDelete(id as never);
      else {
        try { await this.repo.delete(id as never); }
        catch (e) {
          if ((e as { code?: string }).code === '23503') throw new ConflictException('Data masih dipakai data lain. Nonaktifkan saja (isActive=false).');
          throw e;
        }
      }
      await this.audit.log(u.id, 'delete', opts.path, id, undefined, c);
      return null;
    }
  }
  return AdminCrud;
}
