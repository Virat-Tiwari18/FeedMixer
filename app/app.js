import { DEFAULTS, buildMix, buildTopics, score, teach, forget, clearLearned, upgrade, madeOf, unpack } from "./rank.js";
import { readSource } from "./source-rules.js";
import { flatten, stamp, unflatten, exchange, store } from "./sync.js";
import { drawMap } from "./map.js";

const $ = (q) => document.querySelector(q);
// All feed text goes in as text nodes, never as HTML.
const h = (tag, a = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(a)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") Object.assign(e.style, v);
    else if (k === "value" || k === "checked") e[k] = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true && !k.startsWith("aria-") ? "" : v);
  }
  e.append(...kids.flat(3).filter((k) => k != null && k !== false));
  return e;
};
const load = (k, d) => { try { return JSON.parse(localStorage.getItem("fm:" + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem("fm:" + k, JSON.stringify(v)); if (/^(settings|seen|saved|day)$/.test(k)) noteChange(k); } catch { toast("This browser is out of storage, so that change was not kept."); } };
const today = () => new Date().toLocaleDateString("en-CA");
const without = (o, id) => { const { [id]: _, ...r } = o; return r; };

let S = load("settings", null); S = S ? upgrade({ ...structuredClone(DEFAULTS), base: undefined, ...S }) : structuredClone(DEFAULTS);
let seen = load("seen", {}), saved = load("saved", []), day = load("day", null);
let feed, topics, list = [], view = location.hash.slice(1) || "today", selected = null, stale = false;
const openWhy = new Set();
const FORMATS = { short: "Shorts", long: "Long videos", article: "Articles", image: "Image posts", post: "Text posts" };
const PLACE = { youtube: "YouTube", web: "Web", telegram: "Telegram", mastodon: "Mastodon", bluesky: "Bluesky", hackernews: "Hacker News" };
const LANG = { zh: "Chinese", ru: "Russian" };

let tt;
function toast(m, undo) {
  const t = $("#toast");
  t.replaceChildren(m, undo ? h("button", { onclick: () => { undo(); t.replaceChildren(); } }, "Undo") : "");
  clearTimeout(tt); tt = setTimeout(() => t.replaceChildren(), 6000);
}
function setS(patch) { S = { ...S, ...patch }; save("settings", S); topics = buildTopics(feed, S); stale = true; render(true); }

function makeDay(fresh) {
  if (!fresh && day?.date === today()) {
    const by = new Map(feed.items.map((i) => [i.id, i]));
    const kept = day.items.filter((d) => by.has(d.id)).map((d) => ({ ...score(by.get(d.id), S, topics), explore: d.explore }));
    if (kept.length && kept.length >= day.items.length * 0.5) { list = kept; return; }
  }
  const past = new Set(Object.keys(seen).filter((id) => seen[id] !== today()));
  list = buildMix(feed, S, { seen: past }).list; stale = false;
  if (!fresh && day?.date === today()) return; // this feed lacks most of a synced mix: show a stand-in, but do not replace it
  day = { date: today(), items: list.map((r) => ({ id: r.item.id, explore: r.explore })), ...(fresh ? {} : { auto: true }) }; save("day", day);
}
const remix = () => { makeDay(true); go("today"); };

const ago = (d) => {
  const m = (Date.now() - new Date(d)) / 6e4;
  return m < 60 ? "just now" : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 43200 ? `${Math.round(m / 1440)} d ago` : new Date(d).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};
// The post's colour is the blend of the topics that earned its place.
const blend = (r) => h("span", { class: "blend", "aria-hidden": "true" }, r.parts.filter((p) => p.topic && p.value > 0.02).slice(0, 2).map((p) => {
  const d = `${14 + 16 * p.value}px`; return h("i", { style: { background: p.topic.color, width: d, height: d } });
}));

function why(r) {
  const src = r.item.source, m = madeOf(r.item, S), own = S.sources[src]?.made;
  const max = Math.max(...r.parts.map((p) => Math.abs(p.value)), 0.01);
  const patch = (o) => setS({ sources: { ...S.sources, [src]: { ...S.sources[src], ...o } } });
  return h("div", { class: "why" },
    r.explore && h("p", {}, "This is one of today's discovery picks, from outside your strongest interests."),
    h("dl", {},
      r.parts.map((p) => [h("dt", {}, p.label), h("dd", {},
        h("span", { class: "bar", style: { width: `${(Math.abs(p.value) / max) * 100}%`, background: p.topic?.color ?? (p.value < 0 ? "var(--neg)" : "var(--ink)") } }),
        h("b", {}, (p.value < 0 ? "−" : "+") + Math.abs(Math.round(p.value * 100))))]),
      h("dt", { class: "total" }, "Score"), h("dd", { class: "total" }, h("b", {}, r.parts.reduce((s, p) => s + Math.round(p.value * 100), 0)))),
    h("p", {}, { ai: "AI-made. ", human: "Human-made. ", unknown: "AI or human: unknown. " }[m.made], m.evidence + "."),
    h("div", { class: "row" },
      h("button", { "aria-pressed": own === "human", onclick: () => patch({ made: own === "human" ? undefined : "human" }) }, "Mark source as human"),
      h("button", { "aria-pressed": own === "ai", onclick: () => patch({ made: own === "ai" ? undefined : "ai" }) }, "Mark source as AI"),
      h("button", { onclick: () => { const sources = S.sources; patch({ off: true }); toast(`${src} is hidden from your next mix.`, () => setS({ sources })); } }, "Hide this source")));
}

const taught = ({ liked, disliked, base, learned }) => ({ liked, disliked, base, learned });
function vote(item, mine, dir) {
  const old = taught(S);
  setS(taught(dir === mine ? forget(S, item.id) : teach(S, item, topics, dir)));
  if (dir !== mine) toast(dir > 0 ? "Your interests moved towards this." : "Your interests moved away from this.", () => setS(old));
}

function play(e, i, title) {
  const b = e.currentTarget;
  const f = h("iframe", { src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(i.embed)}?autoplay=1&rel=0&playsinline=1`, title, allow: "autoplay; encrypted-media; fullscreen; picture-in-picture", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" });
  b.replaceWith(h("div", { class: b.className + " playing" }, f));
}

function card(r) {
  const i = r.item, title = i.en?.[0] || i.title, sum = i.en?.[1] || i.summary, made = madeOf(i, S).made;
  const mine = S.liked.some((x) => x.id === i.id) ? 1 : S.disliked.some((x) => x.id === i.id) ? -1 : 0;
  const isSaved = saved.some((x) => x.id === i.id), open = openWhy.has(i.id);
  const img = i.image && h("img", { src: i.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (e) => e.target.closest(".media")?.remove() });
  const media = img && (i.embed
    ? h("button", { class: `media ${i.format}`, "aria-label": `Play ${title}`, onclick: (e) => play(e, i, title) }, img, h("span", { class: "play", "aria-hidden": "true" }))
    : h("a", { class: `media ${i.format}`, href: i.url, target: "_blank", rel: "noopener noreferrer", tabindex: -1, "aria-hidden": "true" }, img));
  return h("article", { class: `card ${i.format}`, "data-id": i.id }, media || null, h("div", { class: "body" },
    h("p", { class: "meta" }, h("span", {}, i.source), i.platform !== "web" && PLACE[i.platform] !== i.source && h("span", {}, PLACE[i.platform]), h("span", {}, ago(i.date)),
      made !== "unknown" && h("span", { class: "tag" }, made === "ai" ? "AI-made" : "Human-made"), r.explore && h("span", { class: "tag" }, "Discovery")),
    h("h2", {}, h("a", { href: i.url, target: "_blank", rel: "noopener noreferrer" }, title)),
    i.en && i.en[0] !== i.title && h("p", { class: "orig" }, h("span", { lang: i.lang }, i.title), ` (rough machine translation from ${LANG[i.lang]})`),
    sum && h("p", { class: "sum", lang: i.en && !i.en[1] ? i.lang : false }, sum),
    h("div", { class: "row acts" },
      h("button", { class: "whybtn", "aria-expanded": String(open), onclick: () => { open ? openWhy.delete(i.id) : openWhy.add(i.id); render(true); } }, blend(r), "Why this?"),
      h("button", { "aria-pressed": mine === 1, onclick: () => vote(i, mine, 1) }, "More"),
      h("button", { "aria-pressed": mine === -1, onclick: () => vote(i, mine, -1) }, "Less"),
      h("button", { "aria-pressed": isSaved, onclick: () => {
        const { vec, v, ...keep } = i;
        saved = isSaved ? saved.filter((x) => x.id !== i.id) : [keep, ...saved]; save("saved", saved); render(true);
      } }, isSaved ? "Saved" : "Save")),
    open && why(r)));
}

let io;
function progress() {
  const e = $("#prog"); if (!e) return;
  const n = list.filter((r) => seen[r.item.id] === today()).length;
  e.firstChild.style.width = `${(n / (list.length || 1)) * 100}%`; e.setAttribute("aria-valuenow", n);
  $("#progt").textContent = `${n} of ${list.length} seen`;
}
const staleNote = () => stale && h("p", { class: "note" }, "Your changes apply from tomorrow.", h("button", { class: "solid", onclick: remix }, "Remix today"));

function vToday() {
  const out = h("section", {},
    h("div", { class: "head" }, h("h2", { class: "big" }, new Date().toLocaleDateString(undefined, { weekday: "long" })),
      h("div", {}, h("div", { id: "prog", role: "progressbar", "aria-label": "Posts seen today", "aria-valuemin": 0, "aria-valuemax": list.length }, h("i")), h("span", { id: "progt" }))),
    Date.now() - new Date(feed.generated) > 864e5 && h("p", { class: "note" }, `Posts were last collected ${ago(feed.generated)}. The scheduled collection may have stopped.`),
    staleNote(), list.map(card),
    list.length ? h("div", { class: "end" }, h("h2", {}, "That's today's mix."), h("p", {}, "A new one is ready tomorrow."))
      : [h("p", { class: "empty" }, "Nothing passes your filters. Loosen the AI filter, the format mix or your blocked words on the Interests page, then remix."), h("button", { class: "solid", onclick: remix }, "Remix today")]);
  io?.disconnect();
  io = new IntersectionObserver((es) => {
    let c = false;
    for (const e of es) if (e.isIntersecting && !seen[e.target.dataset.id]) { seen[e.target.dataset.id] = today(); c = true; }
    if (c) { save("seen", seen); progress(); }
  }, { rootMargin: "-45% 0px -45% 0px" });
  out.querySelectorAll(".card").forEach((c) => io.observe(c));
  queueMicrotask(progress);
  return out;
}

function slider(label, value, on, { min = 0, max = 100, step = 1, fmt = (x) => x } = {}) {
  const o = h("output", {}, fmt(value));
  return h("label", { class: "slide" }, h("span", {}, label), o,
    h("input", { type: "range", min, max, step, value, "aria-label": label, oninput: (e) => (o.textContent = fmt(+e.target.value)), onchange: (e) => on(+e.target.value) }));
}

function mapPanel() {
  const counts = {};
  for (const r of list) { const id = r.parts.find((p) => p.topic)?.topic.id; if (id) counts[id] = (counts[id] ?? 0) + 1; }
  const t = topics.find((x) => x.id === selected), moved = t && Math.abs(t.learned) >= 0.01;
  // Setting a strength by hand replaces whatever was learned for that topic.
  const set = (id, v) => { selected = id; setS({ ...taught(clearLearned(S, id)), weights: { ...S.weights, [id]: +v.toFixed(2) } }); };
  const add = (e) => {
    e.preventDefault(); const n = e.target.n.value.trim(); if (!n) return;
    if (topics.some((x) => x.name.toLowerCase() === n.toLowerCase())) return toast(`${n} is already on your map.`);
    selected = "c" + Date.now(); setS({ custom: [...S.custom, { id: selected, name: n }] });
  };
  return h("section", { class: "mapbox" }, h("h2", {}, "Interest map"),
    h("p", { class: "hint" }, "Drag a bubble to resize it, or tap it for details. A dashed ring marks your setting when feedback has moved it."),
    drawMap(topics, counts, selected, { onSelect: (id) => { selected = selected === id ? null : id; render(true); }, onSet: set }),
    t && h("div", { class: "panel" }, h("h3", {}, h("i", { class: "dot", style: { background: t.color } }), t.name),
      !t.muted && slider("Strength", Math.round(t.eff * 100), (v) => set(t.id, v / 100)),
      h("p", {}, t.custom && `Found in ${t.hits} collected ${t.hits === 1 ? "post" : "posts"}. `, `${counts[t.id] ?? 0} in today's mix. `,
        moved ? `Your feedback moved it ${t.learned > 0 ? "up" : "down"} by ${Math.abs(Math.round(t.learned * 100))}.` : "Your feedback has not moved it."),
      h("div", { class: "row" },
        h("button", { onclick: () => setS({ muted: t.muted ? without(S.muted, t.id) : { ...S.muted, [t.id]: true } }) }, t.muted ? "Unmute" : "Mute"),
        moved && h("button", { onclick: () => setS(taught(clearLearned(S, t.id))) }, "Undo learning"),
        t.custom && h("button", { onclick: () => { selected = null; setS({ custom: S.custom.filter((c) => c.id !== t.id), weights: without(S.weights, t.id), ...taught(clearLearned(S, t.id)), muted: without(S.muted, t.id) }); } }, "Remove topic"))),
    h("form", { class: "row", onsubmit: add }, h("input", { name: "n", placeholder: "Add a topic, such as Godot", "aria-label": "New topic", maxlength: 40 }), h("button", {}, "Add topic")));
}

