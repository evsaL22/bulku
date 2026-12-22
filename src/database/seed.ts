import 'dotenv/config';
import 'reflect-metadata';
import dataSource from '../config/data-source';
import { hashPassword } from '../common/security';

/** Seeder idempotent: aman dijalankan berulang. Semua insert memakai ON CONFLICT. */
const PERMISSIONS: Record<string, string> = {
  'user.view': 'Melihat daftar pengguna',
  'user.manage': 'Mengubah / menonaktifkan pengguna dan peran',
  'role.manage': 'Mengelola peran dan izin',
  'master.manage': 'Mengelola jenis hewan dan ras',
  'knowledge.manage': 'Mengelola gejala, kondisi, pertanyaan skrining, aturan keselamatan, basis pengetahuan',
  'provider.manage': 'Mengelola klinik / petshop dan layanan',
  'booking.manage': 'Melihat dan mengubah status booking semua pengguna',
  'pet.view': 'Melihat data hewan semua pengguna',
  'screening.view': 'Melihat hasil skrining semua pengguna',
  'chat.view': 'Membaca percakapan chatbot (sensitif, dicatat di audit)',
  'audit.view': 'Melihat audit log',
  'dashboard.view': 'Melihat statistik dashboard',
};
const STAFF = ['user.view', 'provider.manage', 'booking.manage', 'pet.view', 'screening.view', 'dashboard.view'];

const ANIMALS: Array<[string, string[]]> = [
  ['Kucing', ['Domestik', 'Persia', 'Anggora', 'Maine Coon', 'Siamese', 'British Shorthair', 'Bengal', 'Ragdoll']],
  ['Anjing', ['Mongrel / Kampung', 'Golden Retriever', 'Labrador', 'Pomeranian', 'Shih Tzu', 'Poodle', 'Husky', 'Corgi', 'Bulldog']],
  ['Kelinci', ['Holland Lop', 'Lionhead', 'Netherland Dwarf', 'Rex', 'Anggora']],
  ['Hamster', ['Syrian', 'Winter White', 'Campbell', 'Roborovski']],
  ['Burung', ['Lovebird', 'Kenari', 'Parkit', 'Kakatua', 'Merpati']],
  ['Lainnya', []],
];

const SYMPTOMS: Array<[string, string]> = [
  ['kulit_gatal', 'Gatal / kulit bermasalah'],
  ['lesu_nafsu', 'Lesu / nafsu makan turun'],
  ['pencernaan', 'Muntah / diare'],
  ['pincang', 'Pincang / nyeri gerak'],
];

const CONDITIONS = [
  {
    slug: 'dermatitis', name: 'Kemungkinan dermatitis / gangguan kulit', urgency: 'routine',
    description: 'Gatal, kemerahan, atau rontok bisa terkait alergi, kutu, jamur, atau infeksi kulit.',
    symptom: 'kulit_gatal',
    steps: ['Cegah hewan menjilat atau menggaruk area yang gatal.', 'Jaga area tetap bersih dan kering.', 'Periksa kutu dan tungau.', 'Jangan memberi obat manusia atau salep tanpa saran dokter hewan.', 'Bawa ke dokter hewan bila tidak membaik dalam 2-3 hari atau luka melebar.'],
  },
  {
    slug: 'lesu-nafsu-turun', name: 'Kemungkinan sakit umum (lesu, nafsu makan turun)', urgency: 'urgent',
    description: 'Lesu dan nafsu makan turun adalah tanda tidak spesifik; bisa dari infeksi hingga masalah organ.',
    symptom: 'lesu_nafsu',
    steps: ['Pastikan air minum selalu tersedia.', 'Tawarkan makanan yang biasa dimakan dalam porsi kecil.', 'Catat suhu ruang, aktivitas, dan frekuensi makan.', 'Tempatkan di ruang tenang dan hangat.', 'Periksakan ke dokter hewan bila berlangsung lebih dari 24 jam.'],
  },
  {
    slug: 'gangguan-pencernaan', name: 'Kemungkinan gangguan pencernaan', urgency: 'urgent',
    description: 'Muntah atau diare dapat disebabkan perubahan makanan, parasit, infeksi, atau menelan benda asing.',
    symptom: 'pencernaan',
    steps: ['Pastikan hewan tetap minum agar tidak dehidrasi.', 'Jangan ganti makanan secara mendadak.', 'Catat frekuensi, warna, dan ada tidaknya darah.', 'Jangan memberi obat manusia.', 'Segera ke dokter hewan bila ada darah, muntah berulang, atau hewan sangat lemas.'],
  },
  {
    slug: 'cedera-otot', name: 'Kemungkinan cedera otot / sendi', urgency: 'routine',
    description: 'Pincang bisa terjadi karena terkilir, cedera otot, luka di telapak, atau masalah sendi.',
    symptom: 'pincang',
    steps: ['Batasi gerak dan lompat.', 'Periksa telapak kaki dari luka atau benda tajam.', 'Jangan memijat atau menarik kaki yang nyeri.', 'Jangan memberi obat pereda nyeri manusia.', 'Periksakan ke dokter hewan bila pincang berlanjut lebih dari 1-2 hari.'],
  },
];

