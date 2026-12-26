// Memecah unit teks menjadi chunk ±900–1200 karakter dengan overlap, mempertahankan halaman dan jalur bagian.
const targetSize = 1000;
const maxSize = 1300;
const overlapSize = 150;

function splitLongText(text) {
  if (text.length <= maxSize) return [text];
  const sentences = text.split(/(?<=[.;:!?])\s+/);
  const parts = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxSize) {
      if (current) { parts.push(current); current = ''; }
      for (let index = 0; index < sentence.length; index += targetSize) parts.push(sentence.slice(index, index + targetSize));
      continue;
    }
    if ((current + ' ' + sentence).trim().length > targetSize && current) { parts.push(current); current = sentence; }
    else current = (current + ' ' + sentence).trim();
  }
  if (current) parts.push(current);
  return parts;
}

function sectionLabel(stack) {
  return stack.filter(Boolean).join(' > ');
}

export function chunkUnits(units) {
  const chunks = [];
  const stack = [];
  let buffer = [];
  let bufferLength = 0;
  let startPage = null;
  let endPage = null;
  let bufferSection = '';

  const flush = () => {
    if (!buffer.length) return;
    const text = buffer.join('\n');
    chunks.push({ text, page: startPage, pageEnd: endPage, section: bufferSection });
    const tail = text.slice(-overlapSize);
    const wordStart = tail.indexOf(' ');
    buffer = [];
    bufferLength = 0;
    startPage = null;
    endPage = null;
    flush.carry = wordStart >= 0 && text.length > overlapSize * 2 ? tail.slice(wordStart + 1) : '';
  };
  flush.carry = '';

  for (const unit of units) {
    if (unit.level !== null) {
      flush();
      flush.carry = '';
      stack.length = unit.level;
      stack[unit.level - 1] = unit.text;
      for (let index = 0; index < unit.level - 1; index += 1) if (stack[index] === undefined) stack[index] = '';
      bufferSection = sectionLabel(stack);
      continue;
    }
    // Potongan tidak melintasi batas halaman agar rujukan halaman akurat.
    if (buffer.length && unit.page !== null && endPage !== null && unit.page !== endPage) { flush(); flush.carry = ''; }
    for (const piece of splitLongText(unit.text)) {
      if (bufferLength + piece.length > targetSize && buffer.length) flush();
      if (!buffer.length) {
        bufferSection = sectionLabel(stack);
        if (flush.carry) { buffer.push(flush.carry); bufferLength += flush.carry.length; flush.carry = ''; }
        startPage = unit.page;
      }
      buffer.push(piece);
      bufferLength += piece.length;
      endPage = unit.page;
    }
  }
  flush();
  return chunks.filter((chunk) => chunk.text.trim().length >= 20);
}
