import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Module, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import {
  IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min,
} from 'class-validator';
import { DataSource, IsNull, Repository } from 'typeorm';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { PageQuery, Trim, paged, skipTake } from '../../common/validation';
import {
  Booking, CareProvider, CareService, FeedingLog, PetSession, ProviderService, SESSION_TYPES, SessionType,
} from '../../entities/care.entity';
import { Screening } from '../../entities/screening.entity';
import { PetsModule, PetsService } from '../pets/pets.module';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const WIB_MS = 7 * 3600 * 1000;
const wibNow = () => new Date(Date.now() + WIB_MS).toISOString(); // "YYYY-MM-DDTHH:mm:ss.sssZ" dalam jam WIB
const addMinutes = (t: string, m: number) => {
  const [h, mi] = t.split(':').map(Number);
  const total = h * 60 + mi + m;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
const hhmm = (t?: string | null) => (t ? t.slice(0, 5) : null);

export class NearbyQuery {
  @IsOptional() @Transform(({ value }) => Number(value)) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @Transform(({ value }) => Number(value)) @IsNumber() @Min(-180) @Max(180) lng?: number;
  @IsOptional() @IsString() @Length(1, 40) service?: string;
  @IsOptional() @Transform(({ value }) => value === 'true') emergency?: boolean;
}
export class SlotsQuery {
  @IsDateString({ strict: true }) date: string;
}
export class CreateBookingDto {
  @IsUUID() petId: string;
  @IsUUID() providerId: string;
  @IsDateString({ strict: true }) date: string;
  @Matches(TIME_RE, { message: 'Jam harus berformat HH:MM' }) startTime: string;
  @IsOptional() @Trim() @IsString() @Length(1, 500) reason?: string;
  @IsOptional() @IsUUID() screeningId?: string;
}
export class BookingListQuery extends PageQuery {
  @IsOptional() @IsIn(['pending', 'confirmed', 'cancelled', 'completed', 'no_show']) status?: string;
}
export class CreateSessionDto {
  @IsIn(Object.keys(SESSION_TYPES)) sessionType: SessionType;
  @IsDateString({ strict: true }) sessionDate: string;
  @Matches(TIME_RE) sessionTime: string;
  @IsOptional() @IsUUID() providerId?: string;
  @IsOptional() @Trim() @IsString() @Length(1, 150) providerName?: string;
  @IsOptional() @Trim() @IsString() @Length(1, 1000) notes?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0.5) @Max(5) rating?: number;
}
export class UpdateSessionDto {
  @IsOptional() @Trim() @IsString() @Length(1, 1000) notes?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0.5) @Max(5) rating?: number;
}
export class CreateFeedingDto {
  @IsOptional() @IsDateString() fedAt?: string;
  @IsOptional() @Trim() @IsString() @Length(1, 80) foodType?: string;
  @IsOptional() @IsInt() @Min(1) @Max(5000) amountGrams?: number;
  @IsOptional() @Trim() @IsString() @Length(1, 500) notes?: string;
}

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

@Injectable()
export class CareCatalogService {
  constructor(
    @InjectRepository(CareProvider) readonly providers: Repository<CareProvider>,
    @InjectRepository(CareService) private readonly services: Repository<CareService>,
    @InjectRepository(ProviderService) private readonly ps: Repository<ProviderService>,
    @InjectRepository(Booking) private readonly bookings: Repository<Booking>,
  ) {}

  async present(p: CareProvider, svcs: string[], from?: { lat: number; lng: number }) {
    const km = from ? distanceKm(from.lat, from.lng, p.latitude, p.longitude) : null;
    return {
      id: p.id, name: p.name, tagline: p.tagline ?? null, address: p.address, latitude: p.latitude, longitude: p.longitude,
      phone: p.phone ?? null, openTime: hhmm(p.openTime), closeTime: hhmm(p.closeTime), is24h: p.is24h, isEmergency: p.isEmergency,
      services: svcs, slotTimes: p.slotTimes, slotMinutes: p.slotMinutes,
      distanceKm: km === null ? null : Number(km.toFixed(1)),
      etaMinutes: km === null ? null : Math.max(1, Math.round((km / 30) * 60)), // perkiraan kasar 30 km/jam
    };
  }

