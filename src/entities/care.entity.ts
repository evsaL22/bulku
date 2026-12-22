import {
  Check,
  Column,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Relation,
} from 'typeorm';
import { numeric, PetOwned, SoftTimestamps, Timestamps } from './base';
import { Screening } from './screening.entity';

export const SESSION_TYPES = {
  grooming: 'Grooming',
  kunjungan_dokter: 'Kunjungan dokter',
  vaksinasi: 'Vaksinasi',
  pemeriksaan: 'Pemeriksaan',
  pelatihan: 'Pelatihan',
} as const;
export type SessionType = keyof typeof SESSION_TYPES;

@Entity('care_services')
export class CareService extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('care_providers')
@Check('CK_provider_lat', `"latitude" BETWEEN -90 AND 90`)
@Check('CK_provider_lng', `"longitude" BETWEEN -180 AND 180`)
export class CareProvider extends SoftTimestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  tagline?: string | null;

  @Column({ type: 'text' })
  address: string;

  /** jarak dan menit tempuh dihitung dari lokasi user, tidak disimpan */
  @Column({ type: 'numeric', precision: 9, scale: 6, transformer: numeric })
  latitude: number;

  @Column({ type: 'numeric', precision: 9, scale: 6, transformer: numeric })
  longitude: number;

  @Column({ type: 'varchar', length: 25, nullable: true })
  phone?: string | null;

  @Column({ type: 'time', nullable: true })
  openTime?: string | null;

  @Column({ type: 'time', nullable: true })
  closeTime?: string | null;

  @Column({ type: 'boolean', default: false })
  is24h: boolean;

  @Column({ type: 'boolean', default: false })
  isEmergency: boolean;

  /** jam mulai kunjungan yang ditawarkan (format HH:MM) */
  @Column({
    type: 'varchar',
    length: 5,
    array: true,
    default: () => `ARRAY['16:00','18:00','20:00']`,
  })
  slotTimes: string[];

  @Column({ type: 'int', default: 30 })
  slotMinutes: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('provider_services')
export class ProviderService {
  @PrimaryColumn({ type: 'uuid' })
  providerId: string;

  @PrimaryColumn({ type: 'uuid' })
  serviceId: string;

  @ManyToOne(() => CareProvider, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'provider_id' })
  provider: Relation<CareProvider>;

  @ManyToOne(() => CareService, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'service_id' })
  service: Relation<CareService>;
}

/**
 * Satu slot (klinik + tanggal + jam) hanya bisa dipegang satu booking aktif,
 * dan satu hewan tidak bisa punya dua booking aktif di jam yang sama.
 * Dijaga oleh database lewat dua partial unique index.
 */
@Entity('bookings')
@Check('CK_bookings_status', `"status" IN ('pending','confirmed','cancelled','completed','no_show')`)
@Check('CK_bookings_time', `"end_time" > "start_time"`)
@Index('UQ_bookings_provider_slot', ['providerId', 'bookingDate', 'startTime'], {
  unique: true,
  where: `"status" IN ('pending','confirmed')`,
})
@Index('UQ_bookings_pet_slot', ['petId', 'bookingDate', 'startTime'], {
  unique: true,
  where: `"status" IN ('pending','confirmed')`,
})
@Index(['userId', 'bookingDate'])
export class Booking extends PetOwned {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  providerId: string;

  @ManyToOne(() => CareProvider, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'provider_id' })
  provider: Relation<CareProvider>;

  /** skrining yang melatarbelakangi kunjungan (opsional) */
  @Column({ type: 'uuid', nullable: true })
  screeningId?: string | null;

  @ManyToOne(() => Screening, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'screening_id' })
  screening?: Relation<Screening> | null;

  @Column({ type: 'date' })
  bookingDate: string;

  @Column({ type: 'time' })
  startTime: string;

  @Column({ type: 'time' })
  endTime: string;

  @Column({ type: 'text', nullable: true })
  reason?: string | null;

  @Column({ type: 'varchar', length: 12, default: 'pending' })
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed' | 'no_show';

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt?: Date | null;
}

/** Riwayat Sesi di detail hewan. */
@Entity('pet_sessions')
@Check(
  'CK_pet_sessions_type',
  `"session_type" IN ('grooming','kunjungan_dokter','vaksinasi','pemeriksaan','pelatihan')`,
)
@Check(
  'CK_pet_sessions_rating',
  `"rating" IS NULL OR ("rating" BETWEEN 0.5 AND 5 AND ("rating" * 2) = FLOOR("rating" * 2))`,
)
@Check('CK_pet_sessions_provider', `"provider_id" IS NOT NULL OR "provider_name" IS NOT NULL`)
@Index(['petId', 'sessionDate'])
export class PetSession extends PetOwned {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  sessionType: SessionType;

  @Column({ type: 'date' })
  sessionDate: string;

  @Column({ type: 'time' })
  sessionTime: string;

  @Column({ type: 'uuid', nullable: true })
  providerId?: string | null;

  @ManyToOne(() => CareProvider, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'provider_id' })
  provider?: Relation<CareProvider> | null;

  /** nama bebas bila petshop tidak ada di daftar klinik */
  @Column({ type: 'varchar', length: 150, nullable: true })
  providerName?: string | null;

  @Column({ type: 'uuid', nullable: true })
  bookingId?: string | null;

  @ManyToOne(() => Booking, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'booking_id' })
  booking?: Relation<Booking> | null;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;

  /** 0.5 - 5, kelipatan 0.5 */
  @Column({ type: 'numeric', precision: 2, scale: 1, nullable: true, transformer: numeric })
  rating?: number | null;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt?: Date | null;
}

/** Catatan sesi makan hewan (statistik "Sesi Makan"). */
@Entity('feeding_logs')
@Check('CK_feeding_amount', `"amount_grams" IS NULL OR "amount_grams" > 0`)
@Index(['petId', 'fedAt'])
export class FeedingLog extends PetOwned {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'timestamptz' })
  fedAt: Date;

  @Column({ type: 'varchar', length: 80, nullable: true })
  foodType?: string | null;

  @Column({ type: 'int', nullable: true })
  amountGrams?: number | null;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
