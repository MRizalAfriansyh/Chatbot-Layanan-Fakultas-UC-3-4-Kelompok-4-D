// Toleransi salah ketik: memperbaiki kata yang mirip dengan kosakata kata kunci (jarak edit kecil).
import { typoCorrection } from '../config.js';

export function calculateEditDistance(first, second) {
  let previousRow = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (let i = 1; i <= first.length; i += 1) {
    const currentRow = [i];
    for (let j = 1; j <= second.length; j += 1) {
      const cost = first[i - 1] === second[j - 1] ? 0 : 1;
      currentRow[j] = Math.min(previousRow[j] + 1, currentRow[j - 1] + 1, previousRow[j - 1] + cost);
    }
    previousRow = currentRow;
  }
  return previousRow[second.length];
}

function maxDistanceFor(word) {
  return word.length >= typoCorrection.longWordLength ? 2 : 1;
}

// Mengembalikan kata terdekat bila tepat satu kandidat terbaik, selain itu kata aslinya.
export function correctToken(token, vocabulary) {
  if (token.length < typoCorrection.minLength || vocabulary.has(token)) return token;
  const limit = maxDistanceFor(token);
  let bestWord = token;
  let bestDistance = limit + 1;
  let isTied = false;
  for (const candidate of vocabulary) {
    if (Math.abs(candidate.length - token.length) > limit) continue;
    const distance = calculateEditDistance(token, candidate);
    if (distance < bestDistance) {
      bestWord = candidate;
      bestDistance = distance;
      isTied = false;
    } else if (distance === bestDistance && candidate !== bestWord) {
      isTied = true;
    }
  }
  return bestDistance <= limit && !isTied ? bestWord : token;
}

export function correctTokens(tokens, vocabularyWords) {
  const vocabulary = new Set(vocabularyWords);
  return tokens.map((token) => correctToken(token, vocabulary));
}
