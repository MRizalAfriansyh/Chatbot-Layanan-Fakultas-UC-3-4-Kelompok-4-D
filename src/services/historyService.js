// Riwayat percakapan satu sesi, supaya chat tetap ada setelah halaman dimuat ulang.
import { historyLimit, storedResponseTypes } from '../config.js';
import { validateSessionToken } from '../validation/messageValidator.js';
import { findSessionIdByToken, findMessagesBySessionId } from '../repositories/chatLogRepository.js';
import { findActiveDocumentsByFaqId } from '../repositories/documentRepository.js';

const responseTypeByStoredValue = Object.fromEntries(Object.entries(storedResponseTypes).map(([type, stored]) => [stored, type]));

function toHistoryItem(db, row) {
  const isBot = row.sender === 'bot';
  return {
    id: row.id,
    role: isBot ? 'bot' : 'user',
    text: row.text,
    type: responseTypeByStoredValue[row.storedType] ?? null,
    time: row.time,
    rating: row.rating ?? null,
    documents: isBot && row.faqId ? findActiveDocumentsByFaqId(db, row.faqId) : [],
  };
}

export function getHistory(db, rawSessionToken) {
  const sessionToken = validateSessionToken(rawSessionToken);
  const sessionId = findSessionIdByToken(db, sessionToken);
  if (sessionId === null) return [];
  return findMessagesBySessionId(db, sessionId, historyLimit).map((row) => toHistoryItem(db, row));
}
