export const matchThreshold = 0.5;
export const maxMessageLength = 500;

export const responseTypes = Object.freeze({
  answer: 'answer',
  fallback: 'fallback',
  refuseSiakad: 'refuseSiakad',
});

// Nilai kolom pesan_chat.jenis_respons pada basis data (sesuai ERD)
export const storedResponseTypes = Object.freeze({
  [responseTypes.answer]: 'jawaban',
  [responseTypes.fallback]: 'fallback',
  [responseTypes.refuseSiakad]: 'tolak_siakad',
});

export const replyMessages = Object.freeze({
  fallback: 'Maaf, saya belum memahami pertanyaan Anda. Silakan pilih menu atau hubungi staf TU melalui WhatsApp.',
  refuseSiakad: 'Chatbot tidak dapat mengubah data akademik. Silakan lakukan langsung melalui SIAKAD.',
});
