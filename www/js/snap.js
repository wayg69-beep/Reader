// Снимок страницы в canvas: рисуем слова по их реальным координатам из живой вёрстки (Range.getClientRects),
// поэтому текст совпадает с экранным, а стоимость не зависит от размера главы.
import { HL_PAD } from './highlight.js';
import { texInfo } from './textures.js';

const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'PRE', 'FIGURE']);
const WORD = /[^\s]+/g;

/** true — главу можно снять в canvas (нет списков, таблиц, линий и буквиц). */
export function canSnap(flow, dropcap) {
  return !dropcap && !flow.querySelector('li,table,hr');
}

function firstLeft(b, base) {
  const r = b.getClientRects()[0];
  return r ? r.left - base : -1e9;
}

function lastRight(b, base) {
  const rs = b.getClientRects();
  return rs.length ? rs[rs.length - 1].right - base : -1e9;
}

/** Блоки, которые попадают на страницу [x0,x1) (по координатам внутри потока). */
function blocksOnPage(blocks, base, x0, x1) {
  let lo = 0;
  let hi = blocks.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (firstLeft(blocks[m], base) < x0 - 0.5) lo = m + 1;
    else hi = m;
  }
  const start = lo;
  let a = start - 1;
  while (a >= 0 && lastRight(blocks[a], base) > x0 + 0.5) a--;
  const out = [];
  for (let i = a + 1; i < blocks.length; i++) {
    if (firstLeft(blocks[i], base) >= x1 - 0.5) break;
    out.push(blocks[i]);
  }
  return out;
}


// ---- ascent браузера для шрифта: меряем самим движком вёрстки, а не canvas (на устройствах метрики расходятся)
const ascCache = new Map();
function fontReady(font) {
  try {
    if (!document.fonts?.check) return true;
    if (document.fonts.check(font)) return true;
    document.fonts.load(font).catch(() => {});
    return false;
  } catch { return true; }
}
function domAscent(font, ls, lh, sample) {
  const key = font + '|' + ls + '|' + lh + '|' + sample;
  let a = ascCache.get(key);
  if (a != null) return a;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre;pointer-events:none';
  const sp = document.createElement('span');
  sp.style.cssText = `font:${font};letter-spacing:${ls};line-height:${lh || 'normal'}`;
  const tn = document.createTextNode(sample || 'Мgyй');
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  sp.append(tn, probe);
  host.append(sp);
  document.body.append(host);
  const rg = document.createRange();
  rg.selectNodeContents(tn);
  a = probe.getBoundingClientRect().bottom - rg.getBoundingClientRect().top;
  host.remove();
  if (!(a > 0)) a = null;
  // пока шрифт не догрузился, метрики берутся у запасного — такое значение запоминать нельзя
  if (a != null && fontReady(font)) ascCache.set(key, a);
  return a;
}

// ---- блоки с обводкой/тенью рисуем «настоящим» движком: SVG foreignObject с копией блока.
// Картинка готовится асинхронно; пока её нет, блок рисуется обычным способом (и снимок потом обновится).
const blockImgs = new Map();
let cssCache = { key: '', text: '' };
function pageCss(ver) {
  const key = ver + '|' + document.styleSheets.length;
  if (cssCache.key === key) return cssCache.text;
  let out = '';
  for (const sh of document.styleSheets) {
    try {
      for (const r of sh.cssRules) if (r.type !== 5) out += r.cssText + '\n';
    } catch {
      /* чужой лист */
    }
  }
  cssCache = { key, text: out };
  return out;
}

