// Выделение текста маркером: модель, отрисовка «как фломастером» и ввод пальцем.
//
// Выделение хранится как пара якорей (блок, смещение в тексте блока) — так же, как закладки и поиск,
// поэтому оно переживает смену шрифта, полей и размера экрана. Рисуется на двух холстах поверх/под текстом
// (см. .hl-layer), а для анимации листания — прямо в снимок страницы (snap.js).
import { caretRangeAt, clamp, noShy, plainLen, rawIndex, textOffsetIn } from './util.js';

/** Холст выделения шире области текста на столько px с каждой стороны: неровные концы мазка выходят в поля и не срезаются. */
export const HL_PAD = 20;

/** true — выделение «прилипает» к границам слов (удобно пальцем); false — точность до буквы. */
const SNAP_WORDS = true;

// ------------------------------------------------------------------ концы мазка --
// Профиль конца: точки [t, d], где t — положение сверху вниз (0…1), d — вынос наружу в долях высоты строки
// (минус — срез внутрь). Левых и правых вариантов по 12; каждый ещё случайно зеркалится по вертикали
// и масштабируется, так что одинаковые концы на странице почти не встречаются.
const L_ENDS = [
  [[0, 0.1], [1, -0.05]], // почти ровный
  [[0, 0.34], [1, -0.16]], // скос «долотом» сверху
  [[0, -0.18], [1, 0.32]], // скос снизу
  [[0, -0.06], [0.28, 0.12], [0.5, 0.2], [0.74, 0.12], [1, -0.06]], // округлый
  [[0, 0.16], [0.3, 0.03], [0.5, -0.12], [0.7, 0.03], [1, 0.16]], // выемка
  [[0, 0.05], [0.2, 0.18], [0.4, -0.04], [0.6, 0.13], [0.8, -0.07], [1, 0.09]], // волнистый
  [[0, 0.36], [0.18, 0.17], [0.5, 0.04], [1, -0.02]], // острый верх
  [[0, -0.02], [0.5, 0.05], [0.82, 0.2], [1, 0.38]], // острый низ
  [[0, 0.22], [0.44, 0.22], [0.52, -0.06], [1, -0.06]], // ступенька
  [[0, -0.12], [0.5, -0.24], [1, -0.1]], // срезан внутрь
  [[0, 0.1], [0.12, 0.23], [0.26, 0.04], [0.4, 0.21], [0.55, 0], [0.7, 0.17], [0.85, 0.03], [1, 0.12]], // рваный
  [[0, -0.1], [0.15, 0.08], [0.5, 0.22], [0.85, 0.08], [1, -0.1]], // мягкий овал
];
const R_ENDS = [
  [[0, -0.04], [1, 0.12]],
  [[0, -0.2], [1, 0.3]],
  [[0, 0.33], [1, -0.15]],
  [[0, -0.08], [0.3, 0.1], [0.5, 0.22], [0.7, 0.13], [1, -0.08]],
  [[0, 0.14], [0.35, 0], [0.55, -0.14], [0.75, 0.02], [1, 0.17]],
  [[0, 0.12], [0.18, -0.05], [0.38, 0.15], [0.58, -0.02], [0.8, 0.17], [1, 0.02]],
  [[0, -0.02], [0.45, 0.06], [0.8, 0.2], [1, 0.36]],
  [[0, 0.38], [0.2, 0.2], [0.55, 0.05], [1, -0.04]],
  [[0, -0.05], [0.5, -0.05], [0.56, 0.22], [1, 0.22]],
  [[0, -0.1], [0.5, -0.22], [1, -0.12]],
  [[0, 0.12], [0.14, 0.02], [0.3, 0.22], [0.45, 0.05], [0.6, 0.2], [0.78, 0], [0.9, 0.15], [1, 0.06]],
  [[0, -0.12], [0.2, 0.1], [0.5, 0.2], [0.8, 0.1], [1, -0.08]],
];
export const END_VARIANTS = { left: L_ENDS.length, right: R_ENDS.length };

/** Небольшой детерминированный генератор: вид мазка не «мигает» при перерисовке. */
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

/** Многоугольник со скруглёнными углами (радиус у каждой вершины свой; длинные стороны остаются прямыми). */
function roundedPoly(path, P, R) {
  const n = P.length;
  const v = P.map((p, i) => {
    const a = P[(i - 1 + n) % n];
    const b = P[(i + 1) % n];
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1e-6;
    const db = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1e-6;
    const ra = Math.min(R[i], da / 2) / da;
    const rb = Math.min(R[i], db / 2) / db;
    return { p, a: [p[0] + (a[0] - p[0]) * ra, p[1] + (a[1] - p[1]) * ra], b: [p[0] + (b[0] - p[0]) * rb, p[1] + (b[1] - p[1]) * rb] };
  });
  path.moveTo(v[0].b[0], v[0].b[1]);
  for (let i = 1; i <= n; i++) {
    const c = v[i % n];
    path.lineTo(c.a[0], c.a[1]);
    path.quadraticCurveTo(c.p[0], c.p[1], c.b[0], c.b[1]);
  }
  path.closePath();
}

/**
 * Добавляет в path один мазок на одну строку. first/last — начало и конец всего выделения: там мазок
 * выходит за буквы сильнее и края «рваней»; на переносах строк края спокойнее.
 */
