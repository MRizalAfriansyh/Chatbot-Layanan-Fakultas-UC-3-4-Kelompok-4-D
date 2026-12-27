import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './database.js';
import { processMessage } from './services/chatService.js';
import { createLlmClientFromEnv } from './services/llmService.js';
import { createEmbedderFromEnv } from './knowledge/embeddingService.js';
import { createKnowledgeBase } from './knowledge/knowledgeBase.js';
import { resolveRole } from './security/accessControl.js';
import { getHistory } from './services/historyService.js';
import { submitFeedback } from './services/feedbackService.js';
import { getMenu } from './services/menuService.js';
import { getStats } from './services/statsService.js';
import { createRateLimiter } from './rateLimiter.js';
import { getClientIp } from './clientIp.js';
import { rateLimit } from './config.js';
import { ValidationError, RateLimitError, NotFoundError } from './errors.js';

const chatBodyLimit = 10_000;
const uploadBodyLimit = 15 * 1024 * 1024; // berkas maksimal 10 MB setelah base64
const knowledgeFolder = fileURLToPath(new URL('../knowledge', import.meta.url));
const contentTypes = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8' };

function unauthorized(message) {
  const error = new Error(message);
  error.name = 'UnauthorizedError';
  return error;
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request, limit = chatBodyLimit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new ValidationError('Permintaan terlalu besar.')); request.destroy(); return; }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new ValidationError('Format JSON tidak valid.')); }
    });
    request.on('error', reject);
  });
}

function sendError(response, error) {
  if (error instanceof ValidationError) return sendJson(response, 400, { error: error.message });
  if (error instanceof NotFoundError) return sendJson(response, 404, { error: error.message });
  if (error instanceof RateLimitError) return sendJson(response, 429, { error: error.message });
  console.error(error);
  return sendJson(response, 500, { error: 'Terjadi kesalahan pada server. Silakan coba lagi.' });
}

function decodeUpload(body) {
  if (typeof body.fileName !== 'string' || typeof body.contentBase64 !== 'string' || !body.contentBase64) throw new ValidationError('fileName dan contentBase64 wajib diisi.');
  return { fileName: body.fileName, buffer: Buffer.from(body.contentBase64, 'base64') };
}

function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('ID dokumen tidak valid.');
  return id;
}

