// Query ringkasan untuk panel statistik (semua berparameter / tanpa input pengguna).

function countRows(db, sql) {
  return db.prepare(sql).get().total;
}

export function findTotals(db) {
  return {
    sessions: countRows(db, 'SELECT COUNT(*) AS total FROM sesi_chat'),
    questions: countRows(db, "SELECT COUNT(*) AS total FROM pesan_chat WHERE pengirim = 'user'"),
    answered: countRows(db, "SELECT COUNT(*) AS total FROM pesan_chat WHERE pengirim = 'user' AND jenis_respons = 'jawaban'"),
    fallback: countRows(db, "SELECT COUNT(*) AS total FROM pesan_chat WHERE pengirim = 'user' AND jenis_respons = 'fallback'"),
    refused: countRows(db, "SELECT COUNT(*) AS total FROM pesan_chat WHERE pengirim = 'user' AND jenis_respons = 'tolak_siakad'"),
    smallTalk: countRows(db, "SELECT COUNT(*) AS total FROM pesan_chat WHERE pengirim = 'user' AND jenis_respons = 'sapaan'"),
    helpful: countRows(db, "SELECT COUNT(*) AS total FROM umpan_balik WHERE rating = 'up'"),
    notHelpful: countRows(db, "SELECT COUNT(*) AS total FROM umpan_balik WHERE rating = 'down'"),
  };
}

export function findTopFaqs(db, limit) {
  return db.prepare(
    `SELECT f.pertanyaan AS question, COUNT(p.id) AS total
     FROM pesan_chat p JOIN faq f ON f.id = p.faq_id
     WHERE p.pengirim = 'user' AND p.jenis_respons = 'jawaban'
     GROUP BY f.id ORDER BY total DESC, f.id LIMIT ?`,
  ).all(limit);
}

export function findUnreviewedFallbacks(db, limit) {
  return db.prepare(
    `SELECT p.isi AS text, l.created_at AS time
     FROM log_fallback l JOIN pesan_chat p ON p.id = l.pesan_id
     WHERE l.sudah_ditinjau = 0 ORDER BY l.id DESC LIMIT ?`,
  ).all(limit);
}
