# BulKu API

Backend aplikasi **BulKu** (skrining jenis dan penyakit anabul + chatbot AI), dibuat dengan **NestJS 11 + PostgreSQL 16 + TypeORM**.
Gaya mengikuti project README sebelumnya: respons `{success, message, statusCode, data}`, kolom `snake_case`, migrasi (`synchronize: false`), seeder, RBAC `<modul>.<aksi>`, password di-hash scrypt, access token 900 detik + refresh token.

> Dashboard admin adalah tahap berikutnya. API admin (`/admin/*`) sudah siap dipakai dashboard.

## 1. Menjalankan

Butuh Node.js 20+ dan PostgreSQL (Laragon atau Docker).

```bash
cp .env.example .env        # lalu EDIT: JWT_SECRET, DB_*, SEED_ADMIN_PASSWORD
npm install
npm run migration:run       # membuat 32 tabel
npm run seed                # data awal (aman dijalankan berulang)
npm run start:dev           # http://localhost:3000
```

**Database lewat Docker:** `docker compose up -d` (port host 5436, set `DB_PORT=5436`).
**Database lewat Laragon:** buat database `bulku_db` dan user di PostgreSQL Laragon, lalu isi `DB_*` di `.env` (port biasanya 5432).

Buat `JWT_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
Server menolak start bila `JWT_SECRET` kurang dari 32 karakter atau masih nilai contoh.

Akun admin awal: `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` di `.env`. **Ganti password ini sebelum dipakai sungguhan.**

Import `postman/BulKu-API.postman_collection.json` ke Postman. Jalankan berurutan dari folder 1; token dan ID tersimpan otomatis ke variabel koleksi.

## 2. Format respons

```json
{ "success": true, "message": "Data berhasil diambil", "statusCode": 200, "data": { } }
```
Error: `{ "success": false, "statusCode": 404, "error": "NOT_FOUND", "message": "Hewan tidak ditemukan" }`.
Daftar berhalaman: `data: { items: [], meta: { page, limit, total, totalPages } }` (`?page=1&limit=20`, maksimal 100).
Semua nama field JSON memakai **camelCase** (`accessToken`, `refreshToken`, `expiresIn`).

## 3. Endpoint

Semua butuh `Authorization: Bearer <accessToken>` kecuali yang bertanda (publik).

| Area | Endpoint |
|---|---|
| Auth | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password` (publik, kecuali logout dan change-password) |
| Profil | `GET/PATCH /me`, `POST/GET /me/photo` |
| Hewan | `GET /animal-types` (publik), `GET/POST /pets`, `GET/PATCH/DELETE /pets/:id`, `POST/GET /pets/:id/photo` |
| Skrining | `GET /screening-questions`, `POST /screenings`, `POST /screenings/:id/answers`, `POST /screenings/:id/complete`, `GET /screenings`, `GET /screenings/:id` |
| Pindai foto | `POST /pets/:petId/scans` (multipart `file` + `purpose` = breed/skin/profile), `GET /scans`, `GET /scans/:id`, `GET /scans/:id/image` |
| Chatbot | `POST/GET /chat/conversations`, `POST/GET /chat/conversations/:id/messages`, `POST /chat/conversations/:id/close` |
| Klinik | `GET /providers?lat=&lng=&service=&emergency=` (publik), `GET /providers/:id`, `GET /providers/:id/slots?date=YYYY-MM-DD`, `GET /care-services` (semua publik) |
| Booking | `POST/GET /bookings`, `GET /bookings/:id`, `PATCH /bookings/:id/cancel` |
| Riwayat sesi | `POST/GET /pets/:petId/sessions`, `PATCH/DELETE /pets/:petId/sessions/:id` |
| Sesi makan | `POST/GET /pets/:petId/feedings`, `GET /pets/:petId/feedings/stats`, `DELETE .../:id` |
| Admin | `/admin/*`, lihat bagian 6 |

### Alur skrining (menggantikan 3 pertanyaan yang di-hardcode di Flutter)
1. `GET /screening-questions` atau `POST /screenings {petId}` (respons sudah memuat pertanyaan; `{pet_name}` terisi nama hewan).
2. Untuk tiap pertanyaan: `POST /screenings/:id/answers {questionId, optionId}`.
3. `POST /screenings/:id/complete` mengembalikan `triageLevel` (`routine` / `urgent` / `emergency`), daftar kondisi (maks 3), `careSteps`, `disclaimer`, dan **`action`**:
   - `emergency` → buka layar Perawatan Darurat
   - `book_vet` → tombol booking dokter
   - `home_care` → tampilkan langkah perawatan di rumah

Bobot penilaian dan penanda *red flag* **tidak pernah dikirim ke app**; semuanya dihitung di server.
Pilihan "Tidak / ragu" pada pertanyaan 3 = darurat, sama seperti prototipe. Admin bisa mengubah pertanyaan, opsi, gejala, dan kondisi tanpa mengubah kode.