// Встроенные шрифты внутрь SVG-картинки: относительные адреса там не работают, поэтому кладём нужные начертания как data:-ссылки.
const FACE_DATA = new Map(); // url → data:-ссылка (или null, пока грузится)
let faceRules = null;
function allFaces() {
  if (faceRules) return faceRules;
  faceRules = [];
  for (const sh of document.styleSheets) {
    try {
      for (const r of sh.cssRules) {
        if (r.type !== 5) continue;
        const fam = r.style.getPropertyValue('font-family').replace(/["']/g, '').trim();
        const m = /url\(["']?([^"')]+)["']?\)/.exec(r.style.getPropertyValue('src'));
        if (m) faceRules.push({ fam, url: new URL(m[1], sh.href || location.href).href, rule: r });
      }
    } catch { /* чужой лист */ }
  }
  return faceRules;
}
/** '' — шрифт не встроенный; null — данные ещё грузятся (после загрузки будет перерисовка); иначе CSS с @font-face. */
function fontCssFor(famStr, reader, needItalic = true) {
  const names = new Set(famStr.split(',').map((x) => x.replace(/["']/g, '').trim()));
  const faces = allFaces().filter((f) => names.has(f.fam) && (needItalic || f.rule.style.getPropertyValue('font-style') !== 'italic'));
  if (!faces.length) return '';
  let pending = false;
  let out = '';
  for (const f of faces) {
    const d = FACE_DATA.get(f.url);
    if (d) {
      out += `@font-face{font-family:"${f.fam}";src:url(${d}) format("woff");font-weight:${f.rule.style.getPropertyValue('font-weight')};font-style:${f.rule.style.getPropertyValue('font-style') || 'normal'}}`;
    } else if (d === undefined) {
      FACE_DATA.set(f.url, null);
      fetch(f.url).then((r) => r.blob()).then((bl) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(bl); }))
        .then((u) => { FACE_DATA.set(f.url, u); reader?._blockReady?.(); }).catch(() => FACE_DATA.set(f.url, ''));
      pending = true;
    } else pending = true;
  }
  return pending ? null : out;
}

// Самокалибровка: на каждом устройстве движок может класть текст внутри SVG-картинки на другой пиксель, чем
// обычный (так рисуем основной текст, и он совпадает с живым). Рисуем пробную строку обоими способами и
// сравниваем построчно — получаем сдвиг в физических пикселях.
const dyCache = new Map();
function svgDy(font, ls, lh, dpr, fcss = '') {
  const key = [font, ls, lh, dpr, fcss ? 1 : 0].join('|');
  let pr = dyCache.get(key);
  if (pr) return pr;
  pr = new Promise((resolve) => {
    try {
      const sample = 'Мнgй Hxp';
      const asc = domAscent(font, ls, lh, sample);
      if (asc == null) return resolve(0);
      const w = 240;
      const h = 120;
      const css = `font:${font};letter-spacing:${ls};line-height:${lh || 'normal'};white-space:nowrap;position:absolute;left:10px;top:10px;color:#000;margin:0`;
      const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * dpr}" height="${h * dpr}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="${esc(css)}"><style>${fcss}</style>${sample}</div></foreignObject></svg>`;
      const img = new Image();
      img.onload = () => {
        try {
          const W = Math.round(w * dpr);
          const H = Math.round(h * dpr);
          const a = document.createElement('canvas');
          a.width = W; a.height = H;
          const ca = a.getContext('2d', { willReadFrequently: true });
          ca.drawImage(img, 0, 0, W, H);
          const b = document.createElement('canvas');
          b.width = W; b.height = H;
          const cb = b.getContext('2d', { willReadFrequently: true });
          cb.scale(dpr, dpr);
          cb.font = font;
          cb.letterSpacing = ls;
          cb.textBaseline = 'alphabetic';
          cb.fillStyle = '#000';
          cb.fillText(sample, 10, Math.round((10 + asc) * dpr) / dpr);
          const prof = (c) => {
            const d = c.getImageData(0, 0, W, H).data;
            const r = new Float64Array(H);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) r[y] += d[(y * W + x) * 4 + 3];
            return r;
          };
          const pa = prof(ca);
          const pb = prof(cb);
          let best = 0;
          let bestE = Infinity;
          for (let d = -6; d <= 6; d++) {
            let e = 0;
            for (let y = 8; y < H - 8; y++) { const df = pa[y + d] - pb[y]; e += df * df; }
            if (e < bestE) { bestE = e; best = d; }
          }
          // best>0: в SVG текст ниже на best пикселей; <0 — выше
          resolve(best);
        } catch { resolve(0); }
      };
      img.onerror = () => resolve(0);
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    } catch { resolve(0); }
  });
  dyCache.set(key, pr);
  if (!fontReady(font)) pr.then(() => dyCache.delete(key));
  return pr;
}

// text-decoration не наследуется, а «протягивается» сквозь вложенные теги: текст в <em> внутри <a> тоже подчёркнут.
// Поэтому ищем подчёркивание у всех предков (до текста книги), а не только у ближайшего элемента.
function decoOf(el, flow, cs0) {
  for (let e = el; e && e !== flow.parentElement; e = e.parentElement) {
    const cs = e === el ? cs0 : getComputedStyle(e);
    const l = cs.textDecorationLine || '';
    if (l.includes('underline')) return { ul: true, ulc: cs.textDecorationColor, uth: cs.textDecorationThickness, uoff: cs.textUnderlineOffset };
    if (l.includes('line-through')) return { ul: false, ulc: cs.textDecorationColor, lt: true };
    if (e === flow) break;
  }
  return { ul: false };
}

// Где движок на самом деле рисует подчёркивание: зависит от шрифта (его собственная «позиция подчёркивания») и от
// text-underline-offset. Формулой не угадать — рисуем пробную строку с подчёркиванием и смотрим, на какой строке пикселей оно лежит.
const ulCache = new Map();
export function ulMetrics(st, dpr, onReady) {
  const key = [st.font, st.ls, st.uth, st.uoff, dpr].join('|');
  const hit = ulCache.get(key);
  if (hit !== undefined) return hit && hit.v ? hit.v : null;
  const ent = { v: null };
  ulCache.set(key, ent);
  try {
    const sample = 'ММММ ММММ';
    const w = 300;
    const h = 140;
    const base = `font:${st.font};letter-spacing:${st.ls};line-height:normal;white-space:pre;position:absolute;left:10px;color:#000;margin:0`;
    const deco = `text-decoration:underline;text-decoration-thickness:${st.uth || 'auto'};text-underline-offset:${st.uoff || 'auto'}`;
    const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    // два одинаковых текста: без подчёркивания (по нему находим базовую линию — низ плоских «М») и с подчёркиванием
    const div = (top, extra) => `<div xmlns="http://www.w3.org/1999/xhtml" style="${esc(`${base};top:${top}px;${extra}`)}">${sample}</div>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * dpr}" height="${h * dpr}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${div(10, '')}${div(80, deco)}</foreignObject></svg>`;
    const img = new Image();
    img.onload = () => {
      try {
        const W = Math.round(w * dpr);
        const H = Math.round(h * dpr);
        const cv = document.createElement('canvas');
        cv.width = W;
        cv.height = H;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0, W, H);
        const d = cx.getImageData(0, 0, W, H).data;
        const cov = new Float64Array(H);
        for (let y = 0; y < H; y++) {
          let n = 0;
          for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 128) n++;
          cov[y] = n;
        }
        const half = Math.round(70 * dpr);
        // базовая линия первого текста: последняя строка пикселей с чернилами в его области
        let lastInk = -1;
        let xmin = W;
        let xmax = -1;
        for (let y = 0; y < half; y++) {
          if (cov[y] > 0) lastInk = y;
          for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 128) { if (x < xmin) xmin = x; if (x > xmax) xmax = x; }
        }
        if (lastInk < 0 || xmax < xmin) return;
        const widest = xmax - xmin + 1; // ширина текста: подчёркивание закрашивает её почти целиком, буквы — нет
        const baseRow = lastInk + 1; // первая строка ниже букв
        // второй текст стоит на 70px ниже: его базовая линия — baseRow + 70*dpr; подчёркивание — строки с почти полной шириной
        const shift = Math.round(70 * dpr);
        const rows = [];
        for (let y = half + baseRow - 1; y < H; y++) if (cov[y] >= widest * 0.9) rows.push(y);
        const second = baseRow + shift;
        const first = rows.find((y) => y >= second - 2);
        if (first == null) return;
        let n = 1;
        while (rows.includes(first + n)) n++;
        ent.v = { off: (first - second) / dpr, th: n / dpr };
        onReady?.();
      } catch { /* останется формула */ }
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  } catch { /* останется формула */ }
  return null;
}

const strokeOf = (cs) => parseFloat(cs.getPropertyValue('--ow')) || parseFloat(cs.webkitTextStrokeWidth) || 0;
function hasFx(cs) {
  return strokeOf(cs) > 0 || !!cs.getPropertyValue('--shc') || (cs.textShadow && cs.textShadow !== 'none');
}

function blockImage(reader, block, rect, dpr, fx, fy) {
  const famStr = getComputedStyle(block).fontFamily;
  if (/UF /.test(famStr)) return null; // пользовательский шрифт в SVG не доедет
  const bcs = getComputedStyle(block);
  const fcss = fontCssFor(famStr, reader, bcs.fontStyle === 'italic' || !!block.querySelector('i,em,cite,var,dfn,address'));
  if (fcss === null) return null; // шрифт ещё готовится для SVG — пока рисуем обычным способом, потом перерисуем
  const key = [reader._styleVer || 0, dpr, Math.round(rect.width), Math.round(rect.height), Math.round(fx * 1000), Math.round(fy * 1000), block.outerHTML].join('|');
  const ent = blockImgs.get(key);
  if (ent) return ent.img || null;
  const e = { img: null };
  blockImgs.set(key, e);
  if (blockImgs.size > 80) blockImgs.delete(blockImgs.keys().next().value);
  try {
    const cs = getComputedStyle(block);
    const sw = strokeOf(cs);
    const pad = Math.ceil(Math.max(24, sw + 40));
    const W = Math.ceil(rect.width);
    const Hh = Math.ceil(rect.height);
    const root = reader.root.cloneNode(false);
    root.removeAttribute('hidden');
    root.style.cssText += `;position:relative;inset:auto;left:0;top:0;width:${W + pad * 2}px;height:${Hh + pad * 2}px;overflow:hidden;background:transparent;display:block`;
    const chain = [];
    for (let el = block.parentElement; el; el = el.parentElement) {
      chain.unshift(el);
      if (el === reader.flow) break;
    }
    let parent = root;
    const css = document.createElement('style');
    css.textContent = pageCss(reader._styleVer || 0) + fcss;
    root.append(css);
    for (const el of chain) {
      const c = el.cloneNode(false);
      c.style.cssText += ';display:contents';
      parent.append(c);
      parent = c;
    }
    const bc = block.cloneNode(true);
    bc.style.cssText += `;position:absolute;left:${pad + fx}px;top:${pad + fy}px;width:${rect.width}px;box-sizing:border-box;margin:0`;
    parent.append(bc);
    const xhtml = new XMLSerializer().serializeToString(root);
    const w = W + pad * 2;
    const h = Hh + pad * 2;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * dpr}" height="${h * dpr}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${xhtml}</foreignObject></svg>`;
    const img = new Image();
    img.onload = async () => {
      e.dy = await svgDy(`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing, cs.lineHeight, dpr, fcss);
      window.__svgDy = e.dy;
      e.img = img;
      e.pad = pad;
      reader._blockReady?.();
    };
    img.onerror = () => {
      e.img = null;
      e.bad = true;
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  } catch (err) {
    console.warn('blockImage', err);
  }
  return null;
}

const TEX = new Map();
/** Загрузка плитки: kind map — как есть; add — только светлые участки карты; sub — только тёмные. */
export function texLoad(id, mode, cb) {
  const info = texInfo(id);
  if (!info) return { ok: false, cbs: [], none: true };
  const kind = mode === 'add' || mode === 'sub' ? mode : 'map';
  const key = info[1] + '|' + kind;
  let e = TEX.get(key);
  if (!e) {
    e = { img: null, ok: false, url: '', cbs: [] };
    TEX.set(key, e);
    const img = new Image();
    img.onload = async () => {
      try { await img.decode?.(); } catch (_) { /* ок */ }
      let src = img;
      if (kind !== 'map') {
        const cv = document.createElement('canvas');
        cv.width = img.width; cv.height = img.height;
        const c = cv.getContext('2d');
        c.drawImage(img, 0, 0);
        const d = c.getImageData(0, 0, cv.width, cv.height), a = d.data;
        for (let i = 0; i < a.length; i += 4) {
          const g = a[i] - 128;
          const v = kind === 'add' ? Math.min(255, Math.max(0, g) * 2.2) : 255 - Math.min(255, Math.max(0, -g) * 2.2);
          a[i] = a[i + 1] = a[i + 2] = v;
        }
        c.putImageData(d, 0, 0);
        src = cv;
      }
      e.img = src;
      const done = () => { e.ok = true; e.cbs.splice(0).forEach((f) => f()); };
      if (src instanceof HTMLCanvasElement) src.toBlob((bl) => { e.url = URL.createObjectURL(bl); done(); }, 'image/png');
      else { e.url = img.src; done(); }
    };
    img.src = `textures/${info[1]}.jpg`;
  }
  if (e.ok) cb?.(); else if (cb) e.cbs.push(cb);
  return e;
}
export function texBlend(st, bgCss) {
  if (st.texMode === 'add') return 'screen';
  if (st.texMode === 'sub') return 'multiply';
  return 'hard-light';
}
export function texSize(st, img) {
  return (img.width / (window.devicePixelRatio || 1)) * (st.texScale || 100) / 100;
}
/** Текстура + цвет фона заранее «запекаются» в одну плитку нужного размера в пикселях экрана: потом это обычная картинка без режимов наложения. */
export function texBake(st, e, base) {
  const dpr = window.devicePixelRatio || 1;
  const css = texSize(st, e.img);
  const dev = Math.min(2048, Math.max(64, Math.round(css * dpr)));
  const cv = document.createElement('canvas');
  cv.width = cv.height = dev;
  const c = cv.getContext('2d');
  c.fillStyle = base;
  c.fillRect(0, 0, dev, dev);
  const pat = c.createPattern(e.img, 'repeat'); // repeat даёт бесшовный стык на границе плитки при масштабировании
  pat.setTransform(new DOMMatrix().scale(dev / e.img.width));
  c.globalAlpha = Math.max(0, Math.min(100, st.texAlpha ?? 100)) / 100;
  const bm = texBlend(st, base);
  if (bm !== 'normal') c.globalCompositeOperation = bm;
  c.fillStyle = pat;
  c.fillRect(0, 0, dev, dev);
  return { cv, css };
}

function texFill(ctx, reader, sr, SW, SH, bgCss, over = false) {
  const st = reader.s;
  if (!st || !st.texture || st.texture === 'none') return;
  if (!!st.texOver !== over) return; // texOver: текстура ложится поверх текста, а не под него
  if (over) return; // поверх текста текстуру накладывает шейдер листания (curl.js) — в снимок она не рисуется, холст остаётся быстрым
  if (!over) {
    // быстрый путь: готовая запечённая плитка (обычная заливка узором без режимов наложения)
    const t = reader._texBaked;
    if (!t || t.key !== reader._texKey) return;
    const rr0 = reader.root.getBoundingClientRect();
    // фон с текстурой одного размера нужен каждому снимку — собираем его один раз, дальше это одна быстрая заливка картинкой
    const d = ctx.getTransform().a || 1;
    const bk = [t.key, SW, SH, d, Math.round((rr0.left - sr.left) * 100), Math.round((rr0.top - sr.top) * 100)].join('|');
    let bg = reader._bgSnap;
    if (!bg || bg.key !== bk) {
      const c2 = document.createElement('canvas');
      c2.width = Math.max(1, Math.round(SW * d));
      c2.height = Math.max(1, Math.round(SH * d));
      const x2 = c2.getContext('2d', { alpha: false });
      x2.scale(d, d);
      const pt = x2.createPattern(t.cv, 'repeat');
      pt.setTransform(new DOMMatrix().translate(rr0.left - sr.left, rr0.top - sr.top).scale(t.css / t.cv.width));
      x2.fillStyle = pt;
      x2.fillRect(0, 0, SW, SH);
      bg = reader._bgSnap = { key: bk, cv: c2 };
    }
    ctx.drawImage(bg.cv, 0, 0, SW, SH);
    return;
  }
  const e = texLoad(st.texture, st.texMode);
  if (!e.ok || e.none) return;
  const rr = over ? sr : reader.root.getBoundingClientRect();
  const sz = texSize(st, e.img);
  const pat = ctx.createPattern(e.img, 'repeat');
  pat.setTransform(new DOMMatrix().translate(rr.left - sr.left, rr.top - sr.top).scale(sz / e.img.width));
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(100, st.texAlpha ?? 100)) / 100;
  const bm = texBlend(st, bgCss);
  if (bm !== 'normal') ctx.globalCompositeOperation = bm;
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, SW, SH);
  ctx.restore();
}

