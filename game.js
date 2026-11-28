'use strict';
/* 記憶の木 The Remembered Tree — an ink-brush bonsai memory puzzle.
   A target tree is shown as an outline for ten seconds, then the player
   grows, twists (wires), mists and prunes their own tree to match it. */

const W = 800, H = 760;
const BASE = { x: 400, y: 598 };
const SOIL_Y = 603;
const MAXLEN = 190;
const MEMO_TIME = 10;
const FADE_TIME = 1.4;
const PEEK_TIME = 2.5;
const PEEK_COST = 10;
const LIGHT_SIN = 0.1;   // shoots can't aim lower than this below level
const WIRED_SIN = 0.16;  // branches pointing lower than this must have been wired
const TAU = Math.PI * 2;
const SERIF = '"Noto Serif JP", "Yu Mincho", "Hiragino Mincho ProN", serif';

const C = {
  paper: '#e8dfca',
  ink: '#2a2622',
  leaf: ['#4d583c', '#606b4a', '#747e5c', '#8b9272'],
  seal: '#a5493a',
  copper: '#a86d3c',
};

const STYLE_NAMES = {
  chokkan: 'Chokkan · formal upright',
  shakan: 'Shakan · slanting',
  moyogi: 'Moyogi · informal upright',
  hankengai: 'Han-kengai · semi-cascade',
  bunjin: 'Bunjingi · literati',
};

const GRADES = [
  [80, '名', 'Meijin · Master', 'The tree you remembered is the tree you grew.'],
  [62, '匠', 'Takumi · Artisan', 'A practised hand. A few details drifted.'],
  [42, '弟', 'Deshi · Apprentice', 'The spirit is there; the shape wandered.'],
  [0, '芽', 'Me · Sprout', 'Every master began as a seedling.'],
];

const HINTS = {
  grow: '<b>伸 Grow</b>: press on any branch and hold. The shoot reaches toward your brush and slows as it gets longer. Sap rises, so shoots near the top grow faster. Shoots grow toward the light and can’t point downward.',
  wire: '<b>曲 Twist</b>: press on a branch, then draw circles around that spot to wind copper wire. Clockwise bends it clockwise. Thick branches need more turns. Branches wrapped in copper in the outline were bent down this way.',
  mist: '<b>葉 Leaves</b>: scrub back and forth near a branch. Side-to-side scrubbing spreads the leaves wide; up-and-down makes them full. Scrub an existing cloud to grow it. Leaves need sun: in shade they barely grow. Leaf clouds cast long shadows away from the sun; with this tool each cloud is marked 日 (sun), 陰 (shade) or 曇 (a sky cloud is covering the sun).',
  cut: '<b>切 Prune</b>: slash across a branch to cut it there, or across a leaf cloud to remove it.',
};

const KANJI_NUM = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/* ---------- small helpers ---------- */

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const randSeed = () => (Math.random() * 2 ** 31) | 0;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function wrapAng(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}
function segInter(a, b, c, d) {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = c.x - a.x, qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : null;
}
function distToSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

/* ---------- tree model ----------
   node: {id, parent, t (where on the parent it sprouts), rel (angle vs parent), len, seed}
   pad:  {node, t, ox, oy (offset in the node's own frame), rx, ry, seed}  */

function newTree() { return { nodes: [], pads: [], nextId: 1 }; }

function addNode(tree, parent, t, rel, len, seed = randSeed()) {
  const n = { id: tree.nextId++, parent, t, rel, len, seed };
  tree.nodes.push(n);
  return n;
}

function addPad(tree, info, t, wx, wy, rx, ry, seed = randSeed()) {
  const c = Math.cos(info.abs), s = Math.sin(info.abs);
  const pd = { node: info.n.id, t, ox: wx * c + wy * s, oy: -wx * s + wy * c, rx, ry, seed };
  tree.pads.push(pd);
  return pd;
}

function seedling() {
  const t = newTree();
  addNode(t, null, 1, 0, 16);
  return t;
}

function bez(i, t) {
  const u = 1 - t;
  return {
    x: u * u * i.sx + 2 * u * t * i.cx + t * t * i.ex,
    y: u * u * i.sy + 2 * u * t * i.cy + t * t * i.ey,
  };
}
function normalAt(i, t) {
  const u = 1 - t;
  let dx = 2 * u * (i.cx - i.sx) + 2 * t * (i.ex - i.cx);
  let dy = 2 * u * (i.cy - i.sy) + 2 * t * (i.ey - i.cy);
  let d = Math.hypot(dx, dy);
  if (d < 1e-6) { dx = Math.cos(i.abs); dy = Math.sin(i.abs); d = 1; }
  return { x: -dy / d, y: dx / d };
}
const widthAt = (i, t) => lerp(i.w0, i.w1, t);
// A branch aimed below level can't have grown that way; it was bent with wire.
const needsWire = i => i.n.parent != null && i.n.len > 4 && Math.sin(i.abs) > WIRED_SIN;

// Work out where every branch sits and how thick it is.
function layout(tree) {
  const m = new Map();
  for (const n of tree.nodes) {
    const p = n.parent == null ? null : m.get(n.parent);
    const abs = (p ? p.abs : -Math.PI / 2) + n.rel;
    const s = p ? bez(p, n.t) : { x: BASE.x, y: BASE.y };
    const ex = s.x + Math.cos(abs) * n.len, ey = s.y + Math.sin(abs) * n.len;
    const bow = (mulberry32(n.seed)() * 2 - 1) * 0.08 * n.len;
    const info = {
      n, abs, sx: s.x, sy: s.y, ex, ey,
      cx: (s.x + ex) / 2 - Math.sin(abs) * bow,
      cy: (s.y + ey) / 2 + Math.cos(abs) * bow,
      kids: [], pads: [], sub: 0, w0: 1, w1: 1,
    };
    m.set(n.id, info);
    if (p) p.kids.push(info);
  }
  for (const pd of tree.pads) {
    const i = m.get(pd.node);
    if (i) i.pads.push(pd);
  }
  const arr = [...m.values()];
  for (let k = arr.length - 1; k >= 0; k--) {
    const i = arr[k];
    let sub = i.n.len, tip = 0;
    for (const c of i.kids) { sub += c.sub; if (c.n.t > 0.85) tip += c.sub; }
    for (const pd of i.pads) { const a = pd.rx * pd.ry / 120; sub += a; if (pd.t > 0.85) tip += a; }
    i.sub = sub;
    i.w0 = 1.3 + 0.52 * Math.sqrt(sub);
    i.w1 = tip > 0 ? 1.3 + 0.52 * Math.sqrt(tip) : 1.1;
  }
  return { m, arr };
}

function padCenter(lay, pd) {
  const i = lay.m.get(pd.node);
  if (!i) return null;
  const a = bez(i, pd.t), c = Math.cos(i.abs), s = Math.sin(i.abs);
  return { x: a.x + pd.ox * c - pd.oy * s, y: a.y + pd.ox * s + pd.oy * c };
}

