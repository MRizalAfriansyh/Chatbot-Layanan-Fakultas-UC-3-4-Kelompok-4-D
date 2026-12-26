// Knowledge base: pengelolaan dokumen, pipeline ingest (ekstraksi -> chunking -> embedding -> indeks), dan pencarian hibrida.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractDocument, detectType } from './textExtractor.js';
import { chunkUnits } from './chunker.js';
import { tokenizeForIndex } from './tokenizer.js';
import { buildLexicalIndex } from './lexicalIndex.js';
import { dotProduct, vectorToBuffer, bufferToVector } from './vectors.js';
import { allowedAccessLevels, canAccess, isValidRole } from '../security/accessControl.js';
import { ValidationError, NotFoundError } from '../errors.js';

export const documentStatuses = Object.freeze({ pending: 'Pending', processing: 'Processing', indexed: 'Indexed', failed: 'Failed' });
const maxFileBytes = 10 * 1024 * 1024;
const rrfK = 60;
const now = () => new Date().toISOString();

const listColumns = `id, judul, nama_berkas, tipe, ukuran, akses, status, mode_indeks, jumlah_halaman, jumlah_chunk,
  galat, catatan, versi, dibuat_at, diperbarui_at, diindeks_at, (sumber_seed IS NOT NULL) AS awal`;

function toDocument(row) {
  return {
    id: row.id, title: row.judul, fileName: row.nama_berkas, type: row.tipe, size: row.ukuran, access: row.akses,
    status: row.status, indexMode: row.mode_indeks, pages: row.jumlah_halaman, chunks: row.jumlah_chunk,
    error: row.galat, note: row.catatan, version: row.versi, createdAt: row.dibuat_at, updatedAt: row.diperbarui_at,
    indexedAt: row.diindeks_at, initial: Boolean(row.awal),
  };
}

export function titleFromFileName(fileName) {
  return String(fileName).replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Dokumen';
}

