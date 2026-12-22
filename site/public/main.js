// The story plays on scroll: each scene turns its scroll position into a frame and draws that frame.
import story from "/story.js";

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const PER_SECOND = 0.125; // screens of scroll for one second of story
const bezier = (x1, y1, x2, y2) => (x) => {
  if (x <= 0) return 0; if (x >= 1) return 1;
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 18; i++) { const c = 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3; if (c < x) lo = t; else hi = t; t = (lo + hi) / 2; }
  return 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
};
const ease = bezier(0.45, 0.05, 0.25, 1), out = bezier(0.16, 1, 0.3, 1), line = (x) => Math.min(1, Math.max(0, x));
const ramp = (f, a, b, curve = line) => curve(line((f - a) / (b - a)));
const mix = (a, b, k) => a + (b - a) * k;
const el = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; parent?.append(e); return e; };
const $ = (root, q) => root.querySelector(q), $$ = (root, q) => [...root.querySelectorAll(q)];
const fade = (e, k) => { e.style.opacity = k; e.style.visibility = k > 0.001 ? "visible" : "hidden"; };
const pop = (e, f, at, len = 14) => { const k = ramp(f, at, at + len, out); fade(e, k); e.style.transform = `translateY(${(1 - k) * 26}px) scale(${0.96 + 0.04 * k})`; return k; };
const draw = (p, f, at, len = 24) => { p.style.strokeDasharray = 1; p.style.strokeDashoffset = 1 - ramp(f, at, at + len, ease); p.style.visibility = f > at ? "visible" : "hidden"; };

for (const e of document.querySelectorAll("[data-v]")) for (const pair of e.dataset.v.split(";")) { const [k, v] = pair.split(":"); e.style.setProperty(k, v); }

let vw = 0, vh = 0, tall = false;

/** Where a value is at frame f, moving between keys. */
const along = (f, keys, k) => keys.slice(1).reduce((v, c) => v + (c[k] - v) * ramp(f, c.at, c.at + (c.dur ?? 24), ease), keys[0][k]);
/** Scale and offset that put a point of a w x h picture in the middle. On a tall screen, `wide` of its pixels fill the width. */
function look(f, cam, w, h, marks = [], wide) {
  let x = along(f, cam, "x"), y = along(f, cam, "y"), z = along(f, cam, "z"), seen = wide ?? along(f, cam, "w");
  const held = cam.findLast((c) => c.at <= f) ?? cam[0]; z *= 1 + (still ? 0 : Math.min(200, f - held.at) * 0.0004);
  for (const m of marks) {
    const k = ramp(f, m.a - 4, m.a + 10, ease) * (1 - ramp(f, m.b - 6, m.b + 8, ease)), pull = tall ? 1 : 0.45, [bx, by, bw, bh] = m.box;
    x = mix(x, bx + bw / 2, pull * k); y = mix(y, by + bh / 2, 0.45 * k); z += 0.16 * k; seen = mix(seen, Math.max(480, bw + 36), k);
  }
  const s = tall ? vw / seen : Math.max((vw / w) * z, vh / h);
  const clampTo = (view, size, at, centre) => (size * s <= view ? (view - size * s) / 2 : Math.min(0, Math.max(view - size * s, centre - at * s)));
  return [s, clampTo(vw, w, x, vw / 2), clampTo(vh, h, y, vh * (tall ? 0.42 : 0.5))];
}

/** One spoken line. */
function words(line, cls, parent) {
  const p = el("p", `say ${cls}`, parent);
  line.w.forEach(([text, kind], i) => { if (i) p.append(" "); el("span", kind, p, text); });
  const spans = $$(p, "span");
  return (f) => {
    const gone = ramp(f, line.b, line.b + 5);
    fade(p.box ?? p, ramp(f, line.a - 3, line.a + 2) * (1 - gone)); if (gone) (p.box ?? p).style.filter = still ? "" : `blur(${gone * 8}px)`; else (p.box ?? p).style.filter = "";
    if (f < line.a - 5 || f > line.b + 6) return;
    spans.forEach((e, i) => { const k = ramp(f, line.w[i][2] - 2, line.w[i][2] + 9, out); e.style.opacity = k; e.style.filter = k < 1 && !still ? `blur(${(1 - k) * 7}px)` : ""; });
  };
}
function caption(line, stage, high) {
  const box = el("div", `cap${high ? " high" : ""}`, stage), w = words(line, "", box), p = $(box, "p");
  p.classList.remove("say"); p.classList.add("say", "in"); p.style.position = "static"; p.box = box;
  return w;
}

