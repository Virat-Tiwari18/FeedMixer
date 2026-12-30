import test from "node:test"; import assert from "node:assert/strict";
import { DEFAULTS, buildMix, score, buildTopics, teach, forget, clearLearned, upgrade, quotas, unpack, madeOf } from "../app/rank.js";
import { pack } from "../collector/ml.mjs";
const v = (...a) => { const n = Math.hypot(...a); return Float32Array.from(a, (x) => x / n); };
const topic = (id, vec, weight = 0.8) => ({ id, name: id, weight, color: "#000", v: pack(vec), x: 0, y: 0 });
const now = Date.parse("2026-12-30T00:00:00Z");
let n = 0;
const it = (vec, o = {}) => ({ id: "i" + n++, title: "t" + n, summary: "", source: "s" + n, lang: "en", format: "article", made: "unknown", evidence: "", bait: 0, date: "2026-12-29T00:00:00Z", vec, ...o });
const S = (o = {}) => ({ ...structuredClone(DEFAULTS), mix: { article: 1 }, count: 5, explore: 0, ...o });
const jitter = (i, base) => { const a = Array(24).fill(0); a[base] = 1; a[2 + i] = 0.9; return v(...a); };
const axis = (k) => v(...Array.from({ length: 24 }, (_, i) => +(i === k)));
const feed = () => ({ topics: [topic("games", axis(0)), topic("chairs", axis(1))], items: Array.from({ length: 20 }, (_, i) => it(jitter(i, i % 2))) });

test("pack and unpack keep direction", () => { const a = v(0.3, -0.7, 0.2); const b = unpack(pack(a)); b.forEach((x, i) => assert.ok(Math.abs(x - a[i]) < 0.02)); });
test("the shown reasons add up to the score", () => { const f = feed(); const r = score({ ...f.items[0], bait: 0.5 }, S(), buildTopics(f, S()), now); assert.ok(Math.abs(r.total - r.parts.reduce((s, p) => s + p.value, 0)) < 1e-9); });
test("quotas always sum to the count", () => { for (const c of [1, 7, 30, 41]) assert.equal(Object.values(quotas({ a: 1, b: 1, c: 1, d: 0 }, c)).reduce((x, y) => x + y), c); assert.deepEqual(quotas({ a: 0 }, 5), {}); });
test("the mix is finite and has no repeats", () => { const l = buildMix(feed(), S(), { now }).list; assert.equal(l.length, 5); assert.equal(new Set(l.map((r) => r.item.id)).size, 5); });
test("raising one topic and lowering another changes what is picked", () => { const f = feed(); const l = buildMix(f, S({ weights: { games: 0.02, chairs: 1 } }), { now }).list; assert.ok(l.every((r) => r.matches[0].t.id === "chairs")); });
test("a muted topic never appears", () => { const l = buildMix(feed(), S({ muted: { games: true }, explore: 0.5 }), { now }).list; assert.ok(l.length && l.every((r) => r.matches[0].t.id !== "games")); });
test("seen posts stay out", () => { const f = feed(); const seen = new Set(f.items.slice(0, 15).map((i) => i.id)); assert.ok(buildMix(f, S(), { now, seen }).list.every((r) => !seen.has(r.item.id))); });
test("AI filter: three settings, and your own mark wins", () => {
  const mk = () => { const f = feed(); f.items = f.items.slice(0, 6); f.items[0].made = f.items[1].made = "ai"; f.items[2].made = f.items[3].made = "human"; return f; };
  const kinds = (o) => { const f = mk(), s = S({ count: 6, ...o(f) }); return buildMix(f, s, { now }).list.map((r) => madeOf(r.item, s).made); };
  assert.equal(kinds(() => ({ made: "all" })).length, 6);
  assert.ok(!kinds(() => ({ made: "hideAI" })).includes("ai"));
  assert.deepEqual(new Set(kinds(() => ({ made: "humanOnly" }))), new Set(["human"]));
  assert.equal(kinds((f) => ({ made: "humanOnly", sources: { [f.items[4].source]: { made: "human" } } })).length, 3);
});
test("no source takes more than three places", () => { const f = feed(); f.items.forEach((i) => (i.source = "same")); assert.equal(buildMix(f, S({ count: 10 }), { now }).list.length, 3); });
test("feedback moves the topic and stays within limits", () => {
  const f = feed(); let s = S(); const i = f.items[0]; s = teach(s, i, buildTopics(f, s), 1);
  assert.ok(s.learned.games > 0 && !s.learned.chairs); assert.equal(s.liked.length, 1);
  s = teach(s, i, buildTopics(f, s), -1); assert.ok(s.learned.games < 0); assert.equal(s.liked.length, 0); assert.equal(s.disliked.length, 1);
  for (let k = 0; k < 30; k++) s = teach(s, { ...i, id: "z" + k }, buildTopics(f, s), -1);
  assert.equal(s.learned.games, -0.5);
});
test("forgetting a vote takes back exactly what it changed", () => {
  const f = feed(), t = (s) => buildTopics(f, s); let s = teach(S(), f.items[0], t(S()), 1); const one = s.learned.games;
  s = teach(s, f.items[2], t(s), 1); s = forget(s, f.items[2].id); assert.equal(s.learned.games, one); assert.equal(s.liked.length, 1);
  s = forget(s, f.items[0].id); assert.deepEqual(s.learned, {});
  s = clearLearned(teach(s, f.items[0], t(s), 1), "games"); assert.deepEqual(forget(s, f.items[0].id).learned, {});
});
test("settings from earlier versions keep what was learned", () => {
  const old = { ...S(), base: undefined, learned: { games: 0.2 }, liked: [{ id: "a", title: "A", d: { games: 0.05 }, vec: [1, 0] }, { id: "b", title: "B", vec: [0, 1] }] };
  const s = upgrade(old); assert.equal(s.learned.games, 0.2); assert.equal(s.base.games, 0.15); assert.ok(s.liked.every((e) => e.v && !e.vec)); assert.deepEqual(upgrade(s), s); assert.equal(forget(s, "a").learned.games, 0.15);
});
test("a topic you type matches posts that mention it", () => {
  const f = feed(); f.items[3].title = "Godot shaders"; const s = S({ custom: [{ id: "c1", name: "godot" }] });
  const t = buildTopics(f, s).find((x) => x.id === "c1"); assert.equal(t.hits, 1); assert.equal(score(f.items[3], s, buildTopics(f, s), now).matches[0].m, 1);
});
