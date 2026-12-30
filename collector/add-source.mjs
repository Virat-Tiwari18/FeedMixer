// Checks one requested source and adds it to config/sources.json.
// Usage: REQUEST="https://…" node collector/add-source.mjs   (prints the reply; exit code 1 means nothing was added)
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readSource } from "../app/source-rules.js";
import * as P from "./parse.mjs";

const UA = "FeedMixer/0.1 (personal feed reader)";
const stop = (m) => { throw Object.assign(new Error(m), { friendly: true }); };

async function get(url) {
  let r; try { r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(25000) }); } catch { stop(`${new URL(url).hostname} did not answer.`); }
  if (!r.ok) stop(`${new URL(url).hostname} answered with error ${r.status}.`);
  const t = await r.text(); if (t.length > 15e6) stop("That page is too large to be a feed.");
  return { t, url: r.url };
}
const langOf = (items) => { const c = {}; for (const i of items.slice(0, 10)) { const l = P.langOf(`${i.title} ${i.summary}`, "en"); if (l) c[l] = (c[l] ?? 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0]; };
const nameOf = (s, fallback) => P.clip(P.plain(s ?? "").replace(/\s+/g, " "), 60) || fallback;

/** Returns [section, entry]. `fetchText` is replaceable so this can be tested offline. */
export async function resolve(text, fetchText = get) {
  const s = readSource(text); if (s.error) stop(s.error);

  if (s.kind === "youtube") {
    let id = s.url.match(/\/channel\/(UC[\w-]{22})/)?.[1], page = s.url;
    if (!id) {
      if (/youtu\.be\/|\/watch\?|\/shorts\/|\/live\//.test(s.url)) page = JSON.parse((await fetchText("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(s.url))).t).author_url; // a video: use its channel
      const { t } = await fetchText(page);
      id = (t.match(/<link rel="canonical" href="[^"]*\/channel\/(UC[\w-]{22})"/) ?? t.match(/"externalId":"(UC[\w-]{22})"/))?.[1];
      if (!id) stop("That is not a YouTube channel or video.");
    }
    const { t } = await fetchText("https://www.youtube.com/feeds/videos.xml?channel_id=" + id);
    const name = nameOf(t.replace(/<entry>[\s\S]*/, "").match(/<title>([^<]*)/)?.[1], id), lang = langOf(P.parseYoutube(t, { name }, false));
    return ["youtube", { name, id, ...(lang === "zh" || lang === "ru" ? { lang } : {}) }];
  }
  if (s.kind === "telegram") {
    const { t } = await fetchText(s.url), items = P.parseTelegram(t, { name: s.id, lang: "en" });
    if (!items.length) stop(`@${s.id} has no public preview, so its posts cannot be read.`);
    return ["telegram", { name: nameOf(t.match(/<meta property="og:title" content="([^"]*)/)?.[1], s.id), id: s.id, lang: langOf(items) ?? stop("That channel is not in English, Chinese or Russian.") }];
  }
  if (s.kind === "mastodon") {
    const { t } = await fetchText(`https://${s.host}/api/v1/timelines/tag/${encodeURIComponent(s.tag)}?limit=20`);
    if (!Array.isArray(JSON.parse(t))) stop("That server does not share its tags publicly.");
    return ["mastodon", { host: s.host, tag: s.tag }];
  }
  const parse = ({ t, url }) => { try { const items = P.parseRss(t, { name: "", url, lang: "en" }); return items.length ? { t, url, items } : null; } catch { return null; } };
  const first = await fetchText(s.url); let feed = parse(first);
  if (!feed) {
    const link = (first.t.match(/<link\b[^>]*>/gi) ?? []).find((l) => /application\/(rss|atom)\+xml/i.test(l) && !/comments/i.test(l))?.match(/href=["']([^"']+)/i)?.[1];
    if (!link) stop("That site does not offer a feed, so its posts cannot be collected.");
    const next = P.safeUrl(link, first.url); if (readSource(next).error) stop("That site's feed cannot be used.");
    feed = parse(await fetchText(next)) ?? stop("That site's feed is empty or broken.");
  }
  const lang = langOf(feed.items) ?? stop("That site is not in English, Chinese or Russian.");
  const head = feed.t.replace(/<(item|entry)[\s>][\s\S]*/, "");
  return ["rss", { name: nameOf(head.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, ""), new URL(feed.url).hostname), url: feed.url, lang }];
}

const key = (e) => (e.id ?? e.url ?? `${e.host}#${e.tag}`).toLowerCase().replace(/\/$/, "");
/** Adds the entry unless it is already there. Names must be unique, because the app hides and marks sources by name. */
export function add(config, section, entry) {
  if (config[section].some((e) => key(e) === key(entry))) stop(`${entry.name ?? "#" + entry.tag} is already one of your sources.`);
  const names = new Set(Object.values(config).flat().map((e) => e.name));
  if (names.has(entry.name)) entry = { ...entry, name: `${entry.name} (${section === "rss" ? "site" : section})` };
  return { ...config, [section]: [...config[section], entry] };
}
export const format = (c) => "{\n" + Object.entries(c).map(([k, l]) => ` ${JSON.stringify(k)}: [\n${l.map((e) => "  " + JSON.stringify(e)).join(",\n")}\n ]`).join(",\n") + "\n}\n";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = new URL("../config/sources.json", import.meta.url);
  try {
    const [section, entry] = await resolve(process.env.REQUEST ?? "");
    await writeFile(file, format(add(JSON.parse(await readFile(file, "utf8")), section, entry)));
    console.log(`Added ${entry.name ?? "#" + entry.tag}. Its posts will appear after the next collection.`);
  } catch (e) {
    console.log(e.friendly ? `Not added. ${e.message}` : "Not added. The link could not be checked."); if (!e.friendly) console.error(e);
    process.exitCode = 1;
  }
}
