// Снимок страницы в canvas: рисуем слова по их реальным координатам из живой вёрстки (Range.getClientRects),
// поэтому текст совпадает с экранным, а стоимость не зависит от размера главы.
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

export function snapPage(reader, page, dpr) {
  const { flow, pw, H, step } = reader;
  // снимок всего экрана читалки: поля, текст и строка статуса — как «страница» в AlReader
  const sr = reader.stage.getBoundingClientRect();
  const vr = reader.viewport.getBoundingClientRect();
  const SW = sr.width;
  const SH = sr.height;
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(SW * dpr));
  cv.height = Math.max(1, Math.round(SH * dpr));
  const ctx = cv.getContext('2d', { alpha: false });
  ctx.scale(dpr, dpr);
  ctx.fillStyle = getComputedStyle(reader.root).backgroundColor || '#fff';
  ctx.fillRect(0, 0, SW, SH);
  ctx.textBaseline = 'alphabetic';

  const fr = flow.getBoundingClientRect();
  const off = page * step;
  // перевод координат экрана в координаты холста
  let tx = vr.left - sr.left - fr.left - off;
  const ty = -sr.top;
  const x0 = off;
  const x1 = off + pw;
  const list = blocksOnPage(reader.blocks, fr.left, x0, x1);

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
    const sw = parseFloat(cs.webkitTextStrokeWidth) || 0;
    let shadow = null;
    if (cs.textShadow && cs.textShadow !== 'none') {
      const m = /^(.*?)\s+(-?[\d.]+)px\s+(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/.exec(cs.textShadow);
      if (m) shadow = { c: m[1], x: +m[2], y: +m[3], b: +(m[4] || 0) };
    }
    st = {
      font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
      color: cs.color,
      ls: cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing,
      op,
      sw,
      sc: cs.webkitTextStrokeColor,
      shadow,
      ul: (cs.textDecorationLine || '').includes('underline'),
      ulc: cs.textDecorationColor,
      size: parseFloat(cs.fontSize) || 16,
    };
    styles.set(el, st);
    return st;
  };
  const ascentOf = (font) => {
    let a = ascents.get(font);
    if (a == null) {
      ctx.font = font;
      const m = ctx.measureText('Mgy');
      a = m.fontBoundingBoxAscent ?? (parseFloat(font.split(' ').find((p) => /px$/.test(p))) || 16) * 0.9;
      ascents.set(font, a);
    }
    return a;
  };

  const put = (st, str, rect) => {
    if (!str) return;
    const x = rect.left + tx;
    const base = rect.top + ty + ascentOf(st.font);
    ctx.font = st.font;
    ctx.letterSpacing = st.ls;
    ctx.globalAlpha = st.op;
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 4;
    if (st.shadow) {
      // как в CSS: тень общая для букв и обводки и лежит под ними. Рисуем форму далеко за холстом,
      // а тень смещаем обратно — виден только размытый контур, без самой формы.
      const OFF = 20000;
      const asc = ascentOf(st.font);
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
    if (st.ul) {
      ctx.fillStyle = st.ulc || st.color;
      ctx.fillRect(x, base + Math.max(1.5, st.size * 0.1), rect.width, 1);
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
        flush(i, true);
        from = i;
        startRect = r;
      }
      if (!startRect) startRect = r;
      lastTop = r.top;
    }
    flush(word.length, false);
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(vr.left - sr.left, vr.top - sr.top, pw, H);
  ctx.clip();
  for (const b of list) {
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
  return cv;
}
