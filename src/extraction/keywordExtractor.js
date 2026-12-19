import { correctTokens } from './typoCorrector.js';

// Modul Ekstraksi Kata Kunci (UC-13, FR-05): normalisasi, tokenisasi, hapus stop words.

export function normalizeText(text) {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
}

export function tokenizeText(normalizedText) {
  return normalizedText.split(/\s+/).filter((token) => token !== '');
}

export function removeStopWords(tokens, stopWords) {
  const stopWordSet = new Set(stopWords);
  return tokens.filter((token) => !stopWordSet.has(token));
}

export function extractTokens(text) {
  return tokenizeText(normalizeText(text));
}

// vocabularyWords (opsional): kata kunci yang dikenal, dipakai untuk memperbaiki salah ketik.
export function extractKeywords(text, stopWords, vocabularyWords = []) {
  const keywords = removeStopWords(extractTokens(text), stopWords);
  return vocabularyWords.length === 0 ? keywords : correctTokens(keywords, vocabularyWords);
}
