// bg-ai: bots का आख़िरी AI backup। Keys इसी Worker के अंदर रहती हैं, बाहर कभी नहीं भेजी जातीं।
// क्रम: Gemini -> Groq -> Cloudflare Workers AI
// Secrets: AI_SHARED_SECRET, GEMINI_API_KEY_1/2/3, GROQ_API_KEY । Binding: Workers AI (नाम AI)

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];
const GROQ_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
const CF_MODEL = "@cf/google/gemma-4-26b-a4b-it";

const reply = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function askGemini(key, model, prompt, json) {
  const body = { contents: [{ parts: [{ text: prompt }] }] };
  if (json) body.generationConfig = { responseMimeType: "application/json" };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const d = await r.json();
  return (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
}

async function askGroq(key, model, prompt, json) {
  const body = { model, messages: [{ role: "user", content: prompt }] };
  if (json) body.response_format = { type: "json_object" };
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return (await r.json()).choices?.[0]?.message?.content || "";
}

async function askWorkersAI(ai, prompt) {
  const d = await ai.run(CF_MODEL, {
    messages: [{ role: "user", content: prompt }],
    max_tokens: 8192,
    chat_template_kwargs: { enable_thinking: false },
  });
  return d?.response || d?.choices?.[0]?.message?.content || "";
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return reply({ ok: false, error: "POST only" }, 405);
    if (!env.AI_SHARED_SECRET) return reply({ ok: false, error: "AI_SHARED_SECRET missing" }, 503);
    if (request.headers.get("Authorization") !== "Bearer " + env.AI_SHARED_SECRET) {
      return reply({ ok: false, error: "Unauthorized" }, 401);
    }

    let body;
    try { body = await request.json(); } catch { return reply({ ok: false, error: "Invalid JSON" }, 400); }
    const prompt = typeof body?.prompt === "string" ? body.prompt : "";
    if (!prompt || prompt.length > 100000) return reply({ ok: false, error: "prompt खाली या बहुत लंबा" }, 400);
    const json = body.json === true;

    const tries = [];
    const gemKeys = [env.GEMINI_API_KEY_1, env.GEMINI_API_KEY_2, env.GEMINI_API_KEY_3].filter(Boolean);
    for (const model of GEMINI_MODELS) {
      gemKeys.forEach((key, i) => tries.push([`gemini ${model} key${i + 1}`, () => askGemini(key, model, prompt, json)]));
    }
    if (env.GROQ_API_KEY) {
      for (const model of GROQ_MODELS) tries.push([`groq ${model}`, () => askGroq(env.GROQ_API_KEY, model, prompt, json)]);
    }
    if (env.AI) tries.push(["workers-ai " + CF_MODEL, () => askWorkersAI(env.AI, prompt)]);

    const errors = [];
    for (const [name, run] of tries) {
      try {
        const text = await run();
        if (text && text.trim().length > 10) return reply({ ok: true, provider: name, text });
        errors.push(name + ": खाली जवाब");
      } catch (e) {
        errors.push(name + ": " + String(e.message || e).slice(0, 80));
      }
    }
    return reply({ ok: false, error: "सब fail", details: errors }, 502);
  },
};
