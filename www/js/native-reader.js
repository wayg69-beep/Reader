// Нативные страницы (Android): тот же Reader, но текст, бумагу, маркер и листание рисует Java (android-src/FoPage.java).
// WebView прозрачный и лежит поверх страницы, поэтому меню, панели, темы, снег, жесты и настройки — ровно те же, что в вебе.
// Оформление берётся из настоящих CSS-стилей книги (getComputedStyle), позиции (блок, смещение) общие с вебом.
// В обычном браузере этот файл только импортируется: используется прежний Reader.
import { Reader, linkify } from './reader.js';
import { collectBlocks, noShy, clamp } from './util.js';
import { PageCounter } from './pagecount.js';
import { Highlighter } from './highlight.js';
import { texInfo } from './textures.js';
import { texLoad, texBlend, texSize, texBake } from './snap.js';

const J = () => window.FoNative;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FLIP_MS = 900; // пока лист летит, тяжёлую работу не начинаем
/** Дождаться конца листания. */
const idle = async (r) => {
  while (performance.now() < r._busyTill) await sleep(r._busyTill - performance.now() + 20);
};
const ALIGN = { left: 0, start: 0, center: 1, right: 2, end: 2, justify: 3 };
const px = (v) => parseFloat(v) || 0;

let pix = null;
const colors = new Map();
/** Любой CSS-цвет → 0xAARRGGBB. */
function argb(css) {
  let v = colors.get(css);
  if (v !== undefined) return v;
  pix ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  pix.canvas.width = pix.canvas.height = 1;
  pix.fillStyle = 'rgba(0,0,0,0)';
  pix.fillStyle = css;
  pix.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pix.getImageData(0, 0, 1, 1).data;
  v = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
  colors.set(css, v);
  return v;
}

const dataUrl = (blob) =>
  new Promise((res, rej) => {
    const f = new FileReader();
    f.onload = () => res(f.result);
    f.onerror = () => rej(f.error);
    f.readAsDataURL(blob);
  });

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
/** Маркер пункта списка: у скрытого DOM браузер его не рисует, поэтому считаем сами. */
function marker(li, type) {
  if (type === 'none') return '';
  if (type === 'disc') return '•';
  if (type === 'circle') return '◦';
  if (type === 'square') return '▪';
  const list = li.parentElement;
  let n = Number(list.getAttribute('start') ?? 1) - 1;
  for (const c of list.children) {
    if (c.tagName !== 'LI') continue;
    n = c.hasAttribute('value') ? Number(c.getAttribute('value')) : n + 1;
    if (c === li) break;
  }
  if (type.endsWith('roman') && n > 0 && n < 4000) {
    let r = '';
    for (let v = n, i = 0; v > 0; i++) while (v >= ROMAN[i][0]) { r += ROMAN[i][1]; v -= ROMAN[i][0]; }
    return (type.startsWith('upper') ? r.toUpperCase() : r) + '.';
  }
  if (/alpha|latin/.test(type) && n > 0 && n <= 26) return String.fromCharCode((type.startsWith('upper') ? 64 : 96) + n) + '.';
  return `${n}.`;
}

/**
 * Глава из скрытого DOM → список стилей и блоков для Java.
 * Блоки и смещения в них считаются так же, как в веб-читалке (collectBlocks, без мягких переносов).
 */