const QUESTIONS = [
  {
    order: 1, kind: 'symptom', text: 'Gejala apa yang paling terlihat pada {pet_name}?',
    options: [
      { label: 'Gatal, kemerahan, atau rontok', symptom: 'kulit_gatal' },
      { label: 'Lesu dan nafsu makan turun', symptom: 'lesu_nafsu' },
      { label: 'Muntah atau diare', symptom: 'pencernaan' },
      { label: 'Pincang atau sulit bergerak', symptom: 'pincang' },
    ],
  },
  {
    order: 2, kind: 'duration', text: 'Sudah berapa lama gejala ini berlangsung?',
    options: [
      { label: 'Kurang dari 1 hari', points: 0 },
      { label: '1-3 hari', points: 1 },
      { label: 'Lebih dari 3 hari', points: 2 },
    ],
  },
  {
    order: 3, kind: 'red_flag', text: 'Apakah {pet_name} masih bisa makan, minum, dan bernapas dengan normal?',
    options: [
      { label: 'Ya, masih normal', red: false },
      { label: 'Tidak / ragu', red: true },
    ],
  },
];

const SERVICES: Array<[string, string]> = [
  ['grooming', 'Grooming'], ['kunjungan_dokter', 'Kunjungan dokter'], ['vaksinasi', 'Vaksinasi'],
  ['pemeriksaan', 'Pemeriksaan'], ['pelatihan', 'Pelatihan'],
];

// Data contoh dari prototipe Flutter. Alamat dan koordinat adalah CONTOH; ganti lewat dashboard admin.
const PROVIDERS = [
  { name: 'PawCare Vet & Petshop', tagline: 'Klinik dan petshop', address: 'Jl. Contoh No. 1, Jakarta', lat: -6.2, lng: 106.816666, open: '08:00', close: '21:00', h24: false, emergency: false, services: ['grooming', 'kunjungan_dokter', 'vaksinasi', 'pemeriksaan'] },
  { name: 'Willow Veterinary Clinic', tagline: 'Klinik hewan', address: 'Jl. Contoh No. 2, Jakarta', lat: -6.21, lng: 106.83, open: '09:00', close: '20:00', h24: false, emergency: false, services: ['kunjungan_dokter', 'vaksinasi', 'pemeriksaan'] },
  { name: 'NightPaws Emergency Vet', tagline: 'Dokter hewan darurat 24 jam', address: 'Jl. Contoh No. 3, Jakarta', lat: -6.19, lng: 106.8, open: null, close: null, h24: true, emergency: true, services: ['kunjungan_dokter', 'pemeriksaan'] },
];

const EMERGENCY = [
  'kejang', 'tidak sadar', 'pingsan', 'sesak napas', 'susah napas', 'napas berat', 'megap-megap', 'biru di gusi', 'gusi pucat',
  'muntah darah', 'berak darah', 'diare berdarah', 'kencing berdarah', 'muntah terus', 'tidak bisa kencing', 'tidak bisa buang air',
  'keracunan', 'makan racun', 'makan cokelat', 'makan coklat', 'menelan benang', 'menelan jarum', 'tertabrak', 'patah tulang',
  'napasnya berat', 'napasnya cepat', 'napas cepat', 'perut bengkak', 'muntah terus-menerus', 'muntah terus menerus', 'tidak mau makan dua hari', 'terjepit', 'tersengat', 'digigit ular', 'terkena racun', 'makan racun tikus', 'mata menonjol', 'tidak mau minum', 'lumpuh', 'kepala miring dan jatuh', 'heatstroke', 'kepanasan parah',
];
const REFUSE = [
  'obat manusia', 'paracetamol', 'parasetamol', 'ibuprofen', 'aspirin', 'obat cacing', 'obat kutu', 'dosis', 'takaran obat',
  'kasih obat apa', 'antibiotik', 'vitamin c', 'amoxicillin', 'obat tetes', 'suntik sendiri',
];


