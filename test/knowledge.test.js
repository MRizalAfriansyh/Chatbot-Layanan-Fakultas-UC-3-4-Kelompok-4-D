import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { processMessage } from '../src/chatbot.js';
import { createDatabase } from '../src/database.js';
import { buildRetrievalQuery } from '../src/knowledge/ragService.js';
import { createKnowledgeBase } from '../src/knowledge/knowledgeBase.js';
import { createTestKnowledge, addFixture, fixture, knowledgeFolder, sourceTitles } from './helpers.js';

const ask = (context, message, token = 'sesi-kb', role = 'publik') => processMessage(context.db, message, token, { knowledgeBase: context.kb, role });

// ---------- Pemrosesan dokumen ----------
test('TC-38 SK Rektor (Markdown) otomatis menjadi knowledge base awal berstatus Indexed', async () => {
  const { kb } = await createTestKnowledge();
  const [document] = kb.list('admin');
  assert.equal(document.status, 'Indexed');
  assert.equal(document.initial, true);
  assert.ok(document.chunks > 30);
  assert.equal(kb.chunks(document.id)[0].text.length > 20, true);
});

test('TC-39 DOCX, PDF, dan TXT dibaca; halaman dan bagian tersimpan pada potongan', async () => {
  const { kb } = await createTestKnowledge({ seed: false });
  const docx = await addFixture(kb, 'pedoman-skripsi-uji.docx');
  const pdf = await addFixture(kb, 'panduan-beasiswa-uji.pdf');
  const txt = await addFixture(kb, 'pedoman-magang-uji.txt');
  const byId = Object.fromEntries(kb.list('admin').map((item) => [item.id, item]));
  assert.deepEqual([byId[docx].status, byId[pdf].status, byId[txt].status], ['Indexed', 'Indexed', 'Indexed']);
  assert.equal(byId[pdf].pages, 3);
  assert.equal(byId[docx].pages, 2);
  assert.ok(kb.chunks(pdf).some((chunk) => chunk.page === 2));
  assert.ok(kb.chunks(txt).some((chunk) => /BAB II/.test(chunk.section)));
  assert.ok(kb.chunks(docx).some((chunk) => /Naskah skripsi \| 60 persen/.test(chunk.text))); // isi tabel terbaca
});

test('TC-40 dokumen rusak, kosong, atau bertipe tidak didukung ditangani dengan status Failed / penolakan', async () => {
  const { kb } = await createTestKnowledge({ seed: false });
  const bad = kb.addDocument({ fileName: 'rusak.pdf', buffer: Buffer.from('%PDF-1.4 bukan pdf sungguhan') });
  const empty = kb.addDocument({ fileName: 'kosong.txt', buffer: Buffer.from('   \n  ') });
  await kb.whenIdle();
  const items = Object.fromEntries(kb.list('admin').map((item) => [item.id, item]));
  assert.equal(items[bad.id].status, 'Failed');
  assert.ok(items[bad.id].error.length > 5);
  assert.equal(items[empty.id].status, 'Failed');
  assert.throws(() => kb.addDocument({ fileName: 'virus.exe', buffer: Buffer.from('x') }), { name: 'ValidationError' });
  assert.throws(() => kb.addDocument({ fileName: 'palsu.pdf', buffer: Buffer.from('bukan pdf') }), { name: 'ValidationError' });
  assert.throws(() => kb.addDocument({ fileName: 'besar.txt', buffer: Buffer.alloc(11 * 1024 * 1024, 97) }), { name: 'ValidationError' });
  assert.throws(() => kb.addDocument({ fileName: 'kosong.txt', buffer: Buffer.from('   \n  ') }), { name: 'ValidationError' }); // duplikat isi
});

test('TC-41 status berjalan Pending/Processing lalu Indexed, dan reindex mengulang proses', async () => {
  const { kb } = await createTestKnowledge({ seed: false });
  const created = kb.addDocument({ fileName: 'pedoman-magang-uji.txt', buffer: fixture('pedoman-magang-uji.txt') });
  assert.ok(['Pending', 'Processing'].includes(created.status));
  await kb.whenIdle();
  assert.equal(kb.list('admin')[0].status, 'Indexed');
  const again = kb.reindex(created.id);
  assert.equal(again.status, 'Pending');
  await kb.whenIdle();
  assert.equal(kb.list('admin')[0].status, 'Indexed');
  assert.equal(kb.reindexAll(), 1);
  await kb.whenIdle();
});

// ---------- Skenario fungsional RAG ----------
test('TC-42 pertanyaan yang jawabannya ada pada satu dokumen: jawaban + referensi dokumen dan halaman', async () => {
  const context = await createTestKnowledge();
  await addFixture(context.kb, 'panduan-beasiswa-uji.pdf', { title: 'Panduan Beasiswa Uji' });
  const result = await ask(context, 'Kapan pendaftaran beasiswa dibuka?');
  assert.equal(result.type, 'answer');
  assert.match(result.reply, /Maret/);
  assert.equal(result.sources[0].title, 'Panduan Beasiswa Uji');
  assert.equal(result.sources[0].page, 2);
  assert.match(result.sources[0].detail, /Halaman 2/);
});

