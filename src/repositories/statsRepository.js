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

// Dokumen yang paling sering dirujuk pada jawaban bot.
export function findTopSources(db, limit) {
  return db.prepare(
    `SELECT json_extract(j.value, '$.title') AS title, COUNT(DISTINCT p.id) AS total
     FROM pesan_chat p, json_each(p.sumber_json) j
     WHERE p.pengirim = 'bot' AND p.sumber_json IS NOT NULL
     GROUP BY json_extract(j.value, '$.documentId') ORDER BY total DESC, title LIMIT ?`,
  ).all(limit);
}

export function findUnreviewedFallbacks(db, limit) {
  return db.prepare(
    `SELECT p.isi AS text, l.created_at AS time
     FROM log_fallback l JOIN pesan_chat p ON p.id = l.pesan_id
     WHERE l.sudah_ditinjau = 0 ORDER BY l.id DESC LIMIT ?`,
  ).all(limit);
}