  async list(q: NearbyQuery) {
    const rows = await this.providers.find({ where: { isActive: true }, take: 200 });
    const links = await this.ps.find({ relations: { service: true } });
    const from = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : undefined;
    let out = await Promise.all(rows.map((p) => this.present(p, links.filter((l) => l.providerId === p.id).map((l) => l.service.code), from)));
    if (q.service) out = out.filter((p) => p.services.includes(q.service!));
    if (q.emergency) out = out.filter((p) => p.isEmergency);
    return out.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || a.name.localeCompare(b.name));
  }

  async get(id: string) {
    const p = await this.providers.findOne({ where: { id, isActive: true } });
    if (!p) throw new NotFoundException('Klinik tidak ditemukan');
    const links = await this.ps.find({ where: { providerId: id }, relations: { service: true } });
    return this.present(p, links.map((l) => l.service.code));
  }

  async slots(id: string, date: string) {
    const p = await this.providers.findOne({ where: { id, isActive: true } });
    if (!p) throw new NotFoundException('Klinik tidak ditemukan');
    const taken = await this.bookings.query(
      `SELECT to_char(start_time,'HH24:MI') AS t FROM bookings WHERE provider_id=$1 AND booking_date=$2 AND status IN ('pending','confirmed')`,
      [id, date],
    );
    const busy = new Set(taken.map((r: { t: string }) => r.t));
    const now = wibNow();
    return {
      date, providerId: id, slotMinutes: p.slotMinutes,
      slots: p.slotTimes.map((t) => ({ time: t, available: !busy.has(t) && `${date}T${t}` > now.slice(0, 16) })),
    };
  }

  async serviceList() { return (await this.services.find({ where: { isActive: true }, order: { name: 'ASC' } })).map((s) => ({ code: s.code, name: s.name })); }
}

@Injectable()
export class BookingsService {
  constructor(
    @InjectRepository(Booking) private readonly bookings: Repository<Booking>,
    @InjectRepository(CareProvider) private readonly providers: Repository<CareProvider>,
    @InjectRepository(Screening) private readonly screenings: Repository<Screening>,
    private readonly pets: PetsService,
  ) {}

  private present(b: Booking, providerName?: string) {
    return {
      id: b.id, petId: b.petId, providerId: b.providerId, providerName: providerName ?? b.provider?.name ?? null,
      screeningId: b.screeningId ?? null, date: b.bookingDate, startTime: hhmm(b.startTime), endTime: hhmm(b.endTime),
      reason: b.reason ?? null, status: b.status, createdAt: b.createdAt,
    };
  }

  async create(userId: string, dto: CreateBookingDto) {
    await this.pets.owned(userId, dto.petId);
    const p = await this.providers.findOne({ where: { id: dto.providerId, isActive: true } });
    if (!p) throw new NotFoundException('Klinik tidak ditemukan');
    if (!p.slotTimes.includes(dto.startTime)) throw new BadRequestException('Jam tidak tersedia di klinik ini');
    const now = wibNow();
    if (`${dto.date}T${dto.startTime}` <= now.slice(0, 16)) throw new BadRequestException('Waktu booking sudah lewat');
    if (dto.date > new Date(Date.now() + WIB_MS + 90 * 864e5).toISOString().slice(0, 10)) throw new BadRequestException('Maksimal booking 90 hari ke depan');
    if (dto.screeningId) {
      const s = await this.screenings.findOne({ where: { id: dto.screeningId, userId, petId: dto.petId } });
      if (!s) throw new NotFoundException('Skrining tidak ditemukan');
    }
    try {
      const b = await this.bookings.save(this.bookings.create({
        userId, petId: dto.petId, providerId: p.id, screeningId: dto.screeningId ?? null, bookingDate: dto.date,
        startTime: dto.startTime, endTime: addMinutes(dto.startTime, p.slotMinutes), reason: dto.reason ?? null, status: 'pending',
      }));
      return this.present(b, p.name);
    } catch (e) {
      // dijaga index unik di database: slot klinik atau slot hewan sudah terisi
      if ((e as { code?: string }).code === '23505') throw new ConflictException('Slot ini sudah terisi atau hewan sudah punya booking di jam yang sama');
      throw e;
    }
  }

  async list(userId: string, q: BookingListQuery) {
    const [items, total] = await this.bookings.findAndCount({
      where: q.status ? { userId, status: q.status as Booking['status'] } : { userId },
      relations: { provider: true }, order: { bookingDate: 'DESC', startTime: 'DESC' }, ...skipTake(q),
    });
    return paged(items.map((b) => this.present(b)), total, q);
  }

