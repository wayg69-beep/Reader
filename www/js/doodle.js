// «Пометки от руки»: значки (сердечки, звёздочки, луна, цветы, бантики…), подчёркивания разных видов,
// обводки слов и фраз (овал, рамка, сердечко). Всё рисуется процедурно «ручкой/маркером»: форма каждой пометки
// получается из её зерна (seed), поэтому она не «мигает» при перерисовке, а двух одинаковых нет.
// Привязка: значок — к ближайшему символу текста плюс смещение в em (переживает смену шрифта и размера),
// подчёркивание/обводка — к диапазону текста, как выделение маркером.
import { clamp } from './util.js';
import { pointAt } from './highlight.js';

const TAU = Math.PI * 2;
const uid = () => Math.random().toString(36).slice(2, 10);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ кривые --
/** Catmull-Rom: опорные точки → плотная гладкая ломаная. */
function smooth(P, closed, step = 1.5) {
  const n = P.length;
  if (n < 3) return densify(P, step);
  const out = [];
  const get = (i) => (closed ? P[((i % n) + n) % n] : P[clamp(i, 0, n - 1)]);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const k = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  if (!closed) out.push(P[n - 1]);
  return out;
}

/** Прямые отрезки между точками, разбитые на мелкие шаги (углы остаются острыми). */
function densify(P, step = 1.5, closed = false) {
  const out = [];
  const n = closed ? P.length : P.length - 1;
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (!closed) out.push(P[P.length - 1]);
  return out;
}

/** Плавное «дрожание руки»: смещение вдоль нормали из двух синусоид по длине линии. */
function wobble(P, amp, rnd, closed = false) {
  if (amp <= 0 || P.length < 3) return P;
  const f1 = 0.035 + rnd() * 0.04, f2 = 0.11 + rnd() * 0.08, p1 = rnd() * TAU, p2 = rnd() * TAU;
  let s = 0;
  return P.map((p, i) => {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    if (i) s += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]);
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    const o = amp * (Math.sin(s * f1 + p1) * 0.65 + Math.sin(s * f2 + p2) * 0.35);
    return [p[0] - (ty / l) * o, p[1] + (tx / l) * o];
  });
}

/** Лента переменной ширины вокруг линии: как след ручки (тоньше на концах, лёгкий нажим). */
function ribbon(P, w, rnd, { closed = false, taper = true, press = 0.22 } = {}) {
  const n = P.length;
  if (n < 2) return null;
  const L = [0];
  for (let i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const total = L[n - 1] || 1;
  const ph1 = rnd() * TAU, ph2 = rnd() * TAU;
  const hw = (i) => {
    const s = L[i];
    let k = 1 + press * (Math.sin(s * 0.05 + ph1) * 0.6 + Math.sin(s * 0.14 + ph2) * 0.4);
    if (taper && !closed) {
      const e = Math.min(s, total - s);
      k *= 0.4 + 0.6 * Math.min(1, e / Math.max(3, w * 3));
    }
    return (w * k) / 2;
  };
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const a = closed ? P[(i - 1 + n) % n] : P[Math.max(0, i - 1)];
    const b = closed ? P[(i + 1) % n] : P[Math.min(n - 1, i + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    const h = hw(i), nx = -ty / l, ny = tx / l;
    left.push([P[i][0] + nx * h, P[i][1] + ny * h]);
    right.push([P[i][0] - nx * h, P[i][1] - ny * h]);
  }
  const path = new Path2D();
  const poly = (pts, close) => {
    path.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]);
    if (close) path.closePath();
  };
  if (closed) {
    poly(left, true);
    poly(right, true);
    return { path, rule: 'evenodd' };
  }
  const poly2 = left.concat(right.slice().reverse());
  poly(poly2, true);
  // круглые «колпачки» на концах; направление окружности совпадает с обходом ленты, иначе заливка «съест» пересечение
  let A = 0;
  for (let i = 0; i < poly2.length; i++) {
    const a = poly2[i], b = poly2[(i + 1) % poly2.length];
    A += a[0] * b[1] - b[0] * a[1];
  }
  for (const i of [0, n - 1]) {
    const h = hw(i);
    path.moveTo(P[i][0] + h, P[i][1]);
    path.arc(P[i][0], P[i][1], h, 0, TAU, A < 0);
  }
  return { path, rule: 'nonzero' };
}

function blob(cx, cy, r, rnd, n = 9) {
  const P = [];
  const a0 = rnd() * TAU;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * TAU;
    const k = r * (0.85 + rnd() * 0.3);
    P.push([cx + Math.cos(a) * k, cy + Math.sin(a) * k]);
  }
  return smooth(P, true, 1);
}

const arcPts = (cx, cy, rx, ry, a0, a1, n = 14) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n;
  return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
});

/** Сердце единичного размера, обход начинается с нижнего острия. k — «узость», overshoot — продление за точку старта. */
function heartPts(rnd, { wk = 1, hk = 1, over = 0, n = 18, jit = 0.03 } = {}) {
  const P = [];
  const total = TAU * (1 + over);
  for (let i = 0; i <= n * (1 + over); i++) {
    const t = Math.PI + (i / n) * TAU;
    if (i / n > 1 + over + 1e-6) break;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    P.push([(x / 17) * wk + (rnd() - 0.5) * jit * 2, (-y / 17) * hk + 0.04 + (rnd() - 0.5) * jit * 2]);
  }
  void total;
  if (over === 0) P.pop(); // замкнутый контур: последняя точка совпадает с первой
  return P;
}

// -------------------------------------------------------- значки (единичные) --
// Значки нарисованы вручную опорными кривыми (SVG-путь в квадрате -1..1, y вниз); у каждого несколько начертаний.
// При постановке к опорным точкам добавляется небольшой случайный сдвиг, поэтому повторов нет.
function D(d, rnd, j = 0.022, step = 0.05) {
  const tok = d.match(/[MLCQZ]|-?\d*\.?\d+/g);
  const J = (v) => v + (rnd() - 0.5) * 2 * j;
  let i = 0, cur = [0, 0], start = [0, 0], closed = false;
  const pts = [];
  const pt = () => [J(parseFloat(tok[i++])), J(parseFloat(tok[i++]))];
  const run = (P, bez) => {
    let L = 0;
    for (let k = 1; k < P.length; k++) L += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
    const n = Math.max(3, Math.ceil(L / step));
    for (let t = 1; t <= n; t++) pts.push(bez(t / n));
  };
  while (i < tok.length) {
    const c = tok[i++];
    if (c === 'M') { cur = pt(); start = cur; pts.push(cur); }
    else if (c === 'L') { const p = pt(); run([cur, p], (t) => [cur[0] + (p[0] - cur[0]) * t, cur[1] + (p[1] - cur[1]) * t]); cur = p; }
    else if (c === 'Q') { const q = pt(), p = pt(), a = cur; run([a, q, p], (t) => { const u = 1 - t; return [u * u * a[0] + 2 * u * t * q[0] + t * t * p[0], u * u * a[1] + 2 * u * t * q[1] + t * t * p[1]]; }); cur = p; }
    else if (c === 'C') { const q1 = pt(), q2 = pt(), p = pt(), a = cur; run([a, q1, q2, p], (t) => { const u = 1 - t; return [u * u * u * a[0] + 3 * u * u * t * q1[0] + 3 * u * t * t * q2[0] + t * t * t * p[0], u * u * u * a[1] + 3 * u * u * t * q1[1] + 3 * u * t * t * q2[1] + t * t * t * p[1]]; }); cur = p; }
    else if (c === 'Z') { closed = true; run([cur, start], (t) => [cur[0] + (start[0] - cur[0]) * t, cur[1] + (start[1] - cur[1]) * t]); pts.pop(); }
  }
  return { pts, closed };
}
const mirror = (d) => d.replace(/(-?\d*\.?\d+)\s+(-?\d*\.?\d+)/g, (m, x, y) => `${-parseFloat(x)} ${y}`);

