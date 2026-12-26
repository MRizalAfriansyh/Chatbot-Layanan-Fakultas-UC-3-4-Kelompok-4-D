import { DatabaseSync } from 'node:sqlite';

const schemaSql = `
CREATE TABLE IF NOT EXISTS kategori_layanan (id INTEGER PRIMARY KEY, nama_kategori TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS faq (
  id INTEGER PRIMARY KEY,
  kategori_id INTEGER NOT NULL REFERENCES kategori_layanan(id),
  pertanyaan TEXT NOT NULL,
  jawaban TEXT NOT NULL,
  status_aktif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS kata_kunci (id INTEGER PRIMARY KEY, kata TEXT NOT NULL UNIQUE, jenis TEXT NOT NULL DEFAULT 'umum');
CREATE TABLE IF NOT EXISTS faq_kata_kunci (
  faq_id INTEGER NOT NULL REFERENCES faq(id),
  kata_kunci_id INTEGER NOT NULL REFERENCES kata_kunci(id),
  bobot INTEGER NOT NULL,
  PRIMARY KEY (faq_id, kata_kunci_id)
);
CREATE TABLE IF NOT EXISTS stop_word (id INTEGER PRIMARY KEY, kata TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS dokumen (
  id INTEGER PRIMARY KEY,
  kategori_id INTEGER NOT NULL REFERENCES kategori_layanan(id),
  faq_id INTEGER REFERENCES faq(id),
  judul TEXT NOT NULL,
  jenis TEXT NOT NULL,
  url TEXT NOT NULL,
  status_aktif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sesi_chat (id INTEGER PRIMARY KEY, session_token TEXT NOT NULL UNIQUE, mulai_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pesan_chat (
  id INTEGER PRIMARY KEY,
  sesi_id INTEGER NOT NULL REFERENCES sesi_chat(id),
  faq_id INTEGER REFERENCES faq(id),
  pengirim TEXT NOT NULL,
  isi TEXT NOT NULL,
  jenis_respons TEXT,
  waktu TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS log_fallback (
  id INTEGER PRIMARY KEY,
  pesan_id INTEGER NOT NULL REFERENCES pesan_chat(id),
  kata_kunci_terekstrak TEXT NOT NULL,
  sudah_ditinjau INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kb_dokumen (
  id INTEGER PRIMARY KEY,
  judul TEXT NOT NULL,
  nama_berkas TEXT NOT NULL,
  tipe TEXT NOT NULL,
  ukuran INTEGER NOT NULL,
  hash TEXT NOT NULL,
  akses TEXT NOT NULL DEFAULT 'publik' CHECK (akses IN ('publik', 'staf', 'admin')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Processing', 'Indexed', 'Failed')),
  mode_indeks TEXT,
  jumlah_halaman INTEGER,
  jumlah_chunk INTEGER NOT NULL DEFAULT 0,
  galat TEXT,
  catatan TEXT,
  sumber_seed TEXT UNIQUE,
  versi INTEGER NOT NULL DEFAULT 1,
  dibuat_at TEXT NOT NULL,
  diperbarui_at TEXT NOT NULL,
  diindeks_at TEXT,
  berkas BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS kb_chunk (
  id INTEGER PRIMARY KEY,
  dokumen_id INTEGER NOT NULL REFERENCES kb_dokumen(id) ON DELETE CASCADE,
  urutan INTEGER NOT NULL,
  halaman INTEGER,
  halaman_akhir INTEGER,
  bagian TEXT,
  teks TEXT NOT NULL,
  tokens TEXT NOT NULL,
  embedding BLOB
);
CREATE INDEX IF NOT EXISTS idx_kb_chunk_dokumen ON kb_chunk(dokumen_id);
CREATE TABLE IF NOT EXISTS kb_meta (kunci TEXT PRIMARY KEY, nilai TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS umpan_balik (
  id INTEGER PRIMARY KEY,
  pesan_id INTEGER NOT NULL UNIQUE REFERENCES pesan_chat(id),
  rating TEXT NOT NULL CHECK (rating IN ('up', 'down')),
  created_at TEXT NOT NULL
);
`;

