import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { processMessageWithLlm } from '../src/services/chatService.js';
import { createLlmClient } from '../src/services/llmService.js';

const token = 'sesi-llm';
const geminiRaw = (text) => async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
const geminiJson = (sumber, jawaban) => geminiRaw(JSON.stringify({ sumber, jawaban }));

test('TC-28 tanpa kunci API, klien LLM nonaktif dan chatbot memakai jawaban FAQ', async () => {
  assert.equal(createLlmClient({ apiKey: '' }), null);
  const db = createDatabase();
  const result = await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, null);
  assert.equal(result.type, 'answer');
  assert.equal(result.source, undefined);
  assert.match(result.reply, /SIAKAD/);
});

test('TC-29 LLM merangkai jawaban dari FAQ yang cocok dan jawabannya tercatat', async () => {
  const db = createDatabase();
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: geminiJson('FAQ', 'Isi KRS lewat SIAKAD pada masa KRS.') });
  const result = await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, llm);
  assert.equal(result.reply, 'Isi KRS lewat SIAKAD pada masa KRS.');
  assert.equal(result.source, 'llm');
  assert.equal(result.faqId, 1);
});

test('TC-30 bila LLM gagal atau terlambat, chatbot kembali ke jawaban FAQ', async () => {
  const db = createDatabase();
  const rusak = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: async () => { throw new Error('jaringan putus'); } });
  const result = await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, rusak);
  assert.equal(result.type, 'answer');
  assert.equal(result.source, undefined);
  const galat = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.match((await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, galat)).reply, /SIAKAD/);
});

test('TC-31 topik di luar layanan akademik ditolak dengan sopan', async () => {
  const db = createDatabase();
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: geminiJson('LUAR_TOPIK', '') });
  const result = await processMessageWithLlm(db, 'resep nasi goreng enak', token, llm);
  assert.equal(result.type, 'fallback');
  assert.match(result.reply, /layanan akademik/);
  assert.equal(result.source, 'llm-luar-topik');
});

test('TC-36 pertanyaan akademik di luar FAQ dijawab umum dan diberi label bukan informasi resmi', async () => {
  const db = createDatabase();
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: geminiJson('UMUM', 'Umumnya keterlambatan pembayaran UKT perlu dikonfirmasi ke bagian keuangan.') });
  const result = await processMessageWithLlm(db, 'kalau telat bayar ukt gimana ya?', token, llm);
  assert.equal(result.type, 'answer');
  assert.equal(result.source, 'llm-umum');
  assert.equal(result.faqId, null);
  assert.match(result.reply, /Umumnya keterlambatan/);
  assert.match(result.reply, /bukan informasi resmi fakultas/);
});

test('TC-37 keluaran model yang bukan JSON sesuai format diabaikan dan chatbot kembali ke FAQ', async () => {
  const db = createDatabase();
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: geminiRaw('halo ini bukan json'), retryDelayMs: 0 });
  const result = await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, llm);
  assert.equal(result.type, 'answer');
  assert.equal(result.source, undefined);
  assert.match(result.reply, /SIAKAD/);
});

test('TC-32 sapaan dan penolakan operasi SIAKAD tidak diserahkan ke LLM', async () => {
  const db = createDatabase();
  let dipanggil = 0;
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: async () => { dipanggil += 1; return geminiJson('FAQ', 'x')(); } });
  assert.equal((await processMessageWithLlm(db, 'Halo', token, llm)).type, 'smallTalk');
  assert.equal((await processMessageWithLlm(db, 'Tolong ubah KRS saya', token, llm)).type, 'refuseSiakad');
  assert.equal(dipanggil, 0);
});

test('TC-33 permintaan ke API memuat kunci di header dan pertanyaan terpisah dari instruksi sistem', async () => {
  const db = createDatabase();
  let diterima;
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: async (url, options) => { diterima = { url, options }; return geminiJson('FAQ', 'ok')(); } });
  await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, llm);
  assert.equal(diterima.options.headers['x-goog-api-key'], 'kunci-uji');
  assert.equal(diterima.url.includes('kunci-uji'), false);
  const body = JSON.parse(diterima.options.body);
  assert.match(body.systemInstruction.parts[0].text, /DATA FAQ/);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.match(body.contents[0].parts[0].text, /PERTANYAAN MAHASISWA/);
});

test('TC-34 bila model pertama sibuk (503), model cadangan dicoba dan jawabannya dipakai', async () => {
  const db = createDatabase();
  const dipanggil = [];
  const fetchImpl = async (url) => {
    dipanggil.push(url);
    if (url.includes('model-sibuk')) return { ok: false, status: 503, text: async () => 'high demand' };
    return geminiJson('FAQ', 'Jawaban dari model cadangan.')();
  };
  const llm = createLlmClient({ apiKey: 'kunci-uji', model: 'model-sibuk, model-cadangan', fetchImpl, retryDelayMs: 0 });
  const result = await processMessageWithLlm(db, 'Bagaimana cara mengisi KRS?', token, llm);
  assert.equal(result.reply, 'Jawaban dari model cadangan.');
  assert.equal(dipanggil.length, 2);
});

test('TC-35 satu model yang sibuk dicoba ulang sekali sebelum kembali ke jawaban FAQ', async () => {
  let panggilan = 0;
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: async () => { panggilan += 1; return { ok: false, status: 503, text: async () => '' }; }, retryDelayMs: 0 });
  assert.equal(await llm.answer('tes', [{ pertanyaan: 'p', jawaban: 'j' }]), null);
  assert.equal(panggilan, 2);
});