// линия ручкой по пути / заливка маркером по замкнутому пути / точка
const inkD = (rnd, d, w = 0.08, o = {}) => { const r = D(d, rnd, o.j); return { k: 'ink', pts: r.pts, closed: r.closed, w, taper: o.taper }; };
const fillD = (rnd, d, a = 0.5, ox = 0.04, oy = 0.04, j) => ({ k: 'fill', pts: D(d, rnd, j).pts, a, ox, oy });
const dotp = (x, y, r) => ({ k: 'dot', x, y, r });
const dot0 = dotp;

const HEART = 'M0 .92 C-.25 .72 -1 .3 -1 -.28 C-1 -.78 -.45 -.95 -.1 -.55 C-.05 -.5 -.02 -.46 0 -.4 C.02 -.46 .05 -.5 .1 -.55 C.45 -.95 1 -.78 1 -.28 C1 .3 .25 .72 0 .92 Z';
const HEART_OPEN = 'M0 .95 C-.3 .72 -1 .3 -1 -.28 C-1 -.78 -.45 -.97 -.1 -.55 C-.05 -.5 -.02 -.46 0 -.4 C.02 -.46 .05 -.5 .1 -.55 C.45 -.97 1 -.78 1 -.28 C1 .3 .3 .72 .02 .93 C-.05 .88 -.1 .84 -.16 .8';
const HEART_ROUND = 'M0 .85 C-.3 .62 -1 .25 -1 -.3 C-1 -.8 -.5 -.95 -.18 -.7 C-.08 -.62 -.03 -.55 0 -.48 C.03 -.55 .08 -.62 .18 -.7 C.5 -.95 1 -.8 1 -.3 C1 .25 .3 .62 0 .85 Z';
const SPARK = 'M0 -1 Q.1 -.1 1 0 Q.1 .1 0 1 Q-.1 .1 -1 0 Q-.1 -.1 0 -1 Z';
const SPARK_FAT = 'M0 -1 Q.2 -.2 1 0 Q.2 .2 0 1 Q-.2 .2 -1 0 Q-.2 -.2 0 -1 Z';
const sparkAt = (d, k, ox, oy) => d.replace(/(-?\d*\.?\d+)\s+(-?\d*\.?\d+)/g, (m, x, y) => `${(parseFloat(x) * k + ox).toFixed(3)} ${(parseFloat(y) * k + oy).toFixed(3)}`);

function starD(rnd, n = 5, inner = 0.46, jit = 0.04, r = 0.07) {
  const P = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const k = (i % 2 ? inner : 1) * (1 + (rnd() - 0.5) * jit * 2);
    P.push([Math.cos(a) * k, Math.sin(a) * k]);
  }
  // скруглённые вершины: кривая Безье с опорой в вершине
  let d = '';
  const m = P.length;
  for (let i = 0; i < m; i++) {
    const p = P[i], a = P[(i - 1 + m) % m], b = P[(i + 1) % m];
    const na = Math.hypot(a[0] - p[0], a[1] - p[1]), nb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, na / 2) / na, rb = Math.min(r, nb / 2) / nb;
    const p1 = [p[0] + (a[0] - p[0]) * ra, p[1] + (a[1] - p[1]) * ra], p2 = [p[0] + (b[0] - p[0]) * rb, p[1] + (b[1] - p[1]) * rb];
    d += `${i ? 'L' : 'M'}${p1[0].toFixed(3)} ${p1[1].toFixed(3)} Q${p[0].toFixed(3)} ${p[1].toFixed(3)} ${p2[0].toFixed(3)} ${p2[1].toFixed(3)} `;
  }
  return d + 'Z';
}