function serialize(box, blocks, s, limit = Infinity) {
  const styles = [];
  const keys = new Map();
  const computed = new Map();
  const links = [];
  const index = new Map(blocks.map((b, i) => [b, i]));
  const css = (el) => {
    let c = computed.get(el);
    if (!c) computed.set(el, (c = getComputedStyle(el)));
    return c;
  };
  const style = (el, block, extra) => {
    const cs = css(el);
    const fs = px(cs.fontSize) || s.fontSize;
    const o = {
      f: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      sz: fs,
      w: Number(cs.fontWeight) || 400,
      i: cs.fontStyle !== 'normal',
      al: ALIGN[cs.textAlign] ?? 3,
      ls: px(cs.letterSpacing),
      ws: px(cs.wordSpacing),
      lh: cs.lineHeight === 'normal' ? fs * 1.2 : cs.lineHeight.endsWith('px') ? px(cs.lineHeight) : px(cs.lineHeight) * fs,
      va: cs.verticalAlign === 'super' ? fs * 0.45 : cs.verticalAlign === 'sub' ? -fs * 0.2 : 0,
    };
    let c = argb(cs.color);
    let opacity = 1;
    let under = false;
    let strike = false;
    let plain = false;
    for (let e = el; e && e !== box; e = e.parentElement) {
      const q = css(e);
      opacity *= q.opacity === '' ? 1 : Number(q.opacity);
      under ||= q.textDecorationLine.includes('underline');
      strike ||= q.textDecorationLine.includes('line-through');
      plain ||= /^(H[1-6]|PRE|CODE)$/.test(e.tagName) || e.classList.contains('ext');
    }
    if (opacity < 1) c = ((c & 0xffffff) | (Math.round((c >>> 24) * opacity) << 24)) >>> 0;
    o.c = c;
    o.u = under;
    o.s = strike;
    o.h = !!s.hyphens && !plain;
    const sh = /^(rgba?\([^)]*\)|color\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/.exec(cs.textShadow);
    if (sh) Object.assign(o, { shc: argb(sh[1]), shx: Number(sh[2]), shy: Number(sh[3]), shr: Number(sh[4]) });
    const stw = px(cs.webkitTextStrokeWidth);
    if (stw) Object.assign(o, { stw, stc: argb(cs.webkitTextStrokeColor) });
    if (block) {
      o.in = px(cs.textIndent);
      let l = 0;
      let r = 0;
      let mt = px(cs.marginTop);
      let mb = px(cs.marginBottom);
      let firstOk = true;
      let lastOk = true;
      const stop = el.closest('td,th') || box; // в ячейке отступы считаются от её края
      for (let e = el; e && e !== stop; e = e.parentElement) {
        const q = css(e);
        l += px(q.marginLeft) + px(q.paddingLeft);
        r += px(q.marginRight) + px(q.paddingRight);
        if (e !== el) {
          if (firstOk) mt = Math.max(mt, px(q.marginTop));
          if (lastOk) mb = Math.max(mb, px(q.marginBottom));
        }
        firstOk &&= !e.previousElementSibling;
        lastOk &&= !e.nextElementSibling;
      }
      Object.assign(o, { l, r, mt, mb, keep: /^H[1-6]$/.test(el.tagName), brk: !!s.sectionNewPage && el.tagName === 'H2' && !!el.previousElementSibling });
    }
    Object.assign(o, extra);
    const key = JSON.stringify(o);
    let n = keys.get(key);
    if (n === undefined) {
      n = styles.push(o) - 1;
      keys.set(key, n);
    }
    return n;
  };

  const out = [];
  const block = (el, b) => {
    const item = { b, s: style(el, true) };
    let text = '';
    const runs = [];
    const br = [];
    const at = [];
    const pre = !!el.closest('pre');
    const walk = (node, link) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          const t = noShy(c.nodeValue);
          if (!t) continue;
          const from = text.length;
          text += t;
          if (pre) for (let i = 0; i < t.length; i++) if (t[i] === '\n') br.push(from + i);
          if (node !== el || link >= 0) runs.push([from, text.length, style(node, false), link]);
        } else if (c.nodeType === 1) {
          if (index.has(c)) continue;
          if (c.tagName === 'BR') br.push(text.length);
          else if (c.tagName === 'IMG') at.push([text.length, c.getAttribute('src')]);
          else walk(c, c.tagName === 'A' && c.hasAttribute('href') ? links.push(c) - 1 : link);
        }
      }
    };
    walk(el, -1);
    if (el.tagName === 'FIGURE') {
      const img = el.querySelector('img');
      if (img) out.push({ b, s: item.s, img: img.getAttribute('src') });
      if (!text.trim()) return;
    } else if (!text.trim() && !at.length) return;
    if (s.dropcap && el.tagName === 'P' && /^H[1-3]$/.test(el.previousElementSibling?.tagName || '')) {
      const cap = /^\s*[\p{P}]*[\p{L}\p{N}][\p{P}]*/u.exec(text);
      if (cap) {
        const f = getComputedStyle(el, '::first-letter');
        const fs = px(f.fontSize);
        item.dc = [cap[0].length, style(el, false, { sz: fs, w: Number(f.fontWeight) || 700, lh: fs * 0.82, va: 0 })];
      }
    }
    Object.assign(item, { t: text, r: runs, br, at });
    const li = el.closest('li');
    if (li && !marked.has(li)) {
      marked.add(li);
      const mk = marker(li, css(li).listStyleType);
      if (mk) item.mk = mk;
    }
    out.push(item);
  };
  let chars = 0;
  const marked = new Set();
  let tables = 0;
  /** Таблица: у каждого блока ячейки — место в сетке; пустые ячейки тоже нужны ради рамки. */
  const table = (el) => {
    const id = tables++;
    const busy = [];
    const cells = [];
    let cols = 0;
    [...el.rows].forEach((tr, row) => {
      let col = 0;
      for (const cell of tr.cells) {
        while (busy[row]?.[col]) col++;
        const span = Math.max(1, cell.colSpan);
        for (let y = row; y < row + Math.max(1, cell.rowSpan); y++) {
          busy[y] ||= [];
          for (let x = col; x < col + span; x++) busy[y][x] = true;
        }
        cells.push({ cell, row, col, span });
        col += span;
        cols = Math.max(cols, col);
      }
    });
    const gap = px(css(el).marginTop);
    if (el.caption) walk(el.caption);
    for (const { cell, row, col, span } of cells) {
      const from = out.length;
      const b = index.get(cell);
      if (b !== undefined) block(cell, b);
      walk(cell);
      if (out.length === from) out.push({ sp: 1, s: style(cell, false) });
      const q = css(cell);
      const tb = [id, row, col, span, cols, px(q.paddingLeft), px(q.paddingTop), argb(q.borderTopColor), gap];
      for (let k = from; k < out.length; k++) out[k].tb = tb;
    }
  };
  const walk = (node) => {
    for (const c of node.children) {
      if (chars > limit) return;
      chars += c.firstElementChild ? 0 : c.textContent.length;
      const b = index.get(c);
      if (c.tagName === 'TABLE' && !c.parentElement.closest('table') && c.rows.length) {
        table(c);
      } else if (c.tagName === 'HR') {
        out.push({ hr: 1, s: style(c, true), hc: argb(css(c).borderTopColor) });
      } else if (b !== undefined) {
        block(c, b);
        if (c.tagName !== 'FIGURE') walk(c);
      } else if (c.classList.contains('empty')) {
        out.push({ sp: 1, s: style(c, false, { lh: px(css(c).height) || s.fontSize }) });
      } else if (c.tagName === 'IMG') {
        out.push({ s: style(c, true), img: c.getAttribute('src') });
      } else if (!c.closest('[data-b]')) walk(c);
    }
  };
  walk(box);
  if (!styles.length) styles.push({});
  return { list: styles, out, styles: JSON.stringify(styles), blocks: JSON.stringify(out), links };
}