test('TC-43 pertanyaan yang membutuhkan beberapa dokumen: potongan dari semua dokumen terkait ikut diambil', async () => {
  const context = await createTestKnowledge({ seed: false });
  await addFixture(context.kb, 'pedoman-skripsi-uji.docx', { title: 'Pedoman Skripsi Uji' });
  await addFixture(context.kb, 'pedoman-magang-uji.txt', { title: 'Pedoman Magang Uji' });
  const search = await context.kb.search('Berapa kali bimbingan skripsi dan berapa jam magang?');
  const titles = new Set(search.candidates.map((item) => item.chunk.title));
  assert.ok(titles.has('Pedoman Skripsi Uji') && titles.has('Pedoman Magang Uji'));
  const result = await ask(context, 'Berapa kali bimbingan skripsi dan berapa jam magang?');
  assert.equal(result.type, 'answer');
  assert.equal(new Set(sourceTitles(result)).size, 2);
  assert.match(result.reply, /8 kali/);
  assert.match(result.reply, /400 jam/);
});

test('TC-44 variasi kalimat dengan maksud sama menuju sumber yang sama', async () => {
  const context = await createTestKnowledge();
  await addFixture(context.kb, 'pedoman-skripsi-uji.docx', { title: 'Pedoman Skripsi Uji' });
  const variants = ['Berapa jumlah penguji sidang skripsi?', 'sidang skripsi itu diuji oleh berapa orang penguji', 'ada berapa penguji pas sidang skripsi'];
  for (const [index, question] of variants.entries()) {
    const result = await ask(context, question, `sesi-variasi-${index}`);
    assert.equal(result.type, 'answer', question);
    assert.equal(result.sources[0].title, 'Pedoman Skripsi Uji', question);
    assert.match(result.reply, /3 penguji/, question);
  }
});

test('TC-45 pertanyaan yang jawabannya tidak ada: dinyatakan tidak ditemukan tanpa mengarang dan tanpa sumber', async () => {
  const context = await createTestKnowledge();
  for (const question of ['Berapa biaya parkir kendaraan di kampus?', 'resep nasi goreng', 'siapa presiden amerika serikat']) {
    const result = await ask(context, question);
    assert.equal(result.type, 'fallback', question);
    assert.match(result.reply, /tidak ditemukan pada dokumen/);
    assert.deepEqual(result.sources, []);
  }
});

test('TC-46 perubahan isi dokumen mengubah jawaban setelah indexing selesai', async () => {
  const context = await createTestKnowledge({ seed: false });
  const id = await addFixture(context.kb, 'pedoman-magang-uji.txt', { title: 'Pedoman Magang' });
  assert.match((await ask(context, 'Berapa jam minimal magang?', 's1')).reply, /400 jam/);
  const revised = Buffer.from(fixture('pedoman-magang-uji.txt').toString('utf8').replace('400 jam', '300 jam'));
  const updated = context.kb.replaceFile(id, { fileName: 'pedoman-magang-uji.txt', buffer: revised });
  assert.equal(updated.version, 2);
  assert.equal(updated.status, 'Pending');
  assert.equal((await ask(context, 'Berapa jam minimal magang?', 's2')).type, 'fallback'); // belum terindeks: tidak memakai isi lama
  await context.kb.whenIdle();
  const after = await ask(context, 'Berapa jam minimal magang?', 's3');
  assert.match(after.reply, /300 jam/);
  assert.doesNotMatch(after.reply, /400 jam/);
});

test('TC-47 dokumen yang dihapus tidak lagi menjadi sumber jawaban dan potongannya hilang', async () => {
  const context = await createTestKnowledge({ seed: false });
  const id = await addFixture(context.kb, 'pedoman-magang-uji.txt', { title: 'Pedoman Magang' });
  assert.equal((await ask(context, 'Berapa jam minimal magang?', 's1')).type, 'answer');
  context.kb.remove(id);
  const result = await ask(context, 'Berapa jam minimal magang?', 's2');
  assert.equal(result.type, 'fallback');
  assert.equal(context.db.prepare('SELECT COUNT(*) AS total FROM kb_chunk').get().total, 0);
  assert.throws(() => context.kb.getFile(id, 'admin'), { name: 'NotFoundError' });
});

test('TC-48 percakapan lanjutan memakai konteks pertanyaan sebelumnya', async () => {
  const context = await createTestKnowledge({ seed: false });
  await addFixture(context.kb, 'pedoman-skripsi-uji.docx', { title: 'Pedoman Skripsi Uji' });
  const first = await ask(context, 'Berapa penguji pada sidang skripsi?', 'lanjut');
  assert.match(first.reply, /3 penguji/);
  const follow = await ask(context, 'kapan hasilnya diumumkan?', 'lanjut');
  assert.equal(follow.type, 'answer');
  assert.match(follow.reply, /2 hari kerja/);
  assert.match(buildRetrievalQuery('kapan hasilnya diumumkan?', [{ question: 'Berapa penguji pada sidang skripsi?', answer: '...' }]), /penguji pada sidang skripsi/);
  assert.equal(buildRetrievalQuery('Berapa jam minimal magang wajib dilakukan mahasiswa?', [{ question: 'x', answer: 'y' }]), 'Berapa jam minimal magang wajib dilakukan mahasiswa?');
});

