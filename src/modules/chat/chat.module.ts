import {
  Body, ConflictException, Controller, Get, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { Trim, PageQuery, paged, skipTake } from '../../common/validation';
import { ChatConversation, ChatMessage } from '../../entities/chat.entity';
import { KbEntry, SafetyRule } from '../../entities/knowledge.entity';
import { Screening } from '../../entities/screening.entity';
import { PetsModule, PetsService } from '../pets/pets.module';

const DISCLAIMER = 'Ini informasi umum, bukan diagnosis. Untuk kepastian, hubungi dokter hewan.';
const TEXT = {
  emergency:
    'Gejala yang kamu sebutkan bisa berbahaya. Segera bawa hewanmu ke dokter hewan atau klinik darurat terdekat sekarang. Jangan menunggu atau mencoba mengobati sendiri.',
  refuse_medication:
    'Aku tidak bisa menyarankan obat atau dosis, karena obat yang salah bisa membahayakan hewan. Sebaiknya tanyakan ke dokter hewan. Aku bisa bantu cari klinik atau jelaskan perawatan umum di rumah.',
  out_of_scope:
    'Maaf, aku hanya bisa membantu soal kesehatan dan perawatan hewan peliharaan (kucing, anjing, kelinci, hamster). Coba tanyakan dengan cara lain.',
  unsupported_species:
    'Maaf, chatbot belum mendukung jenis hewan ini. Kamu tetap bisa memakai skrining gejala atau booking dokter hewan.',
  unavailable: 'Layanan chatbot sedang tidak tersedia. Coba lagi sebentar lagi, atau pakai skrining gejala.',
};
const SUPPORTED = new Set(['kucing', 'anjing', 'kelinci', 'hamster']);
const NEGATIONS = ['tidak', 'nggak', 'ngga', 'gak', 'bukan', 'tanpa', 'belum', 'jangan', 'tak'];
const STOP = new Set(['yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'apa', 'kenapa', 'bagaimana', 'cara', 'untuk', 'dengan', 'saya', 'aku', 'kucing', 'anjing', 'kelinci', 'hamster', 'ya', 'nih', 'aja', 'sih', 'kok', 'bisa', 'apakah', 'adalah', 'pada', 'atau', 'saja']);

export interface ChatReply {
  content: string;
  mode: string;
  action: 'none' | 'emergency' | 'book_vet' | 'symptom_check';
  provider: string;
  topScore?: number | null;
  sources?: Array<Record<string, unknown>>;
}
export interface ChatProvider {
  readonly name: string;
  answer(question: string, species: string): Promise<ChatReply | null>;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Cari frasa; abaikan bila 1-2 kata sebelumnya adalah negasi ("tidak kejang"). */
export function matchesPhrase(text: string, phrase: string): boolean {
  const t = ` ${norm(text)} `;
  const p = norm(phrase);
  let from = 0;
  for (;;) {
    const i = t.indexOf(` ${p}`, from);
    if (i < 0) return false;
    from = i + 1;
    const before = t.slice(0, i).trim().split(' ').slice(-2);
    if (before.some((w) => NEGATIONS.includes(w))) continue;
    return true;
  }
}

/** Penyedia tanpa API berbayar: mencari di tabel kb_entries (kata kunci). */
@Injectable()
export class RuleBasedProvider implements ChatProvider {
  readonly name = 'rule_based';
  constructor(@InjectRepository(KbEntry) private readonly kb: Repository<KbEntry>) {}

  async answer(question: string, species: string): Promise<ChatReply | null> {
    const q = norm(question).split(' ').filter((w) => w.length > 2 && !STOP.has(w));
    if (!q.length) return null;
    const rows = await this.kb.find({ where: { isActive: true }, take: 2000 });
    let best: { e: KbEntry; score: number } | null = null;
    for (const e of rows) {
      if (e.species !== 'umum' && e.species !== species) continue;
      const hay = norm(`${e.topic} ${e.body}`);
      const topic = norm(e.topic);
      let hits = 0;
      for (const w of new Set(q)) if (hay.includes(w)) hits += topic.includes(w) ? 2 : 1;
      const score = hits / Math.sqrt(q.length);
      if (!best || score > best.score) best = { e, score };
    }
    if (!best || best.score < 1.5) return null;
    return {
      content: `${best.e.body.slice(0, 900)}\n\n${DISCLAIMER}`,
      mode: 'answer', action: 'none', provider: this.name, topScore: Number(Math.min(best.score / 5, 1).toFixed(3)),
      sources: [{ topic: best.e.topic, species: best.e.species }],
    };
  }
}

/** Penyedia RAG: layanan Python internal (rag-service). Tidak pernah dibuka ke internet. */
@Injectable()
export class RagServiceProvider implements ChatProvider {
  readonly name = 'rag_service';
  private readonly log = new Logger('RagServiceProvider');

  async answer(question: string, species: string): Promise<ChatReply | null> {
    const url = process.env.RAG_URL;
    if (!url) throw new Error('RAG_URL belum diisi');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Number(process.env.RAG_TIMEOUT_MS ?? 15000));
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.RAG_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ question, species }),
        signal: ctl.signal,
      });
      if (!res.ok) throw new Error(`RAG HTTP ${res.status}`);
      const d = (await res.json()) as { answer?: string; mode?: string; top_score?: number; sources?: Array<Record<string, unknown>> };
      if (!d.answer || d.mode === 'out_of_scope') return null;
      return { content: `${d.answer}\n\n${DISCLAIMER}`, mode: d.mode ?? 'answer', action: 'none', provider: this.name, topScore: d.top_score ?? null, sources: d.sources ?? [] };
    } catch (e) {
      this.log.warn(`RAG gagal: ${(e as Error).message}`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class StartConversationDto {
  @IsUUID() petId: string;
  @IsOptional() @IsUUID() screeningId?: string;
}
export class SendMessageDto {
  @Trim() @IsString() @Length(1, 1000) content: string;
}

@Injectable()
export class ChatService {
  private rulesCache: { at: number; rules: SafetyRule[] } = { at: 0, rules: [] };

  constructor(
    @InjectRepository(ChatConversation) private readonly convs: Repository<ChatConversation>,
    @InjectRepository(ChatMessage) private readonly msgs: Repository<ChatMessage>,
    @InjectRepository(SafetyRule) private readonly rulesRepo: Repository<SafetyRule>,
    @InjectRepository(Screening) private readonly screenings: Repository<Screening>,
    private readonly pets: PetsService,
    private readonly rules: RuleBasedProvider,
    private readonly rag: RagServiceProvider,
  ) {}

  private async safetyRules() {
    if (Date.now() - this.rulesCache.at > 60_000) {
      this.rulesCache = { at: Date.now(), rules: await this.rulesRepo.find({ where: { isActive: true } }) };
    }
    return this.rulesCache.rules;
  }

  private async mine(userId: string, id: string) {
    const c = await this.convs.findOne({ where: { id, userId } });
    if (!c) throw new NotFoundException('Percakapan tidak ditemukan');
    return c;
  }

  async start(userId: string, dto: StartConversationDto) {
    const pet = await this.pets.owned(userId, dto.petId);
    if (dto.screeningId) {
      const s = await this.screenings.findOne({ where: { id: dto.screeningId, userId, petId: pet.id } });
      if (!s) throw new NotFoundException('Skrining tidak ditemukan');
    }
    const c = await this.convs.save(this.convs.create({ userId, petId: pet.id, screeningId: dto.screeningId ?? null, title: `Chat ${pet.name}` }));
    const supported = SUPPORTED.has(pet.animalType.name.toLowerCase());
    const greeting = supported
      ? `Halo! Aku asisten BulKu. Ceritakan keluhan ${pet.name}, atau tanya soal perawatannya.`
      : TEXT.unsupported_species;
    await this.msgs.save(this.msgs.create({
      conversationId: c.id, role: 'assistant', content: greeting, mode: supported ? 'greeting' : 'unsupported_species', action: 'none', provider: 'system',
    }));
    return { id: c.id, petId: pet.id, title: c.title, supported };
  }

  async send(userId: string, id: string, dto: SendMessageDto) {
    const conv = await this.mine(userId, id);
    if (conv.status !== 'open') throw new ConflictException('Percakapan sudah ditutup');
    const pet = await this.pets.owned(userId, conv.petId);
    const species = pet.animalType.name.toLowerCase();
    const text = dto.content;

    await this.msgs.save(this.msgs.create({ conversationId: id, role: 'user', content: text }));

    const rules = await this.safetyRules();
    const hit = (type: SafetyRule['type']) =>
      rules.some((r) => r.type === type && (!r.species || r.species === species) && matchesPhrase(text, r.phrase));

    let reply: ChatReply;
    if (hit('emergency')) {
      reply = { content: TEXT.emergency, mode: 'emergency', action: 'emergency', provider: 'safety_rules' };
    } else if (hit('refuse_medication')) {
      reply = { content: TEXT.refuse_medication, mode: 'refuse_medication', action: 'book_vet', provider: 'safety_rules' };
    } else if (!SUPPORTED.has(species)) {
      reply = { content: TEXT.unsupported_species, mode: 'unsupported_species', action: 'book_vet', provider: 'safety_rules' };
    } else {
      reply = await this.ask(text, species);
    }

    const saved = await this.msgs.save(this.msgs.create({
      conversationId: id, role: 'assistant', content: reply.content, mode: reply.mode, action: reply.action,
      topScore: reply.topScore ?? null, provider: reply.provider, sources: reply.sources ?? null,
    }));
    await this.convs.update({ id, userId }, { updatedAt: new Date(), ...(reply.mode === 'emergency' ? { emergencyFlagged: true } : {}) });
    return this.present(saved);
  }

  private async ask(text: string, species: string): Promise<ChatReply> {
    const primary = process.env.CHAT_PROVIDER === 'rag_service' ? this.rag : this.rules;
    try {
      const r = await primary.answer(text, species);
      if (r) return r;
    } catch {
      // RAG mati -> turun ke pencarian basis pengetahuan di database
      const r = await this.rules.answer(text, species);
      if (r) return r;
      return { content: TEXT.unavailable, mode: 'unavailable', action: 'symptom_check', provider: primary.name };
    }
    return { content: TEXT.out_of_scope, mode: 'out_of_scope', action: 'symptom_check', provider: primary.name };
  }

  present(m: ChatMessage) {
    return { id: m.id, role: m.role, content: m.content, mode: m.mode ?? null, action: m.action ?? 'none', createdAt: m.createdAt };
  }

  async messages(userId: string, id: string, q: PageQuery) {
    await this.mine(userId, id);
    const [items, total] = await this.msgs.findAndCount({ where: { conversationId: id }, order: { createdAt: 'ASC' }, ...skipTake(q) });
    return paged(items.map((m) => this.present(m)), total, q);
  }

  async list(userId: string, q: PageQuery) {
    const [items, total] = await this.convs.findAndCount({ where: { userId }, order: { updatedAt: 'DESC' }, ...skipTake(q) });
    return paged(items.map((c) => ({ id: c.id, petId: c.petId, title: c.title, status: c.status, updatedAt: c.updatedAt })), total, q);
  }

  async close(userId: string, id: string) {
    await this.mine(userId, id);
    await this.convs.update({ id, userId }, { status: 'closed' });
    return null;
  }
}

@Controller('chat')
export class ChatController {
  constructor(private readonly svc: ChatService) {}
  @Post('conversations') start(@CurrentUser() u: AuthUser, @Body() dto: StartConversationDto) { return this.svc.start(u.id, dto); }
  @Get('conversations') list(@CurrentUser() u: AuthUser, @Query() q: PageQuery) { return this.svc.list(u.id, q); }
  @Get('conversations/:id/messages')
  messages(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) { return this.svc.messages(u.id, id, q); }
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('conversations/:id/messages')
  send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto) { return this.svc.send(u.id, id, dto); }
  @Post('conversations/:id/close') close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.close(u.id, id); }
}

@Module({
  imports: [PetsModule, TypeOrmModule.forFeature([ChatConversation, ChatMessage, SafetyRule, KbEntry, Screening])],
  controllers: [ChatController],
  providers: [ChatService, RuleBasedProvider, RagServiceProvider],
})
export class ChatModule {}
