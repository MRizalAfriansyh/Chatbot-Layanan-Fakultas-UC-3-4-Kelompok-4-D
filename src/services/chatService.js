// Pengatur alur tanya jawab. Sapaan dan penolakan operasi SIAKAD diputuskan oleh aturan; seluruh pertanyaan substantif
// dijawab lewat RAG dari dokumen knowledge base (tidak ada jawaban yang ditulis tetap di kode atau basis data).
import { responseTypes, replyMessages, suggestionLimit, rag } from '../config.js';
import { validateUserMessage, validateSessionToken } from '../validation/messageValidator.js';
import { extractKeywords, extractTokens } from '../extraction/keywordExtractor.js';
import { detectSmallTalkReply } from '../smalltalk/smallTalkDetector.js';
import { findStopWords, findSiakadOperationWords, findAllKeywordWords, findActiveFaqs } from '../repositories/faqRepository.js';
import { findOrCreateSessionId, recordExchange, findRecentExchanges } from '../repositories/chatLogRepository.js';
import { answerFromDocuments } from '../knowledge/ragService.js';
import { tokenizeForIndex } from '../knowledge/tokenizer.js';

// Kata tanya/informasional: pertanyaan "bagaimana cara mengganti pembimbing" dijawab dari dokumen, bukan ditolak.
const informationalWords = new Set(['bagaimana', 'cara', 'syarat', 'persyaratan', 'prosedur', 'ketentuan', 'aturan', 'mengapa', 'kenapa', 'kapan', 'apakah', 'berapa', 'siapa', 'mana', 'apa', 'bolehkah', 'bisakah', 'boleh', 'bisa', 'prosedurnya', 'gimana']);

function containsSiakadOperation(db, keywords, tokens) {
  const operationWords = new Set(findSiakadOperationWords(db));
  if (!keywords.some((keyword) => operationWords.has(keyword))) return false;
  return !tokens.some((token) => informationalWords.has(token));
}

// Saran: pertanyaan contoh menu yang tidak mirip dengan pertanyaan yang baru diajukan.
function buildSuggestions(db, userText) {
  const asked = new Set(tokenizeForIndex(userText));
  return findActiveFaqs(db)
    .filter((faq) => {
      const tokens = tokenizeForIndex(faq.pertanyaan);
      const overlap = tokens.filter((token) => asked.has(token)).length;
      return tokens.length === 0 || overlap / tokens.length < 0.5;
    })
    .slice(0, suggestionLimit)
    .map((faq) => ({ faqId: faq.id, text: faq.pertanyaan }));
}

function toDocumentCards(sources) {
  const seen = new Set();
  return sources.filter((source) => (seen.has(source.documentId) ? false : seen.add(source.documentId) || true)).map((source) => ({
    id: source.documentId, title: source.title, type: source.type, url: `/api/documents/${source.documentId}/file`, detail: source.detail, page: source.page,
  }));
}

async function decide({ db, userText, sessionId, keywords, tokens, knowledgeBase, llm, role }) {
  const smallTalkReply = detectSmallTalkReply(tokens);
  if (smallTalkReply) return { type: responseTypes.smallTalk, reply: smallTalkReply, documents: [], sources: [] };
  if (keywords.length === 0) return { type: responseTypes.fallback, reply: replyMessages.fallback, documents: [], sources: [] };
  if (containsSiakadOperation(db, keywords, tokens)) return { type: responseTypes.refuseSiakad, reply: replyMessages.refuseSiakad, documents: [], sources: [] };
  const history = sessionId ? findRecentExchanges(db, sessionId, rag.historyExchanges) : [];
  const outcome = await answerFromDocuments({ question: userText, history, knowledgeBase, llm, role });
  if (!outcome.found) return { type: responseTypes.fallback, reply: outcome.reply, documents: [], sources: [], generation: outcome.generation, retrievalMode: outcome.retrievalMode };
  return {
    type: responseTypes.answer, reply: outcome.reply, sources: outcome.sources, documents: toDocumentCards(outcome.sources),
    generation: outcome.generation, retrievalMode: outcome.retrievalMode,
  };
}

// context: { knowledgeBase, llm, role }
export async function processMessage(db, rawMessage, rawSessionToken, { knowledgeBase, llm = null, role = 'publik' } = {}) {
  const userText = validateUserMessage(rawMessage);
  const sessionToken = validateSessionToken(rawSessionToken);
  const tokens = extractTokens(userText);
  const keywords = extractKeywords(userText, findStopWords(db), findAllKeywordWords(db));
  const sessionId = findOrCreateSessionId(db, sessionToken);
  const result = await decide({ db, userText, sessionId, keywords, tokens, knowledgeBase, llm, role });
  const messageId = recordExchange(db, { sessionId, userText, keywords, result });
  return { ...result, messageId, suggestions: buildSuggestions(db, userText) };
}

export const processMessageWithLlm = (db, message, token, llm, context = {}) => processMessage(db, message, token, { ...context, llm });