test('TC-49 SK Rektor asli menjawab pertanyaan nyata dengan referensi bagian', async () => {
  const context = await createTestKnowledge();
  const cases = [
    ['Berapa maksimal cuti akademik selama masa studi?', /2 semester/, /Status Mahasiswa/],
    ['Berapa SKS minimal untuk dinyatakan lulus program sarjana?', /144/, /Beban Belajar/],
    ['Berapa kali pembimbingan tugas akhir dalam satu semester?', /6 \(enam\) kali/, /Pembimbing/],
    ['Berapa nilai minimal ETIC bahasa Inggris untuk prodi non bahasa Inggris?', /450/, /Standar Nilai Kelulusan Bahasa Inggris/],
  ];
  for (const [index, [question, replyPattern, sectionPattern]] of cases.entries()) {
    const result = await ask(context, question, `asli-${index}`);
    assert.equal(result.type, 'answer', question);
    assert.match(result.reply, replyPattern, question);
    assert.ok(result.sources.some((source) => sectionPattern.test(source.section || '')), question);
  }
});

// ---------- Hak akses ----------
test('TC-50 hak akses dokumen: retrieval, daftar, dan unduhan mengikuti role', async () => {
  const context = await createTestKnowledge({ seed: false });
  const open = await addFixture(context.kb, 'pedoman-magang-uji.txt', { title: 'Magang Publik', access: 'publik' });
  const staff = await addFixture(context.kb, 'pedoman-skripsi-uji.docx', { title: 'Skripsi Staf', access: 'staf' });
  const admin = await addFixture(context.kb, 'panduan-beasiswa-uji.pdf', { title: 'Beasiswa Admin', access: 'admin' });
  const question = 'Berapa kali bimbingan skripsi minimal?';
  assert.equal((await ask(context, question, 'a', 'publik')).type, 'fallback');
  assert.equal((await ask(context, question, 'b', 'staf')).type, 'answer');
  assert.equal((await ask(context, 'Kapan pendaftaran beasiswa dibuka?', 'c', 'staf')).type, 'fallback');
  assert.equal((await ask(context, 'Kapan pendaftaran beasiswa dibuka?', 'd', 'admin')).type, 'answer');
  assert.deepEqual(context.kb.list('publik').map((item) => item.id), [open]);
  assert.deepEqual(context.kb.list('staf').map((item) => item.id), [open, staff]);
  assert.deepEqual(context.kb.list('admin').map((item) => item.id), [open, staff, admin]);
  assert.throws(() => context.kb.getFile(staff, 'publik'), { name: 'NotFoundError' });
  assert.ok(context.kb.getFile(staff, 'staf').data.length > 100);
  context.kb.updateMetadata(staff, { access: 'publik' });
  assert.equal((await ask(context, question, 'e', 'publik')).type, 'answer');
});

// ---------- Persistensi ----------
test('TC-51 knowledge base persisten; dokumen awal yang dihapus tidak dimasukkan ulang saat restart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kb-'));
  const file = join(folder, 'kb.db');
  try {
    let db = createDatabase(file);
    let kb = createKnowledgeBase({ db });
    assert.equal(kb.seedFromFolder(knowledgeFolder), 1);
    await kb.whenIdle();
    const manual = kb.addDocument({ fileName: 'pedoman-magang-uji.txt', buffer: fixture('pedoman-magang-uji.txt') });
    await kb.whenIdle();
    db.close();
    db = createDatabase(file);
    kb = createKnowledgeBase({ db });
    assert.equal(kb.seedFromFolder(knowledgeFolder), 0); // tidak ganda
    assert.equal(kb.list('admin').length, 2);
    assert.equal((await kb.search('berapa jam magang')).candidates.length > 0, true);
    kb.remove(1);
    db.close();
    db = createDatabase(file);
    kb = createKnowledgeBase({ db });
    assert.equal(kb.seedFromFolder(knowledgeFolder), 0);
    assert.deepEqual(kb.list('admin').map((item) => item.id), [manual.id]);
    db.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('TC-52 dokumen yang tertunda saat server mati dilanjutkan oleh resumeUnfinished', async () => {
  const { db, kb } = await createTestKnowledge({ seed: false });
  kb.addDocument({ fileName: 'pedoman-magang-uji.txt', buffer: fixture('pedoman-magang-uji.txt') });
  await kb.whenIdle();
  db.prepare("UPDATE kb_dokumen SET status = 'Processing'").run();
  const restarted = createKnowledgeBase({ db });
  assert.equal(restarted.resumeUnfinished(), 1);
  await restarted.whenIdle();
  assert.equal(restarted.list('admin')[0].status, 'Indexed');
});
