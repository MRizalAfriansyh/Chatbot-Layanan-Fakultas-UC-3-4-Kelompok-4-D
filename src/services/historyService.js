// Riwayat percakapan satu sesi, supaya chat tetap ada setelah halaman dimuat ulang.
import { historyLimit, storedResponseTypes } from '../config.js';
import { validateSessionToken } from '../validation/messageValidator.js';
import { findSessionIdByToken, findMessagesBySessionId } from '../repositories/chatLogRepository.js';

const responseTypeByStoredValue = Object.fromEntries(Object.entries(storedResponseTypes).map(([type, stored]) => [stored, type]));

function toHistoryItem(row) {
  const isBot = row.sender === 'bot';
  const sources = isBot && row.sourcesJson ? JSON.parse(row.sourcesJson) : [];
  const seen = new Set();
  const documents = sources.filter((source) => (seen.has(source.documentId) ? false : seen.add(source.documentId) || true))
    .map((source) => ({ id: source.documentId, title: source.title, type: source.type, url: `/api/documents/${source.documentId}/file`, detail: source.detail, page: source.page }));
  return {
    id: row.id,
    role: isBot ? 'bot' : 'user',
    text: row.text,
    type: responseTypeByStoredValue[row.storedType] ?? null,
    time: row.time,
    rating: row.rating ?? null,
    sources,
    documents,
  };
}

export function getHistory(db, rawSessionToken) {
  const sessionToken = validateSessionToken(rawSessionToken);
  const sessionId = findSessionIdByToken(db, sessionToken);
  if (sessionId === null) return [];
  return findMessagesBySessionId(db, sessionId, historyLimit).map((row) => toHistoryItem(row));
}