function toLocal(i, dx, dy) {
  const c = Math.cos(i.abs), s = Math.sin(i.abs);
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

function nearestBranch(lay, p, maxD) {
  let best = null;
  for (const i of lay.arr) {
    const N = Math.max(4, Math.ceil(i.n.len / 5));
    for (let k = 0; k <= N; k++) {
      const t = k / N, q = bez(i, t);
      const d = Math.hypot(q.x - p.x, q.y - p.y) - widthAt(i, t) * 0.5;
      if (d < maxD && (!best || d < best.d)) best = { info: i, t, d, x: q.x, y: q.y };
    }
  }
  return best;
}

function removeSubtree(tree, id) {
  const gone = new Set([id]);
  for (const n of tree.nodes) if (gone.has(n.parent)) gone.add(n.id);
  tree.nodes = tree.nodes.filter(n => !gone.has(n.id));
  tree.pads = tree.pads.filter(p => !gone.has(p.node));
}

function cutNode(tree, node, t) {
  if (node.parent != null && t < 0.1) { removeSubtree(tree, node.id); return; }
  let newLen = node.len * t;
  if (node.parent == null) newLen = Math.max(8, newLen);
  const ratio = clamp(newLen / node.len, 0.001, 1);
  for (const k of tree.nodes.filter(n => n.parent === node.id)) {
    if (k.t > ratio + 0.001) removeSubtree(tree, k.id);
    else k.t = Math.min(1, k.t / ratio);
  }
  tree.pads = tree.pads.filter(p => !(p.node === node.id && p.t > ratio));
  for (const p of tree.pads) if (p.node === node.id) p.t = Math.min(1, p.t / ratio);
  node.len = newLen;
}

/* ---------- target generator ---------- */

function treeBounds(tree) {
  const lay = layout(tree);
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const add = (x, y, r) => {
    b.minX = Math.min(b.minX, x - r); b.maxX = Math.max(b.maxX, x + r);
    b.minY = Math.min(b.minY, y - r); b.maxY = Math.max(b.maxY, y + r);
  };
  for (const i of lay.arr) { add(i.ex, i.ey, i.w1); add(i.cx, i.cy, i.w0); }
  for (const pd of tree.pads) {
    const c = padCenter(lay, pd);
    add(c.x - pd.rx - pd.ry * 0.35, c.y - pd.ry * 1.2, 0);
    add(c.x + pd.rx + pd.ry * 0.35, c.y + pd.ry * 0.9, 0);
  }
  return b;
}

function buildTarget(style, level, r) {
  const T = newTree();
  const side = r() < 0.5 ? -1 : 1;
  const seed = () => (r() * 2 ** 31) | 0;
  const S = {
    chokkan: { rels: [0, (r() - 0.5) * 0.08, (r() - 0.5) * 0.08], lens: [150, 120, 85], from: 0.55 },
    shakan: { rels: [side * 0.42, side * 0.06, -side * 0.12], lens: [140, 115, 85], from: 0.5 },
    moyogi: { rels: [side * 0.22, -side * 0.5, side * 0.52, -side * 0.42], lens: [105, 95, 85, 65], from: 0.6 },
    hankengai: { rels: [side * 0.18, side * 1.05, side * 0.45], lens: [95, 135, 110], from: 0.4 },
    bunjin: { rels: [side * 0.12, -side * 0.3, side * 0.38, -side * 0.32, side * 0.2], lens: [125, 110, 95, 80, 60], from: 2.3 },
  }[style];

  const trunk = [];
  let parent = null;
  for (let k = 0; k < S.rels.length; k++) {
    const rel = S.rels[k] * (0.8 + 0.4 * r());
    const n = addNode(T, parent ? parent.id : null, 1, rel, S.lens[k] * (0.85 + 0.3 * r()), seed());
    trunk.push(n);
    parent = n;
  }
  let lay = layout(T);

  const nb = style === 'bunjin' ? Math.min(3, 1 + level) : clamp(1 + level, 2, 6);
  const nt = trunk.length, u0 = S.from, u1 = nt - 0.25;
  let s = r() < 0.5 ? -1 : 1;
  const branches = [];
  for (let b = 0; b < nb; b++) {
    const hf = nb === 1 ? 0.5 : b / (nb - 1);
    const u = u0 + (u1 - u0) * hf + (r() - 0.5) * 0.15;
    const seg = clamp(Math.floor(u), 0, nt - 1);
    const t = clamp(u - seg, 0.15, 0.92);
    const pi = lay.m.get(trunk[seg].id);
    // low branches sometimes droop below level, which only wiring can do
    const droop = style !== 'bunjin' && ((b === 0 && (level === 1 || r() < 0.6)) || (b === 1 && level >= 3 && r() < 0.35));
    let rel;
    if (droop) {
      const dip = 0.24 + 0.28 * r();
      rel = wrapAng((s < 0 ? Math.PI - dip : dip) - pi.abs);
    } else {
      rel = s * (1.05 + 0.45 * r());
      if (Math.sin(pi.abs + rel) > LIGHT_SIN) rel = -rel;
    }
    const L = (style === 'bunjin' ? 80 : 155 - 75 * hf) * (0.8 + 0.35 * r()) * (droop ? 0.8 : 1);
    branches.push({ node: addNode(T, trunk[seg].id, t, rel, L, seed()), L });
    s = -s;
  }
  lay = layout(T);

  const tips = [];
  for (const br of branches) {
    const bi = lay.m.get(br.node.id);
    let tip = br.node;
    if (level >= 4 && r() < 0.6) {
      let rel = (r() < 0.5 ? -1 : 1) * (0.35 + 0.3 * r());
      if (Math.sin(bi.abs + rel) > 0.4) rel = -rel;
      tip = addNode(T, br.node.id, 1, rel, br.L * 0.45, seed());
    }
    if (level >= 3 && br.L > 85 && r() < 0.75) {
      const a = 0.6 * (0.8 + 0.5 * r());
      const rel = Math.sin(bi.abs + a) < Math.sin(bi.abs - a) ? a : -a; // the more upward side
      const sb = addNode(T, br.node.id, 0.5 + 0.15 * r(), rel, br.L * (0.4 + 0.15 * r()), seed());
      tips.push({ id: sb.id, L: br.L * 0.5 });
    }
    tips.push({ id: tip.id, L: br.L });
  }
  lay = layout(T);

  for (const tp of tips) {
    const rx = clamp(tp.L * 0.33 + 16, 22, 70);
    const ry = rx * (0.36 + 0.12 * r());
    addPad(T, lay.m.get(tp.id), 1, 0, -ry * 0.3, rx, ry, seed());
  }
  const arx = style === 'bunjin' ? 34 + r() * 12 : 40 + r() * 22;
  addPad(T, lay.m.get(trunk[nt - 1].id), 1, 0, -arx * 0.15, arx, arx * (0.42 + 0.1 * r()), seed());
  return T;
}

function genTarget(level) {
  const pool = ['chokkan', 'shakan'];
  if (level >= 2) pool.push('moyogi');
  if (level >= 3) pool.push('hankengai', 'bunjin');
  let last = null;
  for (let a = 0; a < 120; a++) {
    const r = mulberry32(randSeed());
    const style = pool[Math.floor(r() * pool.length)];
    const tree = buildTarget(style, level, r);
    const b = treeBounds(tree);
    last = { tree, style };
    if (b.minX >= 45 && b.maxX <= 755 && b.minY >= 50 && b.maxY <= 592) return last;
  }
  return last;
}

/* ---------- drawing: shapes ---------- */

function branchPoly(i, extra) {
  const n = i.n, N = Math.max(3, Math.ceil(n.len / 8));
  const ph = (n.seed % 1000) / 100;
  const L = [], R = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N, p = bez(i, t), nm = normalAt(i, t);
    const wob = 1 + 0.1 * Math.sin(t * n.len * 0.13 + ph) + 0.06 * Math.sin(t * n.len * 0.41 + ph * 3);
    const w = widthAt(i, t) * 0.5 * wob + extra;
    L.push({ x: p.x + nm.x * w, y: p.y + nm.y * w });
    R.push({ x: p.x - nm.x * w, y: p.y - nm.y * w });
  }
  return L.concat(R.reverse());
}

function polyPath(x, pts) {
  x.beginPath();
  x.moveTo(pts[0].x, pts[0].y);
  for (let k = 1; k < pts.length; k++) x.lineTo(pts[k].x, pts[k].y);
  x.closePath();
}

function dot(x, cx, cy, r) {
  x.beginPath();
  x.arc(cx, cy, Math.max(0.1, r), 0, TAU);
  x.fill();
}

// Silhouette of a leaf cloud: rounded top, flatter bottom.
function padPath(x, c, pd, extra) {
  const rx = pd.rx + pd.ry * 0.35 + extra, ryT = pd.ry * 1.2 + extra, ryB = pd.ry * 0.85 + extra;
  x.beginPath();
  x.ellipse(c.x, c.y, rx, ryT, 0, Math.PI, TAU);
  x.ellipse(c.x, c.y, rx, ryB, 0, 0, Math.PI);
  x.closePath();
}

// Flat silhouette, used for outlines and scoring.
function drawShape(x, tree, lay, o = {}) {
  const extra = o.extra || 0;
  if (o.wood !== false) {
    for (const i of lay.arr) {
      if (i.n.len < 0.5) continue;
      polyPath(x, branchPoly(i, extra));
      x.fill();
      dot(x, i.sx, i.sy, i.w0 / 2 + extra);
      dot(x, i.ex, i.ey, i.w1 / 2 + extra);
    }
  }
  if (o.leaves !== false) {
    for (const pd of tree.pads) {
      const c = padCenter(lay, pd);
      if (!c) continue;
      padPath(x, c, pd, extra);
      x.fill();
    }
  }
}

function makeOutline(tree, color) {
  const cv = document.createElement('canvas');
  cv.width = W * 2; cv.height = H * 2;
  const x = cv.getContext('2d');
  x.scale(2, 2);
  x.beginPath(); x.rect(0, 0, W, SOIL_Y); x.clip();
  const lay = layout(tree);
  x.fillStyle = color;
  drawShape(x, tree, lay, { extra: 2.6 });
  x.globalCompositeOperation = 'destination-out';
  drawShape(x, tree, lay);
  x.globalCompositeOperation = 'source-over';
  x.globalAlpha = 0.08;
  drawShape(x, tree, lay);
  x.globalAlpha = 1;
  for (const i of lay.arr) if (needsWire(i)) drawWire(x, i, 1, 1, 2.2);
  return cv;
}

function drawOutline(x, cv, alpha) {
  if (alpha <= 0) return;
  x.globalAlpha = alpha * 0.9;
  x.drawImage(cv, 0, 0, W, H);
  x.globalAlpha = alpha * 0.35;
  x.drawImage(cv, 0.9, -0.7, W, H);
  x.globalAlpha = 1;
}

/* ---------- drawing: ink ---------- */

function drawWood(x, lay) {
  x.save();
  x.beginPath(); x.rect(0, 0, W, SOIL_Y); x.clip();
  for (const i of lay.arr) {
    if (i.n.len < 0.5) continue;
    // soft bleed into the paper
    x.fillStyle = 'rgba(42,38,34,0.16)';
    polyPath(x, branchPoly(i, 1.4));
    x.fill();
    x.fillStyle = C.ink;
    x.globalAlpha = 0.9;
    polyPath(x, branchPoly(i, 0));
    x.fill();
    dot(x, i.sx, i.sy, i.w0 / 2);
    x.globalAlpha = 1;
    // dry-brush streaks of bark
    if (i.w0 > 3.5 && i.n.len > 10) {
      const rng = mulberry32(i.n.seed ^ 0x9e37);
      const streaks = Math.min(5, Math.floor(i.w0 / 3));
      x.strokeStyle = 'rgba(232,223,202,0.32)';
      x.lineWidth = 0.8;
      for (let s = 0; s < streaks; s++) {
        const off = rng() * 1.3 - 0.65, t0 = rng() * 0.4, t1 = Math.min(1, t0 + 0.3 + rng() * 0.5);
        x.beginPath();
        for (let k = 0; k <= 8; k++) {
          const t = lerp(t0, t1, k / 8), p = bez(i, t), nm = normalAt(i, t), w = widthAt(i, t) * 0.5 * off;
          if (k) x.lineTo(p.x + nm.x * w, p.y + nm.y * w); else x.moveTo(p.x + nm.x * w, p.y + nm.y * w);
        }
        x.stroke();
      }
    }
  }
  x.restore();
}