// Membangun aplikasi dari dependensi yang diberikan (dipakai server nyata dan pengujian).
export function createApp({ db, knowledgeBase, llm = null, adminKey = '', staffKey = '', environment = process.env.APP_ENV || 'production' }) {
  const isChatAllowed = createRateLimiter(rateLimit);
  const isAdminAllowed = createRateLimiter({ maxRequests: 240, windowMs: 60_000 });
  const keys = { adminKey, staffKey };
  const roleOf = (request) => resolveRole(request.headers, keys);

  const assertRate = (request, limiter = isChatAllowed) => {
    if (!limiter(getClientIp(request))) throw new RateLimitError('Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.');
  };
  const assertManager = (request) => {
    if (!adminKey) { const error = new Error('Pengelolaan dokumen dinonaktifkan karena ADMIN_KEY belum diatur di server.'); error.name = 'ForbiddenError'; throw error; }
    assertRate(request, isAdminAllowed);
    if (roleOf(request) !== 'admin') throw unauthorized('Kunci admin salah atau belum diisi.');
  };

  // Setiap handler mengembalikan objek JSON, atau { raw: { type, data, name } } untuk berkas.
  const routes = [
    ['POST', /^\/api\/chat$/, async (request) => {
      assertRate(request);
      const { message, sessionToken } = await readJsonBody(request);
      return processMessage(db, message, sessionToken, { knowledgeBase, llm, role: roleOf(request) });
    }],
    ['POST', /^\/api\/feedback$/, async (request) => {
      const { messageId, rating, sessionToken } = await readJsonBody(request);
      return submitFeedback(db, messageId, rating, sessionToken);
    }],
    ['GET', /^\/api\/history$/, async (request, url) => ({ messages: getHistory(db, url.searchParams.get('sessionToken')) })],
    ['GET', /^\/api\/menu$/, async () => getMenu(db)],
    ['GET', /^\/api\/stats$/, async (request) => {
      if (adminKey && roleOf(request) !== 'admin') throw unauthorized('Kunci admin salah atau belum diisi.');
      return getStats(db);
    }],
    ['GET', /^\/api\/health$/, async () => ({ status: 'ok', environment, llm: Boolean(llm), knowledge: knowledgeBase.summary() })],
    ['GET', /^\/api\/me$/, async (request) => ({ role: roleOf(request), canManageDocuments: Boolean(adminKey) && roleOf(request) === 'admin' })],
    ['GET', /^\/api\/documents$/, async (request) => ({ documents: knowledgeBase.list(roleOf(request)) })],
    ['GET', /^\/api\/documents\/(\d+)\/file$/, async (request, url, [id]) => {
      const file = knowledgeBase.getFile(parseId(id), roleOf(request));
      return { raw: { type: contentTypes[file.type], data: file.data, name: file.fileName } };
    }],
    ['GET', /^\/api\/admin\/documents$/, async (request) => { assertManager(request); return { documents: knowledgeBase.list('admin'), summary: knowledgeBase.summary() }; }],
    ['POST', /^\/api\/admin\/documents$/, async (request) => {
      assertManager(request);
      const body = await readJsonBody(request, uploadBodyLimit);
      return { document: knowledgeBase.addDocument({ ...decodeUpload(body), title: body.title, access: body.access ?? 'publik' }) };
    }],
    ['POST', /^\/api\/admin\/documents\/reindex-all$/, async (request) => { assertManager(request); return { queued: knowledgeBase.reindexAll() }; }],
    ['PUT', /^\/api\/admin\/documents\/(\d+)$/, async (request, url, [id]) => {
      assertManager(request);
      const body = await readJsonBody(request, uploadBodyLimit);
      const documentId = parseId(id);
      if (body.contentBase64) {
        const upload = decodeUpload(body);
        const document = knowledgeBase.replaceFile(documentId, { ...upload, title: body.title });
        return { document: body.access !== undefined ? knowledgeBase.updateMetadata(documentId, { access: body.access }) : document };
      }
      return { document: knowledgeBase.updateMetadata(documentId, { title: body.title, access: body.access }) };
    }],
    ['DELETE', /^\/api\/admin\/documents\/(\d+)$/, async (request, url, [id]) => { assertManager(request); knowledgeBase.remove(parseId(id)); return { deleted: true }; }],
    ['POST', /^\/api\/admin\/documents\/(\d+)\/reindex$/, async (request, url, [id]) => { assertManager(request); return { document: knowledgeBase.reindex(parseId(id)) }; }],
    ['GET', /^\/api\/admin\/documents\/(\d+)\/chunks$/, async (request, url, [id]) => { assertManager(request); return { chunks: knowledgeBase.chunks(parseId(id)) }; }],
  ];

  async function handleApi(request, response, handler, url, params) {
    try {
      const result = await handler(request, url, params);
      if (result?.raw) {
        const safeName = encodeURIComponent(result.raw.name);
        response.writeHead(200, {
          'Content-Type': result.raw.type, 'Content-Disposition': `inline; filename*=UTF-8''${safeName}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
        });
        return response.end(result.raw.data);
      }
      return sendJson(response, 200, result);
    } catch (error) {
      if (error.name === 'UnauthorizedError') return sendJson(response, 401, { error: error.message });
      if (error.name === 'ForbiddenError') return sendJson(response, 403, { error: error.message });
      return sendError(response, error);
    }
  }

  async function handleWidgetRequest(response) {
    const page = await readFile(fileURLToPath(new URL('../public/index.html', import.meta.url)));
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    response.end(page);
  }

  return function handleRequest(request, response) {
    const url = new URL(request.url, 'http://localhost');
    for (const [method, pattern, handler] of routes) {
      if (request.method !== method) continue;
      const match = pattern.exec(url.pathname);
      if (match) return handleApi(request, response, handler, url, match.slice(1));
    }
    if (request.method === 'GET' && url.pathname === '/') {
      return handleWidgetRequest(response).catch(() => sendJson(response, 500, { error: 'Widget tidak tersedia.' }));
    }
    return sendJson(response, 404, { error: 'Tidak ditemukan.' });
  };
}

// Basis data berkas secara bawaan agar dokumen unggahan dan riwayat tetap ada setelah server dimulai ulang.
function openDatabase() {
  const requested = process.env.DB_FILE || (process.env.VERCEL ? ':memory:' : 'data/chatbot.db');
  try {
    if (requested !== ':memory:') mkdirSync(dirname(requested), { recursive: true });
    return createDatabase(requested);
  } catch (error) {
    console.error(`[DB] tidak dapat membuka ${requested} (${error.message}); memakai basis data memori (data hilang saat server berhenti).`);
    return createDatabase(':memory:');
  }
}

function createDefaultApp() {
  const db = openDatabase();
  const llm = createLlmClientFromEnv();
  const embedder = createEmbedderFromEnv();
  const knowledgeBase = createKnowledgeBase({ db, embedder, onLog: (line) => console.log(line) });
  knowledgeBase.seedFromFolder(knowledgeFolder);
  knowledgeBase.resumeUnfinished();
  if (process.env.LLM_DEBUG === 'true') console.log(`[LLM] ${llm ? `aktif, model ${llm.model}; embedding ${embedder.model}` : 'nonaktif (LLM_API_KEY kosong)'}`);
  return createApp({ db, knowledgeBase, llm, adminKey: process.env.ADMIN_KEY || '', staffKey: process.env.STAFF_KEY || '' });
}

// Aplikasi bawaan dibuat saat permintaan pertama (atau saat server dijalankan), bukan saat modul diimpor.
let defaultApp = null;
export function handleRequest(request, response) {
  defaultApp ??= createDefaultApp();
  return defaultApp(request, response);
}

export const isMainModule = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

// Di Vercel, fungsi serverless (api/index.js) memanggil handleRequest sendiri, jadi server tidak perlu listen.
// Server selalu listen kecuali di Vercel (serverless) atau saat dimuat oleh pengujian node:test.
// Pemeriksaan isMainModule saja tidak cukup: pada hosting dengan loader (mis. Passenger di cPanel), berkas ini dimuat bukan sebagai modul utama.
const isTestRun = Boolean(process.env.NODE_TEST_CONTEXT);
if (!process.env.VERCEL && !isTestRun) {
  defaultApp ??= createDefaultApp();
  const port = Number(process.env.PORT) || 3000;
  http.createServer(defaultApp).listen(port, '0.0.0.0', () => console.log(`Chatbot berjalan di http://localhost:${port}`));
}
