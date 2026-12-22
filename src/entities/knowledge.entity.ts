import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from 'typeorm';
import { SoftTimestamps, Timestamps } from './base';
import { User } from './account.entity';

export type Urgency = 'routine' | 'urgent' | 'emergency';

/** Gejala yang bisa dipilih pada kuesioner skrining. */
@Entity('symptoms')
export class Symptom extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

/** "Penyakit" / kondisi yang mungkin. Hasil skrining selalu bukan diagnosis. */
@Entity('conditions')
@Check('CK_conditions_urgency', `"urgency" IN ('routine','urgent','emergency')`)
export class Condition extends SoftTimestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 80 })
  slug: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({ type: 'varchar', length: 15, default: 'routine' })
  urgency: Urgency;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  /** diperiksa dokter hewan? (wajib true sebelum dipakai sungguhan) */
  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt?: Date | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  reviewedBy?: string | null;
}

@Entity('condition_symptoms')
export class ConditionSymptom {
  @PrimaryColumn({ type: 'uuid' })
  conditionId: string;

  @PrimaryColumn({ type: 'uuid' })
  symptomId: string;

  @ManyToOne(() => Condition, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'condition_id' })
  condition: Relation<Condition>;

  @ManyToOne(() => Symptom, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'symptom_id' })
  symptom: Relation<Symptom>;

  /** seberapa kuat gejala ini menunjuk ke kondisi tersebut (1-10) */
  @Column({ type: 'int', default: 1 })
  weight: number;
}

@Entity('condition_care_steps')
@Unique(['conditionId', 'stepOrder'])
export class ConditionCareStep extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  conditionId: string;

  @ManyToOne(() => Condition, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'condition_id' })
  condition: Relation<Condition>;

  @Column({ type: 'int' })
  stepOrder: number;

  @Column({ type: 'text' })
  text: string;
}

/** Aturan keselamatan untuk chatbot. Diedit admin, tanpa mengubah kode. */
@Entity('safety_rules')
@Check('CK_safety_rules_type', `"type" IN ('emergency','refuse_medication')`)
// unik per (type, phrase, species) dengan species NULL dianggap sama: lihat migrasi SafetyRuleUnique
@Index('UQ_safety_rules_phrase', { synchronize: false })
export class SafetyRule extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 25 })
  type: 'emergency' | 'refuse_medication';

  /** frasa biasa (bukan regex), huruf kecil. Contoh: "kencing berdarah" */
  @Column({ type: 'varchar', length: 120 })
  phrase: string;

  /** null = berlaku untuk semua hewan; contoh lain: 'kelinci' */
  @Column({ type: 'varchar', length: 30, nullable: true })
  species?: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

/**
 * Basis pengetahuan berbahasa Indonesia (kb_indonesia.csv) yang bisa diedit admin.
 * Layanan RAG memuat isinya saat start dan saat /reindex dipanggil.
 */
@Entity('kb_entries')
@Unique(['topic', 'species'])
export class KbEntry extends SoftTimestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 200 })
  topic: string;

  /** kucing | anjing | kelinci | hamster | umum */
  @Column({ type: 'varchar', length: 30 })
  species: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt?: Date | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedById?: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'reviewed_by_id' })
  reviewedBy?: Relation<User> | null;
}