const IN_APP = navigator.userAgent.includes("FeedMixerApp/");
// ---- Sync: see sync.js for how entries are merged.
const SYNC_REPO = "Virat-Tiwari18/feedmixer-sync";
let doc = load("doc", {}), key = load("key", null), sync = { state: key ? "idle" : "off", at: load("syncedAt", 0), error: "" }, timer, noting;
function note() { noting = false; const n = stamp(doc, flatten({ S, saved, seen, day })); if (n !== doc) { doc = n; save("doc", doc); return true; } }
function noteChange(k) {
  if (!noting) { noting = true; queueMicrotask(note); }
  if (key) soon(k === "seen" ? 20000 : 2500);
}
let due = 0;
function soon(ms) { const t = Date.now() + ms; if (timer && due <= t) return; clearTimeout(timer); due = t; timer = setTimeout(syncNow, ms); }

let running;
function syncNow() {
  clearTimeout(timer); timer = null;
  if (!key) return Promise.resolve();
  return (running ??= (async () => {
    const used = key; sync.state = "busy"; showSync();
    try { await exchange(store(SYNC_REPO, used), () => { note(); return doc; }, (m) => { if (key === used) take(m); }); sync = { state: "idle", at: Date.now(), error: "" }; save("syncedAt", sync.at); }
    catch (e) { sync = { ...sync, state: "error", error: e.message, auth: e.auth }; if (!e.auth && !document.hidden) soon(60000); }
    finally { running = null; showSync(); }
  })());
}
/** Puts merged entries into use. The screen is only redrawn when something visible changed. */
function take(merged) {
  const was = JSON.stringify([S, saved]), wasDay = JSON.stringify(day?.items);
  doc = merged; save("doc", doc);
  const n = unflatten(doc); S = n.S; saved = n.saved; seen = n.seen; day = n.day ?? day;
  for (const [k, v] of [["settings", S], ["saved", saved], ["seen", seen], ["day", day]]) localStorage.setItem("fm:" + k, JSON.stringify(v));
  if (!feed || !topics) return;
  topics = buildTopics(feed, S);
  const newDay = JSON.stringify(day?.items) !== wasDay; if (newDay) makeDay();
  if (newDay || JSON.stringify([S, saved]) !== was) redraw(); else progress();
}
// Do not pull the page out from under someone who is typing or dragging.
function redraw() { if (document.querySelector("input:focus:not([type=radio], [type=checkbox]), .node:active, input[type=range]:active")) setTimeout(redraw, 1500); else render(true); }

