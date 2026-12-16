const ALLOWED_MODELS = new Set(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 12;
const MAX_PROMPT_LENGTH = 40000;
const requestBuckets = new Map();

function send(res, status, payload) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function isRateLimited(ip) {
  const now = Date.now();
  const current = requestBuckets.get(ip);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    requestBuckets.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > MAX_REQUESTS;
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    return send(res, 200, { configured: Boolean(process.env.GEMINI_API_KEY) });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return send(res, 405, { error: "Metode tidak didukung." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return send(res, 503, { error: "Gemini AI belum dikonfigurasi oleh admin." });
  }

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown")
    .split(",")[0].trim();
  if (isRateLimited(ip)) {
    return send(res, 429, { error: "Batas penggunaan sementara tercapai. Coba lagi sebentar." });
  }

  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const model = typeof req.body?.model === "string" ? req.body.model : "gemini-3.8-flash";
  if (!prompt) return send(res, 400, { error: "Instruksi AI tidak boleh kosong." });
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return send(res, 413, { error: "Teks terlalu panjang. Batasnya 40.000 karakter." });
  }
  if (!ALLOWED_MODELS.has(model)) {
    return send(res, 400, { error: "Model Gemini tidak didukung." });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);
  try {
    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" }
        }),
        signal: controller.signal
      }
    );

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const status = upstream.status === 429 ? 429 : 502;
      return send(res, status, {
        error: upstream.status === 429
          ? "Kuota Gemini sedang penuh. Coba lagi nanti."
          : "Layanan Gemini gagal memproses permintaan. Periksa konfigurasi API Key admin."
      });
    }

    const text = data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
    if (!text) return send(res, 502, { error: "Gemini tidak mengembalikan hasil." });
    return send(res, 200, { text });
  } catch (error) {
    return send(res, 504, {
      error: error?.name === "AbortError"
        ? "Permintaan Gemini terlalu lama. Silakan coba lagi."
        : "Tidak dapat menghubungi layanan Gemini."
    });
  } finally {
    clearTimeout(timeout);
  }
}
