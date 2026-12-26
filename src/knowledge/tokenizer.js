// Tokenisasi dan stemming ringan bahasa Indonesia untuk indeks leksikal (BM25).
// Stemmer sengaja sederhana: dipakai simetris pada dokumen dan pertanyaan, sehingga
// "mendaftar", "pendaftaran", dan "daftar" bertemu pada akar yang sama.

export const stopWords = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'atau', 'adalah', 'ini', 'itu', 'dalam', 'oleh', 'akan', 'dapat',
  'dalam', 'sebagai', 'tersebut', 'bagi', 'juga', 'serta', 'agar', 'telah', 'sudah', 'harus', 'wajib', 'para', 'sebuah', 'suatu',
  'apa', 'apakah', 'bagaimana', 'cara', 'kapan', 'mana', 'siapa', 'berapa', 'kenapa', 'mengapa', 'dimana', 'saya', 'aku', 'kami',
  'kita', 'anda', 'tolong', 'minta', 'mohon', 'mau', 'ingin', 'bisa', 'boleh', 'ada', 'adakah', 'dong', 'sih', 'ya', 'nih', 'lah',
  'kah', 'jika', 'bila', 'apabila', 'maka', 'karena', 'sebab', 'namun', 'tetapi', 'tapi', 'lalu', 'kemudian', 'setelah', 'sebelum',
  'saat', 'ketika', 'sampai', 'hingga', 'tentang', 'terhadap', 'antara', 'lebih', 'paling', 'sangat', 'masih', 'hanya', 'saja',
  'seperti', 'yaitu', 'yakni', 'ialah', 'merupakan', 'dilakukan', 'melalui', 'sesuai', 'secara', 'setiap', 'semua', 'seluruh',
  'gimana', 'gmn', 'nggak', 'enggak', 'gak', 'tidak', 'bukan', 'belum', 'jadi', 'kalau', 'kalo', 'terus', 'dulu', 'lagi', 'dgn', 'yg',
]);

const particles = ['lah', 'kah', 'tah', 'pun'];
const possessives = ['nya', 'ku', 'mu'];
const derivationalSuffixes = ['kan', 'an', 'i'];
const minStemLength = 3;

// Aturan awalan, dicoba berurutan; yang pertama cocok dipakai (maksimal dua kali agar "memperbaiki" menjadi "baik").
const prefixRules = [
  [/^(?:mem|di|ber|ter|pe|se)?per(.{4,})$/, '$1'],
  [/^meny([aiueo].*)$/, 's$1'], [/^peny([aiueo].*)$/, 's$1'],
  [/^meng([aiueokhgq].*)$/, '$1'], [/^peng([aiueokhgq].*)$/, '$1'],
  [/^mem([bpf].*)$/, '$1'], [/^mem([aiueo].*)$/, 'p$1'],
  [/^pem([bpf].*)$/, '$1'], [/^pem([aiueo].*)$/, 'p$1'],
  [/^men([cdjzs].*)$/, '$1'], [/^men([aiueo].*)$/, 't$1'],
  [/^pen([cdjzs].*)$/, '$1'], [/^pen([aiueo].*)$/, 't$1'],
  [/^me([lrwyn].*)$/, '$1'], [/^pe([lrwy].*)$/, '$1'],
  [/^ber(.*)$/, '$1'], [/^bel(ajar)$/, '$1'], [/^ter(.*)$/, '$1'], [/^per(.*)$/, '$1'],
  [/^di(.*)$/, '$1'], [/^ke(.*)$/, '$1'], [/^se(.*)$/, '$1'],
];

function stripSuffixes(word) {
  let stem = word;
  for (const group of [particles, possessives, derivationalSuffixes]) {
    const suffix = group.find((item) => stem.endsWith(item) && stem.length - item.length >= minStemLength + 1);
    if (suffix) stem = stem.slice(0, -suffix.length);
  }
  return stem;
}

function stripPrefixOnce(word) {
  for (const [pattern, replacement] of prefixRules) {
    if (!pattern.test(word)) continue;
    const result = word.replace(pattern, replacement);
    if (result.length >= minStemLength) return result;
  }
  return word;
}

export function stemWord(word) {
  if (word.length <= minStemLength + 1 || /\d/.test(word)) return word;
  const stem = stripSuffixes(word);
  const once = stripPrefixOnce(stem);
  return once === stem ? stem : stripPrefixOnce(once) === once ? once : stripPrefixOnce(once);
}

export function normalizeForSearch(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ');
}

export function tokenizeRaw(text) {
  return normalizeForSearch(text).split(/\s+/).filter(Boolean);
}

// Token untuk indeks: tanpa stop word dan token satu huruf, sudah di-stem.
export function tokenizeForIndex(text) {
  return tokenizeRaw(text)
    .filter((token) => !stopWords.has(token) && (token.length > 1 || /\d/.test(token)))
    .map(stemWord);
}