export function createKnowledgeBase({ db, embedder = null, onLog = () => {} }) {
  let version = 0; // naik setiap indeks berubah; cache dibuang
  let cache = new Map();
  let queue = Promise.resolve();
  let pendingJobs = 0;

  function invalidate() { version += 1; cache = new Map(); }

  // ---------- Ingest ----------
  function setStatus(id, status, extra = {}) {
    db.prepare('UPDATE kb_dokumen SET status = ?, galat = ?, diperbarui_at = ? WHERE id = ?')
      .run(status, extra.error ?? null, now(), id);
  }

  async function ingest(id) {
    const row = db.prepare('SELECT id, nama_berkas, berkas FROM kb_dokumen WHERE id = ?').get(id);
    if (!row) return;
    setStatus(id, documentStatuses.processing);
    invalidate();
    try {
      const extracted = await extractDocument(row.nama_berkas, Buffer.from(row.berkas));
      const chunks = chunkUnits(extracted.units);
      if (chunks.length === 0) throw new Error('Dokumen tidak menghasilkan potongan teks yang dapat diindeks.');
      let vectors = null;
      let mode = 'leksikal';
      let note = null;
      if (embedder) {
        try {
          vectors = await embedder.embedDocuments(chunks.map((chunk) => chunk.text));
          mode = 'hybrid';
        } catch (error) {
          note = `Embedding gagal (${error.message}); dokumen diindeks secara leksikal saja. Gunakan Reindex setelah layanan embedding pulih.`;
          onLog(`[KB] ${note}`);
        }
      } else note = 'Embedding tidak aktif (LLM_API_KEY kosong); dokumen diindeks secara leksikal.';
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM kb_chunk WHERE dokumen_id = ?').run(id);
        const insert = db.prepare(
          'INSERT INTO kb_chunk (dokumen_id, urutan, halaman, halaman_akhir, bagian, teks, tokens, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        );
        chunks.forEach((chunk, index) => {
          const tokens = tokenizeForIndex(`${chunk.section} ${chunk.text}`).join(' ');
          insert.run(id, index, chunk.page, chunk.pageEnd, chunk.section || null, chunk.text, tokens, vectors ? vectorToBuffer(vectors[index]) : null);
        });
        db.prepare(
          `UPDATE kb_dokumen SET status = 'Indexed', galat = NULL, catatan = ?, mode_indeks = ?, jumlah_halaman = ?, jumlah_chunk = ?,
           diindeks_at = ?, diperbarui_at = ? WHERE id = ?`,
        ).run(note, mode, extracted.pageCount, chunks.length, now(), now(), id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      db.prepare('DELETE FROM kb_chunk WHERE dokumen_id = ?').run(id);
      db.prepare("UPDATE kb_dokumen SET status = 'Failed', galat = ?, jumlah_chunk = 0, diperbarui_at = ? WHERE id = ?")
        .run(String(error.message).slice(0, 400), now(), id);
      onLog(`[KB] dokumen ${id} gagal: ${error.message}`);
    } finally {
      invalidate();
    }
  }

  function enqueue(id) {
    pendingJobs += 1;
    queue = queue.then(() => ingest(id)).catch(() => {}).finally(() => { pendingJobs -= 1; });
  }

  // ---------- Operasi dokumen ----------
  function validateFile(fileName, buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new ValidationError('Berkas kosong.');
    if (buffer.length > maxFileBytes) throw new ValidationError('Ukuran berkas melebihi 10 MB.');
    try { return detectType(fileName, buffer); } catch (error) { throw new ValidationError(error.message); }
  }

  function validateAccess(access) {
    if (!isValidRole(access)) throw new ValidationError('Hak akses harus publik, staf, atau admin.');
    return access;
  }

  function hashOf(buffer) { return createHash('sha256').update(buffer).digest('hex'); }

  function insertDocument({ fileName, buffer, title, access = 'publik', seedKey = null }) {
    const type = validateFile(fileName, buffer);
    const hash = hashOf(buffer);
    const duplicate = db.prepare('SELECT id, judul FROM kb_dokumen WHERE hash = ?').get(hash);
    if (duplicate) throw new ValidationError(`Dokumen yang sama sudah ada (${duplicate.judul}).`);
    const cleanTitle = String(title || '').trim().slice(0, 150) || titleFromFileName(fileName);
    const result = db.prepare(
      `INSERT INTO kb_dokumen (judul, nama_berkas, tipe, ukuran, hash, akses, status, sumber_seed, dibuat_at, diperbarui_at, berkas)
       VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?)`,
    ).run(cleanTitle, String(fileName).slice(0, 200), type, buffer.length, hash, validateAccess(access), seedKey, now(), now(), buffer);
    const id = Number(result.lastInsertRowid);
    enqueue(id);
    return id;
  }

  function mustFind(id) {
    const row = db.prepare(`SELECT ${listColumns} FROM kb_dokumen WHERE id = ?`).get(id);
    if (!row) throw new NotFoundError('Dokumen tidak ditemukan.');
    return row;
  }

  const api = {
    addDocument(input) { return toDocument(mustFind(insertDocument(input))); },

    // Mengganti isi berkas (dokumen diubah): versi naik, status kembali Pending, chunk lama tetap sampai indeks baru siap? Tidak: dibuang agar tidak dipakai.
    replaceFile(id, { fileName, buffer, title }) {
      const current = mustFind(id);
      const type = validateFile(fileName, buffer);
      const hash = hashOf(buffer);
      const duplicate = db.prepare('SELECT id, judul FROM kb_dokumen WHERE hash = ? AND id <> ?').get(hash, id);
      if (duplicate) throw new ValidationError(`Dokumen yang sama sudah ada (${duplicate.judul}).`);
      db.prepare('DELETE FROM kb_chunk WHERE dokumen_id = ?').run(id);
      db.prepare(
        `UPDATE kb_dokumen SET nama_berkas = ?, tipe = ?, ukuran = ?, hash = ?, berkas = ?, judul = ?, versi = versi + 1, status = 'Pending',
         galat = NULL, jumlah_chunk = 0, sumber_seed = NULL, diperbarui_at = ? WHERE id = ?`,
      ).run(String(fileName).slice(0, 200), type, buffer.length, hash, buffer, String(title || '').trim().slice(0, 150) || current.judul, now(), id);
      invalidate();
      enqueue(id);
      return toDocument(mustFind(id));
    },

    updateMetadata(id, { title, access }) {
      mustFind(id);
      if (title !== undefined) {
        const clean = String(title).trim().slice(0, 150);
        if (!clean) throw new ValidationError('Judul tidak boleh kosong.');
        db.prepare('UPDATE kb_dokumen SET judul = ?, diperbarui_at = ? WHERE id = ?').run(clean, now(), id);
      }
      if (access !== undefined) db.prepare('UPDATE kb_dokumen SET akses = ?, diperbarui_at = ? WHERE id = ?').run(validateAccess(access), now(), id);
      invalidate();
      return toDocument(mustFind(id));
    },

    reindex(id) {
      mustFind(id);
      db.prepare("UPDATE kb_dokumen SET status = 'Pending', galat = NULL, diperbarui_at = ? WHERE id = ?").run(now(), id);
      invalidate();
      enqueue(id);
      return toDocument(mustFind(id));
    },

    reindexAll() {
      const ids = db.prepare('SELECT id FROM kb_dokumen ORDER BY id').all().map((row) => row.id);
      ids.forEach((id) => api.reindex(id));
      return ids.length;
    },

    // Menghapus dokumen beserta seluruh chunk; segera tidak dipakai lagi sebagai sumber jawaban.
    remove(id) {
      mustFind(id);
      db.prepare('DELETE FROM kb_dokumen WHERE id = ?').run(id);
      invalidate();
    },

    list(role = 'publik') {
      const levels = allowedAccessLevels(role);
      const rows = db.prepare(`SELECT ${listColumns} FROM kb_dokumen WHERE akses IN (${levels.map(() => '?').join(',')}) ORDER BY id`).all(...levels);
      return rows.map((row) => {
        const item = toDocument(row);
        if (role === 'admin') return item;
        // Non-admin hanya melihat dokumen siap pakai dan tanpa rincian internal.
        return item.status === documentStatuses.indexed
          ? { id: item.id, title: item.title, fileName: item.fileName, type: item.type, access: item.access, status: item.status, pages: item.pages, updatedAt: item.updatedAt }
          : null;
      }).filter(Boolean);
    },

    getFile(id, role) {
      const row = db.prepare('SELECT judul, nama_berkas, tipe, akses, status, berkas FROM kb_dokumen WHERE id = ?').get(id);
      if (!row || !canAccess(role, row.akses) || (role !== 'admin' && row.status !== 'Indexed')) throw new NotFoundError('Dokumen tidak ditemukan.');
      return { title: row.judul, fileName: row.nama_berkas, type: row.tipe, data: Buffer.from(row.berkas) };
    },

    chunks(id) {
      mustFind(id);
      return db.prepare('SELECT urutan AS ordinal, halaman AS page, bagian AS section, teks AS text, (embedding IS NOT NULL) AS embedded FROM kb_chunk WHERE dokumen_id = ? ORDER BY urutan').all(id)
        .map((row) => ({ ...row, embedded: Boolean(row.embedded) }));
    },

    summary() {
      const row = db.prepare(
        `SELECT COUNT(*) AS documents, COALESCE(SUM(status = 'Indexed'), 0) AS indexed, COALESCE(SUM(status = 'Failed'), 0) AS failed,
         COALESCE(SUM(jumlah_chunk), 0) AS chunks FROM kb_dokumen`,
      ).get();
      return { documents: row.documents, indexed: row.indexed, failed: row.failed, chunks: row.chunks, embedding: embedder ? embedder.model : null };
    },

    whenIdle() { return queue.then(() => (pendingJobs > 0 ? api.whenIdle() : undefined)); },

    // Dokumen awal dari folder: dimasukkan sekali per isi berkas; yang dihapus admin tidak dimasukkan lagi selama isinya tidak berubah.
    seedFromFolder(folder, access = 'publik') {
      let files = [];
      try { files = readdirSync(folder).filter((name) => /\.(md|txt|pdf|docx)$/i.test(name)).sort(); } catch { return 0; }
      let added = 0;
      for (const name of files) {
        const buffer = readFileSync(join(folder, name));
        const hash = hashOf(buffer);
        const key = `${name}:${hash}`;
        const marker = db.prepare("SELECT nilai FROM kb_meta WHERE kunci = ?").get(`seed:${name}`);
        if (marker?.nilai === hash) continue;
        if (db.prepare('SELECT id FROM kb_dokumen WHERE hash = ?').get(hash)) {
          db.prepare('INSERT INTO kb_meta (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai').run(`seed:${name}`, hash);
          continue;
        }
        try {
          insertDocument({ fileName: name, buffer, title: seedTitle(name), access, seedKey: key });
          db.prepare('INSERT INTO kb_meta (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai').run(`seed:${name}`, hash);
          added += 1;
        } catch (error) { onLog(`[KB] seed ${name} dilewati: ${error.message}`); }
      }
      return added;
    },

    // Dokumen yang tertunda saat server mati dilanjutkan.
    resumeUnfinished() {
      const rows = db.prepare("SELECT id FROM kb_dokumen WHERE status IN ('Pending', 'Processing') ORDER BY id").all();
      rows.forEach((row) => enqueue(row.id));
      return rows.length;
    },

    // ---------- Pencarian ----------
    loadIndex(role) {
      if (cache.has(role)) return cache.get(role);
      const levels = allowedAccessLevels(role);
      const rows = db.prepare(
        `SELECT c.id, c.dokumen_id AS documentId, c.urutan AS ordinal, c.halaman AS page, c.halaman_akhir AS pageEnd, c.bagian AS section,
                c.teks AS text, c.tokens, c.embedding, d.judul AS title, d.tipe AS type, d.versi AS version
         FROM kb_chunk c JOIN kb_dokumen d ON d.id = c.dokumen_id
         WHERE d.status = 'Indexed' AND d.akses IN (${levels.map(() => '?').join(',')}) ORDER BY c.id`,
      ).all(...levels);
      const chunks = rows.map((row) => ({
        id: row.id, documentId: row.documentId, ordinal: row.ordinal, page: row.page, pageEnd: row.pageEnd, section: row.section,
        text: row.text, title: row.title, type: row.type, version: row.version,
        tokens: row.tokens ? row.tokens.split(' ') : [],
        vector: row.embedding ? bufferToVector(row.embedding) : null,
      }));
      const entry = { chunks, byId: new Map(chunks.map((chunk) => [chunk.id, chunk])), lexical: buildLexicalIndex(chunks.map((chunk) => ({ id: chunk.id, tokens: chunk.tokens }))) };
      cache.set(role, entry);
      return entry;
    },

    // Mengembalikan { candidates: [{chunk, lexicalScore, coverage, cosine, score}], mode, queryTokens }, terurut menurun.
    async search(query, { role = 'publik', limit = 6 } = {}) {
      const index = api.loadIndex(role);
      if (index.chunks.length === 0) return { candidates: [], mode: 'kosong', queryTokens: [] };
      const queryTokens = index.lexical.prepareQuery(query);
      const lexicalHits = index.lexical.search(queryTokens, 30);
      const lexicalRank = new Map(lexicalHits.map((hit, position) => [hit.id, position + 1]));

      let queryVector = null;
      if (embedder && index.chunks.some((chunk) => chunk.vector)) {
        try { queryVector = await embedder.embedQuery(query); } catch (error) { onLog(`[KB] embedding pertanyaan gagal: ${error.message}`); }
      }
      const cosineById = new Map();
      const vectorRank = new Map();
      if (queryVector) {
        index.chunks.filter((chunk) => chunk.vector && chunk.vector.length === queryVector.length)
          .map((chunk) => ({ id: chunk.id, cosine: dotProduct(queryVector, chunk.vector) }))
          .sort((first, second) => second.cosine - first.cosine)
          .forEach((item, position) => { cosineById.set(item.id, item.cosine); if (position < 30) vectorRank.set(item.id, position + 1); });
      }
      const ids = new Set([...lexicalRank.keys(), ...vectorRank.keys()]);
      const candidates = [...ids].map((id) => {
        const lexicalPart = lexicalRank.has(id) ? 1 / (rrfK + lexicalRank.get(id)) : 0;
        const vectorPart = vectorRank.has(id) ? 1 / (rrfK + vectorRank.get(id)) : 0;
        return {
          chunk: index.byId.get(id),
          lexicalScore: lexicalHits.find((hit) => hit.id === id)?.score ?? 0,
          coverage: index.lexical.coverage(queryTokens, id),
          cosine: cosineById.get(id) ?? null,
          score: lexicalPart + vectorPart,
        };
      }).sort((first, second) => second.score - first.score).slice(0, limit);
      return { candidates, mode: queryVector ? 'hybrid' : 'leksikal', queryTokens };
    },
  };
  return api;
}

function seedTitle(name) {
  if (/1617/.test(name)) return 'SK Rektor No. 1617 Tahun 2024 tentang Pedoman Akademik Program Sarjana';
  return titleFromFileName(name);
}
