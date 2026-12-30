// Keeps devices in step through one JSON file in a private GitHub repository.
//
// Everything is held as separate entries, each with the time it last changed: { "mix.short": [time, value] }.
// Merging keeps the newer version of every entry, so changes made on two devices at once both survive.
// A removed entry stays as [time, null] for a while, otherwise the other device would bring it back.
import { DEFAULTS, derive } from "./rank.js";

const SCALARS = ["count", "explore", "fresh", "noBait", "made", "blockWords", "base"];
const MAPS = ["mix", "weights", "muted", "sources", "langs"];
const DAY = 864e5, KEEP_REMOVED = 120 * DAY, KEEP_SEEN = 45 * DAY;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const obj = (x) => x && typeof x === "object" && !Array.isArray(x);

/** App state -> plain entries. Defaults are left out, so a fresh device has nothing to say. */
export function flatten({ S, saved, seen, day }) {
  const f = {}, put = (k, v) => { if (v !== undefined && v !== null) f[k] = JSON.parse(JSON.stringify(v)); };
  for (const k of SCALARS) if (!same(S[k], DEFAULTS[k])) put("set." + k, S[k]);
  for (const m of MAPS) for (const [k, v] of Object.entries(S[m])) if (!same(v, DEFAULTS[m][k])) put(`${m}.${k}`, v);
  S.custom.forEach((c, n) => put("custom." + c.id, { name: c.name, n }));
  for (const [l, dir] of [[S.liked, 1], [S.disliked, -1]]) for (const { id, title, d, v } of l) put("vote." + id, { dir, title, d, v });
  for (const i of saved) put("saved." + i.id, i);
  for (const [id, date] of Object.entries(seen)) put("seen." + id, date);
  if (day) put("day", day);
  return f;
}

/** Records what changed since the last call. Returns the same object when nothing did. */
export function stamp(doc, flat, now = Date.now()) {
  const out = { ...doc }; let n = 0;
  for (const [k, v] of Object.entries(flat)) if (!doc[k] || !same(doc[k][1], v)) {
    out[k] = [Math.max(now, (doc[k]?.[0] ?? 0) + 1), v]; n++;
  }
  for (const k in doc) if (!(k in flat) && doc[k][1] !== null && !k.startsWith("seen.") && k !== "day") { out[k] = [Math.max(now, doc[k][0] + 1), null]; n++; }
  return n ? out : doc;
}

/** Both devices build a mix each morning: the first one made is kept, unless someone remixes. */
function dayWins([ta, a], [tb, b]) {
  if (!a || !b || a.date !== b.date) return (a?.date ?? "") > (b?.date ?? "");
  if (!!a.auto !== !!b.auto) return !a.auto;
  return ta !== tb ? (a.auto ? ta < tb : ta > tb) : JSON.stringify(a) > JSON.stringify(b);
}
const wins = (a, b) => a[0] !== b[0] ? a[0] > b[0] : JSON.stringify(a[1]) > JSON.stringify(b[1]);
export function merge(a, b) {
  const out = { ...a };
  for (const [k, e] of Object.entries(b)) if (Array.isArray(e) && Number.isFinite(e[0]) && (!out[k] || (k === "day" ? dayWins : wins)(e, out[k]))) out[k] = e;
  return out;
}

/** Drops entries that no longer matter, so the file stays small. */
export function prune(doc, now = Date.now()) {
  return Object.fromEntries(Object.entries(doc).filter(([k, [t, v]]) => v === null ? now - t < KEEP_REMOVED : !k.startsWith("seen.") || now - Date.parse(v) < KEEP_SEEN));
}
export const equal = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((x) => b[x] && same(a[x], b[x])); };