function drawNebari(x, lay) {
  const r = lay.arr[0];
  if (!r || r.w0 < 4) return;
  const w = r.w0, rng = mulberry32(r.n.seed ^ 77);
  x.fillStyle = C.ink;
  x.globalAlpha = 0.88;
  for (const s of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      const len = w * (0.7 + 0.5 * rng()) + k * w * 0.35;
      const bx = BASE.x + s * w * 0.2, by = BASE.y + 2;
      x.beginPath();
      x.moveTo(bx, by - w * 0.45);
      x.quadraticCurveTo(bx + s * len * 0.4, by - 1, bx + s * len, by + 2 + k * 2);
      x.quadraticCurveTo(bx + s * len * 0.3, by + 3, bx, by + 3);
      x.closePath();
      x.fill();
    }
  }
  x.globalAlpha = 1;
}

function drawPad(x, pd, c) {
  const rng = mulberry32(pd.seed);
  const count = 46 + Math.floor(pd.rx / 2);
  const dabs = [];
  for (let k = 0; k < count; k++) {
    const a = rng() * TAU, r = Math.sqrt(rng());
    let v = Math.sin(a) * r;
    if (v > 0) v *= 0.6;
    dabs.push({ u: Math.cos(a) * r, v, sz: 0.22 + 0.22 * rng(), rot: rng() * Math.PI, shade: rng() });
  }
  dabs.sort((a, b) => b.v - a.v); // underside first, sunlit top last
  x.fillStyle = 'rgba(40,44,32,0.16)';
  x.beginPath();
  x.ellipse(c.x, c.y + pd.ry * 0.3, pd.rx * 1.02, pd.ry * 0.45, 0, 0, TAU);
  x.fill();
  for (const d of dabs) {
    const px = c.x + d.u * pd.rx, py = c.y + d.v * pd.ry;
    const r = pd.ry * 0.9 * d.sz + 1.5;
    const idx = d.v > 0.2 ? 0 : d.v > -0.25 ? 1 + (d.shade > 0.6 ? 1 : 0) : 2 + (d.shade > 0.5 ? 1 : 0);
    x.globalAlpha = 0.42 + 0.38 * d.shade;
    x.fillStyle = C.leaf[idx];
    x.beginPath();
    x.ellipse(px, py, r * 1.3, r * 0.85, (d.rot - 1.5) * 0.3, 0, TAU);
    x.fill();
  }
  // a few ink flicks along the underside
  x.strokeStyle = C.ink;
  x.lineWidth = 1.1;
  x.globalAlpha = 0.5;
  const flicks = Math.max(2, Math.round(pd.rx / 14));
  for (let k = 0; k < flicks; k++) {
    const u = -0.8 + (1.6 * (k + 0.5)) / flicks + (rng() - 0.5) * 0.1;
    const px = c.x + u * pd.rx * 0.95, py = c.y + pd.ry * 0.55 * Math.sqrt(Math.max(0, 1 - u * u));
    const rr = 3 + pd.ry * 0.12;
    x.beginPath();
    x.arc(px, py - rr, rr, 0.2 * Math.PI, 0.8 * Math.PI);
    x.stroke();
  }
  x.globalAlpha = 1;
}

