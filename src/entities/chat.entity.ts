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
} from 'typeorm';
import { numeric, PetOwned } from './base';
import { Screening } from './screening.entity';

@Entity('chat_conversations')
@Check('CK_chat_conv_status', `"status" IN ('open','closed')`)
@Index(['userId', 'updatedAt'])
export class ChatConversation extends PetOwned {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** percakapan lanjutan dari hasil skrining tertentu (opsional) */
  @Column({ type: 'uuid', nullable: true })
  screeningId?: string | null;

  @ManyToOne(() => Screening, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'screening_id' })
  screening?: Relation<Screening> | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  title?: string | null;

  @Column({ type: 'varchar', length: 10, default: 'open' })
  status: 'open' | 'closed';

  /** pernah ada pesan yang ditandai darurat */
  @Column({ type: 'boolean', default: false })
  emergencyFlagged: boolean;
}

@Entity('chat_messages')
@Check('CK_chat_msg_role', `"role" IN ('user','assistant','system')`)
@Index(['conversationId', 'createdAt'])
export class ChatMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  conversationId: string;

  @ManyToOne(() => ChatConversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation: Relation<ChatConversation>;

  @Column({ type: 'varchar', length: 10 })
  role: 'user' | 'assistant' | 'system';

  @Column({ type: 'text' })
  content: string;

  /** emergency | refuse_medication | out_of_scope | unsupported_species | answer | retrieval_only | unavailable */
  @Column({ type: 'varchar', length: 30, nullable: true })
  mode?: string | null;

  /** none | emergency | book_vet | symptom_check */
  @Column({ type: 'varchar', length: 20, nullable: true })
  action?: string | null;

  @Column({ type: 'numeric', precision: 5, scale: 3, nullable: true, transformer: numeric })
  topScore?: number | null;

  /** layanan yang menjawab, mis. rag_service / rule_based */
  @Column({ type: 'varchar', length: 30, nullable: true })
  provider?: string | null;

  /** ringkasan sumber yang dipakai: [{source, topic, score}] */
  @Column({ type: 'jsonb', nullable: true })
  sources?: Array<Record<string, unknown>> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