const SHAPES = {
  heart(rnd, v) {
    const tilt = (rnd() - 0.5) * 0.3;
    void tilt;
    switch (v % 10) {
      case 0: return [inkD(rnd, HEART_OPEN, 0.09)];
      case 1: return [fillD(rnd, HEART, 0.55, 0.07, 0.05), inkD(rnd, HEART_OPEN, 0.07)];
      case 2: return [fillD(rnd, HEART_ROUND, 0.85, 0, 0, 0.03)];
      case 3: return [inkD(rnd, HEART_OPEN, 0.08), inkD(rnd, 'M-.62 -.38 C-.55 -.62 -.4 -.66 -.28 -.58', 0.05)];
      case 4: return [inkD(rnd, 'M0 -.35 C-.2 -.9 -1 -.85 -1 -.25 C-1 .3 -.3 .65 .02 .95', 0.09), inkD(rnd, 'M.02 -.4 C.25 -.95 1 -.8 .98 -.2 C.95 .35 .3 .7 .02 .95', 0.09)];
      case 5: return [fillD(rnd, HEART, 0.5, -0.05, 0.05), inkD(rnd, HEART_OPEN, 0.06), inkD(rnd, 'M-.5 -.1 L-.05 .4', 0.04), inkD(rnd, 'M-.15 -.3 L.45 .15', 0.04)];
      case 6: return [inkD(rnd, HEART_OPEN, 0.085), inkD(rnd, mirror('M.3 -.7 C.45 -.78 .6 -.7 .65 -.55'), 0.045), dotp(0.85, -0.85, 0.05)];
      case 7: return [inkD(rnd, HEART_OPEN, 0.09), inkD(rnd, 'M-.55 -.15 C-.4 .15 -.1 .4 .05 .52', 0.05, { j: 0.01 })];
      case 8: return [inkD(rnd, 'M0 .92 C-.3 .7 -1 .3 -1 -.28 C-1 -.78 -.45 -.95 -.1 -.55 L0 -.4 L.1 -.55 C.45 -.95 1 -.78 1 -.28 C1 .3 .3 .7 0 .92 Z', 0.08, { j: 0.03 }), inkD(rnd, 'M0 .6 C-.35 .38 -.7 .1 -.72 -.2', 0.045)];
      default: return [inkD(rnd, HEART_OPEN, 0.09), inkD(rnd, 'M-.3 -1.05 L-.38 -1.3', 0.05), inkD(rnd, 'M0 -.85 L0 -1.15', 0.05), inkD(rnd, 'M.3 -1.05 L.38 -1.3', 0.05)];
    }
  },
  sparkle(rnd, v) {
    switch (v % 8) {
      case 0: return [inkD(rnd, SPARK, 0.075)];
      case 1: return [fillD(rnd, SPARK_FAT, 1, 0, 0, 0.015)];
      case 2: return [inkD(rnd, SPARK_FAT, 0.07), fillD(rnd, sparkAt(SPARK, 0.28, 0.85, -0.8), 1, 0, 0), fillD(rnd, sparkAt(SPARK, 0.2, -0.85, 0.85), 1, 0, 0)];
      case 3: return [inkD(rnd, SPARK, 0.07), inkD(rnd, sparkAt(SPARK, 0.5, 0, 0).replace(/M(\S+) (\S+)/, 'M$1 $2'), 0.05)];
      case 4: return [inkD(rnd, 'M0 -1 L.02 1', 0.075), inkD(rnd, 'M-1 .02 L1 -.02', 0.075), inkD(rnd, 'M-.5 -.5 L.5 .5', 0.05), inkD(rnd, 'M.5 -.5 L-.5 .5', 0.05)];
      case 5: return [fillD(rnd, sparkAt(SPARK_FAT, 0.8, -0.15, 0.1), 0.85, 0.03, 0.03, 0.012), fillD(rnd, sparkAt(SPARK, 0.35, 0.75, -0.7), 1, 0, 0, 0.01)];
      case 6: return [fillD(rnd, SPARK, 0.8, 0.04, 0.04, 0.015), inkD(rnd, SPARK, 0.05), dotp(0.82, -0.78, 0.09)];
      default: return [inkD(rnd, sparkAt(SPARK_FAT, 1, 0, 0), 0.07), inkD(rnd, 'M-.28 -.28 L-.05 -.05', 0.04), dotp(0, 0, 0.07), dotp(0.9, 0.7, 0.07)];
    }
  },
  star(rnd, v) {
    const S5 = () => starD(rnd, 5, 0.46, 0.04, 0.08);
    switch (v % 6) {
      case 0: return [inkD(rnd, S5(), 0.08)];
      case 1: {
        const T = Array.from({ length: 5 }, (_, i) => [Math.cos(-Math.PI / 2 + (i * TAU) / 5), Math.sin(-Math.PI / 2 + (i * TAU) / 5)]);
        const o = [0, 2, 4, 1, 3, 0].map((i) => T[i]);
        return [inkD(rnd, 'M' + o.map((p) => p.map((x) => x.toFixed(3)).join(' ')).join(' L'), 0.07)];
      }
      case 2: return [fillD(rnd, S5(), 0.55, 0.06, 0.05, 0.02), inkD(rnd, S5(), 0.06)];
      case 3: return [fillD(rnd, starD(rnd, 5, 0.5, 0.03, 0.14), 1, 0, 0, 0.01)];
      case 4: return [inkD(rnd, S5(), 0.075), dotp(1.0, -0.75, 0.06), dotp(-1.0, 0.65, 0.05)];
      default: return [inkD(rnd, starD(rnd, 5, 0.42, 0.1, 0.05), 0.08), inkD(rnd, starD(rnd, 5, 0.42, 0.1, 0.05), 0.045)];
    }
  },
  dots(rnd, v) {
    const out = [];
    const put = (x, y, r) => out.push(dotp(x, y, r));
    switch (v % 6) {
      case 0: put(-0.65, 0, 0.17); put(0, 0, 0.17); put(0.65, 0, 0.17); break;
      case 1: put(-0.5, 0.4, 0.2); put(0.5, 0.4, 0.2); put(0, -0.45, 0.2); break;
      case 2: put(-0.4, 0.1, 0.24); put(0.4, -0.3, 0.13); put(0.6, 0.45, 0.08); put(-0.25, -0.6, 0.08); break;
      case 3: for (let i = 0; i < 7; i++) put((rnd() - 0.5) * 1.9, (rnd() - 0.5) * 1.5, 0.07 + rnd() * 0.1); break;
      case 4: put(-0.5, 0.2, 0.28); put(0.35, -0.1, 0.16); put(0.7, 0.3, 0.08); break;
      default: put(0, -0.6, 0.13); put(0, 0, 0.13); put(0, 0.6, 0.13); break;
    }
    return out;
  },
  confetti(rnd, v) {
    // мелочь, как в оформлении страниц: плюсики, колечки, точки и крошечные искорки вперемешку
    const Z = 1.45;
    const plus = (x, y, k) => { x *= Z; y *= Z; k *= Z; return [inkD(rnd, `M${x - k} ${y} L${x + k} ${y + 0.02}`, 0.05), inkD(rnd, `M${x} ${y - k} L${x + 0.02} ${y + k}`, 0.05)]; };
    const ring = (x, y, k) => ((x *= Z), (y *= Z), (k *= Z), inkD(rnd, `M${x} ${y - k} C${x + k * 1.3} ${y - k} ${x + k * 1.3} ${y + k} ${x} ${y + k} C${x - k * 1.3} ${y + k} ${x - k * 1.3} ${y - k} ${x + k * 0.1} ${y - k * 1.05}`, 0.05));
    const sp = (x, y, k) => fillD(rnd, sparkAt(SPARK, k * Z, x * Z, y * Z), 1, 0, 0, 0.01);
    const dotp = (x, y, r) => dot0(x * Z, y * Z, r * 1.3);
    switch (v % 4) {
      case 0: return [...plus(-0.6, -0.4, 0.2), dotp(0.5, -0.5, 0.1), ring(0.1, 0.5, 0.17), dotp(-0.7, 0.55, 0.07), sp(0.75, 0.3, 0.2)];
      case 1: return [sp(-0.3, -0.2, 0.45), ...plus(0.65, 0.5, 0.17), dotp(0.6, -0.65, 0.09), dotp(-0.7, 0.6, 0.08)];
      case 2: return [ring(-0.55, -0.1, 0.2), dotp(0.1, -0.55, 0.1), ...plus(0.6, 0.1, 0.2), sp(-0.1, 0.55, 0.22)];
      default: return [dotp(-0.6, -0.5, 0.11), dotp(0.2, -0.65, 0.07), dotp(0.7, 0, 0.12), ...plus(-0.1, 0.1, 0.2), dotp(-0.6, 0.6, 0.08), sp(0.4, 0.65, 0.2)];
    }
  },
  moon(rnd, v) {
    const M = 'M.25 -.95 C-.55 -.85 -1 -.15 -.6 .55 C-.25 1.05 .45 1.05 .8 .65 C.1 .8 -.35 .3 -.28 -.25 C-.22 -.62 -.05 -.85 .25 -.95 Z';
    switch (v % 4) {
      case 0: return [inkD(rnd, M, 0.085)];
      case 1: return [fillD(rnd, M, 0.62, 0.05, 0.04, 0.012), inkD(rnd, M, 0.06)];
      case 2: return [fillD(rnd, M, 1, 0, 0, 0.012)];
      default: return [inkD(rnd, M, 0.08), fillD(rnd, sparkAt(SPARK, 0.26, 0.72, -0.55), 1, 0, 0, 0.01), dotp(0.55, 0.15, 0.07), dotp(0.95, -0.1, 0.05)];
    }
  },
  sun(rnd, v) {
    const circ = (r, y = 0) => `M0 ${-r + y} C${r * 1.35} ${-r + y} ${r * 1.35} ${r + y} 0 ${r + y} C${-r * 1.35} ${r + y} ${-r * 1.35} ${-r + y} ${r * 0.12} ${-r * 1.04 + y}`;
    const rays = (r0, r1, n, a0 = 0, a1 = TAU, y = 0) => Array.from({ length: n }, (_, i) => {
      const a = a0 + ((i + 0.5) / n) * (a1 - a0), k = 0.85 + rnd() * 0.3;
      return inkD(rnd, `M${(Math.cos(a) * r0).toFixed(3)} ${(Math.sin(a) * r0 + y).toFixed(3)} L${(Math.cos(a) * (r0 + (r1 - r0) * k)).toFixed(3)} ${(Math.sin(a) * (r0 + (r1 - r0) * k) + y).toFixed(3)}`, 0.06, { j: 0.01 });
    });
    switch (v % 4) {
      case 0: return [inkD(rnd, circ(0.4), 0.08), ...rays(0.62, 1, 9)];
      case 1: return [fillD(rnd, circ(0.42) + ' Z', 0.6, 0.04, 0.04, 0.02), ...rays(0.66, 1, 8)];
      case 2: return [inkD(rnd, 'M-.5 .45 C-.5 -.1 .5 -.1 .5 .45', 0.08), inkD(rnd, 'M-1 .5 L1 .48', 0.06), ...rays(0.68, 1, 5, Math.PI * 1.1, Math.PI * 1.9, 0.45)];
      default: return [inkD(rnd, circ(0.32), 0.09), ...rays(0.5, 0.95, 12)];
    }
  },
  flower(rnd, v) {
    const petal = (a, len, wd, c = 0.12) => {
      const ca = Math.cos(a), sa = Math.sin(a);
      const T = ([x, y]) => `${(x * ca - y * sa).toFixed(3)} ${(x * sa + y * ca).toFixed(3)}`;
      return `M${T([c, 0])} C${T([len * 0.35, -wd * 1.1])} ${T([len * 0.95, -wd * 0.8])} ${T([len, 0])} C${T([len * 0.95, wd * 0.8])} ${T([len * 0.35, wd * 1.1])} ${T([c, 0])} Z`;
    };
    const daisy = (n, len, wd, fill) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + (rnd() - 0.5) * 0.12, d = petal(a, len * (0.92 + rnd() * 0.14), wd);
        if (fill) out.push(fillD(rnd, d, 0.55, 0.03, 0.03, 0.012));
        out.push(inkD(rnd, d, 0.055, { j: 0.012 }));
      }
      return out;
    };
    switch (v % 5) {
      case 0: return [...daisy(5, 0.98, 0.3, false), inkD(rnd, 'M0 -.1 C.14 -.1 .14 .1 0 .1 C-.14 .1 -.14 -.1 .02 -.11', 0.05)];
      case 1: return [...daisy(6, 0.98, 0.26, true), dotp(0, 0, 0.13)];
      case 2: return [...daisy(10, 0.98, 0.14, false), dotp(0, 0, 0.14)];
      case 3: { // облачный цветок: пять округлых лепестков одной линией
        const pts = [];
        for (let i = 0; i < 5; i++) {
          const a0 = (i / 5) * TAU - Math.PI / 2, a1 = ((i + 1) / 5) * TAU - Math.PI / 2, am = (a0 + a1) / 2;
          const P0 = [Math.cos(a0) * 0.45, Math.sin(a0) * 0.45], P1 = [Math.cos(a1) * 0.45, Math.sin(a1) * 0.45], Cc = [Math.cos(am) * 1.55, Math.sin(am) * 1.55];
          pts.push((i ? '' : `M${P0[0].toFixed(3)} ${P0[1].toFixed(3)} `) + `Q${Cc[0].toFixed(3)} ${Cc[1].toFixed(3)} ${P1[0].toFixed(3)} ${P1[1].toFixed(3)} `);
        }
        return [fillD(rnd, pts.join('') + 'Z', 0.5, 0.04, 0.04, 0.012), inkD(rnd, pts.join('') + 'Z', 0.065, { j: 0.012 }), dotp(0, 0, 0.12)];
      }
      default: return [inkD(rnd, 'M-.55 -.6 C-.5 -.1 -.2 .15 0 .15 C.2 .15 .5 -.1 .55 -.6 C.3 -.45 .2 -.8 0 -.95 C-.2 -.8 -.3 -.45 -.55 -.6 Z', 0.07), inkD(rnd, 'M0 .15 C.05 .5 -.05 .75 0 1', 0.06), inkD(rnd, 'M0 .65 C.25 .55 .45 .6 .55 .4 C.3 .35 .1 .45 0 .65', 0.05)];
    }
  },
  bow(rnd, v) {
    const WL = 'M-.08 0 C-.3 -.5 -.78 -.72 -.97 -.5 C-1.1 -.25 -1.08 .2 -.94 .5 C-.78 .72 -.3 .52 -.08 .06 Z';
    const WR = mirror(WL);
    const KNOT = 'M-.12 -.14 C-.05 -.2 .05 -.2 .12 -.14 C.16 -.04 .14 .08 .1 .14 C.03 .2 -.05 .2 -.1 .14 C-.16 .06 -.15 -.06 -.12 -.14 Z';
    const TL = 'M-.04 .14 C-.12 .5 -.3 .8 -.5 1 L-.3 .94 L-.2 1.1 C-.08 .8 -.02 .5 .02 .16 Z';
    const TR = mirror(TL);
    switch (v % 5) {
      case 0: return [fillD(rnd, WL, 0.5, 0.03, 0.03, 0.012), fillD(rnd, WR, 0.5, 0.03, 0.03, 0.012), inkD(rnd, WL, 0.06, { j: 0.012 }), inkD(rnd, WR, 0.06, { j: 0.012 }), inkD(rnd, TL, 0.055, { j: 0.01 }), inkD(rnd, TR, 0.055, { j: 0.01 }), fillD(rnd, KNOT, 0.95, 0, 0, 0.008)];
      case 1: return [inkD(rnd, WL, 0.07, { j: 0.012 }), inkD(rnd, WR, 0.07, { j: 0.012 }), inkD(rnd, KNOT, 0.06, { j: 0.008 }), inkD(rnd, TL, 0.06, { j: 0.01 }), inkD(rnd, TR, 0.06, { j: 0.01 })];
      case 2: return [fillD(rnd, WL, 0.75, 0, 0, 0.012), fillD(rnd, WR, 0.75, 0, 0, 0.012), fillD(rnd, KNOT, 1, 0, 0, 0.008), inkD(rnd, 'M-.35 -.12 C-.5 -.05 -.65 -.05 -.8 -.12', 0.035), inkD(rnd, 'M.35 -.12 C.5 -.05 .65 -.05 .8 -.12', 0.035)];
      case 3: return [fillD(rnd, WL, 0.5, 0.03, 0.03, 0.012), fillD(rnd, WR, 0.5, 0.03, 0.03, 0.012), inkD(rnd, WL, 0.06, { j: 0.012 }), inkD(rnd, WR, 0.06, { j: 0.012 }), inkD(rnd, KNOT, 0.055, { j: 0.008 }), inkD(rnd, 'M-.4 -.18 C-.5 -.08 -.52 .08 -.46 .22', 0.035), inkD(rnd, 'M.4 -.18 C.5 -.08 .52 .08 .46 .22', 0.035)];
      default: return [fillD(rnd, WL, 0.5, 0.03, 0.03, 0.012), fillD(rnd, WR, 0.5, 0.03, 0.03, 0.012), inkD(rnd, WL, 0.06, { j: 0.012 }), inkD(rnd, WR, 0.06, { j: 0.012 }), fillD(rnd, KNOT, 0.95, 0, 0, 0.008), inkD(rnd, 'M-.04 .16 C-.3 .55 -.05 .85 -.3 1.15', 0.055), inkD(rnd, 'M.04 .16 C.3 .55 .05 .85 .3 1.15', 0.055)];
    }
  },
  leaf(rnd, v) {
    const LEAF = 'M0 .95 C-.62 .55 -.72 -.4 0 -.95 C.72 -.4 .62 .55 0 .95 Z';
    const rot = (d, a, ox = 0, oy = 0, k = 1) => {
      const c = Math.cos(a), s = Math.sin(a);
      return d.replace(/(-?\d*\.?\d+)\s+(-?\d*\.?\d+)/g, (m, x, y) => { x = parseFloat(x) * k; y = parseFloat(y) * k; return `${(x * c - y * s + ox).toFixed(3)} ${(x * s + y * c + oy).toFixed(3)}`; });
    };
    const small = (a, ox, oy, k, fill) => { const d = rot(LEAF, a, ox, oy, k); return [...(fill ? [fillD(rnd, d, 0.5, 0.02, 0.02, 0.008)] : []), inkD(rnd, d, 0.055, { j: 0.01 })]; };
    const branch = (fill) => {
      const tilt = (rnd() - 0.5) * 0.5;
      const T = (x, y) => [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)];
      const out = [inkD(rnd, `M${T(0, 1).map((n) => n.toFixed(3)).join(' ')} L${T(0, -0.75).map((n) => n.toFixed(3)).join(' ')}`, 0.06, { j: 0.01 })];
      const k = 0.3;
      for (let n = 0; n < 4; n++) {
        const y = 0.6 - n * 0.36, side = n % 2 ? 1 : -1, a = side * (0.85 + rnd() * 0.2) + tilt;
        const [ax, ay] = T(0, y);
        out.push(...small(a, ax + Math.sin(a) * k * 0.95, ay - Math.cos(a) * k * 0.95, k, fill));
      }
      const [tx, ty] = T(0, -0.75);
      out.push(...small(tilt, tx + Math.sin(tilt) * k * 0.95, ty - Math.cos(tilt) * k * 0.95, k, fill));
      return out;
    };
    switch (v % 5) {
      case 0: return [fillD(rnd, rot(LEAF, 0.4), 0.5, 0.04, 0.04, 0.012), inkD(rnd, rot(LEAF, 0.4), 0.07, { j: 0.012 }), inkD(rnd, rot('M0 1.05 L0 -.6', 0.4), 0.05, { j: 0.008 }), inkD(rnd, rot('M0 .3 L-.3 .05', 0.4), 0.04, { j: 0.008 }), inkD(rnd, rot('M0 .3 L.3 .05', 0.4), 0.04, { j: 0.008 }), inkD(rnd, rot('M0 -.1 L-.28 -.35', 0.4), 0.04, { j: 0.008 }), inkD(rnd, rot('M0 -.1 L.28 -.35', 0.4), 0.04, { j: 0.008 })];
      case 1: return [inkD(rnd, 'M-.1 1 C0 .4 .1 -.2 .05 -.75', 0.06), ...small(-0.6, -0.45, 0.35, 0.5, true), ...small(0.65, 0.5, 0.05, 0.5, true), ...small(0.05, 0.05, -0.62, 0.38, true)];
      case 2: return branch(false);
      case 3: return [inkD(rnd, 'M0 1 L0 .1', 0.06), ...small(-0.75, -0.35, -0.2, 0.6, true), ...small(0.75, 0.35, -0.2, 0.6, true), ...small(0, 0, -0.55, 0.5, true)];
      default: return branch(true);
    }
  },
  swirl(rnd, v) {
    switch (v % 5) {
      case 0: { const P = []; for (let i = 0; i <= 40; i++) { const t = i / 40, a = t * TAU * 1.7 + 0.5, r = 0.1 + t * 0.9; P.push([Math.cos(a) * r, Math.sin(a) * r]); } return [{ k: 'ink', pts: P, closed: false, w: 0.08 }]; }
      case 1: return [inkD(rnd, 'M-1 .35 C-.7 -.5 -.3 -.5 0 .05 C.3 .6 .7 .6 1 -.3', 0.08)];
      case 2: { const P = []; for (let i = 0; i <= 60; i++) { const u = (i / 60) * TAU * 2.5; P.push([-1 + (u / (TAU * 2.5)) * 2 - Math.sin(u) * 0.2, -Math.cos(u) * 0.38]); } return [{ k: 'ink', pts: P, closed: false, w: 0.07 }]; }
      case 3: return [inkD(rnd, 'M-1 .5 C-.5 .5 -.2 -.7 .2 -.55 C.55 -.4 .3 .2 .05 .1 C-.15 0 0 -.3 .15 -.25', 0.08)];
      default: return [inkD(rnd, 'M-1 0 Q-.75 -.55 -.5 0 Q-.25 .55 0 0 Q.25 -.55 .5 0 Q.75 .55 1 0', 0.08)];
    }
  },
  arrow(rnd, v) {
    switch (v % 4) {
      case 0: return [inkD(rnd, 'M-1 .6 C-.6 -.4 .2 -.6 .85 -.2', 0.07), inkD(rnd, 'M.5 -.5 L.9 -.18 L.45 .1', 0.07, { taper: false })];
      case 1: return [inkD(rnd, 'M-1 0 C-.4 -.15 .2 .15 .9 0', 0.07), inkD(rnd, 'M.55 -.35 L.95 0 L.55 .35', 0.07)];
      case 2: return [inkD(rnd, 'M-.9 -.6 C-.2 -.7 .6 -.4 .6 .3 C.6 .6 .2 .7 .1 .4', 0.07), inkD(rnd, 'M-.1 .45 L.1 .5 L.25 .25', 0.065)];
      default: return [inkD(rnd, 'M-.9 .7 L.7 -.7', 0.075), inkD(rnd, 'M.2 -.75 L.75 -.75 L.75 -.2', 0.075)];
    }
  },
};

