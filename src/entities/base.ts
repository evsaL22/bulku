import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  JoinColumn,
  ManyToOne,
  Relation,
  UpdateDateColumn,
  ValueTransformer,
} from 'typeorm';
import type { Pet } from './pets.entity';

/** numeric PostgreSQL dikembalikan sebagai string; ubah jadi number di JS. */
export const numeric: ValueTransformer = {
  to: (v?: number | null) => v,
  from: (v?: string | null) => (v === null || v === undefined ? v : Number(v)),
};

/** Semua waktu memakai timestamptz agar tidak ada geser zona waktu. */
export abstract class Timestamps {
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}

export abstract class SoftTimestamps extends Timestamps {
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt?: Date | null;
}

/**
 * Dasar untuk semua data yang menempel pada hewan milik user.
 * Foreign key KOMPOSIT (pet_id, user_id) -> pets(id, owner_id) membuat database
 * sendiri menolak data yang menunjuk hewan milik user lain.
 */
export abstract class PetOwned extends Timestamps {
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'uuid' })
  petId: string;

  @ManyToOne('Pet', { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn([
    { name: 'pet_id', referencedColumnName: 'id' },
    { name: 'user_id', referencedColumnName: 'ownerId' },
  ])
  pet: Relation<Pet>;
}