### Chatbot
Urutan keputusan setiap pesan (di backend, bukan di app):
1. **Darurat** (tabel `safety_rules`, tipe `emergency`) → jawaban tetap + `action: "emergency"`. Frasa yang didahului negasi ("tidak kejang", "tanpa muntah darah") diabaikan.
2. **Minta obat/dosis** (`refuse_medication`) → ditolak sopan + `action: "book_vet"`.
3. **Hewan belum didukung** (Burung, Lainnya) → `unsupported_species`. Peringatan darurat tetap berlaku untuk semua hewan.
4. Selain itu → penyedia chat (`CHAT_PROVIDER`):
   - `rule_based` (default): pencarian kata kunci di tabel `kb_entries`. Tanpa API berbayar.
   - `rag_service`: layanan Python (`rag-service/`) berbasis notebook-mu. Bila layanan mati, otomatis turun ke `rule_based`.
5. Tidak ada jawaban yang cocok → `out_of_scope` + `action: "symptom_check"`.

Field penting di tiap pesan balasan: `mode`, `action` (`none` | `emergency` | `book_vet` | `symptom_check`). Flutter cukup memetakan `action` ke tombol.

### Pindai foto real-time
Pindai real-time sebaiknya dijalankan **di HP** (kamera + model ringan), bukan mengirim video ke server. Saat pengguna menekan "ambil", kirim **satu frame JPEG** ke `POST /pets/:petId/scans`. Server menyimpan foto secara privat dan, selama `VISION_PROVIDER=none`, membalas `analysisStatus: "not_configured"`. Titik sambung penyedia AI (`ScansService.upload`) sudah disiapkan; tinggal diisi setelah kamu memilih layanan. **API key AI hanya boleh ada di backend**, jangan di app Flutter.

## 4. Keamanan (yang dijaga dan di mana)

| Risiko | Penjagaan |
|---|---|
| Data pengguna A terbaca B | Semua query user dibatasi `user_id` dari **token**, bukan dari body. Data milik orang lain → **404** (bukan 403) agar keberadaannya tidak bocor. |
| Data menempel ke hewan orang lain | **Foreign key komposit** `(pet_id, user_id) → pets(id, owner_id)` pada skrining, foto, chat, booking, sesi, catatan makan. Database sendiri menolaknya, walau ada bug di kode. |
| Double booking | Partial unique index: satu slot klinik dan satu hewan/jam hanya boleh punya satu booking aktif (race condition aman). |
| Mass assignment (`ownerId`, `role`, `isActive` dari body) | `ValidationPipe` whitelist + `forbidNonWhitelisted`: field asing → 400. |
| Password | scrypt + salt; minimal 8 karakter dengan huruf dan angka. Hash tidak pernah dikembalikan. |
| Brute force | Login: 5 gagal → kunci 15 menit; throttling per IP; pesan error sama untuk email tak terdaftar (timing disamakan). |
| Token dicuri | Access token 15 menit; refresh token di-rotasi, **dipakai ulang → seluruh keluarga token dicabut**. Token reset password disimpan sebagai SHA-256. Menonaktifkan user mencabut semua sesinya. |
| Unggah file berbahaya | Jenis file dicek dari isi (JPEG/PNG/WebP), nama diacak, batas ukuran, folder tidak dilayani statis; baca foto hanya lewat endpoint yang memeriksa kepemilikan; path traversal diblok. |
| Kebocoran lewat error | Filter global menyembunyikan detail internal; kode PG dipetakan ke 400/409. |
| Admin berlebihan | RBAC per izin. Membaca percakapan chat butuh izin `chat.view` dan **dicatat di audit log**. Semua perubahan admin dicatat. Admin tak bisa menonaktifkan akunnya sendiri. |
| Header / CORS | helmet; CORS tertutup kecuali `CORS_ORIGINS` diisi. |
| Rahasia | `.env` tidak ikut zip dan sudah di `.gitignore`. |

Catatan jujur: ini bukan pengganti uji penetrasi. Sebelum dipakai di internet, pasang HTTPS (Nginx/Caddy), isi `TRUST_PROXY=true` di belakang proxy, dan cadangkan database.

## 5. Chatbot RAG (opsional)

```
rag-service/
  app.py  Dockerfile  requirements.txt  tests/test_logic.py
  rag_artifacts/        <- ISI dari rag_artifacts.zip hasil notebook (embeddings.npy, chunks.jsonl, config.json)
```
Isi `.env`: `CHAT_PROVIDER=rag_service`, `RAG_URL=http://localhost:8000`, `RAG_INTERNAL_KEY=<acak>`. Jalankan:
```bash
docker compose --profile rag up -d --build
```
Atau tanpa Docker: `pip install -r requirements.txt` lalu `uvicorn app:app --port 8000` (set `RAG_INTERNAL_KEY`, `RAG_ARTIFACTS`).