export const STAMPS = [
  ['heart', 'Сердечко'], ['sparkle', 'Искорка'], ['star', 'Звезда'], ['dots', 'Точки'], ['confetti', 'Мелочь'], ['moon', 'Луна'],
  ['sun', 'Солнце'], ['flower', 'Цветок'], ['bow', 'Бантик'], ['leaf', 'Листик'], ['swirl', 'Завиток'], ['arrow', 'Стрелка'],
];
export const UNDERLINES = [
  ['solid', 'Прямая'], ['thick', 'Жирная'], ['wave', 'Волна'], ['dash', 'Пунктир'], ['dots', 'Точки'], ['double', 'Двойная'], ['zig', 'Зигзаг'],
];
export const RINGS = [
  ['oval', 'Овал'], ['loop2', 'Двойной овал'], ['rect', 'Рамка'], ['heart', 'Сердечком'], ['bracket', 'Скобки'],
];

// ------------------------------------------------------------- геометрия --
/** Собирает контуры пометки в пикселях. ctx: { x, y, em } для значка, { lines, em } для подчёркивания и обводки. */
function stepped(lines, p) {
  const n = lines.length;
  const R = [], Lf = [];
  for (let i = 0; i < n; i++) {
    const top = i === 0 ? lines[0].y0 - p : (lines[i - 1].y1 + lines[i].y0) / 2;
    const bot = i === n - 1 ? lines[i].y1 + p : (lines[i].y1 + lines[i + 1].y0) / 2;
    R.push([lines[i].x1 + p, top], [lines[i].x1 + p, bot]);
    Lf.push([lines[i].x0 - p, bot], [lines[i].x0 - p, top]);
  }
  return R.concat(Lf.reverse());
}