function addBand(path, x0, x1, y0, y1, seed, first, last, cutL = false, cutR = false, sl = null, sr = null) {
  const rnd = rng(seed);
  // у новых выделений форма левого и правого конца задаётся своими семенами: при склейке соседних мазков
  // концы остаются такими же, какими их видел человек, пока рисовал
  const rL = sl == null ? rnd : rng(sl);
  const rR = sr == null ? rnd : rng(sr);
  const h = Math.max(4, y1 - y0);
  const w = Math.max(2, x1 - x0);
  const jy = () => (rnd() - 0.5) * h * 0.12;
  // рука слегка «ведёт»: верх и низ мазка у левого и правого конца чуть расходятся по высоте
  const tl = y0 - h * 0.05 + jy();
  const tr = y0 - h * 0.05 + jy();
  const bl = y1 + h * 0.01 + jy();
  const br = y1 + h * 0.01 + jy();
  // cutL/cutR — край получился от ластика: рваный, но не заходит на стёртое слово
  const xl = cutL ? x0 : x0 - (first ? h * (0.03 + rL() * 0.3) : h * rnd() * 0.16);
  const xr = cutR ? x1 : x1 + (last ? h * (0.03 + rR() * 0.3) : h * rnd() * 0.16);
  const li = (rL() * L_ENDS.length) | 0;
  const ri = (rR() * R_ENDS.length) | 0;
  const lf = rL() < 0.5;
  const rf = rR() < 0.5;
  const la = (first ? 1.15 : 0.8) * (0.8 + rL() * 0.7);
  const ra = (last ? 1.15 : 0.8) * (0.8 + rR() * 0.7);
  const maxIn = w * 0.3; // срез внутрь не глубже трети мазка, даже у короткого слова
  const prof = (def, flip) => {
    const p = def.map(([t, d]) => [flip ? 1 - t : t, d]);
    if (flip) p.reverse();
    return p;
  };
  const LP = prof(L_ENDS[li], lf).map(([t, d]) => {
    let x = Math.min(xl - d * h * la, x0 + maxIn);
    if (cutL) x = Math.max(x, x0);
    return [x, tl + t * (bl - tl)];
  });
  const RP = prof(R_ENDS[ri], rf).map(([t, d]) => {
    let x = Math.max(xr + d * h * ra, x1 - maxIn);
    if (cutR) x = Math.min(x, x1);
    return [x, tr + t * (br - tr)];
  });

  const nw = Math.min(4, Math.floor(w / (h * 3))); // лёгкая волна верхнего и нижнего края
  const cr = h * 0.1;
  const flat = 1e9;
  const pts = [LP[0]];
  const rad = [cr];
  for (let i = 1; i <= nw; i++) {
    const f = i / (nw + 1);
    pts.push([LP[0][0] + (RP[0][0] - LP[0][0]) * f, LP[0][1] + (RP[0][1] - LP[0][1]) * f + (rnd() - 0.5) * h * 0.06]);
    rad.push(flat);
  }
  RP.forEach((p, i) => {
    pts.push(p);
    rad.push(i === 0 || i === RP.length - 1 ? cr : flat);
  });
  const A = RP[RP.length - 1];
  const B = LP[LP.length - 1];
  for (let i = 1; i <= nw; i++) {
    const f = i / (nw + 1);
    pts.push([A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f + (rnd() - 0.5) * h * 0.06]);
    rad.push(flat);
  }
  for (let i = LP.length - 1; i >= 1; i--) {
    pts.push(LP[i]);
    rad.push(i === LP.length - 1 ? cr : flat);
  }
  roundedPoly(path, pts, rad);
}

// ------------------------------------------------------------ «живая» краска маркера --
let GRAIN = null;
let HLTMP = null;
function grainTile() {
  if (GRAIN) return GRAIN;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const d = x.createImageData(256, 256);
  const r = rng(0x51ed270b);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = r();
    d.data[i + 3] = Math.round(v * v * 255); // больше слабых точек, редкие плотные
  }
  x.putImageData(d, 0, 0);
  return (GRAIN = c);
}