const TAIL_CHARS = 6000; // одной колонки хватает с большим запасом

/** Глава вместе с началом следующей («хвостом»): блоки хвоста идут дальше по номерам и помечены. */
function joined(box, blocks, tail, s) {
  const a = serialize(box, blocks, s);
  if (!tail) return a;
  const t = serialize(tail.box, tail.blocks, s, TAIL_CHARS);
  if (!t.out.length) return a;
  const n = a.list.length;
  const styles = a.list.concat(t.list);
  const out = t.out.map((x, i) => {
    const o = { ...x, s: x.s + n, b: x.b == null ? undefined : x.b + blocks.length, tail: 1 };
    if (o.r) o.r = o.r.map(([from, to, st]) => [from, to, st + n, -1]);
    if (o.dc) o.dc = [o.dc[0], o.dc[1] + n];
    if (!i) o.s = styles.push({ ...styles[o.s], mt: 0, brk: false }) - 1;
    return o;
  });
  return { styles: JSON.stringify(styles), blocks: JSON.stringify(a.out.concat(out)), links: a.links };
}

/** Нумерация страниц всей книги: главы раскладывает Java «за кадром». */
class NativeCounter extends PageCounter {
  live() {
    const r = this.r;
    if (r.book && r.src && r._data) this._take(r.ch, r.src, r.blocks, null, JSON.parse(J().info()));
    this.rebuild();
  }

  _take(ch, box, blocks, data, ready) {
    const res = ready || JSON.parse(J().count(data.styles, data.blocks));
    if (!res) return;
    const n = Math.max(1, this.r.cols);
    this.pages[ch] = res.n * n;
    this.meas[ch] = true;
    for (const id of this.ids.get(ch) || []) {
      const i = this.r._blockById(box, blocks, id);
      if (i >= 0) this.anchors.set(`${ch}|${id}`, clamp(res.cols[i] || 0, 0, res.n * n - 1));
    }
  }

  async _measure(i, tok) {
    const r = this.r;
    await idle(r);
    const html = await r.book.getChapter(i);
    if (tok !== this.tok || !r.visible) return;
    const box = r._box(html);
    try {
      await r._images(box);
      if (tok !== this.tok) return;
      const blocks = r._blocksIn(box);
      this._take(i, box, blocks, serialize(box, blocks, r.s));
    } finally {
      box.remove();
    }
  }
}