function drawPot(x) {
  const top = 604, rimH = 11, bot = 668, lx = 236, rx = 564, blx = 258, brx = 542;
  x.fillStyle = 'rgba(42,38,34,0.13)';
  x.beginPath(); x.ellipse(400, bot + 13, 205, 9, 0, 0, TAU); x.fill();

  x.beginPath();
  x.moveTo(lx + 8, top + rimH); x.lineTo(rx - 8, top + rimH); x.lineTo(brx, bot); x.lineTo(blx, bot); x.closePath();
  const g = x.createLinearGradient(lx, 0, rx, 0);
  g.addColorStop(0, 'rgba(60,68,72,0.95)');
  g.addColorStop(0.42, 'rgba(100,109,112,0.9)');
  g.addColorStop(1, 'rgba(50,57,61,0.95)');
  x.fillStyle = g; x.fill();
  x.strokeStyle = C.ink; x.lineWidth = 2; x.lineJoin = 'round'; x.stroke();

  x.fillStyle = C.ink; x.globalAlpha = 0.85;
  x.fillRect(blx + 12, bot, 26, 9); x.fillRect(brx - 38, bot, 26, 9);
  x.globalAlpha = 1;

  x.fillStyle = '#4c565b';
  x.beginPath(); x.rect(lx, top, rx - lx, rimH); x.fill();
  x.lineWidth = 2.2; x.stroke();

  x.strokeStyle = 'rgba(232,223,202,0.13)'; x.lineWidth = 1;
  for (let k = 0; k < 6; k++) {
    const y = top + rimH + 9 + k * 8;
    x.beginPath(); x.moveTo(lx + 24 + k * 4, y); x.lineTo(rx - 34 - k * 3, y + 0.6); x.stroke();
  }
  x.fillStyle = 'rgba(232,223,202,0.2)';
  x.font = `20px ${SERIF}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('寿', 400, 642);
}

function drawSoil(x) {
  x.fillStyle = '#463d33';
  x.beginPath(); x.moveTo(244, 605); x.quadraticCurveTo(400, 588, 556, 605); x.closePath(); x.fill();
  const r = mulberry32(11);
  for (let k = 0; k < 46; k++) {
    const t = r(), px = 250 + 300 * t;
    const py = (1 - t) ** 2 * 605 + 2 * t * (1 - t) * 588 + t * t * 605 - 1 - r() * 2;
    x.globalAlpha = 0.5 + 0.4 * r();
    x.fillStyle = C.leaf[1 + Math.floor(r() * 3)];
    x.beginPath(); x.ellipse(px, py, 3 + r() * 5, 1.6 + r() * 1.6, 0, 0, TAU); x.fill();
  }
  x.globalAlpha = 1;
}

function drawTree(x, tree, lay) {
  drawWood(x, lay);
  drawSoil(x);
  drawNebari(x, lay);
  for (const pd of tree.pads) {
    const c = padCenter(lay, pd);
    if (c) drawPad(x, pd, c);
  }
}

function drawWire(x, i, cov, alpha, lw = 1.4) {
  if (i.n.len < 4 || cov <= 0) return;
  const step = Math.max(0.03, 7 / i.n.len);
  x.strokeStyle = C.copper; x.lineWidth = lw; x.globalAlpha = alpha;
  for (let t = 0.02; t < cov; t += step) {
    const t2 = Math.min(1, t + step * 0.6);
    const a = bez(i, t), b = bez(i, t2), na = normalAt(i, t), nb = normalAt(i, t2);
    const wa = widthAt(i, t) / 2 + 1.5, wb = widthAt(i, t2) / 2 + 1.5;
    x.beginPath();
    x.moveTo(a.x + na.x * wa, a.y + na.y * wa);
    x.lineTo(b.x - nb.x * wb, b.y - nb.y * wb);
    x.stroke();
  }
  x.globalAlpha = 1;
}

function drawIncense(x, prog, time) {
  const bx = 716, by = 598, full = 250, top = by - full * (1 - prog);
  x.strokeStyle = 'rgba(42,38,34,0.15)'; x.lineWidth = 2; x.setLineDash([2, 5]);
  x.beginPath(); x.moveTo(bx, top); x.lineTo(bx, by - full); x.stroke();
  x.setLineDash([]);
  x.strokeStyle = '#6e5c45'; x.lineWidth = 3;
  x.beginPath(); x.moveTo(bx, by); x.lineTo(bx, top); x.stroke();
  x.strokeStyle = 'rgba(110,100,90,0.2)'; x.lineWidth = 1.4;
  for (let w = 0; w < 3; w++) {
    x.beginPath();
    for (let s = 0; s < 34; s++) {
      const yy = top - s * 6;
      const xx = bx + Math.sin(s * 0.32 + time * 1.5 + w * 2.1) * s * 0.45 + w * s * 0.15;
      if (s) x.lineTo(xx, yy); else x.moveTo(xx, yy);
    }
    x.stroke();
  }
  const g = x.createRadialGradient(bx, top, 0, bx, top, 11);
  g.addColorStop(0, 'rgba(196,103,63,0.65)'); g.addColorStop(1, 'rgba(196,103,63,0)');
  x.fillStyle = g; dot(x, bx, top, 11);
  x.fillStyle = '#c4673f'; dot(x, bx, top, 2.6);
  x.fillStyle = 'rgba(42,38,34,0.85)';
  x.beginPath(); x.ellipse(bx, by + 4, 26, 7, 0, 0, Math.PI); x.lineTo(bx - 26, by + 4); x.fill();
  x.beginPath(); x.ellipse(bx, by + 4, 26, 5, 0, 0, TAU); x.fill();

  const left = Math.max(0, Math.ceil(MEMO_TIME - G.memoT));
  x.fillStyle = C.ink; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `600 40px ${SERIF}`; x.fillText(KANJI_NUM[left], bx, by + 52);
  x.font = `13px ${SERIF}`; x.globalAlpha = 0.6; x.fillText(`${left}s`, bx, by + 82); x.globalAlpha = 1;
}

// Spiral incense coil: burns from the outside in while the grow timer runs.
function drawCoilTimer(x, time) {
  const cx = 722, cy = 78, R = 30, turns = 3.2, burnt = 1 - G.timeLeft / G.timeLimit;
  const pt = s => {
    const a = s * turns * TAU - Math.PI / 2, r = R * (1 - 0.82 * s);
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  };
  const path = (s0, s1) => {
    x.beginPath();
    const N = Math.max(2, Math.ceil((s1 - s0) * 160));
    for (let k = 0; k <= N; k++) {
      const p = pt(lerp(s0, s1, k / N));
      if (k) x.lineTo(p.x, p.y); else x.moveTo(p.x, p.y);
    }
  };
  x.lineCap = 'round';
  x.strokeStyle = 'rgba(42,38,34,0.16)'; x.lineWidth = 2; x.setLineDash([1.5, 4]);
  path(0, burnt); x.stroke(); x.setLineDash([]);
  x.strokeStyle = '#6e5c45'; x.lineWidth = 3.4;
  path(burnt, 1); x.stroke();
  x.lineCap = 'butt';
  x.fillStyle = C.ink; dot(x, cx, cy, 2.5);

  const e = pt(burnt), low = G.timeLeft < 10;
  if (G.timerOn) {
    x.strokeStyle = 'rgba(110,100,90,0.2)'; x.lineWidth = 1.2;
    x.beginPath();
    for (let s = 0; s < 22; s++) {
      const xx = e.x + Math.sin(s * 0.35 + time * 1.6) * s * 0.4, yy = e.y - s * 5;
      if (s) x.lineTo(xx, yy); else x.moveTo(xx, yy);
    }
    x.stroke();
    const glow = low ? 13 + Math.sin(time * 10) * 4 : 10;
    const g = x.createRadialGradient(e.x, e.y, 0, e.x, e.y, glow);
    g.addColorStop(0, 'rgba(196,103,63,0.7)'); g.addColorStop(1, 'rgba(196,103,63,0)');
    x.fillStyle = g; dot(x, e.x, e.y, glow);
    x.fillStyle = '#c4673f'; dot(x, e.x, e.y, 2.6);
  }

  const secs = Math.ceil(G.timeLeft);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = low && G.timerOn ? C.seal : C.ink;
  x.font = `600 15px ${SERIF}`;
  x.fillText(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, cx, cy + R + 16);
  if (!G.timerOn) {
    x.font = `11px ${SERIF}`; x.globalAlpha = 0.6;
    x.fillText('lights at your', cx, cy + R + 33);
    x.fillText('first stroke', cx, cy + R + 46);
    x.globalAlpha = 1;
  }
}

function drawWireLegend(x) {
  x.save();
  x.translate(30, 718);
  x.strokeStyle = C.ink; x.lineWidth = 5; x.lineCap = 'round';
  x.beginPath(); x.moveTo(0, 0); x.lineTo(34, 0); x.stroke();
  x.strokeStyle = C.copper; x.lineWidth = 1.4; x.lineCap = 'butt';
  for (let k = 0; k < 5; k++) { x.beginPath(); x.moveTo(3 + k * 6.5, -4); x.lineTo(7 + k * 6.5, 4); x.stroke(); }
  x.fillStyle = C.ink; x.font = `13px ${SERIF}`; x.textAlign = 'left'; x.textBaseline = 'middle';
  x.fillText('Copper wire means the branch', 46, -8);
  x.fillText('was bent down with 曲 Twist', 46, 9);
  x.restore();
}

/* ---------- sun and shade ----------
   The sun crosses the sky while the incense burns. Leaf clouds only grow
   where its light reaches; higher clouds shade the ones behind them. */

const SUN = { x0: 95, x1: 705, yLow: 330, yHigh: 120, r: 40 };
const SHADE_GROWTH = 0.06; // growth speed in full shade, vs 1 in full sun

function sunProgress() {
  if (G.state === 'grow' || G.state === 'result') return 1 - G.timeLeft / G.timeLimit;
  return G.state === 'title' ? 0.72 : 0;
}
function sunPos(s = sunProgress()) {
  return { x: lerp(SUN.x0, SUN.x1, s), y: SUN.yLow - (SUN.yLow - SUN.yHigh) * Math.sin(Math.PI * s) };
}

// The sun is far away, so its light arrives in parallel rays from one direction.
const SHADOW_LEN = 330;
function lightDir(sun = sunPos()) {
  const dx = sun.x - BASE.x, dy = sun.y - BASE.y, d = Math.hypot(dx, dy) || 1;
  return { x: dx / d, y: dy / d }; // unit vector pointing toward the sun
}

// Can sunlight reach point p? `skip` is the leaf cloud p belongs to.
function sunReaches(tree, lay, p, skip, sunArg = sunPos()) {
  const ld = lightDir(sunArg), sun = { x: p.x + ld.x * SHADOW_LEN, y: p.y + ld.y * SHADOW_LEN };
  for (const pd of tree.pads) {
    if (pd === skip) continue;
    const c = padCenter(lay, pd);
    if (!c) continue;
    const rx = shadeRx(pd), ry = shadeRy(pd);
    const n0 = { x: (p.x - c.x) / rx, y: (p.y - c.y) / ry };
    const n1 = { x: (sun.x - c.x) / rx, y: (sun.y - c.y) / ry };
    if (distToSeg({ x: 0, y: 0 }, n0, n1) < 1) return false;
  }
  return true;
}

// Share of a leaf cloud's crown that is in sunlight, 0..1.
function padLight(tree, lay, pd, sun = sunPos()) {
  const c = padCenter(lay, pd);
  if (!c) return 1;
  let lit = 0;
  for (const u of [-0.8, -0.4, 0, 0.4, 0.8]) {
    if (sunReaches(tree, lay, { x: c.x + u * pd.rx, y: c.y - pd.ry * 0.5 }, pd, sun)) lit++;
  }
  return lit / 5;
}

function drawSun(x) {
  const p = sunPos();
  if (G.state === 'grow') {
    x.strokeStyle = 'rgba(165,73,58,0.18)'; x.lineWidth = 1.2; x.setLineDash([2, 7]);
    x.beginPath();
    for (let k = 0; k <= 40; k++) {
      const q = sunPos(k / 40);
      if (k) x.lineTo(q.x, q.y); else x.moveTo(q.x, q.y);
    }
    x.stroke(); x.setLineDash([]);
  }
  const g = x.createRadialGradient(p.x, p.y, SUN.r * 0.6, p.x, p.y, SUN.r * 2.2);
  g.addColorStop(0, 'rgba(214,150,110,0.22)'); g.addColorStop(1, 'rgba(214,150,110,0)');
  x.fillStyle = g; dot(x, p.x, p.y, SUN.r * 2.2);
  x.fillStyle = 'rgba(176,92,70,0.28)'; dot(x, p.x, p.y, SUN.r);
}

// The silhouette the light test uses, as an axis-aligned ellipse.
const shadeRx = pd => pd.rx + pd.ry * 0.25, shadeRy = pd => pd.ry * 1.05;

const shadowCv = document.createElement('canvas');

// Long shadows thrown away from the sun by every leaf cloud.
function drawCastShadows(x, tree, lay) {
  if (shadowCv.width !== canvas.width || shadowCv.height !== canvas.height) {
    shadowCv.width = canvas.width; shadowCv.height = canvas.height;
  }
  const sx = shadowCv.getContext('2d'), ld = lightDir(), L = SHADOW_LEN;
  sx.setTransform(1, 0, 0, 1, 0, 0);
  sx.clearRect(0, 0, shadowCv.width, shadowCv.height);
  sx.setTransform(view.k, 0, 0, view.k, 0, 0);
  for (const pd of tree.pads) {
    const c = padCenter(lay, pd);
    if (!c) continue;
    const rx = shadeRx(pd), ry = shadeRy(pd);
    const dx = -ld.x, dy = -ld.y; // shadow falls away from the sun
    const nx = -dy, ny = dx, k = Math.sqrt(rx * rx * nx * nx + ry * ry * ny * ny) || 1;
    const ex = rx * rx * nx / k, ey = ry * ry * ny / k; // ellipse edge facing sideways to the light
    const p1 = { x: c.x + ex, y: c.y + ey }, p2 = { x: c.x - ex, y: c.y - ey };
    const f1 = { x: p1.x + dx * L, y: p1.y + dy * L }, f2 = { x: p2.x + dx * L, y: p2.y + dy * L };
    const g = sx.createLinearGradient(c.x, c.y, c.x + dx * L, c.y + dy * L);
    g.addColorStop(0, 'rgba(34,42,58,1)'); g.addColorStop(0.7, 'rgba(34,42,58,0.55)'); g.addColorStop(1, 'rgba(34,42,58,0)');
    sx.fillStyle = g;
    sx.beginPath(); sx.moveTo(p1.x, p1.y); sx.lineTo(f1.x, f1.y); sx.lineTo(f2.x, f2.y); sx.lineTo(p2.x, p2.y); sx.closePath(); sx.fill();
  }
  x.save();
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 0.2 * (skyLight() - 0.15) / 0.85;
  x.drawImage(shadowCv, 0, 0);
  x.restore();
}

/* ---------- sky clouds ----------
   Ink-wash clouds drift across the sky. When one crosses the sun the
   whole tree falls into shade and leaves grow slowly until it passes. */

function newSkyCloud(onscreen) {
  const dir = Math.random() < 0.5 ? 1 : -1;
  const w = 150 + Math.random() * 110, h = 50 + Math.random() * 20;
  const speed = 14 + Math.random() * 14;
  let x0 = onscreen ? 120 + Math.random() * 560 : (dir > 0 ? -w : W + w);
  let y = 90 + Math.random() * 220;
  if (!onscreen && G.state === 'grow' && Math.random() < 0.65) {
    // aim at where the sun will be when this cloud reaches it
    const now = sunPos(), t = Math.abs(now.x - x0) / speed;
    const s = clamp(sunProgress() + (G.timerOn ? t / G.timeLimit : 0), 0, 1);
    y = sunPos(s).y + (Math.random() - 0.5) * 50;
  }
  return { x: x0, y, w, h, vx: dir * speed, seed: randSeed() };
}

function updateSky(dt) {
  if (G.state === 'result') return;
  for (const c of G.clouds) c.x += c.vx * dt;
  G.clouds = G.clouds.filter(c => c.x > -c.w * 1.2 && c.x < W + c.w * 1.2);
  G.cloudTimer -= dt;
  if (G.cloudTimer <= 0 && G.clouds.length < 3) {
    G.clouds.push(newSkyCloud(false));
    G.cloudTimer = 7 + Math.random() * 8;
  }
  const sky = skyLight();
  if (G.state === 'grow' && sky < 0.5 && !G.overcast) {
    G.overcast = true;
    toast('曇 A cloud covers the sun. Leaves grow slowly until it passes.', 3);
  } else if (sky > 0.8) G.overcast = false;
}

// 1 = clear sun, down to 0.15 when a cloud sits right over it.
function skyLight(sun = sunPos()) {
  let cover = 0;
  for (const c of G.clouds) {
    const d = Math.hypot((sun.x - c.x) / (c.w / 2 + SUN.r * 0.4), (sun.y - c.y) / (c.h / 2 + SUN.r * 0.4));
    cover = Math.max(cover, clamp((1.1 - d) / 0.45, 0, 1));
  }
  return 1 - 0.85 * cover;
}

function drawSkyClouds(x) {
  for (const c of G.clouds) {
    const r = mulberry32(c.seed), puffs = 6;
    x.fillStyle = 'rgba(220,214,202,0.96)';
    x.beginPath(); x.ellipse(c.x, c.y, c.w * 0.44, c.h * 0.62, 0, 0, TAU); x.fill();
    for (let k = 0; k < puffs; k++) {
      const u = (k / (puffs - 1) - 0.5) * c.w * 0.8;
      const pr = c.h * (0.55 + 0.5 * r()) * (1 - Math.abs(u) / c.w);
      const py = c.y - pr * 0.35 + (r() - 0.5) * 6;
      const g = x.createRadialGradient(c.x + u, py, 0, c.x + u, py, pr * 1.6);
      g.addColorStop(0, 'rgba(222,216,204,0.95)'); g.addColorStop(0.6, 'rgba(206,202,194,0.75)'); g.addColorStop(1, 'rgba(206,202,194,0)');
      x.fillStyle = g; dot(x, c.x + u, py, pr * 1.6);
    }
    // grey underside wash and a dry ink line along the base
    const g = x.createLinearGradient(0, c.y - c.h * 0.2, 0, c.y + c.h * 0.6);
    g.addColorStop(0, 'rgba(120,124,132,0)'); g.addColorStop(1, 'rgba(120,124,132,0.32)');
    x.fillStyle = g;
    x.beginPath(); x.ellipse(c.x, c.y + c.h * 0.15, c.w * 0.52, c.h * 0.45, 0, 0, TAU); x.fill();
    x.strokeStyle = 'rgba(42,38,34,0.32)'; x.lineWidth = 1.2; x.lineCap = 'round';
    x.beginPath(); x.moveTo(c.x - c.w * 0.5, c.y + c.h * 0.42);
    x.quadraticCurveTo(c.x, c.y + c.h * 0.55, c.x + c.w * 0.48, c.y + c.h * 0.4); x.stroke();
    // a curl or two on top, like a painted auspicious cloud
    for (let k = 0; k < 2; k++) {
      const cx = c.x + (k ? 0.18 : -0.2) * c.w, cy = c.y - c.h * 0.35, rr = c.h * (0.32 + 0.1 * k);
      x.beginPath(); x.arc(cx, cy, rr, Math.PI * 1.05, Math.PI * 1.95); x.stroke();
    }
    x.lineCap = 'butt';
  }
}

function drawShade(x, tree, lay, marks) {
  const sun = sunPos();
  for (const pd of tree.pads) {
    const light = padLight(tree, lay, pd, sun), c = padCenter(lay, pd);
    if (light < 1) {
      x.fillStyle = `rgba(36,42,56,${0.38 * (1 - light)})`;
      padPath(x, c, pd, 0);
      x.fill();
    }
    if (marks) {
      const cloudy = light >= 0.5 && skyLight() < 0.5, lit = light >= 0.5 && !cloudy, my = c.y - pd.ry * 1.2 - 12;
      x.fillStyle = lit ? 'rgba(232,223,202,0.85)' : cloudy ? 'rgba(150,152,158,0.9)' : 'rgba(60,66,78,0.85)';
      dot(x, c.x, my, 10);
      x.fillStyle = lit ? '#9a6a35' : C.paper;
      x.font = `600 12px ${SERIF}`; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(lit ? '日' : cloudy ? '曇' : '陰', c.x, my + 0.5);
    }
  }
}

function drawSunRay(x, lay, p, skip) {
  const sun = sunPos(), lit = sunReaches(G.player, lay, p, skip, sun), ld = lightDir(sun);
  const end = { x: p.x + ld.x * SHADOW_LEN, y: p.y + ld.y * SHADOW_LEN };
  x.strokeStyle = lit ? 'rgba(196,130,60,0.55)' : 'rgba(42,38,34,0.3)';
  x.lineWidth = 1.2; x.setLineDash(lit ? [6, 5] : [2, 6]);
  x.beginPath(); x.moveTo(p.x, p.y); x.lineTo(end.x, end.y); x.stroke(); x.setLineDash([]);
  x.fillStyle = lit ? '#9a6a35' : C.ink; x.globalAlpha = 0.85;
  x.font = `13px ${SERIF}`; x.textAlign = 'left'; x.textBaseline = 'middle';
  const label = !lit ? `陰 shade · ${Math.round(1 / SHADE_GROWTH)}× slower`
    : skyLight(sun) < 0.5 ? '曇 cloud over the sun · slow' : '日 sunlit · full speed';
  x.strokeStyle = 'rgba(232,223,202,0.9)'; x.lineWidth = 4; x.lineJoin = 'round';
  x.strokeText(label, p.x + 14, p.y + 18);
  x.fillText(label, p.x + 14, p.y + 18);
  x.globalAlpha = 1;
}

/* ---------- paper background ---------- */

function buildPaper() {
  const cv = document.createElement('canvas');
  cv.width = W * 2; cv.height = H * 2;
  const x = cv.getContext('2d');
  x.scale(2, 2);
  x.fillStyle = C.paper; x.fillRect(0, 0, W, H);
  const r = mulberry32(7);

  for (let k = 0; k < 40; k++) {
    const cx = r() * W, cy = r() * H, rad = 40 + r() * 140;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, `rgba(150,125,90,${0.03 + r() * 0.03})`); g.addColorStop(1, 'rgba(150,125,90,0)');
    x.fillStyle = g; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  for (let k = 0; k < 900; k++) {
    const x0 = r() * W, y0 = r() * H, len = 4 + r() * 14, a = r() * Math.PI;
    x.strokeStyle = `rgba(120,100,70,${0.04 + r() * 0.06})`; x.lineWidth = 0.4 + r() * 0.6;
    x.beginPath(); x.moveTo(x0, y0);
    x.quadraticCurveTo(x0 + Math.cos(a) * len * 0.5 + r() * 3, y0 + Math.sin(a) * len * 0.5, x0 + Math.cos(a) * len, y0 + Math.sin(a) * len);
    x.stroke();
  }
  for (let k = 0; k < 1500; k++) {
    x.fillStyle = `rgba(90,70,50,${r() * 0.09})`; x.fillRect(r() * W, r() * H, 0.7, 0.7);
  }

  // far mountains
  const mountains = (baseY, amp, alpha, blur, ph) => {
    x.save(); x.filter = `blur(${blur}px)`;
    x.fillStyle = `rgba(60,62,58,${alpha})`;
    x.beginPath(); x.moveTo(-20, baseY + 90);
    for (let px = -20; px <= W + 20; px += 16) {
      const y = baseY - amp * (0.55 + 0.45 * Math.sin(px * 0.009 + ph)) * (0.6 + 0.4 * Math.sin(px * 0.023 + ph * 2)) + r() * 4;
      x.lineTo(px, y);
    }
    x.lineTo(W + 20, baseY + 90); x.closePath(); x.fill(); x.restore();
    const g = x.createLinearGradient(0, baseY - 20, 0, baseY + 80);
    g.addColorStop(0, 'rgba(232,223,202,0)'); g.addColorStop(1, 'rgba(232,223,202,1)');
    x.fillStyle = g; x.fillRect(0, baseY - 20, W, 100);
  };
  mountains(400, 120, 0.07, 4, 1.3);
  mountains(470, 80, 0.1, 2, 4.1);

  x.fillStyle = 'rgba(42,38,34,0.12)';
  x.beginPath(); x.ellipse(400, 684, 320, 2.5, 0, 0, TAU); x.fill();

  // calligraphy column: 忍耐, "patience"
  x.fillStyle = 'rgba(42,38,34,0.62)';
  x.font = `600 30px ${SERIF}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('忍', 58, 82); x.fillText('耐', 58, 120);
  x.fillStyle = 'rgba(165,73,58,0.8)'; x.fillRect(46, 146, 24, 24);
  x.fillStyle = C.paper; x.font = `600 16px ${SERIF}`; x.fillText('樹', 58, 158.5);

  const v = x.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.8);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(70,52,30,0.22)');
  x.fillStyle = v; x.fillRect(0, 0, W, H);
  return cv;
}