Perbedaan dengan notebook (disengaja):
- **Aturan darurat / tolak obat dipindah ke database** (`safety_rules`), diedit admin. Regex lama melewatkan banyak kalimat darurat nyata ("kencing berdarah", "napasnya berat dan cepat", "makan cokelat banyak") dan menandai kalimat biasa ("tidak kejang") sebagai darurat.
- **`RAG_MIN_SCORE` default 0.86** (notebook 0.82). Di notebook, "Resep nasi goreng" lolos dengan skor 0.84. Angka ini dari sampel kecil: **uji ulang dengan ≥30 pertanyaan di luar topik** dan sesuaikan.
- **Hanya entri Indonesia (`source = lokal`) yang ditampilkan ke pengguna.** Potongan Inggris dari dataset publik hanya dipakai sebagai pembanding skor.
- Tidak ada panggilan LLM. Kalau nanti memilih penyedia AI, sambungkan di `RagServiceProvider` (backend); jangan di Flutter.

**Belum dilakukan:** retrieval asli belum diuji karena saya belum menerima `rag_artifacts.zip` dan `kb_indonesia.csv`. Yang sudah diuji hanya logika layanan dan sambungan backend ↔ layanan dengan data sintetis.

Isi `kb_entries` bawaan seeder (6 entri umum) **belum ditinjau dokter hewan**. Ganti dengan `kb_indonesia.csv` milikmu, dan gunakan `PATCH /admin/kb-entries/:id/review` untuk menandai yang sudah ditinjau. Teks medis sebaiknya ditinjau dokter hewan sebelum dirilis.

## 6. API admin (untuk dashboard)

Izin: `user.view`, `user.manage`, `role.manage`, `master.manage`, `knowledge.manage`, `provider.manage`, `booking.manage`, `pet.view`, `screening.view`, `chat.view`, `audit.view`, `dashboard.view`. Role `admin` memiliki semuanya; `staff` memiliki operasional (booking, klinik, hewan, skrining, statistik).

- Statistik: `GET /admin/stats` (total, hewan per jenis, triase, kondisi teratas, 14 hari terakhir)
- Pengguna: `GET /admin/users?search=`, `PATCH /admin/users/:id {isActive, roles}`, `GET /admin/roles`
- Baca-saja: `/admin/pets`, `/admin/screenings?status=emergency`, `/admin/bookings`, `/admin/chat/conversations`, `/admin/audit-logs`
- Booking: `PATCH /admin/bookings/:id/status`
- CRUD (`GET list/:id`, `POST`, `PATCH /:id`, `DELETE /:id`): `animal-types`, `breeds`, `symptoms`, `conditions`, `safety-rules`, `kb-entries`, `screening-questions`, `screening-options`, `providers`
- Relasi: `PUT /admin/conditions/:id/care-steps`, `PUT /admin/conditions/:id/symptoms`, `PUT /admin/providers/:id/services`

## 7. Tes

```bash
THROTTLE_OFF=true npm run start:dev      # terminal 1 (batas laju dimatikan HANYA untuk tes)
npm run test:e2e                          # terminal 2
```
122 pemeriksaan: auth (termasuk lupa/reset/ganti password, logout), isolasi antar pengguna, upload file palsu, skrining normal dan darurat, chat (darurat, negasi, tolak obat), double booking, FK komposit di level SQL, hak akses admin, audit log. Tes bisa diulang. Tes layanan RAG: `python rag-service/tests/test_logic.py`.

## 8. Perubahan yang diperlukan di app Flutter

- `id` hewan/booking/dsb. sekarang **UUID string** dari server (bukan angka lokal).
- Token: `accessToken`, `refreshToken` (camelCase). Simpan di `flutter_secure_storage`, bukan SharedPreferences. Saat 401, panggil `/auth/refresh` lalu ulangi permintaan.
- Password minimal **8 karakter + huruf + angka** (app sekarang mengizinkan 6).
- Hewan: kirim `birthDate` (server menghitung `age`); tambah pilihan **Hamster**. Foto hewan lewat `/pets/:id/photo`.
- Booking: server menyimpan **banyak** booking; app saat ini hanya satu. Pakai `GET /bookings`.
- "Sesi Makan 3/Jam" kini dari `GET /pets/:petId/feedings/stats`.
- Chat/skrining: render `action` sebagai tombol; tampilkan `disclaimer`.
- Tombol login Google/Facebook belum tersambung ke backend (belum dibuat).
- Burung: chat menjawab "belum didukung", skrining dan booking tetap bisa.
- Alamat dan koordinat 3 klinik bawaan seeder adalah **contoh**; ganti lewat admin.

## 9. Struktur

```
src/
  config/       data source + penamaan snake_case
  entities/     tabel (account, pets, knowledge, screening, chat, care, audit)
  migrations/   InitialSchema + SafetyRuleUnique
  common/       guard JWT/izin, respons, validasi, hash, penyimpanan file, audit
  modules/      auth, me, pets, screenings(+scan), chat, care(booking/sesi/makan), admin
  database/seed.ts
rag-service/    layanan RAG (FastAPI)
scripts/e2e.mjs
postman/
```
