import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database.js';
import { processMessage } from '../src/chatbot.js';
import { getHistory } from '../src/services/historyService.js';
import { submitFeedback } from '../src/services/feedbackService.js';
import { getStats } from '../src/services/statsService.js';
import { getMenu } from '../src/services/menuService.js';
import { calculateEditDistance, correctToken } from '../src/extraction/typoCorrector.js';
import { createRateLimiter } from '../src/rateLimiter.js';

const token = 'sesi-fitur';

// ---------- Sapaan ----------
test('TC-13 sapaan, terima kasih, dan perpisahan dijawab ramah (bukan fallback)', () => {
  const db = createDatabase();
  assert.equal(processMessage(db, 'Halo', token).type, 'smallTalk');
  assert.equal(processMessage(db, 'selamat pagi', token).type, 'smallTalk');
  assert.match(processMessage(db, 'terima kasih banyak', token).reply, /Sama-sama/);
  assert.match(processMessage(db, 'sampai jumpa', token).reply, /Sampai jumpa/);
});

test('TC-14 sapaan yang disertai pertanyaan tetap dijawab sebagai pertanyaan', () => {
  const db = createDatabase();
  const result = processMessage(db, 'halo, bagaimana cara mengisi KRS?', token);
  assert.equal(result.type, 'answer');
  assert.equal(result.faqId, 1);
});

// ---------- Salah ketik ----------
test('TC-15 salah ketik ringan tetap dipahami', () => {
  const db = createDatabase();
  assert.equal(processMessage(db, 'jadwl kulia', token).faqId, 4);
  assert.equal(processMessage(db, 'minta pedoman mbkm', token).faqId, 3);
  assert.equal(processMessage(db, 'bagaimana cara mengubh KRS', token).type, 'refuseSiakad');
});

test('TC-16 kata tidak mirip kosakata tidak "dipaksa" menjadi kata kunci', () => {
  assert.equal(correctToken('nasi', new Set(['krs'])), 'nasi');
  assert.equal(correctToken('goreng', new Set(['kontak', 'jadwal'])), 'goreng');
  assert.equal(calculateEditDistance('kuliah', 'kulia'), 1);
  assert.equal(calculateEditDistance('', 'abc'), 3);
});

// ---------- Saran pertanyaan ----------
test('TC-17 setiap jawaban membawa id pesan dan saran pertanyaan', () => {
  const db = createDatabase();
  const answer = processMessage(db, 'jadwal kuliah', token);
  assert.ok(answer.messageId > 0);
  assert.equal(answer.suggestions.length, 3);
  assert.ok(answer.suggestions.every((item) => item.faqId !== answer.faqId));
  const fallback = processMessage(db, 'resep nasi goreng', token);
  assert.ok(fallback.suggestions.length > 0);
});

test('TC-18 menu topik memuat seluruh kategori dan pertanyaan', () => {
  const menu = getMenu(createDatabase());
  assert.equal(menu.categories.length, 10);
  assert.ok(menu.categories.every((category) => category.questions.length >= 1));
});

// ---------- Riwayat ----------
test('TC-19 riwayat sesi berurutan, memuat dokumen aktif; sesi lain terpisah', () => {
  const db = createDatabase();
  processMessage(db, 'minta formulir surat keterangan', token);
  processMessage(db, 'halo', 'sesi-lain');
  const history = getHistory(db, token);
  assert.deepEqual(history.map((item) => item.role), ['user', 'bot']);
  assert.equal(history[1].documents.length, 1);
  assert.equal(getHistory(db, 'belum-pernah-chat').length, 0);
  assert.throws(() => getHistory(db, ''), { name: 'ValidationError' });
});

// ---------- Umpan balik ----------
test('TC-20 umpan balik valid tersimpan dan bisa diubah', () => {
  const db = createDatabase();
  const { messageId } = processMessage(db, 'jadwal kuliah', token);
  submitFeedback(db, messageId, 'up', token);
  submitFeedback(db, messageId, 'down', token);
  const rows = db.prepare('SELECT rating FROM umpan_balik').all();
  assert.deepEqual(rows.map((row) => row.rating), ['down']);
  assert.equal(getHistory(db, token).at(-1).rating, 'down');
});

test('TC-21 umpan balik tidak valid ditolak (rating, id, sesi lain, pesan pengguna)', () => {
  const db = createDatabase();
  const { messageId } = processMessage(db, 'jadwal kuliah', token);
  assert.throws(() => submitFeedback(db, messageId, 'bagus', token), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(db, 'abc', 'up', token), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(db, "1; DROP TABLE faq", 'up', token), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(db, messageId, 'up', 'sesi-orang-lain'), { name: 'ValidationError' });
  assert.throws(() => submitFeedback(db, messageId - 1, 'up', token), { name: 'ValidationError' }); // pesan milik pengguna
});

// ---------- Statistik ----------
test('TC-22 statistik menghitung jawaban, fallback, dan umpan balik', () => {
  const db = createDatabase();
  const first = processMessage(db, 'jadwal kuliah', token);
  processMessage(db, 'jadwal kuliah', token);
  processMessage(db, 'resep nasi goreng', token);
  processMessage(db, 'halo', token);
  submitFeedback(db, first.messageId, 'up', token);
  const stats = getStats(db);
  assert.equal(stats.totals.questions, 4);
  assert.equal(stats.totals.answered, 2);
  assert.equal(stats.totals.fallback, 1);
  assert.equal(stats.answerRatePercent, 67);
  assert.equal(stats.helpfulPercent, 100);
  assert.equal(stats.topFaqs[0].total, 2);
  assert.equal(stats.unansweredQuestions[0].text, 'resep nasi goreng');
});

test('TC-23 statistik pada data kosong tidak membagi nol', () => {
  const stats = getStats(createDatabase());
  assert.equal(stats.answerRatePercent, 0);
  assert.equal(stats.helpfulPercent, 0);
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

test('TC-25 database berkas tidak diisi ulang saat dibuka kembali dan riwayat tetap ada', () => {
  const folder = mkdtempSync(join(tmpdir(), 'chatbot-'));
  const file = join(folder, 'uji.db');
  try {
    const first = createDatabase(file);
    processMessage(first, 'jadwal kuliah', token);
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