/* ---------- scoring ---------- */

function scoreTrees(target, player) {
  const S = 0.4, w = Math.round(W * S), h = Math.round(H * S);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const x = cv.getContext('2d', { willReadFrequently: true });
  const lt = layout(target), lp = layout(player);
  const mask = (tree, lay, part, extra) => {
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, w, h);
    x.setTransform(S, 0, 0, S, 0, 0); x.fillStyle = '#000';
    drawShape(x, tree, lay, { wood: part === 'wood', leaves: part === 'leaf', extra });
    return x.getImageData(0, 0, w, h).data;
  };
  const res = {};
  for (const [part, tol] of [['wood', 12], ['leaf', 16]]) {
    const T = mask(target, lt, part, 0), Tf = mask(target, lt, part, tol);
    const P = mask(player, lp, part, 0), Pf = mask(player, lp, part, tol);
    let t = 0, tp = 0, p = 0, pt = 0;
    for (let k = 3; k < T.length; k += 4) {
      if (T[k] > 127) { t++; if (Pf[k] > 127) tp++; }
      if (P[k] > 127) { p++; if (Tf[k] > 127) pt++; }
    }
    const rec = t ? tp / t : 0, prec = p ? pt / p : 0;
    res[part] = rec + prec > 0 ? 2 * rec * prec / (rec + prec) : 0;
  }
  return { wood: res.wood, leaf: res.leaf, total: 0.45 * res.wood + 0.55 * res.leaf };
}