export class NativeReader extends Reader {
  constructor(o) {
    super(o);
    this.nat = false; // эта книга показывается нативными страницами
    this._live = false; // Java сейчас держит страницу
    this.src = null; // скрытая глава с настоящими стилями
    this._data = null;
    this._at = null; // место чтения {b, o}: не «уплывает» при смене шрифта
    this._found = null;
    this._sent = new Set();
    this.tail = null; // начало следующей главы: {box, blocks}
    this._prep = new Map(); // соседние главы, приготовленные заранее
    this._prepGen = 0;
    this._leads = new Map(); // с какой колонки открывалась глава
    this._seq = 0;
    this._busyTill = 0;
    this._webCounter = this.pc;
    this._natCounter = new NativeCounter(this);

    const paint = Highlighter.prototype.paint.bind(this.hl);
    this.hl.paint = () => (this.nat ? this._marks() : paint());
    const caret = this.hl._caret.bind(this.hl);
    this.hl._caret = (x, y) => (this.nat ? this._hit(x, y) : caret(x, y));

    // пометки от руки: рисует тот же веб-код, но точки текста берёт у Java
    const dd = this.dd;
    const lines = this.hl._lines.bind(this.hl);
    this.hl._lines = (it) => {
      if (!this.nat) return lines(it);
      const off = it.ch === this.ch ? 0 : this.blocks.length;
      return it.s && it.e ? JSON.parse(J().lines(it.s.b + off, it.s.o, it.e.b + off, it.e.o)) : [];
    };
    const anchor = dd._anchorXY.bind(dd);
    dd._anchorXY = (ch, b, o) => (this.nat ? JSON.parse(J().anchor(b + (ch === this.ch ? 0 : this.blocks.length), o)) : anchor(ch, b, o));
    const origin = dd._origin.bind(dd);
    dd._origin = () => {
      if (!this.nat) return origin();
      const v = this.viewport.getBoundingClientRect();
      return { left: v.left - this.page * this.step, top: v.top };
    };
    const draw = dd.paint.bind(dd);
    dd.paint = () => {
      if (!this.nat) return draw();
      if (dd.active) {
        // пока расставляем пометки, они на обычном веб-холсте поверх страницы
        this._sendOverlay([]);
        return draw();
      }
      dd.canvas.getContext('2d').clearRect(0, 0, dd.canvas.width, dd.canvas.height);
      this._overlayNow();
    };
    for (const name of ['start', 'stop']) {
      const orig = dd[name].bind(dd);
      dd[name] = (...a) => {
        orig(...a);
        if (this.nat) dd.schedule();
      };
    }

    // ссылки и сноски: DOM под пальцем нет, спрашиваем Java
    this.root.addEventListener('click', (e) => {
      if (!this.nat || this.selecting || !this.stage.contains(e.target)) return;
      if (Date.now() - (this.gestureAt || 0) < 450) return;
      const a = this._data?.links[this._hit(e.clientX, e.clientY)?.link];
      if (!a) return;
      e.stopPropagation();
      if (a.dataset.href !== undefined || a.dataset.ch != null) this._followLink(a);
      else if (/^(https?:|mailto:|tel:)/i.test(a.getAttribute('href') || '')) this.cb.openUrl(a.getAttribute('href'));
    }, true);

    // стеклу нужна картинка под ним: пока открыто меню или панель, кладём в веб снимок страницы
    const mo = new MutationObserver(() => this._under());
    for (const [sel, opts] of [['#panel-root', { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }], ['#dialog-root', { childList: true }]]) {
      const n = document.querySelector(sel);
      if (n) mo.observe(n, opts);
    }
    mo.observe(this.root, { attributes: true, attributeFilter: ['data-menu', 'class'] });
    const note = document.querySelector('#note');
    if (note) mo.observe(note, { attributes: true, attributeFilter: ['hidden'] });
    // панели выезжают плавно — после движения уточняем, где именно стекло
    for (const t of ['transitionend', 'animationend']) document.addEventListener(t, () => document.querySelector('#fo-under') && this._clip(), true);
    window.addEventListener('resize', () => this._under());
  }

  _wanted(s) {
    return !!J() && !!s?.nativeRead && s.mode !== 'scroll';
  }

  async addFont(name, blob) {
    try {
      J().font(name, await dataUrl(blob));
      this._dropPrep();
      if (this.nat && this._live) this._resync();
    } catch (e) {
      console.warn('font', e);
    }
  }

  // ---------------------------------------------------------------- жизнь книги
  async open(book, pos, highlights, doodles) {
    this.close();
    this.nat = this._wanted(this.s);
    this.pc = this.nat ? this._natCounter : this._webCounter;
    this._at = null;
    this._leads.clear();
    return super.open(book, pos, highlights, doodles);
  }

  close() {
    this._leave();
    super.close();
  }

  _leave() {
    if (!this._live && !this.src) return;
    this._live = false;
    this._dropPrep();
    this.src?.remove();
    this.src = null;
    this.tail?.box.remove();
    this.tail = this.tailEl = null;
    this.tailBlocks = [];
    this._data = null;
    this._found = null;
    this._sent.clear();
    this._texKey = '';
    this._paperSeq = (this._paperSeq || 0) + 1;
    J().close();
    document.documentElement.classList.remove('fo-native');
    this._dropUnder();
  }

  setSettings(s) {
    const want = this._wanted(s);
    if (this.book && this.visible && want !== this.nat) {
      // переключатель «нативные страницы» или режим прокрутки: меняем способ рисования на месте
      const pos = this.getPos();
      this.pc.stop();
      if (this.nat) this._leave();
      else {
        this._finishFx();
        this._dropPre();
        this.flow.innerHTML = '';
        this.blocks = [];
      }
      this.nat = want;
      this.pc = want ? this._natCounter : this._webCounter;
      this.pc.reset();
      this.s = s;
      this._applyStyle();
      this.showChapter(this.ch, { pos }).then(() => this.pc.later());
      return;
    }
    if (!this.nat || !this._live) return super.setSettings(s);
    this.s = s;
    this._applyStyle();
    this._dropPrep();
    this._leads.clear();
    this._resync();
  }

