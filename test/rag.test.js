import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processMessage } from '../src/chatbot.js';
import { createLlmClient } from '../src/services/llmService.js';
import { createEmbedder } from '../src/knowledge/embeddingService.js';
import { createKnowledgeBase } from '../src/knowledge/knowledgeBase.js';
import { createDatabase } from '../src/database.js';
import { createTestKnowledge, addFixture, fixture } from './helpers.js';

// Penjawab uji pada lapisan HTTP (fetch): menjawab dari kutipan [n] yang dikirim aplikasi, sehingga yang diuji adalah
// isi permintaan (kutipan, riwayat, skema) dan penanganan keluaran, bukan kecerdasan model.
const geminiReply = (payload) => async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }) });
const captureFetch = (payload, calls) => async (url, options) => { calls.push({ url, options, body: JSON.parse(options.body) }); return geminiReply(payload)(); };
const run = (context, llm, message, token = 'sesi-rag') => processMessage(context.db, message, token, { knowledgeBase: context.kb, llm });

async function magangContext() {
  const context = await createTestKnowledge({ seed: false });
  await addFixture(context.kb, 'pedoman-magang-uji.txt', { title: 'Pedoman Magang Uji' });
  return context;
}

test('TC-28 tanpa kunci API klien LLM dan embedder nonaktif; chatbot memakai jawaban ekstraktif berlabel', async () => {
  assert.equal(createLlmClient({ apiKey: '' }), null);
  assert.equal(createEmbedder({ apiKey: '' }), null);
  const result = await run(await magangContext(), null, 'Berapa jam minimal magang?');
  assert.equal(result.generation, 'ekstraktif');
  assert.match(result.reply, /Layanan AI sedang tidak tersedia/);
  assert.match(result.reply, /400 jam/);
});

test('TC-29 LLM menjawab dari kutipan; referensi disusun server dari kutipan yang dikutip model', async () => {
  const context = await magangContext();
  const calls = [];
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: captureFetch({ tersedia: true, jawaban: 'Magang minimal 400 jam kerja.', sumber: [1] }, calls) });
  const result = await run(context, llm, 'Berapa jam minimal magang?');
  assert.equal(result.generation, 'llm');
  assert.equal(result.reply, 'Magang minimal 400 jam kerja.');
  assert.equal(result.sources[0].title, 'Pedoman Magang Uji');
  assert.match(result.sources[0].detail, /BAB I/);
});

test('TC-30 permintaan ke LLM memuat kutipan dokumen, riwayat, kunci di header, dan instruksi anti-mengarang', async () => {
  const context = await magangContext();
  const calls = [];
  const llm = createLlmClient({ apiKey: 'kunci-uji', fetchImpl: captureFetch({ tersedia: true, jawaban: 'Minimal 400 jam.', sumber: [1] }, calls) });
  await run(context, llm, 'Berapa jam minimal magang?', 'sesi-a');
  await run(context, llm, 'lalu kapan laporannya diserahkan?', 'sesi-a');
  const second = calls[1];
  assert.equal(second.options.headers['x-goog-api-key'], 'kunci-uji');
  assert.ok(!second.url.includes('kunci-uji'));
  const prompt = second.body.contents[0].parts[0].text;
  assert.match(prompt, /KUTIPAN DOKUMEN/);
  assert.match(prompt, /14 hari setelah magang berakhir/);
  assert.match(prompt, /Berapa jam minimal magang/); // riwayat
  assert.match(second.body.systemInstruction.parts[0].text, /HANYA berdasarkan KUTIPAN DOKUMEN/);
  assert.equal(second.body.generationConfig.responseMimeType, 'application/json');
});

test('TC-31 bila model menyatakan informasi tidak tersedia, chatbot menolak menjawab tanpa sumber', async () => {
  const context = await magangContext();
  const llm = createLlmClient({ apiKey: 'k', fetchImpl: geminiReply({ tersedia: false, jawaban: '', sumber: [] }) });
  const result = await run(context, llm, 'Berapa jam minimal magang di luar negeri?');
  assert.equal(result.type, 'fallback');
  assert.match(result.reply, /tidak ditemukan pada dokumen/);
  assert.deepEqual(result.sources, []);
});

test('TC-32 pertanyaan tanpa kecocokan dokumen tidak pernah dikirim ke LLM; sapaan dan SIAKAD juga tidak', async () => {
  const context = await magangContext();
  const calls = [];
  const llm = createLlmClient({ apiKey: 'k', fetchImpl: captureFetch({ tersedia: true, jawaban: 'x', sumber: [1] }, calls) });
  assert.equal((await run(context, llm, 'resep nasi goreng')).type, 'fallback');
  assert.equal((await run(context, llm, 'halo')).type, 'smallTalk');
  assert.equal((await run(context, llm, 'tolong hapus nilai saya')).type, 'refuseSiakad');
  assert.equal(calls.length, 0);
});

