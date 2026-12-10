// The shore, the sea and the bottles, drawn as thin ink lines in SVG.
// Strokes use currentColor; fills that hide what's behind use the `pf`
// (paper fill) class, so the palette lives in CSS.

const NS = 'http://www.w3.org/2000/svg';
export const VIEW = { w: 1600, h: 1000, horizon: 430, shore: 850 };

export function rng(seed) {
  let s = (Math.imul(Number(seed) | 0, 2654435761) >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

/** An ink stroke whose weight stays the same at any size. */
function ink(d, parent, width = 1.5, extra = {}) {
  return el('path', {
    d,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': width,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'vector-effect': 'non-scaling-stroke',
    ...extra,
  }, parent);
}

// ---------- bottles ----------

// Upright bottles in a 60 x 170 box, neck at the top. `c` is the centre.
const SHAPES = [
  { // wine bottle
    body: 'M23 14 h14 v36 c0 10 13 14 13 28 v78 q0 9 -9 9 h-22 q-9 0 -9 -9 v-78 c0 -14 13 -18 13 -28 z',
    neck: [23, 37], top: 14, scroll: { x: 17, y: 90, w: 26, h: 56 }, hi: 'M15 92 v30', c: [30, 86],
  },
  { // round flask
    body: 'M24 14 h12 v48 a31 31 0 1 1 -12 0 z',
    neck: [24, 36], top: 14, scroll: { x: 18, y: 78, w: 24, h: 36 }, hi: 'M8 96 q0 12 6 20', c: [30, 66],
  },
  { // tall and slim
    body: 'M25 10 h10 v46 c0 8 7 10 7 18 v84 q0 8 -8 8 h-8 q-8 0 -8 -8 v-84 c0 -8 7 -10 7 -18 z',
    neck: [25, 35], top: 10, scroll: { x: 22, y: 86, w: 16, h: 64 }, hi: 'M21 84 v30', c: [30, 84],
  },
  { // squat apothecary
    body: 'M24 34 h12 v16 c0 4 16 5 16 15 v68 q0 10 -10 10 h-24 q-10 0 -10 -10 v-68 c0 -10 16 -11 16 -15 z',
    neck: [24, 36], top: 34, scroll: { x: 16, y: 76, w: 28, h: 52 }, hi: 'M12 76 v28', c: [30, 86],
  },
  { // teardrop
    body: 'M25 12 h10 v30 c18 12 22 44 18 76 q-3 26 -23 26 q-20 0 -23 -26 c-4 -32 0 -64 18 -76 z',
    neck: [25, 35], top: 12, scroll: { x: 18, y: 68, w: 24, h: 50 }, hi: 'M14 74 q-3 16 0 30', c: [30, 78],
  },
];
const TILTS = [-62, 56, -48, 66, -72, 50];

export function decodeStyle(style) {
  const s = Math.abs(Number(style)) || 0;
  return { shape: SHAPES[s % SHAPES.length], tilt: TILTS[Math.floor(s / SHAPES.length) % TILTS.length] };
}

export function drawBottle(style, parent) {
  const { shape } = decodeStyle(style);
  const g = el('g', { class: 'bottle-art' }, parent);

  // glass, filled with paper so lines behind it are hidden
  el('path', { d: shape.body, class: 'pf' }, g);

  // the letter inside, tied with a thread
  const sc = shape.scroll;
  const cx = sc.x + sc.w / 2;
  const my = sc.y + sc.h * 0.45;
  el('rect', {
    x: sc.x, y: sc.y, width: sc.w, height: sc.h, rx: 6,
    fill: 'none', stroke: 'currentColor', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke',
  }, g);
  ink(`M${sc.x + 3} ${sc.y + sc.h - 6} q${sc.w / 2 - 3} 5 ${sc.w - 6} 0`, g, 1);
  ink(`M${sc.x} ${my} h${sc.w}`, g, 1);
  ink(`M${cx} ${my} c-7 -7 -11 1 0 0 c7 -7 11 1 0 0 M${cx} ${my} l-4 9 M${cx} ${my} l4 9`, g, 1);

  // outline of the glass and one glint
  ink(shape.body, g, 1.6);
  ink(shape.hi, g, 1);

  // twine round the neck
  const [n0, n1] = shape.neck;
  const ty = shape.top + 11;
  ink(`M${n0 - 1} ${ty} Q${(n0 + n1) / 2} ${ty + 3} ${n1 + 1} ${ty} q7 8 2 19`, g, 1);

  // cork
  const cork = el('g', { class: 'cork' }, g);
  el('rect', { x: n0 - 1.5, y: shape.top - 11, width: n1 - n0 + 3, height: 17, rx: 2.5, class: 'pf' }, cork);
  ink(`M${n0 - 1.5} ${shape.top - 8.5} q0 -2.5 2.5 -2.5 h${n1 - n0 - 2} q2.5 0 2.5 2.5 v12 q0 2.5 -2.5 2.5 h-${n1 - n0 - 2} q-2.5 0 -2.5 -2.5 z`, cork, 1.5);
  ink(`M${n0 + 2} ${shape.top - 6} l3 3 M${n0 + 6} ${shape.top - 1} l3 3 M${n1 - 4} ${shape.top - 7} l2 2`, cork, 1);
  return g;
}

/** A bottle drawing centred on (0,0), rotated by `angle` degrees. */
export function centredBottle(style, parent, angle) {
  const { shape } = decodeStyle(style);
  const wrap = el('g', { transform: `rotate(${angle}) translate(${-shape.c[0]} ${-shape.c[1]})` }, parent);
  drawBottle(style, wrap);
  return wrap;
}

// ---------- the scene ----------

/** A hand-drawn wave line from x0 to x1, tapering at both ends. */
function waveLine(r, x0, x1, y, amp, wavelength) {
  const half = wavelength / 2;
  const steps = Math.max(2, Math.round((x1 - x0) / half));
  const step = (x1 - x0) / steps;
  let d = `M${x0.toFixed(1)} ${(y + (r() - 0.5)).toFixed(1)}`;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const taper = Math.sin(Math.PI * t) ** 0.6;
    const a = amp * taper * (0.75 + r() * 0.5) * (i % 2 ? 1 : -1);
    const x = x0 + step * (i + 1);
    d += ` Q${(x - step / 2).toFixed(1)} ${(y + a * 2 + (r() - 0.5) * 0.8).toFixed(1)} ${x.toFixed(1)} ${(y + (r() - 0.5) * 0.8).toFixed(1)}`;
  }
  return d;
}

export function paintScene(svg) {
  const r = rng(42);
  const sea = svg.querySelector('#sea-lines');
  const shore = svg.querySelector('#shore');

  // the horizon
  ink(waveLine(r, -20, 1620, VIEW.horizon, 0.6, 260), sea, 1.1);

  // a few wave strokes, sparser and wider towards the shore
  const rows = [
    { y: 468, len: [70, 140], amp: 1.6, wl: 24, w: 1 },
    { y: 515, len: [100, 190], amp: 2.2, wl: 30, w: 1.1 },
    { y: 578, len: [130, 240], amp: 3, wl: 38, w: 1.2 },
    { y: 652, len: [160, 300], amp: 3.8, wl: 46, w: 1.3 },
    { y: 735, len: [200, 360], amp: 4.6, wl: 56, w: 1.4 },
    { y: 812, len: [240, 420], amp: 5.2, wl: 64, w: 1.5 },
  ];
  rows.forEach((row, i) => {
    const g = el('g', { class: `wave-row wave-row-${i % 3}` }, sea);
    let x = -80 + r() * 200;
    while (x < 1640) {
      const len = row.len[0] + r() * (row.len[1] - row.len[0]);
      if (r() < 0.62 || (x > 620 && x < 980)) {
        ink(waveLine(r, x, x + len, row.y + (r() - 0.5) * 10, row.amp, row.wl), g, row.w);
      }
      x += len + 120 + r() * 280;
    }
  });

  // the shoreline, and a line of foam that laps in and out
  let d = `M-20 ${VIEW.shore}`;
  for (let x = -20; x < 1620; x += 160) {
    d += ` Q${x + 80} ${VIEW.shore + (r() - 0.5) * 14} ${x + 160} ${VIEW.shore + (r() - 0.5) * 6}`;
  }
  ink(d, shore, 1.6);
  const foam = el('g', { class: 'foam' }, shore);
  for (let x = -40; x < 1640;) {
    const len = 90 + r() * 260;
    ink(waveLine(r, x, x + len, VIEW.shore - 12 + (r() - 0.5) * 4, 2.4, 40), foam, 1);
    x += len + 40 + r() * 160;
  }

  // a few marks in the sand
  const sand = el('g', { class: 'sand' }, shore);
  for (const [x, y] of [[230, 905], [520, 960], [700, 890], [905, 935], [1120, 975], [1340, 900], [1480, 950], [820, 985]]) {
    el('circle', { cx: x + (r() - 0.5) * 30, cy: y, r: 1.6, fill: 'currentColor' }, sand);
  }
  const shell = el('g', { transform: 'translate(1010 912) rotate(-14) scale(1.3)' }, sand);
  ink('M0 8 L-9 -2 Q0 -10 9 -2 Z M0 8 L-4 -5 M0 8 L0 -7 M0 8 L4 -5', shell, 1);
}

// ---------- floating bottles ----------

export function visibleBox(svg) {
  const rect = svg.getBoundingClientRect();
  const scale = Math.max(rect.width / VIEW.w, rect.height / VIEW.h);
  const w = rect.width / scale;
  const h = rect.height / scale;
  return { x: (VIEW.w - w) / 2, y: VIEW.h - h, w, h, scale };
}

export function layoutSea(svg, bottles, onPick) {
  const layer = svg.querySelector('#bottles');
  layer.replaceChildren();
  const vis = visibleBox(svg);
  const narrow = vis.w < 760;
  const count = Math.min(bottles.length, narrow ? 4 : 6);
  const margin = narrow ? 90 : 120;
  const x0 = vis.x + margin;
  const x1 = vis.x + vis.w - margin;
  const y0 = Math.min(Math.max(VIEW.horizon + 80, vis.y + 160), VIEW.shore - 180);
  const y1 = VIEW.shore - 95;

  const placed = [];
  for (const bottle of bottles.slice(0, count)) {
    const r = rng(Number(bottle.id) * 7919 + 17);
    let best = null;
    for (let tries = 0; tries < 50; tries++) {
      const x = x0 + r() * (x1 - x0);
      const y = y0 + r() * (y1 - y0);
      const near = placed.reduce((m, p) => Math.min(m, Math.hypot((p.x - x) * 0.75, p.y - y)), Infinity);
      if (!best || near > best.near) best = { x, y, near };
      if (near > (narrow ? 150 : 200)) break;
    }
    placed.push({ ...best, bottle });
  }
  placed.sort((a, b) => a.y - b.y);

  for (const p of placed) {
    const depth = (p.y - VIEW.horizon) / (VIEW.shore - VIEW.horizon);
    // Bigger on phones so every bottle is an easy tap target.
    const scale = narrow ? 0.95 + depth * 0.45 : 0.7 + depth * 0.55;
    const { tilt } = decodeStyle(p.bottle.style);
    const r = rng(Number(p.bottle.id) * 31 + 5);

    const outer = el('g', {
      class: 'sea-bottle',
      transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) scale(${scale.toFixed(3)})`,
      tabindex: 0,
      role: 'button',
      'aria-label': 'A bottle drifting on the sea. Fish it out.',
      'data-id': p.bottle.id,
    }, layer);
    const lift = el('g', { class: 'lift' }, outer);
    const drift = el('g', { class: 'drift' }, lift);
    drift.style.setProperty('--dur', `${18 + r() * 10}s`);
    drift.style.setProperty('--delay', `${-r() * 20}s`);

    el('circle', { cx: 0, cy: -4, r: 100, fill: 'transparent', class: 'hit' }, drift);
    el('ellipse', {
      cx: 0, cy: -2, rx: 96, ry: 72, fill: 'none', stroke: 'currentColor', 'stroke-width': 1,
      'stroke-dasharray': '3 5', 'vector-effect': 'non-scaling-stroke', class: 'focus-ring',
    }, drift);
    // Everything below the waterline is clipped away, so the sea lines behind stay whole.
    const clipId = `water-${p.bottle.id}`;
    const clip = el('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' }, drift);
    el('path', { d: 'M-220 -240 H220 V16 H74 q-18.5 -7 -37 0 t-37 0 t-37 0 t-37 0 H-220 Z' }, clip);
    const above = el('g', { 'clip-path': `url(#${clipId})` }, drift);
    const bob = el('g', { class: 'bob' }, above);
    bob.style.setProperty('--dur', `${6 + r() * 4}s`);
    bob.style.setProperty('--delay', `${-r() * 8}s`);
    centredBottle(p.bottle.style, bob, tilt);

    // the water line in front of the bottle
    ink('M-66 16 q16.5 -6 33 0 t33 0 t33 0 t33 0', drift, 1.3);
    const ripples = el('g', { class: 'ripple' }, drift);
    ripples.style.setProperty('--delay', `${-r() * 6}s`);
    ink('M-98 22 q9 -4 18 0 M80 22 q9 -4 18 0', ripples, 1);

    const pick = () => onPick(p.bottle, outer);
    outer.addEventListener('click', pick);
    outer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
      }
    });
  }
  return placed.length;
}

export function miniBottle(style) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-50 -50 100 100');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('mini-bottle');
  const g = el('g', { transform: 'scale(0.5)' }, svg);
  centredBottle(style, g, -40);
  return svg;
}
