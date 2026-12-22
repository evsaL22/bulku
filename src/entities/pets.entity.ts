import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from 'typeorm';
import { numeric, SoftTimestamps, Timestamps } from './base';
import { User } from './account.entity';

@Entity('animal_types')
export class AnimalType extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 50 })
  name: string;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('breeds')
@Unique(['animalTypeId', 'name'])
export class Breed extends Timestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  animalTypeId: string;

  @ManyToOne(() => AnimalType, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'animal_type_id' })
  animalType: Relation<AnimalType>;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('pets')
@Unique('UQ_pets_id_owner', ['id', 'ownerId']) // target FK komposit milik tabel lain
@Check('CK_pets_sex', `"sex" IN ('jantan','betina')`)
@Check('CK_pets_weight', `"weight_kg" > 0 AND "weight_kg" < 1000`)
@Index(['ownerId'])
export class Pet extends SoftTimestamps {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  ownerId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'owner_id' })
  owner: Relation<User>;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'uuid' })
  animalTypeId: string;

  @ManyToOne(() => AnimalType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'animal_type_id' })
  animalType: Relation<AnimalType>;

  @Column({ type: 'uuid', nullable: true })
  breedId?: string | null;

  @ManyToOne(() => Breed, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'breed_id' })
  breed?: Relation<Breed> | null;

  /** dipakai bila ras tidak ada di daftar ("Tidak diketahui" jika kosong) */
  @Column({ type: 'varchar', length: 80, nullable: true })
  customBreed?: string | null;

  @Column({ type: 'varchar', length: 10 })
  sex: 'jantan' | 'betina';

  @Column({ type: 'numeric', precision: 6, scale: 2, transformer: numeric })
  weightKg: number;

  /** perkiraan; API tetap mengirim "age" (tahun) agar Flutter tidak berubah */
  @Column({ type: 'date', nullable: true })
  birthDate?: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  photoPath?: string | null;
}
