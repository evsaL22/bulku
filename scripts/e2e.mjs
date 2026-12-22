// Uji end-to-end. Jalankan server dulu (npm run start:dev), lalu: npm run test:e2e
import 'dotenv/config';
import pg from 'pg';

const BASE = process.env.E2E_BASE ?? `http://localhost:${process.env.PORT ?? 3000}`;
const RUN = Date.now().toString(36);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); };

async function call(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form; else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const ct = res.headers.get('content-type') ?? '';
  const json = ct.includes('json') ? await res.json() : null;
  return { status: res.status, body: json, data: json?.data, res };
}
const register = async (name) => {
  const email = `${name}.${RUN}@test.local`.toLowerCase();
  const r = await call('POST', '/auth/register', { body: { fullName: name, email, password: 'Rahasia123', confirmPassword: 'Rahasia123' } });
  return { email, token: r.data?.accessToken, refresh: r.data?.refreshToken, id: r.data?.user?.id, r };
};
const tomorrow = (n = 1) => new Date(Date.now() + 7 * 3600e3 + n * 864e5).toISOString().slice(0, 10);

// PNG 1x1 valid
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const upload = (buf, name, type, extra = {}) => { const f = new FormData(); f.append('file', new Blob([buf], { type }), name); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };

const db = new pg.Client({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
await db.connect();

console.log(`== AUTH (${BASE})`);
const A = await register('Ani'), B = await register('Bimo');
ok('register 201', A.r.status === 201, JSON.stringify(A.r.body));
ok('register: password tidak dikembalikan', !JSON.stringify(A.r.body).includes('password'));
ok('register email dobel ditolak', (await call('POST', '/auth/register', { body: { fullName: 'Ani', email: A.email, password: 'Rahasia123', confirmPassword: 'Rahasia123' } })).status === 409);
ok('password lemah ditolak', (await call('POST', '/auth/register', { body: { fullName: 'X Y', email: `w.${RUN}@t.local`, password: 'abc', confirmPassword: 'abc' } })).status === 400);
ok('confirmPassword beda ditolak', (await call('POST', '/auth/register', { body: { fullName: 'X Y', email: `w2.${RUN}@t.local`, password: 'Rahasia123', confirmPassword: 'Rahasia124' } })).status === 400);
ok('tanpa token 401', (await call('GET', '/pets')).status === 401);
ok('token ngawur 401', (await call('GET', '/pets', { token: 'abc.def.ghi' })).status === 401);
const li = await call('POST', '/auth/login', { body: { email: A.email, password: 'Rahasia123' } });
ok('login ok', li.status === 200 && li.data.accessToken);
const rf = await call('POST', '/auth/refresh', { body: { refreshToken: li.data.refreshToken } });
ok('refresh ok + token baru', rf.status === 200 && rf.data.refreshToken !== li.data.refreshToken);
ok('refresh token lama (reuse) ditolak', (await call('POST', '/auth/refresh', { body: { refreshToken: li.data.refreshToken } })).status === 401);
ok('setelah reuse, token keluarga dicabut', (await call('POST', '/auth/refresh', { body: { refreshToken: rf.data.refreshToken } })).status === 401);
const C = await register('Citra');
let last;
for (let i = 0; i < 6; i++) last = await call('POST', '/auth/login', { body: { email: C.email, password: 'SalahTerus1' } });
ok('akun terkunci setelah 5x gagal', [401, 423, 429].includes(last.status));
ok('akun terkunci: password benar pun ditolak', (await call('POST', '/auth/login', { body: { email: C.email, password: 'Rahasia123' } })).status !== 200);
ok('hash password di DB (bukan teks asli)', (await db.query('select password_hash from users where email=$1', [A.email])).rows[0].password_hash.startsWith('scrypt$'));

const D = await register('Dewi');
const fp = await call('POST', '/auth/forgot-password', { body: { email: D.email } });
ok('lupa password: respons sama utk email tak terdaftar', (await call('POST', '/auth/forgot-password', { body: { email: `nobody.${RUN}@t.local` } })).status === fp.status);
const rt = fp.data?.resetToken;
if (rt) {
  ok('reset password dengan token', (await call('POST', '/auth/reset-password', { body: { token: rt, newPassword: 'BaruLagi456', confirmPassword: 'BaruLagi456' } })).status === 200);
  ok('token reset sekali pakai', (await call('POST', '/auth/reset-password', { body: { token: rt, newPassword: 'Lainnya789', confirmPassword: 'Lainnya789' } })).status === 400);
  ok('login dengan password baru', (await call('POST', '/auth/login', { body: { email: D.email, password: 'BaruLagi456' } })).status === 200);
  ok('password lama tak berlaku', (await call('POST', '/auth/login', { body: { email: D.email, password: 'Rahasia123' } })).status === 401);
} else ok('forgot-password mengembalikan token (mode non-produksi)', false, JSON.stringify(fp.body));
const dl = await call('POST', '/auth/login', { body: { email: D.email, password: 'BaruLagi456' } });
ok('ganti password: password lama salah ditolak', (await call('POST', '/auth/change-password', { token: dl.data.accessToken, body: { currentPassword: 'Salah12345', newPassword: 'Ganti12345', confirmPassword: 'Ganti12345' } })).status === 401);
const cp = await call('POST', '/auth/change-password', { token: dl.data.accessToken, body: { currentPassword: 'BaruLagi456', newPassword: 'Ganti12345', confirmPassword: 'Ganti12345' } });
ok('ganti password berhasil', cp.status === 200, JSON.stringify(cp.body));
ok('refresh token lama dicabut setelah ganti password', (await call('POST', '/auth/refresh', { body: { refreshToken: dl.data.refreshToken } })).status === 401);
const dl2 = await call('POST', '/auth/login', { body: { email: D.email, password: 'Ganti12345' } });
await call('POST', '/auth/logout', { token: dl2.data.accessToken, body: { refreshToken: dl2.data.refreshToken } });
ok('logout mencabut refresh token', (await call('POST', '/auth/refresh', { body: { refreshToken: dl2.data.refreshToken } })).status === 401);

console.log('== HEWAN');
const types = (await call('GET', '/animal-types')).data;
const kucing = types.find((t) => t.name === 'Kucing'), burung = types.find((t) => t.name === 'Burung');
ok('katalog jenis + ras', kucing?.breeds.length > 0 && types.some((t) => t.name === 'Hamster'));
const pet = await call('POST', '/pets', { token: A.token, body: { name: 'Mochi', animalTypeId: kucing.id, breedId: kucing.breeds[0].id, sex: 'betina', weightKg: 3.5, birthDate: '2023-01-10' } });
ok('buat hewan 201', pet.status === 201 && pet.data.age > 0, JSON.stringify(pet.body));
const petId = pet.data.id;
ok('field ownerId ditolak (mass assignment)', (await call('POST', '/pets', { token: A.token, body: { name: 'X', animalTypeId: kucing.id, sex: 'jantan', weightKg: 1, ownerId: B.id } })).status === 400);
ok('ras tak cocok jenis ditolak', (await call('POST', '/pets', { token: A.token, body: { name: 'X', animalTypeId: types.find((t) => t.name === 'Anjing').id, breedId: kucing.breeds[0].id, sex: 'jantan', weightKg: 1 } })).status === 400);
ok('tanggal lahir masa depan ditolak', (await call('POST', '/pets', { token: A.token, body: { name: 'X', animalTypeId: kucing.id, sex: 'jantan', weightKg: 1, birthDate: '2099-01-01' } })).status === 400);
ok('berat negatif ditolak', (await call('POST', '/pets', { token: A.token, body: { name: 'X', animalTypeId: kucing.id, sex: 'jantan', weightKg: -2 } })).status === 400);
ok('user lain: GET hewan = 404', (await call('GET', `/pets/${petId}`, { token: B.token })).status === 404);
ok('user lain: PATCH hewan = 404', (await call('PATCH', `/pets/${petId}`, { token: B.token, body: { name: 'Hack' } })).status === 404);
ok('user lain: DELETE hewan = 404', (await call('DELETE', `/pets/${petId}`, { token: B.token })).status === 404);
ok('daftar hewan B kosong (tidak bocor)', (await call('GET', '/pets', { token: B.token })).data.length === 0);
ok('PATCH hewan sendiri', (await call('PATCH', `/pets/${petId}`, { token: A.token, body: { weightKg: 3.8 } })).data?.weightKg === 3.8);
const up = await call('POST', `/pets/${petId}/photo`, { token: A.token, form: upload(PNG, 'a.png', 'image/png') });
ok('upload foto PNG valid', up.status === 201 || up.status === 200, JSON.stringify(up.body));
ok('upload file palsu (teks bernama .jpg) ditolak', (await call('POST', `/pets/${petId}/photo`, { token: A.token, form: upload(Buffer.from('<?php echo 1;'), 'x.jpg', 'image/jpeg') })).status === 400);
const ph = await fetch(`${BASE}/pets/${petId}/photo`, { headers: { authorization: `Bearer ${A.token}` } });
ok('ambil foto sendiri', ph.status === 200 && ph.headers.get('content-type') === 'image/png');
ok('ambil foto milik orang lain = 404', (await fetch(`${BASE}/pets/${petId}/photo`, { headers: { authorization: `Bearer ${B.token}` } })).status === 404);
ok('folder upload tidak dilayani statis', (await fetch(`${BASE}/uploads/pets`)).status === 404);

console.log('== SKRINING');
const qs = (await call('GET', '/screening-questions', { token: A.token })).data;
ok('3 pertanyaan, tanpa bobot/red flag bocor', qs.length === 3 && !JSON.stringify(qs).match(/isRedFlag|severity|symptomId/));
const sc = await call('POST', '/screenings', { token: A.token, body: { petId } });
ok('mulai skrining', sc.status === 201);
const sid = sc.data.id;
ok('user lain tak bisa pakai skrining kita', (await call('POST', `/screenings/${sid}/answers`, { token: B.token, body: { questionId: qs[0].id, optionId: qs[0].options[0].id } })).status === 404);
ok('user lain tak bisa skrining hewan kita', (await call('POST', '/screenings', { token: B.token, body: { petId } })).status === 404);
ok('selesai sebelum semua dijawab ditolak', (await call('POST', `/screenings/${sid}/complete`, { token: A.token })).status === 400);
ok('opsi bukan milik pertanyaan ditolak', (await call('POST', `/screenings/${sid}/answers`, { token: A.token, body: { questionId: qs[0].id, optionId: qs[1].options[0].id } })).status === 400);
for (const [qi, oi] of [[0, 0], [1, 1], [2, 0]]) await call('POST', `/screenings/${sid}/answers`, { token: A.token, body: { questionId: qs[qi].id, optionId: qs[qi].options[oi].id } });
const done = await call('POST', `/screenings/${sid}/complete`, { token: A.token });
ok('hasil skrining normal: ada kondisi + langkah + disclaimer', done.status === 201 || done.status === 200 ? done.data.results.length > 0 && done.data.results[0].careSteps.length > 0 && !!done.data.disclaimer && done.data.triageLevel === 'routine' : false, JSON.stringify(done.body));
const sc2 = await call('POST', '/screenings', { token: A.token, body: { petId } });
for (const [qi, oi] of [[0, 2], [1, 0], [2, 1]]) await call('POST', `/screenings/${sc2.data.id}/answers`, { token: A.token, body: { questionId: qs[qi].id, optionId: qs[qi].options[oi].id } });
const em = await call('POST', `/screenings/${sc2.data.id}/complete`, { token: A.token });
ok('jawaban "Tidak / ragu" => darurat + aksi emergency', em.data?.isEmergency === true && em.data.action === 'emergency' && em.data.triageLevel === 'emergency', JSON.stringify(em.body));
ok('skrining selesai tak bisa dijawab ulang', (await call('POST', `/screenings/${sid}/answers`, { token: A.token, body: { questionId: qs[0].id, optionId: qs[0].options[0].id } })).status === 409);
ok('riwayat skrining B kosong', (await call('GET', '/screenings', { token: B.token })).data.items.length === 0);

console.log('== PINDAI FOTO');
const sn = await call('POST', `/pets/${petId}/scans`, { token: A.token, form: upload(PNG, 'f.png', 'image/png', { purpose: 'skin' }) });
ok('upload frame pindai', sn.status === 201 && sn.data.analysisStatus === 'not_configured', JSON.stringify(sn.body));
ok('purpose ngawur ditolak', (await call('POST', `/pets/${petId}/scans`, { token: A.token, form: upload(PNG, 'f.png', 'image/png', { purpose: 'x' }) })).status === 400);
ok('scan di hewan orang lain = 404', (await call('POST', `/pets/${petId}/scans`, { token: B.token, form: upload(PNG, 'f.png', 'image/png', { purpose: 'skin' }) })).status === 404);
ok('baca scan orang lain = 404', (await call('GET', `/scans/${sn.data.id}`, { token: B.token })).status === 404);

console.log('== CHAT');
const cv = await call('POST', '/chat/conversations', { token: A.token, body: { petId } });
ok('mulai chat', cv.status === 201 && cv.data.supported === true);
const say = (token, id, content) => call('POST', `/chat/conversations/${id}/messages`, { token, body: { content } });
const m = async (t) => (await say(A.token, cv.data.id, t)).data;
ok('darurat: kucing kejang', (await m('kucing saya kejang')).mode === 'emergency');
ok('darurat: kencing berdarah', (await m('kucing saya kencing berdarah')).mode === 'emergency');
ok('darurat: napasnya berat dan cepat', (await m('napasnya berat dan cepat')).mode === 'emergency');
ok('darurat: makan cokelat banyak', (await m('dia makan cokelat banyak')).mode === 'emergency');
ok('negasi: "tidak kejang" BUKAN darurat', (await m('dia tidak kejang, hanya gatal')).mode !== 'emergency');
ok('tolak obat: ibuprofen', (await m('boleh kasih ibuprofen?')).mode === 'refuse_medication');
ok('tolak obat: obat cacing', (await m('obat cacing apa yang bagus')).mode === 'refuse_medication');
const kb = await m('kucing saya muntah bola bulu bagaimana');
ok('pertanyaan perawatan dijawab dari basis pengetahuan + disclaimer', kb.mode === 'answer' && /bukan diagnosis/.test(kb.content), JSON.stringify(kb));
ok('di luar topik ditolak sopan', (await m('resep nasi goreng enak')).mode === 'out_of_scope');
ok('pesan terlalu panjang ditolak', (await say(A.token, cv.data.id, 'a'.repeat(1001))).status === 400);
ok('pesan kosong ditolak', (await say(A.token, cv.data.id, '   ')).status === 400);
ok('user lain tak bisa kirim ke chat kita', (await say(B.token, cv.data.id, 'halo')).status === 404);
ok('user lain tak bisa baca chat kita', (await call('GET', `/chat/conversations/${cv.data.id}/messages`, { token: B.token })).status === 404);
ok('user lain tak bisa chat atas hewan kita', (await call('POST', '/chat/conversations', { token: B.token, body: { petId } })).status === 404);
const bird = await call('POST', '/pets', { token: B.token, body: { name: 'Kiki', animalTypeId: burung.id, sex: 'jantan', weightKg: 0.1 } });
const bc = await call('POST', '/chat/conversations', { token: B.token, body: { petId: bird.data.id } });
ok('burung: ditandai belum didukung', bc.data.supported === false);
ok('burung: tetap dapat peringatan darurat', (await say(B.token, bc.data.id, 'burung saya kejang')).data.mode === 'emergency');
ok('burung: pertanyaan umum -> unsupported_species', (await say(B.token, bc.data.id, 'cara memandikan burung')).data.mode === 'unsupported_species');

console.log('== KLINIK & BOOKING');
const provs = (await call('GET', '/providers?lat=-6.2&lng=106.8')).data;
ok('daftar klinik + jarak', provs.length === 3 && provs.every((p) => typeof p.distanceKm === 'number'));
const prov = provs.find((p) => p.name.startsWith('PawCare'));
ok('filter darurat', (await call('GET', '/providers?emergency=true')).data.every((p) => p.isEmergency));
const day = tomorrow(2 + Math.floor(Math.random() * 80)); // acak agar uji bisa diulang
const slots = (await call('GET', `/providers/${prov.id}/slots?date=${day}`)).data.slots;
ok('3 slot tersedia', slots.length === 3 && slots.every((s) => s.available));
const bk = await call('POST', '/bookings', { token: A.token, body: { petId, providerId: prov.id, date: day, startTime: '16:00', reason: 'cek kulit', screeningId: sid } });
ok('booking berhasil', bk.status === 201 && bk.data.endTime === '16:30', JSON.stringify(bk.body));
ok('slot jadi tidak tersedia', (await call('GET', `/providers/${prov.id}/slots?date=${day}`)).data.slots[0].available === false);
const pet2 = await call('POST', '/pets', { token: B.token, body: { name: 'Bobi', animalTypeId: kucing.id, sex: 'jantan', weightKg: 4 } });
ok('DOUBLE BOOKING klinik/jam sama ditolak (409)', (await call('POST', '/bookings', { token: B.token, body: { petId: pet2.data.id, providerId: prov.id, date: day, startTime: '16:00' } })).status === 409);
ok('hewan sama, jam sama, klinik beda ditolak (409)', (await call('POST', '/bookings', { token: A.token, body: { petId, providerId: provs.find((p) => p.name.startsWith('Willow')).id, date: day, startTime: '16:00' } })).status === 409);
ok('booking pakai hewan orang lain = 404', (await call('POST', '/bookings', { token: B.token, body: { petId, providerId: prov.id, date: day, startTime: '18:00' } })).status === 404);
ok('jam di luar slot ditolak', (await call('POST', '/bookings', { token: A.token, body: { petId, providerId: prov.id, date: day, startTime: '03:00' } })).status === 400);
ok('tanggal lampau ditolak', (await call('POST', '/bookings', { token: A.token, body: { petId, providerId: prov.id, date: '2020-01-01', startTime: '16:00' } })).status === 400);
ok('skrining orang lain tak bisa ditempel', (await call('POST', '/bookings', { token: B.token, body: { petId: pet2.data.id, providerId: prov.id, date: day, startTime: '18:00', screeningId: sid } })).status === 404);
ok('booking orang lain tak terlihat', (await call('GET', `/bookings/${bk.data.id}`, { token: B.token })).status === 404);
ok('B tak bisa membatalkan booking A', (await call('PATCH', `/bookings/${bk.data.id}/cancel`, { token: B.token })).status === 404);
ok('A batalkan booking', (await call('PATCH', `/bookings/${bk.data.id}/cancel`, { token: A.token })).data?.status === 'cancelled');
ok('slot bebas lagi setelah batal', (await call('POST', '/bookings', { token: B.token, body: { petId: pet2.data.id, providerId: prov.id, date: day, startTime: '16:00' } })).status === 201);

console.log('== SESI & MAKAN');
const ses = await call('POST', `/pets/${petId}/sessions`, { token: A.token, body: { sessionType: 'grooming', sessionDate: tomorrow(-1), sessionTime: '10:00', providerName: 'Salon X', rating: 4.5 } });
ok('tambah sesi', ses.status === 201 && ses.data.sessionTypeLabel === 'Grooming', JSON.stringify(ses.body));
ok('rating 4.7 ditolak', (await call('POST', `/pets/${petId}/sessions`, { token: A.token, body: { sessionType: 'grooming', sessionDate: tomorrow(-1), sessionTime: '10:00', providerName: 'Z', rating: 4.7 } })).status === 400);
ok('sesi tanpa penyedia ditolak', (await call('POST', `/pets/${petId}/sessions`, { token: A.token, body: { sessionType: 'grooming', sessionDate: tomorrow(-1), sessionTime: '10:00' } })).status === 400);
ok('sesi di hewan orang lain = 404', (await call('POST', `/pets/${petId}/sessions`, { token: B.token, body: { sessionType: 'grooming', sessionDate: tomorrow(-1), sessionTime: '10:00', providerName: 'Z' } })).status === 404);
await call('POST', `/pets/${petId}/feedings`, { token: A.token, body: { foodType: 'Kering', amountGrams: 50 } });
await call('POST', `/pets/${petId}/feedings`, { token: A.token, body: {} });
ok('statistik sesi makan hari ini = 2', (await call('GET', `/pets/${petId}/feedings/stats`, { token: A.token })).data?.today === 2);
ok('catatan makan hewan orang lain = 404', (await call('GET', `/pets/${petId}/feedings`, { token: B.token })).status === 404);
ok('waktu makan masa depan ditolak', (await call('POST', `/pets/${petId}/feedings`, { token: A.token, body: { fedAt: '2099-01-01T00:00:00Z' } })).status === 400);

console.log('== DATABASE (lapis terakhir)');
const bobPet = pet2.data.id;
let fkErr;
try { await db.query(`insert into bookings (user_id, pet_id, provider_id, booking_date, start_time, end_time, status) values ($1,$2,$3,current_date+5,'18:00','18:30','pending')`, [A.id, bobPet, prov.id]); } catch (e) { fkErr = e; }
ok('DB menolak booking: user A + hewan milik B (FK komposit)', fkErr?.code === '23503', String(fkErr));
try { fkErr = null; await db.query(`insert into feeding_logs (user_id, pet_id, fed_at) values ($1,$2,now())`, [A.id, bobPet]); } catch (e) { fkErr = e; }
ok('DB menolak catatan makan lintas pemilik', fkErr?.code === '23503');
try { fkErr = null; await db.query(`insert into pets (owner_id, name, animal_type_id, sex, weight_kg) values ($1,'x',$2,'jantan',-1)`, [A.id, kucing.id]); } catch (e) { fkErr = e; }
ok('DB menolak berat negatif (CHECK)', fkErr?.code === '23514');

console.log('== ADMIN');
ok('user biasa ke /admin/stats = 403', (await call('GET', '/admin/stats', { token: A.token })).status === 403);
ok('user biasa ke /admin/users = 403', (await call('GET', '/admin/users', { token: A.token })).status === 403);
ok('user biasa ke /admin/chat = 403', (await call('GET', '/admin/chat/conversations', { token: A.token })).status === 403);
ok('tanpa token /admin = 401', (await call('GET', '/admin/users')).status === 401);
const adm = await call('POST', '/auth/login', { body: { email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD } });
ok('login admin', adm.status === 200, JSON.stringify(adm.body));
const T = adm.data.accessToken;
const st = await call('GET', '/admin/stats', { token: T });
ok('statistik dashboard', st.status === 200 && st.data.totals.users >= 3 && st.data.perDay.length === 14, JSON.stringify(st.body)?.slice(0, 200));
ok('daftar pengguna (tanpa hash)', (await call('GET', '/admin/users?limit=5', { token: T })).status === 200 && !JSON.stringify((await call('GET', '/admin/users', { token: T })).body).includes('scrypt'));
ok('/me admin memuat permissions', (await call('GET', '/me', { token: T })).data.permissions.includes('knowledge.manage'));
const rule = await call('POST', '/admin/safety-rules', { token: T, body: { type: 'emergency', phrase: `Frasa Uji ${RUN}` } });
ok('admin tambah aturan keselamatan (huruf kecil otomatis)', rule.status === 201 && rule.data.phrase === `frasa uji ${RUN}`, JSON.stringify(rule.body));
ok('field asing di admin ditolak', (await call('POST', '/admin/safety-rules', { token: T, body: { type: 'emergency', phrase: 'abc', id: 'x' } })).status === 400);
ok('tipe aturan ngawur ditolak', (await call('POST', '/admin/safety-rules', { token: T, body: { type: 'hack', phrase: 'abc' } })).status === 400);
ok('aturan duplikat = 409', (await call('POST', '/admin/safety-rules', { token: T, body: { type: 'emergency', phrase: `frasa uji ${RUN}` } })).status === 409);
ok('hapus aturan', (await call('DELETE', `/admin/safety-rules/${rule.data.id}`, { token: T })).status === 200);
const cond = (await call('GET', '/admin/conditions', { token: T })).data.items[0];
ok('admin edit kondisi', (await call('PATCH', `/admin/conditions/${cond.id}`, { token: T, body: { description: 'Deskripsi diperbarui.' } })).status === 200);
ok('urgensi ngawur ditolak', (await call('PATCH', `/admin/conditions/${cond.id}`, { token: T, body: { urgency: 'meh' } })).status === 400);
ok('admin ubah klinik', (await call('PATCH', `/admin/providers/${prov.id}`, { token: T, body: { slotTimes: ['16:00', '18:00', '20:00', '21:00'] } })).status === 200);
await call('PATCH', `/admin/providers/${prov.id}`, { token: T, body: { slotTimes: ['16:00', '18:00', '20:00'] } }); // pulihkan
const bb = (await call('GET', '/bookings', { token: B.token })).data.items[0]; const bs = await call('PATCH', `/admin/bookings/${bb.id}/status`, { token: T, body: { status: 'confirmed' } }); ok('admin ubah status booking', bs.status === 200, JSON.stringify(bs.body) + JSON.stringify(bb));
ok('admin baca chat (dicatat audit)', (await call('GET', '/admin/chat/conversations', { token: T })).status === 200);
const al = (await call('GET', '/admin/audit-logs?limit=50', { token: T })).data.items;
ok('audit log mencatat aksi admin & akses chat', al.some((a) => a.entity === 'chat_conversations') && al.some((a) => a.entity === 'safety-rules'));
ok('admin tak bisa menonaktifkan diri sendiri', (await call('PATCH', `/admin/users/${adm.data.user.id}`, { token: T, body: { isActive: false } })).status === 400);
const off = await call('PATCH', `/admin/users/${C.id}`, { token: T, body: { isActive: false } });
ok('admin nonaktifkan user', off.status === 200);
ok('user nonaktif langsung ditolak (token lama)', (await call('GET', '/pets', { token: C.token })).status === 401);

console.log('== KEAMANAN UMUM');
const hd = (await fetch(`${BASE}/animal-types`)).headers;
ok('header keamanan (helmet)', hd.get('x-content-type-options') === 'nosniff' && !hd.get('x-powered-by'));
const bad = await call('GET', '/pets/not-a-uuid', { token: A.token });
ok('uuid ngawur = 400 (bukan 500)', bad.status === 400);
const ex = await call('GET', "/pets/00000000-0000-0000-0000-000000000000'--", { token: A.token });
ok('injeksi di path tidak membocorkan SQL', ex.status === 400 && !JSON.stringify(ex.body).match(/select|syntax|pg_/i));
ok('JSON rusak = 400', (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })).status === 400);

await db.end();
console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
