// Ekstraksi teks PDF, DOCX, TXT, dan Markdown menjadi daftar "unit" terurut:
// { page: number|null, level: number|null, text } — level terisi bila unit adalah judul bagian.
import { readZipEntries } from './zipReader.js';

export const supportedTypes = Object.freeze(['pdf', 'docx', 'txt', 'md']);

export function detectType(fileName, buffer) {
  const extension = String(fileName).toLowerCase().split('.').pop();
  if (!supportedTypes.includes(extension)) throw new Error('Format berkas tidak didukung. Gunakan PDF, DOCX, TXT, atau MD.');
  const head = buffer.subarray(0, 5).toString('latin1');
  if (extension === 'pdf' && !head.startsWith('%PDF')) throw new Error('Isi berkas bukan PDF yang valid.');
  if (extension === 'docx' && !head.startsWith('PK')) throw new Error('Isi berkas bukan DOCX yang valid.');
  return extension;
}

const chapterPattern = /\bBAB\s*[IVXLC]+\b/i;

function decodeEntities(text) {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

// ---------- TXT / Markdown ----------
export function extractPlainText(text) {
  const units = [];
  let paragraph = [];
  const flush = () => {
    const joined = paragraph.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) units.push({ page: null, level: null, text: joined });
    paragraph = [];
  };
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) { flush(); continue; }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const title = heading[1].replace(/\s+/g, ' ').trim().replace(/^[A-Za-z]\s+(?=[A-Z])/, '');
      if (title) units.push({ page: null, level: chapterPattern.test(title) ? 1 : 2, text: title });
      continue;
    }
    if (/^\|?\s*-{3,}/.test(line)) continue; // pemisah tabel Markdown
    paragraph.push(line.replace(/^[-*]\s+/, '- '));
  }
  flush();
  return units;
}

// ---------- DOCX ----------
function paragraphText(xml) {
  let text = '';
  const tokens = xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g);
  for (const token of tokens) text += token[1] !== undefined ? decodeEntities(token[1]) : token[0].startsWith('<w:tab') ? '\t' : ' ';
  return text.replace(/\s+/g, ' ').trim();
}

function headingLevel(paragraphXml) {
  const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(paragraphXml)?.[1] || '';
  const match = /^(?:heading|judul)\s*(\d)$/i.exec(style) || /^title$/i.exec(style);
  if (!match) return null;
  return match[1] ? Math.min(Number(match[1]), 6) : 1;
}

export function extractDocx(buffer) {
  const zip = readZipEntries(buffer);
  const documentXml = zip.read('word/document.xml');
  if (!documentXml) throw new Error('Struktur DOCX tidak valid (word/document.xml tidak ditemukan).');
  const xml = documentXml.toString('utf8');
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const units = [];
  let page = 1;
  // Paragraf dan baris tabel diproses berurutan; sel dalam satu baris digabung dengan " | ".
  const blocks = body.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>|<w:p[\s>][\s\S]*?<\/w:p>/g);
  for (const block of blocks) {
    const chunk = block[0];
    if (/<w:lastRenderedPageBreak\s*\/>|<w:br\s+w:type="page"\s*\/>/.test(chunk)) page += (chunk.match(/<w:lastRenderedPageBreak\s*\/>|<w:br\s+w:type="page"\s*\/>/g) || []).length;
    if (chunk.startsWith('<w:tr')) {
      const cells = [...chunk.matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)].map((cell) => paragraphText(cell[0])).filter(Boolean);
      if (cells.length) units.push({ page, level: null, text: cells.join(' | ') });
      continue;
    }
    if (chunk.includes('<w:tc')) continue;
    const text = paragraphText(chunk);
    if (!text) continue;
    const level = headingLevel(chunk) ?? (chapterPattern.test(text) && text.length < 80 ? 1 : null);
    units.push({ page, level, text });
  }
  // Paragraf di dalam sel sudah ikut baris tabel; hindari duplikasi dengan menyaring unit yang identik beruntun.
  return units.filter((unit, index) => index === 0 || unit.text !== units[index - 1].text);
}

// ---------- PDF ----------
export async function extractPdf(buffer) {
  let unpdf;
  try {
    unpdf = await import('unpdf');
  } catch {
    throw new Error('Pustaka pembaca PDF (unpdf) belum terpasang di server. Jalankan "npm install" lalu proses ulang dokumen.');
  }
  const pdf = await unpdf.getDocumentProxy(new Uint8Array(buffer));
  const { text } = await unpdf.extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [String(text)];
  const units = [];
  pages.forEach((pageText, index) => {
    const lines = String(pageText).split(/\r?\n/);
    let paragraph = [];
    const flush = () => {
      const joined = paragraph.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) units.push({ page: index + 1, level: null, text: joined });
      paragraph = [];
    };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { flush(); continue; }
      if (chapterPattern.test(line) && line.length < 80) { flush(); units.push({ page: index + 1, level: 1, text: line }); continue; }
      if (/^\d+\.\s+[A-Z][^.]{2,70}$/.test(line)) { flush(); units.push({ page: index + 1, level: 2, text: line }); continue; }
      paragraph.push(line);
    }
    flush();
  });
  return { units, pageCount: pages.length };
}

// Mengembalikan { units, pageCount|null }. Melempar Error berpesan jelas bila gagal / tanpa teks.
export async function extractDocument(fileName, buffer) {
  const type = detectType(fileName, buffer);
  let result;
  if (type === 'pdf') result = await extractPdf(buffer);
  else if (type === 'docx') {
    const units = extractDocx(buffer);
    result = { units, pageCount: units.length ? Math.max(...units.map((unit) => unit.page)) : 0 };
  } else result = { units: extractPlainText(buffer.toString('utf8')), pageCount: null };
  if (!result.units.some((unit) => unit.level === null)) {
    throw new Error('Tidak ada teks yang dapat dibaca dari dokumen (kemungkinan hasil pindai/gambar tanpa teks).');
  }
  return { type, ...result };
}