  private async mine(userId: string, id: string) {
    const b = await this.bookings.findOne({ where: { id, userId }, relations: { provider: true } });
    if (!b) throw new NotFoundException('Booking tidak ditemukan');
    return b;
  }
  async get(userId: string, id: string) { return this.present(await this.mine(userId, id)); }

  async cancel(userId: string, id: string) {
    const b = await this.mine(userId, id);
    if (!['pending', 'confirmed'].includes(b.status)) throw new ConflictException('Booking tidak bisa dibatalkan');
    b.status = 'cancelled';
    b.cancelledAt = new Date();
    await this.bookings.save(b);
    return this.present(b);
  }
}

@Injectable()
export class PetLogsService {
  constructor(
    @InjectRepository(PetSession) private readonly sessions: Repository<PetSession>,
    @InjectRepository(FeedingLog) private readonly feeds: Repository<FeedingLog>,
    @InjectRepository(CareProvider) private readonly providers: Repository<CareProvider>,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly pets: PetsService,
  ) {}

  private presentSession(s: PetSession) {
    return {
      id: s.id, petId: s.petId, sessionType: s.sessionType, sessionTypeLabel: SESSION_TYPES[s.sessionType],
      date: s.sessionDate, time: hhmm(s.sessionTime), providerId: s.providerId ?? null, providerName: s.providerName ?? null,
      notes: s.notes ?? null, rating: s.rating ?? null, createdAt: s.createdAt,
    };
  }

  async createSession(userId: string, petId: string, dto: CreateSessionDto) {
    await this.pets.owned(userId, petId);
    if (!dto.providerId && !dto.providerName) throw new BadRequestException('Isi providerId atau providerName');
    let providerName = dto.providerName ?? null;
    if (dto.providerId) {
      const p = await this.providers.findOne({ where: { id: dto.providerId } });
      if (!p) throw new NotFoundException('Klinik tidak ditemukan');
      providerName = providerName ?? p.name;
    }
    if (dto.rating !== undefined && dto.rating * 2 !== Math.floor(dto.rating * 2)) throw new BadRequestException('Rating kelipatan 0.5');
    const s = await this.sessions.save(this.sessions.create({
      userId, petId, sessionType: dto.sessionType, sessionDate: dto.sessionDate, sessionTime: dto.sessionTime,
      providerId: dto.providerId ?? null, providerName, notes: dto.notes ?? null, rating: dto.rating ?? null,
    }));
    return this.presentSession(s);
  }

  async listSessions(userId: string, petId: string, q: PageQuery) {
    await this.pets.owned(userId, petId);
    const [items, total] = await this.sessions.findAndCount({
      where: { userId, petId }, order: { sessionDate: 'DESC', sessionTime: 'DESC' }, ...skipTake(q),
    });
    return paged(items.map((s) => this.presentSession(s)), total, q);
  }

  private async mySession(userId: string, petId: string, id: string) {
    const s = await this.sessions.findOne({ where: { id, petId, userId } });
    if (!s) throw new NotFoundException('Sesi tidak ditemukan');
    return s;
  }
  async updateSession(userId: string, petId: string, id: string, dto: UpdateSessionDto) {
    const s = await this.mySession(userId, petId, id);
    if (dto.rating !== undefined && dto.rating * 2 !== Math.floor(dto.rating * 2)) throw new BadRequestException('Rating kelipatan 0.5');
    Object.assign(s, dto);
    return this.presentSession(await this.sessions.save(s));
  }
  async deleteSession(userId: string, petId: string, id: string) {
    await this.mySession(userId, petId, id);
    await this.sessions.softDelete({ id, userId, petId });
    return null;
  }