/* ---------- game state ---------- */

const $ = s => document.querySelector(s);
const canvas = $('#c'), ctx = canvas.getContext('2d');
const view = { k: 1, css: 1 };
let paper = buildPaper();
document.fonts && document.fonts.ready.then(() => { paper = buildPaper(); });

const G = {
  state: 'title', level: 1, tool: 'grow',
  target: null, style: '', outlineInk: null, outlineRed: null,
  player: seedling(), demo: genTarget(3).tree,
  memoT: 0, peeks: 1, peekPenalty: 0, peekT: 0, resultT: 0, result: null,
  timeLimit: 60, timeLeft: 60, timerOn: false, timedOut: false, warned: false,
  undo: [], snapshot: null, action: null,
  pointer: { x: -99, y: -99, down: false, inside: false },
  parts: [], trail: [], wires: new Map(), toast: null, time: 0,
  clouds: [], cloudTimer: 4, overcast: false,
};

function toast(text, dur = 2.4) { G.toast = { text, t: dur, dur }; }

function setTool(t) {
  G.tool = t;
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  $('#hint').innerHTML = HINTS[t];
}

function newRound(sameTarget) {
  if (!sameTarget || !G.target) {
    const g = genTarget(G.level);
    G.target = g.tree; G.style = g.style;
  }
  G.outlineInk = makeOutline(G.target, C.ink);
  G.outlineRed = makeOutline(G.target, C.seal);
  G.player = seedling();
  G.undo = []; G.action = null; G.parts = []; G.trail = []; G.wires.clear();
  G.clouds = [newSkyCloud(true)]; G.cloudTimer = 6 + Math.random() * 6; G.overcast = false;
  G.peeks = 1; G.peekPenalty = 0; G.peekT = 0; G.memoT = 0; G.result = null;
  // random time limit, scaled to how much there is to grow
  const base = 30 + 8 * G.target.nodes.length + 6 * G.target.pads.length;
  G.timeLimit = Math.round(base * (0.75 + 0.5 * Math.random()) / 5) * 5;
  G.timeLeft = G.timeLimit; G.timerOn = false; G.timedOut = false; G.warned = false;
  G.state = 'memorise';
  $('#overlay').hidden = true;
  $('#readyBtn').hidden = false;
  $('#resultPanel').hidden = true;
  $('#toolPanel').hidden = false;
  $('#side').classList.add('locked');
  $('#side').classList.remove('intro');
  $('#levelLabel').textContent = `Tree ${G.level}`;
  $('#status').textContent = 'Memorise the shape before the incense burns out.';
  $('#hint').innerHTML = 'Look closely: the trunk’s lean, where each branch leaves it, the size of every leaf cloud, and which branches are wrapped in <b>copper wire</b> (those were bent down with Twist).';
  updateButtons();
}

function startGrow() {
  G.state = 'grow';
  $('#readyBtn').hidden = true;
  $('#side').classList.remove('locked');
  $('#status').textContent = 'Grow the tree from memory, then present it.';
  setTool(G.tool);
  toast('The shape has faded. Grow it from memory.', 3);
  updateButtons();
}

function updateButtons() {
  $('#undoBtn').disabled = !G.undo.length;
  $('#peekBtn').disabled = G.peeks <= 0 || G.state !== 'grow';
  $('#peekCount').textContent = G.peeks > 0 ? `(${G.peeks} left, −${PEEK_COST})` : '(used)';
}

function undo() {
  if (G.state !== 'grow' || G.action || !G.undo.length) return;
  G.player = JSON.parse(G.undo.pop());
  updateButtons();
}

function peek() {
  if (G.state !== 'grow' || G.peeks <= 0) return;
  G.peeks--; G.peekPenalty += PEEK_COST; G.peekT = PEEK_TIME;
  updateButtons();
}

function present() {
  if (G.state !== 'grow') return;
  endAction();
  const s = scoreTrees(G.target, G.player);
  const pct = Math.max(0, Math.round(s.total * 100) - G.peekPenalty);
  G.result = { ...s, pct };
  G.resultT = 0;
  G.state = 'result';
  const [, k, name, text] = GRADES.find(g => pct >= g[0]);
  const stamp = $('#gradeStamp');
  stamp.textContent = k;
  stamp.style.animation = 'none'; void stamp.offsetWidth; stamp.style.animation = '';
  $('#scoreNum').textContent = pct;
  $('#gradeName').textContent = name;
  $('#gradeText').textContent = text;
  $('#woodPct').textContent = Math.round(s.wood * 100) + '%';
  $('#leafPct').textContent = Math.round(s.leaf * 100) + '%';
  $('#peekPct').textContent = G.peekPenalty ? `−${G.peekPenalty}` : 'none';
  const used = Math.round(G.timeLimit - G.timeLeft), fmt = t => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  $('#timePct').textContent = G.timedOut ? 'burned out' : `${fmt(used)} of ${fmt(G.timeLimit)}`;
  $('#styleName').textContent = STYLE_NAMES[G.style];
  $('#toolPanel').hidden = true;
  $('#resultPanel').hidden = false;
  $('#status').textContent = G.timedOut ? 'The incense burned out. The red line shows the tree you memorised.' : 'The red line shows the tree you memorised.';
  $('#hint').innerHTML = 'Press <b>Next tree</b> for a new shape. Later trees have more branches and trickier styles.';
}

/* ---------- input ---------- */

function toLogical(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - r.left - canvas.clientLeft) / view.css,
    y: (e.clientY - r.top - canvas.clientTop) / view.css,
  };
}

function nodeById(id) { return G.player.nodes.find(n => n.id === id); }

function startAction(p) {
  const lay = layout(G.player);
  if (G.tool === 'grow') {
    const hit = nearestBranch(lay, p, 16);
    if (!hit) { toast('Press on a branch to grow a shoot from it.'); return; }
    const i = hit.info;
    const t = hit.t > 0.88 || i.n.len < 20 ? 1 : hit.t;
    const n = addNode(G.player, i.n.id, t, 0, 0);
    G.action = { type: 'grow', id: n.id };
    spawn('chip', hit.x, hit.y, 4);
  } else if (G.tool === 'wire') {
    const hit = nearestBranch(lay, p, 16);
    if (!hit) { toast('Press on a branch, then circle around it to wind wire.'); return; }
    const i = hit.info;
    const k = (26 * Math.PI / 180) / TAU / (1 + i.sub / 600);
    G.action = { type: 'wire', id: i.n.id, cx: hit.x, cy: hit.y, lastAng: null, startAng: null, accum: 0, rel0: i.n.rel, k };
  } else if (G.tool === 'mist') {
    let best = null;
    for (const pd of G.player.pads) {
      const c = padCenter(lay, pd);
      const nd = Math.hypot((p.x - c.x) / (pd.rx + 15), (p.y - c.y) / (pd.ry + 12));
      if (nd < 1 && (!best || nd < best.nd)) best = { pd, nd };
    }
    let pad;
    if (best) pad = best.pd;
    else {
      const hit = nearestBranch(lay, p, 60);
      if (!hit) { toast('Leaves need a branch. Scrub closer to one.'); return; }
      const i = hit.info, att = bez(i, hit.t);
      let dx = p.x - att.x, dy = p.y - att.y;
      const d = Math.hypot(dx, dy);
      if (d > 30) { dx *= 30 / d; dy *= 30 / d; }
      pad = addPad(G.player, i, hit.t, dx, dy, 7, 3.5);
    }
    G.action = { type: 'mist', pad, lastX: p.x, lastY: p.y, dir: null, run: 0 };
  } else if (G.tool === 'cut') {
    G.action = { type: 'cut', lastX: p.x, lastY: p.y };
    G.trail.push({ x: p.x, y: p.y, t: G.time });
  }
}

