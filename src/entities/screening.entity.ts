import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from 'typeorm';
import { PetOwned, Timestamps } from './base';
import { Condition, Symptom, Urgency } from './knowledge.entity';

@Entity('screening_questions')
@Check('CK_sq_kind', `"kind" IN ('symptom','duration','red_flag')`)
export class ScreeningQuestion extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** boleh memuat {pet_name} */
  @Column({ type: 'text' })
  text: string;

  @Column({ type: 'varchar', length: 20 })
  kind: 'symptom' | 'duration' | 'red_flag';

  @Index({ unique: true })
  @Column({ type: 'int' })
  orderNo: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('screening_options')
@Unique(['questionId', 'orderNo'])
export class ScreeningOption extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  questionId: string;

  @ManyToOne(() => ScreeningQuestion, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'question_id' })
  question: Relation<ScreeningQuestion>;

  @Column({ type: 'text' })
  label: string;

  @Column({ type: 'int' })
  orderNo: number;

  /** pilihan ini mengaktifkan gejala mana (untuk pertanyaan kind=symptom) */
  @Column({ type: 'uuid', nullable: true })
  symptomId?: string | null;

  @ManyToOne(() => Symptom, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'symptom_id' })
  symptom?: Relation<Symptom> | null;

  /** tambahan poin keparahan (kind=duration). >=2 menaikkan urgensi ke 'urgent'. */
  @Column({ type: 'int', default: 0 })
  severityPoints: number;

  /** memilih opsi ini = tanda bahaya -> hasil darurat */
  @Column({ type: 'boolean', default: false })
  isRedFlag: boolean;
}

@Entity('screenings')
@Check('CK_screenings_type', `"type" IN ('symptom_chat','skin_scan','breed_scan')`)
@Check('CK_screenings_status', `"status" IN ('in_progress','completed','cancelled')`)
@Check('CK_screenings_triage', `"triage_level" IS NULL OR "triage_level" IN ('routine','urgent','emergency')`)
@Index(['userId', 'createdAt'])
@Index(['petId', 'createdAt'])
export class Screening extends PetOwned {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  type: 'symptom_chat' | 'skin_scan' | 'breed_scan';

  @Column({ type: 'varchar', length: 20, default: 'in_progress' })
  status: 'in_progress' | 'completed' | 'cancelled';

  @Column({ type: 'varchar', length: 15, nullable: true })
  triageLevel?: Urgency | null;

  @Column({ type: 'boolean', default: false })
  isEmergency: boolean;

  @Column({ type: 'text', nullable: true })
  summary?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt?: Date | null;
}

@Entity('screening_answers')
@Unique(['screeningId', 'questionId'])
export class ScreeningAnswer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  screeningId: string;

  @ManyToOne(() => Screening, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'screening_id' })
  screening: Relation<Screening>;

  @Column({ type: 'uuid' })
  questionId: string;

  @ManyToOne(() => ScreeningQuestion, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'question_id' })
  question: Relation<ScreeningQuestion>;

  @Column({ type: 'uuid' })
  optionId: string;

  @ManyToOne(() => ScreeningOption, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'option_id' })
  option: Relation<ScreeningOption>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}

@Entity('screening_results')
@Unique(['screeningId', 'conditionId'])
export class ScreeningResult {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  screeningId: string;

  @ManyToOne(() => Screening, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'screening_id' })
  screening: Relation<Screening>;

  @Column({ type: 'uuid' })
  conditionId: string;

  @ManyToOne(() => Condition, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'condition_id' })
  condition: Relation<Condition>;

  @Column({ type: 'int' })
  score: number;

  @Column({ type: 'int' })
  rank: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}

/** Foto yang diunggah (pindai kulit/ras/foto profil hewan). File ada di folder privat. */
@Entity('scan_images')
@Check('CK_scan_purpose', `"purpose" IN ('breed','skin','profile')`)
@Check(
  'CK_scan_status',
  `"analysis_status" IN ('pending','done','failed','not_configured')`,
)
@Index(['userId', 'createdAt'])
export class ScanImage extends PetOwned {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  screeningId?: string | null;

  @ManyToOne(() => Screening, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'screening_id' })
  screening?: Relation<Screening> | null;

  @Column({ type: 'varchar', length: 10 })
  purpose: 'breed' | 'skin' | 'profile';

  /** nama acak di folder upload, bukan nama asli dari user */
  @Column({ type: 'varchar', length: 255 })
  filePath: string;

  @Column({ type: 'varchar', length: 40 })
  mimeType: string;

  @Column({ type: 'int' })
  sizeBytes: number;

  @Column({ type: 'char', length: 64 })
  sha256: string;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  analysisStatus: 'pending' | 'done' | 'failed' | 'not_configured';

  /** keluaran model, mis. { label, confidence, provider } */
  @Column({ type: 'jsonb', nullable: true })
  analysis?: Record<string, unknown> | null;
}
