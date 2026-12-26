// Ringkasan statistik untuk panel admin.
import { findTotals, findTopSources, findUnreviewedFallbacks } from '../repositories/statsRepository.js';

const listSize = 5;

function toPercent(part, whole) {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

export function getStats(db) {
  const totals = findTotals(db);
  const rated = totals.helpful + totals.notHelpful;
  return {
    totals,
    answerRatePercent: toPercent(totals.answered, totals.answered + totals.fallback),
    helpfulPercent: toPercent(totals.helpful, rated),
    topSources: findTopSources(db, listSize),
    unansweredQuestions: findUnreviewedFallbacks(db, listSize),
  };
}