  _applyTexture() {
    if (!this._wanted(this.s)) return super._applyTexture();
    const s = this.s;
    const r = this.root.style;
    r.removeProperty('background-image');
    r.removeProperty('background-blend-mode');
    this._texEl?.remove();
    this._texEl = null;
    const info = texInfo(s.texture);
    const own = info && s.texMode === 'color' ? `rgb(${info[3].join(',')})` : s.colorBg;
    r.setProperty('--bg', own);
    const key = [s.texture, s.texMode, s.texAlpha, s.texScale, own, s.texOver ? 1 : 0].join('|');
    if (this._texKey === key) return;
    const seq = (this._paperSeq = (this._paperSeq || 0) + 1);
    const alpha = Math.max(0, Math.min(100, s.texAlpha ?? 100)) / 100;
    if (!info) {
      this._texKey = key;
      J().paper(argb(own), '', 1, false, 1, 'normal');
      return;
    }
    const e = texLoad(s.texture, s.texMode);
    if (!e.ok) {
      J().paper(argb(own), '', 1, false, 1, 'normal');
      e.cbs.push(() => {
        if (seq !== this._paperSeq || !this.nat) return;
        this._applyTexture();
        this._under();
      });
      return;
    }
    this._texKey = key;
    if (s.texOver) {
      const cv = document.createElement('canvas');
      cv.width = e.img.width;
      cv.height = e.img.height;
      cv.getContext('2d').drawImage(e.img, 0, 0);
      J().paper(argb(own), cv.toDataURL('image/jpeg', 0.92), texSize(s, e.img), true, alpha, texBlend(s, own));
    } else {
      const bk = texBake(s, e, own);
      J().paper(argb(own), bk.cv.toDataURL('image/jpeg', 0.94), bk.css, false, 1, 'normal');
    }
  }

  // ---------------------------------------------------------------- глава
  _box(html) {
    const box = document.createElement('div');
    box.className = 'book fo-src';
    box.lang = this.book.lang || 'ru';
    box.innerHTML = html;
    linkify(box);
    this.viewport.append(box);
    return box;
  }

  _blocksIn(box) {
    const blocks = collectBlocks(box);
    blocks.forEach((b, i) => (b.dataset.b = i));
    return blocks;
  }

