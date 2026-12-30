// Shared by the app (instant answers) and the GitHub job (the actual check).
const BLOCKED = [
  [/(^|\.)(instagram|threads|facebook)\.(com|net)$/, "Instagram, Threads and Facebook need a login."],
  [/(^|\.)(x|twitter)\.com$/, "X needs a login or a paid API."],
  [/(^|\.)(bilibili\.com|b23\.tv)$/, "Bilibili refuses automated readers."],
  [/(^|\.)(xiaohongshu|rednote|xhslink|douyin)\.com$/, "Xiaohongshu and Douyin need a login."],
  [/(^|\.)weibo\.(com|cn)$/, "Weibo is blocked in India."],
  [/(^|\.)tiktok\.com$/, "TikTok is blocked in India."],
];

/** Finds the link in pasted or shared text and says what kind of source it is. */
export function readSource(text) {
  const raw = String(text).trim(), found = raw.match(/https?:\/\/[^\s<>"']+/i)?.[0] ?? (/^@[\w.-]{3,}$/.test(raw) ? "https://www.youtube.com/" + raw : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw) ? "https://" + raw : null);
  let u; try { u = new URL(found); } catch { return { error: "Paste a link to a YouTube channel, website or public Telegram channel." }; }
  if (u.username || u.password || u.port || !/\.[a-z]{2,}$/i.test(u.hostname)) return { error: "That link cannot be used as a source." };
  const host = u.hostname.toLowerCase(), no = BLOCKED.find(([re]) => re.test(host));
  if (no) return { error: no[1] + " It cannot be added." };
  if (/(^|\.)youtube\.com$/.test(host) || host === "youtu.be") return { kind: "youtube", url: u.href };
  if (/^(t|telegram)\.me$/.test(host)) {
    const id = u.pathname.match(/^\/(?:s\/)?([a-z]\w{3,31})(?:\/|$)/i)?.[1];
    return id && !/^(joinchat|share|addstickers|proxy)$/i.test(id) ? { kind: "telegram", id, url: `https://t.me/s/${id}` } : { error: "Only public Telegram channels can be added." };
  }
  const tag = u.pathname.match(/^\/tags\/([\p{L}\p{N}_%]+)$/u)?.[1];
  if (tag) return { kind: "mastodon", host, tag: decodeURIComponent(tag), url: u.href };
  return { kind: "rss", url: u.href };
}
