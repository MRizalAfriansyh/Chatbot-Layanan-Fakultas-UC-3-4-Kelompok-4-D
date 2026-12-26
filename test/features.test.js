import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database.js';
import { processMessage } from '../src/chatbot.js';
import { createTestKnowledge } from './helpers.js';
import { getHistory } from '../src/services/historyService.js';
import { submitFeedback } from '../src/services/feedbackService.js';
import { getStats } from '../src/services/statsService.js';
import { getMenu } from '../src/services/menuService.js';
import { calculateEditDistance, correctToken } from '../src/extraction/typoCorrector.js';
import { createRateLimiter } from '../src/rateLimiter.js';

const token = 'sesi-fitur';
const ask = (context, message, sessionToken = token) => processMessage(context.db, message, sessionToken, { knowledgeBase: context.kb });

// ---------- Sapaan ----------
test('TC-13 sapaan, terima kasih, dan perpisahan dijawab ramah (bukan fallback)', async () => {
  const context = await createTestKnowledge();
  assert.equal((await ask(context, 'Halo')).type, 'smallTalk');
  assert.equal((await ask(context, 'selamat pagi')).type, 'smallTalk');
  assert.match((await ask(context, 'terima kasih banyak')).reply, /Sama-sama/);
  assert.match((await ask(context, 'sampai jumpa')).reply, /Sampai jumpa/);
});

test('TC-14 sapaan yang disertai pertanyaan tetap dijawab sebagai pertanyaan dari dokumen', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, 'halo, berapa sks minimal untuk lulus sarjana?');
  assert.equal(result.type, 'answer');
  assert.match(result.reply, /144/);
});

// ---------- Salah ketik ----------
test('TC-15 salah ketik ringan tetap menemukan dokumen yang tepat', async () => {
  const context = await createTestKnowledge();
  const result = await ask(context, 'syarat mendaftr yudisum');
  assert.equal(result.type, 'answer');
  assert.match(result.sources[0].detail, /Yudisium/i);
  assert.equal((await ask(context, 'tolong mengubh KRS saya')).type, 'refuseSiakad');
});

test('TC-16 kata tidak mirip kosakata tidak "dipaksa" menjadi kata kunci', () => {
  assert.equal(correctToken('nasi', new Set(['krs'])), 'nasi');
  assert.equal(correctToken('goreng', new Set(['kontak', 'jadwal'])), 'goreng');
  assert.equal(calculateEditDistance('kuliah', 'kulia'), 1);
  assert.equal(calculateEditDistance('', 'abc'), 3);
});

// ---------- Saran pertanyaan ----------
test('TC-17 setiap jawaban membawa id pesan dan saran pertanyaan contoh', async () => {
  const context = await createTestKnowledge();
  const answer = await ask(context, 'berapa sks minimal untuk lulus sarjana');
  assert.ok(answer.messageId > 0);
  assert.equal(answer.suggestions.length, 3);
  const fallback = await ask(context, 'resep nasi goreng');
  assert.ok(fallback.suggestions.length > 0);
});

test('TC-18 menu topik memuat seluruh kategori dan pertanyaan, tanpa jawaban tertanam', () => {
  const db = createDatabase();
  const menu = getMenu(db);
  assert.equal(menu.categories.length, 10);
  assert.ok(menu.categories.every((category) => category.questions.length >= 1));
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM faq WHERE jawaban <> ''").get().total, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM dokumen').get().total, 0);
});

// ---------- Riwayat ----------
test('TC-19 riwayat sesi berurutan, memuat sumber dokumen; sesi lain terpisah', async () => {
  const context = await createTestKnowledge();
  await ask(context, 'berapa sks minimal untuk lulus sarjana');
  await ask(context, 'halo', 'sesi-lain');
  const history = getHistory(context.db, token);
  assert.deepEqual(history.map((item) => item.role), ['user', 'bot']);
  assert.equal(history[1].documents.length, 1);
  assert.ok(history[1].sources.length >= 1);
  assert.match(history[1].sources[0].detail, /Beban Belajar/i);
  assert.equal(getHistory(context.db, 'belum-pernah-chat').length, 0);
  assert.throws(() => getHistory(context.db, ''), { name: 'ValidationError' });
});

