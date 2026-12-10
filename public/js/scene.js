// Painting the shore, the sea and the bottles, all in SVG.

const NS = 'http://www.w3.org/2000/svg';
export const VIEW = { w: 1600, h: 1000, horizon: 418, shore: 842, sunX: 940 };

export function rng(seed) {
  let s = (Math.imul(seed | 0, 2654435761) >>> 0) || 1;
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

// ---------- bottles ----------

// Upright bottles drawn in a 60 x 170 box, neck at the top.
const SHAPES = [
  { // wine bottle
    body: 'M23 14 h14 v36 c0 10 13 14 13 28 v78 q0 9 -9 9 h-22 q-9 0 -9 -9 v-78 c0 -14 13 -18 13 -28 z',
    neck: [23, 37], top: 14, scroll: { x: 16, y: 88, w: 28, h: 60 }, hi: 'M15 86 v62', c: [30, 86],
  },
  { // round flask
    body: 'M24 14 h12 v48 a31 31 0 1 1 -12 0 z',
    neck: [24, 36], top: 14, scroll: { x: 17, y: 76, w: 26, h: 40 }, hi: 'M8 94 q-1 17 8 29', c: [30, 66],
  },
  { // tall and slim
    body: 'M25 10 h10 v46 c0 8 7 10 7 18 v84 q0 8 -8 8 h-8 q-8 0 -8 -8 v-84 c0 -8 7 -10 7 -18 z',
    neck: [25, 35], top: 10, scroll: { x: 21, y: 84, w: 18, h: 68 }, hi: 'M21 80 v72', c: [30, 84],
  },
  { // squat apothecary
    body: 'M24 34 h12 v16 c0 4 16 5 16 15 v68 q0 10 -10 10 h-24 q-10 0 -10 -10 v-68 c0 -10 16 -11 16 -15 z',
    neck: [24, 36], top: 34, scroll: { x: 15, y: 74, w: 30, h: 56 }, hi: 'M12 72 v58', c: [30, 86],
  },
];
const TINTS = [
  ['#dcefee', '#6f9fa3'],
  ['#b9e0cf', '#558f7b'],
  ['#b4d3ea', '#55809f'],
  ['#efd2a2', '#9f7a45'],
  ['#d9cdea', '#7f70a0'],
];
const RIBBONS = ['#e59aaa', '#f4ede0', '#9cc2e4', '#ef9f86'];
const TILTS = [-62, 56, -48, 66, -72];

export function decodeStyle(style) {
  const s = Math.abs(Number(style)) || 0;
  return {
    shape: SHAPES[s % 4],
    tint: TINTS[Math.floor(s / 4) % 5],
    ribbon: RIBBONS[Math.floor(s / 20) % 4],
    tilt: TILTS[Math.floor(s / 80) % 5],
  };
}

export function drawBottle(style, parent) {
  const { shape, tint, ribbon } = decodeStyle(style);
  const g = el('g', { class: 'bottle-art' }, parent);
  const sc = shape.scroll;
  const cx = sc.x + sc.w / 2;
  const my = sc.y + sc.h * 0.45;

  // the letter inside
  const letter = el('g', { class: 'inner-scroll' }, g);
  el('rect', { x: sc.x, y: sc.y, width: sc.w, height: sc.h, rx: 7, fill: '#f3e5c6', stroke: '#d3bb8f', 'stroke-width': 1.2 }, letter);
  el('ellipse', { cx, cy: sc.y + sc.h - 4, rx: sc.w / 2 - 1.5, ry: 3.6, fill: '#e6d1a8' }, letter);
  el('rect', { x: sc.x, y: my - 2.6, width: sc.w, height: 5.2, fill: ribbon, opacity: 0.92 }, letter);
  el('ellipse', { cx: cx - 5, cy: my - 2, rx: 5.5, ry: 3.2, transform: `rotate(-22 ${cx - 5} ${my - 2})`, fill: 'none', stroke: ribbon, 'stroke-width': 2.4 }, letter);
  el('ellipse', { cx: cx + 5, cy: my - 2, rx: 5.5, ry: 3.2, transform: `rotate(22 ${cx + 5} ${my - 2})`, fill: 'none', stroke: ribbon, 'stroke-width': 2.4 }, letter);
  el('path', { d: `M${cx} ${my} l -5 13 M${cx} ${my} l 5 14`, stroke: ribbon, 'stroke-width': 2.6, 'stroke-linecap': 'round', fill: 'none' }, letter);
  el('circle', { cx, cy: my, r: 2.4, fill: ribbon }, letter);

  // glass
  el('path', { d: shape.body, fill: tint[0], 'fill-opacity': 0.5, stroke: tint[1], 'stroke-width': 2.2, 'stroke-linejoin': 'round' }, g);
  el('path', { d: shape.hi, stroke: '#ffffff', 'stroke-opacity': 0.75, 'stroke-width': 3.2, 'stroke-linecap': 'round', fill: 'none' }, g);

  // twine around the neck
  const [n0, n1] = shape.neck;
  const ty = shape.top + 11;
  el('path', { d: `M${n0 - 1} ${ty} Q${(n0 + n1) / 2} ${ty + 3} ${n1 + 1} ${ty}`, stroke: '#a88559', 'stroke-width': 1.6, fill: 'none' }, g);
  el('path', { d: `M${n1 + 1} ${ty} q 8 8 2 21`, stroke: '#a88559', 'stroke-width': 1.4, fill: 'none', 'stroke-linecap': 'round' }, g);

  // cork
  const cork = el('g', { class: 'cork' }, g);
  el('rect', { x: n0 - 1.5, y: shape.top - 11, width: n1 - n0 + 3, height: 18, rx: 2.5, fill: '#c3955f', stroke: '#86603a', 'stroke-width': 1.2 }, cork);
  el('ellipse', { cx: (n0 + n1) / 2, cy: shape.top - 11, rx: (n1 - n0) / 2 + 1.5, ry: 2.6, fill: '#dcb57f', stroke: '#86603a', 'stroke-width': 1 }, cork);
  for (let i = 0; i < 4; i++) {
    el('circle', { cx: n0 + 2 + ((i * 5) % (n1 - n0 - 2)), cy: shape.top - 6 + (i % 2) * 6, r: 0.9, fill: '#8f683f' }, cork);
  }
  return g;
}

/** Places a bottle drawing centred on (0,0), rotated by `angle` degrees. */
export function centredBottle(style, parent, angle) {
  const { shape } = decodeStyle(style);
  const wrap = el('g', { transform: `rotate(${angle}) translate(${-shape.c[0]} ${-shape.c[1]})` }, parent);
  drawBottle(style, wrap);
  return wrap;
}

// ---------- the scene ----------

function waterColour(y) {
  const t = Math.min(1, Math.max(0, (y - VIEW.horizon) / (VIEW.shore - VIEW.horizon)));
  const a = [124, 194, 192];
  const b = [59, 151, 161];
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c.join(',')})`;
}

export function paintScene(svg) {
  const r = rng(42);

  // clouds
  const clouds = svg.querySelector('#clouds');
  const cloudColours = ['#f6c3c6', '#e9b9d3', '#cbb7e2', '#fbd6bc', '#f9cfc0'];
  const cloudSpots = [[120, 90], [430, 170], [700, 70], [1010, 150], [1300, 80], [1510, 210], [260, 300], [880, 290], [1200, 320]];
  for (const [x, y] of cloudSpots) {
    const g = el('g', { class: 'cloud', filter: 'url(#cloud)' }, clouds);
    g.style.setProperty('--dur', `${70 + r() * 50}s`);
    g.style.setProperty('--delay', `${-r() * 60}s`);
    const n = 4 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) {
      el('ellipse', {
        cx: x + (r() - 0.5) * 240,
        cy: y + (r() - 0.5) * 40,
        rx: 60 + r() * 110,
        ry: 16 + r() * 26,
        fill: cloudColours[Math.floor(r() * cloudColours.length)],
        opacity: 0.45 + r() * 0.3,
      }, g);
    }
  }

  // painted wash on the sea (static)
  const wash = svg.querySelector('#sea-wash');
  for (let i = 0; i < 14; i++) {
    const y = VIEW.horizon + 20 + i * 30 + r() * 20;
    const h = 10 + i * 2.2;
    let d = `M-20 ${y}`;
    for (let x = -20; x <= 1640; x += 80) d += ` Q${x + 40} ${y - h * (0.4 + r() * 0.6)} ${x + 80} ${y + (r() - 0.5) * 6}`;
    d += ` L1640 ${y + h} L-20 ${y + h} Z`;
    el('path', { d, fill: i % 2 ? '#2f8c9a' : '#c7ece6', opacity: i % 2 ? 0.1 : 0.12 }, wash);
  }

  // the sun's path on the water
  const refl = svg.querySelector('#reflection');
  for (let i = 0; i < 90; i++) {
    const t = Math.pow(r(), 1.3);
    const y = VIEW.horizon + 6 + t * 380;
    const spread = 18 + t * 170;
    const w = 8 + r() * (24 + t * 50);
    const x = VIEW.sunX + (r() - 0.5) * 2 * spread - w / 2;
    const glint = el('rect', { x, y, width: w, height: 1.6 + t * 3, rx: 1.5, fill: '#fff2cf', opacity: (0.85 - t * 0.55).toFixed(2), class: 'glint' }, refl);
    glint.style.setProperty('--delay', `${-r() * 6}s`);
    glint.style.setProperty('--dur', `${4 + r() * 4}s`);
  }

  // little brush strokes of waves, in three drifting layers
  const waves = svg.querySelector('#waves');
  const layers = [0, 1, 2].map((i) => {
    const g = el('g', { class: `wave-layer wave-layer-${i}` }, waves);
    return g;
  });
  let row = 0;
  for (let y = VIEW.horizon + 8; y < VIEW.shore - 8; row++) {
    const t = (y - VIEW.horizon) / (VIEW.shore - VIEW.horizon);
    const len = 10 + t * 58;
    const gap = len * (1.8 + r() * 1.4);
    const layer = layers[row % 3];
    for (let x = -60 + r() * gap; x < 1660; x += gap + r() * gap) {
      const light = r() > 0.42;
      el('path', {
        d: `M${x.toFixed(1)} ${y.toFixed(1)} q${(len / 2).toFixed(1)} ${(-len * 0.14).toFixed(1)} ${len.toFixed(1)} 0`,
        stroke: light ? '#e6f7f3' : '#2a7a8a',
        'stroke-opacity': light ? (0.35 + r() * 0.3).toFixed(2) : (0.2 + r() * 0.15).toFixed(2),
        'stroke-width': (0.9 + t * 2.2).toFixed(2),
        'stroke-linecap': 'round',
        fill: 'none',
      }, layer);
    }
    y += 6 + t * 16;
  }

  // a paper boat, far away
  const boat = svg.querySelector('#boat');
  const b = el('g', { transform: 'translate(1265 498) scale(0.55)' }, boat);
  const bob = el('g', { class: 'paper-boat' }, b);
  el('path', { d: 'M-46 0 L46 0 L30 18 L-30 18 Z', fill: '#f7f2ee', stroke: '#b9b2c4', 'stroke-width': 1.5 }, bob);
  el('path', { d: 'M-24 0 L0 -34 L24 0 Z', fill: '#ede6ef', stroke: '#b9b2c4', 'stroke-width': 1.5 }, bob);
  el('path', { d: 'M0 -34 L6 0', stroke: '#c9c1d3', 'stroke-width': 1.2 }, bob);
  el('ellipse', { cx: 0, cy: 20, rx: 54, ry: 5, fill: '#2a7a8a', opacity: 0.25 }, b);

  paintShore(svg.querySelector('#shore'), r);
}

function paintShore(shore, r) {
  const y0 = VIEW.shore;
  const edge = (offset, amp) => {
    let d = `M-20 ${y0 + offset}`;
    for (let x = -20; x <= 1640; x += 100) {
      d += ` Q${x + 50} ${y0 + offset + (r() - 0.5) * amp * 2} ${x + 100} ${y0 + offset + (r() - 0.5) * amp}`;
    }
    return d;
  };

  // shallow water sliding up the sand
  const swash = el('path', { d: `${edge(-6, 10)} L1640 1000 L-20 1000 Z`, fill: '#b9e2db', opacity: 0.75, class: 'swash' }, shore);
  swash.setAttribute('filter', 'url(#paint)');

  const sandGroup = el('g', { class: 'sand' }, shore);
  el('path', { d: `${edge(14, 14)} L1640 1000 L-20 1000 Z`, fill: 'url(#sand)', filter: 'url(#paint)' }, sandGroup);
  el('path', { d: `${edge(16, 10)} L1640 ${y0 + 40} L-20 ${y0 + 40} Z`, fill: '#cfb48f', opacity: 0.35, filter: 'url(#paint)' }, sandGroup);

  // foam line that laps in and out
  const foam = el('g', { class: 'foam' }, shore);
  el('path', { d: edge(8, 12), stroke: '#fbfdfb', 'stroke-width': 5, 'stroke-linecap': 'round', fill: 'none', opacity: 0.85, filter: 'url(#paint)' }, foam);
  el('path', { d: edge(2, 8), stroke: '#ffffff', 'stroke-width': 2, 'stroke-dasharray': '18 14 6 20', fill: 'none', opacity: 0.6 }, foam);

  // shells, pebbles and a starfish or two
  const bits = el('g', { class: 'sand-bits' }, shore);
  for (let i = 0; i < 70; i++) {
    const x = r() * 1600;
    const y = y0 + 40 + r() * 140;
    el('circle', { cx: x, cy: y, r: 0.8 + r() * 1.4, fill: r() > 0.5 ? '#c7aa86' : '#fff8ec', opacity: 0.7 }, bits);
  }
  const pebbleColours = ['#b8a693', '#cdbba6', '#9d8f82', '#e3cfc0'];
  for (let i = 0; i < 16; i++) {
    const x = r() * 1600;
    const y = y0 + 50 + r() * 130;
    el('ellipse', { cx: x, cy: y, rx: 4 + r() * 6, ry: 3 + r() * 3, fill: pebbleColours[i % 4], opacity: 0.9 }, bits);
  }
  const shellColours = ['#f7e6df', '#f3cdbf', '#efe2d0'];
  for (let i = 0; i < 9; i++) {
    const x = r() * 1600;
    const y = y0 + 60 + r() * 120;
    const s = 0.7 + r() * 0.6;
    const g = el('g', { transform: `translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${(r() * 60 - 30).toFixed(0)}) scale(${s.toFixed(2)})` }, bits);
    el('path', { d: 'M0 8 L-9 -2 Q0 -10 9 -2 Z', fill: shellColours[i % 3], stroke: '#cfa996', 'stroke-width': 1 }, g);
    el('path', { d: 'M0 8 L-4 -5 M0 8 L0 -7 M0 8 L4 -5', stroke: '#cfa996', 'stroke-width': 0.8 }, g);
  }
  for (const [x, y, rot] of [[300, y0 + 110, 12], [1380, y0 + 80, -18], [820, y0 + 140, 30]]) {
    const g = el('g', { transform: `translate(${x} ${y}) rotate(${rot})` }, bits);
    let d = '';
    for (let k = 0; k < 10; k++) {
      const a = (Math.PI / 5) * k - Math.PI / 2;
      const rad = k % 2 ? 5 : 14;
      d += `${k ? 'L' : 'M'}${(Math.cos(a) * rad).toFixed(1)} ${(Math.sin(a) * rad).toFixed(1)} `;
    }
    el('path', { d: `${d}Z`, fill: '#f0b08e', stroke: '#d9906d', 'stroke-width': 1.5, 'stroke-linejoin': 'round' }, g);
  }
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
  const count = Math.min(bottles.length, narrow ? 5 : 7);
  const x0 = vis.x + (narrow ? 78 : 100);
  const x1 = vis.x + vis.w - (narrow ? 78 : 100);
  const yTop = Math.max(VIEW.horizon + 70, vis.y + 150);
  const y0 = Math.min(yTop, VIEW.shore - 160);
  const y1 = VIEW.shore - 85;

  const placed = [];
  for (const bottle of bottles.slice(0, count)) {
    const r = rng(bottle.id * 7919 + 17);
    let best = null;
    for (let tries = 0; tries < 40; tries++) {
      const x = x0 + r() * (x1 - x0);
      const y = y0 + r() * (y1 - y0);
      const near = placed.reduce((m, p) => Math.min(m, Math.hypot((p.x - x) * 0.8, p.y - y)), Infinity);
      // keep clear of the sun's glare column on wide screens
      if (!best || near > best.near) best = { x, y, near };
      if (near > (narrow ? 120 : 170)) break;
    }
    placed.push({ ...best, bottle });
  }
  placed.sort((a, b) => a.y - b.y);

  for (const p of placed) {
    const depth = (p.y - VIEW.horizon) / (VIEW.shore - VIEW.horizon);
    const scale = (narrow ? 0.72 : 0.64) + depth * (narrow ? 0.5 : 0.62);
    const { tilt } = decodeStyle(p.bottle.style);
    const r = rng(p.bottle.id * 31 + 5);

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
    drift.style.setProperty('--dur', `${16 + r() * 10}s`);
    drift.style.setProperty('--delay', `${-r() * 20}s`);

    el('circle', { cx: 0, cy: -6, r: 92, fill: 'transparent', class: 'hit' }, drift);
    el('ellipse', { cx: 0, cy: 0, rx: 95, ry: 60, fill: 'url(#bottle-glow)', class: 'glow' }, drift);
    el('ellipse', { cx: 0, cy: 18, rx: 64, ry: 10, fill: '#1f6576', opacity: 0.28 }, drift);
    const bob = el('g', { class: 'bob' }, drift);
    bob.style.setProperty('--dur', `${5.5 + r() * 3.5}s`);
    bob.style.setProperty('--delay', `${-r() * 8}s`);
    centredBottle(p.bottle.style, bob, tilt);
    el('ellipse', { cx: 0, cy: 17, rx: 58, ry: 8, fill: waterColour(p.y), opacity: 0.45 }, drift);
    const ripple = el('ellipse', { cx: 0, cy: 17, rx: 70, ry: 11, fill: 'none', stroke: '#effbf8', 'stroke-width': 2, class: 'ripple' }, drift);
    ripple.style.setProperty('--delay', `${-r() * 5}s`);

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
