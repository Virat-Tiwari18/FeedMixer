// The whole algorithm. Pure functions, no network, no hidden inputs: every score is a sum of named parts.
export const DEFAULTS = {
  count: 30,
  mix: { short: 15, long: 30, article: 30, image: 15, post: 10 },
  explore: 0.15,      // share of the day given to things outside your strongest interests
  fresh: 0.5,         // how much newness matters
  noBait: 0.7,        // how hard clickbait titles are pushed down
  made: "hideAI",     // all | hideAI | humanOnly
  weights: {}, learned: {}, muted: {}, custom: [],
  sources: {},        // name -> { off, made }
  liked: [], disliked: [], base: {}, blockWords: [], langs: { en: true, zh: true, ru: true },
};
const HALF_LIFE = { short: 20, long: 60, article: 5, post: 4, image: 6 };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

export function unpack(b64) {
  const s = atob(b64), v = new Float32Array(s.length); let n = 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); v[i] = c > 127 ? c - 256 : c; n += v[i] ** 2; }
  n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
export function packVec(v) {
  let m = 0; for (const x of v) m = Math.max(m, Math.abs(x));
  return btoa(String.fromCharCode(...Array.from(v, (x) => Math.round((x / (m || 1)) * 127) & 255)));
}
const vecs = new Map(); // votes are compared with every post, so unpack each only once
const vecOf = (e) => { if (!e.v) return null; if (!vecs.has(e.v)) vecs.set(e.v, unpack(e.v)); return vecs.get(e.v); };
export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export const textOf = (i) => `${i.title} ${i.summary} ${i.en?.join(" ") ?? ""} ${i.via ?? ""}`.toLowerCase();
// Cosine below 0.2 is noise for this model and 0.55 is a clear match.
const strength = (c) => clamp((c - 0.2) / 0.35);
const mean = (vs) => { const o = new Float32Array(vs[0].length); for (const v of vs) for (let i = 0; i < o.length; i++) o[i] += v[i]; const n = Math.sqrt(dot(o, o)) || 1; return o.map((x) => x / n); };

const COLORS = ["#d1495b", "#3d8361", "#8661c1", "#c77800", "#1b7f9c", "#b5478c"];
export function buildTopics(feed, S) {
  const base = feed.topics.map((t) => ({ ...t, vec: unpack(t.v) }));
  S.custom.forEach((c, k) => {
    // A topic you type has no vector, so learn one from the posts that mention it.
    const words = c.name.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = feed.items.filter((i) => { const t = textOf(i); return words.every((w) => t.includes(w)); }).slice(0, 25);
    const vec = hits.length ? mean(hits.map((i) => i.vec)) : null;
    const near = vec && base.map((t) => [dot(vec, t.vec), t]).sort((a, b) => b[0] - a[0])[0][1];
    const a = k * 2.4;
    base.push({ id: c.id, name: c.name, custom: true, words, hits: hits.length, weight: 0.8, color: COLORS[k % COLORS.length], vec,
      x: clamp((near?.x ?? 0.5) + Math.cos(a) * 0.12), y: clamp((near?.y ?? 0.5) + Math.sin(a) * 0.12) });
  });
  return base.map((t) => {
    const set = S.weights[t.id] ?? t.weight, learned = S.learned[t.id] ?? 0;
    return { ...t, set, learned, muted: !!S.muted[t.id], eff: S.muted[t.id] ? 0 : clamp(set + learned) };
  });
}

export function matches(item, topics) {
  const text = textOf(item);
  return topics.map((t) => {
    let m = t.vec ? strength(dot(item.vec, t.vec)) : 0;
    if (t.words) m = t.words.every((w) => text.includes(w)) ? 1 : m * 0.6;
    return { t, m };
  }).filter((x) => x.m > 0.05).sort((a, b) => b.m - a.m);
}

