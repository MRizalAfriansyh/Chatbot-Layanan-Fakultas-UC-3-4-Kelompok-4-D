# Chatbot Layanan Fakultas (Kelompok 4)

Tugas Praktik RPL: Software Construction dan Good Coding Practices.
Program Studi Teknik Informatika, UIN Syarif Hidayatullah Jakarta. Dosen: Dr. Dewi Khairani, M.Sc.

Chatbot menjawab pertanyaan dari dokumen yang diunggah (PDF, DOCX, TXT, MD) memakai RAG: ekstraksi teks, chunking, embedding Gemini, indeks hibrida (BM25 + vektor), lalu jawaban LLM yang hanya berdasar kutipan dokumen, lengkap dengan referensi dokumen dan halaman atau bagian. Tidak ada jawaban yang ditulis tetap di kode atau basis data. Bagian "Implementasi awal (UTS)" di bawah menjelaskan rancangan FAQ lama yang kini hanya tersisa sebagai menu pertanyaan contoh.

## RAG dan knowledge base

Alur: unggah dokumen -> status Pending -> Processing (ekstraksi, chunking, embedding) -> Indexed (atau Failed dengan pesan galat). Saat bertanya: pencarian BM25 + embedding (digabung RRF) -> bila tidak ada bagian relevan jawaban "tidak ditemukan" -> LLM menjawab dari kutipan -> server menyusun referensi dari kutipan yang dipakai. Tanpa LLM_API_KEY chatbot tetap berjalan dengan pencarian leksikal dan jawaban berupa kutipan langsung dokumen (diberi label).

Variabel lingkungan: `LLM_API_KEY` (Gemini; juga untuk embedding), `LLM_MODEL` (bawaan gemini-flash-latest, boleh beberapa dipisah koma), `EMBEDDING_MODEL` (bawaan gemini-embedding-001; alternatif gemini-embedding-2), `EMBEDDING_DIMENSIONS` (768), `ADMIN_KEY` (admin: kelola dokumen dan statistik), `STAFF_KEY` (staf: dapat membaca dokumen berakses staf), `DB_FILE` (bawaan data/chatbot.db), `LLM_DEBUG=true`.

Hak akses dokumen: publik, staf, admin. Dokumen awal: `knowledge/` (SK Rektor 1617/2024). Kelola dokumen lewat tombol "Kelola dokumen" (kunci admin) atau API `/api/admin/documents`. Verifikasi dengan Gemini asli: `npm run kb:verify`.

Pemasangan: `npm install` (satu dependensi, `unpdf`, untuk membaca PDF), lalu `npm start`.

## Cara menjalankan

Syarat: Node.js 22 atau lebih baru. `node:sqlite` bawaan; satu dependensi: `unpdf`.

```
npm install     # sekali saja (unpdf untuk PDF)
npm test        # menjalankan 58 pengujian otomatis
npm start       # buka http://localhost:3000
```

Contoh API: `POST /api/chat` dengan body `{"message": "minta formulir surat keterangan", "sessionToken": "abc"}`.

## 1. FR yang dikerjakan dan keterkaitan dengan rancangan

| FR | Kebutuhan | UC | Rancangan terkait | Modul kode |
|----|-----------|----|-------------------|------------|
| FR-04 | Terima pesan teks bebas | UC-03 | AD-01 langkah ketik dan kirim; SD-02 langkah 1-2 | `validation/messageValidator.js`, `server.js` |
| FR-05 | Ekstraksi kata kunci | UC-13 (include UC-03) | AD-01 normalisasi, tokenisasi, hapus stop words; SD-02 langkah 3-5 | `extraction/keywordExtractor.js` |
| FR-06 | Cocokkan kata kunci dan hitung skor | UC-03 | AD-01 cari FAQ; SD-02 langkah 6-9 | `router/faqRouter.js` |
| FR-07 | Kirim jawaban statis bila skor memenuhi ambang | UC-03 | AD-01 skor >= ambang | `services/chatService.js` |
| FR-08, FR-11 | Fallback bila kata kunci kosong atau skor di bawah ambang | UC-14 (extend UC-03) | AD-01 respons fallback; SD-02 cabang A dan D | `services/chatService.js`, `config.js` |
| FR-09 | Tautan dokumen aktif | UC-04 | AD-01 ambil jawaban + tautan; SD-02 langkah C1-C5 | `repositories/documentRepository.js` |
| FR-10 | Tolak operasi SIAKAD | UC-15 (extend UC-03) | AD-01 tolak dan arahkan ke SIAKAD; SD-02 cabang B | `services/chatService.js` |
| FR-15 | Catat pesan dan log fallback | UC-19 (include UC-03) | AD-01 catat pesan dan log; ERD pesan_chat, log_fallback | `repositories/chatLogRepository.js` |