const syncText = () => sync.state === "busy" ? "Syncing…" : sync.state === "error" ? `Not synced. ${sync.error}` : sync.at ? `Synced ${ago(sync.at)}.` : "Connected.";
function showSync() { const e = $("#syncmsg"); if (e) { e.textContent = syncText(); e.classList.toggle("bad", sync.state === "error"); } }
function syncPanel() {
  if (key) return h("div", { class: "sync" }, h("p", { id: "syncmsg", role: "status", class: sync.state === "error" ? "bad" : "" }, syncText()),
    h("p", { class: "hint" }, "Interests, votes, saved posts and today's mix are shared with your other connected devices through a private GitHub repository."),
    h("div", { class: "row" }, h("button", { onclick: syncNow }, "Sync now"), h("button", { onclick: () => { key = null; localStorage.removeItem("fm:key"); sync = { state: "off", at: 0, error: "" }; localStorage.removeItem("fm:syncedAt"); render(true); toast("Disconnected. Everything stays on this device."); } }, "Disconnect")));
  const msg = h("p", { class: "meta bad", role: "alert" });
  const connect = async (e) => {
    e.preventDefault(); const k = e.target.k.value.trim(), b = e.target.querySelector("button"); msg.textContent = "";
    if (/^gh[a-z]_/.test(k)) return void (msg.textContent = "That key opens far more than FeedMixer needs. Use the link above to make a limited one.");
    if (!/^github_pat_\w{30,}$/.test(k)) return void (msg.textContent = "That does not look like a key from the link above. It starts with github_pat_.");
    b.disabled = true; b.textContent = "Connecting…"; key = k; await syncNow();
    if (sync.state === "error") { msg.textContent = sync.error; key = null; sync = { state: "off", at: 0, error: "" }; clearTimeout(timer); timer = null; b.disabled = false; b.textContent = "Connect"; return; }
    save("key", k); render(true); toast("Connected. Do the same on your other device.");
  };
  const link = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({ name: "FeedMixer " + (/Android/.test(navigator.userAgent) ? "phone" : "PC"), description: "Lets FeedMixer sync between my devices", expires_in: "366", contents: "write" });
  return h("form", { class: "sync", onsubmit: connect }, h("p", { class: "hint" }, "Set this up once on each device. Each one gets its own key, which can only open your private sync repository."),
    h("ol", {}, h("li", {}, h("a", { href: link, target: "_blank", rel: "noopener noreferrer" }, "Open the key page on GitHub"), "."), h("li", {}, "Under Repository access, choose Only select repositories, then feedmixer-sync."), h("li", {}, "Press Generate token, copy it and paste it here.")),
    h("label", { class: "field" }, "Key", h("div", { class: "row" }, h("input", { name: "k", type: "password", autocomplete: "off", placeholder: "github_pat_…" }), h("button", {}, "Connect"))), msg);
}

