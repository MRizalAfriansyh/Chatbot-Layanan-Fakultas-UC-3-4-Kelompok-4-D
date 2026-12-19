// Seluruh query bersifat berparameter agar aman dari SQL injection.

export function findStopWords(db) {
  return db.prepare('SELECT kata FROM stop_word').all().map((row) => row.kata);
}

export function findSiakadOperationWords(db) {
  return db.prepare("SELECT kata FROM kata_kunci WHERE jenis = 'operasi_siakad'").all().map((row) => row.kata);
}

export function findActiveFaqs(db) {
  return db.prepare('SELECT id, pertanyaan, jawaban FROM faq WHERE status_aktif = 1').all();
}

export function findKeywordWeightsByFaqId(db, faqId) {
  return db.prepare(
    `SELECT kk.kata AS keyword, fk.bobot AS weight
     FROM faq_kata_kunci fk JOIN kata_kunci kk ON kk.id = fk.kata_kunci_id
     WHERE fk.faq_id = ?`,
  ).all(faqId);
}

// Seluruh kata kunci yang dikenal sistem (kata kunci FAQ dan kata operasi SIAKAD) untuk koreksi salah ketik.
export function findAllKeywordWords(db) {
  return db.prepare('SELECT kata FROM kata_kunci').all().map((row) => row.kata);
}

export function findFaqById(db, faqId) {
  return db.prepare('SELECT id, pertanyaan AS question, kategori_id AS categoryId FROM faq WHERE id = ?').get(faqId);
}

// Topik beserta pertanyaannya, dipakai untuk menu pilihan cepat.
export function findCategoriesWithQuestions(db) {
  const rows = db.prepare(
    `SELECT k.id AS categoryId, k.nama_kategori AS categoryName, f.id AS faqId, f.pertanyaan AS question
     FROM kategori_layanan k JOIN faq f ON f.kategori_id = k.id
     WHERE f.status_aktif = 1 ORDER BY k.id, f.id`,
  ).all();
  const categories = new Map();
  rows.forEach((row) => {
    if (!categories.has(row.categoryId)) categories.set(row.categoryId, { id: row.categoryId, name: row.categoryName, questions: [] });
    categories.get(row.categoryId).questions.push({ faqId: row.faqId, text: row.question });
  });
  return [...categories.values()];
}

// FAQ lain yang paling sering dijawab (untuk saran awal).
export function findPopularFaqs(db, limit) {
  return db.prepare(
    `SELECT f.id AS faqId, f.pertanyaan AS text, COUNT(p.id) AS total
     FROM faq f LEFT JOIN pesan_chat p ON p.faq_id = f.id AND p.pengirim = 'bot'
     WHERE f.status_aktif = 1 GROUP BY f.id ORDER BY total DESC, f.id LIMIT ?`,
  ).all(limit).map(({ faqId, text }) => ({ faqId, text }));
}

export function findRelatedFaqs(db, faqId, limit) {
  return db.prepare(
    `SELECT f.id AS faqId, f.pertanyaan AS text FROM faq f
     WHERE f.status_aktif = 1 AND f.id <> ? ORDER BY (f.kategori_id = (SELECT kategori_id FROM faq WHERE id = ?)) DESC, f.id LIMIT ?`,
  ).all(faqId, faqId, limit);
}
