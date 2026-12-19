import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { processMessage } from '../src/chatbot.js';

const token = 'sesi-uji';
const countRows = (db, table) => db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;

// ---------- Normal case ----------
test('TC-01 normal: pertanyaan KRS dijawab dengan FAQ KRS', () => {
  const db = createDatabase();
  const result = processMessage(db, 'bagaimana cara mengisi KRS', token);
  assert.equal(result.type, 'answer');
  assert.equal(result.faqId, 1);
  assert.deepEqual(result.documents, []); // dokumen KRS nonaktif tidak boleh tampil
});

test('TC-02 normal: permintaan formulir surat keterangan menampilkan tautan dokumen aktif', () => {
  const db = createDatabase();
  const result = processMessage(db, 'minta formulir surat keterangan', token);
  assert.equal(result.type, 'answer');
  assert.equal(result.faqId, 2);
  assert.equal(result.documents.length, 1);
  assert.match(result.documents[0].url, /form-surat-keterangan/);
});

test('TC-03 normal: permintaan ubah KRS ditolak dan diarahkan ke SIAKAD', () => {
  const db = createDatabase();
  const result = processMessage(db, 'tolong ubah KRS saya', token);
  assert.equal(result.type, 'refuseSiakad');
});

// ---------- Invalid input ----------
test('TC-04 invalid: pesan kosong atau hanya spasi ditolak', () => {
  const db = createDatabase();
  assert.throws(() => processMessage(db, '', token), { name: 'ValidationError' });
  assert.throws(() => processMessage(db, '    ', token), { name: 'ValidationError' });
});

test('TC-05 invalid: pesan bukan teks (null, angka) ditolak', () => {
  const db = createDatabase();
  assert.throws(() => processMessage(db, null, token), { name: 'ValidationError' });
  assert.throws(() => processMessage(db, 12345, token), { name: 'ValidationError' });
});

test('TC-06 invalid: pesan lebih dari 500 karakter ditolak', () => {
  const db = createDatabase();
  assert.throws(() => processMessage(db, 'a'.repeat(501), token), { name: 'ValidationError' });
});

// ---------- Edge case ----------
test('TC-07 edge: kalimat hanya stop words menghasilkan fallback', () => {
  const db = createDatabase();
  assert.equal(processMessage(db, 'apa itu yang', token).type, 'fallback');
});

test('TC-08 edge: skor tepat di ambang 0,5 ("KRS" huruf besar) tetap dijawab', () => {
  const db = createDatabase();
  assert.equal(processMessage(db, 'KRS', token).type, 'answer');
});

test('TC-09 edge: karakter khusus saja menghasilkan fallback tanpa error', () => {
  const db = createDatabase();
  assert.equal(processMessage(db, '!!!@@@### $%^&*()', token).type, 'fallback');
});

test('TC-10 edge: SQL injection tidak merusak data dan tersimpan sebagai teks biasa', () => {
  const db = createDatabase();
  const faqCountBefore = countRows(db, 'faq');
  const payload = "'); DROP TABLE faq; --";
  const result = processMessage(db, payload, token);
  assert.equal(result.type, 'fallback');
  assert.equal(countRows(db, 'faq'), faqCountBefore);
  const saved = db.prepare("SELECT isi FROM pesan_chat WHERE pengirim = 'user'").get();
  assert.equal(saved.isi, payload);
});

test('TC-11 edge: injection klasik OR 1=1 tidak mengubah hasil pencarian', () => {
  const db = createDatabase();
  const faqCountBefore = countRows(db, 'faq');
  const result = processMessage(db, "' OR '1'='1", token);
  assert.equal(result.type, 'fallback');
  assert.equal(countRows(db, 'faq'), faqCountBefore);
});

test('TC-12 pencatatan: pertanyaan gagal masuk log_fallback, pertanyaan berhasil tidak', () => {
  const db = createDatabase();
  processMessage(db, 'resep nasi goreng', token);
  processMessage(db, 'jadwal kuliah', token);
  assert.equal(countRows(db, 'log_fallback'), 1);
  assert.equal(countRows(db, 'pesan_chat'), 4); // 2 pesan pengguna + 2 balasan bot
});