function votes() {
  const moved = topics.filter((t) => Math.abs(t.learned) >= 0.005).sort((a, b) => Math.abs(b.learned) - Math.abs(a.learned));
  const all = [...S.liked.map((e) => [e, "More"]), ...S.disliked.map((e) => [e, "Less"])], name = (id) => topics.find((t) => t.id === id)?.name;
  const pts = (v) => (v > 0 ? "+" : "−") + Math.max(1, Math.abs(Math.round(v * 100)));
  if (!all.length && !moved.length) return h("p", { class: "hint" }, "Nothing yet. Press More or Less on a post and its effect shows up here.");
  return [
    moved.length > 0 && h("dl", { class: "moves" }, moved.map((t) => [h("dt", {}, t.name), h("dd", {}, h("span", { class: "axis" }, h("i", { style: { background: t.color, width: `${(Math.abs(t.learned) / Math.max(0.1, Math.abs(moved[0].learned))) * 50}%`, [t.learned > 0 ? "left" : "right"]: "50%" } })), h("b", {}, pts(t.learned)))])),
    all.length > 0 && h("details", {}, h("summary", {}, `${all.length} ${all.length === 1 ? "vote" : "votes"}`), all.map(([e, side]) => h("div", { class: "line" },
      h("div", {}, h("b", {}, e.title), h("p", { class: "meta" }, h("span", {}, side), Object.entries(e.d ?? {}).filter(([id]) => name(id)).map(([id, v]) => h("span", {}, `${name(id)} ${pts(v)}`)))),
      h("button", { "aria-label": `Forget vote on ${e.title}`, onclick: () => { const old = taught(S); votesOpen = true; setS(taught(forget(S, e.id))); toast("Vote forgotten.", () => setS(old)); } }, "Forget"))))];
}
let votesOpen = false;

