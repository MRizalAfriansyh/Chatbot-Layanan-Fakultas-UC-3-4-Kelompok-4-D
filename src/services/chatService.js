// Pengatur alur UC-03 dan UC-04 sesuai AD-01 dan SD-02.
import { responseTypes, replyMessages } from '../config.js';
import { validateUserMessage, validateSessionToken } from '../validation/messageValidator.js';
import { extractKeywords } from '../extraction/keywordExtractor.js';
import { findStopWords, findSiakadOperationWords } from '../repositories/faqRepository.js';
import { findActiveDocumentsByFaqId } from '../repositories/documentRepository.js';
import { findOrCreateSessionId, recordExchange } from '../repositories/chatLogRepository.js';
import { findBestFaq } from '../router/faqRouter.js';

function buildFallbackResult() {
  return { type: responseTypes.fallback, reply: replyMessages.fallback, documents: [] };
}

function buildRefuseSiakadResult() {
  return { type: responseTypes.refuseSiakad, reply: replyMessages.refuseSiakad, documents: [] };
}

function buildAnswerResult(db, best) {
  return {
    type: responseTypes.answer,
    reply: best.faq.jawaban,
    faqId: best.faq.id,
    score: best.score,
    documents: findActiveDocumentsByFaqId(db, best.faq.id),
  };
}

function containsSiakadOperation(db, keywords) {
  const operationWords = new Set(findSiakadOperationWords(db));
  return keywords.some((keyword) => operationWords.has(keyword));
}

function decideResult(db, keywords) {
  if (keywords.length === 0) return buildFallbackResult();
  if (containsSiakadOperation(db, keywords)) return buildRefuseSiakadResult();
  const best = findBestFaq(db, keywords);
  return best ? buildAnswerResult(db, best) : buildFallbackResult();
}

export function processMessage(db, rawMessage, rawSessionToken) {
  const userText = validateUserMessage(rawMessage);
  const sessionToken = validateSessionToken(rawSessionToken);
  const keywords = extractKeywords(userText, findStopWords(db));
  const result = decideResult(db, keywords);
  const sessionId = findOrCreateSessionId(db, sessionToken);
  recordExchange(db, { sessionId, userText, keywords, result });
  return result;
}
