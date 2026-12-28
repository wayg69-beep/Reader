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

/**
 * Глава из скрытого DOM → список стилей и блоков для Java.
 * Блоки и смещения в них считаются так же, как в веб-читалке (collectBlocks, без мягких переносов).
 */
function serialize(box, blocks, s) {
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
      for (let e = el; e && e !== box; e = e.parentElement) {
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
    out.push(item);
  };
  const walk = (node) => {
    for (const c of node.children) {
      const b = index.get(c);
      if (b !== undefined) {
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
  return { styles: JSON.stringify(styles), blocks: JSON.stringify(out), links };
}

/** Нумерация страниц всей книги: главы раскладывает Java «за кадром». */
class NativeCounter extends PageCounter {
  live() {
    const r = this.r;
    if (r.book && r.src && r._data) this._take(r.ch, r.src, r.blocks, r._data);
    this.rebuild();
  }

  _take(ch, box, blocks, data) {
    const res = JSON.parse(J().count(data.styles, data.blocks));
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
    this._webCounter = this.pc;
    this._natCounter = new NativeCounter(this);

    const paint = Highlighter.prototype.paint.bind(this.hl);
    this.hl.paint = () => (this.nat ? this._marks() : paint());
    const caret = this.hl._caret.bind(this.hl);
    this.hl._caret = (x, y) => (this.nat ? this._hit(x, y) : caret(x, y));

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
    return super.open(book, pos, highlights, doodles);
  }

  close() {
    this._leave();
    super.close();
  }

  _leave() {
    if (!this._live && !this.src) return;
    this._live = false;
    this.src?.remove();
    this.src = null;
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
    if (!opts.flip && this._live) {
      // переход из содержания и т.п.: снимок старой страницы убираем и даём вебу это нарисовать,
      // иначе на время загрузки главы он остаётся на месте закрытой панели
      this._dropUnder();
      await new Promise((res) => requestAnimationFrame(() => setTimeout(res)));
      if (token !== this._token) return;
    }
    const html = await this.book.getChapter(ch);
    if (token !== this._token) return;
    const box = this._box(html);
    await this._images(box);
    await Promise.race([document.fonts?.ready, sleep(500)]);
    if (token !== this._token) return box.remove();
    if (opts.flip && this._live) J().hold();
    this.src?.remove();
    this.src = box;
    this.ch = ch;
    this.lead = 0;
    this.tailEl = null;
    this.tailBlocks = [];
    this.blocks = this.sblocks = this._blocksIn(box);
    this._geometry();
    this._send(true);
    this._live = true;
    document.documentElement.classList.add('fo-native');

    let page = 0;
    const id = opts.id ? this._blockById(box, this.blocks, opts.id) : -1;
    let at = null;
    if (opts.atEnd) page = this.pages - 1;
    else if (id >= 0) at = { b: id, o: 0 };
    else if (opts.pos?.b != null) at = { b: opts.pos.b, o: opts.pos.o || 0 };
    else if (opts.pos?.f != null) page = Math.round(opts.pos.f * (this.pages - 1));
    if (at) page = J().pageOf(at.b, at.o);
    this.page = clamp(page, 0, this.pages - 1);
    this._at = at || JSON.parse(J().first(this.page));
    this.pc.live();
    this._marks();
    this._hits();
    J().show(this.page, opts.flip ? this.s.animation : 'none', opts.flip !== 'prev');
    this.cb.chapter(ch);
    this._changed(true);
  }

  _measure() {
    super._measure();
    if (this.nat) this.lead = 0;
  }

  _geometry() {
    this._measure();
    const r = this.viewport.getBoundingClientRect();
    J().geometry(JSON.stringify({ x: r.left, y: r.top, w: this.pw, h: this.H, cols: this.cols, gap: this.gap, dpr: window.devicePixelRatio || 1, hang: !!this.s.hang }));
  }

  _send(fresh) {
    this._data = serialize(this.src, this.blocks, this.s);
    this.pages = Math.max(1, J().chapter(this._data.styles, this._data.blocks, fresh));
  }

  /** Оформление или размеры изменились: тут же перевёрстываем текущую главу с того же места. */
  _resync() {
    const before = this._data && this._data.styles + this.pw + 'x' + this.H + 'x' + this.cols + !!this.s.hang + this._data.blocks.length;
    this._geometry();
    this._send(false);
    const at = this._at || { b: 0, o: 0 };
    this.page = clamp(J().pageOf(at.b, at.o), 0, this.pages - 1);
    J().show(this.page, 'none', true);
    if (before !== this._data.styles + this.pw + 'x' + this.H + 'x' + this.cols + !!this.s.hang + this._data.blocks.length) {
      this.pc.reset();
      this.pc.live();
      this.pc.later();
    }
    this._hits();
    this._changed();
  }

  relayout(pos) {
    if (!this.nat) return super.relayout(pos);
    if (!this.book || !this.visible || !this._live) return;
    if (pos?.b != null) this._at = { b: pos.b, o: pos.o || 0 };
    this._resync();
  }

  // ---------------------------------------------------------------- позиция и страницы
  getPos() {
    if (!this.nat) return super.getPos();
    if (!this.book) return null;
    const at = this._at || { b: 0, o: 0 };
    return { ch: this.ch, b: at.b, o: at.o, f: this._fraction(), ld: 0 };
  }

  goPage(p, animate = true) {
    if (!this.nat) return super.goPage(p, animate);
    if (!this._live) return;
    p = clamp(p, 0, this.pages - 1);
    const from = this.page;
    if (from !== p) this._dropUnder();
    this.page = p;
    J().show(p, animate && from !== p ? this.s.animation : 'none', p > from);
    this._at = JSON.parse(J().first(p));
    this._changed();
  }

  goPos(pos) {
    if (!this.nat) return super.goPos(pos);
    if (!pos) return this.goPage(0, false);
    if (pos.b != null) {
      this.goPage(J().pageOf(pos.b, pos.o || 0), false);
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
    const list = this.hl._forChapter().map((it) => ({
      g: it.g, b: it.s.b, o: it.s.o, eb: it.e.b, eo: it.e.o, color: it.color, argb: argb(it.color), alpha: it.alpha, mode: it.mode,
      seed: it.seed, sl: it.sl ?? null, sr: it.sr ?? null, cutL: !!it.cutL, cutR: !!it.cutR,
    }));
    J().marks(JSON.stringify(list), clamp((this.s.hlReal ?? 60) / 100, 0, 1), this.s.hlBlend || 'normal');
    this._under();
  }

  _hit(x, y) {
    return this._live ? JSON.parse(J().hit(x, y)) : null;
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
