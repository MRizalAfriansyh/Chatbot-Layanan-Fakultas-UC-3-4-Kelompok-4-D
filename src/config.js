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
  offTopic: 'Maaf, saya hanya melayani pertanyaan seputar layanan akademik fakultas seperti KRS, UKT, cuti, skripsi, beasiswa, dan wisuda. Silakan ajukan pertanyaan di bidang itu.',
  generalDisclaimer: 'Catatan: ini jawaban umum dari AI, bukan informasi resmi fakultas. Untuk kepastian, hubungi staf TU fakultas.',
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
    reply: 'Halo! Saya asisten layanan fakultas. Saya bisa menjawab seputar KRS, surat keterangan, MBKM, jadwal kuliah, cuti, UKT, beasiswa, skripsi, dan wisuda. Silakan ketik pertanyaan atau pilih topik di bawah.',
  },
});