Input, proses, output:

1. Input: teks pertanyaan (1 sampai 500 karakter) dan token sesi.
2. Proses: validasi, ekstraksi kata kunci, cek operasi SIAKAD, hitung skor tiap FAQ aktif, pilih skor tertinggi, ambil dokumen aktif, catat percakapan.
3. Output: `{ type, reply, documents }` dengan `type` berupa `answer`, `fallback`, atau `refuseSiakad`.

Skor kecocokan = total bobot kata kunci FAQ yang cocok dibagi total bobot semua kata kunci FAQ tersebut. Ambang bawaan 0,5 (`src/config.js`). Struktur tabel mengikuti ERD (`src/database.js`).

Struktur kode:

```
src/
  config.js                       konstanta (ambang, batas panjang, pesan balasan)
  errors.js                       ValidationError
  database.js                     skema ERD dan data contoh
  validation/messageValidator.js  validasi input
  extraction/keywordExtractor.js  UC-13
  router/faqRouter.js             hitung skor dan pilih FAQ
  repositories/                   akses basis data (faq, dokumen, log chat)
  services/chatService.js         alur UC-03 dan UC-04
  server.js, public/index.html    API dan widget chat
test/chatbot.test.js              12 pengujian
```

## 2. Prinsip yang diterapkan

1. Meaningful naming (camelCase): `extractKeywords`, `calculateScore`, `findActiveDocumentsByFaqId`. Nama kolom basis data tetap snake_case karena mengikuti ERD.
2. Modularity: kode dipisah menjadi validasi, ekstraksi, router, repository, dan service.
3. Single Responsibility: tiap fungsi satu tugas (misalnya `normalizeText` hanya menyeragamkan teks).
4. DRY: balasan dan pencatatan terpusat di `buildXxxResult` dan `recordExchange`.
5. Input validation: `validateUserMessage` dan `validateSessionToken`.
6. Error handling: `ValidationError` menjadi HTTP 400, kesalahan lain menjadi HTTP 500 dengan pesan umum, pencatatan memakai transaksi dengan rollback.
7. Code readability: indentasi dan gaya konsisten, tanpa angka dan teks ajaib.

## 3. Code review dan refactoring (before dan after)

Draf awal ada pada commit `v1` dan hasil refactor pada commit `refactor`. Lihat dengan `git show <commit>`.

### Temuan 1: Query SQL disusun dengan penggabungan string (celah SQL injection)

Masalah: teks pengguna langsung disambung ke perintah SQL, sehingga masukan seperti `'); DROP TABLE faq; --` dapat dieksekusi. Terbukti lewat TC-10 yang gagal pada v1.

Before:
```js
db.exec("INSERT INTO pesan_chat (sesi_id, pengirim, isi, waktu) VALUES (" + s.id + ", 'user', '" + text + "', '" + new Date().toISOString() + "')");
let docs = db.prepare('SELECT judul, url FROM dokumen WHERE status_aktif = 1 AND faq_id = ' + best.id).all();
```

After:
```js
const inserted = db.prepare(
  'INSERT INTO pesan_chat (sesi_id, faq_id, pengirim, isi, jenis_respons, waktu) VALUES (?, ?, ?, ?, ?, ?)',
).run(sessionId, faqId, sender, content, responseType, currentTimestamp());
// ...
db.prepare('SELECT judul AS title, url FROM dokumen WHERE status_aktif = 1 AND faq_id = ?').all(faqId);
```

