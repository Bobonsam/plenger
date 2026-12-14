// Plenger Chat Bot Proxy — Cloudflare Worker (gratis, 100rb request/hari).
// Key OpenRouter disimpan sebagai SECRET di Cloudflare, TIDAK di repo/APK.
// Deploy dashboard: Workers & Pages -> Create -> Worker -> nama plenger-chat
//   -> Edit code -> tempel file ini -> Deploy
//   -> Settings -> Variables and Secrets -> Add secret OPENROUTER_KEY
// Deploy CLI: npx wrangler deploy && npx wrangler secret put OPENROUTER_KEY
// Lalu isi CHAT_PROXY_URL di app.js dengan URL worker ini.

const ALLOWED_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
const hits = new Map();
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    if (!env.OPENROUTER_KEY) return json({ error: "secret belum diisi" }, 500);
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < 60000);
    if (recent.length >= 10) return json({ error: "rate limited" }, 429);
    recent.push(now); hits.set(ip, recent);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const raw = Array.isArray(body.messages) ? body.messages.slice(-13) : [];
    const messages = [];
    for (const m of raw) {
      if (!m || typeof m.content !== "string" || m.content.length > 4000)
        return json({ error: "message too long" }, 400);
      if (!["system", "user", "assistant"].includes(m.role))
        return json({ error: "bad role" }, 400);
      messages.push({ role: m.role, content: m.content });
    }
    if (!messages.length) return json({ error: "no messages" }, 400);

    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.OPENROUTER_KEY}`,
        "X-Title": "Plenger Chat Bot",
      },
      body: JSON.stringify({ model: ALLOWED_MODEL, messages, max_tokens: 800 }),
    });
    return new Response(await r.text(), {
      status: r.status,
      headers: { "Content-Type": "application/json", ...CORS },
    });
  },
};
function json(o, s) {
  return new Response(JSON.stringify(o), {
    status: s,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}