export function snapPage(reader, page, dpr) {
  const { flow, pw, H, step } = reader;
  // снимок всего экрана читалки: поля, текст и строка статуса — как «страница» в AlReader
  const sr = reader.stage.getBoundingClientRect();
  const vr = reader.viewport.getBoundingClientRect();
  const SW = sr.width;
  const SH = sr.height;
  const P = [];
  let pt = performance.now();
  const mark = (n) => { const t = performance.now(); P.push(`${n} ${(t - pt).toFixed(0)}`); pt = t; };
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(SW * dpr));
  cv.height = Math.max(1, Math.round(SH * dpr));
  const ctx = cv.getContext('2d', { alpha: false });
  ctx.scale(dpr, dpr);
  const bgCss = getComputedStyle(reader.root).backgroundColor || '#fff';
  ctx.fillStyle = bgCss;
  ctx.fillRect(0, 0, SW, SH);
  texFill(ctx, reader, sr, SW, SH, bgCss);
  mark('фон+текстура');
  ctx.textBaseline = 'alphabetic';

  const fr = flow.getBoundingClientRect();
  const off = page * step;
  // перевод координат экрана в координаты холста
  let tx = vr.left - sr.left - fr.left - off;
  const ty = -sr.top;
  const x0 = off;
  const x1 = off + pw;
  const list = blocksOnPage(reader.sblocks || reader.blocks, fr.left, x0, x1);

  const range = document.createRange();
  const seen = new Set(); // текстовый узел не рисуем дважды (вложенные блоки)
  const styles = new Map();
  const ascents = new Map();
  const styleOf = (el) => {
    let st = styles.get(el);
    if (st) return st;
    const cs = getComputedStyle(el);
    let op = 1;
    for (let e = el; e && e !== flow; e = e.parentElement) {
      const v = parseFloat(getComputedStyle(e).opacity);
      if (!Number.isNaN(v)) op *= v;
    }
    const sw = strokeOf(cs);
    let shadow = null;
    if (cs.getPropertyValue('--shc')) {
      shadow = { c: cs.getPropertyValue('--shc').trim(), x: parseFloat(cs.getPropertyValue('--shx')) || 0, y: parseFloat(cs.getPropertyValue('--shy')) || 0, b: parseFloat(cs.getPropertyValue('--shb')) || 0 };
    } else if (cs.textShadow && cs.textShadow !== 'none') {
      const m = /^(.*?)\s+(-?[\d.]+)px\s+(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/.exec(cs.textShadow);
      if (m) shadow = { c: m[1], x: +m[2], y: +m[3], b: +(m[4] || 0) };
    }
    st = {
      font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
      color: cs.color,
      ls: cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing,
      op,
      sw,
      sc: cs.getPropertyValue('--oc').trim() || cs.webkitTextStrokeColor,
      shadow,
      ...decoOf(el, flow, cs),
      lh: cs.lineHeight,
      size: parseFloat(cs.fontSize) || 16,
    };
    styles.set(el, st);
    return st;
  };
  // «образец» текста для замера: набор шрифтов (основной/запасной) зависит от букв, а запасные шрифты
  // меняют высоту фрагмента — поэтому меряем на том же классе символов и с той же высотой строки
  const sampleOf = (w) =>
    (/[\u0400-\u04FF]/.test(w) ? 'Мgyй' : /[A-Za-z]/.test(w) ? 'Mgyx' : /[0-9]/.test(w) ? '0123' : '.,—«»') + '';
  const ascentOf = (st, word) => {
    const sample = sampleOf(word || '');
    const key = st.font + '|' + st.ls + '|' + st.lh + '|' + sample;
    let a = ascents.get(key);
    if (a == null) {
      a = domAscent(st.font, st.ls, st.lh, sample);
      if (a == null) {
        ctx.font = st.font;
        const m = ctx.measureText('Mgy');
        a = m.fontBoundingBoxAscent ?? st.size * 0.9;
      }
      ascents.set(key, a);
    }
    return a;
  };

  const put = (st, str, rect) => {
    if (!str) return;
    const x = rect.left + tx;
    // базовую линию — на целый физический пиксель, как делает движок при отрисовке текста
    // базовая линия — на целый физический пиксель (так текст на устройстве и ложится)
    const base = Math.round((rect.top + ty + ascentOf(st, str)) * dpr) / dpr;
    ctx.font = st.font;
    ctx.letterSpacing = st.ls;
    ctx.globalAlpha = st.op;
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 4;
    if (st.shadow) {
      // как в CSS: тень общая для букв и обводки и лежит под ними. Рисуем форму далеко за холстом,
      // а тень смещаем обратно — виден только размытый контур, без самой формы.
      const OFF = 20000;
      const asc = ascentOf(st, str);
      const pad = st.sw + 2;
      const tw = Math.ceil(rect.width + st.size * 0.4 + pad * 2);
      const th = Math.ceil(rect.height + pad * 2);
      // форма «буквы + обводка» одним слоем, чтобы тень не накладывалась дважды
      const tc = document.createElement('canvas');
      tc.width = Math.ceil(tw * dpr);
      tc.height = Math.ceil(th * dpr);
      const t2 = tc.getContext('2d');
      t2.scale(dpr, dpr);
      t2.font = st.font;
      t2.letterSpacing = st.ls;
      t2.textBaseline = 'alphabetic';
      t2.lineJoin = 'miter';
      t2.miterLimit = 4;
      t2.fillStyle = '#000';
      t2.strokeStyle = '#000';
      t2.lineWidth = st.sw;
      if (st.sw > 0) t2.strokeText(str, pad, pad + asc);
      t2.fillText(str, pad, pad + asc);
      ctx.save();
      ctx.shadowColor = st.shadow.c;
      ctx.shadowOffsetX = (st.shadow.x + OFF) * dpr;
      ctx.shadowOffsetY = st.shadow.y * dpr;
      ctx.shadowBlur = st.shadow.b * dpr;
      ctx.drawImage(tc, x - pad - OFF, base - asc - pad, tw, th);
      ctx.restore();
    }
    if (st.sw > 0) {
      ctx.lineWidth = st.sw;
      ctx.strokeStyle = st.sc;
      ctx.strokeText(str, x, base);
    }
    ctx.fillStyle = st.color;
    ctx.fillText(str, x, base);
    if (st.ul || st.lt) {
      // у слова, перенесённого на следующую строку, прямоугольник — только первой буквы: ширину берём по тексту куска
      const lw = Math.max(rect.width, ctx.measureText(str).width);
      ctx.fillStyle = st.ulc || st.color;
      if (st.ul) {
        // положение и толщину берём из пробной отрисовки; линия — по целым физическим пикселям, как рисует движок
        const m = ulMetrics(st, dpr, () => reader._blockReady?.());
        const off = m ? m.off : Math.max(1.5, st.size * 0.1);
        const th = m ? m.th : 1;
        ctx.fillRect(x, Math.round((base + off) * dpr) / dpr, lw, th);
      } else ctx.fillRect(x, base - st.size * 0.3, lw, 1);
    }
    ctx.globalAlpha = 1;
  };

  let all = false; // true — рисуем всё (строка статуса)
  const onPage = (r) => all || (r.right - fr.left > x0 && r.left - fr.left < x1);

  const drawWord = (node, st, at, word) => {
    range.setStart(node, at);
    range.setEnd(node, at + word.length);
    const rs = range.getClientRects();
    if (!rs.length) return;
    if (rs.length === 1) {
      if (onPage(rs[0])) put(st, word.replace(/­/g, ''), rs[0]);
      return;
    }
    // слово, перенесённое с дефисом, — по строкам. У символа в начале строки Chrome отдаёт ещё и прямоугольник
    // дефиса на прошлой строке, поэтому берём последний прямоугольник.
    let from = 0;
    let startRect = null;
    let lastTop = null;
    const flush = (to, hyphen) => {
      if (to <= from || !startRect) return;
      if (onPage(startRect)) {
        let str = word.slice(from, to);
        const soft = str.endsWith('\u00ad');
        str = str.replace(/\u00ad/g, '');
        put(st, hyphen || soft ? str + (str.endsWith('-') ? '' : '-') : str, startRect);
      }
    };
    for (let i = 0; i < word.length; i++) {
      range.setStart(node, at + i);
      range.setEnd(node, at + i + 1);
      const cr = range.getClientRects();
      const r = cr[cr.length - 1];
      if (!r || (word[i] === '\u00ad' && r.width < 0.5 && i < word.length - 1)) continue;
      if (lastTop != null && Math.abs(r.top - lastTop) > 2) {
        // дефис на конце строки есть, только если Chrome отдал для этого символа ещё и прямоугольник дефиса (cr.length > 1);
        // после «/» или при переносе длинной ссылки по символам дефиса нет
        flush(i, cr.length > 1);
        from = i;
        startRect = r;
      }
      if (!startRect) startRect = r;
      lastTop = r.top;
    }
    flush(word.length, false);
  };

  // выделения маркером: «под текстом» — до букв, «над текстом» — после; координаты — те же, что у текста.
  // Область чуть шире текстовой, чтобы неровные концы мазков выходили в поля
  const hl = reader.hl && reader.hl.hasAny() ? reader.hl : null;
  const hlDx = -off + (vr.left - sr.left);
  const hlDy = fr.top - sr.top;
  const drawHl = (mode) => {
    if (!hl) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(vr.left - sr.left - HL_PAD, vr.top - sr.top - HL_PAD, pw + 2 * HL_PAD, H + 2 * HL_PAD);
    ctx.clip();
    hl.drawInto(ctx, mode, hlDx, hlDy, SW, SH, undefined, true);
    ctx.restore();
  };
  mark('подготовка');
  drawHl('under');
  mark('выделения-под');
  ctx.save();
  ctx.beginPath();
  ctx.rect(vr.left - sr.left, vr.top - sr.top, pw, H);
  ctx.clip();
  for (const b of list) {
    let drawn = false;
    if (!all && hasFx(getComputedStyle(b)) && !b.querySelector('img,p,h1,h2,h3,h4,h5,h6,li,figure,pre,div')) {
      const rr = b.getClientRects();
      if (rr.length === 1 && onPage(rr[0])) {
        // картинку кладём на целый физический пиксель, а дробную часть положения переносим внутрь неё —
        // тогда текст в ней ложится на те же пиксели, что и живой
        const ax = rr[0].left + tx;
        const ay = rr[0].top + ty;
        const x0 = Math.floor(ax * dpr) / dpr;
        const y0 = Math.floor(ay * dpr) / dpr;
        const img = blockImage(reader, b, rr[0], dpr, ax - x0, ay - y0);
        if (!img) cv._fb = true; // заголовок пока нарисован запасным способом — снимок надо пересобрать, когда картинка будет готова
        if (img) {
          const ent = [...blockImgs.values()].find((v) => v.img === img);
          const pad = ent?.pad ?? 24;
          ctx.drawImage(img, x0 - pad, y0 - pad - (ent?.dy || 0) / dpr, Math.ceil(rr[0].width) + pad * 2, Math.ceil(rr[0].height) + pad * 2);
          drawn = true;
        }
      }
    }
    if (drawn) continue;
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) =>
        n.nodeType === 1 ? (n !== b && BLOCKS.has(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT,
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue;
      if (!text || !text.trim() || seen.has(n)) continue;
      seen.add(n);
      // быстрый отсев: весь текстовый узел вне страницы
      range.selectNodeContents(n);
      const rects = range.getClientRects();
      let hit = false;
      for (const r of rects) if (onPage(r)) hit = true;
      if (!hit) continue;
      const st = styleOf(n.parentElement);
      WORD.lastIndex = 0;
      let m;
      while ((m = WORD.exec(text))) drawWord(n, st, m.index, m[0]);
    }
    for (const img of b.querySelectorAll('img')) {
      if (!img.complete || !img.naturalWidth) continue;
      const r = img.getBoundingClientRect();
      if (!onPage(r)) continue;
      const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      const w = img.naturalWidth * k;
      const h = img.naturalHeight * k;
      ctx.drawImage(img, r.left + tx + (r.width - w) / 2, r.top + ty + (r.height - h) / 2, w, h);
    }
  }
  ctx.restore();
  mark('текст+блоки');
  drawHl('over');
  mark('выделения-над');
  const dd = reader.dd && reader.dd.hasAny() ? reader.dd : null;
  if (dd) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(vr.left - sr.left - HL_PAD, vr.top - sr.top - HL_PAD, pw + 2 * HL_PAD, H + 2 * HL_PAD);
    ctx.clip();
    dd.drawInto(ctx, hlDx, hlDy, SW, SH, undefined, true);
    ctx.restore();
    mark('пометки');
  }

  // строка статуса: название, страница, процент, часы
  all = true;
  tx = -sr.left;
  for (const el of reader.statusEls()) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const box = el.getBoundingClientRect();
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.left - sr.left, box.top - sr.top, box.width + 1, box.height);
    ctx.clip();
    const st = styleOf(el);
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      WORD.lastIndex = 0;
      let m;
      while ((m = WORD.exec(n.nodeValue))) drawWord(n, st, m.index, m[0]);
    }
    ctx.restore();
  }
  mark('статус');
  texFill(ctx, reader, sr, SW, SH, '', true);
  mark('текстура-поверх');
  // полоска прогресса
  const line = reader.root.querySelector('#st-line');
  if (line && getComputedStyle(line).display !== 'none') {
    const lr = line.getBoundingClientRect();
    const fill = line.firstElementChild;
    ctx.fillStyle = getComputedStyle(line).backgroundColor;
    ctx.fillRect(lr.left - sr.left, lr.top - sr.top, lr.width, lr.height);
    if (fill) {
      ctx.fillStyle = getComputedStyle(fill).backgroundColor;
      ctx.fillRect(lr.left - sr.left, lr.top - sr.top, fill.getBoundingClientRect().width, lr.height);
    }
  }
  cv._dpr = dpr;
  cv._prof = P.join(', ');
  return cv;
}