function exportFile() {
  // The Android app has no download folder of its own, so it opens a save dialog instead.
  if (IN_APP) return void prompt("feedmixer:export", JSON.stringify({ feedmixer: 1, settings: S, saved, seen }));
  const u = URL.createObjectURL(new Blob([JSON.stringify({ feedmixer: 1, settings: S, saved, seen })], { type: "application/json" }));
  h("a", { href: u, download: `feedmixer-${today()}.json` }).click(); setTimeout(() => URL.revokeObjectURL(u), 1e4);
}
async function importFile(e) {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (d.feedmixer !== 1 || !d.settings || typeof d.settings !== "object") throw 0;
    saved = Array.isArray(d.saved) ? d.saved.filter((i) => /^https?:/.test(i.url)) : []; seen = d.seen ?? {};
    save("saved", saved); save("seen", seen); setS(upgrade({ ...structuredClone(DEFAULTS), base: undefined, ...d.settings })); toast("Imported. Remix today to use it now.");
  } catch { toast("That is not a FeedMixer export file."); }
}

function vTune() {
  const known = { ai: 0, human: 0, unknown: 0 }; for (const i of feed.items) known[madeOf(i, S).made]++;
  const sum = Object.values(S.mix).reduce((a, b) => a + b, 0);
  const seg = (legend, opts) => h("fieldset", {}, h("legend", {}, legend), h("div", { class: "seg" }, opts.map(([a, l]) => h("label", {}, h("input", a), h("span", {}, l)))));
  return h("section", { class: "tune" }, mapPanel(), h("div", { class: "controls" }, staleNote(),
    h("h2", {}, "What your votes taught it"), votes(),
    h("h2", {}, "AI or human"),
    seg("Show", [["all", "Everything"], ["hideAI", "Hide AI-made"], ["humanOnly", "Only human-made"]].map(([v, l]) => [{ type: "radio", name: "made", "aria-label": l, checked: S.made === v, onchange: () => setS({ made: v }) }, l])),
    h("p", { class: "hint" }, `Of ${feed.items.length} collected posts, ${known.human} are listed as human-made, ${known.ai} are declared AI-made and ${known.unknown} are unknown. Labels come from creators' own words and from sources marked by hand, not from guessing. A post about AI is not counted as AI-made.`),
    h("h2", {}, "Daily mix"), slider("Posts per day", S.count, (count) => setS({ count }), { min: 10, max: 60, step: 5 }),
    Object.entries(FORMATS).map(([k, l]) => slider(l, S.mix[k], (v) => setS({ mix: { ...S.mix, [k]: v } }), { max: 60, step: 5, fmt: (v) => `${Math.round((v / (sum - S.mix[k] + v || 1)) * 100)}%` })),
    h("h2", {}, "Algorithm"),
    slider("Discovery", Math.round(S.explore * 100), (v) => setS({ explore: v / 100 }), { max: 50, step: 5, fmt: (v) => v + "%" }),
    slider("Prefer new posts", Math.round(S.fresh * 100), (v) => setS({ fresh: v / 100 }), { step: 10 }),
    slider("Push down clickbait and promos", Math.round(S.noBait * 100), (v) => setS({ noBait: v / 100 }), { step: 10 }),
    seg("Languages", [["en", "English"], ["zh", "Chinese"], ["ru", "Russian"]].map(([k, l]) => [{ type: "checkbox", "aria-label": l, checked: S.langs[k] !== false, onchange: (e) => setS({ langs: { ...S.langs, [k]: e.target.checked } }) }, l])),
    h("label", { class: "field" }, "Never show posts containing", h("input", { value: S.blockWords.join(", "), placeholder: "Words separated by commas", onchange: (e) => setS({ blockWords: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }) })),
    h("h2", {}, "Sync phone and PC"), syncPanel(),
    h("h2", {}, "Backup"),
    h("p", { class: "hint" }, "Export your interests and saved posts to a file, or replace what is here with one."),
    h("div", { class: "row" }, h("button", { onclick: exportFile }, "Export"),
      h("label", { class: "btn" }, "Import", h("input", { type: "file", "aria-label": "Import", accept: "application/json,.json", onchange: importFile })),
      h("button", { onclick: () => { const old = S; setS(structuredClone(DEFAULTS)); toast("Interests reset to the starting set.", () => setS(old)); } }, "Reset interests"))));
}