// Menu topik: hanya pertanyaan contoh. Jawaban TIDAK disimpan di sini; jawaban selalu diambil dari dokumen pada knowledge base.
const seedKategori = ['KRS', 'Heregistrasi', 'MBKM', 'Beban Studi', 'Cuti Akademik', 'Status Mahasiswa', 'Penilaian dan IPK', 'Tugas Akhir', 'Yudisium', 'Wisuda'];

const seedMenuQuestions = [
  'Apa itu KRS dan bagaimana ketentuannya?',
  'Bagaimana ketentuan heregistrasi mahasiswa?',
  'Apa itu MBKM menurut pedoman akademik?',
  'Berapa beban belajar minimal dan masa studi maksimal program sarjana?',
  'Bagaimana prosedur pengajuan cuti akademik?',
  'Apa saja status mahasiswa dan ketentuan putus studi?',
  'Bagaimana sistem penilaian dan perhitungan IPK?',
  'Bagaimana syarat dan alur sidang tugas akhir?',
  'Apa syarat mendaftar yudisium?',
  'Bagaimana tata cara pendaftaran wisuda?',
];

const seedStopWords = ['apa', 'itu', 'yang', 'bagaimana', 'cara', 'dan', 'di', 'ke', 'dari', 'untuk', 'saya', 'aku', 'tolong', 'minta', 'mau', 'ingin', 'bisa', 'apakah', 'ada', 'dong', 'ini', 'dengan', 'atau', 'pada', 'adalah', 'kapan', 'mana', 'mohon', 'boleh', 'melihat'];

const seedSiakadOperations = ['ubah', 'mengubah', 'ganti', 'mengganti', 'hapus', 'menghapus', 'edit', 'menginput', 'inputkan', 'batalkan'];

export function createDatabase(filePath = ':memory:') {
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schemaSql);
  if (isDatabaseEmpty(db)) seedDatabase(db);
  migrateDatabase(db);
  return db;
}

function isDatabaseEmpty(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM kategori_layanan').get().total === 0;
}

const menuVersion = '2';

function seedDatabase(db) {
  const insertKategori = db.prepare('INSERT INTO kategori_layanan (nama_kategori) VALUES (?)');
  seedKategori.forEach((nama) => insertKategori.run(nama));
  const insertFaq = db.prepare("INSERT INTO faq (kategori_id, pertanyaan, jawaban) VALUES (?, ?, '')");
  seedMenuQuestions.forEach((pertanyaan, index) => insertFaq.run(index + 1, pertanyaan));

  const insertOperasi = db.prepare("INSERT OR IGNORE INTO kata_kunci (kata, jenis) VALUES (?, 'operasi_siakad')");
  seedSiakadOperations.forEach((kata) => insertOperasi.run(kata));
  const insertStopWord = db.prepare('INSERT INTO stop_word (kata) VALUES (?)');
  seedStopWords.forEach((kata) => insertStopWord.run(kata));
}

// Basis data lama (versi FAQ statis) dimigrasikan di tempat: jawaban tertanam dan dokumen dummy dihapus, id menu dipertahankan.
function migrateDatabase(db) {
  const columns = db.prepare('PRAGMA table_info(pesan_chat)').all().map((column) => column.name);
  if (!columns.includes('sumber_json')) db.exec('ALTER TABLE pesan_chat ADD COLUMN sumber_json TEXT');
  const current = db.prepare("SELECT nilai FROM kb_meta WHERE kunci = 'menu_version'").get();
  if (current?.nilai === menuVersion) return;
  const updateKategori = db.prepare('UPDATE kategori_layanan SET nama_kategori = ? WHERE id = ?');
  seedKategori.forEach((nama, index) => updateKategori.run(nama, index + 1));
  const updateFaq = db.prepare("UPDATE faq SET pertanyaan = ?, jawaban = '', kategori_id = ?, status_aktif = 1 WHERE id = ?");
  seedMenuQuestions.forEach((pertanyaan, index) => updateFaq.run(pertanyaan, index + 1, index + 1));
  db.exec('DELETE FROM dokumen');
  db.exec('DELETE FROM faq_kata_kunci');
  db.exec("DELETE FROM kata_kunci WHERE jenis <> 'operasi_siakad'");
  db.prepare("INSERT INTO kb_meta (kunci, nilai) VALUES ('menu_version', ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").run(menuVersion);
}