export const madeOf = (item, S) => {
  const own = S.sources[item.source]?.made;
  return own ? { made: own, evidence: `You marked ${item.source} as ${own === "ai" ? "AI-made" : "human-made"}` } : { made: item.made, evidence: item.evidence };
};

export function allowed(item, S, ms) {
  if (S.sources[item.source]?.off || (S.langs[item.lang] === false)) return false;
  const made = madeOf(item, S).made;
  if (S.made === "hideAI" && made === "ai") return false;
  if (S.made === "humanOnly" && made !== "human") return false;
  const text = textOf(item);
  if (S.blockWords.some((w) => w && text.includes(w.toLowerCase()))) return false;
  return !(ms[0]?.t.muted); // muted when its main topic is muted
}

export function score(item, S, topics, now = Date.now()) {
  const ms = matches(item, topics), live = ms.filter((x) => !x.t.muted);
  const best = [...live].sort((a, b) => b.m * b.t.eff - a.m * a.t.eff);
  const parts = [];
  if (best[0]) parts.push({ label: best[0].t.name, value: best[0].m * best[0].t.eff, topic: best[0].t });
  if (best[1]) parts.push({ label: best[1].t.name, value: 0.35 * best[1].m * best[1].t.eff, topic: best[1].t });
  const closest = (list) => list.slice(0, 80).reduce((m, l) => { const v = vecOf(l); return v ? Math.max(m, strength(dot(item.vec, v) - 0.1)) : m; }, 0);
  const up = closest(S.liked), down = closest(S.disliked);
  if (up > 0.02) parts.push({ label: "Similar to posts you liked", value: 0.3 * up });
  if (down > 0.02) parts.push({ label: "Similar to posts you turned down", value: -0.4 * down });
  const age = Math.max(0, (now - Date.parse(item.date)) / 864e5);
  parts.push({ label: "Newness", value: S.fresh * 0.5 * 2 ** (-age / HALF_LIFE[item.format]) });
  if (item.bait) parts.push({ label: "Clickbait or promo", value: -S.noBait * item.bait });
  return { item, matches: ms, parts, total: parts.reduce((s, p) => s + p.value, 0), interest: best[0] ? best[0].m * best[0].t.eff : 0 };
}

export function quotas(mix, count) {
  const e = Object.entries(mix).filter(([, v]) => v > 0), sum = e.reduce((s, [, v]) => s + v, 0);
  if (!sum) return {};
  const raw = e.map(([k, v]) => [k, (v / sum) * count]), out = Object.fromEntries(raw.map(([k, v]) => [k, Math.floor(v)]));
  let left = count - Object.values(out).reduce((a, b) => a + b, 0);
  for (const [k] of raw.sort((a, b) => (b[1] % 1) - (a[1] % 1))) if (left-- > 0) out[k]++;
  return out;
}

export function buildMix(feed, S, { seen = new Set(), now = Date.now() } = {}) {
  const topics = buildTopics(feed, S);
  const pool = feed.items.filter((i) => !seen.has(i.id)).map((i) => score(i, S, topics, now)).filter((r) => allowed(r.item, S, r.matches));
  const q = quotas(S.mix, S.count), picked = [], perSource = {}, perTopic = {};
  const take = (cands, n, explore) => {
    const rest = [...cands];
    while (n > 0 && rest.length) {
      let bi = -1, bv = -Infinity;
      rest.forEach((r, i) => {
        const src = perSource[r.item.source] ?? 0; if (src >= 3) return;
        const near = picked.reduce((m, p) => Math.max(m, dot(p.item.vec, r.item.vec)), 0);
        if (near > 0.93) return; // same story twice
        const v = (explore ? r.total - r.interest * 1.2 : r.total) - 0.35 * near - 0.12 * src - 0.04 * (perTopic[r.matches[0]?.t.id] ?? 0);
        if (v > bv) { bv = v; bi = i; }
      });
      if (bi < 0) break;
      const [r] = rest.splice(bi, 1); picked.push({ ...r, explore });
      perSource[r.item.source] = (perSource[r.item.source] ?? 0) + 1;
      const id = r.matches[0]?.t.id; if (id) perTopic[id] = (perTopic[id] ?? 0) + 1; n--;
    }
    return n;
  };
  let short = 0;
  for (const [f, n] of Object.entries(q)) {
    const ex = Math.round(n * S.explore), c = pool.filter((r) => r.item.format === f);
    const unmet = take(c.filter((r) => r.interest >= 0.12), n - ex, false);
    const has = new Set(picked.map((p) => p.item.id));
    // Discovery still has to touch one of your topics a little; it is not random noise.
    short += unmet + take(c.filter((r) => !has.has(r.item.id) && r.matches.length && r.interest < 0.45), ex, true);
  }
  if (short) { // a format ran dry: fill from the other formats you allow
    const has = new Set(picked.map((p) => p.item.id));
    take(pool.filter((r) => q[r.item.format] && !has.has(r.item.id) && r.interest >= 0.12), short, false);
  }
  return { list: interleave(picked), topics, pool: pool.length };
}

