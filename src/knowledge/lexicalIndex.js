// Indeks leksikal BM25 di memori. Dibangun dari chunk dokumen berstatus Indexed.
import { tokenizeForIndex } from './tokenizer.js';
import { correctTokens } from '../extraction/typoCorrector.js';

const k1 = 1.4;
const b = 0.75;

export function buildLexicalIndex(entries) {
  // entries: [{ id, tokens: string[] }]
  const documentFrequency = new Map();
  const postings = [];
  let totalLength = 0;
  entries.forEach((entry) => {
    const counts = new Map();
    entry.tokens.forEach((token) => counts.set(token, (counts.get(token) || 0) + 1));
    counts.forEach((_, token) => documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1));
    postings.push({ id: entry.id, counts, length: entry.tokens.length });
    totalLength += entry.tokens.length;
  });
  const size = entries.length;
  const averageLength = size === 0 ? 0 : totalLength / size;
  const idf = (token) => {
    const frequency = documentFrequency.get(token) || 0;
    return Math.log(1 + (size - frequency + 0.5) / (frequency + 0.5));
  };
  const vocabulary = new Set(documentFrequency.keys());
  const postingsById = new Map(postings.map((posting) => [posting.id, posting]));

  return {
    size,
    vocabulary,
    // Mengubah pertanyaan menjadi token indeks; kata yang salah ketik diperbaiki terhadap kosakata indeks.
    prepareQuery(query) {
      const tokens = tokenizeForIndex(query);
      const corrected = tokens.length ? correctTokens(tokens, vocabulary) : tokens;
      return [...new Set(corrected)];
    },
    // Mengembalikan [{ id, score, matched }] terurut menurun; hanya chunk yang memuat minimal satu kata pertanyaan.
    search(queryTokens, limit = 20) {
      const known = queryTokens.filter((token) => documentFrequency.has(token));
      const results = [];
      postings.forEach((posting) => {
        let score = 0;
        let matched = 0;
        known.forEach((token) => {
          const frequency = posting.counts.get(token);
          if (!frequency) return;
          matched += 1;
          const norm = frequency + k1 * (1 - b + b * (posting.length / (averageLength || 1)));
          score += idf(token) * ((frequency * (k1 + 1)) / norm);
        });
        if (score > 0) results.push({ id: posting.id, score, matched });
      });
      return results.sort((first, second) => second.score - first.score).slice(0, limit);
    },
    // Cakupan pertanyaan oleh satu chunk: bobot IDF kata pertanyaan yang ada pada chunk dibagi bobot seluruh kata
    // pertanyaan. Kata yang tidak dikenal indeks tetap dihitung (bobot tertinggi), sehingga pertanyaan di luar
    // isi dokumen mendapat cakupan rendah.
    coverage(queryTokens, id) {
      const posting = postingsById.get(id);
      const total = queryTokens.reduce((sum, token) => sum + idf(token), 0);
      if (!posting || total === 0) return 0;
      const matched = queryTokens.reduce((sum, token) => sum + (posting.counts.has(token) ? idf(token) : 0), 0);
      return matched / total;
    },
    tokenWeight: idf,
    has: (token) => documentFrequency.has(token),
  };
}