function moveAction(p) {
  const a = G.action;
  if (!a) return;
  if (a.type === 'wire') {
    const dx = p.x - a.cx, dy = p.y - a.cy;
    if (Math.hypot(dx, dy) < 14) return;
    const ang = Math.atan2(dy, dx);
    if (a.lastAng != null) a.accum += wrapAng(ang - a.lastAng);
    else a.startAng = ang;
    a.lastAng = ang;
    const n = nodeById(a.id);
    if (!n) return;
    const lim = n.parent == null ? 1.2 : 2.6;
    n.rel = clamp(a.rel0 + a.accum * a.k, -lim, lim);
  } else if (a.type === 'mist') {
    const vx = p.x - a.lastX, vy = p.y - a.lastY, d = Math.hypot(vx, vy);
    if (d < 2) return;
    a.lastX = p.x; a.lastY = p.y;
    const pd = a.pad, ux = vx / d, uy = vy / d;
    a.light = padLight(G.player, layout(G.player), pd) * skyLight();
    const sunG = SHADE_GROWTH + (1 - SHADE_GROWTH) * a.light; // leaves barely grow in shade
    if (a.light < 0.4 && skyLight() > 0.5 && !a.shadeWarned) {
      a.shadeWarned = true;
      toast('In shade: leaves grow slowly. Grow lower clouds first, or wait for the sun to move.', 3.5);
    }
    if (a.dir && (ux * a.dir.x + uy * a.dir.y) < -0.3 && a.run > 8) {
      // a scrub stroke just ended: horizontal strokes widen, vertical strokes fill out
      const hx = Math.abs(a.dir.x), hy = Math.abs(a.dir.y);
      pd.rx = Math.min(95, pd.rx + (2 + 3.4 * hx) * Math.max(0.12, 1 - pd.rx / 95) * sunG);
      pd.ry = Math.min(52, pd.ry + (0.8 + 2.8 * hy) * Math.max(0.12, 1 - pd.ry / 52) * sunG);
      // leaves gather where you scrub
      const lay = layout(G.player), i = lay.m.get(pd.node);
      if (i) {
        const att = bez(i, pd.t), loc = toLocal(i, p.x - att.x, p.y - att.y);
        pd.ox = lerp(pd.ox, loc.x, 0.12); pd.oy = lerp(pd.oy, loc.y, 0.12);
        const lim = 20 + pd.rx * 0.6, l = Math.hypot(pd.ox, pd.oy);
        if (l > lim) { pd.ox *= lim / l; pd.oy *= lim / l; }
      }
      a.run = 0;
      a.dir = { x: ux, y: uy };
      spawn('mist', p.x, p.y, Math.round(2 + 5 * a.light));
    } else {
      a.dir = a.dir ? { x: a.dir.x * 0.6 + ux * 0.4, y: a.dir.y * 0.6 + uy * 0.4 } : { x: ux, y: uy };
      const l = Math.hypot(a.dir.x, a.dir.y) || 1;
      a.dir.x /= l; a.dir.y /= l;
    }
    a.run += d;
    pd.rx = Math.min(95, pd.rx + d * 0.01 * sunG);
    pd.ry = clamp(pd.ry, pd.rx * 0.28, pd.rx * 0.85);
    if (Math.random() < 0.5) spawn('mist', p.x, p.y, 1);
  } else if (a.type === 'cut') {
    const a0 = { x: a.lastX, y: a.lastY }, a1 = { x: p.x, y: p.y };
    if (Math.hypot(a1.x - a0.x, a1.y - a0.y) < 1) return;
    slash(a0, a1);
    a.lastX = p.x; a.lastY = p.y;
    G.trail.push({ x: p.x, y: p.y, t: G.time });
  }
}

function slash(a0, a1) {
  const done = new Set();
  for (let guard = 0; guard < 12; guard++) {
    const lay = layout(G.player);
    let hit = null;
    for (const i of lay.arr) {
      if (i.n.len < 1 || done.has(i.n.id)) continue;
      const N = Math.max(4, Math.ceil(i.n.len / 6));
      let prev = bez(i, 0);
      for (let k = 1; k <= N && !hit; k++) {
        const cur = bez(i, k / N), u = segInter(a0, a1, prev, cur);
        if (u != null) hit = { i, t: (k - 1 + u) / N, x: lerp(prev.x, cur.x, u), y: lerp(prev.y, cur.y, u) };
        prev = cur;
      }
      if (hit) break;
    }
    if (!hit) break;
    done.add(hit.i.n.id);
    cutNode(G.player, hit.i.n, hit.t);
    spawn('chip', hit.x, hit.y, 8);
  }
  const lay = layout(G.player);
  G.player.pads = G.player.pads.filter(pd => {
    const c = padCenter(lay, pd);
    const n0 = { x: (a0.x - c.x) / pd.rx, y: (a0.y - c.y) / pd.ry };
    const n1 = { x: (a1.x - c.x) / pd.rx, y: (a1.y - c.y) / pd.ry };
    if (distToSeg({ x: 0, y: 0 }, n0, n1) > 0.75) return true;
    for (let k = 0; k < 14; k++) spawn('leaf', c.x + (Math.random() - 0.5) * pd.rx * 1.6, c.y + (Math.random() - 0.5) * pd.ry, 1);
    return false;
  });
}

function endAction() {
  const a = G.action;
  if (a && a.type === 'grow') {
    const n = nodeById(a.id);
    if (n && n.len < 5) G.player.nodes = G.player.nodes.filter(m => m !== n);
  }
  if (a && a.type === 'wire' && Math.abs(a.accum) > 0.3) {
    G.wires.set(a.id, { cov: wireCoverage(a.accum), until: G.time + 2.5 });
  }
  G.action = null;
  if (G.snapshot != null) {
    if (JSON.stringify(G.player) !== G.snapshot) {
      G.undo.push(G.snapshot);
      if (G.undo.length > 80) G.undo.shift();
    }
    G.snapshot = null;
  }
  updateButtons();
}

const wireCoverage = acc => Math.min(1, 0.15 + Math.abs(acc) / TAU * 0.2);

canvas.addEventListener('pointerdown', e => {
  if (G.state !== 'grow' || G.action) return;
  e.preventDefault();
  canvas.setPointerCapture(e.pointerId);
  const p = toLogical(e);
  Object.assign(G.pointer, p, { down: true, inside: true });
  G.snapshot = JSON.stringify(G.player);
  startAction(p);
  if (!G.action) G.snapshot = null;
  else if (!G.timerOn) G.timerOn = true;
});
canvas.addEventListener('pointermove', e => {
  const p = toLogical(e);
  Object.assign(G.pointer, p, { inside: true });
  if (G.state === 'grow') moveAction(p);
});
const release = () => { G.pointer.down = false; if (G.action) endAction(); };
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('pointerleave', () => { if (!G.pointer.down) G.pointer.inside = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

document.querySelectorAll('.tool').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('#undoBtn').addEventListener('click', undo);
$('#peekBtn').addEventListener('click', peek);
$('#presentBtn').addEventListener('click', present);
$('#startBtn').addEventListener('click', () => { G.level = 1; newRound(false); });
$('#readyBtn').addEventListener('click', () => { if (G.state === 'memorise') G.memoT = Math.max(G.memoT, MEMO_TIME); });
$('#nextBtn').addEventListener('click', () => { G.level++; newRound(false); });
$('#retryBtn').addEventListener('click', () => newRound(true));

window.addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (G.state === 'grow') {
    const tools = { 1: 'grow', 2: 'wire', 3: 'mist', 4: 'cut' };
    if (tools[k] && !G.action) setTool(tools[k]);
    else if (k === 'z') undo();
    else if (k === 'p') peek();
    else if (k === 'enter') present();
  } else if (G.state === 'memorise' && (k === ' ' || k === 'enter')) {
    G.memoT = Math.max(G.memoT, MEMO_TIME);
  } else if (G.state === 'result' && k === 'enter') {
    G.level++; newRound(false);
  }
});

/* ---------- particles ---------- */

function spawn(type, x, y, n) {
  for (let k = 0; k < n; k++) {
    const a = Math.random() * TAU, sp = Math.random();
    G.parts.push({
      type, x, y,
      vx: Math.cos(a) * sp * (type === 'mist' ? 30 : 60),
      vy: Math.sin(a) * sp * (type === 'mist' ? 30 : 60) - (type === 'leaf' ? 20 : 0),
      life: 1, max: type === 'mist' ? 0.9 + Math.random() * 0.6 : type === 'leaf' ? 1.6 : 0.5,
      r: type === 'mist' ? 2 + Math.random() * 4 : type === 'leaf' ? 2.5 + Math.random() * 2 : 1 + Math.random() * 1.5,
      rot: Math.random() * TAU, c: C.leaf[Math.floor(Math.random() * 4)],
    });
  }
}

function updateParts(dt) {
  for (const p of G.parts) {
    p.life -= dt / p.max;
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.type === 'mist') { p.vx *= 0.95; p.vy = p.vy * 0.95 - 6 * dt; p.r += 6 * dt; }
    else if (p.type === 'leaf') { p.vy += 70 * dt; p.vx = p.vx * 0.97 + Math.sin(G.time * 3 + p.rot) * 8 * dt; p.rot += 3 * dt; }
    else p.vy += 120 * dt;
  }
  G.parts = G.parts.filter(p => p.life > 0);
}

function drawParts(x) {
  for (const p of G.parts) {
    x.globalAlpha = Math.max(0, p.life) * (p.type === 'mist' ? 0.35 : 0.8);
    if (p.type === 'mist') { x.fillStyle = 'rgb(160,174,178)'; dot(x, p.x, p.y, p.r); }
    else if (p.type === 'leaf') {
      x.fillStyle = p.c;
      x.beginPath(); x.ellipse(p.x, p.y, p.r * 1.4, p.r * 0.7, p.rot, 0, TAU); x.fill();
    } else { x.fillStyle = C.ink; dot(x, p.x, p.y, p.r); }
  }
  x.globalAlpha = 1;
}

/* ---------- guides ---------- */

