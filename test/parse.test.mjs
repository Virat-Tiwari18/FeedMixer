import test from "node:test"; import assert from "node:assert/strict";
import * as P from "../collector/parse.mjs"; import { madeBy, isAd, clickbait } from "../collector/signals.mjs";
test("RSS: text is stripped, links are absolute, script URLs are dropped", () => {
  const x = `<rss><channel><item><title>A &amp; B</title><link>https://e.com/a</link><description><![CDATA[<p>Hi <b>you</b></p><script>x()</script><img src="/p.jpg">]]></description><pubDate>Tue, 29 Dec 2026 10:00:00 GMT</pubDate></item><item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`;
  const r = P.parseRss(x, { name: "E", url: "https://e.com/feed", lang: "en" });
  assert.equal(r.length, 1); assert.equal(r[0].title, "A & B"); assert.equal(r[0].summary, "Hi you"); assert.equal(r[0].image, "https://e.com/p.jpg"); assert.equal(r[0].date, "2026-12-29T10:00:00.000Z");
});
test("YouTube: shorts and long videos are kept apart", () => {
  const x = `<feed><entry><yt:videoId>abc</yt:videoId><title>T</title><published>2026-12-01T00:00:00+00:00</published><media:group><media:description>d</media:description></media:group></entry></feed>`;
  assert.equal(P.parseYoutube(x, { name: "C" }, true)[0].format, "short"); assert.match(P.parseYoutube(x, { name: "C" }, false)[0].url, /watch\?v=abc/);
});
test("Telegram: post text, image and date", () => {
  const h = `<div class="tgme_widget_message_wrap x"><div data-post="ch/5"><a class="tgme_widget_message_photo_wrap" style="width:1px;background-image:url('https://cdn.t/x.jpg')"></a><div class="tgme_widget_message_text js-message_text" dir="auto">Первая строка поста<br/>вторая</div><time datetime="2026-12-29T09:00:00+00:00" class="time">x</time></div></div>`;
  const [i] = P.parseTelegram(h, { name: "Ch", lang: "ru" }); assert.equal(i.title, "Первая строка поста"); assert.equal(i.summary, "вторая"); assert.equal(i.image, "https://cdn.t/x.jpg"); assert.equal(i.url, "https://t.me/ch/5");
});
test("being about AI is not the same as being made by AI", () => {
  assert.equal(madeBy({ title: "How ComfyUI workflows changed my studio", tagText: "ai agents #ai" }).made, "unknown");
  assert.equal(madeBy({ title: "City at night #aiart", tagText: "" }).made, "ai");
  assert.equal(madeBy({ title: "Poster", tagText: "made with Midjourney" }).made, "ai");
  assert.equal(madeBy({ title: "Sketch #NoAI", tagText: "" }).made, "human");
  assert.equal(madeBy({ title: "x", srcMade: "human", source: "GMTK" }).made, "human");
});
test("ads and clickbait", () => { assert.ok(isAd({ title: "Курс", tagText: "Реклама. erid: 2Vt" })); assert.ok(!isAd({ title: "Periderm study" })); assert.ok(clickbait("This INSANE trick changes everything!!") > 0.5); assert.ok(clickbait("Incredible games | Sizzle reel") > 0.5); assert.equal(clickbait("How we built the lighting in our game"), 0); });
test("social posts: language comes from the script, hashtag-only posts are dropped", () => {
  assert.equal(P.langOf("A product portrait of a machine", "zh"), "en"); assert.equal(P.langOf("工业设计作品集分享给大家", "en"), "zh");
  assert.equal(P.langOf("Как мы сделали игру", "en"), "ru"); assert.equal(P.langOf("Ein neuer Stuhl", "de"), null); assert.equal(P.langOf("ゲームを作っています", "en"), null);
  const post = (text) => ({ uri: "at://x/" + text.length, author: { handle: "a", did: "d" }, record: { text, createdAt: "2026-12-29T00:00:00Z", langs: ["en"] } });
  assert.equal(P.parseBluesky(JSON.stringify({ posts: [post("#design #bookdesign #typography #poster"), post("A new chair made from recycled fishing nets #design")] }), { q: "x" }).length, 1);
});
test("looping translations are caught, normal titles are not", () => {
  assert.ok(P.looping("The game is a game of chance, and the game is a little bit of a game of skill"));
  assert.ok(!P.looping("Evolution of the software used in the development of games in practice since 1982"));
});