### Temuan 2: Tidak ada validasi input

Masalah: `text.toLowerCase()` langsung dipanggil, sehingga `null` atau angka menyebabkan TypeError mentah, dan pesan kosong atau 5000 karakter tetap diproses. TC-04 sampai TC-06 gagal pada v1.

Before:
```js
export function processMessage(db, text, token) {
  let t = text.toLowerCase();
```

After:
```js
export function validateUserMessage(rawMessage) {
  if (typeof rawMessage !== 'string') throw new ValidationError('Pesan harus berupa teks.');
  const trimmedMessage = rawMessage.trim();
  if (trimmedMessage === '') throw new ValidationError('Pesan tidak boleh kosong.');
  if (trimmedMessage.length > maxMessageLength) throw new ValidationError(`Pesan maksimal ${maxMessageLength} karakter.`);
  return trimmedMessage;
}
```

### Temuan 3: Satu fungsi besar dengan banyak tanggung jawab

Masalah: satu fungsi `processMessage` sekitar 80 baris mengurus sesi, ekstraksi, deteksi SIAKAD, perhitungan skor, pengambilan dokumen, dan penulisan log. Sulit dibaca dan diuji per bagian.

Before:
```js
export function processMessage(db, text, token) {
  // sesi ... ekstraksi ... simpan pesan ... operasi siakad ... cari faq ... dokumen ... log (semua di satu fungsi)
```

After (alur tingkat atas kini mengikuti AD-01):
```js
export function processMessage(db, rawMessage, rawSessionToken) {
  const userText = validateUserMessage(rawMessage);
  const sessionToken = validateSessionToken(rawSessionToken);
  const keywords = extractKeywords(userText, findStopWords(db));
  const result = decideResult(db, keywords);
  const sessionId = findOrCreateSessionId(db, sessionToken);
  recordExchange(db, { sessionId, userText, keywords, result });
  return result;
}
```

### Temuan 4: Kode berulang dan nilai ajaib

Masalah: blok fallback (update pesan, insert log, insert balasan, return) ditulis dua kali, begitu pula blok penolakan SIAKAD. Teks balasan dan ambang `0.5` tertanam di tengah kode.

Before:
```js
db.prepare("UPDATE pesan_chat SET jenis_respons = 'fallback' WHERE id = ?").run(pid);
db.prepare('INSERT INTO log_fallback ...').run(pid, '', new Date().toISOString());
db.prepare("INSERT INTO pesan_chat ... 'bot' ...").run(s.id, 'Maaf, saya belum memahami pertanyaan Anda. ...', ...);
return { type: 'fallback', reply: 'Maaf, saya belum memahami pertanyaan Anda. ...', documents: [] };
// ... blok yang sama muncul lagi untuk skor di bawah 0.5
if (best == null || bestScore < 0.5) {
```

After:
```js
function buildFallbackResult() {
  return { type: responseTypes.fallback, reply: replyMessages.fallback, documents: [] };
}
// satu pintu pencatatan untuk semua jenis hasil
recordExchange(db, { sessionId, userText, keywords, result });
// config.js
export const matchThreshold = 0.5;
```

### Temuan 5: Penamaan tidak jelas

Masalah: variabel `s`, `t`, `w`, `sw`, `kw`, `sc`, `pid`, `i`, `j` sulit dipahami, dan penulisan tidak konsisten (`==` dan `!=` bercampur).

Before:
```js
let sw = db.prepare('SELECT kata FROM stop_word').all().map((r) => r.kata);
let kw = [];
for (let i = 0; i < w.length; i++) { if (w[i] != '' && !sw.includes(w[i])) kw.push(w[i]); }
```

After:
```js
export function removeStopWords(tokens, stopWords) {
  const stopWordSet = new Set(stopWords);
  return tokens.filter((token) => !stopWordSet.has(token));
}
```

### Temuan 6: Pencatatan tanpa transaksi