function interleave(list) {
  const g = {}; for (const r of list) (g[r.item.format] ??= []).push(r);
  for (const k in g) g[k].sort((a, b) => b.total - a.total);
  return Object.values(g).flatMap((a) => a.map((r, i) => [(i + 0.5) / a.length, r])).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

// Only explicit choices teach the algorithm. dir: +1 more like this, -1 less like this.
// Each vote stores what it moves (d); what was learned is always the sum of the votes, so votes can be
// taken back one by one and votes from two devices add up. "base" holds votes from before that was recorded.
export function derive(S) {
  const sum = { ...S.base };
  for (const e of [...S.liked, ...S.disliked]) for (const [t, v] of Object.entries(e.d ?? {})) sum[t] = (sum[t] ?? 0) + v;
  const learned = {};
  for (const [t, v] of Object.entries(sum)) { const n = +clamp(v, -0.5, 0.5).toFixed(3); if (n) learned[t] = n; }
  return { ...S, learned };
}

export function teach(S, item, topics, dir) {
  const base = forget(S, item.id), d = {};
  for (const { t, m } of matches(item, topics).slice(0, 3)) d[t.id] = +(dir * 0.08 * m).toFixed(3);
  const side = dir > 0 ? "liked" : "disliked";
  return derive({ ...base, [side]: [{ id: item.id, title: item.en?.[0] || item.title, d, v: packVec(item.vec) }, ...base[side]] });
}

/** Takes one vote back, along with everything it changed. */
export function forget(S, id) {
  const drop = (l) => l.filter((x) => x.id !== id);
  return derive({ ...S, liked: drop(S.liked), disliked: drop(S.disliked) });
}

/** Clears what votes did to one topic; the votes stay, but no longer count towards it. */
export function clearLearned(S, topic) {
  const cut = (o) => { const { [topic]: _, ...r } = o ?? {}; return r; }, l = (x) => x.map((e) => (topic in (e.d ?? {}) ? { ...e, d: cut(e.d) } : e));
  return derive({ ...S, base: cut(S.base), liked: l(S.liked), disliked: l(S.disliked) });
}

/** Settings saved by earlier versions kept a running total and unpacked vectors. */
export function upgrade(S) {
  const fix = (l) => l.map(({ vec, ...e }) => (vec && !e.v ? { ...e, v: packVec(vec) } : e));
  const s = { ...S, liked: fix(S.liked), disliked: fix(S.disliked) };
  if (s.base) return derive(s);
  const votes = derive({ ...s, base: {} }).learned, base = {};
  for (const [t, v] of Object.entries(S.learned ?? {})) { const r = +(v - (votes[t] ?? 0)).toFixed(3); if (Math.abs(r) > 0.004) base[t] = r; }
  return derive({ ...s, base });
}