function vSaved() {
  const remove = (i) => { const old = saved; const put = (x) => { saved = x; save("saved", x); render(true); }; put(saved.filter((x) => x.id !== i.id)); toast("Removed.", () => put(old)); };
  return h("section", {}, h("h2", { class: "big" }, "Saved"), saved.length ? saved.map((i) => h("article", { class: "line" },
    h("div", {}, h("h3", {}, h("a", { href: i.url, target: "_blank", rel: "noopener noreferrer" }, i.en?.[0] || i.title)), h("p", { class: "meta" }, h("span", {}, i.source), h("span", {}, FORMATS[i.format]))),
    h("button", { "aria-label": `Remove ${i.title}`, onclick: () => remove(i) }, "Remove"))) : h("p", { class: "empty" }, "Press Save on a post to keep it here."));
}

// The site has no server, so a request becomes a GitHub issue that a job checks and acts on.
const REPO = "https://github.com/Virat-Tiwari18/FeedMixer";
let shared = new URLSearchParams(location.search).get("add") ?? "";
function addForm() {
  const msg = h("p", { class: "meta bad", role: "alert" });
  const submit = (e) => {
    e.preventDefault(); const r = readSource(e.target.u.value); msg.textContent = r.error ?? ""; if (r.error) return;
    shared = ""; e.target.u.value = "";
    h("a", { href: `${REPO}/issues/new?title=${encodeURIComponent("Add source: " + r.url)}&body=${encodeURIComponent("Press Create to add this source to FeedMixer. The answer appears here in a few minutes.")}`, target: "_blank", rel: "noopener noreferrer" }).click();
  };
  return h("form", { class: "add", onsubmit: submit }, h("label", { class: "field" }, "Add a source", h("div", { class: "row" }, h("input", { name: "u", value: shared, placeholder: "Link to a channel, video or website", inputmode: "url", autocapitalize: "off", maxlength: 500 }), h("button", {}, "Add source"))), msg,
    h("p", { class: "hint" }, "Works with YouTube, websites, public Telegram channels and Mastodon tags. GitHub opens to confirm it, so sign in there as the owner of this app. Requests are public."));
}