const SCENES = {
  "s0-story"(stage, d) {
    const board = $(stage, ".board"), wires = $(stage, ".wires"), centre = $(stage, ".centre"), [first, over] = $$(centre, "img"), shade = $(centre, "i"), name = $(centre, "span"), isro = $(stage, ".isro");
    const said = (w) => d.lines.flatMap((l) => l.w).find((x) => x[0].toLowerCase().startsWith(w))[2] - 3;
    const at = [said("devices"), said("networking"), said("buildings"), said("electrical"), Math.round((said("electrical") + said("own")) / 2) + 6, said("own")], late = [0, 1, 0, 1, 1, 0], rev = said("hardest") + 6, IN = d.lines[1].a - 16;
    const teams = $$(stage, ".team").map((e, i) => { const t = e.textContent; e.textContent = ""; el("span", "", e, t); e.style.backgroundImage = `url(/img/${e.dataset.img}.webp)`; return { e, tag: el("i", `pill${late[i] ? " no" : ""}`, e, late[i] ? "Rev C" : "Rev D"), at: at[i], late: late[i] }; });
    const paths = teams.map((_, i) => { const p = document.createElementNS("http://www.w3.org/2000/svg", "path"), left = i % 2 === 0, y = 196 + Math.floor(i / 2) * 344; p.setAttribute("d", left ? `M590 ${y}H645V540H690` : `M1330 ${y}H1275V540H1230`); p.setAttribute("pathLength", 1); wires.append(p); return p; });
    const lines = [words(d.lines[0], "s0a light", board), words(d.lines[1], "s0b", board), words(d.lines[4], "s0b", board), words(d.lines[5], "s0c", board)];
    return { fit: "board", draw(f, s, bh) {
      const k = ramp(f, IN, IN + 28, ease), W = tall ? 1080 : 1920, H = tall ? bh : 1080, box = tall ? [260, 530, 560, 340] : [690, 370, 540, 340], over_ = Math.max(0, (vw / s - W) / 2) + 40, overY = tall ? 0 : Math.max(0, (vh / s - H) / 2) + 40;
      Object.assign(centre.style, { left: mix(-over_, box[0], k) + "px", top: mix(-overY, box[1], k) + "px", width: mix(W + 2 * over_, box[2], k) + "px", height: mix(H + 2 * overY, box[3], k) + "px", borderRadius: mix(0, 28, k) + "px" });
      first.style.transform = `scale(${1.02 + f * 0.0005})`; over.style.opacity = ramp(f, IN + 8, IN + 26); shade.style.opacity = 1 - 0.3 * k; name.style.opacity = ramp(f, IN + 20, IN + 30);
      isro.style.opacity = ramp(f, d.lines[0].w.find((w) => w[0] === "space")[2], d.lines[0].w.find((w) => w[0] === "space")[2] + 10) * (1 - ramp(f, IN - 6, IN));
      const bad = f > rev + 38;
      teams.forEach((t, i) => {
        const col = i % 2, row = Math.floor(i / 2);
        t.e.style.left = (tall ? 45 + col * 510 : col ? 1330 : 90) + "px"; t.e.style.top = (tall ? 920 + row * 300 : 56 + row * 344) + "px";
        pop(t.e, f, t.at); fade(t.tag, ramp(f, rev + i * 5, rev + i * 5 + 8)); t.e.classList.toggle("late", bad && !!t.late);
        draw(paths[i], f, t.at + 6, 20); paths[i].classList.toggle("late", bad && !!t.late);
      });
      lines.forEach((l) => l(f));
    } };
  },
  "s1-hook"(stage, d) {
    const board = $(stage, ".board"), sheet = $(stage, ".sheet"), photo = $(stage, ".photo"), ring = $(stage, ".ring"), [s1, s2] = $$(stage, ".stamp"), ends = $$(stage, ".split line");
    const all = d.lines.flatMap((l) => l.w), at = (w) => all.find((x) => x[0].startsWith(w))[2], STAMP = at("out"), LABEL = at("different"), GAP = at("nobody");
    const lines = [caption(d.lines[0], stage), caption(d.lines[1], stage), caption(d.lines[2], stage), words(d.lines[3], "s1a", board), words(d.lines[4], "s1b", board)];
    const stamp = (e, f, t) => { const k = ramp(f, t, t + 10, out); fade(e, k); e.style.transform = `translateX(-50%) scale(${1.12 - 0.12 * k})`; };
    return { fit: "stage", cam: [{ at: 0, x: 560, y: 490, z: 1.4 }, { at: 90, dur: 22, x: 640, y: 560, z: 1.3 }, { at: 156, dur: 24, x: 1440, y: 560, z: 1.25 }, { at: 296, dur: 34, x: 960, y: 540, z: 1 }], draw(f) {
      const part = ramp(f, 296, 332, ease), pull = ramp(f, GAP, GAP + 24, ease), a = ramp(f, 2, 18, out), b = ramp(f, 165, 181, out);
      fade(sheet, a); fade(photo, b);
      sheet.style.transform = tall ? `translateY(${(1 - a) * 40}px)` : `translate(${-20 * part}px, ${-60 * part + (1 - a) * 40}px) scale(${1 - 0.36 * part})`;
      photo.style.transform = tall ? `translateY(${(1 - b) * 40}px)` : `translate(${20 * part}px, ${-60 * part + (1 - b) * 40}px) scale(${1 - 0.28 * part})`;
      const r = ramp(f, 62, 76); ring.style.opacity = r; ring.style.transform = `scale(${1.6 - 0.6 * r})`;
      stamp(s1, f, STAMP); stamp(s2, f, LABEL);
      ends[0].setAttribute("x2", 700 + 150 * pull); ends[1].setAttribute("x2", 1290 - 150 * pull); ends.forEach((e) => { e.style.opacity = pull; });
      lines.forEach((l) => l(f));
    } };
  },
  "s2-meet"(stage, d) {
    const board = $(stage, ".board"), chain = $(stage, ".chain"), [mark, text] = $(stage, ".logo").children, NAMES = ["Drawings", "Procedure", "People", "Gaps", "Approval"];
    const AT = NAMES.map((n) => d.lines.flatMap((l) => l.w).find((w) => w[0].toLowerCase().startsWith(n.toLowerCase().slice(0, 4)))[2]), WHOLE = AT[4] + 26, two = words(d.lines[1], "s2a", board);
    let rings = [], shape;
    const build = () => {
      if (shape === tall) return; shape = tall; chain.textContent = ""; rings = [];
      const w = tall ? 520 : 390, h = 170, step = tall ? 124 : 344, x = (i) => (tall ? 280 : 77 + i * step), y = (i) => (tall ? 1010 + i * step : 720);
      const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"); chain.append(svg);
      const ring = (i, parent, colour, wide) => { const r = document.createElementNS(NS, "rect"); for (const [k, v] of Object.entries({ x: x(i) + 11, y: y(i) + 11, width: w - 22, height: h - 22, rx: h / 2 - 11, stroke: colour, "stroke-width": wide })) r.setAttribute(k, v); parent.append(r); return r; };
      NAMES.forEach((n, i) => { const g = document.createElementNS(NS, "g"); svg.append(g); ring(i, g, "#fff", 32); const r = ring(i, g, "#0b0b0b", 20), t = el("div", "", chain, n); Object.assign(t.style, { left: x(i) + "px", top: y(i) + "px", width: w + "px", height: h + "px" }); rings.push({ g, t, r: [r] }); });
      // at each crossing one half goes the other way, so the rings are really linked
      NAMES.slice(0, -1).forEach((_, i) => { [0, 5].forEach((m) => {
        const c = document.createElementNS(NS, "clipPath"), b = document.createElementNS(NS, "rect"), id = `x${i}${m}`; c.id = id;
        const at = tall ? [x(i) - 14, y(i + 1) - 8 - m, w / 2 + 14 + m, 74] : [x(i + 1) - 8 - m, 706, 74, 99 + m]; ["x", "y", "width", "height"].forEach((k, n) => b.setAttribute(k, at[n])); c.append(b); svg.append(c);
        const g = document.createElementNS(NS, "g"); g.setAttribute("clip-path", `url(#${id})`); svg.append(g); const r = ring(i, g, m ? "#0b0b0b" : "#fff", m ? 20 : 32); if (m) rings[i].r.push(r); (rings[i].cross ??= []).push(g);
      }); });
    };
    return { fit: "stage", cam: [{ at: 0, x: 960, y: 300, z: 1.4 }, { at: d.lines[1].a - 26, dur: 30, x: 960, y: 540, z: 1 }], draw(f) {
      build(); pop(mark, f, 2); pop(text, f, 12); two(f); if (!tall) chain.style.transform = "scale(.88)"; else chain.style.transform = ""; chain.style.transformOrigin = "50% 805px";
      rings.forEach((r, i) => { const k = ramp(f, AT[i] - 4, AT[i] + 12, ease), move = `translate(${tall ? 0 : (1 - k) * 260}px, ${tall ? (1 - k) * 90 : 0}px)`; r.g.style.opacity = r.t.style.opacity = k; r.g.style.transform = r.t.style.transform = move;
        r.cross?.forEach((g) => { const n = ramp(f, AT[i + 1] - 4, AT[i + 1] + 12); g.style.visibility = n >= 1 ? "visible" : "hidden"; }); r.r.forEach((e) => e.setAttribute("stroke", f >= WHOLE + i * 3 ? "#12e559" : "#0b0b0b")); });
    } };
  },
  "s4b-two"(stage, d) {
    const [one, two] = $$(stage, ".row"), shade = $(stage, ".shade"), lock = $(stage, ".lock"), lines = d.lines.map((l) => caption(l, stage));
    return { fit: "stage", cam: [{ at: 0, x: 960, y: 330, z: 1.12 }, { at: 62, dur: 26, x: 960, y: 760, z: 1.12 }, { at: 124, dur: 24, x: 960, y: 540, z: 1 }], draw(f) { pop(one, f, 0); pop(two, f, 66); fade(shade, ramp(f, 176, 190)); pop(lock, f, 180); lines.forEach((l) => l(f)); } };
  },
  "s7-graph"(stage, d) {
    const [a, b] = $$(stage, ".half"), nodes = $$(stage, ".node"), paths = $$(stage, "path[data-at]"), area = $(stage, ".area"), paper = $(stage, ".paper"), dot = $(stage, ".dot"), field = $(stage, ".field"), typed = $(field, "em"), done = $(field, ".pill");
    paths.forEach((p) => p.setAttribute("pathLength", 1));
    const lines = d.lines.map((l, i) => (i === 0 || i === 4 ? words(l, "s7a", stage) : caption(l, stage)));
    const RIDE = [[112, 134, [[592, 465], [738, 465]]], [300, 326, [[1420, 585], [1280, 585], [1280, 465], [1172, 465]]], [326, 348, [[1172, 465], [1280, 465], [1280, 355], [1420, 355]]], [352, 370, [[1610, 652], [1610, 790]]]];
    return { fit: "stage", cam: [{ at: 0, x: 960, y: 480, z: 1, w: 1240 }, { at: 92, dur: 28, x: 900, y: 560, z: 1.3, w: 1000 }, { at: 176, dur: 26, x: 1300, y: 540, z: 1.3, w: 1240 }, { at: 344, dur: 26, x: 1330, y: 680, z: 1.2, w: 1080 }, { at: 440, dur: 12, x: 960, y: 480, z: 1, w: 900 }, { at: 500, dur: 30, x: 640, y: 560, z: 1.35, w: 900 }, { at: 694, dur: 26, x: 1300, y: 590, z: 1.3, w: 980 }, { at: 780, dur: 30, x: 960, y: 560, z: 1, w: 900 }], tallCam: [[660, 460, 1240], [780, 465, 1100], [1265, 465, 1240], [1265, 620, 1210], [470, 480, 900], [450, 560, 880], [1390, 580, 960], [450, 580, 880]], draw(f) {
      fade(a, 1 - ramp(f, 437, 445)); fade(b, ramp(f, 445, 452)); if (f < 445) { fade(area, ramp(f, 66, 90)); pop(paper, f, 30); }
      nodes.forEach((n) => pop(n, f, +n.dataset.at)); paths.forEach((p) => draw(p, f, +p.dataset.at, 22));
      const r = RIDE.find(([s, e]) => f >= s && f <= e); dot.style.visibility = r && f < 445 ? "visible" : "hidden";
      if (r) { const n = r[2].length - 1, k = ramp(f, r[0], r[1], ease) * n, i = Math.min(n - 1, Math.floor(k)); dot.setAttribute("cx", mix(r[2][i][0], r[2][i + 1][0], k - i)); dot.setAttribute("cy", mix(r[2][i][1], r[2][i + 1][1], k - i)); }
      const n = Math.max(0, Math.min(4, Math.floor((f - 573) / 4))); typed.textContent = "CV-3".slice(0, n); field.classList.toggle("on", n > 0); fade(done, n === 4 ? 1 : 0);
      lines.forEach((l) => l(f));
    } };
  },
  "s9-trust"(stage, d) { const lines = d.lines.map((l) => words(l, "light", stage)); return { draw(f) { lines.forEach((l) => l(f)); } }; },
};