/** '#rgb' / '#rrggbb' / 'rgb(...)' → [r,g,b] или null. */
function rgbOf(c) {
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return [...m[1]].map((h) => parseInt(h + h, 16));
  m = /^#([0-9a-f]{6})/i.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /(\d+)[^\d]+(\d+)[^\d]+(\d+)/.exec(c || '');
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/**
 * Поверх залитой формы (обрезаем по ней же, форма не меняется): пигмент собирается по краям и в начале/конце мазка,
 * вдоль мазка идут светлые и тёмные прожилки, плотность плывёт пятнами, плюс мелкое зерно бумаги.
 * Всё считается от семян полос — живая страница и снимок для листания рисуют одинаково.
 */
function markerFx(ctx, g, a, real, dx, dy, bb) {
  const rgb = rgbOf(g.color);
  const col = (al) => (rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${al})` : g.color);
  ctx.save();
  ctx.clip(g.path);
  // 1. плотная кромка: несколько проходов разной толщины дают мягкий (размытый) спад внутрь
  ctx.strokeStyle = g.color;
  ctx.lineJoin = 'round';
  for (const [lw, k] of [[6.4, 0.16], [4.4, 0.22], [2.8, 0.28], [1.4, 0.3]]) {
    ctx.globalAlpha = clamp(a * k * real, 0, 1);
    ctx.lineWidth = lw;
    ctx.stroke(g.path);
  }
  ctx.globalAlpha = 1;
  for (const b of g.bands) {
    const r = rng(b.seed);
    const h = Math.max(4, b.y1 - b.y0);
    const w = Math.max(2, b.x1 - b.x0);
    // 2. сгущение краски у начала и конца мазка: «внутреннее свечение» вдоль контура, поэтому повторяет форму кончика
    //    (угол, скос, выемку), а не режется прямой линией
    if (rgb) {
      const ew = Math.min(w * 0.5, h * (0.9 + r() * 0.8));
      for (const left of [true, false]) {
        const k = clamp(a * real * (0.5 + r() * 0.4), 0, 1);
        const xa = left ? b.x0 - h * 0.4 : b.x1 + h * 0.4;
        const xb = left ? b.x0 + ew : b.x1 - ew;
        const gr = ctx.createLinearGradient(xa, 0, xb, 0);
        gr.addColorStop(0, col(k));
        gr.addColorStop(0.3, col(k * 0.7));
        gr.addColorStop(0.65, col(k * 0.25));
        gr.addColorStop(1, col(0));
        ctx.save();
        ctx.beginPath();
        ctx.rect(Math.min(xa, xb) - 2, b.y0 - 2, Math.abs(xb - xa) + 4, h + 4);
        ctx.clip();
        ctx.strokeStyle = gr;
        for (const [f, kk] of [[0.6, 0.24], [0.3, 0.38], [0.14, 0.5]]) {
          ctx.lineWidth = h * f;
          ctx.globalAlpha = kk;
          ctx.stroke(b.path);
        }
        // и мягкая заливка, чтобы сердцевина кончика тоже была гуще
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = gr;
        ctx.fillRect(Math.min(xa, xb), b.y0 - 2, Math.abs(xb - xa), h + 4);
        ctx.restore();
      }
    }
    // 3. пятна плотности: тёмные дополняют цвет, светлые «выедают» его (крупные и мягкие)
    const nb = clamp(Math.round(w / (h * 3.2)), 1, 7);
    for (let i = 0; i < nb; i++) {
      const cx = b.x0 + w * r();
      const cy = b.y0 + h * (0.3 + 0.4 * r());
      const rx = h * (1.1 + r() * 1.8);
      const ry = h * (0.6 + r() * 0.5);
      const dark = r() < 0.5;
      const k = (0.2 + r() * 0.25) * real;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      if (dark && rgb) { gr.addColorStop(0, col(clamp(a * k, 0, 1))); gr.addColorStop(1, col(0)); ctx.globalCompositeOperation = 'source-over'; }
      else { gr.addColorStop(0, `rgba(0,0,0,${k * 0.7})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); ctx.globalCompositeOperation = 'destination-out'; }
      ctx.fillStyle = gr;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    // 4. прожилки вдоль хода маркера: влажные, поэтому широкие и без резких краёв (несколько проходов с убывающей толщиной)
    const ns = clamp(Math.round(h / 4.5), 2, 5);
    ctx.lineCap = 'round';
    for (let i = 0; i < ns; i++) {
      const y = b.y0 + h * (0.14 + 0.72 * r());
      const xs = b.x0 + w * r() * 0.35;
      const xe = b.x1 - w * r() * 0.35;
      const dark = r() < 0.5;
      const lw = 1.6 + r() * 2.4;
      const dy = (r() - 0.5) * 1.6;
      for (const [f, k] of [[2.4, 0.4], [1, 0.6]]) {
        ctx.lineWidth = lw * f;
        ctx.beginPath();
        ctx.moveTo(xs, y);
        ctx.lineTo(xe, y + dy);
        if (dark) { ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = g.color; ctx.globalAlpha = clamp(a * 0.22 * real * k * 2, 0, 1); }
        else { ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = '#000'; ctx.globalAlpha = 0.12 * real * k * 2; }
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  // 5. зерно бумаги, привязанное к координатам потока (одинаково в живой странице и в снимке)
  const pat = ctx.createPattern(grainTile(), 'repeat');
  if (pat) {
    pat.setTransform(new DOMMatrix().translate(((dx % 128) + 128) % 128, ((dy % 128) + 128) % 128).scale(0.5));
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 0.24 * real;
    ctx.fillStyle = pat;
    if (bb) ctx.fillRect(bb.x, bb.y, bb.w, bb.h);
  }
  ctx.restore();
}

// -------------------------------------------------------------------- текст → точки --
/** Текстовый узел и смещение в нём для смещения внутри блока. isEnd — граница конца (на стыке узлов берём конец левого). */
export function pointAt(block, offset, isEnd) {
  const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let n;
  let sum = 0;
  let last = null;
  while ((n = w.nextNode())) {
    const len = plainLen(n.nodeValue);
    if (!len) continue;
    last = n;
    if (isEnd ? (offset > sum && offset <= sum + len) || (offset === 0 && sum === 0) : offset < sum + len) {
      return { node: n, off: rawIndex(n.nodeValue, clamp(offset - sum, 0, len)) };
    }
    sum += len;
  }
  return last ? { node: last, off: last.nodeValue.length } : null;
}

const cmp = (a, b) => a.b - b.b || a.o - b.o;
const PROBES = [[0, 0], [0, -5], [0, 5], [0, -11], [0, 11], [0, -20], [0, 20], [0, -32], [0, 32]];
let uidN = 0;
const uid = () => Date.now().toString(36) + (uidN++).toString(36) + Math.floor(Math.random() * 1296).toString(36);

export class Highlighter {
  constructor(reader) {
    this.reader = reader;
    this.items = []; // сохранённые выделения книги (тот же массив, что и rec.highlights)
    this.drafts = []; // то, что выделено сейчас и ещё не подтверждено галочкой
    this.geo = new Map(); // id → строки выделения в координатах потока текста
    this.ver = 0; // растёт при любом изменении — по нему сбрасываются снимки страниц для листания
    this.active = false;
    this.style = { color: '#ffe14d', alpha: 55, mode: 'under' };
    this.drag = null;
    this.tool = 'draw'; // 'draw' — маркер, 'erase' — ластик
    this.stack = []; // снимки для «отменить»
    this.start = null; // состояние на входе в режим — к нему возвращает «крестик»
    this._raf = 0;
    const mk = () => {
      const c = document.createElement('canvas');
      c.className = 'hl-layer';
      c.setAttribute('aria-hidden', 'true');
      return c;
    };
    this.under = mk(); // под текстом: буквы не красит
    this.over = mk(); // над текстом: буквы тонируются с учётом непрозрачности
    reader.stage.insertBefore(this.under, reader.viewport);
    reader.viewport.after(this.over);
    this._bindInput();
  }

  // ----------------------------------------------------------------- данные --
  setItems(list) {
    this.items = list || [];
    this.geo.clear();
    this.touch();
  }

  /** Книга закрыта: забываем всё, что связано с ней (сами данные остались в записи библиотеки). */
  detach() {
    this.stopSelecting();
    this.items = [];
    this.drafts = [];
    this.geo.clear();
    this.ver++;
    for (const c of [this.under, this.over]) c.getContext('2d').clearRect(0, 0, c.width, c.height);
  }

  remove(id) {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this.items.splice(i, 1);
    this.geo.delete(id);
    this.touch();
    return true;
  }

  hasAny() {
    return this._forChapter().length > 0;
  }

  /** Главы, текст которых сейчас в потоке: текущая и (в последнем развороте) начало следующей — «хвост». */
  _chs() {
    const r = this.reader;
    return r.tailEl ? [r.ch, r.ch + 1] : [r.ch];
  }

  _blocksOf(ch) {
    const r = this.reader;
    if (ch === r.ch) return r.blocks;
    if (r.tailEl && ch === r.ch + 1) return r.tailBlocks;
    return null;
  }

  _forChapter() {
    const chs = this._chs();
    return [...this.items.filter((i) => chs.includes(i.ch)), ...this.drafts.filter((i) => chs.includes(i.ch) && i.s && i.e)];
  }

  // -------------------------------------------------------------- перерисовка --
  /** Вёрстка изменилась (шрифт, поля, глава): геометрию нужно посчитать заново. */
  invalidate() {
    this.geo.clear();
    this.schedule();
  }

  /** Данные изменились: сбрасываем снимки страниц и перерисовываем. */
  touch() {
    this.ver++;
    this.reader._snaps?.clear();
    this.schedule();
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
    const live = r.book && r.visible;
    const list = live ? this._forChapter() : [];
    const sr = r.stage.getBoundingClientRect();
    const vr = r.viewport.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const P = HL_PAD;
    for (const c of [this.under, this.over]) {
      const w = Math.max(1, Math.round((vr.width + 2 * P) * dpr));
      const h = Math.max(1, Math.round((vr.height + 2 * P) * dpr));
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const bm = this.reader.s?.hlBlend || 'normal';
      c.style.cssText = `left:${vr.left - sr.left - P}px;top:${vr.top - sr.top - P}px;width:${vr.width + 2 * P}px;height:${vr.height + 2 * P}px${bm === 'normal' ? '' : `;mix-blend-mode:${bm}`}`;
    }
    const fr = r.flow.getBoundingClientRect();
    const pages = r.s?.mode !== 'scroll';
    // постранично: положение страницы известно точно (не зависит от анимации сдвига); прокрутка — по живым координатам
    const dx = (pages ? -r.page * r.step : fr.left - vr.left) + P;
    const dy = fr.top - vr.top + P;
    for (const [c, mode] of [[this.under, 'under'], [this.over, 'over']]) {
      const ctx = c.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      if (!list.length) continue;
      ctx.scale(dpr, dpr);
      this.drawInto(ctx, mode, dx, dy, vr.width + 2 * P, vr.height + 2 * P, list);
    }
  }

  /**
   * Рисует выделения одного слоя. Холст в логических пикселях; координата на холсте = координата в потоке + (dx, dy).
   * Выделения одного сеанса (общий g) и одного цвета сливаются в один контур, поэтому где мазки перекрываются,
   * непрозрачность не удваивается.
   */
  drawInto(ctx, mode, dx, dy, W, H, list = this._forChapter(), opaque = false) {
    if (opaque) {
      if (!list.some((it) => it.mode === mode)) return;
      // холст снимка непрозрачный: «выедающие» слои (светлые прожилки, зерно) стёрли бы фон, поэтому рисуем на прозрачном и накладываем
      const t = ctx.getTransform();
      const tmp = (HLTMP ||= document.createElement('canvas'));
      if (tmp.width !== ctx.canvas.width || tmp.height !== ctx.canvas.height) { tmp.width = ctx.canvas.width; tmp.height = ctx.canvas.height; }
      const tc = tmp.getContext('2d');
      tc.setTransform(t);
      this.drawInto(tc, mode, dx, dy, W, H, list, false);
      const bb = this._bb;
      if (!bb) return;
      // переносим и затем стираем только ту область, где рисовали
      const sx = Math.max(0, Math.floor(bb.x * t.a)), sy = Math.max(0, Math.floor(bb.y * t.d));
      const sw = Math.min(tmp.width - sx, Math.ceil(bb.w * t.a) + 1), sh = Math.min(tmp.height - sy, Math.ceil(bb.h * t.d) + 1);
      if (sw > 0 && sh > 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const bm = this.reader.s?.hlBlend || 'normal';
        if (bm !== 'normal') ctx.globalCompositeOperation = bm;
        ctx.drawImage(tmp, sx, sy, sw, sh, sx, sy, sw, sh);
        ctx.restore();
        tc.setTransform(1, 0, 0, 1, 0, 0);
        tc.clearRect(sx, sy, sw, sh);
      }
      return;
    }
    const groups = new Map();
    for (const it of list) {
      if (it.mode !== mode) continue;
      const lines = this._geo(it).lines;
      if (!lines.length) continue;
      const key = `${it.g}|${it.color}|${it.alpha}`;
      let grp = groups.get(key);
      if (!grp) groups.set(key, (grp = { path: new Path2D(), color: it.color, alpha: it.alpha, n: 0, bands: [] }));
      lines.forEach((l, i) => {
        const x0 = l.x0 + dx;
        const x1 = l.x1 + dx;
        const y0 = l.y0 + dy;
        const y1 = l.y1 + dy;
        if (x1 < -40 || x0 > W + 40 || y1 < -40 || y0 > H + 40) return;
        const bp = new Path2D();
        addBand(bp, x0, x1, y0, y1, (it.seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0, i === 0, i === lines.length - 1, i === 0 && !!it.cutL, i === lines.length - 1 && !!it.cutR, it.sl ?? null, it.sr ?? null);
        grp.path.addPath(bp);
        grp.n++;
        grp.bands.push({ path: bp, x0, x1, y0, y1, seed: (it.seed ^ Math.imul(i + 1, 0x7f4a7c15)) >>> 0 });
      });
    }
    if (!groups.size) { this._bb = null; return; }
    let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
    for (const g of groups.values()) for (const b of g.bands) { bx0 = Math.min(bx0, b.x0); by0 = Math.min(by0, b.y0); bx1 = Math.max(bx1, b.x1); by1 = Math.max(by1, b.y1); }
    const pad = 24;
    this._bb = { x: Math.floor(bx0 - pad), y: Math.floor(by0 - pad), w: Math.ceil(bx1 - bx0 + 2 * pad), h: Math.ceil(by1 - by0 + 2 * pad) };
    const real = clamp((this.reader.s?.hlReal ?? 60) / 100, 0, 1);
    ctx.save();
    for (const g of groups.values()) {
      if (!g.n) continue;
      const a = clamp(g.alpha / 100, 0, 1);
      ctx.globalAlpha = real ? a * (1 - 0.22 * real) : a;
      ctx.fillStyle = g.color;
      ctx.fill(g.path);
      if (real) markerFx(ctx, g, a, real, dx, dy, this._bb);
    }
    ctx.restore();
  }

  // ----------------------------------------------------------------- геометрия --
  _geo(it) {
    let g = this.geo.get(it.id);
    if (!g) this.geo.set(it.id, (g = { lines: this._lines(it) }));
    return g;
  }

  /** Строки выделения: сплошные полосы без промежутков между словами и между соседними кусками текста (<em>, <a>…). */
  _lines(it) {
    const r = this.reader;
    const blocks = this._blocksOf(it.ch) || [];
    const bs = blocks[it.s?.b];
    const be = blocks[it.e?.b];
    if (!bs || !be) return [];
    const a = pointAt(bs, it.s.o, false);
    const b = pointAt(be, it.e.o, true);
    if (!a || !b) return [];
    const fr = r.flow.getBoundingClientRect();
    const rg = document.createRange();
    const lines = [];
    const w = document.createTreeWalker(r.flow, NodeFilter.SHOW_TEXT);
    w.currentNode = a.node;
    let n = a.node;
    for (let guard = 0; n && guard < 40000; guard++) {
      const from = n === a.node ? a.off : 0;
      const to = n === b.node ? b.off : n.nodeValue.length;
      if (to > from) {
        rg.setStart(n, from);
        rg.setEnd(n, to);
        for (const q of rg.getClientRects()) {
          if (q.width < 0.5 || q.height < 2) continue;
          const x0 = q.left - fr.left;
          const x1 = q.right - fr.left;
          const y0 = q.top - fr.top;
          const y1 = q.bottom - fr.top;
          const thr = q.height * 0.3;
          let L = null;
          for (let k = lines.length - 1; k >= 0 && k >= lines.length - 4; k--) {
            const c = lines[k];
            const ov = Math.min(c.y1, y1) - Math.max(c.y0, y0);
            if (ov >= 0.5 * Math.min(c.y1 - c.y0, y1 - y0) && x0 <= c.x1 + thr && x1 >= c.x0 - thr) {
              L = c;
              break;
            }
          }
          if (L) {
            L.x0 = Math.min(L.x0, x0);
            L.x1 = Math.max(L.x1, x1);
            if (x1 - x0 > L.w) {
              L.w = x1 - x0;
              L.y0 = y0;
              L.y1 = y1;
            }
          } else lines.push({ x0, x1, y0, y1, w: x1 - x0 });
        }
      }
      if (n === b.node) break;
      n = w.nextNode();
    }
    return lines;
  }

  // ------------------------------------------------------------- сеанс выделения --
  startSelecting(style, onDrafts, editId = null) {
    this.style = { ...style };
    this.drafts = [];
    this._editId = editId;
    this._dirty = false;
    this.tool = 'draw';
    this.stack = [];
    this.start = this.snap();
    this._startIds = new Set(this.items.map((i) => i.id));
    // правка существующего выделения: оно становится «черновиком» — его можно перекрасить, дорисовать, стереть кусок
    if (editId) {
      const i = this.items.findIndex((x) => x.id === editId);
      if (i >= 0) {
        this.drafts.push(...this.items.splice(i, 1));
        this.geo.delete(editId);
        this.touch();
      }
    }
    this.group = 'g' + uid();
    this.onDrafts = onDrafts;
    this.active = true;
    this.reader.selecting = true;
    this.reader.root.classList.add('hl-sel');
  }

  stopSelecting() {
    this._cancelDrag();
    this.active = false;
    this.reader.selecting = false;
    this.reader.root.classList.remove('hl-sel');
  }

  /** Цвет, непрозрачность и положение меняются у всего, что выделено в этом сеансе, сразу. */
  setStyle(patch) {
    Object.assign(this.style, patch);
    this._dirty = true;
    for (const d of this.drafts) Object.assign(d, { color: this.style.color, alpha: this.style.alpha, mode: this.style.mode });
    this.touch();
  }

  setTool(tool) {
    this._cancelDrag();
    this.tool = tool;
  }

  // «отменить»: перед каждым мазком и каждым стиранием запоминаем всё состояние выделений книги
  snap() {
    return { items: structuredClone(this.items), drafts: structuredClone(this.drafts) };
  }

  _restore(sn) {
    this.items.splice(0, this.items.length, ...structuredClone(sn.items));
    this.drafts = structuredClone(sn.drafts);
    this.geo.clear();
    this.touch();
  }

  _push(sn) {
    this.stack.push(sn);
    if (this.stack.length > 30) this.stack.shift();
  }

  canUndo() {
    return this.stack.length > 0;
  }

  undo() {
    this._cancelDrag();
    const sn = this.stack.pop();
    if (!sn) return;
    this._restore(sn);
    this.onDrafts?.();
  }

  cancel() {
    this._cancelDrag();
    if (this.start) this._restore(this.start); // возвращаем и то, что стёрли ластиком
    this.stopSelecting();
    this.drafts = [];
    this.stack = [];
    this.touch();
  }

  /** Подтвердить: новые выделения попадают в книгу, стёртое остаётся стёртым. */
  commit() {
    this._cancelDrag();
    const changed = this.stack.length > 0 || !!this._editId || (this._dirty && this.drafts.length > 0);
    const ok = this.drafts.filter((d) => this._valid(d));
    for (const d of ok) this.items.push(d);
    this.drafts = [];
    this._coalesce(); // обычно уже склеено во время рисования; здесь — страховка
    // у новых мазков и у кусков, оставшихся после стирания, пересчитываем выдержку для списка
    const chs = this._chs();
    for (const it of this.items) if (chs.includes(it.ch) && (!this._startIds.has(it.id) || ok.includes(it) || it._m)) this._meta(it);
    for (const it of this.items) delete it._m;
    this.drafts = [];
    this.stack = [];
    this.stopSelecting();
    this.touch();
    return { added: ok.length, changed };
  }

  /**
   * Склеивает выделения одного вида (цвет, прозрачность, положение), которые перекрываются или стоят вплотную:
   * получается одно итоговое выделение, а не мазок за мазком. Делается сразу после мазка, а не по «готово», поэтому
   * форма краёв не меняется при сохранении: левый конец берётся у первого мазка, правый — у последнего, вместе с их формой.
   * Если среди склеиваемых есть черновик, итог остаётся черновиком (его можно перекрасить, пока не нажата «готово»).
   */
  _coalesce() {
    for (const ch of this._chs()) {
      const blocks = this._blocksOf(ch) || [];
      const pool = [...this.items.filter((i) => i.ch === ch && this._valid(i)).map((it) => ({ it, draft: false })), ...this.drafts.filter((i) => i.ch === ch && this._valid(i)).map((it) => ({ it, draft: true }))];
      pool.sort((x, y) => cmp(x.it.s, y.it.s) || cmp(x.it.e, y.it.e));
      const blank = (a, b) => {
        if (cmp(b.s, a.e) <= 0) return true;
        const tx = (n) => noShy(blocks[n]?.textContent || '');
        if (a.e.b === b.s.b) return tx(a.e.b).slice(a.e.o, b.s.o).trim() === '';
        if (b.s.b === a.e.b + 1) return !tx(a.e.b).slice(a.e.o).trim() && !tx(b.s.b).slice(0, b.s.o).trim();
        return false;
      };
      const last = new Map();
      const out = [];
      let merged = false;
      for (const x of pool) {
        const key = `${x.it.color}|${x.it.alpha}|${x.it.mode}`;
        const prev = last.get(key);
        if (prev && blank(prev.it, x.it)) {
          if (cmp(x.it.e, prev.it.e) > 0) {
            prev.it.e = { ...x.it.e };
            prev.it.cutR = x.it.cutR;
            prev.it.sr = x.it.sr ?? x.it.seed;
          }
          prev.it.sl ??= prev.it.seed;
          prev.draft ||= x.draft;
          prev.it._m = true;
          merged = true;
          this.geo.delete(prev.it.id);
          continue;
        }
        out.push(x);
        last.set(key, x);
      }
      if (!merged) continue;
      const keep = new Set(out.map((x) => x.it));
      const gone = (i) => i.ch === ch && this._valid(i) && !keep.has(i);
      const inItems = new Set(out.filter((x) => !x.draft).map((x) => x.it));
      this.items.splice(0, this.items.length, ...this.items.filter((i) => !(i.ch === ch && this._valid(i))), ...inItems);
      this.drafts = this.drafts.filter((i) => !(i.ch === ch && this._valid(i))).concat(out.filter((x) => x.draft).map((x) => x.it));
      void gone;
    }
    this.touch();
  }

  /** Вычитает диапазон [a, b) из выделений текущей главы; уцелевшие куски получают устойчивые id и вид концов. */
  _subtract(list, a, b, ch = this.reader.ch) {
    const out = [];
    let changed = false;
    for (const it of list) {
      if (it.ch !== ch || !this._valid(it) || cmp(it.e, a) <= 0 || cmp(it.s, b) >= 0) {
        out.push(it);
        continue;
      }
      changed = true;
      if (cmp(it.s, a) < 0) {
        out.push({ ...it, id: `${it.id}~l${a.b}.${a.o}`, e: { ...a }, cutR: true, seed: (it.seed ^ Math.imul(a.o + 1, 0x85ebca6b)) >>> 0, sl: it.sl ?? it.seed, sr: (it.seed ^ Math.imul(a.o + 3, 0x27d4eb2f)) >>> 0 });
      }
      if (cmp(it.e, b) > 0) {
        out.push({ ...it, id: `${it.id}~r${b.b}.${b.o}`, s: { ...b }, cutL: true, seed: (it.seed ^ Math.imul(b.o + 7, 0xc2b2ae35)) >>> 0, sl: (it.seed ^ Math.imul(b.o + 5, 0x165667b1)) >>> 0, sr: it.sr ?? it.seed });
      }
    }
    return { list: out, changed };
  }

  _valid(d) {
    return !!(d.s && d.e && cmp(d.s, d.e) < 0);
  }

  /** Для списка выделений: выдержка, глава, примерное место в книге. */
  _meta(it) {
    const r = this.reader;
    let text = '';
    const blocks = this._blocksOf(it.ch) || r.blocks;
    const a = pointAt(blocks[it.s.b], it.s.o, false);
    const b = pointAt(blocks[it.e.b], it.e.o, true);
    if (a && b) {
      const rg = document.createRange();
      rg.setStart(a.node, a.off);
      rg.setEnd(b.node, b.off);
      text = noShy(rg.toString()).replace(/\s+/g, ' ').trim();
    }
    it.text = text.length > 240 ? text.slice(0, 240).trimEnd() + '…' : text;
    it.title = r.book.titleFor(it.ch);
    const len = r.book.chapters[it.ch].len;
    const frac = blocks.length ? it.s.b / blocks.length : 0;
    it.percent = clamp((r.cum[it.ch] + len * frac) / r.total, 0, 1);
    it.ts = Date.now();
  }

  // --------------------------------------------------------------------- ввод --
  _bindInput() {
    const st = this.reader.stage;
    st.addEventListener('pointerdown', (e) => this._down(e));
    st.addEventListener('pointermove', (e) => this._move(e));
    st.addEventListener('pointerup', (e) => this._up(e));
    st.addEventListener('pointercancel', (e) => this._up(e));
    for (const t of ['contextmenu', 'selectstart', 'dragstart']) {
      st.addEventListener(t, (e) => {
        if (this.active) e.preventDefault();
      });
    }
  }

  _down(e) {
    if (!this.active || this.drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const c = this._caret(e.clientX, e.clientY);
    if (!c) return;
    e.preventDefault();
    try {
      this.reader.stage.setPointerCapture(e.pointerId);
    } catch {
      /* не страшно */
    }
    if (this.tool === 'erase') {
      const base = this.snap();
      this._push(base);
      this.drag = { id: e.pointerId, a: c, f: c, x: e.clientX, y: e.clientY, d: null, erase: true, base, changed: false, raf: 0, turn: 0, dir: 0, scrolling: false };
      this._apply();
      return;
    }
    this._push(this.snap());
    const d = {
      id: uid(),
      g: this.group,
      ch: this.reader.ch + (c.t ? 1 : 0),
      s: null,
      e: null,
      color: this.style.color,
      alpha: this.style.alpha,
      mode: this.style.mode,
      seed: (Math.random() * 4294967296) >>> 0,
      sl: (Math.random() * 4294967296) >>> 0,
      sr: (Math.random() * 4294967296) >>> 0,
    };
    this.drafts.push(d);
    this.drag = { id: e.pointerId, a: c, f: c, x: e.clientX, y: e.clientY, d, raf: 0, turn: 0, dir: 0, scrolling: false };
    this._apply();
  }

  _move(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    e.preventDefault();
    d.x = e.clientX;
    d.y = e.clientY;
    this._edgeCheck();
    if (!d.raf) {
      d.raf = requestAnimationFrame(() => {
        d.raf = 0;
        this._follow();
      });
    }
  }

  _up(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this._follow();
    const draft = d.d;
    this._cancelDrag();
    try {
      this.reader.stage.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (d.erase) {
      if (!d.changed) this.stack.pop(); // ничего не стёрто — отменять нечего
    } else if (!this._valid(draft)) {
      this.stack.pop();
      const i = this.drafts.indexOf(draft);
      if (i >= 0) this.drafts.splice(i, 1);
      this.geo.delete(draft.id);
      this.touch();
    } else if (!d.erase) this._coalesce(); // склеиваем сразу: форма не изменится при «готово»
    this.onDrafts?.();
  }

  _cancelDrag() {
    const d = this.drag;
    if (!d) return;
    clearTimeout(d.turn);
    cancelAnimationFrame(d.raf);
    this.drag = null;
  }

  /** Конец выделения следует за пальцем. */
  _follow() {
    const d = this.drag;
    if (!d) return;
    const c = this._caret(d.x, d.y);
    if (c && !!c.t === !!d.a.t && (c.b !== d.f.b || c.o !== d.f.o)) { // мазок не переходит из главы в главу
      d.f = c;
      this._apply();
    }
  }

  _apply() {
    const d = this.drag;
    const A = this._word(d.a);
    const F = this._word(d.f);
    if (d.erase) {
      // ластик: от состояния до начала жеста отнимаем всё, что накрыто пальцем (видно сразу; можно «вернуть», отведя палец)
      const [s, e] = cmp(A.s, F.s) <= 0 ? [A.s, F.e] : [F.s, A.e];
      const sub = cmp(s, e) < 0;
      const ech = this.reader.ch + (d.a.t ? 1 : 0);
      const r1 = sub ? this._subtract(d.base.items, s, e, ech) : { list: d.base.items, changed: false };
      const r2 = sub ? this._subtract(d.base.drafts, s, e, ech) : { list: d.base.drafts, changed: false };
      this.items.splice(0, this.items.length, ...r1.list);
      this.drafts = r2.list;
      d.changed = r1.changed || r2.changed;
      this.geo.clear();
      this.touch();
      this.onDrafts?.();
      return;
    }
    // начало — слева в тексте независимо от того, в какую сторону вели палец
    if (cmp(A.s, F.s) <= 0) {
      d.d.s = A.s;
      d.d.e = F.e;
    } else {
      d.d.s = F.s;
      d.d.e = A.e;
    }
    this.geo.delete(d.d.id);
    this.touch();
    this.onDrafts?.();
  }

  /** Слово под точкой (границы — по пробелам); если «прилипание» выключено или это пустое место — сама точка. */
  _word(p) {
    if (!SNAP_WORDS) return { s: p, e: p };
    const text = noShy((this._blocksOf(this.reader.ch + (p.t ? 1 : 0)) || this.reader.blocks)[p.b]?.textContent || '');
    const n = text.length;
    const sp = (i) => /\s/.test(text[i]);
    let i = p.o;
    if (!(i < n && !sp(i))) {
      if (i > 0 && !sp(i - 1)) i -= 1;
      else {
        let j = i;
        while (j < n && sp(j)) j++;
        if (j < n) i = j;
        else {
          j = i;
          while (j > 0 && sp(j - 1)) j--;
          if (j > 0) i = j - 1;
          else return { s: p, e: p };
        }
      }
    }
    let a = i;
    while (a > 0 && !sp(a - 1)) a--;
    let b = i + 1;
    while (b < n && !sp(b)) b++;
    return { s: { b: p.b, o: a }, e: { b: p.b, o: b } };
  }

  /** Позиция в тексте под точкой экрана: { b, o } — блок и смещение. */
  _caret(x, y) {
    const r = this.reader;
    const vr = r.viewport.getBoundingClientRect();
    const cx = clamp(x, vr.left + 1, vr.right - 1);
    const cy = clamp(y, vr.top + 1, vr.bottom - 1);
    r.root.classList.add('probing'); // панели меню не должны перехватывать точку
    try {
      for (const [dx, dy] of PROBES) {
        const rg = caretRangeAt(cx + dx, clamp(cy + dy, vr.top + 1, vr.bottom - 1));
        const t = rg && this._anchor(rg);
        if (t) return t;
      }
    } finally {
      r.root.classList.remove('probing');
    }
    return null;
  }

  _anchor(rg) {
    const flow = this.reader.flow;
    let node = rg.startContainer;
    let off = rg.startOffset;
    if (!flow.contains(node)) return null;
    if (node.nodeType !== 3) {
      const kid = node.childNodes[off];
      const ref = kid || node.lastChild;
      if (!ref) return null;
      let t = null;
      if (ref.nodeType === 3) t = ref;
      else {
        const w = document.createTreeWalker(ref, NodeFilter.SHOW_TEXT);
        for (let x = w.nextNode(); x; x = w.nextNode()) {
          if (!x.nodeValue.trim()) continue;
          t = x;
          if (kid) break;
        }
      }
      if (!t) return null;
      node = t;
      off = kid ? 0 : t.nodeValue.length;
    }
    const block = node.parentElement?.closest('[data-b]');
    if (!block || !flow.contains(block)) return null;
    return { b: Number(block.dataset.b), o: textOffsetIn(block, node, off), t: !!block.closest('.tail') };
  }

  // ---------------------------------------------- листание во время выделения --
  /** Куда тянут палец: -1/+1 — к краю (страница назад/вперёд; в прокрутке — скорость), 0 — не у края. */
  _edgeDir() {
    const r = this.reader;
    const d = this.drag;
    const sr = r.stage.getBoundingClientRect();
    const vr = r.viewport.getBoundingClientRect();
    if (r.s.mode === 'scroll') {
      const bar = r.root.querySelector('#bottombar');
      const bottom = Math.min(vr.bottom, bar ? bar.getBoundingClientRect().top : vr.bottom) - 28;
      const top = vr.top + 28;
      if (d.y < top) return -clamp((top - d.y) / 28, 0.2, 1);
      if (d.y > bottom) return clamp((d.y - bottom) / 28, 0.2, 1);
      return 0;
    }
    // полоса у края — в поле за текстом, чтобы последнее слово строки можно было выделить без перелистывания
    const lx = Math.max(vr.left - 2, sr.left + 12);
    const rx = Math.min(vr.right + 2, sr.right - 12);
    return d.x <= lx ? -1 : d.x >= rx ? 1 : 0;
  }

  _edgeCheck() {
    const d = this.drag;
    d.dir = this._edgeDir();
    if (!d.dir) {
      clearTimeout(d.turn);
      d.turn = 0;
      return;
    }
    if (this.reader.s.mode === 'scroll') {
      if (!d.scrolling) {
        d.scrolling = true;
        this._scrollLoop();
      }
    } else if (!d.turn) d.turn = setTimeout(() => this._turn(), 450);
  }

  _turn() {
    const d = this.drag;
    if (!d) return;
    d.turn = 0;
    const dir = this._edgeDir();
    if (!dir) return;
    const r = this.reader;
    const p = r.page + dir;
    if (p >= 0 && p < r.pages) r.goPage(p, false);
    requestAnimationFrame(() => this._follow());
    d.turn = setTimeout(() => this._turn(), 650);
  }

  _scrollLoop() {
    const d = this.drag;
    if (!d) return;
    d.dir = this._edgeDir();
    if (!d.dir) {
      d.scrolling = false;
      return;
    }
    this.reader.viewport.scrollTop += d.dir * 14;
    this._follow();
    requestAnimationFrame(() => this._scrollLoop());
  }
}
