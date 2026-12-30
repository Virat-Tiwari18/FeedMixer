import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, derive } from "../app/rank.js";
import { flatten, stamp, merge, prune, unflatten, equal, exchange, store } from "../app/sync.js";

const fresh = () => ({ S: structuredClone(DEFAULTS), saved: [], seen: {}, day: null });
const vote = (id, d) => ({ id, title: "Post " + id, d, v: "AAA=" });
const T = Date.parse("2026-12-30T10:00:00Z");
/** A fake device plus a fake GitHub that enforces sha the way the real one does. */
const cloud = () => { let doc = {}, sha = null, n = 0; return { writes: () => n, async read() { return { doc: structuredClone(doc), sha }; }, async write(d, s) { if (s !== sha) return false; doc = structuredClone(d); sha = "s" + ++n; return true; } }; };
const device = () => { const d = { state: fresh(), doc: {}, change(f, t) { f(d.state); d.state.S = derive(d.state.S); d.doc = stamp(d.doc, flatten(d.state), t); }, sync: (c) => exchange(c, () => d.doc, (m) => { d.doc = m; d.state = unflatten(m); }) }; return d; };

test("state survives a round trip, and a fresh device has nothing to say", () => {
  assert.deepEqual(flatten(fresh()), {});
  const s = fresh(); Object.assign(s.S, { count: 20, made: "all", blockWords: ["x"], weights: { a: 0.3 }, muted: { b: true }, custom: [{ id: "c1", name: "Godot" }], liked: [vote("p.1", { a: 0.08 })] });
  s.S.sources = { "A. Name": { off: true } }; s.S.mix.short = 5; s.S = derive(s.S); s.saved = [{ id: "q", url: "https://a.b/c", title: "T" }]; s.seen = { z: "2026-12-30" }; s.day = { date: "2026-12-30", items: [{ id: "z" }] };
  assert.deepEqual(unflatten(stamp({}, flatten(s), T)), s);
});
test("changes made on two devices at once both survive", async () => {
  const c = cloud(), a = device(), b = device();
  a.change((s) => { s.S.weights = { games: 0.2 }; s.S.liked = [vote("1", { games: 0.05 })]; }, T); b.change((s) => { s.S.weights = { chairs: 1 }; s.S.liked = [vote("2", { games: 0.08 })]; s.saved = [{ id: "s", url: "https://a.b" }]; }, T + 5);
  await a.sync(c); await b.sync(c); await a.sync(c);
  assert.deepEqual(a.state, b.state); assert.deepEqual(a.state.S.weights, { games: 0.2, chairs: 1 }); assert.equal(a.state.S.liked.length, 2); assert.equal(a.state.S.learned.games, 0.13); assert.equal(a.state.saved.length, 1);
});
test("the newer change to the same setting wins, whichever syncs first", async () => {
  for (const order of ["ab", "ba"]) { const c = cloud(), d = { a: device(), b: device() }; d.a.change((s) => (s.S.count = 10), T); d.b.change((s) => (s.S.count = 50), T + 1); for (const k of order + order) await d[k].sync(c); assert.equal(d.a.state.S.count, 50); assert.equal(d.b.state.S.count, 50); }
});
test("removed things stay removed", async () => {
  const c = cloud(), a = device(), b = device(); a.change((s) => { s.saved = [{ id: "s", url: "https://a.b" }]; s.S.muted = { x: true }; s.S.count = 10; }, T); await a.sync(c); await b.sync(c); assert.equal(b.state.saved.length, 1);
  b.change((s) => { s.saved = []; s.S.muted = {}; s.S.count = DEFAULTS.count; }, T + 9); await b.sync(c); await a.sync(c);
  assert.deepEqual([a.state.saved, a.state.S.muted, a.state.S.count], [[], {}, DEFAULTS.count]);
});
test("an automatic mix never replaces the one in use, but a remix does", async () => {
  const c = cloud(), a = device(), b = device(), mk = (id, auto) => ({ date: "2026-12-30", items: [{ id }], ...(auto ? { auto: true } : {}) });
  a.change((s) => (s.day = mk("remixed")), T); await a.sync(c); b.change((s) => (s.day = mk("auto", true)), T + 99); await b.sync(c); assert.equal(b.state.day.items[0].id, "remixed");
  b.change((s) => (s.day = mk("newer")), T + 200); await b.sync(c); await a.sync(c); assert.equal(a.state.day.items[0].id, "newer");
});
test("the first automatic mix of the day is kept, and a new day replaces a remix", async () => {
  const c = cloud(), a = device(), b = device(), mk = (date, id, auto) => ({ date, items: [{ id }], ...(auto ? { auto: true } : {}) });
  a.change((s) => (s.day = mk("2026-12-31", "first", true)), T); b.change((s) => (s.day = mk("2026-12-31", "second", true)), T + 5); await b.sync(c); await a.sync(c); await b.sync(c); assert.equal(b.state.day.items[0].id, "first");
  b.change((s) => (s.day = mk("2026-12-31", "remix")), T + 6); await b.sync(c); await a.sync(c); assert.equal(a.state.day.items[0].id, "remix");
  a.change((s) => (s.day = mk("2027-01-01", "next", true)), T + 7); await a.sync(c); await b.sync(c); assert.equal(b.state.day.items[0].id, "next");
});
test("nothing is written when nothing changed, and a race is retried", async () => {
  const c = cloud(), a = device(), b = device(); a.change((s) => (s.S.count = 10), T); await a.sync(c); await a.sync(c); await b.sync(c); assert.equal(c.writes(), 1);
  a.change((s) => (s.S.explore = 0.4), T + 1); b.change((s) => (s.S.fresh = 0.1), T + 1);
  await Promise.all([a.sync(c), b.sync(c)]); await a.sync(c); await b.sync(c); assert.deepEqual(a.state, b.state); assert.equal(a.state.S.explore, 0.4); assert.equal(a.state.S.fresh, 0.1);
});
test("old entries are pruned and bad ones ignored", () => {
  const now = T, p = prune({ "seen.old": [1, "2026-01-01"], "seen.new": [1, "2026-12-29"], "saved.x": [1, null], "saved.y": [now, null] }, now); assert.deepEqual(Object.keys(p).sort(), ["saved.y", "seen.new"]);
  assert.deepEqual(merge({}, { a: "junk", b: [null, 1], c: [1, 2] }), { c: [1, 2] });
  const u = unflatten({ "saved.x": [1, { id: "x", url: "javascript:alert(1)" }], "set.count": [1, "many"], "vote.y": [1, { dir: 9 }] }); assert.equal(u.saved.length, 0); assert.equal(u.S.count, DEFAULTS.count); assert.equal(u.S.liked.length, 0);
});
test("GitHub errors become clear messages", async () => {
  const s = (status) => store("o/r", "k", async () => new Response("{}", { status }));
  await assert.rejects(s(401).read(), /expired/); await assert.rejects(s(403).write({}, null), /Read and write/); await assert.rejects(s(404).write({}, null), /cannot open/);
  assert.deepEqual(await s(404).read(), { doc: {}, sha: null }); assert.equal(await s(409).write({}, "x"), false);
  await assert.rejects(store("o/r", "k", async () => { throw new TypeError("x"); }).read(), (e) => e.offline);
});
