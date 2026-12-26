export const matchThreshold = 0.5;
export const maxMessageLength = 500;

export const responseTypes = Object.freeze({
  answer: 'answer',
  fallback: 'fallback',
  refuseSiakad: 'refuseSiakad',
  smallTalk: 'smallTalk',
});

// Nilai kolom pesan_chat.jenis_respons pada basis data (sesuai ERD)
export const storedResponseTypes = Object.freeze({
  [responseTypes.answer]: 'jawaban',
  [responseTypes.fallback]: 'fallback',
  [responseTypes.refuseSiakad]: 'tolak_siakad',
  [responseTypes.smallTalk]: 'sapaan',
});

export const replyMessages = Object.freeze({
  fallback: 'Maaf, saya belum memahami pertanyaan Anda. Silakan pilih menu atau hubungi staf TU melalui WhatsApp.',
  refuseSiakad: 'Chatbot tidak dapat mengubah data akademik. Silakan lakukan langsung melalui SIAKAD.',
  notFound: 'Maaf, informasi tersebut tidak ditemukan pada dokumen yang tersedia di knowledge base. Silakan perjelas pertanyaan, pilih topik di bawah, atau hubungi staf TU fakultas.',
  extractiveNotice: 'Layanan AI sedang tidak tersedia, sehingga berikut kutipan langsung dari dokumen yang paling relevan:',
});

export const suggestionLimit = 3;
export const historyLimit = 100;
export const ratingValues = Object.freeze(['up', 'down']);

// Batas permintaan per alamat IP agar chatbot tidak dibanjiri pesan (anti spam).
export const rateLimit = Object.freeze({ maxRequests: 30, windowMs: 60_000 });

// Panjang kata minimal agar dicoba diperbaiki salah ketiknya, dan jarak edit maksimal per panjang kata.
export const typoCorrection = Object.freeze({ minLength: 5, longWordLength: 8 });

export const smallTalkGroups = Object.freeze({
  thanks: {
    words: ['terima', 'kasih', 'terimakasih', 'makasih', 'thanks', 'thank', 'you', 'thx', 'trims', 'banyak', 'ya', 'sekali'],
    keyWords: ['terima', 'terimakasih', 'makasih', 'thanks', 'thank', 'thx', 'trims'],
    reply: 'Sama-sama! Kalau ada pertanyaan lain seputar layanan fakultas, tinggal tanya ya.',
  },
  bye: {
    words: ['dadah', 'bye', 'sampai', 'jumpa', 'nanti', 'lagi', 'selesai', 'cukup'],
    keyWords: ['dadah', 'bye', 'sampai', 'selesai', 'cukup'],
    reply: 'Sampai jumpa! Semoga urusan akademiknya lancar.',
  },
  greeting: {
    words: ['halo', 'hai', 'hi', 'hello', 'hallo', 'selamat', 'pagi', 'siang', 'sore', 'malam', 'assalamualaikum', 'permisi', 'ping', 'test', 'tes', 'p'],
    keyWords: ['halo', 'hai', 'hi', 'hello', 'hallo', 'selamat', 'assalamualaikum', 'permisi', 'ping', 'test', 'tes', 'p'],
    reply: 'Halo! Saya asisten layanan fakultas. Saya menjawab berdasarkan dokumen resmi yang tersedia, misalnya pedoman akademik: KRS, heregistrasi, cuti akademik, penilaian dan IPK, tugas akhir, yudisium, dan wisuda. Silakan ketik pertanyaan atau pilih topik di bawah.',
  },
});

// ---------- RAG ----------
export const rag = Object.freeze({
  contextChunks: 6,            // jumlah potongan dokumen yang dikirim ke LLM
  historyExchanges: 3,         // jumlah pertukaran terakhir yang dikirim ke LLM
  minCoverage: 0.5,            // cakupan kata pertanyaan (berbobot IDF) agar potongan dianggap relevan
  minCoverageMultiTerm: 0.3,   // ambang lebih rendah bila minimal 2 kata pertanyaan cocok
  minCosine: 0.6,              // ambang kemiripan embedding (mode hybrid)
  maxExcerpt: 650,             // panjang kutipan pada jawaban ekstraktif
  maxReplyLength: 1500,
});
