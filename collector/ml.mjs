// Small open models that run on CPU: no API keys and no per-call cost.
import { pipeline, env } from "@huggingface/transformers";
import { fileURLToPath } from "node:url";
env.cacheDir = fileURLToPath(new URL("../.cache/models/", import.meta.url));

let embedder;
export async function embed(texts) {
  if (!texts.length) return [];
  embedder ??= await pipeline("feature-extraction", "Xenova/paraphrase-multilingual-MiniLM-L12-v2", { dtype: "q8" });
  const out = [];
  for (let i = 0; i < texts.length; i += 16) out.push(...(await embedder(texts.slice(i, i + 16), { pooling: "mean", normalize: true })).tolist());
  return out;
}

// Stops at the time budget and returns what it finished, in order.
export async function translate(lang, texts, budgetMs = 6 * 6e4) {
  const end = Date.now() + budgetMs;
  if (!texts.some(Boolean)) return texts;
  // Chinese needs the larger model: the small one garbled numbers. Russian is fine on the small, faster one.
  const zh = lang === "zh";
  const tr = await pipeline("translation", zh ? "Xenova/nllb-200-distilled-600M" : `Xenova/opus-mt-${lang}-en`, { dtype: "q8" });
  const opts = { max_new_tokens: 160, no_repeat_ngram_size: 4, ...(zh ? { src_lang: "zho_Hans", tgt_lang: "eng_Latn" } : {}) };
  const out = [];
  for (const t of texts) {
    if (Date.now() > end) break;
    if (!t.trim()) { out.push(""); continue; }
    try { out.push((await tr(t.replace(/\s+/g, " "), opts))[0].translation_text); } catch { out.push(t); }
  }
  await tr.dispose();
  return out;
}

// One signed byte per dimension, scaled to the largest value; the reader normalises it again.
export function pack(v) {
  const m = v.reduce((a, x) => Math.max(a, Math.abs(x)), 0) || 1;
  return Buffer.from(Int8Array.from(v, (x) => Math.round((x / m) * 127)).buffer).toString("base64");
}

// Related topics sit near each other: stress-minimising 2D layout of cosine distances.
export function layout(V) {
  const n = V.length, D = V.map((a) => V.map((b) => 1 - a.reduce((s, x, i) => s + x * b[i], 0)));
  const P = V.map((_, i) => [Math.cos((i / n) * 6.283), Math.sin((i / n) * 6.283)]);
  for (let k = 0; k < 600; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) {
    const dx = P[i][0] - P[j][0], dy = P[i][1] - P[j][1], d = Math.hypot(dx, dy) || 1e-6, f = (0.02 * (D[i][j] * 1.6 - d)) / d;
    P[i][0] += dx * f; P[i][1] += dy * f;
  }
  const s = (c) => { const a = P.map((p) => p[c]), lo = Math.min(...a), hi = Math.max(...a); return a.map((x) => +((x - lo) / (hi - lo)).toFixed(3)); };
  const X = s(0), Y = s(1); return X.map((x, i) => [x, Y[i]]);
}