/** Entries -> app state. Anything malformed is skipped rather than trusted. */
export function unflatten(doc) {
  const S = structuredClone(DEFAULTS), saved = [], seen = {}, custom = [], votes = []; let day = null;
  for (const [key, [t, v]] of Object.entries(doc)) {
    if (v === null) continue;
    const dot = key.indexOf("."), kind = dot < 0 ? key : key.slice(0, dot), id = key.slice(dot + 1);
    if (id === "__proto__") continue;
    if (kind === "set" && SCALARS.includes(id) && typeof v === typeof DEFAULTS[id] && Array.isArray(v) === Array.isArray(DEFAULTS[id])) S[id] = v;
    else if (MAPS.includes(kind)) S[kind][id] = v;
    else if (kind === "custom" && typeof v.name === "string") custom.push({ id, name: v.name, n: v.n, t });
    else if (kind === "vote" && obj(v) && (v.dir === 1 || v.dir === -1)) votes.push([t, v.dir, { id, title: String(v.title), d: obj(v.d) ? v.d : {}, v: v.v }]);
    else if (kind === "saved" && obj(v) && /^https?:\/\//.test(v.url)) saved.push([t, v]);
    else if (kind === "seen" && typeof v === "string") seen[id] = v;
    else if (kind === "day" && Array.isArray(v.items)) day = v;
  }
  S.custom = custom.sort((a, b) => a.n - b.n || a.t - b.t).map(({ id, name }) => ({ id, name }));
  votes.sort((a, b) => b[0] - a[0]);
  S.liked = votes.filter((x) => x[1] > 0).map((x) => x[2]); S.disliked = votes.filter((x) => x[1] < 0).map((x) => x[2]);
  return { S: derive(S), saved: saved.sort((a, b) => b[0] - a[0]).map((x) => x[1]), seen, day };
}

const b64 = (s) => { const b = new TextEncoder().encode(s); let o = ""; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(o); };

/** Talks to the GitHub contents API. `sha` makes a write fail if another device wrote first. */
export function store(repo, token, fetcher = (...a) => fetch(...a)) {
  const url = `https://api.github.com/repos/${repo}/contents/state.json`;
  const call = async (method, accept, body) => {
    let r;
    try { r = await fetcher(url, { method, cache: "no-store", headers: { Authorization: "Bearer " + token, Accept: accept, "X-GitHub-Api-Version": "2022-11-28" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
    catch { throw Object.assign(new Error("GitHub could not be reached."), { offline: true }); }
    if (r.status === 401) throw Object.assign(new Error("GitHub no longer accepts this key. It may have expired."), { auth: true });
    if (r.status === 403) throw Object.assign(new Error("The key cannot write to the sync repository. Check that Contents is set to Read and write."), { auth: true });
    return r;
  };
  return {
    async read() {
      const r = await call("GET", "application/vnd.github.object+json");
      if (r.status === 404) return { doc: {}, sha: null };
      if (!r.ok) throw new Error(`GitHub answered with error ${r.status}.`);
      const j = await r.json(); let text = "";
      if (j.content) text = new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
      else { const raw = await call("GET", "application/vnd.github.raw+json"); if (!raw.ok) throw new Error(`GitHub answered with error ${raw.status}.`); text = await raw.text(); } // files over 1 MB
      const d = JSON.parse(text); if (d.feedmixer !== 1 || !obj(d.doc)) throw new Error("The sync file is not a FeedMixer file.");
      return { doc: merge({}, d.doc), sha: j.sha };
    },
    /** False means another device wrote first: read again. */
    async write(doc, sha) {
      const r = await call("PUT", "application/vnd.github+json", { message: "Sync", content: b64(JSON.stringify({ feedmixer: 1, doc })), ...(sha ? { sha } : {}) });
      if (r.status === 409 || r.status === 422) return false;
      if (r.status === 404) throw Object.assign(new Error("The key cannot open the sync repository. Check that it was selected when you made the key."), { auth: true });
      if (!r.ok) throw new Error(`GitHub answered with error ${r.status}.`);
      return true;
    },
  };
}

/** One full exchange. `local` returns this device's entries; `apply` takes the merged ones. */
export async function exchange(remote, local, apply) {
  for (let i = 0; i < 5; i++) {
    const { doc, sha } = await remote.read(), merged = prune(merge(local(), doc));
    apply(merged);
    if (equal(merged, doc) || (await remote.write(merged, sha))) return;
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
  }
  throw new Error("Another device kept changing the sync file. It will be tried again.");
}
