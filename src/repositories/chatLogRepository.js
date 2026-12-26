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

function saveMessage(db, { sessionId, faqId = null, sender, content, responseType = null, sources = null }) {
  const inserted = db.prepare(
    'INSERT INTO pesan_chat (sesi_id, faq_id, pengirim, isi, jenis_respons, waktu, sumber_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(sessionId, faqId, sender, content, responseType, currentTimestamp(), sources && sources.length ? JSON.stringify(sources) : null);
  return Number(inserted.lastInsertRowid);
}

function saveFallbackLog(db, userMessageId, keywords) {
  db.prepare('INSERT INTO log_fallback (pesan_id, kata_kunci_terekstrak, created_at) VALUES (?, ?, ?)')
    .run(userMessageId, keywords.join(','), currentTimestamp());
}

// Menyimpan pesan pengguna, balasan bot, dan (bila gagal) log fallback dalam satu transaksi.
// Mengembalikan id pesan balasan bot (dipakai untuk umpan balik).
export function recordExchange(db, { sessionId, userText, keywords, result }) {
  const storedType = storedResponseTypes[result.type];
  db.exec('BEGIN');
  try {
    const userMessageId = saveMessage(db, { sessionId, faqId: null, sender: 'user', content: userText, responseType: storedType });
    const botMessageId = saveMessage(db, { sessionId, faqId: null, sender: 'bot', content: result.reply, responseType: storedType, sources: result.sources });
    if (result.type === responseTypes.fallback) saveFallbackLog(db, userMessageId, keywords);
    db.exec('COMMIT');
    return botMessageId;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function findSessionIdByToken(db, sessionToken) {
  const row = db.prepare('SELECT id FROM sesi_chat WHERE session_token = ?').get(sessionToken);
  return row ? row.id : null;
}

// Riwayat pesan satu sesi (terlama ke terbaru), lengkap dengan dokumen aktif dan umpan balik.
export function findMessagesBySessionId(db, sessionId, limit) {
  const rows = db.prepare(
    `SELECT p.id, p.faq_id AS faqId, p.pengirim AS sender, p.isi AS text, p.jenis_respons AS storedType, p.waktu AS time, p.sumber_json AS sourcesJson, u.rating AS rating
     FROM pesan_chat p LEFT JOIN umpan_balik u ON u.pesan_id = p.id
     WHERE p.sesi_id = ? ORDER BY p.id DESC LIMIT ?`,
  ).all(sessionId, limit);
  return rows.reverse();
}

// Pertukaran terakhir (pertanyaan + jawaban bot) satu sesi, terlama ke terbaru; dipakai sebagai konteks percakapan lanjutan.
export function findRecentExchanges(db, sessionId, limit) {
  const rows = db.prepare(
    `SELECT pengirim AS sender, isi AS text, jenis_respons AS type FROM pesan_chat WHERE sesi_id = ? ORDER BY id DESC LIMIT ?`,
  ).all(sessionId, limit * 2 + 2).reverse();
  const exchanges = [];
  for (let index = 0; index < rows.length - 1; index += 1) {
    if (rows[index].sender === 'user' && rows[index + 1].sender === 'bot' && rows[index].type !== 'sapaan' && rows[index].type !== 'tolak_siakad') {
      exchanges.push({ question: rows[index].text, answer: rows[index + 1].text });
    }
  }
  return exchanges.slice(-limit);
}
