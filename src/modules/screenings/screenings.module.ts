import {
  BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe,
  Post, Query, ConflictException, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { InjectDataSource, InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { memoryStorage } from 'multer';
import { DataSource, Repository } from 'typeorm';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { FilesService, MAX_UPLOAD_BYTES } from '../../common/files.service';
import { PageQuery, paged, skipTake } from '../../common/validation';
import { Condition, ConditionCareStep, ConditionSymptom, Symptom, Urgency } from '../../entities/knowledge.entity';
import { Pet } from '../../entities/pets.entity';
import {
  ScanImage, Screening, ScreeningAnswer, ScreeningOption, ScreeningQuestion, ScreeningResult,
} from '../../entities/screening.entity';
import { PetsModule, PetsService } from '../pets/pets.module';

export const DISCLAIMER =
  'Hasil ini hanya skrining awal, bukan diagnosis. Untuk kepastian, periksakan hewan ke dokter hewan.';
const RANK: Record<Urgency, number> = { routine: 0, urgent: 1, emergency: 2 };

export class StartScreeningDto {
  @IsUUID() petId: string;
  @IsOptional() @IsIn(['symptom_chat']) type?: 'symptom_chat';
}
export class AnswerDto {
  @IsUUID() questionId: string;
  @IsUUID() optionId: string;
}
export class ListQuery extends PageQuery {
  @IsOptional() @IsUUID() petId?: string;
}

/** Penyedia analisis foto. Default 'none' -> "belum dikonfigurasi" (tidak ada panggilan API berbayar). */
export interface VisionProvider {
  readonly name: string;
  analyze(image: Buffer, purpose: string): Promise<{ status: 'done' | 'failed'; analysis: Record<string, unknown> }>;
}

@Injectable()
export class ScreeningsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(Screening) private readonly screenings: Repository<Screening>,
    @InjectRepository(ScreeningQuestion) private readonly questions: Repository<ScreeningQuestion>,
    @InjectRepository(ScreeningOption) private readonly options: Repository<ScreeningOption>,
    @InjectRepository(ScreeningAnswer) private readonly answers: Repository<ScreeningAnswer>,
    @InjectRepository(ScreeningResult) private readonly results: Repository<ScreeningResult>,
    @InjectRepository(Condition) private readonly conditions: Repository<Condition>,
    @InjectRepository(ConditionCareStep) private readonly steps: Repository<ConditionCareStep>,
    private readonly pets: PetsService,
  ) {}

  /** Opsi dikirim TANPA bobot / penanda red flag supaya logika penilaian tidak bocor ke klien. */
  async listQuestions(petName?: string) {
    const qs = await this.questions.find({ where: { isActive: true }, order: { orderNo: 'ASC' } });
    const ops = await this.options.find({ order: { orderNo: 'ASC' } });
    return qs.map((q) => ({
      id: q.id,
      order: q.orderNo,
      text: q.text.replace('{pet_name}', petName ?? 'hewanmu'),
      options: ops.filter((o) => o.questionId === q.id).map((o) => ({ id: o.id, label: o.label })),
    }));
  }

  async start(userId: string, dto: StartScreeningDto) {
    const pet = await this.pets.owned(userId, dto.petId);
    const s = await this.screenings.save(
      this.screenings.create({ userId, petId: pet.id, type: 'symptom_chat', status: 'in_progress' }),
    );
    return { id: s.id, status: s.status, petId: pet.id, questions: await this.listQuestions(pet.name) };
  }

  private async mine(userId: string, id: string): Promise<Screening> {
    const s = await this.screenings.findOne({ where: { id, userId } });
    if (!s) throw new NotFoundException('Skrining tidak ditemukan');
    return s;
  }

  async answer(userId: string, id: string, dto: AnswerDto) {
    const s = await this.mine(userId, id);
    if (s.status !== 'in_progress') throw new ConflictException('Skrining sudah selesai');
    const opt = await this.options.findOne({ where: { id: dto.optionId, questionId: dto.questionId } });
    const q = await this.questions.findOne({ where: { id: dto.questionId, isActive: true } });
    if (!opt || !q) throw new BadRequestException('Pertanyaan / pilihan tidak valid');
    await this.ds.query(
      `INSERT INTO screening_answers (screening_id, question_id, option_id) VALUES ($1,$2,$3)
       ON CONFLICT (screening_id, question_id) DO UPDATE SET option_id = EXCLUDED.option_id`,
      [id, dto.questionId, dto.optionId],
    );
    return { answered: await this.answers.count({ where: { screeningId: id } }) };
  }

  async complete(userId: string, id: string) {
    const s = await this.mine(userId, id);
    if (s.status === 'completed') return this.detail(userId, id);
    if (s.status !== 'in_progress') throw new ConflictException('Skrining tidak bisa diselesaikan');

    const active = await this.questions.find({ where: { isActive: true } });
    const given = await this.answers.find({ where: { screeningId: id }, relations: { option: true } });
    const answered = new Set(given.map((a) => a.questionId));
    if (active.some((q) => !answered.has(q.id))) throw new BadRequestException('Semua pertanyaan harus dijawab dulu');

    const redFlag = given.some((a) => a.option.isRedFlag);
    const severity = given.reduce((n, a) => n + a.option.severityPoints, 0);
    const symptomIds = given.map((a) => a.option.symptomId).filter(Boolean) as string[];

    const rows: Array<{ condition_id: string; score: string }> = symptomIds.length
      ? await this.ds.query(
          `SELECT cs.condition_id, SUM(cs.weight) AS score FROM condition_symptoms cs
             JOIN conditions c ON c.id = cs.condition_id AND c.is_active AND c.deleted_at IS NULL
            WHERE cs.symptom_id = ANY($1) GROUP BY cs.condition_id ORDER BY score DESC LIMIT 3`,
          [symptomIds],
        )
      : [];
    const conds = rows.length ? await this.conditions.findByIds(rows.map((r) => r.condition_id)) : [];

    let triage: Urgency = 'routine';
    if (conds.length) triage = conds.find((c) => c.id === rows[0].condition_id)!.urgency;
    if (severity >= 2 && RANK[triage] < RANK.urgent) triage = 'urgent';
    if (redFlag) triage = 'emergency';

    await this.ds.transaction(async (m) => {
      for (const [i, r] of rows.entries()) {
        await m.insert(ScreeningResult, { screeningId: id, conditionId: r.condition_id, score: Number(r.score), rank: i + 1 });
      }
      await m.update(Screening, { id, userId }, {
        status: 'completed', triageLevel: triage, isEmergency: triage === 'emergency',
        completedAt: new Date(),
        summary: conds.find((c) => c.id === rows[0]?.condition_id)?.name ?? null,
      });
    });
    return this.detail(userId, id);
  }

  async detail(userId: string, id: string) {
    const s = await this.mine(userId, id);
    const res = await this.results.find({ where: { screeningId: id }, relations: { condition: true }, order: { rank: 'ASC' } });
    const steps = res.length
      ? await this.steps.find({ where: res.map((r) => ({ conditionId: r.conditionId })), order: { stepOrder: 'ASC' } })
      : [];
    const emergency = s.triageLevel === 'emergency';
    return {
      id: s.id, petId: s.petId, type: s.type, status: s.status,
      triageLevel: s.triageLevel ?? null, isEmergency: s.isEmergency, summary: s.summary ?? null,
      completedAt: s.completedAt ?? null, createdAt: s.createdAt,
      results: res.map((r) => ({
        rank: r.rank,
        condition: { id: r.condition.id, name: r.condition.name, description: r.condition.description, urgency: r.condition.urgency },
        careSteps: emergency ? [] : steps.filter((x) => x.conditionId === r.conditionId).map((x) => x.text),
      })),
      // tombol UI di Flutter: emergency -> Perawatan Darurat, urgent -> booking, routine -> perawatan di rumah
      action: emergency ? 'emergency' : s.triageLevel === 'urgent' ? 'book_vet' : s.status === 'completed' ? 'home_care' : 'none',
      disclaimer: DISCLAIMER,
    };
  }

  async list(userId: string, q: ListQuery) {
    const where = q.petId ? { userId, petId: q.petId } : { userId };
    const [items, total] = await this.screenings.findAndCount({ where, order: { createdAt: 'DESC' }, ...skipTake(q) });
    return paged(items.map((s) => ({
      id: s.id, petId: s.petId, type: s.type, status: s.status, triageLevel: s.triageLevel ?? null,
      summary: s.summary ?? null, createdAt: s.createdAt,
    })), total, q);
  }
}