/** The app in use: screens one after the other, a camera, one cursor and its clicks. */
function walk(stage, d, id) {
  const win = $(stage, ".win"), [w, h] = d.size ?? [1477, 812]; win.style.width = w + "px"; win.style.height = h + "px";
  const shots = d.cuts.map((c) => { const i = el("img", "", win); i.alt = ""; i.loading = "lazy"; i.decoding = "async"; i.src = `/img/${c.file}.webp`; return i; });
  const marks = d.marks.map((m) => { const e = el("div", `mark${m.bad ? " bad" : ""}`, win); ["left", "top", "width", "height"].forEach((k, i) => { e.style[k] = m.box[i] + "px"; }); return e; });
  const NS = "http://www.w3.org/2000/svg", cursor = document.createElementNS(NS, "svg"), arrow = document.createElementNS(NS, "path"), rings = d.moves.filter((m) => m.click).map((m) => [m, el("i", "click", stage)]);
  cursor.setAttribute("viewBox", "0 0 24 24"); cursor.setAttribute("class", "cursor"); cursor.setAttribute("aria-hidden", "true"); for (const [k, v] of Object.entries({ d: "M3 2l7.2 18 2.6-7.2L20 10.2z", fill: "#111", stroke: "#fff", "stroke-width": 1.6, "stroke-linejoin": "round" })) arrow.setAttribute(k, v); cursor.append(arrow); stage.append(cursor);
  const path = d.moves.map((m) => ({ ...m, at: m.at - 22, dur: 22 })), layers = $$(stage, ".layer").map((e) => ({ e, a: +e.dataset.a, b: +e.dataset.b })); layers.forEach((l) => stage.append(l.e));
  const high = id === "s3-block" ? [4, 5] : [], lines = d.lines.map((l, i) => (id === "s4-proof" && i === 7 ? words(l, "", $(stage, ".page")) : caption(l, stage, high.includes(i))));
  return { draw(f) {
    const [s, x, y] = look(f, d.cam, w, h, d.marks, 640), k = ramp(f, 0, 24, ease);
    win.style.transform = `translate(${x}px, ${y}px) scale(${s})`; win.style.opacity = still ? 1 : 0.2 + 0.8 * k;
    shots.forEach((e, i) => { const next = d.cuts[i + 1]?.at ?? 1e6; fade(e, f > next + 6 ? 0 : i ? ramp(f, d.cuts[i].at, d.cuts[i].at + 5) : 1); });
    marks.forEach((e, i) => { const m = d.marks[i], n = ramp(f, m.a, m.a + 10) * (1 - ramp(f, m.b - 8, m.b)); fade(e, n); e.style.transform = `scale(${1.12 - 0.12 * n})`; });
    const press = rings.reduce((v, [m]) => v - 0.18 * (ramp(f, m.at, m.at + 3) - ramp(f, m.at + 4, m.at + 9)), 1);
    cursor.style.transform = `translate(${along(f, path, "x") * s + x - 6}px, ${along(f, path, "y") * s + y - 4}px) scale(${press})`;
    rings.forEach(([m, e]) => { const n = ramp(f, m.at + 2, m.at + 18); fade(e, f >= m.at && n < 1 ? 0.55 * (1 - n) : 0); e.style.transform = `translate(${m.x * s + x}px, ${m.y * s + y}px) scale(${0.3 + 0.9 * n})`; });
    layers.forEach((l) => { const n = ramp(f, l.a, l.a + 8) * (1 - ramp(f, l.b - 6, l.b)); fade(l.e, n); const i = $(l.e, "img"), p = ramp(f, l.a + 2, l.a + 18, out); i.style.transform = `translateY(${(1 - p) * 30}px) scale(${0.96 + 0.04 * p})`; });
    lines.forEach((l) => l(f));
  } };
}

