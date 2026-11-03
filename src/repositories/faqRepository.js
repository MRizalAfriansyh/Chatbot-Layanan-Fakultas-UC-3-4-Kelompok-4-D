// Seluruh query bersifat berparameter agar aman dari SQL injection.

export function findStopWords(db) {
  return db.prepare('SELECT kata FROM stop_word').all().map((row) => row.kata);
}

export function findSiakadOperationWords(db) {
  return db.prepare("SELECT kata FROM kata_kunci WHERE jenis = 'operasi_siakad'").all().map((row) => row.kata);
}

export function findActiveFaqs(db) {
  return db.prepare('SELECT id, jawaban FROM faq WHERE status_aktif = 1').all();
}

export function findKeywordWeightsByFaqId(db, faqId) {
  return db.prepare(
    `SELECT kk.kata AS keyword, fk.bobot AS weight
     FROM faq_kata_kunci fk JOIN kata_kunci kk ON kk.id = fk.kata_kunci_id
     WHERE fk.faq_id = ?`,
  ).all(faqId);
}