Masalah: pesan pengguna, balasan bot, dan log fallback ditulis terpisah. Bila salah satu gagal, data tersimpan setengah-setengah.

Before: tiga `INSERT` terpisah tanpa `BEGIN` dan `COMMIT`.

After: `recordExchange` membungkusnya dengan `BEGIN`, `COMMIT`, dan `ROLLBACK` saat error.

Perilaku fungsional yang ditetapkan (jawaban FAQ, fallback, penolakan SIAKAD, tautan dokumen aktif, ambang 0,5) tidak berubah. Hasil tes pada jalur normal identik sebelum dan sesudah refactor.

## 4. Hasil pengujian

Dijalankan dengan `npm test`. Kolom Sesuai menunjukkan hasil setelah refactor. Pada v1, TC-04, TC-05, TC-06, dan TC-10 tidak sesuai (8 dari 12 lulus).

| ID | FR | Langkah | Sesuai |
|----|----|---------|--------|
| TC-01 Normal | FR-04 sampai FR-07 | Kirim "bagaimana cara mengisi KRS"; jawaban FAQ KRS tampil tanpa tautan (dokumen lama nonaktif) | [x] |
| TC-02 Normal | FR-09 | Kirim "minta formulir surat keterangan"; jawaban tampil dengan 1 tautan dokumen aktif | [x] |
| TC-03 Normal | FR-10 | Kirim "tolong ubah KRS saya"; ditolak dan diarahkan ke SIAKAD | [x] |
| TC-04 Invalid | FR-04 | Kirim pesan kosong atau spasi saja; ditolak (ValidationError, HTTP 400) | [x] |
| TC-05 Invalid | FR-04 | Kirim `null` atau angka sebagai pesan; ditolak | [x] |
| TC-06 Invalid | FR-04 | Kirim pesan 501 karakter; ditolak | [x] |
| TC-07 Edge | FR-05, FR-08 | Kirim "apa itu yang" (semua stop words); fallback | [x] |
| TC-08 Edge | FR-06, FR-07 | Kirim "KRS" (huruf besar, skor tepat 0,5); tetap dijawab | [x] |
| TC-09 Edge | FR-05, FR-08 | Kirim `!!!@@@### $%^&*()`; fallback tanpa error | [x] |
| TC-10 Edge | FR-04, FR-15 | Kirim `'); DROP TABLE faq; --`; fallback, tabel faq tetap 4 baris, teks tersimpan apa adanya | [x] |
| TC-11 Edge | FR-06 | Kirim `' OR '1'='1`; fallback, data tidak berubah | [x] |
| TC-12 | FR-08, FR-15 | Satu pertanyaan gagal dan satu berhasil; log_fallback berisi 1 baris, pesan_chat 4 baris | [x] |

Expected result sama dengan actual result untuk seluruh kasus di atas (12 dari 12 lulus).

## 5. Daftar kontribusi anggota

Isi kolom kontribusi sesuai pekerjaan yang benar-benar dilakukan masing-masing anggota.

| Nama | NIM | Kontribusi |
|------|-----|------------|
| Muhammad Rizal Afriansyah | 1251420052 | |
| Rafid Murtaza | 1251420053 | |
| Tubagus Dzaky Dharmawan | 1251420024 | |
| Zahran Muhammad Inayaturrahman | 1251420113 | |

## Pengembangan Lanjutan (Versi 2): Tampilan Baru dan Fitur Tambahan

Pada tahap ini chatbot disempurnakan tanpa mengubah alur inti UC-03 dan UC-04. Seluruh kode tetap camelCase, modular, dan query tetap berparameter.

### Tampilan baru

![Beranda](docs/ui-beranda.png)
![Percakapan](docs/ui-percakapan.png)

- Tata letak dua kolom: panel topik layanan di kiri, percakapan di kanan. Di ponsel panel topik menjadi menu geser.
- Mode terang dan gelap (mengikuti pengaturan perangkat, bisa diganti manual, tersimpan di peramban).
- Layar sambutan dengan kartu topik, animasi mengetik, jam kirim, dan kartu dokumen yang bisa diklik.
- Kolom pesan yang membesar otomatis, penghitung karakter, Enter untuk kirim, Shift+Enter untuk baris baru.
- Aksesibel: label ARIA, fokus terlihat jelas, mendukung pengaturan "kurangi animasi".
- Seluruh teks dari server dirender memakai textContent sehingga aman dari XSS.