test('TC-33 jawaban LLM tanpa sumber valid atau bukan JSON ditolak dan chatbot kembali ke kutipan dokumen', async () => {
  const context = await magangContext();
  for (const payload of [{ tersedia: true, jawaban: 'Karangan', sumber: [] }, { tersedia: true, jawaban: 'Karangan', sumber: [99] }, { salah: 'format' }]) {
    const llm = createLlmClient({ apiKey: 'k', fetchImpl: geminiReply(payload), retryDelayMs: 0 });
    const result = await run(context, llm, 'Berapa jam minimal magang?');
    assert.equal(result.generation, 'ekstraktif');
    assert.doesNotMatch(result.reply, /Karangan/);
  }
});

test('TC-34 bila model pertama sibuk (503), model cadangan dicoba dan jawabannya dipakai', async () => {
  const context = await magangContext();
  const models = [];
  const fetchImpl = async (url) => {
    models.push(/models\/([^:]+):/.exec(url)[1]);
    if (models.length === 1) return { ok: false, status: 503, text: async () => 'sibuk' };
    return geminiReply({ tersedia: true, jawaban: 'Minimal 400 jam.', sumber: [1] })();
  };
  const llm = createLlmClient({ apiKey: 'k', model: 'model-a, model-b', fetchImpl, retryDelayMs: 0 });
  const result = await run(context, llm, 'Berapa jam minimal magang?');
  assert.deepEqual(models, ['model-a', 'model-b']);
  assert.equal(result.generation, 'llm');
});

test('TC-35 satu model yang sibuk dicoba ulang sekali sebelum kembali ke kutipan dokumen', async () => {
  const context = await magangContext();
  let calls = 0;
  const llm = createLlmClient({ apiKey: 'k', model: 'model-a', retryDelayMs: 0, fetchImpl: async () => { calls += 1; return { ok: false, status: 503, text: async () => '' }; } });
  const result = await run(context, llm, 'Berapa jam minimal magang?');
  assert.equal(calls, 2);
  assert.equal(result.generation, 'ekstraktif');
});

// ---------- Embedding & retrieval hibrida ----------
// Embedder uji: vektor "kantong kata" deterministik lewat lapisan HTTP, cukup untuk menguji alur hybrid.
function bagOfWordsFetch(log) {
  const vocabulary = ['magang', 'jam', 'laporan', 'skripsi', 'sidang', 'penguji', 'bimbingan', 'beasiswa'];
  return async (url, options) => {
    const { requests } = JSON.parse(options.body);
    log.push({ url, headers: options.headers, requests });
    const embeddings = requests.map((request) => {
      const text = request.content.parts[0].text.toLowerCase();
      return { values: vocabulary.map((word) => (text.includes(word) ? 1 : 0)).concat([0.01]) };
    });
    return { ok: true, json: async () => ({ embeddings }) };
  };
}

test('TC-36 embedding Gemini dipanggil dengan taskType yang benar, kunci di header, dan indeks berjenis hybrid', async () => {
  const log = [];
  const embedder = createEmbedder({ apiKey: 'kunci-uji', fetchImpl: bagOfWordsFetch(log), dimensions: 768 });
  const context = await createTestKnowledge({ embedder, seed: false });
  await addFixture(context.kb, 'pedoman-magang-uji.txt', { title: 'Pedoman Magang Uji' });
  assert.equal(context.kb.list('admin')[0].indexMode, 'hybrid');
  assert.equal(log[0].requests[0].taskType, 'RETRIEVAL_DOCUMENT');
  assert.equal(log[0].requests[0].outputDimensionality, 768);
  assert.equal(log[0].headers['x-goog-api-key'], 'kunci-uji');
  assert.ok(!log[0].url.includes('kunci-uji'));
  const search = await context.kb.search('berapa jam magang');
  assert.equal(search.mode, 'hybrid');
  assert.equal(log.at(-1).requests[0].taskType, 'RETRIEVAL_QUERY');
  assert.ok(search.candidates[0].cosine > 0.5);
});

test('TC-37 bila layanan embedding gagal, dokumen tetap diindeks leksikal dan dicatat jujur', async () => {
  const embedder = createEmbedder({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 429, text: async () => 'kuota' }) });
  const context = await createTestKnowledge({ embedder, seed: false });
  await addFixture(context.kb, 'pedoman-magang-uji.txt');
  const [document] = context.kb.list('admin');
  assert.equal(document.status, 'Indexed');
  assert.equal(document.indexMode, 'leksikal');
  assert.match(document.note, /Embedding gagal/);
  assert.equal((await context.kb.search('berapa jam magang')).mode, 'leksikal');
});