export function buildGeo(it, cx) {
  const rnd = rng(it.seed || 1);
  const g = { inks: [], fills: [], hit: new Path2D(), bb: [1e9, 1e9, -1e9, -1e9], c: null, r: 0 };
  const grow = (x, y) => {
    if (x < g.bb[0]) g.bb[0] = x;
    if (y < g.bb[1]) g.bb[1] = y;
    if (x > g.bb[2]) g.bb[2] = x;
    if (y > g.bb[3]) g.bb[3] = y;
  };
  const addInk = (P, w, closed = false, opt = {}) => {
    const rb = ribbon(P, w, rnd, { closed, ...opt });
    if (!rb) return;
    g.inks.push(rb);
    g.hit.moveTo(P[0][0], P[0][1]);
    for (let i = 2; i < P.length; i += 2) g.hit.lineTo(P[i][0], P[i][1]);
    P.forEach(([x, y], i) => { if (i % 4 === 0) grow(x, y); });
  };
  const wmul = it.width || 1;

  if (it.kind === 'stamp') {
    const S = (it.size * cx.em) / 2;
    const rot = it.rot || 0, cr = Math.cos(rot), sr = Math.sin(rot);
    const T = (P) => P.map(([x, y]) => [cx.x + (x * cr - y * sr) * S, cx.y + (x * sr + y * cr) * S]);
    const parts = (SHAPES[it.shape] || SHAPES.heart)(rnd, it.v ?? Math.floor(rnd() * 10));
    for (const p of parts) {
      if (p.k === 'ink') {
        const w = Math.max(1.3, p.w * S * 1.6) * wmul;
        addInk(T(wobble(p.pts, S * 0.008, rnd)), w, p.closed, p.taper === false ? { taper: false } : {});
      } else if (p.k === 'fill') {
        const q = T(p.pts.map(([x, y]) => [x + p.ox, y + p.oy]));
        const path = new Path2D();
        path.moveTo(q[0][0], q[0][1]);
        for (let i = 1; i < q.length; i++) path.lineTo(q[i][0], q[i][1]);
        path.closePath();
        g.fills.push({ path, a: p.a });
        q.forEach(([x, y], i) => { if (i % 3 === 0) grow(x, y); });
      } else {
        const r = Math.max(1.2, p.r * S);
        const q = T(blob(p.x, p.y, 1, rnd, 7).map(([x, y]) => [p.x + (x - p.x) * p.r, p.y + (y - p.y) * p.r]));
        const path = new Path2D();
        path.moveTo(q[0][0], q[0][1]);
        for (let i = 1; i < q.length; i++) path.lineTo(q[i][0], q[i][1]);
        path.closePath();
        g.inks.push({ path, rule: 'nonzero' });
        const [hx, hy] = T([[p.x, p.y]])[0];
        grow(hx - r, hy - r);
        grow(hx + r, hy + r);
      }
    }
    g.c = [cx.x, cx.y];
    g.r = S * 1.1;
    if (g.bb[0] > g.bb[2]) g.bb = [cx.x - S, cx.y - S, cx.x + S, cx.y + S];
    return g;
  }

  const lines = cx.lines || [];
  if (!lines.length) return g;
  const wpx = Math.max(1.3, cx.em * 0.085) * wmul;

  if (it.kind === 'ul') {
    for (const ln of lines) {
      const h = ln.y1 - ln.y0;
      const y = ln.y0 + h * (it.shape === 'double' ? 0.9 : 0.93);
      const x0 = ln.x0 - 1 + (rnd() - 0.5) * 2, x1 = ln.x1 + 1 + (rnd() - 0.5) * 3;
      const len = x1 - x0;
      const lineY = (k) => y + (rnd() - 0.5) * k;
      switch (it.shape) {
        case 'wave': {
          const P = [];
          const wl = 8 + rnd() * 3, amp = cx.em * 0.07 + 0.6, ph = rnd() * TAU;
          for (let x = x0; x <= x1; x += 1.2) P.push([x, y + Math.sin(((x - x0) / wl) * TAU + ph) * amp]);
          addInk(wobble(P, 0.6, rnd), wpx);
          break;
        }
        case 'dash': {
          let x = x0;
          while (x < x1) {
            const dl = 5 + rnd() * 5;
            const e = Math.min(x1, x + dl);
            if (e - x > 1.5) addInk(wobble(densify([[x, lineY(1.2)], [e, lineY(1.2)]], 1), 0.4, rnd), wpx * 1.05);
            x = e + 3 + rnd() * 2.5;
          }
          break;
        }
        case 'dots': {
          for (let x = x0 + 2; x < x1; x += 5.5 + rnd() * 1.5) {
            const q = blob(x, y + (rnd() - 0.5) * 0.8, wpx * 0.75, rnd, 6);
            const path = new Path2D();
            path.moveTo(q[0][0], q[0][1]);
            for (let i = 1; i < q.length; i++) path.lineTo(q[i][0], q[i][1]);
            path.closePath();
            g.inks.push({ path, rule: 'nonzero' });
            g.hit.moveTo(x, y);
            g.hit.lineTo(x + 1, y);
            grow(x, y);
          }
          break;
        }
        case 'double': {
          addInk(wobble(densify([[x0, y], [x1, y + (rnd() - 0.5) * 1.5]], 1.5), 0.6, rnd), wpx);
          addInk(wobble(densify([[x0 + len * 0.04, y + wpx * 2.6], [x1 - len * 0.06, y + wpx * 2.6 + (rnd() - 0.5) * 1.5]], 1.5), 0.6, rnd), wpx * 0.9);
          break;
        }
        case 'zig': {
          const P = [];
          const st = 6 + rnd() * 2, amp = cx.em * 0.085 + 0.8;
          for (let x = x0, i = 0; x <= x1 + st; x += st, i++) P.push([Math.min(x, x1), y + (i % 2 ? amp : -amp) * (0.85 + rnd() * 0.3)]);
          addInk(wobble(densify(P, 1.2), 0.3, rnd), wpx * 0.95);
          break;
        }
        case 'thick': addInk(wobble(densify([[x0, y], [x1, y + (rnd() - 0.5) * 1.6]], 1.5), 0.7, rnd), wpx * 2.4, false, { press: 0.3 }); break;
        default: addInk(wobble(densify([[x0, y], [x1, y + (rnd() - 0.5) * 1.8]], 1.5), 0.7, rnd), wpx);
      }
    }
    return g;
  }

  // обводка
  const pad = Math.max(4, cx.em * 0.28);
  const one = lines.length === 1;
  const L0 = lines[0];
  const bx0 = Math.min(...lines.map((l) => l.x0)) - pad, bx1 = Math.max(...lines.map((l) => l.x1)) + pad;
  const by0 = L0.y0 - pad * 0.4, by1 = lines[lines.length - 1].y1 + pad * 0.4;
  const mx = (bx0 + bx1) / 2, my = (by0 + by1) / 2;
  const ellipse = (rx, ry, passes, tilt = 0) => {
    const P = [];
    const a0 = rnd() * TAU, dir = rnd() < 0.8 ? 1 : -1;
    const turns = passes + 0.08 + rnd() * 0.06;
    const N = Math.max(24, Math.round(turns * 28));
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * turns;
      const k = 1 + 0.05 * (t / passes) * (passes > 1 ? 1.6 : 1) + Math.sin(t * TAU * 0.5 + 1) * 0.015;
      const a = a0 + dir * t * TAU;
      const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
      P.push([mx + x * Math.cos(tilt) - y * Math.sin(tilt), my + x * Math.sin(tilt) + y * Math.cos(tilt)]);
    }
    return smooth(P, false, 1.4);
  };
  switch (it.shape) {
    case 'oval':
    case 'loop2': {
      const passes = it.shape === 'loop2' ? 2 : 1;
      if (one) {
        const rx = (bx1 - bx0) / 2 * 1.05, ry = Math.max((by1 - by0) / 2 * 1.12, cx.em * 0.7);
        const tilt = (rnd() - 0.5) * 0.06;
        addInk(wobble(ellipse(rx, ry, passes, tilt), 0.8, rnd), wpx * 0.95, false, { taper: true });
      } else {
        const poly = stepped(lines, pad * 0.8);
        addInk(wobble(smooth(poly, true, 1.4), 1.2, rnd), wpx * 0.95, true);
        if (passes === 2) addInk(wobble(smooth(stepped(lines, pad * 1.25), true, 1.4), 1.6, rnd), wpx * 0.8, true);
      }
      break;
    }
    case 'rect': {
      const poly = one
        ? [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]]
        : stepped(lines, pad * 0.8);
      const J = poly.map(([x, y]) => [x + (rnd() - 0.5) * 2.2, y + (rnd() - 0.5) * 2.2]);
      // старт у угла и небольшой «заход» за него — как будто обвели от руки
      const rot = Math.floor(rnd() * J.length);
      const seq = J.slice(rot).concat(J.slice(0, rot));
      seq.push([seq[0][0] + (seq[1][0] - seq[0][0]) * 0.1, seq[0][1] + (seq[1][1] - seq[0][1]) * 0.1]);
      addInk(wobble(densify(seq, 1.4), 0.9, rnd), wpx * 0.95);
      break;
    }
    case 'heart': {
      const w = (bx1 - bx0) * 0.62 + pad, h = Math.max((by1 - by0) * 0.62, cx.em * 0.95) + pad * (one ? 0.6 : 0.2);
      const P = heartPts(rnd, { wk: 1, hk: 1, over: 0.1, n: 24, jit: 0.015 }).map(([x, y]) => [mx + x * w * 1.05, my + 0.05 * h + y * h * 1.05]);
      addInk(wobble(smooth(P, false, 1.4), 0.8, rnd), wpx * 0.95);
      break;
    }
    default: { // скобки
      const hgt = by1 - by0;
      const br = (x, dir) => {
        const P = [[x - dir * 3, by0 + 2], [x, by0 + hgt * 0.2], [x + dir * 1.5, my], [x, by1 - hgt * 0.2], [x - dir * 3, by1 - 2]];
        return wobble(smooth(P, false, 1.2), 0.5, rnd);
      };
      addInk(br(bx0, 1), wpx);
      addInk(br(bx1, -1), wpx);
    }
  }
  if (g.bb[0] > g.bb[2]) g.bb = [bx0, by0, bx1, by1];
  return g;
}

