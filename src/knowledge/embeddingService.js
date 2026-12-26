// Klien embedding Gemini (REST batchEmbedContents). Memakai LLM_API_KEY yang sama. Vektor dinormalisasi.
import { normalizeVector } from './vectors.js';

const batchSize = 50;

export function createEmbedder({ apiKey, model = 'gemini-embedding-001', dimensions = 768, timeoutMs = 30000, fetchImpl = fetch } = {}) {
  if (!apiKey) return null;
  const isV2 = /embedding-2/.test(model);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`;

  async function embedBatch(texts, kind) {
    const prefix = isV2 ? (kind === 'query' ? 'task: search result | query: ' : 'title: none | text: ') : '';
    const requests = texts.map((text) => ({
      model: `models/${model}`,
      content: { parts: [{ text: prefix + text }] },
      outputDimensionality: dimensions,
      ...(isV2 ? {} : { taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' }),
    }));
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ requests }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.text()).slice(0, 200); } catch { /* abaikan */ }
      throw new Error(`Layanan embedding menolak permintaan (HTTP ${response.status}) ${detail}`.trim());
    }
    const payload = await response.json();
    const embeddings = payload?.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== texts.length) throw new Error('Respons embedding tidak sesuai.');
    return embeddings.map((item) => normalizeVector(Float32Array.from(item.values)));
  }

  async function embedMany(texts, kind) {
    const vectors = [];
    for (let index = 0; index < texts.length; index += batchSize) {
      vectors.push(...await embedBatch(texts.slice(index, index + batchSize), kind));
    }
    return vectors;
  }

  return {
    model,
    dimensions,
    embedDocuments: (texts) => embedMany(texts, 'document'),
    async embedQuery(text) { return (await embedMany([text], 'query'))[0]; },
  };
}

export function createEmbedderFromEnv(env = process.env) {
  return createEmbedder({
    apiKey: env.LLM_API_KEY,
    model: env.EMBEDDING_MODEL || undefined,
    dimensions: Number(env.EMBEDDING_DIMENSIONS) || undefined,
  });
}
