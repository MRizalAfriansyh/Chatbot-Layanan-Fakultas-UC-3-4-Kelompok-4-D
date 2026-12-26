// Operasi vektor untuk embedding: normalisasi, kemiripan kosinus, dan konversi ke/dari BLOB SQLite.

export function normalizeVector(values) {
  const vector = Float32Array.from(values);
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) sum += vector[i] * vector[i];
  const length = Math.sqrt(sum);
  if (length === 0) return vector;
  for (let i = 0; i < vector.length; i += 1) vector[i] /= length;
  return vector;
}

// Kedua vektor sudah dinormalisasi, sehingga kosinus sama dengan hasil kali dalam.
export function dotProduct(first, second) {
  const size = Math.min(first.length, second.length);
  let sum = 0;
  for (let i = 0; i < size; i += 1) sum += first[i] * second[i];
  return sum;
}

export function vectorToBuffer(vector) {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function bufferToVector(buffer) {
  const copy = new Uint8Array(buffer).buffer;
  return new Float32Array(copy);
}