@Injectable()
export class ScansService {
  constructor(
    @InjectRepository(ScanImage) private readonly scans: Repository<ScanImage>,
    private readonly pets: PetsService,
    private readonly files: FilesService,
  ) {}

  private provider(): string { return process.env.VISION_PROVIDER ?? 'none'; }

  async upload(userId: string, petId: string, purpose: string, file?: Express.Multer.File) {
    if (!['breed', 'skin', 'profile'].includes(purpose)) throw new BadRequestException('purpose harus breed, skin, atau profile');
    await this.pets.owned(userId, petId);
    const saved = await this.files.saveImage(file, `scans/${userId}`);
    // Penyedia AI belum dipilih: status "not_configured". Titik sambung penyedia nyata ada di sini.
    const row = await this.scans.save(this.scans.create({
      userId, petId, purpose: purpose as ScanImage['purpose'], ...saved,
      analysisStatus: 'not_configured',
      analysis: { provider: this.provider(), message: 'Analisis foto belum diaktifkan. Foto tersimpan aman.' },
    }));
    return this.present(row);
  }

  present(s: ScanImage) {
    return { id: s.id, petId: s.petId, purpose: s.purpose, analysisStatus: s.analysisStatus, analysis: s.analysis ?? null, createdAt: s.createdAt };
  }