// Contoh basis pengetahuan umum (konservatif). BELUM ditinjau dokter hewan: tinjau/ganti lewat dashboard admin
// atau sambungkan layanan RAG dengan kb_indonesia.csv milikmu.
const KB: Array<[string, string, string]> = [
  ['Kucing muntah bola bulu', 'kucing', 'Muntah bola bulu sesekali bisa terjadi pada kucing, terutama berbulu panjang. Sisir bulunya rutin dan pastikan air minum tersedia. Jika muntah berulang, kucing lemas, tidak mau makan lebih dari sehari, atau muntahan berdarah, segera periksakan ke dokter hewan.'],
  ['Anjing diare ringan', 'anjing', 'Diare ringan dapat terjadi karena perubahan makanan atau makan sembarangan. Pastikan anjing tetap minum, jangan mengganti makanan mendadak, dan catat frekuensinya. Jika diare lebih dari satu hari, ada darah, atau anjing lemas, bawa ke dokter hewan. Jangan memberi obat manusia.'],
  ['Kelinci nafsu makan turun', 'kelinci', 'Kelinci yang berhenti makan atau tidak buang kotoran adalah kondisi serius karena pencernaannya bisa berhenti. Segera hubungi dokter hewan yang menangani kelinci. Sambil menunggu, jaga kelinci tetap hangat dan tenang.'],
  ['Hamster tidak aktif', 'hamster', 'Hamster adalah hewan nokturnal sehingga aktif malam hari. Jika hamster lesu sepanjang malam, tidak makan, atau bulunya basah di sekitar ekor, periksakan ke dokter hewan. Jaga kandang tetap bersih dan suhu ruang sejuk.'],
  ['Kulit gatal dan rontok', 'umum', 'Gatal dan rontok bisa disebabkan kutu, jamur, alergi, atau infeksi. Jaga kebersihan tempat tidur, cegah hewan menggaruk berlebihan, dan periksakan ke dokter hewan bila luka, bernanah, atau berlangsung lebih dari beberapa hari. Jangan memakai salep manusia.'],
  ['Pincang setelah bermain', 'umum', 'Batasi gerak dan lompat, periksa telapak kaki dari luka atau benda tajam, dan jangan menarik atau memijat kaki yang nyeri. Jika pincang berlanjut lebih dari 1-2 hari atau kaki bengkak, periksakan ke dokter hewan.'],
];

