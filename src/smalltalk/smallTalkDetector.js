// Mendeteksi sapaan, ucapan terima kasih, dan perpisahan agar tidak jatuh ke fallback.
import { smallTalkGroups } from '../config.js';

const groupPriority = ['thanks', 'bye', 'greeting'];

function isOnlyGroupWords(tokens) {
  const allWords = new Set(groupPriority.flatMap((name) => smallTalkGroups[name].words));
  return tokens.every((token) => allWords.has(token));
}

// Mengembalikan balasan sapaan, atau null jika pesan bukan sapaan murni.
export function detectSmallTalkReply(tokens) {
  if (tokens.length === 0 || !isOnlyGroupWords(tokens)) return null;
  for (const name of groupPriority) {
    const group = smallTalkGroups[name];
    if (tokens.some((token) => group.keyWords.includes(token))) return group.reply;
  }
  return null;
}
