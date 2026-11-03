// Pencatatan percakapan (UC-19, FR-15).
import { storedResponseTypes, responseTypes } from '../config.js';

function currentTimestamp() {
  return new Date().toISOString();
}

export function findOrCreateSessionId(db, sessionToken) {
  const existing = db.prepare('SELECT id FROM sesi_chat WHERE session_token = ?').get(sessionToken);
  if (existing) return existing.id;
  const inserted = db.prepare('INSERT INTO sesi_chat (session_token, mulai_at) VALUES (?, ?)').run(sessionToken, currentTimestamp());
  return Number(inserted.lastInsertRowid);
}

function saveMessage(db, { sessionId, faqId = null, sender, content, responseType = null }) {
  const inserted = db.prepare(
    'INSERT INTO pesan_chat (sesi_id, faq_id, pengirim, isi, jenis_respons, waktu) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(sessionId, faqId, sender, content, responseType, currentTimestamp());
  return Number(inserted.lastInsertRowid);
}

function saveFallbackLog(db, userMessageId, keywords) {
  db.prepare('INSERT INTO log_fallback (pesan_id, kata_kunci_terekstrak, created_at) VALUES (?, ?, ?)')
    .run(userMessageId, keywords.join(','), currentTimestamp());
}

// Menyimpan pesan pengguna, balasan bot, dan (bila gagal) log fallback dalam satu transaksi.
export function recordExchange(db, { sessionId, userText, keywords, result }) {
  const storedType = storedResponseTypes[result.type];
  db.exec('BEGIN');
  try {
    const userMessageId = saveMessage(db, { sessionId, faqId: result.faqId, sender: 'user', content: userText, responseType: storedType });
    saveMessage(db, { sessionId, faqId: result.faqId, sender: 'bot', content: result.reply, responseType: storedType });
    if (result.type === responseTypes.fallback) saveFallbackLog(db, userMessageId, keywords);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