function drawGuides(x, lay) {
  const a = G.action, p = G.pointer;
  if (a && a.type === 'grow') {
    const n = lay.m.get(a.id);
    if (n) {
      x.strokeStyle = a.blocked ? 'rgba(165,73,58,0.55)' : 'rgba(42,38,34,0.3)'; x.lineWidth = 1; x.setLineDash([2, 6]);
      x.beginPath(); x.moveTo(n.ex, n.ey); x.lineTo(p.x, p.y); x.stroke(); x.setLineDash([]);
      x.strokeStyle = 'rgba(165,73,58,0.6)'; x.lineWidth = 1.2;
      x.beginPath(); x.arc(p.x, p.y, 7 + Math.sin(G.time * 8) * 1.5, 0, TAU); x.stroke();
    }
  } else if (a && a.type === 'wire') {
    const n = lay.m.get(a.id);
    x.strokeStyle = 'rgba(165,73,58,0.45)'; x.lineWidth = 1.2; x.setLineDash([3, 5]);
    x.beginPath(); x.arc(a.cx, a.cy, 32, 0, TAU); x.stroke(); x.setLineDash([]);
    if (a.startAng != null) {
      const frac = a.accum % TAU;
      x.strokeStyle = C.copper; x.lineWidth = 3;
      x.beginPath(); x.arc(a.cx, a.cy, 32, a.startAng, a.startAng + frac, frac < 0); x.stroke();
    }
    if (n) {
      drawWire(x, n, wireCoverage(a.accum), 0.95);
      const deg = Math.round((n.n.rel - a.rel0) * 180 / Math.PI);
      const turns = Math.abs(a.accum) / TAU;
      x.fillStyle = C.ink; x.font = `600 15px ${SERIF}`; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(`${deg > 0 ? '+' : ''}${deg}°`, a.cx, a.cy - 46);
      x.font = `11px ${SERIF}`; x.globalAlpha = 0.6;
      x.fillText(`${turns.toFixed(1)} turns`, a.cx, a.cy + 46); x.globalAlpha = 1;
    }
  } else if (!a && p.inside && (G.tool === 'grow' || G.tool === 'wire')) {
    const hit = nearestBranch(lay, p, 16);
    if (hit) {
      let q = hit;
      if (G.tool === 'grow' && (hit.t > 0.88 || hit.info.n.len < 20)) q = bez(hit.info, 1);
      x.fillStyle = 'rgba(165,73,58,0.85)'; dot(x, q.x, q.y, 4);
      x.strokeStyle = 'rgba(165,73,58,0.4)'; x.lineWidth = 1;
      x.beginPath(); x.arc(q.x, q.y, 9, 0, TAU); x.stroke();
    }
  } else if (!a && p.inside && G.tool === 'mist') {
    let over = null;
    for (const pd of G.player.pads) {
      const c = padCenter(lay, pd);
      if (Math.hypot((p.x - c.x) / (pd.rx + 15), (p.y - c.y) / (pd.ry + 12)) < 1) {
        x.strokeStyle = 'rgba(165,73,58,0.45)'; x.setLineDash([3, 5]); x.lineWidth = 1;
        padPath(x, c, pd, 4); x.stroke(); x.setLineDash([]);
        over = pd;
        break;
      }
    }
    drawSunRay(x, lay, p, over);
  } else if (a && a.type === 'mist') {
    const c = padCenter(lay, a.pad);
    if (c) drawSunRay(x, lay, { x: c.x, y: c.y - a.pad.ry * 0.5 }, a.pad);
  }
  // fading copper wire on recently bent branches
  for (const [id, w] of G.wires) {
    const left = w.until - G.time;
    if (left <= 0 || (a && a.type === 'wire' && a.id === id)) { if (left <= 0) G.wires.delete(id); continue; }
    const i = lay.m.get(id);
    if (i) drawWire(x, i, w.cov, Math.min(1, left / 1.2) * 0.85);
  }
  // slash trail
  G.trail = G.trail.filter(t => G.time - t.t < 0.35);
  for (let k = 1; k < G.trail.length; k++) {
    const p0 = G.trail[k - 1], p1 = G.trail[k];
    x.strokeStyle = `rgba(42,38,34,${0.55 * (1 - (G.time - p1.t) / 0.35)})`;
    x.lineWidth = 1 + 4 * (k / G.trail.length); x.lineCap = 'round';
    x.beginPath(); x.moveTo(p0.x, p0.y); x.lineTo(p1.x, p1.y); x.stroke();
  }
  x.lineCap = 'butt';
}

/* ---------- loop ---------- */

function update(dt) {
  G.time += dt;
  if (G.state === 'memorise') {
    G.memoT += dt;
    if (G.memoT >= MEMO_TIME + FADE_TIME) startGrow();
  }
  if (G.state === 'result') G.resultT += dt;
  G.peekT = Math.max(0, G.peekT - dt);
  if (G.state === 'grow' && G.timerOn) {
    G.timeLeft = Math.max(0, G.timeLeft - dt);
    if (G.timeLeft <= 10 && !G.warned) { G.warned = true; toast('The incense is nearly gone.', 2.5); }
    if (G.timeLeft <= 0) { G.timedOut = true; present(); }
  }
  if (G.toast) { G.toast.t -= dt; if (G.toast.t <= 0) G.toast = null; }

  const a = G.action;
  if (a && a.type === 'grow') {
    const lay = layout(G.player), i = lay.m.get(a.id);
    if (i) {
      const parent = lay.m.get(i.n.parent), n = i.n;
      const sap = 0.55 + 0.9 * clamp((BASE.y - i.sy) / 480, 0, 1); // shoots near the top grow faster
      const f = 1 - n.len / MAXLEN;
      if (f > 0) n.len = Math.min(MAXLEN, n.len + (25 + 150 * Math.pow(f, 1.6)) * sap * dt);
      const dx = G.pointer.x - i.sx, dy = G.pointer.y - i.sy;
      if (Math.hypot(dx, dy) > 12) {
        let want = clamp(wrapAng(Math.atan2(dy, dx) - parent.abs), -2.5, 2.5);
        // shoots grow toward the light: no aiming below level
        const abs = parent.abs + want;
        a.blocked = Math.sin(abs) > LIGHT_SIN;
        if (a.blocked) {
          const lim = Math.cos(abs) >= 0 ? Math.asin(LIGHT_SIN) : Math.PI - Math.asin(LIGHT_SIN);
          want = wrapAng(lim - parent.abs);
          if (!a.warned) { a.warned = true; toast('Shoots grow toward the light. Bend them down with 曲 Twist.', 3); }
        }
        n.rel += wrapAng(want - n.rel) * (1 - Math.exp(-14 * dt));
      }
    }
  }
  updateSky(dt);
  updateParts(dt);
}

function render() {
  const x = ctx;
  x.setTransform(view.k, 0, 0, view.k, 0, 0);
  x.drawImage(paper, 0, 0, W, H);
  drawSun(x);
  drawSkyClouds(x);
  drawPot(x);

  if (G.state === 'title') {
    drawTree(x, G.demo, layout(G.demo));
    return;
  }

  const lay = layout(G.player);
  drawTree(x, G.player, lay);
  for (const i of lay.arr) if (needsWire(i)) drawWire(x, i, 1, 0.75);
  if (G.state === 'grow') {
    drawCastShadows(x, G.player, lay);
    drawShade(x, G.player, lay, G.tool === 'mist');
  }
  const dim = 1 - skyLight();
  if (dim > 0.01) { x.fillStyle = `rgba(70,76,90,${0.2 * dim})`; x.fillRect(0, 0, W, H); }

  if (G.state === 'memorise') {
    const alpha = G.memoT < MEMO_TIME ? 1 : 1 - (G.memoT - MEMO_TIME) / FADE_TIME;
    drawOutline(x, G.outlineInk, alpha);
    drawIncense(x, Math.min(1, G.memoT / MEMO_TIME), G.time);
    if (layout(G.target).arr.some(needsWire)) drawWireLegend(x);
    x.globalAlpha = Math.max(0, alpha);
    x.fillStyle = C.ink; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `600 22px ${SERIF}`; x.fillText('覚 · Memorise this tree', W / 2, 30);
    x.globalAlpha = 1;
  }
  if (G.peekT > 0) drawOutline(x, G.outlineInk, Math.min(1, G.peekT / 0.4) * 0.9);
  if (G.state === 'result') drawOutline(x, G.outlineRed, Math.min(1, G.resultT / 0.8));
  if (G.state === 'grow') { drawGuides(x, lay); drawCoilTimer(x, G.time); }
  drawParts(x);

  if (G.toast) {
    const tt = G.toast, al = Math.min(1, tt.t / 0.4, (tt.dur - tt.t) / 0.2 + 0.2);
    x.globalAlpha = clamp(al, 0, 1) * 0.85;
    x.fillStyle = C.ink; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `16px ${SERIF}`; x.fillText(tt.text, W / 2, 724);
    x.globalAlpha = 1;
  }
}

function resize() {
  const st = $('#stage').getBoundingClientRect(), frame = canvas.clientLeft * 2;
  let availH = st.height;
  if (matchMedia('(max-width: 820px)').matches) {
    // phones: the stage is as tall as the canvas, so fit to the space left over instead
    const others = $('header').offsetHeight + $('#side').offsetHeight + $('footer').offsetHeight;
    availH = window.innerHeight - others - 20;
  }
  const k = Math.max(0.2, Math.min((st.width - frame) / W, (availH - frame) / H));
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = W * k + 'px';
  canvas.style.height = H * k + 'px';
  canvas.width = Math.round(W * k * dpr);
  canvas.height = Math.round(H * k * dpr);
  view.k = k * dpr; view.css = k;
  render(); // resizing clears the canvas; redraw now rather than next frame
}
window.addEventListener('resize', resize);
const ro = new ResizeObserver(resize);
ro.observe($('#stage'));
ro.observe($('#side'));
resize();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setTool('grow');
$('#hint').innerHTML = 'Press <b>Begin</b> to see your first tree.';
updateButtons();
