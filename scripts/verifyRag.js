// Verifikasi RAG dengan Gemini ASLI (butuh internet dan LLM_API_KEY). Jalankan: npm run kb:verify
// Memakai basis data memori, SK Rektor asli, dan berkas uji di test/fixtures. Tidak ada data yang disimpan.
import { createDatabase } from '../src/database.js';
import { createKnowledgeBase } from '../src/knowledge/knowledgeBase.js';
import { createEmbedderFromEnv } from '../src/knowledge/embeddingService.js';
import { createLlmClientFromEnv } from '../src/services/llmService.js';
import { processMessage } from '../src/services/chatService.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const llm = createLlmClientFromEnv();
const embedder = createEmbedderFromEnv();
if (!llm || !embedder) { console.error('LLM_API_KEY belum diisi. Isi dahulu: $env:LLM_API_KEY="..." (PowerShell).'); process.exit(1); }

const db = createDatabase(':memory:');
const kb = createKnowledgeBase({ db, embedder, onLog: console.log });
kb.seedFromFolder(fileURLToPath(new URL('../knowledge', import.meta.url)));
for (const name of ['pedoman-skripsi-uji.docx', 'panduan-beasiswa-uji.pdf', 'pedoman-magang-uji.txt']) {
  kb.addDocument({ fileName: name, buffer: readFileSync(fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url))) });
}
await kb.whenIdle();
console.log('\nStatus dokumen:');
kb.list('admin').forEach((doc) => console.log(` - ${doc.title}: ${doc.status}, mode ${doc.indexMode}, ${doc.chunks} potongan${doc.error ? `, galat: ${doc.error}` : ''}`));

const questions = [
  ['u1', 'Berapa maksimal cuti akademik yang boleh diambil selama masa studi?'],
  ['u1', 'Apa syarat pengajuannya?'],
  ['u2', 'Kalau mau lulus, minimal berapa SKS yang harus ditempuh?'],
  ['u3', 'Kapan pendaftaran beasiswa dibuka dan apa berkas yang dibutuhkan?'],
  ['u4', 'Berapa kali bimbingan skripsi minimal dan berapa jam magang yang diwajibkan?'],
  ['u5', 'Berapa biaya parkir kendaraan di kampus?'],
];
let failures = 0;
for (const [session, question] of questions) {
  const result = await processMessage(db, question, session, { knowledgeBase: kb, llm, role: 'admin' });
  console.log(`\nT: ${question}\nJ [${result.type}/${result.generation}/${result.retrievalMode}]: ${result.reply}`);
  result.sources.forEach((source) => console.log(`   Referensi: ${source.title} — ${source.detail}`));
  if (result.generation === 'ekstraktif') failures += 1;
}
console.log(failures ? `\nPERINGATAN: ${failures} jawaban memakai mode ekstraktif (LLM tidak merespons). Jalankan dengan LLM_DEBUG=true untuk melihat penyebabnya.` : '\nSelesai: seluruh jawaban dihasilkan LLM dari dokumen.');
