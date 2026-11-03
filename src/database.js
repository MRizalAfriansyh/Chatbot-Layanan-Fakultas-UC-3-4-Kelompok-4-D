import { DatabaseSync } from 'node:sqlite';

const schemaSql = `
CREATE TABLE kategori_layanan (id INTEGER PRIMARY KEY, nama_kategori TEXT NOT NULL);
CREATE TABLE faq (
  id INTEGER PRIMARY KEY,
  kategori_id INTEGER NOT NULL REFERENCES kategori_layanan(id),
  pertanyaan TEXT NOT NULL,
  jawaban TEXT NOT NULL,
  status_aktif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE kata_kunci (id INTEGER PRIMARY KEY, kata TEXT NOT NULL UNIQUE, jenis TEXT NOT NULL DEFAULT 'umum');
CREATE TABLE faq_kata_kunci (
  faq_id INTEGER NOT NULL REFERENCES faq(id),
  kata_kunci_id INTEGER NOT NULL REFERENCES kata_kunci(id),
  bobot INTEGER NOT NULL,
  PRIMARY KEY (faq_id, kata_kunci_id)
);
CREATE TABLE stop_word (id INTEGER PRIMARY KEY, kata TEXT NOT NULL UNIQUE);
CREATE TABLE dokumen (
  id INTEGER PRIMARY KEY,
  kategori_id INTEGER NOT NULL REFERENCES kategori_layanan(id),
  faq_id INTEGER REFERENCES faq(id),
  judul TEXT NOT NULL,
  jenis TEXT NOT NULL,
  url TEXT NOT NULL,
  status_aktif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE sesi_chat (id INTEGER PRIMARY KEY, session_token TEXT NOT NULL UNIQUE, mulai_at TEXT NOT NULL);
CREATE TABLE pesan_chat (
  id INTEGER PRIMARY KEY,
  sesi_id INTEGER NOT NULL REFERENCES sesi_chat(id),
  faq_id INTEGER REFERENCES faq(id),
  pengirim TEXT NOT NULL,
  isi TEXT NOT NULL,
  jenis_respons TEXT,
  waktu TEXT NOT NULL
);
CREATE TABLE log_fallback (
  id INTEGER PRIMARY KEY,
  pesan_id INTEGER NOT NULL REFERENCES pesan_chat(id),
  kata_kunci_terekstrak TEXT NOT NULL,
  sudah_ditinjau INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
`;

const seedKategori = ['KRS', 'Surat Keterangan', 'MBKM', 'Jadwal Kuliah'];

// [kategoriId, pertanyaan, jawaban, [[kata, bobot], ...]]
const seedFaq = [
  [1, 'Bagaimana cara mengisi KRS?', 'Pengisian KRS dilakukan melalui SIAKAD pada masa KRS sesuai kalender akademik. Login, pilih mata kuliah, lalu simpan dan minta persetujuan dosen PA.', [['krs', 3], ['isi', 1], ['mengisi', 1], ['pengisian', 1]]],
  [2, 'Bagaimana cara meminta surat keterangan aktif kuliah?', 'Isi formulir surat keterangan aktif kuliah lalu serahkan ke TU fakultas. Surat diproses maksimal 3 hari kerja.', [['surat', 3], ['keterangan', 2], ['aktif', 1], ['formulir', 1]]],
  [3, 'Apa itu MBKM dan bagaimana pedomannya?', 'MBKM (Merdeka Belajar Kampus Merdeka) memungkinkan mahasiswa belajar di luar prodi. Ketentuan lengkap ada pada pedoman MBKM.', [['mbkm', 4], ['pedoman', 2], ['magang', 1], ['merdeka', 1]]],
  [4, 'Di mana melihat jadwal kuliah?', 'Jadwal kuliah semester berjalan dapat dilihat di SIAKAD pada menu Jadwal Kuliah.', [['jadwal', 3], ['kuliah', 2], ['semester', 1]]],
];

// [kategoriId, faqId, judul, jenis, url, statusAktif]
const seedDokumen = [
  [2, 2, 'Formulir Surat Keterangan Aktif Kuliah', 'formulir', 'https://example.ac.id/dokumen/form-surat-keterangan.pdf', 1],
  [3, 3, 'Pedoman MBKM', 'pdf', 'https://example.ac.id/dokumen/pedoman-mbkm.pdf', 1],
  [1, 1, 'Panduan KRS Lama (tidak berlaku)', 'pdf', 'https://example.ac.id/dokumen/panduan-krs-lama.pdf', 0],
];

const seedStopWords = ['apa', 'itu', 'yang', 'bagaimana', 'cara', 'dan', 'di', 'ke', 'dari', 'untuk', 'saya', 'aku', 'tolong', 'minta', 'mau', 'ingin', 'bisa', 'apakah', 'ada', 'dong', 'ini', 'dengan', 'atau', 'pada', 'adalah', 'kapan', 'mana', 'mohon', 'boleh', 'melihat'];

const seedSiakadOperations = ['ubah', 'mengubah', 'ganti', 'mengganti', 'hapus', 'menghapus', 'edit', 'menginput', 'inputkan', 'batalkan'];

export function createDatabase(filePath = ':memory:') {
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schemaSql);
  seedDatabase(db);
  return db;
}

function seedDatabase(db) {
  const insertKategori = db.prepare('INSERT INTO kategori_layanan (nama_kategori) VALUES (?)');
  seedKategori.forEach((nama) => insertKategori.run(nama));

  const insertFaq = db.prepare('INSERT INTO faq (kategori_id, pertanyaan, jawaban) VALUES (?, ?, ?)');
  const insertKataKunci = db.prepare("INSERT OR IGNORE INTO kata_kunci (kata, jenis) VALUES (?, 'umum')");
  const findKataKunci = db.prepare('SELECT id FROM kata_kunci WHERE kata = ?');
  const insertRelasi = db.prepare('INSERT INTO faq_kata_kunci (faq_id, kata_kunci_id, bobot) VALUES (?, ?, ?)');
  seedFaq.forEach(([kategoriId, pertanyaan, jawaban, keywords]) => {
    const faqId = Number(insertFaq.run(kategoriId, pertanyaan, jawaban).lastInsertRowid);
    keywords.forEach(([kata, bobot]) => {
      insertKataKunci.run(kata);
      insertRelasi.run(faqId, findKataKunci.get(kata).id, bobot);
    });
  });

  const insertOperasi = db.prepare("INSERT OR IGNORE INTO kata_kunci (kata, jenis) VALUES (?, 'operasi_siakad')");
  seedSiakadOperations.forEach((kata) => insertOperasi.run(kata));

  const insertStopWord = db.prepare('INSERT INTO stop_word (kata) VALUES (?)');
  seedStopWords.forEach((kata) => insertStopWord.run(kata));

  const insertDokumen = db.prepare('INSERT INTO dokumen (kategori_id, faq_id, judul, jenis, url, status_aktif) VALUES (?, ?, ?, ?, ?, ?)');
  seedDokumen.forEach((row) => insertDokumen.run(...row));
}
