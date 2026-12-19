// Menyimpan jempol atas/bawah pada jawaban bot.
import { ValidationError } from '../errors.js';
import { validateMessageId, validateRating, validateSessionToken } from '../validation/messageValidator.js';
import { findSessionIdByToken } from '../repositories/chatLogRepository.js';
import { findBotMessageInSession, saveFeedback } from '../repositories/feedbackRepository.js';

export function submitFeedback(db, rawMessageId, rawRating, rawSessionToken) {
  const messageId = validateMessageId(rawMessageId);
  const rating = validateRating(rawRating);
  const sessionToken = validateSessionToken(rawSessionToken);
  const sessionId = findSessionIdByToken(db, sessionToken);
  if (sessionId === null || !findBotMessageInSession(db, messageId, sessionId)) {
    throw new ValidationError('Pesan tidak ditemukan pada sesi ini.');
  }
  saveFeedback(db, messageId, rating);
  return { messageId, rating };
}
