import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Module,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import {
  IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf,
} from 'class-validator';
import { memoryStorage } from 'multer';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { FilesService, MAX_UPLOAD_BYTES } from '../../common/files.service';
import { Trim } from '../../common/validation';
import { AnimalType, Breed, Pet } from '../../entities/pets.entity';

const todayIso = () => new Date().toISOString().slice(0, 10);

export class CreatePetDto {
  @Trim() @IsString() @Length(1, 80) name: string;
  @IsUUID() animalTypeId: string;
  @IsOptional() @IsUUID() breedId?: string;
  @IsOptional() @Trim() @IsString() @Length(1, 80) customBreed?: string;
  @IsIn(['jantan', 'betina']) sex: 'jantan' | 'betina';
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999) weightKg: number;
  @IsOptional() @IsDateString({ strict: true }) birthDate?: string;
}

export class UpdatePetDto {
  @IsOptional() @Trim() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsUUID() animalTypeId?: string;
  @ValidateIf((o) => o.breedId !== null) @IsOptional() @IsUUID() breedId?: string | null;
  @IsOptional() @Trim() @IsString() @Length(1, 80) customBreed?: string;
  @IsOptional() @IsIn(['jantan', 'betina']) sex?: 'jantan' | 'betina';
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999) weightKg?: number;
  @IsOptional() @IsDateString({ strict: true }) birthDate?: string;
}

function ageYears(birth?: string | null): number | null {
  if (!birth) return null;
  const ms = Date.now() - new Date(birth).getTime();
  return Math.max(0, Math.floor((ms / (365.25 * 24 * 3600 * 1000)) * 10) / 10);
}

export function presentPet(p: Pet) {
  return {
    id: p.id,
    name: p.name,
    animalType: p.animalType ? { id: p.animalType.id, name: p.animalType.name } : { id: p.animalTypeId },
    breed: p.breed ? { id: p.breed.id, name: p.breed.name } : null,
    customBreed: p.customBreed ?? null,
    breedName: p.breed?.name ?? p.customBreed ?? 'Tidak diketahui',
    sex: p.sex,
    weightKg: p.weightKg,
    birthDate: p.birthDate ?? null,
    age: ageYears(p.birthDate),
    hasPhoto: !!p.photoPath,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

@Injectable()
export class PetsService {
  constructor(
    @InjectRepository(Pet) private readonly pets: Repository<Pet>,
    @InjectRepository(AnimalType) private readonly types: Repository<AnimalType>,
    @InjectRepository(Breed) private readonly breeds: Repository<Breed>,
    private readonly files: FilesService,
  ) {}

  /** SATU-SATUNYA pintu akses hewan: selalu dibatasi pemilik. 404 (bukan 403) agar keberadaan data milik orang lain tidak bocor. */
  async owned(ownerId: string, id: string): Promise<Pet> {
    const pet = await this.pets.findOne({ where: { id, ownerId }, relations: { animalType: true, breed: true } });
    if (!pet) throw new NotFoundException('Hewan tidak ditemukan');
    return pet;
  }

  private async checkRefs(animalTypeId: string, breedId?: string | null) {
    const t = await this.types.findOne({ where: { id: animalTypeId, isActive: true } });
    if (!t) throw new BadRequestException('Jenis hewan tidak valid');
    if (breedId) {
      const b = await this.breeds.findOne({ where: { id: breedId, isActive: true } });
      if (!b || b.animalTypeId !== animalTypeId) throw new BadRequestException('Ras tidak sesuai dengan jenis hewan');
    }
  }

  private checkBirth(d?: string) {
    if (d && d > todayIso()) throw new BadRequestException('Tanggal lahir tidak boleh di masa depan');
  }

  async list(ownerId: string) {
    const rows = await this.pets.find({
      where: { ownerId }, relations: { animalType: true, breed: true }, order: { createdAt: 'DESC' }, take: 200,
    });
    return rows.map(presentPet);
  }

  async get(ownerId: string, id: string) {
    return presentPet(await this.owned(ownerId, id));
  }

  async create(ownerId: string, dto: CreatePetDto) {
    this.checkBirth(dto.birthDate);
    await this.checkRefs(dto.animalTypeId, dto.breedId);
    if (dto.breedId && dto.customBreed) throw new BadRequestException('Pilih salah satu: breedId atau customBreed');
    const count = await this.pets.count({ where: { ownerId } });
    if (count >= 50) throw new ConflictException('Batas jumlah hewan tercapai');
    const pet = await this.pets.save(this.pets.create({ ...dto, ownerId }));
    return this.get(ownerId, pet.id);
  }

  async update(ownerId: string, id: string, dto: UpdatePetDto) {
    const pet = await this.owned(ownerId, id);
    this.checkBirth(dto.birthDate);
    const typeId = dto.animalTypeId ?? pet.animalTypeId;
    const breedId = dto.breedId === undefined ? (dto.animalTypeId ? null : pet.breedId) : dto.breedId;
    await this.checkRefs(typeId, breedId);
    if (breedId && dto.customBreed) throw new BadRequestException('Pilih salah satu: breedId atau customBreed');
    const patch: Partial<Pet> = { ...dto, animalTypeId: typeId, breedId: breedId ?? null };
    if (breedId) patch.customBreed = null;
    await this.pets.update({ id, ownerId }, patch as never);
    return this.get(ownerId, id);
  }

  async remove(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    await this.pets.softDelete({ id, ownerId });
    return null;
  }

  async setPhoto(ownerId: string, id: string, file?: Express.Multer.File) {
    const pet = await this.owned(ownerId, id);
    const saved = await this.files.saveImage(file, `pets/${ownerId}`);
    const old = pet.photoPath;
    await this.pets.update({ id, ownerId }, { photoPath: saved.filePath });
    await this.files.remove(old);
    return this.get(ownerId, id);
  }

  async photo(ownerId: string, id: string): Promise<StreamableFile> {
    const pet = await this.owned(ownerId, id);
    if (!pet.photoPath) throw new NotFoundException('Belum ada foto');
    const ext = pet.photoPath.split('.').pop();
    return this.files.stream(pet.photoPath, ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
  }

  async catalog() {
    const types = await this.types.find({ where: { isActive: true }, order: { sortOrder: 'ASC', name: 'ASC' } });
    const breeds = await this.breeds.find({ where: { isActive: true }, order: { name: 'ASC' } });
    return types.map((t) => ({
      id: t.id,
      name: t.name,
      breeds: breeds.filter((b) => b.animalTypeId === t.id).map((b) => ({ id: b.id, name: b.name })),
    }));
  }
}

@Controller()
export class PetsController {
  constructor(private readonly svc: PetsService) {}

  /** daftar jenis + ras untuk dropdown form hewan */
  @Public()
  @Get('animal-types')
  catalog() {
    return this.svc.catalog();
  }

  @Get('pets') list(@CurrentUser() u: AuthUser) { return this.svc.list(u.id); }
  @Post('pets') create(@CurrentUser() u: AuthUser, @Body() dto: CreatePetDto) { return this.svc.create(u.id, dto); }
  @Get('pets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u.id, id); }
  @Patch('pets/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePetDto) {
    return this.svc.update(u.id, id, dto);
  }
  @Delete('pets/:id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u.id, id); }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pets/:id/photo')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  photo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() f?: Express.Multer.File) {
    return this.svc.setPhoto(u.id, id, f);
  }
  @Get('pets/:id/photo') getPhoto(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.photo(u.id, id);
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([Pet, AnimalType, Breed])],
  controllers: [PetsController],
  providers: [PetsService],
  exports: [PetsService],
})
export class PetsModule {}
