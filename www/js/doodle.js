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
// Каждая функция возвращает части в координатах -1..1: {k:'ink'|'fill'|'dot', pts, closed, w, a, ox, oy}
// ink — линия ручкой (w — толщина в долях размера), fill — заливка маркером (a — прозрачность), dot — точка.
const ink = (pts, w = 0.1, closed = false, extra = {}) => ({ k: 'ink', pts, w, closed, ...extra });
const fillp = (pts, a = 0.5, ox = 0, oy = 0) => ({ k: 'fill', pts, a, ox, oy });
const dotp = (x, y, r) => ({ k: 'dot', x, y, r });

function spark4(rnd, long = 1, thin = 0.16, pts = 10) {
  const T = [[0, -long], [1 * long, 0], [0, long], [-long, 0]];
  const out = [];
  for (let i = 0; i < 4; i++) {
    const a = T[i], b = T[(i + 1) % 4];
    const c = [(a[0] + b[0]) * thin, (a[1] + b[1]) * thin];
    for (let j = 0; j < pts; j++) {
      const t = j / pts;
      const u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
    }
  }
  return out;
}

const SHAPES = {
  heart(rnd, v) {
    const wk = 0.88 + rnd() * 0.3, hk = 0.88 + rnd() * 0.2;
    switch (v % 10) {
      case 0: return [ink(smooth(heartPts(rnd, { wk, hk, over: 0.1 }), false), 0.1)];
      case 1: return [ink(smooth(heartPts(rnd, { wk, hk, over: 0.08 }), false), 0.09), ink(smooth(heartPts(rnd, { wk: wk * 0.97, hk: hk * 0.97, over: 0.06, jit: 0.05 }), false), 0.07)];
      case 2: return [fillp(smooth(heartPts(rnd, { wk, hk, n: 14 }), true, 1), 0.55, 0.06, 0.05), ink(smooth(heartPts(rnd, { wk, hk, over: 0.1 }), false), 0.07)];
      case 3: return [fillp(smooth(heartPts(rnd, { wk, hk, n: 12, jit: 0.05 }), true, 1), 0.78)];
      case 4: {
        const out = [ink(smooth(heartPts(rnd, { wk, hk, over: 0.08 }), false), 0.08)];
        for (let i = 0; i < 4; i++) { const x = -0.45 + i * 0.3 + (rnd() - 0.5) * 0.06; out.push(ink([[x, -0.1 + rnd() * 0.08], [x + 0.28, 0.32 + rnd() * 0.1]], 0.05)); }
        return out;
      }
      case 5: return [fillp(smooth(heartPts(rnd, { wk: wk * 0.9, hk: hk * 0.9, n: 12, jit: 0.04 }), true, 1), 1)];
      case 6: return [ink(smooth(heartPts(rnd, { wk, hk, over: 0.1 }), false), 0.09), ink(arcPts(-0.32, -0.12, 0.2, 0.2, Math.PI * 1.1, Math.PI * 1.6, 6), 0.05)];
      case 7: return [fillp(smooth(heartPts(rnd, { wk: wk * 0.8, hk: hk * 1.1, n: 14 }), true, 1), 0.6, -0.05, 0.04), ink(smooth(heartPts(rnd, { wk: wk * 0.8, hk: hk * 1.1, over: 0.12 }), false), 0.07)];
      case 8: return [ink(smooth(heartPts(rnd, { wk: wk * 0.78, hk: hk * 1.12, over: 0.1 }), false), 0.1)];
      default: return [ink(smooth(heartPts(rnd, { wk: wk * 1.12, hk: hk * 0.92, over: 0.1 }), false), 0.1), ink(smooth(heartPts(rnd, { wk: wk * 0.5, hk: hk * 0.5, over: 0.12, jit: 0.04 }), false), 0.06)];
    }
  },
  sparkle(rnd, v) {
    const thin = 0.1 + rnd() * 0.08;
    switch (v % 6) {
      case 0: return [ink(spark4(rnd, 1, thin), 0.09, true)];
      case 1: return [fillp(spark4(rnd, 1, thin), 1)];
      case 2: return [ink(spark4(rnd, 0.9, thin), 0.09, true), dotp(0.85, -0.7, 0.07), dotp(-0.8, 0.8, 0.05)];
      case 3: return [ink(spark4(rnd, 1, 0.12), 0.08, true), ink(spark4(rnd, 0.55, 0.18).map(([x, y]) => [x * 0.7 + y * 0.7, y * 0.7 - x * 0.7]), 0.06, true)];
      case 4: return [ink([[0, -1], [0.02, 1]], 0.09), ink([[-1, 0.02], [1, -0.02]], 0.09)];
      default: return [fillp(spark4(rnd, 1, thin), 0.8), ink(spark4(rnd, 1, thin), 0.06, true)];
    }
  },
  star(rnd, v) {
    const pts = (k) => Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = (i % 2 ? 0.45 : 1) * (0.92 + rnd() * 0.16) * k;
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
    const tips = Array.from({ length: 5 }, (_, i) => [Math.cos(-Math.PI / 2 + (i * TAU) / 5) * (0.95 + rnd() * 0.1), Math.sin(-Math.PI / 2 + (i * TAU) / 5) * (0.95 + rnd() * 0.1)]);
    switch (v % 5) {
      case 0: return [ink(densify(pts(1).concat([pts(1)[0]]), 1.2), 0.09)];
      case 1: { const o = [0, 2, 4, 1, 3, 0].map((i) => tips[i]); return [ink(densify(o, 1.2), 0.08)]; }
      case 2: return [fillp(densify(pts(1), 1.2, true), 0.6, 0.05, 0.04), ink(densify(pts(1).concat([pts(1)[0]]), 1.2), 0.06)];
      case 3: return [fillp(densify(pts(1), 1.2, true), 1)];
      default: return [ink(densify(pts(0.8).concat([pts(0.8)[0]]), 1.2), 0.09), dotp(0.95, -0.8, 0.07), dotp(-0.95, 0.7, 0.06)];
    }
  },
  dots(rnd, v) {
    const out = [];
    const put = (x, y, r) => out.push(dotp(x, y, r));
    switch (v % 5) {
      case 0: put(-0.6, 0, 0.16); put(0, 0, 0.16); put(0.6, 0, 0.16); break;
      case 1: put(-0.5, 0.4, 0.2); put(0.5, 0.4, 0.2); put(0, -0.5, 0.2); break;
      case 2: put(-0.4, 0.1, 0.22); put(0.35, -0.3, 0.12); put(0.55, 0.4, 0.08); put(-0.2, -0.6, 0.08); break;
      case 3: for (let i = 0; i < 6; i++) put((rnd() - 0.5) * 1.8, (rnd() - 0.5) * 1.4, 0.07 + rnd() * 0.1); break;
      default: put(-0.4, 0, 0.26); put(0.45, 0.1, 0.14); put(0.1, -0.5, 0.07); break;
    }
    return out;
  },
  moon(rnd, v) {
    const a0 = -2.2 + rnd() * 0.3, a1 = 2.2 - rnd() * 0.3;
    const outer = arcPts(0, 0, 0.95, 0.95, a0, a1, 16);
    const inner = arcPts(0.38 + rnd() * 0.1, -0.05, 0.78, 0.82, a1, a0, 14);
    const body = outer.concat(inner);
    switch (v % 4) {
      case 0: return [ink(smooth(body, true), 0.09, true)];
      case 1: return [fillp(smooth(body, true), 0.62, 0.05, 0.04), ink(smooth(body, true), 0.06, true)];
      case 2: return [fillp(smooth(body, true), 1)];
      default: return [ink(smooth(body, true), 0.08, true), ink(spark4(rnd, 0.28, 0.14).map(([x, y]) => [x + 0.7, y - 0.45]), 0.05, true), dotp(0.5, 0.55, 0.06)];
    }
  },
  sun(rnd, v) {
    const rays = (r0, r1, n, a0 = 0, a1 = TAU) => Array.from({ length: n }, (_, i) => {
      const a = a0 + ((i + 0.5) / n) * (a1 - a0);
      const k = 0.8 + rnd() * 0.4;
      return ink([[Math.cos(a) * r0, Math.sin(a) * r0], [Math.cos(a) * (r0 + (r1 - r0) * k), Math.sin(a) * (r0 + (r1 - r0) * k)]], 0.07);
    });
    switch (v % 4) {
      case 0: return [ink(smooth(arcPts(0, 0, 0.42, 0.42, 0, TAU * 1.04, 14), false), 0.09), ...rays(0.62, 1, 10)];
      case 1: return [fillp(blob(0, 0, 0.45, rnd), 0.6), ...rays(0.65, 1, 8)];
      case 2: return [ink(arcPts(0, 0.35, 0.5, 0.5, Math.PI, TAU, 10), 0.09), ink([[-0.95, 0.38], [0.95, 0.36]], 0.07), ...rays(0.68, 1, 5, Math.PI * 1.05, TAU - Math.PI * 0.05).map((p) => ({ ...p, pts: p.pts.map(([x, y]) => [x, y + 0.35]) }))];
      default: return [ink(smooth(arcPts(0, 0, 0.35, 0.35, 0, TAU * 1.05, 12), false), 0.1), ...rays(0.55, 0.95, 12)];
    }
  },
  flower(rnd, v) {
    const n = 5 + (v % 3);
    const petals = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + (rnd() - 0.5) * 0.15, len = 0.95 * (0.88 + rnd() * 0.2), wd = 0.3 + rnd() * 0.06;
      const ca = Math.cos(a), sa = Math.sin(a);
      const pts = [[0.18, 0], [0.45 * len, -wd], [len, 0], [0.45 * len, wd]].map(([x, y]) => [x * ca - y * sa, x * sa + y * ca]);
      petals.push(pts);
    }
    const out = [];
    if (v % 4 >= 2) for (const p of petals) out.push(fillp(smooth(p, true, 1), 0.55, 0.03, 0.03));
    for (const p of petals) out.push(ink(smooth(p, true), 0.065, true));
    out.push(v % 4 === 1 ? ink(blob(0, 0, 0.13, rnd), 0.06, true) : dotp(0, 0, 0.12));
    return out;
  },
  bow(rnd, v) {
    const loopL = [[-0.12, 0], [-0.55, -0.55], [-1, -0.38], [-0.95, 0.12], [-1, 0.5], [-0.55, 0.52]];
    const loopR = loopL.map(([x, y]) => [-x, y]);
    const jit = (P) => P.map(([x, y]) => [x + (rnd() - 0.5) * 0.06, y + (rnd() - 0.5) * 0.06]);
    const L = smooth(jit(loopL), true, 1), R = smooth(jit(loopR), true, 1);
    const tailL = smooth(jit([[-0.1, 0.1], [-0.35, 0.6], [-0.3, 1], [-0.5, 1.05]]), false);
    const tailR = smooth(jit([[0.1, 0.1], [0.38, 0.62], [0.32, 1], [0.52, 1.05]]), false);
    const knot = blob(0, 0.02, 0.13, rnd);
    const out = [];
    if (v % 3 !== 1) out.push(fillp(L, 0.55, 0.03, 0.03), fillp(R, 0.55, 0.03, 0.03));
    out.push(ink(L, 0.07, true), ink(R, 0.07, true), ink(tailL, 0.065), ink(tailR, 0.065), fillp(knot, 0.9));
    if (v % 3 === 2) out.push(ink([[-0.75, -0.2], [-0.4, -0.05]], 0.04), ink([[0.75, -0.2], [0.4, -0.05]], 0.04));
    return out;
  },
  leaf(rnd, v) {
    const one = (ox, oy, rot, k) => {
      const base = [[0, 0.9], [-0.42, 0.25], [-0.32, -0.45], [0, -1], [0.34, -0.42], [0.42, 0.26]].map(([x, y]) => [(x + (rnd() - 0.5) * 0.04) * k, (y + (rnd() - 0.5) * 0.04) * k]);
      const c = Math.cos(rot), s = Math.sin(rot);
      const T = (P) => P.map(([x, y]) => [ox + x * c - y * s, oy + x * s + y * c]);
      return { body: T(smooth(base, true)), vein: T([[0, 0.95 * k], [0.02 * k, -0.7 * k]]) };
    };
    const lf = [one(0, 0, 0.35, 0.8)];
    if (v % 3 === 1) lf.push(one(-0.1, 0.1, -0.6, 0.6));
    if (v % 3 === 2) lf.push(one(-0.55, 0.2, -0.8, 0.5), one(0.45, 0.05, 0.9, 0.5));
    const out = [];
    for (const l of lf) {
      if (v % 2 === 0) out.push(fillp(l.body, 0.55, 0.03, 0.03));
      out.push(ink(l.body, 0.07, true), ink(l.vein, 0.05));
    }
    return out;
  },
  swirl(rnd, v) {
    switch (v % 4) {
      case 0: { const P = []; for (let i = 0; i <= 28; i++) { const t = i / 28; const a = t * TAU * 1.6; const r = 0.12 + t * 0.85; P.push([Math.cos(a) * r, Math.sin(a) * r]); } return [ink(smooth(P, false), 0.08)]; }
      case 1: return [ink(smooth([[-1, 0.2], [-0.5, -0.5], [0, 0.1], [0.5, 0.6], [1, -0.1]], false), 0.09)];
      case 2: { const P = []; for (let i = 0; i <= 24; i++) { const t = i / 24; P.push([-1 + t * 2 + Math.sin(t * TAU * 2.5) * 0.15, Math.cos(t * TAU * 2.5) * 0.45]); } return [ink(smooth(P, false), 0.08)]; }
      default: return [ink(smooth([[-1, 0.4], [-0.1, -0.1], [0.2, -0.55], [0.55, -0.15], [0.2, 0.2], [-0.05, -0.1], [0.5, 0.5], [1, 0.1]], false), 0.08)];
    }
  },
};

export const STAMPS = [
  ['heart', 'Сердечко'], ['sparkle', 'Искорка'], ['star', 'Звезда'], ['dots', 'Точки'], ['moon', 'Луна'],
  ['sun', 'Солнце'], ['flower', 'Цветок'], ['bow', 'Бантик'], ['leaf', 'Листик'], ['swirl', 'Завиток'],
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
        addInk(T(wobble(p.pts.length > 3 ? p.pts : densify(p.pts, 1.2), S * 0.012, rnd)), w, p.closed);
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
    const fr = r.flow.getBoundingClientRect();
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
    const fr = r.flow.getBoundingClientRect();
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

  _flowXY(e) {
    const fr = this.reader.flow.getBoundingClientRect();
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
    const fr = r.flow.getBoundingClientRect();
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
