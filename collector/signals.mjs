// Evidence-based labels. "unknown" is the honest default: text about AI is not evidence that something was made by AI.
const AI_MADE = [
  [/#(ai_?art|ai_?generated|aigc|madewithai|made_with_ai|midjourney|aiartwork|aivideo|aianimation|stablediffusion|нейроарт)(?![\p{L}\p{N}_])/iu, "Tagged"],
  [/\b(ai[- ]generated (image|video|art|artwork|music|voice)s? by (me|us)|(made|created|generated|rendered) (entirely |fully )?(with|using|in|by) (ai|midjourney|dall-?e|stable diffusion|sora|veo|suno|nano banana))\b/i, "Says"],
  [/(本(文|视频|图|作品)由\s?AI\s?(生成|创作)|сгенерировано (нейросетью|ИИ)|создано (нейросетью|с помощью ИИ))/iu, "Says"],
];
const HUMAN = /#(no_?ai|noaiart|human_?made|humanart|humanartist|madebyhumans?|handmade|notai)(?![\p{L}\p{N}_])|\b(no ai (was )?used|made without ai|100% human[- ]made)\b/iu;

export function madeBy(item) {
  const t = `${item.title} ${item.tagText ?? ""}`;
  const h = t.match(HUMAN); if (h) return { made: "human", evidence: `Creator says “${h[0].trim()}”` };
  for (const [re] of AI_MADE) { const m = t.match(re); if (m) return { made: "ai", evidence: `Creator says “${m[0].trim()}”` }; }
  if (item.srcMade === "human") return { made: "human", evidence: `${item.source} is listed as a human creator` };
  return { made: "unknown", evidence: "No disclosure either way" };
}

export const isAd = (i) => /(\berid\b|#реклама|#ad\b|#sponsored\b|\bpaid partnership\b)/iu.test(`${i.title} ${i.tagText ?? ""}`);

export function clickbait(title) {
  let s = 0;
  if (/\b(you won'?t believe|insane|shocking|game[- ]?changer|changes everything|nobody is talking|will blow your mind|destroyed|just killed|is dead)\b/i.test(title)) s += 0.5;
  if (/(震惊|竟然|шок|вы не поверите)/iu.test(title)) s += 0.5;
  if (/[!?]{2,}|…$|\.\.\.$/.test(title) && title.length < 140) s += 0.2;
  const words = title.match(/\b[A-Z]{4,}\b/g) ?? []; if (words.length >= 3) s += 0.3;
  if (/^(\d+|top \d+) .*(best|must|need|secrets?|tricks)\b/i.test(title)) s += 0.3;
  if (/\b(sizzle reel|\d+% off|giveaway|limited[- ]time|on sale|webinar|register now|sign up now|promo code|sponsored)\b/i.test(title)) s += 0.6;
  return Math.min(1, s);
}
