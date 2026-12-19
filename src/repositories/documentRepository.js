// UC-04: hanya dokumen berstatus aktif yang boleh ditampilkan.
export function findActiveDocumentsByFaqId(db, faqId) {
  return db.prepare('SELECT judul AS title, jenis AS type, url FROM dokumen WHERE status_aktif = 1 AND faq_id = ?').all(faqId);
}
