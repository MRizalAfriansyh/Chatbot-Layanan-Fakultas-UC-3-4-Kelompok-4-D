// Pengatur alur UC-03 dan UC-04 sesuai AD-01 dan SD-02.
import { responseTypes, replyMessages, suggestionLimit } from '../config.js';
import { validateUserMessage, validateSessionToken } from '../validation/messageValidator.js';
import { extractKeywords, extractTokens } from '../extraction/keywordExtractor.js';
import { detectSmallTalkReply } from '../smalltalk/smallTalkDetector.js';
import { findStopWords, findSiakadOperationWords, findAllKeywordWords, findPopularFaqs, findRelatedFaqs } from '../repositories/faqRepository.js';
import { findActiveDocumentsByFaqId } from '../repositories/documentRepository.js';
import { findOrCreateSessionId, recordExchange } from '../repositories/chatLogRepository.js';
import { findBestFaq, findSimilarFaqs } from '../router/faqRouter.js';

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

function buildSmallTalkResult(reply) {
  return { type: responseTypes.smallTalk, reply, documents: [] };
}

function decideResult(db, tokens, keywords) {
  const smallTalkReply = detectSmallTalkReply(tokens);
  if (smallTalkReply) return buildSmallTalkResult(smallTalkReply);
  if (keywords.length === 0) return buildFallbackResult();
  if (containsSiakadOperation(db, keywords)) return buildRefuseSiakadResult();
  const best = findBestFaq(db, keywords);
  return best ? buildAnswerResult(db, best) : buildFallbackResult();
}

// Saran pertanyaan lanjutan: terkait jawaban, atau yang mirip dengan pertanyaan, atau yang populer.
function buildSuggestions(db, result, keywords) {
  if (result.type === responseTypes.answer) return findRelatedFaqs(db, result.faqId, suggestionLimit);
  const similar = findSimilarFaqs(db, keywords, suggestionLimit);
  return similar.length > 0 ? similar : findPopularFaqs(db, suggestionLimit);
}

export function processMessage(db, rawMessage, rawSessionToken) {
  const userText = validateUserMessage(rawMessage);
  const sessionToken = validateSessionToken(rawSessionToken);
  const tokens = extractTokens(userText);
  const keywords = extractKeywords(userText, findStopWords(db), findAllKeywordWords(db));
  const result = decideResult(db, tokens, keywords);
  const sessionId = findOrCreateSessionId(db, sessionToken);
  const messageId = recordExchange(db, { sessionId, userText, keywords, result });
  return { ...result, messageId, suggestions: buildSuggestions(db, result, keywords) };
}
