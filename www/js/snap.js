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
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(pw * dpr));
  cv.height = Math.max(1, Math.round(H * dpr));
  const ctx = cv.getContext('2d', { alpha: false });
  ctx.scale(dpr, dpr);
  ctx.fillStyle = getComputedStyle(reader.root).backgroundColor || '#fff';
  ctx.fillRect(0, 0, pw, H);
  ctx.textBaseline = 'alphabetic';

  const fr = flow.getBoundingClientRect();
  const off = page * step;
  const x0 = off;
  const x1 = off + pw;
  const list = blocksOnPage(reader.blocks, fr.left, x0, x1);

  const range = document.createRange();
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
    const x = rect.left - fr.left - off;
    const base = rect.top - fr.top + ascentOf(st.font);
    ctx.font = st.font;
    ctx.letterSpacing = st.ls;
    ctx.globalAlpha = st.op;
    ctx.lineJoin = 'round';
    if (st.shadow) {
      ctx.shadowColor = st.shadow.c;
      ctx.shadowOffsetX = st.shadow.x;
      ctx.shadowOffsetY = st.shadow.y;
      ctx.shadowBlur = st.shadow.b;
    }
    if (st.sw > 0) {
      ctx.lineWidth = st.sw;
      ctx.strokeStyle = st.sc;
      ctx.strokeText(str, x, base);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = st.color;
    ctx.fillText(str, x, base);
    ctx.shadowColor = 'transparent';
    if (st.ul) {
      ctx.fillStyle = st.ulc || st.color;
      ctx.fillRect(x, base + Math.max(1.5, st.size * 0.1), rect.width, 1);
    }
    ctx.globalAlpha = 1;
  };

  const onPage = (r) => r.right - fr.left > x0 && r.left - fr.left < x1;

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

  for (const b of list) {
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) =>
        n.nodeType === 1 ? (n !== b && BLOCKS.has(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT,
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue;
      if (!text || !text.trim()) continue;
      // быстрый отсев: весь текстовый узел вне страницы
      range.selectNodeContents(n);
      const all = range.getClientRects();
      let hit = false;
      for (const r of all) if (onPage(r)) hit = true;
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
      ctx.drawImage(img, r.left - fr.left - off + (r.width - w) / 2, r.top - fr.top + (r.height - h) / 2, w, h);
    }
  }
  return cv;
}
