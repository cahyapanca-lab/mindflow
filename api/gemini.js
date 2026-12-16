const ALLOWED_MODELS = new Set(["auto", "gemini-3.8-flash", "gemini-3.5-flash-lite"]);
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
    console.error("[Gemini] GEMINI_API_KEY is missing in this deployment environment.");
    return send(res, 503, { error: "Gemini AI belum dikonfigurasi di environment Production Vercel." });
  }

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown")
    .split(",")[0].trim();
  if (isRateLimited(ip)) {
    return send(res, 429, { error: "Batas penggunaan sementara tercapai. Coba lagi sebentar." });
  }

  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const requestedModel = typeof req.body?.model === "string" ? req.body.model : "auto";
  const task = req.body?.task === "expand" ? "expand" : "generate";
  if (!prompt) return send(res, 400, { error: "Instruksi AI tidak boleh kosong." });
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return send(res, 413, { error: "Teks terlalu panjang. Batasnya 40.000 karakter." });
  }
  if (!ALLOWED_MODELS.has(requestedModel)) {
    return send(res, 400, { error: "Model Gemini tidak didukung." });
  }

  const model = requestedModel === "auto"
    ? (task === "expand" || prompt.length < 1800 ? "gemini-3.5-flash-lite" : "gemini-3.8-flash")
    : requestedModel;
  const maxOutputTokens = task === "expand" ? 1024 : (prompt.length < 1200 ? 1024 : 1536);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 28000);
  try {
    const requestModel = async (modelName, signal) => fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens,
            temperature: 0.35
          }
        }),
        signal
      }
    );

    let upstream = await requestModel(model, controller.signal);
    let usedModel = model;
    if ([429, 503].includes(upstream.status) && model !== "gemini-3.5-flash-lite") {
      console.warn("[Gemini] Primary model busy or rate-limited; trying Flash-Lite fallback.");
      usedModel = "gemini-3.5-flash-lite";
      upstream = await requestModel(usedModel, controller.signal);
    }

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const upstreamMessage = String(data?.error?.message || "").slice(0, 500);
      const upstreamStatus = String(data?.error?.status || "");
      console.error("[Gemini] Upstream request failed:", {
        httpStatus: upstream.status,
        model: usedModel,
        status: upstreamStatus,
        message: upstreamMessage
      });
      return send(res, upstream.status === 429 ? 429 : 502, {
        error: upstreamMessage
          ? `Google Gemini menolak permintaan (HTTP ${upstream.status}): ${upstreamMessage}`
          : `Google Gemini gagal memproses permintaan (HTTP ${upstream.status}).`,
        code: upstreamStatus || undefined,
        model: usedModel
      });
    }

    const text = data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
    if (!text) {
      const reason = data?.promptFeedback?.blockReason;
      console.error("[Gemini] Empty response:", { model, blockReason: reason || "unknown" });
      return send(res, 502, {
        error: reason
          ? `Permintaan tidak dapat diproses oleh filter keamanan Gemini (${reason}). Coba ubah instruksi.`
          : "Gemini tidak mengembalikan hasil. Coba lagi dengan instruksi yang lebih singkat."
      });
    }
    return send(res, 200, { text, model: usedModel });
  } catch (error) {
    console.error("[Gemini] Request exception:", {
      name: error?.name || "Error",
      message: String(error?.message || "").slice(0, 300)
    });
    return send(res, 504, {
      error: error?.name === "AbortError"
        ? "Gemini melewati batas waktu 28 detik. Coba ringkas instruksi atau gunakan Flash-Lite."
        : "Tidak dapat menghubungi layanan Gemini. Periksa koneksi server."
    });
  } finally {
    clearTimeout(timeout);
  }
}
