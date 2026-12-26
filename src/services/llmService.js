// Klien LLM (Google Gemini lewat REST) untuk menghasilkan keluaran JSON terstruktur. Dipakai oleh RAG (ragService).
// Bila kunci tidak diisi, createLlmClient mengembalikan null dan chatbot memakai jawaban ekstraktif dari dokumen.
function extractText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => part.text || '').join('').trim();
}

// Bila LLM_DEBUG=true, penyebab kegagalan dicetak ke konsol server (kunci tidak pernah dicetak).
async function reportFailure(reason, response) {
  if (process.env.LLM_DEBUG !== 'true') return;
  let detail = '';
  try { detail = response ? (await response.text()).slice(0, 300) : ''; } catch { /* abaikan */ }
  console.error(`[LLM] gagal: ${reason} ${detail}`.trim());
}

const retryableStatuses = new Set([404, 429, 500, 502, 503, 504]);

function parseJson(rawText) {
  const cleaned = rawText.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(cleaned); } catch { return null; }
}

// Hasil satu percobaan: { output } bila berhasil, { retry: true } bila layak dicoba lagi, { retry: false } bila tidak.
async function attemptModel({ apiKey, model, systemInstruction, prompt, schema, validate, timeoutMs, fetchImpl }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 2500, responseMimeType: 'application/json', responseSchema: schema },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await reportFailure(`model ${model} HTTP ${response.status}`, response);
      return { retry: retryableStatuses.has(response.status) };
    }
    const payload = await response.json();
    const rawText = extractText(payload);
    if (!rawText) {
      await reportFailure(`model ${model} jawaban kosong (finishReason: ${payload?.candidates?.[0]?.finishReason ?? 'tidak ada'}, blockReason: ${payload?.promptFeedback?.blockReason ?? 'tidak ada'})`);
      return { retry: true };
    }
    const output = validate(parseJson(rawText));
    if (!output) {
      await reportFailure(`model ${model} keluaran tidak sesuai format`);
      return { retry: true };
    }
    return { output };
  } catch (error) {
    await reportFailure(`model ${model} ${error.message}`);
    return { retry: true };
  }
}

// model boleh berisi beberapa nama dipisah koma; dicoba berurutan. Satu nama dicoba dua kali.
export function createLlmClient({ apiKey, model = 'gemini-flash-lite-latest,gemini-flash-latest', timeoutMs = 45000, fetchImpl = fetch, retryDelayMs = 1000 } = {}) {
  if (!apiKey) return null;
  const models = String(model).split(',').map((name) => name.trim()).filter(Boolean);
  const attempts = models.length > 1 ? models : [models[0], models[0]];
  return {
    model: models.join(', '),
    // Mengembalikan keluaran yang lolos validate(parsed), atau null bila gagal / terlambat.
    async generateJson({ systemInstruction, prompt, schema, validate }) {
      for (let index = 0; index < attempts.length; index += 1) {
        const result = await attemptModel({ apiKey, model: attempts[index], systemInstruction, prompt, schema, validate, timeoutMs, fetchImpl });
        if (result.output) return result.output;
        if (!result.retry) return null;
        if (index < attempts.length - 1 && retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
      return null;
    },
  };
}

export function createLlmClientFromEnv(env = process.env) {
  return createLlmClient({
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL || undefined,
    timeoutMs: Number(env.LLM_TIMEOUT_MS) || undefined,
  });
}