const AT_TALL = (s) => s.cam.map((c, i) => ({ ...c, x: s.tallCam[i][0], y: s.tallCam[i][1], w: s.tallCam[i][2] }));
const scenes = [...document.querySelectorAll(".scene")].map((e) => {
  const d = story[e.dataset.id], stage = $(e, ".stage"), board = $(stage, ".board");
  e.style.height = `${(100 + (d.frames / 30) * PER_SECOND * 100).toFixed(0)}vh`;
  // without motion the story moves from one finished line to the next
  return { e, d, stage, board, now: -1, stops: d.lines.map((l) => Math.max(l.b - 14, l.w.at(-1)[2] + 10)), ...(SCENES[e.dataset.id] ?? walk)(stage, d, e.dataset.id) };
});

function place(s, f) {
  if (s.board) {
    const pan = s.board.classList.contains("pan");
    if (tall && !pan) { const k = Math.min(vw / 1080, vh / 1830), bh = vh / k; s.board.style.setProperty("--bh", bh + "px"); s.board.style.transform = `translateX(${(vw - 1080 * k) / 2}px) scale(${k})`; s.draw(f, k, bh); return; }
    if (s.fit === "stage") {
      // the video's own camera, but never closer than the whole board allows on this screen
      const base = Math.min(vw / 1920, vh / 1080), cam = tall ? AT_TALL(s) : s.cam, v = along(f, cam, "z"), x = along(f, cam, "x"), y = along(f, cam, "y"), k = tall ? vw / along(f, cam, "w") : base * v;
      s.board.style.transform = `translate(${mix(vw / 2 - 960 * k, vw / 2 - x * k, tall ? 1 : line((v - 1) * 4))}px, ${mix(vh / 2 - 540 * k, vh * (tall ? 0.44 : 0.5) - y * k, tall ? 1 : line((v - 1) * 4))}px) scale(${k})`; s.draw(f, k); return;
    }
    const k = Math.min(vw / 1920, vh / 1080); s.board.style.transform = `translate(${(vw - 1920 * k) / 2}px, ${(vh - 1080 * k) / 2}px) scale(${k})`; s.draw(f, k); return;
  }
  s.draw(f);
}

let last = 0;
function tick(t) {
  const dt = Math.min(60, t - last); last = t;
  for (const s of scenes) {
    const r = s.e.getBoundingClientRect(); if (r.bottom < -vh * 0.2 || r.top > vh * 1.2) { s.now = -1; continue; }
    let f = line(-r.top / (r.height - vh)) * s.d.frames;
    if (still) f = s.stops.find((b) => b >= f) ?? s.d.frames;
    // the picture follows the wheel with a little weight
    const next = s.now < 0 || still ? f : s.now + (f - s.now) * (1 - Math.exp(-dt / 90)), settled = Math.abs(next - f) < 0.02 ? f : next;
    if (settled !== s.now) { s.now = settled; place(s, settled); }
  }
  requestAnimationFrame(tick);
}
const size = () => { vw = document.documentElement.clientWidth; vh = scenes[0].stage.clientHeight; tall = vw / vh <= 0.8; scenes.forEach((s) => { s.now = -1; }); };
addEventListener("resize", size); size(); requestAnimationFrame(tick);
