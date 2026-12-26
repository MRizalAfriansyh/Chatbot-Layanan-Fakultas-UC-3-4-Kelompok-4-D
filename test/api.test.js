import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/database.js';
import { createKnowledgeBase } from '../src/knowledge/knowledgeBase.js';
import { createApp } from '../src/server.js';
import { fixture, knowledgeFolder } from './helpers.js';

async function startApp({ adminKey = 'kunci-admin-uji', staffKey = 'kunci-staf-uji' } = {}) {
  const db = createDatabase();
  const knowledgeBase = createKnowledgeBase({ db });
  knowledgeBase.seedFromFolder(knowledgeFolder);
  await knowledgeBase.whenIdle();
  const server = http.createServer(createApp({ db, knowledgeBase, adminKey, staffKey }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { key, legacyKey, body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (key) headers['x-access-key'] = key;
    if (legacyKey) headers['x-admin-key'] = legacyKey;
    const response = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const isJson = (response.headers.get('content-type') || '').includes('json');
    return { status: response.status, data: isJson ? await response.json() : Buffer.from(await response.arrayBuffer()), headers: response.headers };
  };
  return { call, knowledgeBase, close: () => server.close() };
}
const upload = (name, extra = {}) => ({ fileName: name, contentBase64: fixture(name).toString('base64'), ...extra });

test('TC-53 autentikasi: role ditentukan dari kunci; kunci salah atau kosong menjadi publik', async () => {
  const app = await startApp();
  try {
    assert.equal((await app.call('GET', '/api/me')).data.role, 'publik');
    assert.equal((await app.call('GET', '/api/me', { key: 'salah' })).data.role, 'publik');
    assert.equal((await app.call('GET', '/api/me', { key: 'kunci-staf-uji' })).data.role, 'staf');
    assert.equal((await app.call('GET', '/api/me', { key: 'kunci-admin-uji' })).data.role, 'admin');
    assert.equal((await app.call('GET', '/api/me', { legacyKey: 'kunci-admin-uji' })).data.role, 'admin'); // header lama
  } finally { app.close(); }
});

test('TC-54 pengelolaan dokumen: tanpa kunci 401, kunci staf 401, ADMIN_KEY belum diatur 403', async () => {
  const app = await startApp();
  const noKey = await startApp({ adminKey: '' });
  try {
    assert.equal((await app.call('GET', '/api/admin/documents')).status, 401);
    assert.equal((await app.call('GET', '/api/admin/documents', { key: 'kunci-staf-uji' })).status, 401);
    assert.equal((await app.call('POST', '/api/admin/documents', { body: upload('pedoman-magang-uji.txt') })).status, 401);
    assert.equal((await app.call('DELETE', '/api/admin/documents/1')).status, 401);
    assert.equal((await noKey.call('GET', '/api/admin/documents')).status, 403);
    assert.equal((await app.call('GET', '/api/admin/documents', { key: 'kunci-admin-uji' })).status, 200);
  } finally { app.close(); noKey.close(); }
});

test('TC-55 siklus dokumen lewat API: unggah, status, tanya, ubah akses, ganti, reindex, hapus', async () => {
  const app = await startApp();
  const admin = { key: 'kunci-admin-uji' };
  try {
    const created = await app.call('POST', '/api/admin/documents', { ...admin, body: upload('pedoman-magang-uji.txt', { title: 'Magang API', access: 'staf' }) });
    assert.equal(created.status, 200);
    const id = created.data.document.id;
    await app.knowledgeBase.whenIdle();
    const listed = (await app.call('GET', '/api/admin/documents', admin)).data;
    assert.equal(listed.documents.find((item) => item.id === id).status, 'Indexed');
    // publik tidak melihat / tidak dapat mengunduh dokumen staf, dan tidak mendapat jawabannya
    assert.equal((await app.call('GET', '/api/documents')).data.documents.some((item) => item.id === id), false);
    assert.equal((await app.call('GET', `/api/documents/${id}/file`)).status, 404);
    const ask = (key) => app.call('POST', '/api/chat', { key, body: { message: 'Berapa jam kerja magang pada instansi mitra koordinator magang?', sessionToken: `sesi-${key}` } });
    assert.equal((await ask(undefined)).data.type, 'fallback');
    const staffAnswer = await ask('kunci-staf-uji');
    assert.equal(staffAnswer.data.type, 'answer');
    assert.equal(staffAnswer.data.sources[0].title, 'Magang API');
    assert.equal((await app.call('GET', `/api/documents/${id}/file`, { key: 'kunci-staf-uji' })).status, 200);
    // ubah akses menjadi publik
    await app.call('PUT', `/api/admin/documents/${id}`, { ...admin, body: { access: 'publik' } });
    assert.equal((await ask(undefined)).data.type, 'answer');
    // ganti berkas
    const revised = Buffer.from(fixture('pedoman-magang-uji.txt').toString().replace('400 jam', '250 jam')).toString('base64');
    await app.call('PUT', `/api/admin/documents/${id}`, { ...admin, body: { fileName: 'pedoman-magang-uji.txt', contentBase64: revised } });
    await app.knowledgeBase.whenIdle();
    assert.match((await app.call('POST', '/api/chat', { body: { message: 'Berapa jam kerja magang pada instansi mitra koordinator magang?', sessionToken: 'sesi-baru' } })).data.reply, /250 jam/);
    assert.equal((await app.call('POST', `/api/admin/documents/${id}/reindex`, admin)).status, 200);
    assert.equal((await app.call('GET', `/api/admin/documents/${id}/chunks`, admin)).data.chunks.length > 0, true);
    await app.knowledgeBase.whenIdle();
    // hapus
    assert.equal((await app.call('DELETE', `/api/admin/documents/${id}`, admin)).status, 200);
    assert.equal((await app.call('POST', '/api/chat', { body: { message: 'Berapa jam kerja magang pada instansi mitra koordinator magang?', sessionToken: 'sesi-akhir' } })).data.type, 'fallback');
    assert.equal((await app.call('DELETE', `/api/admin/documents/${id}`, admin)).status, 404);
  } finally { app.close(); }
});

test('TC-56 unggahan tidak valid ditolak: ekstensi, isi palsu, JSON rusak, ID tidak valid', async () => {
  const app = await startApp();
  const admin = { key: 'kunci-admin-uji' };
  try {
    assert.equal((await app.call('POST', '/api/admin/documents', { ...admin, body: { fileName: 'a.exe', contentBase64: 'AAAA' } })).status, 400);
    assert.equal((await app.call('POST', '/api/admin/documents', { ...admin, body: { fileName: 'a.pdf', contentBase64: Buffer.from('bukan pdf').toString('base64') } })).status, 400);
    assert.equal((await app.call('POST', '/api/admin/documents', { ...admin, body: { fileName: 'a.txt' } })).status, 400);
    assert.equal((await app.call('POST', '/api/admin/documents', { ...admin, body: upload('pedoman-magang-uji.txt', { access: 'superuser' }) })).status, 400);
    assert.equal((await app.call('GET', '/api/documents/abc/file')).status, 404);
    assert.equal((await app.call('PUT', '/api/admin/documents/9999', { ...admin, body: { title: 'x' } })).status, 404);
  } finally { app.close(); }
});

test('TC-57 regresi endpoint lama: menu, riwayat, umpan balik, statistik, health tetap bekerja', async () => {
  const app = await startApp();
  try {
    const menu = await app.call('GET', '/api/menu');
    assert.equal(menu.data.categories.length, 10);
    const chat = await app.call('POST', '/api/chat', { body: { message: 'berapa sks minimal untuk lulus sarjana', sessionToken: 'sesi-reg' } });
    assert.equal(chat.data.type, 'answer');
    const history = await app.call('GET', '/api/history?sessionToken=sesi-reg');
    assert.equal(history.data.messages.length, 2);
    assert.ok(history.data.messages[1].sources.length >= 1);
    assert.equal((await app.call('POST', '/api/feedback', { body: { messageId: chat.data.messageId, rating: 'up', sessionToken: 'sesi-reg' } })).status, 200);
    assert.equal((await app.call('GET', '/api/stats')).status, 401);
    assert.equal((await app.call('GET', '/api/stats', { legacyKey: 'kunci-admin-uji' })).status, 200);
    const health = (await app.call('GET', '/api/health')).data;
    assert.equal(health.status, 'ok');
    assert.equal(health.knowledge.indexed, 1);
    assert.equal((await app.call('GET', '/')).status, 200);
  } finally { app.close(); }
});

test('TC-58 statistik tetap terbuka bila ADMIN_KEY tidak diatur (perilaku lama)', async () => {
  const app = await startApp({ adminKey: '' });
  try { assert.equal((await app.call('GET', '/api/stats')).status, 200); } finally { app.close(); }
});
