import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './database.js';
import { processMessageWithLlm } from './services/chatService.js';
import { createLlmClientFromEnv } from './services/llmService.js';
import { getHistory } from './services/historyService.js';
import { submitFeedback } from './services/feedbackService.js';
import { getMenu } from './services/menuService.js';
import { getStats } from './services/statsService.js';
import { createRateLimiter } from './rateLimiter.js';
import { getClientIp } from './clientIp.js';
import { rateLimit } from './config.js';
import { ValidationError, RateLimitError } from './errors.js';

const port = Number(process.env.PORT) || 3000;
const databaseFile = process.env.DB_FILE || ':memory:'; // isi DB_FILE agar riwayat tersimpan permanen
const adminKey = process.env.ADMIN_KEY || ''; // jika diisi, panel statistik meminta kunci ini
const maxBodyBytes = 10_000;
const db = createDatabase(databaseFile);
const isRequestAllowed = createRateLimiter(rateLimit);

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBodyBytes) {
        reject(new ValidationError('Permintaan terlalu besar.'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new ValidationError('Format JSON tidak valid.'));
      }
    });
    request.on('error', reject);
  });
}

function sendError(response, error) {
  if (error instanceof ValidationError) return sendJson(response, 400, { error: error.message });
  if (error instanceof RateLimitError) return sendJson(response, 429, { error: error.message });
  console.error(error);
  return sendJson(response, 500, { error: 'Terjadi kesalahan pada server. Silakan coba lagi.' });
}

function assertRateLimit(request) {
  if (!isRequestAllowed(getClientIp(request))) {
    throw new RateLimitError('Terlalu banyak pesan. Tunggu sebentar lalu coba lagi.');
  }
}

function assertAdmin(request) {
  if (adminKey && request.headers['x-admin-key'] !== adminKey) {
    const error = new Error('unauthorized');
    error.name = 'UnauthorizedError';
    throw error;
  }
}

const llmClient = createLlmClientFromEnv();
if (process.env.LLM_DEBUG === 'true') console.log(`[LLM] ${llmClient ? `aktif, model ${llmClient.model}` : 'nonaktif (LLM_API_KEY kosong)'}`);

// Setiap handler mengembalikan objek JSON; kesalahan ditangani satu tempat (sendError).
const apiRoutes = {
  'POST /api/chat': async (request) => {
    assertRateLimit(request);
    const { message, sessionToken } = await readJsonBody(request);
    return processMessageWithLlm(db, message, sessionToken, llmClient);
  },
  'POST /api/feedback': async (request) => {
    const { messageId, rating, sessionToken } = await readJsonBody(request);
    return submitFeedback(db, messageId, rating, sessionToken);
  },
  'GET /api/history': async (request, url) => ({ messages: getHistory(db, url.searchParams.get('sessionToken')) }),
  'GET /api/menu': async () => getMenu(db),
  'GET /api/stats': async (request) => {
    assertAdmin(request);
    return getStats(db);
  },
  'GET /api/health': async () => ({ status: 'ok', environment: process.env.APP_ENV || 'production', llm: Boolean(llmClient) }),
};

async function handleApi(request, response, handler, url) {
  try {
    sendJson(response, 200, await handler(request, url));
  } catch (error) {
    if (error.name === 'UnauthorizedError') return sendJson(response, 401, { error: 'Kunci admin salah atau belum diisi.' });
    return sendError(response, error);
  }
}

async function handleWidgetRequest(response) {
  const page = await readFile(fileURLToPath(new URL('../public/index.html', import.meta.url)));
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  response.end(page);
}

export function handleRequest(request, response) {
  const url = new URL(request.url, 'http://localhost');
  const handler = apiRoutes[`${request.method} ${url.pathname}`];
  if (handler) return handleApi(request, response, handler, url);
  if (request.method === 'GET' && url.pathname === '/') {
    return handleWidgetRequest(response).catch(() => sendJson(response, 500, { error: 'Widget tidak tersedia.' }));
  }
  return sendJson(response, 404, { error: 'Tidak ditemukan.' });
}

// Di Vercel, fungsi serverless (api/index.js) memanggil handleRequest sendiri, jadi server tidak perlu listen.
if (!process.env.VERCEL) {
  const server = http.createServer(handleRequest);
  server.listen(port, '0.0.0.0', () => console.log(`Chatbot berjalan di http://localhost:${port}`));
}
