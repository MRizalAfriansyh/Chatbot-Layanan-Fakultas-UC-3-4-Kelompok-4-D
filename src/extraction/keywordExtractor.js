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

export function extractKeywords(text, stopWords) {
  return removeStopWords(tokenizeText(normalizeText(text)), stopWords);
}
