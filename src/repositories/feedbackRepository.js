// Umpan balik pengguna (jempol) atas jawaban bot.

function currentTimestamp() {
  return new Date().toISOString();
}

// Pesan bot milik sesi tersebut, atau undefined bila tidak ada / bukan miliknya.
export function findBotMessageInSession(db, messageId, sessionId) {
  return db.prepare("SELECT id FROM pesan_chat WHERE id = ? AND sesi_id = ? AND pengirim = 'bot'").get(messageId, sessionId);
}

export function saveFeedback(db, messageId, rating) {
  db.prepare(
    `INSERT INTO umpan_balik (pesan_id, rating, created_at) VALUES (?, ?, ?)
     ON CONFLICT(pesan_id) DO UPDATE SET rating = excluded.rating, created_at = excluded.created_at`,
  ).run(messageId, rating, currentTimestamp());
}