const ZH = { gamedesign: "游戏设计", gamedev: "游戏开发", indie: "独立游戏", gameart: "游戏美术", industrial: "工业设计", furniture: "家具设计", making: "手工制作 3D打印", gadgets: "数码评测", uiux: "UI设计", graphic: "平面设计", trends: "设计趋势", spaces: "建筑设计", aiwork: "AI工作流", ainews: "人工智能", graphics: "Blender 3D", career: "设计作品集" };
function vSources() {
  const g = {};
  for (const s of feed.sources) { const x = (g[s.name] ??= { ...s, count: 0, ok: false }); x.count += s.count; x.ok ||= s.ok; if (!s.ok) x.error = s.error; }
  const hidden = Object.keys(S.sources).filter((n) => S.sources[n].off && !g[n]);
  const toggle = (n) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: !S.sources[n]?.off, "aria-label": `Show ${n}`, onchange: (e) => setS({ sources: { ...S.sources, [n]: { ...S.sources[n], off: !e.target.checked } } }) }), "Show");
  const groups = {}; for (const s of Object.values(g)) (groups[s.platform] ??= []).push(s);
  return h("section", {}, h("h2", { class: "big" }, "Sources"), h("p", { class: "hint" }, `Collected ${ago(feed.generated)}, without any logins.`), addForm(),
    Object.entries(groups).sort().map(([p, l]) => [h("h3", { class: "grp" }, PLACE[p]), l.map((s) => h("div", { class: "line" },
      h("div", {}, h("b", {}, s.name), h("p", { class: s.ok ? "meta" : "meta bad" }, s.ok ? `${s.count} posts found` : `Not responding (${s.error})`)), /^(youtube|web|telegram)$/.test(p) && toggle(s.name)))]),
    hidden.length > 0 && [h("h3", { class: "grp" }, "Hidden accounts"), hidden.map((n) => h("div", { class: "line" }, h("b", {}, n), toggle(n)))],
    h("h3", { class: "grp" }, "Search Bilibili yourself"), h("p", { class: "hint" }, "Bilibili refuses automated readers, so it cannot be part of the mix. These open its own search in Chinese."),
    h("div", { class: "row links" }, topics.filter((t) => !t.muted && ZH[t.id]).sort((a, b) => b.eff - a.eff).slice(0, 8).map((t) =>
      h("a", { class: "btn", href: "https://search.bilibili.com/all?keyword=" + encodeURIComponent(ZH[t.id]), target: "_blank", rel: "noopener noreferrer" }, t.name))));
}