### Fitur tambahan

| No | Fitur | Penjelasan | Berkas utama |
|----|-------|------------|--------------|
| 1 | Data FAQ diperluas | 10 topik: KRS, surat keterangan, MBKM, jadwal, cuti, UKT, beasiswa, skripsi, wisuda, kontak TU | src/database.js |
| 2 | Sapaan dan terima kasih | "Halo", "terima kasih", "sampai jumpa" dijawab ramah, bukan fallback | src/smalltalk/smallTalkDetector.js |
| 3 | Toleransi salah ketik | "jadwl kulia" tetap dipahami (jarak edit Levenshtein) | src/extraction/typoCorrector.js |
| 4 | Saran pertanyaan | Setelah jawaban muncul pertanyaan terkait; saat fallback muncul pertanyaan yang mirip | src/services/chatService.js |
| 5 | Menu topik | Daftar topik dan pertanyaan di panel kiri, sekali klik langsung bertanya | src/services/menuService.js |
| 6 | Riwayat percakapan | Chat tetap ada setelah halaman dimuat ulang (token sesi di peramban) | src/services/historyService.js |
| 7 | Umpan balik jawaban | Tombol jempol atas dan bawah per jawaban, disimpan di tabel umpan_balik | src/services/feedbackService.js |
| 8 | Statistik layanan | Jumlah pertanyaan, persentase terjawab, jawaban membantu, pertanyaan populer, dan pertanyaan belum terjawab untuk ditinjau admin | src/services/statsService.js |
| 9 | Pembatas laju | Maksimal 30 pesan per menit per alamat IP (HTTP 429) | src/rateLimiter.js |
| 10 | Penyimpanan permanen opsional | `DB_FILE=chatbot.db npm start` menyimpan data ke berkas | src/database.js |
| 11 | Kunci admin opsional | `ADMIN_KEY=rahasia npm start` mengunci panel statistik | src/server.js |
| 12 | Salin jawaban, simpan percakapan (.txt), percakapan baru | Tombol di antarmuka | public/index.html |

### Endpoint API

| Metode | Alamat | Fungsi |
|--------|--------|--------|
| POST | /api/chat | Kirim pesan, menerima jawaban, dokumen, id pesan, dan saran |
| GET | /api/menu | Topik dan pertanyaan untuk menu |
| GET | /api/history?sessionToken=... | Riwayat satu sesi |
| POST | /api/feedback | Kirim penilaian jempol atas atau bawah |
| GET | /api/stats | Statistik layanan (header x-admin-key bila ADMIN_KEY diisi) |
| GET | /api/health | Pemeriksaan server |

### Pengujian tambahan

Jalankan `npm test`. Total ada 25 pengujian otomatis (TC-01 sampai TC-25). Tambahan pada versi 2:

- [x] TC-13 sapaan, terima kasih, perpisahan tidak masuk fallback
- [x] TC-14 sapaan yang disertai pertanyaan tetap dijawab sebagai pertanyaan
- [x] TC-15 dan TC-16 salah ketik diperbaiki, kata yang tidak mirip tidak dipaksa
- [x] TC-17 dan TC-18 saran pertanyaan dan menu topik
- [x] TC-19 riwayat per sesi terpisah dan memuat dokumen aktif
- [x] TC-20 dan TC-21 umpan balik valid tersimpan, tidak valid (rating, id, SQL injection, sesi lain) ditolak
- [x] TC-22 dan TC-23 statistik benar, data kosong tidak membagi nol
- [x] TC-24 pembatas laju menolak lalu pulih
- [x] TC-25 database berkas tidak diisi ulang saat dibuka kembali

Catatan perancangan: tabel `umpan_balik` dan jenis respons `sapaan` adalah tambahan terhadap ERD awal.
