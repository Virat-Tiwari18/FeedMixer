import { readFile, writeFile, mkdir } from "node:fs/promises";
import * as P from "./parse.mjs";
import { madeBy, isAd, clickbait } from "./signals.mjs";
import { embed, translate, layout, pack } from "./ml.mjs";

const UA = "FeedMixer/0.1 (personal feed reader)";
const DAY = 864e5, now = Date.now();
const MAX_AGE = { long: 400, short: 120, article: 21, post: 14, image: 14 };
const PER_SOURCE = { long: 12, short: 10, article: 15, post: 12, image: 20 };
const root = new URL("../", import.meta.url);
const json = async (p, d) => { try { return JSON.parse(await readFile(new URL(p, root), "utf8")); } catch (e) { if (d === undefined) throw e; return d; } };

const S = await json("config/sources.json"), topics = await json("config/topics.json");
const cache = await json(".cache/items.json", {});
const since = new Date(now - 5 * DAY).toISOString().replace(/\.\d+/, "");
const q = encodeURIComponent;
const jobs = [
  ...S.youtube.flatMap((s) => [["UULF", false], ["UUSH", true]].map(([p, short]) => ({ name: s.name, key: short ? "Shorts" : "Videos", optional: true, platform: "youtube",
    url: `https://www.youtube.com/feeds/videos.xml?playlist_id=${p}${s.id.slice(2)}`, parse: (t) => P.parseYoutube(t, s, short) }))),
  ...S.rss.map((s) => ({ name: s.name, platform: "web", url: s.url, parse: (t) => P.parseRss(t, s) })),
  ...S.telegram.map((s) => ({ name: s.name, platform: "telegram", url: `https://t.me/s/${s.id}`, parse: (t) => P.parseTelegram(t, s) })),
  ...S.mastodon.map((s) => ({ name: `#${s.tag}`, platform: "mastodon", url: `https://${s.host}/api/v1/timelines/tag/${q(s.tag)}?limit=40`, parse: (t) => P.parseMastodon(t, s) })),
  ...S.bluesky.map((s) => ({ name: s.q, platform: "bluesky", url: `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${q(s.q)}&limit=40&sort=top&since=${since}`, parse: (t) => P.parseBluesky(t, s) })),
  ...S.hackernews.map((s) => ({ name: s.q, platform: "hackernews", url: `https://hn.algolia.com/api/v1/search_by_date?query=${q(s.q)}&tags=story&numericFilters=points%3E30`, parse: (t) => P.parseHN(t, s) })),
];

async function run(j) {
  for (let a = 0; ; a++) {
    try {
      const r = await fetch(j.url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(25000) });
      if (!r.ok) throw Object.assign(new Error("HTTP " + r.status), { status: r.status });
      const items = j.parse(await r.text());
      return { ...j, items, ok: true };
    } catch (e) {
      // 4xx is an answer, not a glitch: respect it and do not retry.
      if (a >= 1 || (e.status >= 400 && e.status < 500)) return { ...j, items: [], ok: false, error: e.message };
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
const results = [], queue = [...jobs];
await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = queue.shift()); ) results.push(await run(j)); }));

const byId = new Map();
for (const r of results) {
  const n = {};
  for (const i of r.items.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))) {
    if (!i.date || now - new Date(i.date) > MAX_AGE[i.format] * DAY || isAd(i)) continue;
    if ((n[i.format] = (n[i.format] ?? 0) + 1) > PER_SOURCE[i.format]) continue;
    if (!byId.has(i.id)) byId.set(i.id, i);
  }
}
let items = [...byId.values()];
console.log(`${items.length} items from ${results.filter((r) => r.ok).length}/${results.length} feeds`);
if (items.length < 50) throw new Error("Too few items; keeping the previously published feed");

for (const lang of ["zh", "ru"]) {
  const todo = items.filter((i) => i.lang === lang && !cache[i.id]?.en);
  // The accurate Chinese model is slow, so it only does titles; the summary stays in the original.
  const n = lang === "zh" ? 1 : 2;
  const out = await translate(lang, todo.flatMap((i) => [i.title, P.clip(i.summary, 220)].slice(0, n)));
  todo.forEach((i, k) => { if (out.length >= n * (k + 1)) cache[i.id] = { en: [out[n * k], n > 1 ? out[n * k + 1] : ""] }; });
}
// Whatever the time budget left untranslated waits for the next run.
items = items.filter((i) => !["zh", "ru"].includes(i.lang) || cache[i.id]?.en);
const need = items.filter((i) => !cache[i.id]?.v);
const vecs = await embed(need.map((i) => { const [t, s] = cache[i.id]?.en ?? [i.title, i.summary]; return `${t}. ${P.clip(s, 300)}`; }));
need.forEach((i, k) => { (cache[i.id] ??= {}).v = pack(vecs[k]); });

for (const i of items) { const en = cache[i.id].en; if (en && P.looping(en[0])) en[0] = i.title; if (en?.[1] && P.looping(en[1])) en[1] = ""; }
const tv = await embed(topics.map((t) => t.text)), pos = layout(tv);
const feed = {
  version: 1, generated: new Date(now).toISOString(),
  topics: topics.map((t, k) => ({ id: t.id, name: t.name, weight: t.weight, color: t.color, v: pack(tv[k]), x: pos[k][0], y: pos[k][1] })),
  sources: results.filter((r) => r.ok || !r.optional || r.key === "Videos").map((r) => ({ name: r.name, kind: r.key, platform: r.platform, ok: r.ok, count: r.items.length, error: r.error })),
  items: items.map(({ tagText, srcMade, ...i }) => ({ ...i, image: (i.image ?? "").replace(/^http:/, "https:"), ...(cache[i.id].en ? { en: cache[i.id].en } : {}), v: cache[i.id].v, bait: clickbait(cache[i.id].en?.[0] ?? i.title), ...madeBy({ ...i, tagText, srcMade }) })),
};
await mkdir(new URL(".cache/", root), { recursive: true }); await mkdir(new URL("app/data/", root), { recursive: true });
await writeFile(new URL(".cache/items.json", root), JSON.stringify(Object.fromEntries(items.map((i) => [i.id, cache[i.id]]))));
await writeFile(new URL("app/data/feed.json", root), JSON.stringify(feed));
for (const r of results) if (!r.ok && !(r.key === "Shorts" && r.error === "HTTP 404")) console.log("FAILED", r.platform, r.name, r.key ?? "", r.error);
const tally = (k) => items.reduce((o, i) => ((o[i[k]] = (o[i[k]] ?? 0) + 1), o), {});
console.log(tally("format"), tally("platform"), tally("lang"));
