const NS = "http://www.w3.org/2000/svg";
const s = (n, a = {}, ...k) => { const e = document.createElementNS(NS, n); for (const [x, v] of Object.entries(a)) e.setAttribute(x, v); e.append(...k); return e; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const R = (w) => 15 + 45 * Math.sqrt(w); // strength -> radius
const W = (r) => clamp((Math.max(0, r - 15) / 45) ** 2, 0, 1);

// Bubble size is the topic's current pull. The dashed ring is where you set it,
// so the gap between them is what the app learned from your feedback.
export function drawMap(topics, counts, selected, { onSelect, onSet }) {
  const w = 440, h = 500;
  const pts = topics.map((t) => ({ t, r: R(t.eff), x: 50 + t.x * (w - 100), y: 50 + t.y * (h - 100) }));
  for (let k = 0; k < 200; k++) for (const a of pts) {
    for (const b of pts) if (a !== b) {
      const dx = a.x - b.x || 0.1, dy = a.y - b.y || 0.1, d = Math.hypot(dx, dy), min = (a.r + b.r) * 0.92 + 3;
      if (d < min) { const f = ((min - d) / d) * 0.25; a.x += dx * f; a.y += dy * f; b.x -= dx * f; b.y -= dy * f; }
    }
    a.x = clamp(a.x, a.r + 4, w - a.r - 4); a.y = clamp(a.y, a.r + 4, h - a.r - 4);
  }
  const svg = s("svg", { viewBox: `0 0 ${w} ${h}`, class: "map", role: "group", "aria-label": "Interest map. Bigger bubbles pull in more posts." });
  const blobs = s("g", { class: "blobs" }), front = s("g");
  svg.append(blobs, front);
  for (const p of pts) {
    const { t } = p;
    const blob = s("circle", { cx: p.x, cy: p.y, r: p.r, fill: t.muted ? "none" : t.color, class: t.muted ? "blob muted" : "blob" });
    const sel = s("circle", { cx: p.x, cy: p.y, r: p.r, class: "sel" });
    const ring = s("circle", { cx: p.x, cy: p.y, r: R(t.set), class: "ring" });
    if (t.muted || Math.abs(t.learned) < 0.03) ring.setAttribute("opacity", 0);
    blobs.append(blob);
    const lines = [];
    for (const x of t.name.split(" ")) {
      const l = lines.at(-1);
      if (l && (l + " " + x).length * 5.8 < Math.max(p.r * 1.7, 48)) lines[lines.length - 1] = l + " " + x; else lines.push(x);
    }
    const label = s("text", { x: p.x, y: p.y - (lines.length - 1) * 6.5 + 4, class: "label" }, ...lines.map((l, i) => s("tspan", { x: p.x, dy: i ? 13 : 0 }, l)));
    const g = s("g", {
      class: "node" + (selected === t.id ? " on" : ""), tabindex: 0, role: "button", "aria-pressed": selected === t.id, "data-topic": t.id,
      "aria-label": `${t.name}, ${t.muted ? "muted" : `strength ${Math.round(t.eff * 100)}`}, ${counts[t.id] ?? 0} in today's mix`,
    }, s("circle", { cx: p.x, cy: p.y, r: Math.max(p.r, 24), class: "hit" }), sel, ring, label);

    let start = null, val = null;
    const dist = (e) => { const m = svg.getScreenCTM(); return Math.hypot((e.clientX - m.e) / m.a - p.x, (e.clientY - m.f) / m.d - p.y); };
    g.addEventListener("pointerdown", (e) => { start = { d: dist(e), x: e.clientX, y: e.clientY }; val = null; g.setPointerCapture(e.pointerId); });
    g.addEventListener("pointermove", (e) => {
      if (!start || t.muted || (val == null && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6)) return;
      val = W(p.r + dist(e) - start.d);
      blob.setAttribute("r", R(val)); sel.setAttribute("r", R(val));
    });
    g.addEventListener("pointerup", () => { if (!start) return; start = null; if (val == null) onSelect(t.id); else onSet(t.id, val); });
    g.addEventListener("pointercancel", () => { start = null; blob.setAttribute("r", p.r); sel.setAttribute("r", p.r); });
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(t.id); }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !t.muted) { e.preventDefault(); onSet(t.id, clamp(t.eff + (e.key === "ArrowUp" ? 0.05 : -0.05), 0, 1)); }
    });
    front.append(g);
  }
  return svg;
}
