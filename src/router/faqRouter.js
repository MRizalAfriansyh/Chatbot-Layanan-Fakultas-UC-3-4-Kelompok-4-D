// Modul Router FAQ (FR-06, FR-07): hitung skor dan pilih FAQ terbaik.
import { matchThreshold } from '../config.js';
import { findActiveFaqs, findKeywordWeightsByFaqId } from '../repositories/faqRepository.js';

// Skor = total bobot kata kunci FAQ yang cocok / total bobot seluruh kata kunci FAQ (0 sampai 1).
export function calculateScore(userKeywords, faqKeywordWeights) {
  const userKeywordSet = new Set(userKeywords);
  const totalWeight = faqKeywordWeights.reduce((sum, item) => sum + item.weight, 0);
  if (totalWeight === 0) return 0;
  const matchedWeight = faqKeywordWeights
    .filter((item) => userKeywordSet.has(item.keyword))
    .reduce((sum, item) => sum + item.weight, 0);
  return matchedWeight / totalWeight;
}

// Mengembalikan { faq, score } untuk FAQ yang skornya tertinggi dan memenuhi ambang, atau null.
export function findBestFaq(db, userKeywords) {
  let best = null;
  for (const faq of findActiveFaqs(db)) {
    const score = calculateScore(userKeywords, findKeywordWeightsByFaqId(db, faq.id));
    if (score > (best ? best.score : 0)) best = { faq, score };
  }
  return best && best.score >= matchThreshold ? best : null;
}
