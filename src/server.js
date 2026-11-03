import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './database.js';
import { processMessage } from './services/chatService.js';
import { ValidationError } from './errors.js';

const port = Number(process.env.PORT) || 3000;
const maxBodyBytes = 10_000;
const db = createDatabase();

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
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

async function handleChatRequest(request, response) {
  try {
    const { message, sessionToken } = await readJsonBody(request);
    sendJson(response, 200, processMessage(db, message, sessionToken));
  } catch (error) {
    if (error instanceof ValidationError) {
      sendJson(response, 400, { error: error.message });
      return;
    }
    console.error(error);
    sendJson(response, 500, { error: 'Terjadi kesalahan pada server. Silakan coba lagi.' });
  }
}

async function handleWidgetRequest(response) {
  const page = await readFile(fileURLToPath(new URL('../public/index.html', import.meta.url)));
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(page);
}

const server = http.createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/api/chat') return handleChatRequest(request, response);
  if (request.method === 'GET' && request.url === '/') return handleWidgetRequest(response).catch(() => sendJson(response, 500, { error: 'Widget tidak tersedia.' }));
  sendJson(response, 404, { error: 'Tidak ditemukan.' });
});

server.listen(port, () => console.log(`Chatbot berjalan di http://localhost:${port}`));
