// Pengatur alur UC-03 dan UC-04 sesuai AD-01 dan SD-02.
import { responseTypes, replyMessages, suggestionLimit } from '../config.js';
import { llmSources } from './llmService.js';
import { validateUserMessage, validateSessionToken } from '../validation/messageValidator.js';
import { extractKeywords, extractTokens } from '../extraction/keywordExtractor.js';
import { detectSmallTalkReply } from '../smalltalk/smallTalkDetector.js';
import { findStopWords, findSiakadOperationWords, findAllKeywordWords, findPopularFaqs, findRelatedFaqs, findActiveFaqs } from '../repositories/faqRepository.js';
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
  if (result.type === responseTypes.answer && result.faqId) return findRelatedFaqs(db, result.faqId, suggestionLimit);
  const similar = findSimilarFaqs(db, keywords, suggestionLimit);
  return similar.length > 0 ? similar : findPopularFaqs(db, suggestionLimit);
}

function analyseMessage(db, rawMessage, rawSessionToken) {
  const userText = validateUserMessage(rawMessage);
  const sessionToken = validateSessionToken(rawSessionToken);
  const tokens = extractTokens(userText);
  const keywords = extractKeywords(userText, findStopWords(db), findAllKeywordWords(db));
  return { userText, sessionToken, keywords, result: decideResult(db, tokens, keywords) };
}

function finishMessage(db, { userText, sessionToken, keywords, result }) {
  const sessionId = findOrCreateSessionId(db, sessionToken);
  const messageId = recordExchange(db, { sessionId, userText, keywords, result });
  return { ...result, messageId, suggestions: buildSuggestions(db, result, keywords) };
}

// Versi tanpa LLM: jawaban langsung dari FAQ.
export function processMessage(db, rawMessage, rawSessionToken) {
  return finishMessage(db, analyseMessage(db, rawMessage, rawSessionToken));
}

// Versi dengan LLM: FAQ terbaik (atau seluruh FAQ bila tidak ada yang cocok) menjadi sumber jawaban LLM.
// Sapaan dan penolakan operasi SIAKAD tetap diputuskan oleh aturan, bukan oleh LLM.
async function applyLlm(db, userText, result, llm) {
  const eligible = result.type === responseTypes.answer || result.type === responseTypes.fallback;
  if (!eligible) return result;
  const faqs = result.type === responseTypes.answer
    ? findActiveFaqs(db).filter((faq) => faq.id === result.faqId)
    : findActiveFaqs(db);
  const output = await llm.answer(userText, faqs);
  if (!output) return result;
  if (output.source === llmSources.offTopic) {
    return { type: responseTypes.fallback, reply: replyMessages.offTopic, documents: [], source: 'llm-luar-topik' };
  }
  if (output.source === llmSources.general) {
    return { type: responseTypes.answer, reply: `${output.text}\n\n${replyMessages.generalDisclaimer}`, faqId: null, documents: [], source: 'llm-umum' };
  }
  return { ...result, type: responseTypes.answer, reply: output.text, faqId: result.faqId ?? null, source: 'llm' };
}

export async function processMessageWithLlm(db, rawMessage, rawSessionToken, llm) {
  const context = analyseMessage(db, rawMessage, rawSessionToken);
  if (llm) context.result = await applyLlm(db, context.userText, context.result, llm);
  return finishMessage(db, context);
}
