// Pure parsers: raw response text in, plain items out. No network here, so they can be tested.
import { XMLParser } from "fast-xml-parser";
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", processEntities: true, htmlEntities: true,
  isArray: (n) => ["item", "entry", "enclosure", "media:content", "category"].includes(n) });
const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const str = (x) => (x == null ? "" : typeof x === "object" ? String(x["#text"] ?? "") : String(x));
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…" };

export function decode(s) {
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== "#") return ENT[e] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}
export const plain = (h) => decode(str(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, " "))
  .replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
export const clip = (s, n) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…");
export function safeUrl(u, base) {
  try { const x = new URL(decode(str(u).trim()), base); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch { return ""; }
}
// Social language tags are often wrong, so trust the script. Returns null for languages the app does not offer.
export function langOf(text, tag) {
  if (/[\u3040-\u30ff\uac00-\ud7af]/.test(text)) return null;
  if ((text.match(/[\u4e00-\u9fff]/g) ?? []).length > 5) return "zh";
  if ((text.match(/[а-яё]/gi) ?? []).length > 10) return "ru";
  return ["en", "zh", "ru"].includes(tag) ? "en" : null;
}
// What is left once hashtags and links are gone: a post needs something to say.
export const words = (t) => t.replace(/#[\p{L}\p{N}_]+|https?:\S+/gu, "").trim();
// Small translation models sometimes get stuck repeating themselves.
export function looping(t) { const w = t.toLowerCase().match(/[a-z']+/g) ?? []; return w.length >= 10 && new Set(w).size / w.length < 0.6; }
const iso = (d) => { const t = new Date(d); return isNaN(t) ? null : t.toISOString(); };
const firstImg = (h) => (str(h).match(/<img[^>]+src=["']([^"']+)/i) || [])[1];

export function parseYoutube(text, src, short) {
  return arr(xml.parse(text).feed?.entry).map((e) => {
    const id = str(e["yt:videoId"]), g = e["media:group"] ?? {};
    return { id: "yt:" + id, platform: "youtube", format: short ? "short" : "long", source: src.name, lang: src.lang ?? "en", srcMade: src.made,
      title: str(e.title), summary: clip(plain(g["media:description"]), 400), tagText: str(g["media:description"]),
      url: short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
      image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, embed: id, date: iso(str(e.published)) };
  });
}

export function parseRss(text, src) {
  const d = xml.parse(text);
  const items = arr(d.rss?.channel?.item ?? d["rdf:RDF"]?.item ?? d.feed?.entry);
  return items.map((e) => {
    const body = str(e["content:encoded"]) || str(e.content) || str(e.description) || str(e.summary);
    const link = typeof e.link === "string" ? e.link : arr(e.link).map((l) => l["@href"] ?? l["#text"]).find(Boolean) ?? str(e.guid);
    const enc = arr(e.enclosure).find((x) => /image/.test(x["@type"] ?? ""))?.["@url"];
    const media = arr(e["media:content"]).find((x) => x["@url"])?.["@url"] ?? arr(e["media:thumbnail"])[0]?.["@url"];
    const url = safeUrl(link, src.url);
    return { id: "rss:" + url, platform: "web", format: src.format ?? "article", source: src.name, lang: src.lang, srcMade: src.made,
      title: plain(e.title), summary: clip(plain(body), 400), tagText: arr(e.category).map((c) => str(c) || c?.["@term"] || "").join(" ") + " " + plain(body).slice(0, 3000),
      url, image: safeUrl(media ?? enc ?? firstImg(body), src.url), date: iso(str(e.pubDate) || str(e.published) || str(e.updated) || str(e["dc:date"])) };
  }).filter((i) => i.url && i.title);
}

export function parseTelegram(html, src) {
  return html.split('<div class="tgme_widget_message_wrap').slice(1).map((b) => {
    const post = (b.match(/data-post="([^"]+)"/) || [])[1];
    const raw = (b.match(/<div class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/) || [])[1] ?? "";
    const t = plain(raw), [head, ...rest] = t.split("\n");
    const bg = (b.match(/tgme_widget_message_(?:photo_wrap|video_thumb)[^>]*background-image:url\('([^']+)'/) || [])[1];
    return { id: "tg:" + post, platform: "telegram", format: "post", source: src.name, lang: src.lang, srcMade: src.made,
      title: clip(head, 160), summary: clip(rest.join("\n"), 400), tagText: t, url: `https://t.me/${post}`, image: safeUrl(bg),
      date: iso((b.match(/<time datetime="([^"]+)" class="time"/) || b.match(/datetime="([^"]+)"/) || [])[1]) };
  }).filter((i) => !i.id.endsWith("undefined") && i.title.length > 12);
}

export function parseMastodon(text, src) {
  return JSON.parse(text).filter((p) => !p.sensitive && !p.reblog && p.visibility === "public").map((p) => {
    const t = plain(p.content).replace(/([#@]) (?=[\p{L}\p{N}_])/gu, "$1"), img = p.media_attachments?.find((m) => m.type === "image" || m.preview_url);
    return { id: "ma:" + p.uri, platform: "mastodon", format: img ? "image" : "post", source: "@" + p.account.acct, lang: langOf(t, p.language || "en"),
      title: clip(t.replace(/\n/g, " "), 160), summary: t.length > 160 ? clip(t, 400) : "", tagText: t + " " + p.tags.map((x) => "#" + x.name).join(" "),
      url: safeUrl(p.url), image: safeUrl(img?.preview_url), date: iso(p.created_at), via: "#" + src.tag };
  }).filter((i) => i.url && i.lang && words(i.title).length > 25);
}

export function parseBluesky(text, src) {
  return (JSON.parse(text).posts ?? []).filter((p) => !p.labels?.length).map((p) => {
    const t = p.record.text ?? "", img = p.embed?.images?.[0]?.thumb ?? p.embed?.thumbnail ?? p.embed?.external?.thumb;
    return { id: "bs:" + p.uri, platform: "bluesky", format: img ? "image" : "post", source: "@" + p.author.handle, lang: langOf(t, (p.record.langs?.[0] ?? "en").slice(0, 2)),
      title: clip(t.replace(/\s+/g, " "), 160), summary: t.length > 160 ? clip(t, 400) : "", tagText: t,
      url: `https://bsky.app/profile/${p.author.did}/post/${p.uri.split("/").pop()}`, image: safeUrl(img), date: iso(p.record.createdAt), via: src.q };
  }).filter((i) => i.lang && words(i.title).length > 25);
}

export function parseHN(text, src) {
  return JSON.parse(text).hits.map((h) => ({ id: "hn:" + h.objectID, platform: "hackernews", format: "article", source: "Hacker News", lang: "en",
    title: h.title, summary: `${h.points} points and ${h.num_comments} comments on Hacker News.`, tagText: h.title,
    url: safeUrl(h.url || `https://news.ycombinator.com/item?id=${h.objectID}`), image: "", date: iso(h.created_at), via: src.q })).filter((i) => i.url);
}