// ---------- Umpan balik ----------
test('TC-20 umpan balik valid tersimpan dan bisa diubah', async () => {
  const context = await createTestKnowledge();
  const { messageId } = await ask(context, 'berapa sks minimal untuk lulus sarjana');
  submitFeedback(context.db, messageId, 'up', token);
  submitFeedback(context.db, messageId, 'down', token);
  const rows = context.db.prepare('SELECT rating FROM umpan_balik').all();
  assert.deepEqual(rows.map((row) => row.rating), ['down']);
  assert.equal(getHistory(context.db, token).at(-1).rating, 'down');
});

test('TC-21 umpan balik tidak valid ditolak (rating, id, sesi lain, pesan pengguna)', async () => {
  const context = await createTestKnowledge();
  const { messageId } = await ask(context, 'berapa sks minimal untuk lulus sarjana');
  assert.throws(() => submitFeedback(context.db, messageId, 'bagus', token), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(context.db, 'abc', 'up', token), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(context.db, '1; DROP TABLE faq', 'up', token), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(context.db, messageId, 'up', 'sesi-orang-lain'), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(context.db, messageId - 1, 'up', token), { name: 'ValidationError' });
});

// ---------- Statistik ----------
test('TC-22 statistik menghitung jawaban, fallback, umpan balik, dan dokumen yang dirujuk', async () => {
  const context = await createTestKnowledge();
  const first = await ask(context, 'berapa sks minimal untuk lulus sarjana');
  await ask(context, 'syarat mendaftar yudisium');
  await ask(context, 'resep nasi goreng');
  await ask(context, 'halo');
  submitFeedback(context.db, first.messageId, 'up', token);
  const stats = getStats(context.db);
  assert.equal(stats.totals.questions, 4);
  assert.equal(stats.totals.answered, 2);
  assert.equal(stats.totals.fallback, 1);
  assert.equal(stats.answerRatePercent, 67);
  assert.equal(stats.helpfulPercent, 100);
  assert.equal(stats.topSources[0].total, 2);
  assert.match(stats.topSources[0].title, /SK Rektor/);
  assert.equal(stats.unansweredQuestions[0].text, 'resep nasi goreng');
});

test('TC-23 statistik pada data kosong tidak membagi nol', () => {
  const stats = getStats(createDatabase());
  assert.equal(stats.answerRatePercent, 0);
  assert.equal(stats.helpfulPercent, 0);
  assert.deepEqual(stats.topSources, []);
});

// ---------- Anti spam & penyimpanan ----------
test('TC-24 pembatas laju menolak permintaan berlebih lalu pulih setelah jendela waktu', () => {
  let currentTime = 0;
  const isAllowed = createRateLimiter({ maxRequests: 2, windowMs: 1000 }, () => currentTime);
  assert.equal(isAllowed('ip'), true);
  assert.equal(isAllowed('ip'), true);
  assert.equal(isAllowed('ip'), false);
  assert.equal(isAllowed('ip-lain'), true);
  currentTime = 1500;
  assert.equal(isAllowed('ip'), true);
});

test('TC-25 database berkas tidak diisi ulang saat dibuka kembali dan riwayat tetap ada', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'chatbot-'));
  const file = join(folder, 'uji.db');
  try {
    const first = createDatabase(file);
    await processMessage(first, 'halo', token, {});
    first.close();
    const second = createDatabase(file);
    assert.equal(second.prepare('SELECT COUNT(*) AS total FROM faq').get().total, 10);
    assert.equal(getHistory(second, token).length, 2);
    second.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// ---------- Deployment ----------
import { getClientIp } from '../src/clientIp.js';

test('TC-26 alamat klien: di balik proxy memakai X-Forwarded-For pertama, tanpa proxy memakai alamat soket', () => {
  const request = { headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.2' }, socket: { remoteAddress: '10.0.0.2' } };
  assert.equal(getClientIp(request, true), '203.0.113.7');
  assert.equal(getClientIp(request, false), '10.0.0.2'); // header dipalsukan tidak dipercaya
});

test('TC-27 alamat klien: header kosong atau soket tidak ada tidak menyebabkan error', () => {
  assert.equal(getClientIp({ headers: {}, socket: { remoteAddress: '1.2.3.4' } }, true), '1.2.3.4');
  assert.equal(getClientIp({ headers: { 'x-forwarded-for': '' }, socket: {} }, true), 'unknown');
});