async function main() {
  await dataSource.initialize();
  const q = dataSource.query.bind(dataSource);

  for (const [name, description] of Object.entries(PERMISSIONS)) {
    await q(`INSERT INTO permissions (name, description) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET description=EXCLUDED.description`, [name, description]);
  }
  for (const [name, description] of [['admin', 'Akses penuh dashboard'], ['staff', 'Operasional: booking, klinik, hewan'], ['user', 'Pengguna aplikasi BulKu']]) {
    await q(`INSERT INTO roles (name, description) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING`, [name, description]);
  }
  await q(`INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r, permissions p WHERE r.name='admin' ON CONFLICT DO NOTHING`);
  await q(`INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r JOIN permissions p ON p.name = ANY($1) WHERE r.name='staff' ON CONFLICT DO NOTHING`, [STAFF]);

  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@bulku.local').toLowerCase();
  const adminPw = process.env.SEED_ADMIN_PASSWORD ?? '';
  if (adminPw.length < 8) throw new Error('SEED_ADMIN_PASSWORD minimal 8 karakter');
  const existing = await q(`SELECT id FROM users WHERE email=$1`, [adminEmail]);
  if (!existing.length) {
    await q(`INSERT INTO users (full_name, email, username, password_hash) VALUES ('Administrator',$1,'admin',$2)`, [adminEmail, await hashPassword(adminPw)]);
  }
  await q(`INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u, roles r WHERE u.email=$1 AND r.name='admin' ON CONFLICT DO NOTHING`, [adminEmail]);

  for (const [i, [name, breeds]] of ANIMALS.entries()) {
    await q(`INSERT INTO animal_types (name, sort_order) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING`, [name, i]);
    for (const b of breeds) {
      await q(`INSERT INTO breeds (animal_type_id, name) SELECT id,$2 FROM animal_types WHERE name=$1 ON CONFLICT DO NOTHING`, [name, b]);
    }
  }

  for (const [code, name] of SYMPTOMS) {
    await q(`INSERT INTO symptoms (code, name) VALUES ($1,$2) ON CONFLICT (code) DO NOTHING`, [code, name]);
  }
  for (const c of CONDITIONS) {
    await q(`INSERT INTO conditions (slug, name, description, urgency) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO NOTHING`, [c.slug, c.name, c.description, c.urgency]);
    await q(`INSERT INTO condition_symptoms (condition_id, symptom_id, weight) SELECT c.id, s.id, 10 FROM conditions c, symptoms s WHERE c.slug=$1 AND s.code=$2 ON CONFLICT DO NOTHING`, [c.slug, c.symptom]);
    for (const [i, text] of c.steps.entries()) {
      await q(`INSERT INTO condition_care_steps (condition_id, step_order, text) SELECT id,$2,$3 FROM conditions WHERE slug=$1 ON CONFLICT DO NOTHING`, [c.slug, i + 1, text]);
    }
  }
  for (const qu of QUESTIONS) {
    await q(`INSERT INTO screening_questions (text, kind, order_no) VALUES ($1,$2,$3) ON CONFLICT (order_no) DO NOTHING`, [qu.text, qu.kind, qu.order]);
    for (const [i, o] of qu.options.entries()) {
      await q(
        `INSERT INTO screening_options (question_id, label, order_no, symptom_id, severity_points, is_red_flag)
         SELECT sq.id,$2,$3,(SELECT id FROM symptoms WHERE code=$4),$5,$6 FROM screening_questions sq WHERE sq.order_no=$1
         ON CONFLICT (question_id, order_no) DO NOTHING`,
        [qu.order, o.label, i + 1, (o as { symptom?: string }).symptom ?? null, (o as { points?: number }).points ?? 0, (o as { red?: boolean }).red ?? false],
      );
    }
  }

  for (const [code, name] of SERVICES) {
    await q(`INSERT INTO care_services (code, name) VALUES ($1,$2) ON CONFLICT (code) DO NOTHING`, [code, name]);
  }
  for (const p of PROVIDERS) {
    const found = await q(`SELECT id FROM care_providers WHERE name=$1 AND deleted_at IS NULL`, [p.name]);
    let id = found[0]?.id;
    if (!id) {
      const r = await q(
        `INSERT INTO care_providers (name, tagline, address, latitude, longitude, open_time, close_time, is24h, is_emergency)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [p.name, p.tagline, p.address, p.lat, p.lng, p.open, p.close, p.h24, p.emergency],
      );
      id = r[0].id;
    }
    for (const s of p.services) {
      await q(`INSERT INTO provider_services (provider_id, service_id) SELECT $1, id FROM care_services WHERE code=$2 ON CONFLICT DO NOTHING`, [id, s]);
    }
  }

  for (const phrase of EMERGENCY) {
    await q(`INSERT INTO safety_rules (type, phrase, species) VALUES ('emergency',$1,NULL) ON CONFLICT (type, phrase, COALESCE(species, '')) DO NOTHING`, [phrase]);
  }
  for (const phrase of REFUSE) {
    await q(`INSERT INTO safety_rules (type, phrase, species) VALUES ('refuse_medication',$1,NULL) ON CONFLICT (type, phrase, COALESCE(species, '')) DO NOTHING`, [phrase]);
  }

  for (const [topic, species, body] of KB) {
    await q(`INSERT INTO kb_entries (topic, species, body) VALUES ($1,$2,$3) ON CONFLICT (topic, species) DO NOTHING`, [topic, species, body]);
  }

  console.log('Seed selesai.');
  await dataSource.destroy();
}
main().catch((e) => { console.error(e); process.exit(1); });