  private async mine(userId: string, id: string) {
    const s = await this.scans.findOne({ where: { id, userId } });
    if (!s) throw new NotFoundException('Foto tidak ditemukan');
    return s;
  }
  async get(userId: string, id: string) { return this.present(await this.mine(userId, id)); }
  async image(userId: string, id: string): Promise<StreamableFile> {
    const s = await this.mine(userId, id);
    return this.files.stream(s.filePath, s.mimeType);
  }
  async list(userId: string, q: ListQuery) {
    const where = q.petId ? { userId, petId: q.petId } : { userId };
    const [items, total] = await this.scans.findAndCount({ where, order: { createdAt: 'DESC' }, ...skipTake(q) });
    return paged(items.map((s) => this.present(s)), total, q);
  }
}

@Controller()
export class ScreeningsController {
  constructor(private readonly svc: ScreeningsService, private readonly scans: ScansService) {}

  @Get('screening-questions') questions() { return this.svc.listQuestions(); }

  @Post('screenings') start(@CurrentUser() u: AuthUser, @Body() dto: StartScreeningDto) { return this.svc.start(u.id, dto); }
  @Get('screenings') list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) { return this.svc.list(u.id, q); }
  @Get('screenings/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.detail(u.id, id); }
  @Post('screenings/:id/answers')
  answer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AnswerDto) { return this.svc.answer(u.id, id, dto); }
  @Post('screenings/:id/complete')
  complete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.complete(u.id, id); }

  // Pindai foto: Flutter mengirim satu frame hasil tangkapan (JPEG) ke endpoint ini.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('pets/:petId/scans')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  upload(
    @CurrentUser() u: AuthUser, @Param('petId', ParseUUIDPipe) petId: string,
    @Body('purpose') purpose: string, @UploadedFile() file?: Express.Multer.File,
  ) { return this.scans.upload(u.id, petId, purpose, file); }

  @Get('scans') listScans(@CurrentUser() u: AuthUser, @Query() q: ListQuery) { return this.scans.list(u.id, q); }
  @Get('scans/:id') getScan(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.scans.get(u.id, id); }
  @Get('scans/:id/image') scanImage(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.scans.image(u.id, id); }
}

@Module({
  imports: [
    PetsModule,
    TypeOrmModule.forFeature([
      Screening, ScreeningQuestion, ScreeningOption, ScreeningAnswer, ScreeningResult,
      Condition, ConditionCareStep, ConditionSymptom, Symptom, ScanImage, Pet,
    ]),
  ],
  controllers: [ScreeningsController],
  providers: [ScreeningsService, ScansService],
  exports: [ScreeningsService],
})
export class ScreeningsModule {}