  private presentFeed(f: FeedingLog) {
    return { id: f.id, petId: f.petId, fedAt: f.fedAt, foodType: f.foodType ?? null, amountGrams: f.amountGrams ?? null, notes: f.notes ?? null };
  }
  async createFeeding(userId: string, petId: string, dto: CreateFeedingDto) {
    await this.pets.owned(userId, petId);
    const at = dto.fedAt ? new Date(dto.fedAt) : new Date();
    if (at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Waktu makan tidak boleh di masa depan');
    const f = await this.feeds.save(this.feeds.create({
      userId, petId, fedAt: at, foodType: dto.foodType ?? null, amountGrams: dto.amountGrams ?? null, notes: dto.notes ?? null,
    }));
    return this.presentFeed(f);
  }
  async listFeedings(userId: string, petId: string, q: PageQuery) {
    await this.pets.owned(userId, petId);
    const [items, total] = await this.feeds.findAndCount({ where: { userId, petId }, order: { fedAt: 'DESC' }, ...skipTake(q) });
    return paged(items.map((f) => this.presentFeed(f)), total, q);
  }
  /** Statistik "Sesi Makan": jumlah hari ini (WIB) dan rata-rata per hari 7 hari terakhir. */
  async feedingStats(userId: string, petId: string) {
    await this.pets.owned(userId, petId);
    const [r] = await this.ds.query(
      `SELECT
         COUNT(*) FILTER (WHERE (fed_at AT TIME ZONE 'Asia/Jakarta')::date = (now() AT TIME ZONE 'Asia/Jakarta')::date) AS today,
         COUNT(*) FILTER (WHERE fed_at >= now() - interval '7 days') AS last7
       FROM feeding_logs WHERE user_id=$1 AND pet_id=$2`,
      [userId, petId],
    );
    return { today: Number(r.today), averagePerDay7d: Number((Number(r.last7) / 7).toFixed(1)) };
  }
  async deleteFeeding(userId: string, petId: string, id: string) {
    const f = await this.feeds.findOne({ where: { id, userId, petId } });
    if (!f) throw new NotFoundException('Catatan tidak ditemukan');
    await this.feeds.delete({ id, userId, petId });
    return null;
  }
}

@Controller()
export class CareController {
  constructor(private readonly cat: CareCatalogService, private readonly bk: BookingsService, private readonly logs: PetLogsService) {}

  @Public() @Get('providers') providers(@Query() q: NearbyQuery) { return this.cat.list(q); }
  @Public() @Get('providers/:id') provider(@Param('id', ParseUUIDPipe) id: string) { return this.cat.get(id); }
  @Public() @Get('providers/:id/slots') slots(@Param('id', ParseUUIDPipe) id: string, @Query() q: SlotsQuery) { return this.cat.slots(id, q.date); }
  @Public() @Get('care-services') services() { return this.cat.serviceList(); }

  @Post('bookings') book(@CurrentUser() u: AuthUser, @Body() dto: CreateBookingDto) { return this.bk.create(u.id, dto); }
  @Get('bookings') bookings(@CurrentUser() u: AuthUser, @Query() q: BookingListQuery) { return this.bk.list(u.id, q); }
  @Get('bookings/:id') booking(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.bk.get(u.id, id); }
  @Patch('bookings/:id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.bk.cancel(u.id, id); }

  @Post('pets/:petId/sessions')
  addSession(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Body() dto: CreateSessionDto) { return this.logs.createSession(u.id, p, dto); }
  @Get('pets/:petId/sessions')
  sessions(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Query() q: PageQuery) { return this.logs.listSessions(u.id, p, q); }
  @Patch('pets/:petId/sessions/:id')
  editSession(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSessionDto) {
    return this.logs.updateSession(u.id, p, id, dto);
  }
  @Delete('pets/:petId/sessions/:id')
  delSession(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Param('id', ParseUUIDPipe) id: string) { return this.logs.deleteSession(u.id, p, id); }

  @Post('pets/:petId/feedings')
  addFeeding(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Body() dto: CreateFeedingDto) { return this.logs.createFeeding(u.id, p, dto); }
  @Get('pets/:petId/feedings/stats')
  feedStats(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string) { return this.logs.feedingStats(u.id, p); }
  @Get('pets/:petId/feedings')
  feedings(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Query() q: PageQuery) { return this.logs.listFeedings(u.id, p, q); }
  @Delete('pets/:petId/feedings/:id')
  delFeeding(@CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) p: string, @Param('id', ParseUUIDPipe) id: string) { return this.logs.deleteFeeding(u.id, p, id); }
}

@Module({
  imports: [PetsModule, TypeOrmModule.forFeature([CareProvider, CareService, ProviderService, Booking, PetSession, FeedingLog, Screening])],
  controllers: [CareController],
  providers: [CareCatalogService, BookingsService, PetLogsService],
  exports: [CareCatalogService],
})
export class CareModule {}