  _blockById(box, blocks, id) {
    let node = null;
    try {
      node = box.querySelector('#' + CSS.escape(id));
    } catch {
      /* некорректный идентификатор */
    }
    if (!node) return -1;
    return blocks.findIndex((b) => b === node || node.contains(b) || node.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  async _images(box) {
    for (const img of box.querySelectorAll('img')) {
      const src = img.getAttribute('src');
      if (!src || this._sent.has(src)) continue;
      try {
        const url = await dataUrl(await (await fetch(src)).blob());
        J().image(src, url);
        this._sent.add(src);
      } catch {
        /* картинки без данных пропускаем */
      }
    }
  }

  async showChapter(ch, opts = {}) {
    if (!this.nat) return super.showChapter(ch, opts);
    const token = ++this._token;
    clearTimeout(this._prepT);
    if (!opts.flip && this._live) {
      // переход из содержания и т.п.: снимок старой страницы убираем и даём вебу это нарисовать,
      // иначе на время загрузки главы он остаётся на месте закрытой панели
      this._dropUnder();
      await new Promise((res) => requestAnimationFrame(() => setTimeout(res)));
      if (token !== this._token) return;
    }
    // с какой колонки начинать: 1 — начало главы уже прочитано в пустой колонке предыдущей
    const lead = opts.lead ?? opts.pos?.ld ?? (opts.flip === 'prev' ? this._leads.get(ch) : 0) ?? 0;
    let part = this._live ? this._prep.get(ch) : null;
    if (part) this._prep.delete(ch);
    else {
      part = await this._load(ch, () => token === this._token);
      if (!part) return;
    }
    if (opts.flip && this._live) J().hold();
    this.src?.remove();
    this.tail?.box.remove();
    this.src = part.box;
    this.tail = part.tail;
    this.ch = ch;
    this.blocks = this.sblocks = part.blocks;
    this.tailEl = null;
    this.tailBlocks = [];
    this._geometry();
    this.lead = this.cols === 2 ? lead : 0;
    this._leads.set(ch, this.lead);
    if (!(part.key && part.lead === this.lead && J().use(part.key))) this._send(true, part.data);
    else this._data = part.data;
    this._took();
    this._live = true;
    document.documentElement.classList.add('fo-native');

    let page = this.minPage;
    const id = opts.id ? this._blockById(this.src, this.blocks, opts.id) : -1;
    let at = null;
    if (opts.atEnd) page = this.pages - 1;
    else if (id >= 0) at = { b: id, o: 0 };
    else if (opts.pos?.b != null) at = { b: opts.pos.b, o: opts.pos.o || 0 };
    else if (opts.pos?.f != null) page = Math.round(opts.pos.f * (this.pages - 1));
    if (at) page = J().pageOf(at.b, at.o);
    // нужное место попало на пропускаемый разворот — открываем главу с левой колонки
    if (page < this.minPage && !opts.flip) return this.showChapter(ch, { ...opts, lead: 0, pos: opts.pos && { ...opts.pos, ld: 0 } });
    this.page = clamp(page, this.minPage, this.pages - 1);
    this._at = at || JSON.parse(J().first(this.page));
    this.pc.live();
    this._marks();
    this._hits();
    this._overlayNow();
    if (opts.flip) this._busyTill = performance.now() + FLIP_MS;
    J().show(this.page, opts.flip ? this.s.animation : 'none', opts.flip !== 'prev');
    this.cb.chapter(ch);
    this._changed(true);
    this._prepareSoon();
  }

  /** Всё, что нужно главе до показа: скрытый DOM, картинки, начало следующей и список для Java. */
  async _load(ch, alive) {
    const html = await this.book.getChapter(ch);
    if (!alive()) return null;
    const box = this._box(html);
    let tail = null;
    try {
      await this._images(box);
      tail = await this._loadTail(ch);
      if (document.fonts && document.fonts.status !== 'loaded') await Promise.race([document.fonts.ready, sleep(500)]);
    } catch (e) {
      box.remove();
      tail?.box.remove();
      throw e;
    }
    if (!alive()) {
      box.remove();
      tail?.box.remove();
      return null;
    }
    const blocks = this._blocksIn(box);
    return { box, blocks, tail, data: joined(box, blocks, tail, this.s) };
  }

  async _loadTail(ch) {
    this._measure();
    if (this.cols !== 2 || ch >= this.book.chapters.length - 1) return null;
    try {
      const box = this._box(await this.book.getChapter(ch + 1));
      await this._images(box);
      return { box, blocks: this._blocksIn(box) };
    } catch {
      return null;
    }
  }

  /** Java разложила главу: сколько страниц и поместился ли «хвост». */
  _took() {
    const info = JSON.parse(J().info());
    this.pages = Math.max(1, info?.n || 1);
    const has = !!(info?.tail && this.tail);
    this.tailEl = has ? this.tail.box : null;
    this.tailBlocks = has ? this.tail.blocks : [];
    this.sblocks = has ? [...this.blocks, ...this.tailBlocks] : this.blocks;
  }

  // -------------------------------------------------------- соседние главы заранее
  _dropPrep() {
    clearTimeout(this._prepT);
    this._prepGen++;
    for (const p of this._prep.values()) {
      p.box.remove();
      p.tail?.box.remove();
    }
    this._prep.clear();
  }

  _prepareSoon() {
    clearTimeout(this._prepT);
    const gen = ++this._prepGen;
    this._prepT = setTimeout(() => this._prepare(gen).catch((e) => console.warn('prepare', e)), 700);
  }

  async _prepare(gen) {
    const ch = this.ch;
    const alive = () => gen === this._prepGen && this.nat && this._live && this.ch === ch;
    const want = [ch + 1, ch - 1].filter((i) => i >= 0 && i < this.book.chapters.length);
    for (const [i, p] of this._prep) {
      if (want.includes(i)) continue;
      p.box.remove();
      p.tail?.box.remove();
      this._prep.delete(i);
    }
    for (const i of want) {
      await idle(this);
      if (!alive()) return;
      const next = i > ch;
      const lead = this.cols !== 2 ? 0 : next ? (this.tailEl ? 1 : 0) : this._leads.get(i) || 0;
      let p = this._prep.get(i);
      if (!p) {
        p = await this._load(i, alive);
        if (!p) return;
        this._prep.set(i, p);
      } else if (p.lead === lead && p.ready) continue;
      p.lead = lead;
      p.key = `${i}:${++this._seq}`;
      p.ready = true;
      J().prepare(p.key, p.data.styles, p.data.blocks, lead, !next);
      await sleep(60);
    }
  }

  _measure() {
    super._measure();
    if (this.nat && this.cols !== 2) this.lead = 0;
  }

  _geometry() {
    this._geoKey = this._geo();
    J().geometry(this._geoKey);
  }

  _geo() {
    this._measure();
    const r = this.viewport.getBoundingClientRect();
    return JSON.stringify({ x: r.left, y: r.top, w: this.pw, h: this.H, cols: this.cols, gap: this.gap, dpr: window.devicePixelRatio || 1, hang: !!this.s.hang });
  }

  _send(fresh, data) {
    this._data = data || joined(this.src, this.blocks, this.tail, this.s);
    J().chapter(this._data.styles, this._data.blocks, fresh, this.lead || 0);
    this._took();
  }

  /** Оформление или размеры изменились: тут же перевёрстываем текущую главу с того же места. */
  _resync() {
    const before = this._data && this._data.styles + this.pw + 'x' + this.H + 'x' + this.cols + !!this.s.hang + this._data.blocks.length;
    this._geometry();
    this._send(false);
    this._needTail();
    this._prepareSoon();
    const at = this._at || { b: 0, o: 0 };
    this.page = clamp(J().pageOf(at.b, at.o), 0, this.pages - 1);
    J().show(this.page, 'none', true);
    if (before !== this._data.styles + this.pw + 'x' + this.H + 'x' + this.cols + !!this.s.hang + this._data.blocks.length) {
      if (!this.keepCount) this.pc.reset();
      this.pc.live();
      this.pc.later();
    }
    this._hits();
    this.dd.schedule();
    this._changed();
  }

  /** Колонок стало две (повернули планшет) — догружаем начало следующей главы. */
  async _needTail() {
    if (this.cols !== 2 || this.tail || this.ch >= this.book.chapters.length - 1) return;
    const ch = this.ch;
    const tail = await this._loadTail(ch);
    if (!tail) return;
    if (ch !== this.ch || this.tail || !this._live) return tail.box.remove();
    this.tail = tail;
    this._resync();
  }

  relayout(pos) {
    if (!this.nat) return super.relayout(pos);
    if (!this.book || !this.visible || !this._live) return;
    if (pos?.b != null) this._at = { b: pos.b, o: pos.o || 0 };
    clearTimeout(this._relT);
    // перевёрстка посреди листания обрывает лист — откладываем
    const wait = this._busyTill - performance.now();
    if (wait > 0) {
      const keep = this.keepCount;
      this._relT = setTimeout(() => {
        this.keepCount = keep;
        this.relayout();
        this.keepCount = false;
      }, wait + 20);
      return;
    }
    // ничего не изменилось — Java не трогаем: иначе она сбрасывает картинки страниц и идущую анимацию
    const data = joined(this.src, this.blocks, this.tail, this.s);
    if (this._geo() === this._geoKey && data.styles === this._data.styles && data.blocks === this._data.blocks) return;
    this._dropPrep();
    this._resync();
  }

  // ---------------------------------------------------------------- позиция и страницы
  getPos() {
    if (!this.nat) return super.getPos();
    if (!this.book) return null;
    const at = this._at || { b: 0, o: 0 };
    return { ch: this.ch, b: at.b, o: at.o, f: this._fraction(), ld: this.lead || 0 };
  }

  goPage(p, animate = true) {
    if (!this.nat) return super.goPage(p, animate);
    if (!this._live) return;
    p = clamp(p, this.minPage, this.pages - 1);
    const from = this.page;
    if (from !== p) this._dropUnder();
    this.page = p;
    if (animate && from !== p) this._busyTill = performance.now() + FLIP_MS;
    J().show(p, animate && from !== p ? this.s.animation : 'none', p > from);
    this._at = JSON.parse(J().first(p));
    this._changed();
  }

  goPos(pos) {
    if (!this.nat) return super.goPos(pos);
    if (!pos) return this.goPage(0, false);
    if (pos.b != null) {
      const p = J().pageOf(pos.b, pos.o || 0);
      if (p < this.minPage) return this.showChapter(this.ch, { pos: { ...pos, ld: 0 } });
      this.goPage(p, false);
      this._at = { b: pos.b, o: pos.o || 0 };
    } else this.goPage(Math.round((pos.f || 0) * (this.pages - 1)), false);
  }

  goId(id) {
    if (!this.nat) return super.goId(id);
    const b = this.src ? this._blockById(this.src, this.blocks, id) : -1;
    if (b < 0) return false;
    this.goPos({ b, o: 0 });
    return true;
  }

  pageOfPos(pos) {
    if (!this.nat) return super.pageOfPos(pos);
    if (!this.book || pos.ch !== this.ch || !this.blocks[pos.b]) return null;
    return J().pageOf(pos.b, pos.o || 0);
  }

  _changed(immediate) {
    if (!this.nat) return super._changed(immediate);
    this.hl.schedule();
    this._updateStatus();
    this.cb.page();
    if (immediate) this._emitPos.flush();
    else this._emitPos();
    this._under();
  }

  // ---------------------------------------------------------------- поиск, выделения
  flash(block, offset, length) {
    if (!this.nat) return super.flash(block, offset, length);
    this._found = { b: this.blocks.indexOf(block), o: offset, len: length };
    this._hits();
  }

  _paintHits() {
    if (!this.nat) return super._paintHits();
    this._hits();
  }

  _clearHighlight() {
    super._clearHighlight();
    if (this.nat && this._live) {
      this._found = null;
      J().hits('[]');
      this._under();
    }
  }

  _hits() {
    if (!this.nat || !this._live) return;
    const soft = (c, a) => ((argb(c) & 0xffffff) | (a << 24)) >>> 0;
    const list = (this._hitsProvider?.(this.ch) || []).slice(0, 1500).map((h) => ({ b: h.b, o: h.o, len: h.len, argb: soft(this.s.colorFound || '#7fd6c2', 150) }));
    if (this._found) list.push({ ...this._found, argb: soft(this.s.colorFoundCur || '#ff9d5c', 220) });
    J().hits(JSON.stringify(list));
    this._under();
  }

  _marks() {
    if (!this._live || !this.book) return;
    const off = (it) => (it.ch === this.ch ? 0 : this.blocks.length);
    const list = this.hl._forChapter().map((it) => ({
      g: it.g, b: it.s.b + off(it), o: it.s.o, eb: it.e.b + off(it), eo: it.e.o, color: it.color, argb: argb(it.color), alpha: it.alpha, mode: it.mode,
      seed: it.seed, sl: it.sl ?? null, sr: it.sr ?? null, cutL: !!it.cutL, cutR: !!it.cutR,
    }));
    J().marks(JSON.stringify(list), clamp((this.s.hlReal ?? 60) / 100, 0, 1), this.s.hlBlend || 'normal');
    this._under();
  }

  _hit(x, y) {
    const h = this._live ? JSON.parse(J().hit(x, y)) : null;
    if (h && this.tailEl && h.b >= this.blocks.length) return { b: h.b - this.blocks.length, o: h.o, t: true, link: -1 };
    return h;
  }

  // ---------------------------------------------------------------- пометки от руки
  /** Каждую пометку — в маленькую картинку: Java кладёт их на страницу, и они перелистываются вместе с ней. */
  _overlayNow() {
    const dd = this.dd;
    if (!this.nat || !this._live || !this.book || dd.active) return;
    dd.geo.clear();
    const list = [];
    const step = this.step;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const pad = 10;
    for (const it of dd._forChapter()) {
      const g = dd._geo(it);
      if (!g || !step) continue;
      const x = Math.floor(g.bb[0] - pad);
      const y = Math.floor(g.bb[1] - pad);
      const w = Math.ceil(g.bb[2] + pad) - x;
      const h = Math.ceil(g.bb[3] + pad) - y;
      if (w < 1 || h < 1 || w > 4000 || h > 4000) continue;
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(w * dpr);
      cv.height = Math.ceil(h * dpr);
      const ctx = cv.getContext('2d');
      ctx.scale(dpr, dpr);
      dd.drawInto(ctx, -x, -y, w, h, [it], false);
      const src = cv.toDataURL('image/png');
      // пометка на стыке страниц видна на обеих
      for (let p = Math.max(0, Math.floor((x + pad) / step)); p <= Math.floor((x + w - pad) / step); p++) {
        list.push({ page: p, x: x - p * step, y, w, h, src });
      }
    }
    this._sendOverlay(list);
  }

  _sendOverlay(list) {
    J().overlay(JSON.stringify(list), this.dd.blend || 'normal');
    this._under();
  }

  // ---------------------------------------------------------------- снимок под стеклом
  /**
   * Размытию панелей нужна картинка страницы внутри веба. Она уменьшенная, поэтому показываем её только там,
   * где её всё равно размывает стекло: вне панелей виден настоящий чёткий текст.
   */
  _dropUnder() {
    clearTimeout(this._underT);
    cancelAnimationFrame(this._followRaf);
    this._underKey = '';
    document.querySelector('#fo-under')?.remove();
  }

  /** Есть ли сейчас стекло поверх страницы. Уезжающая панель и «глазик» не в счёт. */
  _glassOpen() {
    return this.nat && this._live && !this.selecting &&
      (this.root.dataset.menu === 'open' || !!document.querySelector('#panel-root .panel.in:not(.peek), #panel-root .panel.modal, #dialog-root > *') || document.querySelector('#note')?.hidden === false);
  }

  _under() {
    clearTimeout(this._underT);
    // закрытие — сразу, не откладывая: следом может начаться тяжёлая загрузка
    if (!this._glassOpen()) return this._dropUnder();
    this._clip();
    this._underT = setTimeout(() => {
      if (!this._glassOpen()) return this._dropUnder();
      let img = document.querySelector('#fo-under');
      const key = J().version() + ':' + this.page;
      if (!img || this._underKey !== key) {
        const url = J().snapshot();
        if (!url) return;
        if (!img) {
          img = document.createElement('img');
          img.id = 'fo-under';
          img.alt = '';
          img.style.clipPath = 'inset(100%)';
          this.stage.prepend(img);
        }
        img.src = url;
        this._underKey = key;
      }
      this._clip();
      this._follow(600);
    }, 30);
  }

  /** Пока панели едут, обрезка следует за ними. */
  _follow(ms) {
    cancelAnimationFrame(this._followRaf);
    const till = performance.now() + ms;
    const step = () => {
      this._clip();
      if (performance.now() < till) this._followRaf = requestAnimationFrame(step);
    };
    this._followRaf = requestAnimationFrame(step);
  }

  _clip() {
    const img = document.querySelector('#fo-under');
    if (!img) return;
    const base = img.getBoundingClientRect();
    let path = '';
    for (const root of [this.root, document.querySelector('#panel-root'), document.querySelector('#dialog-root')]) {
      if (!root) continue;
      for (const el of root.querySelectorAll('*')) {
        if (el.closest('.panel:not(.in):not(.modal), .panel.peek')) continue;
        const cs = getComputedStyle(el);
        if (!cs.backdropFilter || cs.backdropFilter === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
        const q = el.getBoundingClientRect();
        if (q.width < 2 || q.height < 2) continue;
        const x = q.left - base.left;
        const y = q.top - base.top;
        const r = Math.min(px(cs.borderTopLeftRadius), q.width / 2, q.height / 2);
        path += `M${x + r} ${y}H${x + q.width - r}A${r} ${r} 0 0 1 ${x + q.width} ${y + r}V${y + q.height - r}` +
          `A${r} ${r} 0 0 1 ${x + q.width - r} ${y + q.height}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + q.height - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
      }
    }
    const clip = path ? `path("${path}")` : 'inset(100%)';
    if (img.style.clipPath !== clip) img.style.clipPath = clip;
  }
}
