import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processMessage } from '../src/chatbot.js';
import { createTestKnowledge } from './helpers.js';

const token = 'sesi-uji';
const countRows = (db, table) => db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;
const ask = (context, message, sessionToken = token) => processMessage(context.db, message, sessionToken, { knowledgeBase: context.kb });

// ---------- Normal case ----------
test('TC-01 normal: pertanyaan dijawab dari dokumen SK Rektor lengkap dengan referensi bagian', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, 'bagaimana syarat mendaftar yudisium');
  assert.equal(result.type, 'answer');
  assert.equal(result.generation, 'ekstraktif');
  assert.ok(result.sources.length >= 1);
  assert.match(result.sources[0].title, /SK Rektor No\. 1617/);
  assert.match(result.sources[0].detail, /Yudisium/i);
  assert.match(result.reply, /yudisium/i);
});

test('TC-02 normal: jawaban menyertakan kartu dokumen sumber yang dapat dibuka', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, 'berapa sks minimal untuk lulus sarjana');
  assert.equal(result.type, 'answer');
  assert.match(result.reply, /144/);
  assert.equal(result.documents.length, 1);
  assert.match(result.documents[0].url, /^\/api\/documents\/\d+\/file$/);
});

test('TC-03 normal: permintaan ubah KRS ditolak dan diarahkan ke SIAKAD', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, 'tolong ubah KRS saya');
  assert.equal(result.type, 'refuseSiakad');
  assert.match(result.reply, /SIAKAD/);
});

// ---------- Invalid input ----------
test('TC-04 invalid: pesan kosong atau hanya spasi ditolak', async () => {
  const context = await createTestKnowledge();
  await assert.rejects(ask(context, ''), { name: 'ValidationError' });
  await assert.rejects(ask(context, '    '), { name: 'ValidationError' });
});

test('TC-05 invalid: pesan bukan teks (null, angka) ditolak', async () => {
  const context = await createTestKnowledge();
  await assert.rejects(ask(context, null), { name: 'ValidationError' });
  await assert.rejects(ask(context, 123), { name: 'ValidationError' });
});

test('TC-06 invalid: pesan lebih dari 500 karakter ditolak', async () => {
  const context = await createTestKnowledge();
  await assert.rejects(ask(context, 'a'.repeat(501)), { name: 'ValidationError' });
});

// ---------- Edge case ----------
test('TC-07 edge: kalimat hanya stop words menghasilkan fallback', async () => {
  const context = await createTestKnowledge();
  assert.equal((await ask(context, 'apa itu yang dan di')).type, 'fallback');
});

test('TC-08 edge: huruf besar dan tanda baca tidak memengaruhi pencarian', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, 'SYARAT!!! DAFTAR YUDISIUM???');
  assert.equal(result.type, 'answer');
});

test('TC-09 edge: karakter khusus saja menghasilkan fallback tanpa error', async () => {
  const context = await createTestKnowledge();
  assert.equal((await ask(context, '!!! ??? @@@ ###')).type, 'fallback');
});

test('TC-10 edge: SQL injection tidak merusak data dan tersimpan sebagai teks biasa', async () => {
  const context = await createTestKnowledge();
  const before = countRows(context.db, 'kb_chunk');
  const attack = "'; DROP TABLE kb_dokumen; --";
  const result = await ask(context, attack);
  assert.equal(result.type, 'fallback');
  assert.equal(countRows(context.db, 'kb_chunk'), before);
  assert.equal(context.db.prepare("SELECT isi FROM pesan_chat WHERE pengirim = 'user'").get().isi, attack);
});

test('TC-11 edge: injection klasik OR 1=1 tidak membuka seluruh dokumen', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, "x' OR '1'='1");
  assert.equal(result.type, 'fallback');
  assert.deepEqual(result.sources, []);
});

test('TC-12 pencatatan: pertanyaan tak ditemukan masuk log_fallback, pertanyaan terjawab tidak', async () => {
  const context = await createTestKnowledge();
  await ask(context, 'berapa sks minimal untuk lulus sarjana');
  assert.equal(countRows(context.db, 'log_fallback'), 0);
  await ask(context, 'resep nasi goreng spesial');
  assert.equal(countRows(context.db, 'log_fallback'), 1);
});
