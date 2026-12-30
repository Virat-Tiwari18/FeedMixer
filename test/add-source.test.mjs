import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readSource } from "../app/source-rules.js";
import { resolve, add, format } from "../collector/add-source.mjs";

const ID = "UC" + "a".repeat(22);
const web = (map) => async (u) => { if (!(u in map)) throw Object.assign(new Error("unexpected fetch " + u)); return { t: map[u], url: u }; };
const ytFeed = `<feed><title>Good Channel</title><entry><yt:videoId>v</yt:videoId><title>A video about chairs</title><published>2026-12-01T00:00:00Z</published></entry></feed>`;
const rss = `<rss><channel><title><![CDATA[Nice &amp; Site]]></title><item><title>How we designed a lamp</title><link>https://n.com/1</link></item></channel></rss>`;

test("links are recognised, including inside shared text", () => {
  assert.equal(readSource("Watch this! https://youtu.be/abc?si=1").kind, "youtube");
  assert.equal(readSource("@GMTK").kind, "youtube");
  assert.deepEqual([readSource("https://t.me/ai_newz/123").id, readSource("t.me/s/uxlive").id], ["ai_newz", "uxlive"]);
  assert.equal(readSource("mastodon.social/tags/typography").tag, "typography");
  assert.equal(readSource("dezeen.com").url, "https://dezeen.com/");
});
test("unusable links get a reason", () => {
  for (const u of ["https://www.instagram.com/a", "https://x.com/a", "https://space.bilibili.com/1", "https://weibo.com/x"]) assert.match(readSource(u).error, /cannot be added/);
  for (const u of ["", "hello there", "http://localhost/feed", "http://127.0.0.1/x", "https://a:b@c.com", "https://c.com:8080/", "https://t.me/+abc"]) assert.ok(readSource(u).error, u);
  assert.equal(readSource("https://notx.com/feed").kind, "rss");
});
test("YouTube: handles and videos lead to the channel", async () => {
  const page = `<link rel="canonical" href="https://www.youtube.com/channel/${ID}">`, feed = "https://www.youtube.com/feeds/videos.xml?channel_id=" + ID;
  assert.deepEqual(await resolve("https://www.youtube.com/@good", web({ "https://www.youtube.com/@good": page, [feed]: ytFeed })), ["youtube", { name: "Good Channel", id: ID }]);
  const v = "https://youtu.be/abc";
  const viaVideo = await resolve(v, web({ ["https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(v)]: '{"author_url":"https://www.youtube.com/@good"}', "https://www.youtube.com/@good": page, [feed]: ytFeed }));
  assert.equal(viaVideo[1].id, ID);
});
test("websites: the feed is found from the home page", async () => {
  const r = await resolve("n.com", web({ "https://n.com/": `<link rel="alternate" type="application/rss+xml" href="/feed.xml">`, "https://n.com/feed.xml": rss }));
  assert.deepEqual(r, ["rss", { name: "Nice & Site", url: "https://n.com/feed.xml", lang: "en" }]);
  await assert.rejects(resolve("n.com", web({ "https://n.com/": "<html></html>" })), /does not offer a feed/);
});
test("duplicates are refused, shared names stay distinct, and the file format is stable", () => {
  const file = readFileSync(new URL("../config/sources.json", import.meta.url), "utf8"), c = JSON.parse(file);
  assert.throws(() => add(c, "youtube", { name: "x", id: c.youtube[0].id }), /already/);
  assert.equal(add(c, "rss", { name: c.youtube[0].name, url: "https://q.com/f", lang: "en" }).rss.at(-1).name, c.youtube[0].name + " (site)");
  assert.deepEqual(JSON.parse(format(c)), c); assert.equal(format(JSON.parse(format(c))), format(c));
});