const VIEWS = { today: ["Today", vToday], tune: ["Interests", vTune], saved: ["Saved", vSaved], sources: ["Sources", vSources] };
function go(v) { view = v; if (location.hash.slice(1) !== v) history.pushState(null, "", "#" + v); render(); scrollTo(0, 0); }

// A redraw should not lose the keyboard position.
function focusKey() {
  const a = document.activeElement, topic = a?.closest?.("[data-topic]")?.dataset.topic, c = a?.closest?.("[data-id]");
  if (topic) return () => document.querySelector(`[data-topic="${CSS.escape(topic)}"]`);
  if (c) { const id = c.dataset.id, n = [...c.querySelectorAll(".body button")].indexOf(a); return () => document.querySelector(`[data-id="${CSS.escape(id)}"]`)?.querySelectorAll(".body button")[n]; }
  const l = a?.getAttribute?.("aria-label"); return l ? () => document.querySelector(`[aria-label="${CSS.escape(l)}"]`) : () => null;
}
function render(keep) {
  if (!VIEWS[view]) view = "today";
  const y = scrollY, refocus = focusKey();
  if (view === "today") list = list.map((r) => ({ ...score(r.item, S, topics), explore: r.explore }));
  $("#nav").replaceChildren(...Object.entries(VIEWS).map(([k, [l]]) => h("a", { href: "#" + k, "aria-current": view === k ? "page" : false, onclick: (e) => { e.preventDefault(); go(k); } }, l)));
  const next = VIEWS[view][1](), live = [...document.querySelectorAll(".card:has(.playing)")];
  if (!(keep && view === "today" && live.length && patchToday(next, live))) $("#main").replaceChildren(next);
  $("#side").replaceChildren(...(view === "today" ? [mapPanel()] : []));
  document.body.dataset.view = view;
  const v = $("details"); if (v) { v.open = votesOpen; v.addEventListener("toggle", () => (votesOpen = v.open)); }
  if (keep) { scrollTo(0, y); refocus()?.focus({ preventScroll: true }); }
}
// Keep a playing video alive while the page around it updates.
function patchToday(next, live) {
  const cur = $("#main").firstElementChild, ids = new Set(live.map((c) => c.dataset.id));
  const pairs = [...next.querySelectorAll(".card")].map((n) => [cur.querySelector(`[data-id="${CSS.escape(n.dataset.id)}"]`), n]);
  if (pairs.some(([o]) => !o)) return false;
  for (const [o, n] of pairs) { if (ids.has(n.dataset.id)) o.querySelector(".body").replaceWith(n.querySelector(".body")); else o.replaceWith(n); }
  cur.querySelectorAll(":scope > .note").forEach((n) => n.remove());
  cur.querySelector(".head").after(...next.querySelectorAll(":scope > .note"));
  cur.querySelectorAll(".card").forEach((c) => io.observe(c));
  return true;
}
addEventListener("popstate", () => { view = location.hash.slice(1) || "today"; render(); });
// A home-screen app can stay open for days, so start a new mix when it comes back on a new day.
document.addEventListener("visibilitychange", () => { if (document.hidden) { if (key && timer) syncNow(); return; }
  if (day && day.date !== today()) start(); else if (feed) syncNow();
});
setInterval(() => { if (!document.hidden && feed) syncNow(); }, 120000);

async function start() {
  try {
    const r = await fetch("data/feed.json", { cache: "no-cache" }); if (!r.ok) throw new Error(r.status);
    const f = await r.json(); for (const i of f.items) i.vec = unpack(i.v);
    feed = f;
  } catch {
    if (!feed) return $("#main").replaceChildren(h("p", { class: "empty" }, "The feed did not load. Check your connection, then try again."), h("button", { class: "solid", onclick: start }, "Try again"));
  }
  const cut = new Date(Date.now() - 420 * 864e5).toLocaleDateString("en-CA");
  for (const id in seen) if (seen[id] < cut) delete seen[id];
  topics = buildTopics(feed, S);
  // On a new day, give the other device's mix a moment to arrive before building one here.
  const first = syncNow(); if (key && day?.date !== today()) await Promise.race([first, new Promise((r) => setTimeout(r, 4000))]);
  makeDay(); render();
}
start();
if (!IN_APP && "serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