// ------------------------------------------------------------------ слой --
const HITCTX = (() => {
  try { return document.createElement('canvas').getContext('2d'); } catch { return null; }
})();

export class Doodler {
  constructor(reader) {
    this.reader = reader;
    this.items = [];
    this.geo = new Map();
    this.ver = 0;
    this.active = false;
    this.blend = 'normal';
    this.style = { kind: 'stamp', shape: 'heart', color: '#ff5d8f', alpha: 92, size: 1.6, width: 1 };
    this.tool = 'draw';
    this.stack = [];
    this.drag = null;
    this._raf = 0;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hl-layer dd-layer';
    this.canvas.setAttribute('aria-hidden', 'true');
    reader.hl.over.after(this.canvas);
    this._bindInput();
  }

  // ------------------------------------------------------------- данные --
  setItems(list) {
    this.items = list || [];
    this.geo.clear();
    this.touch();
  }

  detach() {
    this.stop();
    this.items = [];
    this.geo.clear();
    this.ver++;
    this.canvas.getContext('2d').clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  hasAny() {
    return this._forChapter().length > 0;
  }

  _chs() {
    return this.reader.hl._chs();
  }

  _forChapter() {
    const chs = this._chs();
    return this.items.filter((i) => chs.includes(i.ch));
  }

  invalidate() {
    this.geo.clear();
    this.schedule();
  }

  touch() {
    this.ver++;
    this.reader._snaps?.clear();
    this.schedule();
  }

  setBlend(b) {
    this.blend = b || 'normal';
    this.touch();
  }

  schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.paint();
    });
  }

  paint() {
    const r = this.reader;
    const c = this.canvas;
    const live = r.book && r.visible;
    const list = live ? this._forChapter() : [];
    const sr = r.stage.getBoundingClientRect();
    const vr = r.viewport.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const P = 20;
    const w = Math.max(1, Math.round((vr.width + 2 * P) * dpr));
    const h = Math.max(1, Math.round((vr.height + 2 * P) * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    c.style.cssText = `left:${vr.left - sr.left - P}px;top:${vr.top - sr.top - P}px;width:${vr.width + 2 * P}px;height:${vr.height + 2 * P}px${this.blend === 'normal' ? '' : `;mix-blend-mode:${this.blend}`}`;
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if (!list.length) return;
    const fr = this._origin();
    const pages = r.s?.mode !== 'scroll';
    const dx = (pages ? -r.page * r.step : fr.left - vr.left) + P;
    const dy = fr.top - vr.top + P;
    ctx.scale(dpr, dpr);
    this.drawInto(ctx, dx, dy, vr.width + 2 * P, vr.height + 2 * P, list, false);
  }

  /** Рисует пометки; координата на холсте = координата в потоке + (dx, dy). blendOp — режим наложения для снимка страницы. */
  drawInto(ctx, dx, dy, W, H, list = this._forChapter(), withBlend = false) {
    if (!list.length) return;
    ctx.save();
    if (withBlend && this.blend !== 'normal') ctx.globalCompositeOperation = this.blend;
    ctx.translate(dx, dy);
    for (const it of list) {
      const g = this._geo(it);
      if (!g) continue;
      if (g.bb[2] + dx < -30 || g.bb[0] + dx > W + 30 || g.bb[3] + dy < -30 || g.bb[1] + dy > H + 30) continue;
      ctx.fillStyle = it.color;
      const a = clamp(it.alpha, 5, 100) / 100;
      for (const f of g.fills) {
        ctx.globalAlpha = a * f.a;
        ctx.fill(f.path);
      }
      ctx.globalAlpha = a;
      for (const k of g.inks) ctx.fill(k.path, k.rule);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ геометрия --
  _em() {
    return this.reader.s?.fontSize || 20;
  }

  _anchorXY(ch, b, o) {
    const r = this.reader;
    const block = (r.hl._blocksOf(ch) || [])[b];
    if (!block) return null;
    const pt = pointAt(block, o, false);
    if (!pt) return null;
    const fr = this._origin();
    const rg = document.createRange();
    const len = pt.node.nodeValue.length;
    let rc = null;
    if (pt.off < len) {
      rg.setStart(pt.node, pt.off);
      rg.setEnd(pt.node, pt.off + 1);
      rc = rg.getClientRects()[0];
    }
    if (!rc && pt.off > 0) {
      rg.setStart(pt.node, pt.off - 1);
      rg.setEnd(pt.node, pt.off);
      const q = rg.getClientRects()[0];
      if (q) rc = { left: q.right, top: q.top, height: q.height };
    }
    if (!rc) return null;
    return { x: rc.left - fr.left, y: rc.top + rc.height / 2 - fr.top };
  }

  _geo(it) {
    let g = this.geo.get(it.id);
    if (g !== undefined) return g;
    g = null;
    try {
      if (it.kind === 'stamp') {
        const ap = this._anchorXY(it.ch, it.a.b, it.a.o);
        if (ap) {
          const em = this._em();
          g = buildGeo(it, { x: ap.x + it.dx * em, y: ap.y + it.dy * em, em });
        }
      } else {
        const lines = this.reader.hl._lines(it);
        if (lines.length) g = buildGeo(it, { lines, em: this._em() });
      }
    } catch (e) {
      console.warn('doodle', e);
    }
    this.geo.set(it.id, g);
    return g;
  }

  // ---------------------------------------------------------------- сеанс --
  start(style, onChange) {
    this.style = { ...this.style, ...style };
    this.onChange = onChange;
    this.tool = 'draw';
    this.stack = [];
    this.startSnap = structuredClone(this.items);
    this.active = true;
    this.reader.selecting = true;
    this.reader.root.classList.add('hl-sel');
  }

  stop() {
    this._cancelDrag();
    this.active = false;
    if (!this.reader.hl.active) {
      this.reader.selecting = false;
      this.reader.root.classList.remove('hl-sel');
    }
  }

  setStyle(patch) {
    Object.assign(this.style, patch);
  }

  setTool(t) {
    this._cancelDrag();
    this.tool = t;
  }

  canUndo() {
    return this.stack.length > 0;
  }

  _push() {
    this.stack.push(structuredClone(this.items));
    if (this.stack.length > 40) this.stack.shift();
  }

  _restore(sn) {
    this.items.splice(0, this.items.length, ...structuredClone(sn));
    this.geo.clear();
    this.touch();
  }

  undo() {
    this._cancelDrag();
    const sn = this.stack.pop();
    if (!sn) return;
    this._restore(sn);
    this.onChange?.();
  }

  cancel() {
    this._cancelDrag();
    if (this.startSnap) this._restore(this.startSnap);
    this.stop();
    this.stack = [];
  }

  commit() {
    this._cancelDrag();
    const changed = this.stack.length > 0;
    this.stop();
    this.stack = [];
    this.touch();
    return { changed };
  }

  remove(id) {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return;
    this.items.splice(i, 1);
    this.geo.delete(id);
    this.touch();
  }

  // ---------------------------------------------------------------- ввод --
  _bindInput() {
    const st = this.reader.stage;
    st.addEventListener('pointerdown', (e) => this._down(e));
    st.addEventListener('pointermove', (e) => this._move(e));
    st.addEventListener('pointerup', (e) => this._up(e));
    st.addEventListener('pointercancel', (e) => this._up(e));
    for (const t of ['contextmenu', 'selectstart', 'dragstart']) st.addEventListener(t, (e) => { if (this.active) e.preventDefault(); });
  }

  /** Откуда считаются координаты пометок: левый верхний угол «ленты» текста. */
  _origin() {
    return this.reader.flow.getBoundingClientRect();
  }

  _flowXY(e) {
    const fr = this._origin();
    return [e.clientX - fr.left, e.clientY - fr.top];
  }

  _down(e) {
    if (!this.active || this.drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try { this.reader.stage.setPointerCapture(e.pointerId); } catch { /* не страшно */ }
    const r = this.reader;
    if (this.tool === 'erase') {
      this._push();
      this.drag = { id: e.pointerId, erase: true, changed: false };
      this._eraseAt(e);
      return;
    }
    const s = this.style;
    const rnd = rng((Math.random() * 4294967296) >>> 0);
    const it = {
      id: uid(), kind: s.kind, shape: s.shape, seed: (rnd() * 4294967296) >>> 0,
      color: s.color, alpha: s.alpha, width: s.width, ch: r.ch,
    };
    if (s.kind === 'stamp') {
      it.size = s.size * (0.86 + rnd() * 0.3);
      it.rot = (rnd() - 0.5) * (s.shape === 'dots' || s.shape === 'swirl' ? 1.2 : 0.7);
      it.v = Math.floor(rnd() * 10);
      this._push();
      this._place(it, e.clientX, e.clientY);
      this.items.push(it);
      this.drag = { id: e.pointerId, item: it };
      this.touch();
    } else {
      const c = r.hl._caret(e.clientX, e.clientY);
      if (!c) return;
      const w = r.hl._word(c);
      this._push();
      it.ch = r.ch + (c.t ? 1 : 0);
      it.s = w.s;
      it.e = w.e;
      it.t = !!c.t;
      this.items.push(it);
      this.drag = { id: e.pointerId, item: it, a: c };
      this.geo.delete(it.id);
      this.touch();
    }
  }

  _place(it, cx, cy) {
    const r = this.reader;
    const fr = this._origin();
    let c = r.hl._caret(cx, cy);
    if (!c) c = { b: Math.max(0, r.blocks.length - 1), o: 0, t: false };
    it.ch = r.ch + (c.t ? 1 : 0);
    it.a = { b: c.b, o: c.o };
    const ap = this._anchorXY(it.ch, c.b, c.o) || { x: 0, y: 0 };
    const em = this._em();
    it.dx = (cx - fr.left - ap.x) / em;
    it.dy = (cy - fr.top - ap.y) / em;
    this.geo.delete(it.id);
  }

  _move(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    e.preventDefault();
    if (d.erase) {
      this._eraseAt(e);
      return;
    }
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      d.raf = 0;
      this._follow();
    });
  }

  _follow() {
    const d = this.drag;
    if (!d || d.erase || d.x == null) return;
    const it = d.item;
    if (it.kind === 'stamp') {
      this._place(it, d.x, d.y);
    } else {
      const r = this.reader;
      const c = r.hl._caret(d.x, d.y);
      if (!c || !!c.t !== !!d.a.t) return;
      const A = r.hl._word(d.a), F = r.hl._word(c);
      const le = (p, q) => p.b - q.b || p.o - q.o;
      if (le(A.s, F.s) <= 0) { it.s = A.s; it.e = F.e; } else { it.s = F.s; it.e = A.e; }
      this.geo.delete(it.id);
    }
    this.touch();
  }

  _up(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this._follow();
    cancelAnimationFrame(d.raf);
    this.drag = null;
    try { this.reader.stage.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.erase && !d.changed) this.stack.pop();
    this.onChange?.();
  }

  _cancelDrag() {
    const d = this.drag;
    if (!d) return;
    cancelAnimationFrame(d.raf);
    this.drag = null;
  }

  _eraseAt(e) {
    const [px, py] = this._flowXY(e);
    const hit = [];
    for (const it of this._forChapter()) {
      const g = this._geo(it);
      if (!g) continue;
      const pad = 12;
      if (px < g.bb[0] - pad || px > g.bb[2] + pad || py < g.bb[1] - pad || py > g.bb[3] + pad) continue;
      let ok = false;
      if (it.kind === 'stamp') ok = Math.hypot(px - g.c[0], py - g.c[1]) < g.r + 8;
      else if (HITCTX) {
        HITCTX.lineWidth = 22;
        ok = HITCTX.isPointInStroke(g.hit, px, py);
      }
      if (ok) hit.push(it);
    }
    if (!hit.length) return;
    for (const it of hit) {
      const i = this.items.indexOf(it);
      if (i >= 0) this.items.splice(i, 1);
      this.geo.delete(it.id);
    }
    this.drag.changed = true;
    this.touch();
    this.onChange?.();
  }
}

/** Рисует значок/линию в маленький холст-превью кнопки выбора. */
export function drawPreview(canvas, kind, shape, color, seed = 7) {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const W = canvas.clientWidth || 56, H = canvas.clientHeight || 40;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const it = { id: 'p', kind, shape, seed, color, alpha: 95, width: 1, size: 1, v: seed % 10 };
  let g;
  if (kind === 'stamp') g = buildGeo({ ...it, size: Math.min(W, H) / 11 * 0.8 * 1.0 }, { x: W / 2, y: H / 2, em: 11 });
  else g = buildGeo(it, { lines: [{ x0: 6, x1: W - 6, y0: H / 2 - 7, y1: H / 2 + 7 }], em: 10 });
  ctx.fillStyle = color;
  if (kind !== 'stamp') {
    ctx.globalAlpha = 0.35;
    ctx.fillRect(10, H / 2 - 3, W - 20, 2);
    ctx.fillRect(10, H / 2 + 1, (W - 20) * 0.6, 2);
  }
  for (const f of g.fills) { ctx.globalAlpha = 0.95 * f.a; ctx.fill(f.path); }
  ctx.globalAlpha = 0.95;
  for (const k of g.inks) ctx.fill(k.path, k.rule);
}
