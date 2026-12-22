import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Put, Query,
} from '@nestjs/common';
import { InjectDataSource, TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../../common/common.module';
import { AuthUser, ClientInfo, ClientInfoType, CurrentUser, Permissions } from '../../common/decorators';
import { paged } from '../../common/validation';
import { AnimalType, Breed } from '../../entities/pets.entity';
import { CareProvider } from '../../entities/care.entity';
import { Condition, KbEntry, SafetyRule, Symptom } from '../../entities/knowledge.entity';
import { ScreeningOption, ScreeningQuestion } from '../../entities/screening.entity';
import { crudController } from './admin-crud';
import {
  AdminListQuery, AnimalTypeDto, BookingStatusDto, BreedDto, CareStepsDto, ConditionDto, ConditionSymptomsDto, KbEntryDto,
  OptionDto, ProviderDto, ProviderServicesDto, QuestionDto, SafetyRuleDto, SymptomDto, UpdateUserAdminDto, Upd,
} from './admin.dto';

const skip = (q: AdminListQuery) => (q.page - 1) * q.limit;
const like = (s?: string) => (s ? `%${s.replace(/[%_\\]/g, '\\$&')}%` : null);

@Controller('admin')
export class AdminOpsController {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService) {}

  // ---------- statistik dashboard ----------
  @Get('stats')
  @Permissions('dashboard.view')
  async stats() {
    const one = async (sql: string) => (await this.ds.query(sql))[0];
    const totals = await one(`SELECT
      (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL)::int AS users,
      (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND created_at >= now() - interval '7 days')::int AS new_users_7d,
      (SELECT COUNT(*) FROM pets WHERE deleted_at IS NULL)::int AS pets,
      (SELECT COUNT(*) FROM screenings WHERE status='completed')::int AS screenings,
      (SELECT COUNT(*) FROM screenings WHERE is_emergency)::int AS emergency_screenings,
      (SELECT COUNT(*) FROM bookings WHERE status IN ('pending','confirmed') AND booking_date >= current_date)::int AS upcoming_bookings,
      (SELECT COUNT(*) FROM chat_messages WHERE role='user')::int AS chat_messages,
      (SELECT COUNT(*) FROM chat_conversations WHERE emergency_flagged)::int AS emergency_chats`);
    const petsByType = await this.ds.query(
      `SELECT t.name, COUNT(p.id)::int AS total FROM animal_types t LEFT JOIN pets p ON p.animal_type_id=t.id AND p.deleted_at IS NULL GROUP BY t.name, t.sort_order ORDER BY t.sort_order`);
    const triage = await this.ds.query(`SELECT triage_level AS level, COUNT(*)::int AS total FROM screenings WHERE status='completed' GROUP BY triage_level`);
    const topConditions = await this.ds.query(
      `SELECT c.name, COUNT(*)::int AS total FROM screening_results r JOIN conditions c ON c.id=r.condition_id WHERE r.rank=1 GROUP BY c.name ORDER BY total DESC LIMIT 5`);
    const perDay = await this.ds.query(
      `SELECT to_char(d::date,'YYYY-MM-DD') AS day,
         (SELECT COUNT(*) FROM screenings s WHERE (s.created_at AT TIME ZONE 'Asia/Jakarta')::date = d::date)::int AS screenings,
         (SELECT COUNT(*) FROM bookings b WHERE (b.created_at AT TIME ZONE 'Asia/Jakarta')::date = d::date)::int AS bookings
       FROM generate_series((now() AT TIME ZONE 'Asia/Jakarta')::date - 13, (now() AT TIME ZONE 'Asia/Jakarta')::date, interval '1 day') d ORDER BY d`);
    return { totals, petsByType, triage, topConditions, perDay };
  }

  // ---------- pengguna & peran ----------
  @Get('users')
  @Permissions('user.view')
  async users(@Query() q: AdminListQuery) {
    const s = like(q.search);
    const rows = await this.ds.query(
      `SELECT u.id, u.full_name AS "fullName", u.email, u.username, u.is_active AS "isActive", u.created_at AS "createdAt",
              COALESCE(array_agg(r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS roles,
              (SELECT COUNT(*) FROM pets p WHERE p.owner_id=u.id AND p.deleted_at IS NULL)::int AS pets
         FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
        WHERE u.deleted_at IS NULL AND ($1::text IS NULL OR u.email ILIKE $1 OR u.full_name ILIKE $1)
        GROUP BY u.id ORDER BY u.created_at DESC LIMIT $2 OFFSET $3`, [s, q.limit, skip(q)]);
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM users u WHERE u.deleted_at IS NULL AND ($1::text IS NULL OR u.email ILIKE $1 OR u.full_name ILIKE $1)`, [s]);
    return paged(rows, n, q as never);
  }

  @Patch('users/:id')
  @Permissions('user.manage')
  async updateUser(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserAdminDto, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    if (id === u.id && (dto.isActive === false || dto.roles)) throw new BadRequestException('Tidak bisa mengubah status / peran akun sendiri');
    const [user] = await this.ds.query(`SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL`, [id]);
    if (!user) throw new NotFoundException('Pengguna tidak ditemukan');
    await this.ds.transaction(async (m) => {
      if (dto.isActive !== undefined) {
        await m.query(`UPDATE users SET is_active=$2 WHERE id=$1`, [id, dto.isActive]);
        if (!dto.isActive) await m.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [id]);
      }
      if (dto.roles) {
        const found = await m.query(`SELECT id FROM roles WHERE name = ANY($1) AND deleted_at IS NULL`, [dto.roles]);
        if (found.length !== new Set(dto.roles).size) throw new BadRequestException('Ada peran yang tidak dikenal');
        await m.query(`DELETE FROM user_roles WHERE user_id=$1`, [id]);
        for (const r of found) await m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)`, [id, r.id]);
      }
    });
    await this.audit.log(u.id, 'update', 'users', id, { ...dto }, c);
    return null;
  }

  @Get('roles')
  @Permissions('user.view')
  roles() {
    return this.ds.query(`SELECT r.id, r.name, r.description, COALESCE(array_agg(p.name ORDER BY p.name) FILTER (WHERE p.name IS NOT NULL),'{}') AS permissions
      FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id LEFT JOIN permissions p ON p.id=rp.permission_id WHERE r.deleted_at IS NULL GROUP BY r.id ORDER BY r.name`);
  }

  // ---------- data pengguna (hanya baca) ----------
  @Get('pets')
  @Permissions('pet.view')
  async pets(@Query() q: AdminListQuery) {
    const s = like(q.search);
    const rows = await this.ds.query(
      `SELECT p.id, p.name, t.name AS "animalType", COALESCE(b.name, p.custom_breed) AS breed, p.sex, p.weight_kg AS "weightKg",
              p.birth_date AS "birthDate", u.email AS "ownerEmail", p.created_at AS "createdAt"
         FROM pets p JOIN animal_types t ON t.id=p.animal_type_id JOIN users u ON u.id=p.owner_id LEFT JOIN breeds b ON b.id=p.breed_id
        WHERE p.deleted_at IS NULL AND ($1::text IS NULL OR p.name ILIKE $1 OR u.email ILIKE $1)
        ORDER BY p.created_at DESC LIMIT $2 OFFSET $3`, [s, q.limit, skip(q)]);
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM pets p JOIN users u ON u.id=p.owner_id WHERE p.deleted_at IS NULL AND ($1::text IS NULL OR p.name ILIKE $1 OR u.email ILIKE $1)`, [s]);
    return paged(rows, n, q as never);
  }

  @Get('screenings')
  @Permissions('screening.view')
  async screenings(@Query() q: AdminListQuery) {
    const rows = await this.ds.query(
      `SELECT s.id, s.status, s.triage_level AS "triageLevel", s.is_emergency AS "isEmergency", s.summary, s.created_at AS "createdAt",
              p.name AS "petName", u.email AS "ownerEmail"
         FROM screenings s JOIN pets p ON p.id=s.pet_id JOIN users u ON u.id=s.user_id
        WHERE ($1::text IS NULL OR s.triage_level=$1) ORDER BY s.created_at DESC LIMIT $2 OFFSET $3`, [q.status ?? null, q.limit, skip(q)]);
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM screenings s WHERE ($1::text IS NULL OR s.triage_level=$1)`, [q.status ?? null]);
    return paged(rows, n, q as never);
  }

  @Get('bookings')
  @Permissions('booking.manage')
  async bookings(@Query() q: AdminListQuery) {
    const rows = await this.ds.query(
      `SELECT b.id, b.booking_date AS date, to_char(b.start_time,'HH24:MI') AS "startTime", b.status, b.reason, cp.name AS provider,
              p.name AS "petName", u.email AS "ownerEmail", b.created_at AS "createdAt"
         FROM bookings b JOIN care_providers cp ON cp.id=b.provider_id JOIN pets p ON p.id=b.pet_id JOIN users u ON u.id=b.user_id
        WHERE ($1::text IS NULL OR b.status=$1) ORDER BY b.booking_date DESC, b.start_time DESC LIMIT $2 OFFSET $3`, [q.status ?? null, q.limit, skip(q)]);
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM bookings b WHERE ($1::text IS NULL OR b.status=$1)`, [q.status ?? null]);
    return paged(rows, n, q as never);
  }

  @Patch('bookings/:id/status')
  @Permissions('booking.manage')
  async bookingStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BookingStatusDto, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    const [b] = await this.ds.query(`SELECT status FROM bookings WHERE id=$1`, [id]);
    if (!b) throw new NotFoundException('Booking tidak ditemukan');
    if (!['pending', 'confirmed'].includes(b.status)) throw new ConflictException('Status booking sudah final');
    await this.ds.query(`UPDATE bookings SET status=$2::varchar, cancelled_at = CASE WHEN $2::varchar='cancelled' THEN now() ELSE cancelled_at END WHERE id=$1`, [id, dto.status]);
    await this.audit.log(u.id, 'update', 'bookings', id, { status: dto.status }, c);
    return null;
  }

  // ---------- chat: sensitif, setiap pembacaan dicatat ----------
  @Get('chat/conversations')
  @Permissions('chat.view')
  async chats(@Query() q: AdminListQuery, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    await this.audit.log(u.id, 'view_list', 'chat_conversations', null, undefined, c);
    const rows = await this.ds.query(
      `SELECT cc.id, cc.title, cc.status, cc.emergency_flagged AS "emergencyFlagged", cc.updated_at AS "updatedAt", u.email AS "ownerEmail", p.name AS "petName"
         FROM chat_conversations cc JOIN users u ON u.id=cc.user_id JOIN pets p ON p.id=cc.pet_id ORDER BY cc.updated_at DESC LIMIT $1 OFFSET $2`, [q.limit, skip(q)]);
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM chat_conversations`);
    return paged(rows, n, q as never);
  }

  @Get('chat/conversations/:id/messages')
  @Permissions('chat.view')
  async chatMessages(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    await this.audit.log(u.id, 'view', 'chat_conversations', id, undefined, c);
    return this.ds.query(`SELECT id, role, content, mode, action, provider, top_score AS "topScore", created_at AS "createdAt" FROM chat_messages WHERE conversation_id=$1 ORDER BY created_at LIMIT 500`, [id]);
  }

  @Get('audit-logs')
  @Permissions('audit.view')
  async auditLogs(@Query() q: AdminListQuery) {
    const rows = await this.ds.query(
      `SELECT a.id, a.action, a.entity, a.entity_id AS "entityId", a.ip, a.meta, a.created_at AS "createdAt", u.email AS actor
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE ($1::uuid IS NULL OR a.actor_id=$1) ORDER BY a.created_at DESC LIMIT $2 OFFSET $3`, [q.userId ?? null, q.limit, skip(q)]);
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM audit_logs a WHERE ($1::uuid IS NULL OR a.actor_id=$1)`, [q.userId ?? null]);
    return paged(rows, n, q as never);
  }

  // ---------- relasi basis pengetahuan ----------
  @Put('conditions/:id/care-steps')
  @Permissions('knowledge.manage')
  async careSteps(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CareStepsDto, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    const [x] = await this.ds.query(`SELECT 1 FROM conditions WHERE id=$1`, [id]);
    if (!x) throw new NotFoundException('Kondisi tidak ditemukan');
    await this.ds.transaction(async (m) => {
      await m.query(`DELETE FROM condition_care_steps WHERE condition_id=$1`, [id]);
      for (const [i, t] of dto.steps.entries()) await m.query(`INSERT INTO condition_care_steps (condition_id, step_order, text) VALUES ($1,$2,$3)`, [id, i + 1, t.trim()]);
    });
    await this.audit.log(u.id, 'update', 'condition_care_steps', id, { count: dto.steps.length }, c);
    return null;
  }

  @Put('conditions/:id/symptoms')
  @Permissions('knowledge.manage')
  async conditionSymptoms(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ConditionSymptomsDto, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const it of dto.items) {
      if (!it || typeof it.symptomId !== 'string' || !uuid.test(it.symptomId) || !Number.isInteger(it.weight) || it.weight < 1 || it.weight > 10) {
        throw new BadRequestException('Tiap item: symptomId (uuid) dan weight (1-10)');
      }
    }
    await this.ds.transaction(async (m) => {
      await m.query(`DELETE FROM condition_symptoms WHERE condition_id=$1`, [id]);
      for (const it of dto.items) await m.query(`INSERT INTO condition_symptoms (condition_id, symptom_id, weight) VALUES ($1,$2,$3)`, [id, it.symptomId, it.weight]);
    });
    await this.audit.log(u.id, 'update', 'condition_symptoms', id, { count: dto.items.length }, c);
    return null;
  }

  @Put('providers/:id/services')
  @Permissions('provider.manage')
  async providerServices(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ProviderServicesDto, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    const found = await this.ds.query(`SELECT id FROM care_services WHERE code = ANY($1)`, [dto.codes]);
    if (found.length !== new Set(dto.codes).size) throw new BadRequestException('Ada kode layanan yang tidak dikenal');
    await this.ds.transaction(async (m) => {
      await m.query(`DELETE FROM provider_services WHERE provider_id=$1`, [id]);
      for (const s of found) await m.query(`INSERT INTO provider_services (provider_id, service_id) VALUES ($1,$2)`, [id, s.id]);
    });
    await this.audit.log(u.id, 'update', 'provider_services', id, { codes: dto.codes }, c);
    return null;
  }

  @Patch('kb-entries/:id/review')
  @Permissions('knowledge.manage')
  async review(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ClientInfo() c: ClientInfoType) {
    const r = await this.ds.query(`UPDATE kb_entries SET reviewed_at=now(), reviewed_by_id=$2 WHERE id=$1 RETURNING id`, [id, u.id]);
    if (!r.length) throw new NotFoundException('Data tidak ditemukan');
    await this.audit.log(u.id, 'review', 'kb_entries', id, undefined, c);
    return null;
  }
}

const CrudAnimalTypes = crudController({ path: 'animal-types', permission: 'master.manage', entity: AnimalType, create: AnimalTypeDto, update: Upd.AnimalType });
const CrudBreeds = crudController({ path: 'breeds', permission: 'master.manage', entity: Breed, create: BreedDto, update: Upd.Breed });
const CrudSymptoms = crudController({ path: 'symptoms', permission: 'knowledge.manage', entity: Symptom, create: SymptomDto, update: Upd.Symptom });
const CrudConditions = crudController({ path: 'conditions', permission: 'knowledge.manage', entity: Condition, create: ConditionDto, update: Upd.Condition });
const CrudRules = crudController({ path: 'safety-rules', permission: 'knowledge.manage', entity: SafetyRule, create: SafetyRuleDto, update: Upd.SafetyRule });
const CrudKb = crudController({ path: 'kb-entries', permission: 'knowledge.manage', entity: KbEntry, create: KbEntryDto, update: Upd.KbEntry });
const CrudQuestions = crudController({ path: 'screening-questions', permission: 'knowledge.manage', entity: ScreeningQuestion, create: QuestionDto, update: Upd.Question });
const CrudOptions = crudController({ path: 'screening-options', permission: 'knowledge.manage', entity: ScreeningOption, create: OptionDto, update: Upd.Option });
const CrudProviders = crudController({ path: 'providers', permission: 'provider.manage', entity: CareProvider, create: ProviderDto, update: Upd.Provider });

@Module({
  imports: [TypeOrmModule.forFeature([])],
  controllers: [AdminOpsController, CrudAnimalTypes, CrudBreeds, CrudSymptoms, CrudConditions, CrudRules, CrudKb, CrudQuestions, CrudOptions, CrudProviders],
})
export class AdminModule {}
