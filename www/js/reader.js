// Движок чтения: постраничный вывод через CSS-колонки или обычная прокрутка.
import { caretRangeAt, clamp, collectBlocks, debounce, plainLen, rangeAtOffset, rawIndex, textOffsetIn } from './util.js';
import { hyphenateTree, nativeHyphens } from './hyphen.js';
import { buildStyleCss } from './styles.js';
import { PageCurl } from './curl.js';
import { diag } from './diag.js';
import { snapPage, canSnap, texLoad, texBlend, texSize, texBake } from './snap.js';
import { texInfo } from './textures.js';
import { Highlighter } from './highlight.js';
import { Doodler } from './doodle.js';
import { PageCounter } from './pagecount.js';
import { foldText, swapLayout } from './search.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Reader {
  constructor(o) {
    this.root = o.root; // #reader
    this.stage = o.stage;
    this.viewport = o.viewport;
    this.flow = o.flow;
    this.status = o.status; // { title, page, pct }
    this.cb = {
      position: o.onPosition || (() => {}),
      tap: o.onTap || (() => {}),
      note: o.onNote || (() => {}),
      openUrl: o.onOpenUrl || ((u) => window.open(u, '_blank', 'noopener')),
      toast: o.onToast || (() => {}),
      history: o.onHistory || (() => {}),
      chapter: o.onChapter || (() => {}),
      page: o.onPage || (() => {}),
      counted: o.onCounted || (() => {}),
    };
    this.s = null;
    this.book = null;
    this.ch = 0;
    this.page = 0;
    this.pages = 1;
    this.blocks = [];
    this.sblocks = []; // блоки страницы вместе с «хвостом» (началом следующей главы в пустой колонке)
    this.lead = 0; // 1 — глава начинается со второй колонки: первая занята концом предыдущей
    this.tailEl = null;
    this.tailBlocks = [];
    this._tailHtml = null;
    this.cum = [0];
    this.total = 1;
    this.W = 0;
    this.H = 0;
    this.gap = 40;
    this.pw = 0;
    this.step = 1;
    this.gestureAt = 0;
    this.styleEl = document.createElement('style');
    document.head.append(this.styleEl);
    this.history = [];
    this._token = 0;
    this.visible = false;

    this._emitPos = debounce(() => {
      const pos = this.getPos();
      if (pos) this.cb.position(pos, this.percent());
    }, 350);
    this._relayoutLater = debounce(() => this.relayout(), 150);
    // шрифт догрузился уже после вёрстки — пересчитываем страницы
    document.fonts?.addEventListener?.('loadingdone', () => { if (this.book) this._relayoutLater(); });
    this.selecting = false; // идёт выделение маркером: тапы и жесты отключены
    this.hl = new Highlighter(this);
    this.dd = new Doodler(this); // пометки от руки: значки, подчёркивания, обводки
    this.pc = new PageCounter(this); // нумерация страниц всей книги
    this._bind();
  }

  // ---------------------------------------------------------------- настройки --
  setSettings(s) {
    const old = this.s;
    const live = this.book && this.visible;
    // позицию нужно взять до применения новых стилей
    const pos = live && old ? this.getPos() : null;
    this.s = s;
    this._applyStyle();
    if (!live || !old) return;
    if (layoutSig(old) !== layoutSig(s)) this.relayout(pos);
    else this._updateStatus();
  }

  /** Фон-текстура: пока плитка не загружена, остаётся прежний фон (без мигания); после загрузки сбрасываем кэш снимков. */
  _applyTexture() {
    const s = this.s, r = this.root.style;
    const info = texInfo(s.texture);
    if (!info) { r.removeProperty('background-image'); r.removeProperty('background-blend-mode'); this._texKey = ''; this._texBaked = null; this._texSeq = (this._texSeq || 0) + 1; this._texEl?.remove(); this._texEl = null; return; }
    const own = s.texMode === 'color' ? `rgb(${info[3].join(',')})` : s.colorBg;
    const key = [s.texture, s.texMode, s.texAlpha, s.texScale, own, s.texOver ? 1 : 0].join('|');
    const e = texLoad(s.texture, s.texMode);
    if (!e.ok) e.cbs.push(() => {
      this._applyTexture();
      this._styleVer = (this._styleVer || 0) + 1;
      this._dropPre();
      this._snaps?.clear();
    });
    if (!e.ok) return;
    r.setProperty('--bg', own);
    if (this._texKey === key) return;
    this._texKey = key;
    const a = Math.max(0, Math.min(100, s.texAlpha ?? 100));
    const sz = texSize(s, e.img);
    const bm = texBlend(s, getComputedStyle(this.root).backgroundColor);
    if (s.texOver) {
      // текстура одним слоем поверх всего (текст, выделения) — в снимке для листания она рисуется так же
      r.removeProperty('background-image');
      r.removeProperty('background-blend-mode');
      let el = this._texEl;
      if (!el) {
        el = this._texEl = document.createElement('div');
        el.id = 'texover';
        this.stage.insertBefore(el, this.stage.querySelector('#statusbar'));
      }
      el.style.cssText = `position:absolute;inset:0;pointer-events:none;background-image:url(${e.url});background-size:${sz}px ${sz}px;background-position:0 0;mix-blend-mode:${bm};opacity:${a / 100}`;
      return;
    }
    this._texEl?.remove();
    this._texEl = null;
    // запекаем цвет + текстуру в готовую плитку: живая страница и снимок получают обычную картинку без mix/blend-режимов
    const tBake = performance.now();
    const bk = texBake(s, e, own);
    const seq = (this._texSeq = (this._texSeq || 0) + 1);
    bk.cv.toBlob((bl) => {
      if (seq !== this._texSeq || !bl) return;
      const url = URL.createObjectURL(bl);
      if (this._texUrl) URL.revokeObjectURL(this._texUrl);
      this._texUrl = url;
      this._texBaked = { key, cv: bk.cv, css: bk.css };
      if (diag.on) diag.log(`текстура запечена: плитка ${bk.cv.width}px, ${Math.round(performance.now() - tBake)}мс`);
      r.setProperty('background-image', `url(${url})`);
      r.removeProperty('background-blend-mode');
      r.setProperty('background-size', `${bk.css}px ${bk.css}px`);
      r.setProperty('background-position', '0 0');
      this._styleVer = (this._styleVer || 0) + 1;
      this._dropPre();
      this._snaps?.clear();
    }, 'image/png');
  }

  _applyStyle() {
    const s = this.s;
    this._styleVer = (this._styleVer || 0) + 1;
    this._dropPre();
    const r = this.root.style;
    const fg = s.colorText;
    r.setProperty('--bg', s.colorBg);
    diag.set(!!s.flipDebug, () => this._diagHeader());
    const tb0 = performance.now();
    this._applyTexture();
    if (diag.on) diag.log(`_applyTexture ${Math.round(performance.now() - tb0)}мс (texture=${s.texture} mode=${s.texMode} over=${s.texOver} alpha=${s.texAlpha} scale=${s.texScale})`);
    // режим наложения и «реализм» выделений: слои-холсты и снимки страниц для листания надо обновить сразу
    // (раньше эта проверка по ошибке лежала внутри колбэка загрузки текстуры и без текстуры не срабатывала)
    const hlKey = s.hlReal + '|' + s.hlBlend;
    if (this._hlReal !== hlKey) {
      this._hlReal = hlKey;
      this.dd?.touch?.();
      this.hl?.touch?.(); // сбрасывает снимки страниц и планирует перерисовку слоёв
    }
    r.setProperty('--fg', fg);
    r.setProperty('--fgc', s.textOpacity < 100 ? `color-mix(in srgb, ${fg} ${s.textOpacity}%, transparent)` : fg);
    r.setProperty('--link', s.colorLink);
    r.setProperty('--stc', s.colorStatus || fg);
    r.setProperty('--fs', s.fontSize + 'px');
    r.setProperty('--lh', s.lineHeight);
    r.setProperty('--ff', s.fontFamily);
    { const nm = /^\s*"?([^",]+)"?/.exec(s.fontFamily || ''); if (nm && document.fonts?.load) for (const st of ['normal 400', 'normal 700', 'italic 400', 'italic 700']) document.fonts.load(`${st} 16px "${nm[1]}"`).catch(() => {}); }
    r.setProperty('--fw', String(s.bold ? Math.max(700, Number(s.weight)) : Number(s.weight)));
    r.setProperty('--fi', s.italic ? 'italic' : 'normal');
    r.setProperty('--ls', s.letterSpacing + 'em');
    r.setProperty('--ws', s.wordSpacing + 'em');
    r.setProperty('--align', s.align);
    r.setProperty('--hyph', s.hyphens && nativeHyphens() ? 'auto' : 'manual');
    r.setProperty('--indent', s.indent + 'em');
    r.setProperty('--para', s.para + 'em');
    r.setProperty('--empty', s.emptyLine);
    const stH = s.status ? s.stSize + 14 : 0;
    const top = s.stPos === 'top';
    r.setProperty('--ml', s.marginLeft + 'px');
    r.setProperty('--mr', s.marginRight + 'px');
    r.setProperty('--mt', s.marginTop + (top ? stH : 0) + 'px');
    r.setProperty('--mb', s.marginBottom + (top ? 0 : stH) + 'px');
    r.setProperty('--gap', s.colGap + 'px');
    r.setProperty('--stsize', s.stSize + 'px');
    const d = this.root.dataset;
    d.mode = s.mode;
    d.anim = s.animation;
    d.status = s.status ? 'on' : 'off';
    d.stpos = s.stPos;
    d.hang = s.hang ? '1' : '0';
    d.dropcap = s.dropcap ? '1' : '0';
    d.secnew = s.sectionNewPage ? '1' : '0';
    for (const k of ['stTitle', 'stPage', 'stPct', 'stClock', 'stLine']) d[k] = s[k] ? 'on' : 'off';
    this.styleEl.textContent = buildStyleCss(s.styles, s);
    this.gap = s.colGap;
  }

  // ------------------------------------------------------------------- загрузка --
  async open(book, pos, highlights, doodles) {
    this.close();
    this.dd.setItems(doodles || []);
    this.hl.setItems(highlights); // тот же массив, что и в записи книги: изменения сохраняются вместе с ней
    this.book = book;
    this.history = [];
    this.cb.history(0);
    this.cum = [0];
    for (const c of book.chapters) this.cum.push(this.cum[this.cum.length - 1] + c.len);
    this.total = Math.max(1, this.cum[this.cum.length - 1]);
    this.pc.reset();
    this.flow.lang = book.lang || 'ru';
    this._applyStyle();
    this.visible = true;
    await this.showChapter(clamp(pos?.ch ?? 0, 0, book.chapters.length - 1), { pos });
    this.pc.later();
  }

  close() {
    this._token++;
    this._emitPos.cancel();
    this.visible = false;
    this.book?.dispose?.();
    this.book = null;
    this._finishFx();
    this._dropCover();
    this._dropPre();
    this.hl?.detach();
    this.dd?.detach();
    this.pc?.stop();
    this.flow.innerHTML = '';
    this.blocks = [];
  }

  async showChapter(ch, opts = {}) {
    const token = ++this._token;
    const html = await this.book.getChapter(ch);
    if (token !== this._token) return;
    // для листания между главами запоминаем «снимок» текущей страницы до замены текста
    let old = null;
    let oldSnap = null;
    if (opts.flip && this.flow.firstChild && this._curlReady()) {
      this._finishFx();
      oldSnap = this._snap(this.page);
      if (oldSnap) this._curlCover(oldSnap);
    }
    if (!oldSnap && opts.flip && this.s.mode !== 'scroll' && /^flip/.test(this.s.animation) && this.cols <= 2 && this.flow.firstChild) {
      this._finishFx();
      old = { src: this.flow.cloneNode(true), page: this.page };
      old.src.removeAttribute('id');
      // старая страница остаётся на экране «снимком», пока грузится и вёрстается новая глава, —
      // иначе на кадр мелькает начало следующей главы
      this._dropCover();
      const cover = document.createElement('div');
      cover.className = 'flipcover';
      cover.style.cssText = `width:${this.pw}px;height:${this.H}px`;
      cover.append(old.src);
      this.viewport.append(cover);
      this._cover = cover;
    }
    this.ch = ch;
    this._lastPos = null;
    this._dropPre();
    this.flow.style.transition = 'none';
    this.lead = opts.lead ?? opts.pos?.ld ?? (await this._leadFor(ch));
    if (token !== this._token) return this._dropCover();
    this.tailEl = null;
    this._curHtml = html;
    this.flow.innerHTML = (this.lead ? '<div class="lead" aria-hidden="true"></div>' : '') + html;
    linkify(this.flow);
    this._hy(this.flow);
    this.blocks = collectBlocks(this.flow);
    this.blocks.forEach((b, i) => (b.dataset.b = i));
    this.sblocks = this.blocks;
    this._measure();
    // начало следующей главы для пустой колонки в конце этой (двухколоночный режим)
    this._tailHtml = null;
    if (this.cols === 2 && this.s.mode !== 'scroll' && ch < this.book.chapters.length - 1) {
      try {
        this._tailHtml = await this.book.getChapter(ch + 1);
      } catch {
        this._tailHtml = null;
      }
      if (token !== this._token) return this._dropCover();
    }
    await this._imagesReady();
    if (token !== this._token) {
      this._curl?.hide?.();
      return this._dropCover();
    }
    this._paginate();
    this.pc.live();
    // Глава открыта «с нуля» (содержание, поиск, закладка), а её начало лежит в правой колонке разворота, где слева —
    // конец предыдущей: показываем именно этот разворот, то есть последний разворот предыдущей главы с «хвостом»
    if (this.lead && this.minPage === 1 && !opts.atEnd && opts.flip !== 'next' && ch > 0 && this.s.mode !== 'scroll') {
      let raw = 0;
      const fr = this.flow.getBoundingClientRect();
      const pageOf = (rc) => Math.floor((rc.left - fr.left + 1) / this.step);
      if (opts.id) {
        let node = null;
        try {
          node = this.flow.querySelector('#' + CSS.escape(opts.id));
        } catch {
          /* некорректный идентификатор */
        }
        if (node) raw = pageOf(node.getBoundingClientRect());
      } else if (opts.pos?.b != null && this.blocks[opts.pos.b]) {
        const blk = this.blocks[opts.pos.b];
        const rc = [...rangeAtOffset(blk, opts.pos.o || 0).getClientRects()].find((x) => x.width + x.height > 0) || blk.getBoundingClientRect();
        raw = pageOf(rc);
      } else if (opts.pos?.f != null) raw = Math.round(opts.pos.f * (this.pages - 1));
      if (raw < 1) return this.showChapter(ch - 1, { atEnd: true });
    }
    this._curlGood = canSnap(this.flow, this.s.dropcap);
    this._paintHits();
    this.cb.chapter(ch);
    if (opts.atEnd) this.goPage(this.s.mode === 'scroll' ? Infinity : this.pages - 1, false);
    else if (opts.id && this.goId(opts.id)) {
      /* перешли к якорю */
    } else if (opts.pos) this.goPos(opts.pos);
    else this.goPage(this.lead ? 1 : 0, false);
    this._changed(true);
    if (oldSnap) {
      const mine = this._curlReady() && this.cols <= 2 ? this._snap(this.page) : null;
      if (mine && mine.width === oldSnap.width && mine.height === oldSnap.height) {
        this._playCurl(
          opts.flip === 'next'
            ? { A: oldSnap, B: mine, fwd: true, final: null }
            : { A: mine, B: oldSnap, fwd: false, final: null },
        );
      } else this._curl?.hide();
    }
    if (old) {
      const ok =
        this.cols <= 2 &&
        (opts.flip === 'next'
          ? this._flipCore({ earlier: old, later: { src: this.flow, page: 0 }, fwd: true, final: null })
          : this._flipCore({ earlier: { src: this.flow, page: this.page }, later: old, fwd: false, final: null }));
      if (!ok) this._dropCover();
    }
  }

  _dropCover() {
    this._cover?.remove();
    this._cover = null;
  }

  async _imagesReady() {
    const imgs = [...this.flow.querySelectorAll('img')];
    if (!imgs.length) return;
    await Promise.race([Promise.all(imgs.map((i) => i.decode().catch(() => {}))), sleep(1200)]);
  }

  _measure() {
    this.W = Math.max(50, this.viewport.clientWidth);
    this.H = Math.max(50, this.viewport.clientHeight);
    const gap = this.gap;
    let n = this.s.columns === 'auto' ? (this.W >= 1500 ? 3 : this.W >= 820 ? 2 : 1) : Number(this.s.columns) || 1;
    if (this.s.mode === 'scroll') n = 1;
    // ширина колонки не меньше 160px
    while (n > 1 && (this.W - (n - 1) * gap) / n < 160) n--;
    const colW = Math.floor((this.W - (n - 1) * gap) / n);
    this.cols = n;
    this.pw = n * colW + (n - 1) * gap;
    this.step = this.pw + gap;
    this.flow.style.setProperty('--w', this.pw + 'px');
    this.flow.style.setProperty('--cw', colW + 'px');
    this.flow.style.setProperty('--h', this.H + 'px');
  }

  /**
   * Со второй ли колонки начинается глава, если открыть её «с нуля» (из содержания, поиска…). Как в книге: если предыдущая
   * глава кончилась в левой колонке, эта продолжает в правой; иначе — с левой. Считаем цепочкой по главам от начала книги.
   */
  async _leadFor(ch) {
    this._measure();
    if (this.cols !== 2 || this.s.mode === 'scroll' || ch <= 0) return 0;
    const sig = [this.pw, this.H, this.gap, this._styleVer || 0].join('|');
    if (this._leadSig !== sig) {
      this._leadSig = sig;
      this._leadMap = new Map([[0, 0]]);
    }
    let i = ch;
    while (i > 0 && !this._leadMap.has(i)) i--;
    const token = this._token;
    for (; i < ch; i++) {
      const n = await this._columnsOf(i);
      if (token !== this._token || sig !== this._leadSig) return 0;
      this._leadMap.set(i + 1, ((this._leadMap.get(i) || 0) + n) % 2);
      await sleep(0); // не держим интерфейс
    }
    return this._leadMap.get(ch) || 0;
  }

  /** Сколько колонок займёт глава (без «ведущей»): меряем в скрытом блоке такой же вёрстки. */
  async _columnsOf(i) {
    const html = await this.book.getChapter(i);
    const colW = (this.pw - this.gap) / 2;
    const colStep = colW + this.gap;
    const box = document.createElement('div');
    box.className = 'book';
    box.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;transform:none;--w:${this.pw}px;--cw:${colW}px;--h:${this.H}px`;
    box.innerHTML = html;
    this._hy(box);
    this.viewport.append(box);
    try {
      const imgs = [...box.querySelectorAll('img')];
      if (imgs.length) await Promise.race([Promise.all(imgs.map((m) => m.decode().catch(() => {}))), sleep(600)]);
      const br = box.getBoundingClientRect();
      const blocks = collectBlocks(box);
      const last = blocks[blocks.length - 1];
      const rects = last ? last.getClientRects() : [];
      if (rects.length) return Math.floor((rects[rects.length - 1].left - br.left + 1) / colStep) + 1;
      return Math.max(1, Math.ceil((box.scrollWidth + this.gap) / colStep));
    } finally {
      box.remove();
    }
  }

  get minPage() {
    return this.lead && this.pages > 1 ? 1 : 0;
  }

  /** Мягкие переносы, если системные не работают (см. hyphen.js). */
  _hy(root) {
    if (this.s?.hyphens && !nativeHyphens()) hyphenateTree(root);
  }

  _watchPrev(p) {
    this._prevRO?.disconnect();
    this._prevRO = null;
    if (!p || typeof ResizeObserver === 'undefined') return;
    // картинка в предыдущей главе догрузилась и сдвинула текст — возвращаем текст на место
    let h = p.offsetHeight;
    this._prevRO = new ResizeObserver(() => {
      const nh = p.offsetHeight;
      const d = nh - h;
      h = nh;
      if (d && !this._rb && this.prevEl === p) this.viewport.scrollTop += d;
    });
    this._prevRO.observe(p);
  }

  _detachTail() {
    this._watchPrev(null);
    this.prevEl?.remove();
    this.prevEl = null;
    this.tailEl?.remove();
    this.tailEl = null;
    this.sblocks = this.blocks;
    this.tailBlocks = [];
  }

  /** Если в последнем развороте правая колонка пуста, показываем в ней начало следующей главы. */
  _attachTail() {
    this._detachTail();
    if (!this._tailHtml || this.cols !== 2 || this.s.mode === 'scroll' || !this.blocks.length) return;
    const last = this.blocks[this.blocks.length - 1];
    const rects = last.getClientRects();
    if (!rects.length) return;
    const fr = this.flow.getBoundingClientRect();
    const colStep = (this.pw - this.gap) / 2 + this.gap;
    const col = Math.floor((rects[rects.length - 1].left - fr.left + 1) / colStep);
    if (col % 2 !== 0) return; // последняя колонка — правая: пустоты нет
    const t = document.createElement('div');
    t.className = 'tail';
    t.setAttribute('aria-hidden', 'true');
    t.innerHTML = this._tailHtml;
    this._hy(t);
    t.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
    t.querySelectorAll('a').forEach((a) => {
      a.removeAttribute('href');
      a.removeAttribute('data-href');
      a.removeAttribute('data-ch');
    });
    this.flow.append(t);
    this.tailEl = t;
    // блоки «хвоста» нумеруются так же, как в самой следующей главе: по ним ставятся выделения на правой стороне
    this.tailBlocks = collectBlocks(t);
    this.tailBlocks.forEach((b, i) => (b.dataset.b = i));
    this.sblocks = [...this.blocks, ...this.tailBlocks];
  }

  // ------------------------------------------------ сплошная прокрутка между главами --
  /** Где в координатах прокрутки лежит текущая глава (соседние главы подклеены сверху и снизу). */
  _span(noPad = false) {
    const vp = this.viewport;
    const vr = vp.getBoundingClientRect();
    const base = vp.scrollTop - vr.top;
    const fr = this.flow.getBoundingClientRect();
    const top = this.prevEl ? this.prevEl.getBoundingClientRect().bottom + base : fr.top + base;
    let bottom = this.tailEl ? this.tailEl.getBoundingClientRect().top + base : fr.bottom + base;
    if (!this.tailEl && noPad) bottom -= parseFloat(getComputedStyle(this.flow).paddingBottom) || 0;
    return { top, height: Math.max(1, bottom - top) };
  }

  async _chapterHtml(i) {
    this._hc ||= new Map();
    if (this._hc.has(i)) return this._hc.get(i);
    const html = await this.book.getChapter(i);
    this._hc.set(i, html);
    if (this._hc.size > 6) this._hc.delete(this._hc.keys().next().value);
    return html;
  }

  _inertBox(html, cls) {
    const t = document.createElement('div');
    t.className = cls;
    t.setAttribute('aria-hidden', 'true');
    t.innerHTML = html;
    t.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
    t.querySelectorAll('a').forEach((a) => {
      a.removeAttribute('href');
      a.removeAttribute('data-href');
      a.removeAttribute('data-ch');
    });
    this._hy(t);
    return t;
  }

  /** Подклеивает следующую главу снизу и предыдущую сверху, чтобы читать без остановок на границах глав. */
  async _attachNeighbors() {
    const seq = (this._nbSeq = (this._nbSeq || 0) + 1);
    const ch = this.ch;
    const book = this.book;
    const [nh, ph] = await Promise.all([
      ch < book.chapters.length - 1 ? this._chapterHtml(ch + 1).catch(() => null) : null,
      ch > 0 ? this._chapterHtml(ch - 1).catch(() => null) : null,
    ]);
    if (seq !== this._nbSeq || this.book !== book || this.ch !== ch || this.s.mode !== 'scroll') return;
    this._putNext(nh);
    this._putPrev(ph);
  }

  _putNext(html) {
    this.tailEl?.remove();
    this.tailEl = null;
    this.tailBlocks = [];
    this.sblocks = this.blocks;
    if (!html) return;
    const t = this._inertBox(html, 'tail');
    this.flow.append(t);
    this.tailEl = t;
    this.tailBlocks = collectBlocks(t);
    this.tailBlocks.forEach((b, i) => (b.dataset.b = i));
    this.sblocks = [...this.blocks, ...this.tailBlocks];
  }

  _putPrev(html) {
    this.prevEl?.remove();
    this.prevEl = null;
    if (!html) return;
    const p = this._inertBox(html, 'prevch');
    this.flow.insertBefore(p, this.flow.firstChild);
    this.prevEl = p;
    this._watchPrev(p);
    // содержимое сместилось вниз — компенсируем, чтобы текст на экране остался на месте
    this.viewport.scrollTop += p.getBoundingClientRect().height;
  }

  _scrollCheck() {
    if (this._rb || !this.book || (!this.tailEl && !this.prevEl)) return;
    const vr = this.viewport.getBoundingClientRect();
    const vh = vr.height;
    if (this.tailEl && this.tailEl.getBoundingClientRect().top - vr.top <= vh * 0.3) return this._rebase(1);
    if (this.prevEl && this.prevEl.getBoundingClientRect().bottom - vr.top >= vh * 0.7) return this._rebase(-1);
  }

  /** Читаемая глава сменилась (дошли до следующей или вернулись в предыдущую): перестраиваем без скачка. */
  _rebase(dir) {
    const newCh = this.ch + dir;
    if (newCh < 0 || newCh >= this.book.chapters.length) return;
    const cache = this._hc;
    const newHtml = cache?.get(newCh);
    const oldHtml = this._curHtml;
    if (!newHtml || !oldHtml) return;
    this._rb = true;
    this._hc.set(this.ch, oldHtml);
    const vp = this.viewport;
    const vr = vp.getBoundingClientRect();
    // граница между главами на экране до перестройки
    const before = dir > 0 ? this.tailEl.getBoundingClientRect().top : this.prevEl.getBoundingClientRect().bottom;
    this._nbSeq = (this._nbSeq || 0) + 1;
    this._watchPrev(null);
    this.prevEl = null;
    this.tailEl = null;
    this.ch = newCh;
    this._lastPos = null;
    this._curHtml = newHtml;
    this.flow.innerHTML = newHtml;
    linkify(this.flow);
    this._hy(this.flow);
    this.blocks = collectBlocks(this.flow);
    this.blocks.forEach((b, i) => (b.dataset.b = i));
    this.sblocks = this.blocks;
    this.tailBlocks = [];
    if (dir > 0) {
      const p = this._inertBox(oldHtml, 'prevch');
      this.flow.insertBefore(p, this.flow.firstChild);
      this.prevEl = p;
      this._watchPrev(p);
    } else {
      this._putNext(oldHtml);
    }
    const after = dir > 0 ? this.prevEl.getBoundingClientRect().bottom : this.tailEl.getBoundingClientRect().top;
    vp.scrollTop += after - before;
    this.dd?.invalidate();
    this.hl?.invalidate();
    this.pc.live();
    this._paintHits();
    this.cb.chapter(newCh);
    this._rb = false;
    // дальнюю соседнюю главу подгружаем позже
    const seq = this._nbSeq;
    (async () => {
      try {
        const far = newCh + dir;
        if (far < 0 || far >= this.book.chapters.length) return;
        const html = await this._chapterHtml(far);
        if (seq !== this._nbSeq || this.ch !== newCh) return;
        if (dir > 0) this._putNext(html);
        else this._putPrev(html);
      } catch {
        /* соседней главы не будет */
      }
    })();
    this._changed(true);
  }

  _paginate() {
    this.dd?.invalidate();
    this.hl?.invalidate(); // вёрстка изменилась — строки выделений считаем заново
    this._detachTail();
    if (this.lead && (this.cols !== 2 || this.s.mode === 'scroll')) {
      this.flow.querySelector(':scope > .lead')?.remove();
      this.lead = 0;
    }
    if (this.s.mode === 'scroll') {
      this.pages = 1;
      this.page = 0;
      this.flow.style.transform = '';
      this._attachNeighbors();
      return;
    }
    this.viewport.scrollTop = 0;
    const sw = this.flow.scrollWidth;
    this.pages = Math.max(1, Math.round((sw + this.gap) / this.step));
    this._attachTail();
  }

  /** Изменилась только высота окна (полный экран): перевёрстываем текущую главу, нумерацию всей книги не пересчитываем. */
  refit() {
    if (!this.book || !this.visible) return;
    const { W, H } = this;
    this._measure();
    if (W === this.W && H === this.H) return;
    this.keepCount = true;
    this.W = W;
    this.H = H;
    try {
      this.relayout();
    } finally {
      this.keepCount = false;
    }
  }

  relayout(pos) {
    if (!this.book || !this.visible) return;
    // идёт листание: перевёрстку (после загрузки картинки, смены размера) откладываем до конца анимации,
    // иначе она сбрасывает лист посреди движения
    if (this._fx) {
      this._dbg('relayout отложен');
      return this._relayoutLater();
    }
    this._dbg('relayout');
    this._dropPre();
    pos = pos || this._lastPos || this.getPos();
    this._measure();
    this._paginate();
    if (!this.keepCount) this.pc.reset(); // вёрстка изменилась — страницы всей книги считаем заново
    this.pc.live();
    this.pc.later();
    if (pos) this.goPos(pos);
    this._changed();
  }

  // ------------------------------------------------------------------ позиция --
  getPos() {
    if (!this.book || !this.blocks.length) return this.book ? { ch: this.ch, b: 0, o: 0, f: 0 } : null;
    const r = this.viewport.getBoundingClientRect();
    const f = this._fraction();
    this.root.classList.add('probing'); // панели меню не должны перехватывать точку
    let hit = null;
    try {
      for (const dy of [4, 12, 24, 40, 64]) {
        const range = caretRangeAt(r.left + 6, r.top + dy);
        if (range && this.flow.contains(range.startContainer)) {
          hit = range;
          break;
        }
      }
    } finally {
      this.root.classList.remove('probing');
    }
    for (const range of hit ? [hit] : []) {
      const node = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
      const block = node && node.closest ? node.closest('[data-b]:not(.tail *)') : null;
      if (!block || !this.flow.contains(block)) continue;
      const pos = {
        ch: this.ch,
        b: Number(block.dataset.b),
        o: textOffsetIn(block, range.startContainer, range.startOffset),
        f,
        ld: this.lead,
      };
      this._lastPos = pos;
      return pos;
    }
    // запасной вариант: первый блок, начало которого уже на странице
    const vr = r;
    for (const b of this.blocks) {
      const br = b.getBoundingClientRect();
      if (br.bottom > vr.top && br.right > vr.left && br.left < vr.right) {
        return { ch: this.ch, b: Number(b.dataset.b), o: 0, f, ld: this.lead };
      }
    }
    return { ch: this.ch, b: 0, o: 0, f };
  }

  _fraction() {
    if (this.s.mode === 'scroll') {
      const sp = this._span(true);
      const max = sp.height - this.viewport.clientHeight;
      return max > 0 ? clamp((this.viewport.scrollTop - sp.top) / max, 0, 1) : 0;
    }
    return this.pages > 1 ? this.page / (this.pages - 1) : 0;
  }

  percent(page = this.page) {
    if (!this.book) return 0;
    let frac;
    if (this.s.mode === 'scroll') {
      const sp = this._span(true);
      frac = sp.height > 0 ? (this.viewport.scrollTop - sp.top + this.viewport.clientHeight) / sp.height : 1;
    } else frac = (page + 1) / this.pages;
    const len = this.book.chapters[this.ch].len;
    return clamp((this.cum[this.ch] + len * clamp(frac, 0, 1)) / this.total, 0, 1);
  }

  _pageOfRect(rect) {
    const fr = this.flow.getBoundingClientRect();
    return clamp(Math.floor((rect.left - fr.left + 1) / this.step), 0, this.pages - 1);
  }

  _scrollToRect(rect) {
    const vr = this.viewport.getBoundingClientRect();
    this.viewport.scrollTop += rect.top - vr.top - 4;
  }

  goPos(pos) {
    if (!pos) return this.goPage(0, false);
    const block = pos.b != null ? this.blocks[pos.b] : null;
    if (block) return this._goBlockOffset(block, pos.o || 0);
    if (pos.f != null) {
      if (this.s.mode === 'scroll') {
        const sp = this._span(true);
        this.viewport.scrollTop = sp.top + Math.max(0, sp.height - this.viewport.clientHeight) * pos.f;
        return;
      }
      return this.goPage(Math.round(pos.f * (this.pages - 1)), false);
    }
    this.goPage(0, false);
  }

  _goBlockOffset(block, offset) {
    const range = rangeAtOffset(block, offset);
    let rect = [...range.getClientRects()].find((r) => r.width + r.height > 0);
    if (!rect) rect = block.getBoundingClientRect();
    if (this.s.mode === 'scroll') this._scrollToRect(rect);
    else this.goPage(this._pageOfRect(rect), false);
  }

  goId(id) {
    let node = null;
    try {
      node = this.flow.querySelector('#' + CSS.escape(id));
    } catch {
      /* некорректный идентификатор */
    }
    if (!node) return false;
    const rect = node.getBoundingClientRect();
    if (this.s.mode === 'scroll') this._scrollToRect(rect);
    else this.goPage(this._pageOfRect(rect), false);
    return true;
  }

  goPage(p, animate = true) {
    if (this.s.mode === 'scroll') {
      const sp = this._span(true);
      this.viewport.scrollTop = sp.top + (p === Infinity ? Math.max(0, sp.height - this.viewport.clientHeight) : 0);
      return this._changed();
    }
    p = clamp(p, this.minPage, this.pages - 1);
    this._tGo = performance.now();
    if (this._fx && p === this.page && !animate) return this._dbg('goPage на ту же страницу во время листания — пропущен');
    this._finishFx();
    const from = this.page;
    const want = animate && from !== p ? this.s.animation : 'none';
    if (/^flip/.test(want) && Math.abs(p - from) === 1 && this._flip(from, p)) {
      this.page = p;
      return this._changed();
    }
    const anim = /^flip/.test(want) ? 'slide' : want;
    this.flow.style.transition = anim === 'slide' ? 'transform .2s ease-out' : 'none';
    this.flow.style.transform = `translate3d(${-p * this.step}px,0,0)`;
    if (anim === 'fade') this.flow.animate?.([{ opacity: 0.1 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    this.page = p;
    this._changed();
  }

  /** Диагностика листания: пометки по времени от начала движения (включается в настройках). */
  _curlOverlay(c) {
    const s = this.s;
    const e = s.texOver && s.texture && s.texture !== 'none' ? texLoad(s.texture, s.texMode) : null;
    if (!e || !e.ok || e.none) { c.setOverlay(null); return; }
    const bm = texBlend(s, '');
    c.setOverlay(e.img, Math.max(0, Math.min(100, s.texAlpha ?? 100)) / 100, bm === 'screen' ? 1 : bm === 'multiply' ? 2 : 0, texSize(s, e.img));
  }

  _diagHeader() {
    const s = this.s;
    let gpu = '?';
    try {
      const g = this._curl?.gl;
      const x = g?.getExtension('WEBGL_debug_renderer_info');
      gpu = x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g?.getParameter(g.RENDERER);
    } catch { /* ничего */ }
    const sr = this.stage.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    return [
      `UA: ${navigator.userAgent}`,
      `экран ${screen.width}x${screen.height}, окно ${innerWidth}x${innerHeight}, dpr ${window.devicePixelRatio}, снимок ${Math.round(sr.width * dpr)}x${Math.round(sr.height * dpr)} px (${Math.round((sr.width * dpr * sr.height * dpr * 4) / 1048576)} МБ)`,
      `GPU: ${gpu}; curlGood=${this._curlGood} cols=${this.cols} pw=${this.pw} H=${this.H}`,
      `анимация=${s.animation} шрифт=${s.fontFamily} размер=${s.fontSize}`,
      `текстура=${s.texture} режим=${s.texMode} поверх=${s.texOver} альфа=${s.texAlpha} масштаб=${s.texScale}; выделения реализм=${s.hlReal} смешение=${s.hlBlend}`,
    ].join('\n');
  }

  _dbg(name) {
    if (diag.on && !this._trace) diag.log('  · ' + name);
    const t = this._trace;
    if (t) return t.marks.push(`${Math.round(performance.now() - t.t0)}мс ${name}`);
    // до начала листания (снимки страниц): запоминаем последние события, чтобы показать их в отчёте
    if (this.s?.flipDebug) (this._early ||= []).push([performance.now(), name]);
    if (this._early?.length > 8) this._early.shift();
  }

  _traceStart(info) {
    if (!this.s?.flipDebug) return (this._trace = null);
    const t = { t0: performance.now(), info, marks: [], dts: [], lt: [] };
    for (const [at, n] of this._early || []) if (t.t0 - at < 1500) t.marks.push(`${Math.round(at - t.t0)}мс ${n}`);
    this._early = [];
    try {
      t.po = new PerformanceObserver((l) => l.getEntries().forEach((e) => t.lt.push(`долгая задача ${Math.round(e.duration)}мс @${Math.round(e.startTime - t.t0)}`)));
      t.po.observe({ entryTypes: ['longtask'] });
    } catch {
      /* нет longtask */
    }
    this._trace = t;
    return t;
  }

  _traceEnd(reason, stack) {
    const t = this._trace;
    if (!t) return;
    this._trace = null;
    try {
      t.po?.disconnect();
    } catch {
      /* ничего */
    }
    const dts = t.dts;
    const worst = dts.reduce((m, v) => Math.max(m, v), 0);
    const lines = [
      `листание: ${t.info}`,
      `итог: ${reason}${stack ? ' ← ' + stack : ''}`,
      `кадров: ${dts.length}, самый долгий кадр: ${Math.round(worst)}мс, всего: ${Math.round(performance.now() - t.t0)}мс`,
      ...t.lt.slice(0, 6),
      ...t.marks.slice(0, 14),
    ];
    diag.log(lines.slice(0, 3).join('\n'));
    return;
    // eslint-disable-next-line no-unreachable
    let box = document.getElementById('flipdbg');
    if (!box) {
      box = document.createElement('pre');
      box.id = 'flipdbg';
      box.style.cssText = 'position:fixed;left:6px;top:46px;z-index:99999;max-width:92vw;margin:0;padding:8px 10px;background:rgba(0,0,0,.82);color:#9f9;font:11px/1.35 monospace;white-space:pre-wrap;border-radius:8px;user-select:text';
      box.addEventListener('click', () => box.remove());
      document.body.append(box);
    }
    box.textContent = lines.join('\n');
  }

  _finishFx() {
    this._fx?.();
    this.viewport.querySelectorAll(':scope > .flipfx').forEach((n) => n.remove());
  }

  _flip(from, to) {
    if (this.cols > 2) return false;
    const a = Math.min(from, to);
    if (this._curlReady()) {
      this._inFlip = true;
      let A; let B;
      try { A = this._snap(a); B = this._snap(a + 1); } finally { this._inFlip = false; }
      if (A && B) {
        this._playCurl({ A, B, fwd: to > from, final: to });
        return true;
      }
    }
    const pre = this._pre;
    this._pre = null;
    if (pre && to > from && pre.key === this._preKey()) {
      pre.flip.start();
      return true;
    }
    if (pre) pre.flip.fx.remove();
    return this._flipCore({
      earlier: { src: this.flow, page: a },
      later: { src: this.flow, page: a + 1 },
      fwd: to > from,
      final: to,
    });
  }

  /**
   * Листание «как в книге» для одной и двух колонок (и между главами).
   * Лист состоит из нескольких вертикальных полосок, вложенных друг в друга: каждая следующая повёрнута
   * чуть дальше предыдущей, поэтому страница изгибается дугой (в середине движения изгиб сильнее всего).
   * Передняя сторона — «ранняя» страница, обратная — «поздняя»; для одной колонки обратная сторона — бумага.
   * earlier/later: { src: элемент-источник, page }, fwd — листаем вперёд, final — страница живого текста после
   * анимации (null — живой текст уже стоит как надо, например при смене главы).
   */
  _flipCore(args) {
    const f = this._buildFlip(args);
    if (!f) return false;
    f.start();
    return true;
  }

  // ------------------------------------------------- WebGL-листание (снимки страниц) --
  _curlReady() {
    if (this.s.animation !== 'flip' || this.s.dropcap || !this._curlGood || this.cols > 2 || this.s.mode === 'scroll') return false;
    if (!this._curl) {
      try {
        this._curl = new PageCurl(this.stage);
      } catch {
        this._curl = { ok: false };
      }
    }
    return !!this._curl.ok;
  }

  statusEls() {
    const st = this.status;
    return [st.title, st.page, st.pct, this.root.querySelector('#st-clock')].filter(Boolean);
  }

  /** На время снимка подставляем в строку статуса значения той страницы, которую снимаем. Возвращает «откат». */
  _statusSave(page) {
    if (page === this.page || !this.book) return null;
    const st = this.status;
    const old = [st.page.textContent, st.pct.textContent, st.line ? st.line.style.width : ''];
    const p = this.percent(page);
    st.page.textContent = `${page + 1} / ${this.pages}`;
    st.pct.textContent = (p * 100).toFixed(1).replace('.', ',') + '%';
    if (st.line) st.line.style.width = (p * 100).toFixed(2) + '%';
    return () => {
      st.page.textContent = old[0];
      st.pct.textContent = old[1];
      if (st.line) st.line.style.width = old[2];
    };
  }

  /** Картинка блока с обводкой/тенью дозагрузилась — пересобираем снимки. */
  _blockReady() {
    clearTimeout(this._blkTimer);
    this._blkTimer = setTimeout(() => {
      if (this._fx) return this._blockReady();
      // пересобираем только снимки, где заголовок рисовался запасным способом; остальные годны
      if (this._snaps) for (const [k, v] of [...this._snaps]) if (v._fb) this._snaps.delete(k);
      this._prefetchSnaps();
    }, 30);
  }

  _snapKey(page, ch) {
    // положение области текста на экране тоже в ключе: поля/отступы могут измениться без перевёрстки
    const sr = this.stage.getBoundingClientRect();
    const vr = this.viewport.getBoundingClientRect();
    return [
      ch ?? this.ch, page, this.pw, this.H, this.step, this.cols, this._styleVer || 0, window.devicePixelRatio || 1, this.hl?.ver || 0, this.dd?.ver || 0, this.lead, this.tailEl ? 1 : 0,
      Math.round((vr.left - sr.left) * 100), Math.round((vr.top - sr.top) * 100), Math.round(sr.width * 100), Math.round(sr.height * 100),
    ].join('|');
  }

  _snap(page, ch) {
    if (!this._snaps) this._snaps = new Map();
    const key = this._snapKey(page, ch);
    let cv = this._snaps.get(key);
    if (cv) { if (diag.on) diag.log(`  снимок стр.${page}: из кэша`); return cv; }
    const saved = this._statusSave(page);
    const ts = performance.now();
    try {
      cv = snapPage(this, page, Math.min(3, window.devicePixelRatio || 1));
    } catch (e) {
      console.warn('snap', e);
      return null;
    } finally {
      saved?.();
    }
    this._dbg(`снимок стр.${page} за ${Math.round(performance.now() - ts)}мс`);
    if (diag.on) diag.log(`  снимок стр.${page}: ${Math.round(performance.now() - ts)}мс ${this._inFlip ? '(ПО ТРЕБОВАНИЮ, в момент листания!)' : '(заранее)'} ${cv._prof || ''}${cv._fb ? ' [заголовок запасным способом]' : ''}`);
    this._snaps.set(key, cv);
    while (this._snaps.size > 5) this._snaps.delete(this._snaps.keys().next().value);
    return cv;
  }

  _paperColor() {
    const m = /(\d+)[^\d]+(\d+)[^\d]+(\d+)/.exec(getComputedStyle(this.root).backgroundColor || '');
    const c = m ? [m[1], m[2], m[3]].map((x) => x / 255) : [0.98, 0.96, 0.9];
    return c;
  }

  /** Показать снимок поверх живого текста (пока он меняется под ним). */
  _curlCover(A) {
    const c = this._curl;
    this._curlOverlay(c);
    c.setup(A, A, A.width / (A._dpr || 1), A.height / (A._dpr || 1), this.cols === 2, this._spineX());
    c.render(0);
    c.show();
  }

  /**
   * Анимация загиба. A — ранняя страница, B — поздняя; fwd — листаем от A к B.
   * final — страница живого текста после анимации (null — уже стоит как надо).
   */
  _playCurl({ A, B, fwd, final, covered }) {
    const c = this._curl;
    this._finishFx();
    this._traceStart(`${fwd ? 'вперёд' : 'назад'}, страница ${this.page}, глава ${this.ch}, lead ${this.lead}, хвост ${this.tailEl ? 1 : 0}, итог-страница ${final}`);
    const two = this.cols === 2;
    // вперёд сворачивается правая страница, назад — левая (зеркально), как в AlReader
    const [leaf, under] = fwd ? [A, B] : [B, A];
    this._curlOverlay(c);
    const tS = performance.now();
    c.setup(leaf, under, leaf.width / (leaf._dpr || 1), leaf.height / (leaf._dpr || 1), this.cols === 2, this._spineX(), !fwd);
    c.render(0);
    c.show();
    const dg = diag.on ? { rs: [], t: [], first: 0 } : null;
    if (dg) diag.log(`листание ${fwd ? 'вперёд' : 'назад'} стр.${this.page}: от тапа до старта кривой ${Math.round(performance.now() - (this._tGo || tS))}мс; setup+render0 ${Math.round(performance.now() - tS)}мс (GPU-текстуры: из кэша ${c.stat?.hit}, залито ${c.stat?.up}, ${c.stat?.ms}мс)`);
    // живой текст переключаем сразу — он закрыт непрозрачным холстом
    if (final != null) {
      this.flow.style.transition = 'none';
      this.flow.style.transform = `translate3d(${-final * this.step}px,0,0)`;
    }
    this._dropCover();
    const D = 700;
    let done = false;
    let raf = 0;
    let t0 = 0;
    const ease = (k) => k; // как в AlReader: равномерно
    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      this._fx = null;
      c.render(1);
      if (dg && dg.t.length > 1) {
        const iv = dg.t.slice(1).map((v, i) => v - dg.t[i]).sort((a, b) => a - b);
        const q = (p) => iv[Math.min(iv.length - 1, Math.floor(iv.length * p))];
        const rs = dg.rs.slice().sort((a, b) => a - b);
        diag.log(`  кадров ${dg.t.length}, интервал: медиана ${q(0.5).toFixed(1)} p95 ${q(0.95).toFixed(1)} макс ${iv[iv.length - 1].toFixed(1)}мс; >25мс: ${iv.filter((v) => v > 25).length}; render() на CPU: средн ${(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(1)} макс ${rs[rs.length - 1].toFixed(1)}мс`);
      }
      this._traceEnd('доиграла до конца');
      requestAnimationFrame(() => requestAnimationFrame(() => { c.hide(); this.root.classList.remove('flipping'); }));
    };
    // время идёт по кадрам, а не по часам: если главный поток «встал» (тяжёлая страница — картинка, много ссылок),
    // анимация продолжится с того же места, а не перескочит сразу в конец
    let el = 0;
    const tick = (now) => {
      if (done) return;
      if (!t0) t0 = now;
      if (this._trace) this._trace.dts.push(now - t0 || 0);
      el += Math.min(now - t0, 34);
      t0 = now;
      const k = Math.min(1, el / D);
      const e = ease(k);
      const r0 = dg ? performance.now() : 0;
      c.render(e);
      if (dg) {
        if (!dg.first) { dg.first = now; diag.log(`  первый кадр через ${Math.round(performance.now() - (this._tGo || tS))}мс после тапа`); }
        dg.rs.push(performance.now() - r0);
        dg.t.push(now);
      }
      if (k >= 1) finish();
      else raf = requestAnimationFrame(tick);
    };
    this._fx = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      this._fx = null;
      this._traceEnd('ОБОРВАНА', (new Error().stack || '').split('\n').slice(2, 5).map((l) => l.trim().replace(/\(?https?:\/\/[^/]+\//, '(')).join(' | '));
      c.hide();
      this.root.classList.remove('flipping');
    };
    this.root.classList.add('flipping'); // слой текстуры поверх текста на время листания прячем (в снимке она уже есть)
    raf = requestAnimationFrame(tick);
  }

  _spineX() {
    const sr = this.stage.getBoundingClientRect();
    const vr = this.viewport.getBoundingClientRect();
    return vr.left - sr.left + this.pw / 2;
  }

  _prefetchSnaps() {
    clearTimeout(this._preTimer);
    if (!this._curlGood || this.s.animation !== 'flip' || !this.visible || this.cols > 2 || this.s.mode === 'scroll') return;
    const key = this._snapKey(this.page);
    const todo = [this.page, this.page + 1, this.page - 1].filter((p) => p >= 0 && p < this.pages);
    const run = (i) => {
      if (i >= todo.length || key !== this._snapKey(this.page)) return;
      if (this._fx) { this._preTimer = setTimeout(() => run(i), 150); return; } // идёт листание — подождём, не мешая анимации
      const sc = this._snap(todo[i]);
      if (diag.on && sc && this._curl?.ok) { const u = this._curl.prep(sc); if (u) diag.log(`  заливка в GPU стр.${todo[i]}: ${u}мс`); }
      else if (sc && this._curl?.ok) this._curl.prep(sc);
      this._preTimer = setTimeout(() => run(i + 1), 40);
    };
    this._preTimer = setTimeout(() => run(0), 100);
  }

  /** Лист для следующей страницы собираем заранее, в простое, — тогда в момент листания нет ни вёрстки, ни «подвисания». */
  _prefetchFlip() {
    clearTimeout(this._preTimer);
    if (!this.book || !this.visible || this.s.mode === 'scroll' || !/^flip/.test(this.s.animation)) return;
    if (this.cols > 2 || this.page >= this.pages - 1 || this._fx) return;
    this._preTimer = setTimeout(() => {
      if (this._fx || !this.book || this._pre) return;
      const key = this._preKey();
      const flip = this._buildFlip({
        earlier: { src: this.flow, page: this.page },
        later: { src: this.flow, page: this.page + 1 },
        fwd: true,
        final: this.page + 1,
      });
      if (flip) this._pre = { key, flip };
    }, 220);
  }

  _preKey() {
    return [this.ch, this.page, this.pw, this.H, this.step, this.cols, this._styleVer || 0, this.s.animation].join('|');
  }

  _dropPre() {
    clearTimeout(this._preTimer);
    this._snaps?.clear();
    if (this._pre) {
      this._pre.flip.fx.remove();
      this._pre = null;
    }
  }

  _buildFlip({ earlier, later, fwd, final }) {
    const n = this.cols;
    if (n > 2 || !this.flow.animate) return null;
    const count = this.flow.getElementsByTagName('*').length;
    if (count > 7000) return null;
    const two = n === 2;
    const { pw, step, H } = this;
    const half = two ? pw / 2 : pw;
    // чем тяжелее глава, тем меньше полосок (каждая — копия текста): 1 полоска — плоский лист
    let S = Math.min(6, Math.floor(12000 / (count * (two ? 2 : 1))));
    if (S < 3 || this.s.animation === 'flip1') S = 1;
    const w = half / S;

    const fx = document.createElement('div');
    fx.className = 'flipfx';
    fx.style.cssText = `width:${pw}px;height:${H}px;perspective:${Math.round(pw * 2.4)}px;perspective-origin:${two ? half : 0}px 50%`;
    const clone = (side, offset) => {
      const c = side.src.cloneNode(true);
      c.removeAttribute('id');
      c.classList.add('clone');
      c.style.transition = 'none';
      c.style.transform = `translate3d(${-(side.page * step + offset)}px,0,0)`;
      return c;
    };
    const strips = [];
    let parent = fx;
    const shade2 = (cls) => {
      const d = document.createElement('div');
      d.className = 'sh ' + cls;
      return d;
    };
    const mk = (cls, width, content) => {
      const d = document.createElement('div');
      d.className = 'ff ' + cls;
      d.style.width = width + 'px';
      if (content) d.append(content);
      const l = shade2('l');
      const r = shade2('r');
      d.append(l, r);
      d.shL = l;
      d.shR = r;
      return d;
    };
    for (let k = 0; k < S; k++) {
      const strip = document.createElement('div');
      strip.className = 'leaf';
      strip.style.cssText = `left:${k === 0 ? (two ? half : 0) : w}px;width:${w}px`;
      const front = mk('front', w + 1, clone(earlier, (two ? half : 0) + k * w));
      const back = two ? mk('back', w + 1, clone(later, half - (k + 1) * w)) : mk('back paper', w + 1, null);
      strip.append(front, back);
      parent.append(strip);
      strips.push({ strip, front, back });
      parent = strip;
    }
    const cast = document.createElement('div');
    cast.className = 'cast';
    cast.style.cssText = `left:${two ? half : 0}px;width:${half}px`;
    fx.prepend(cast);
    let oldLeft = null;
    if (two) {
      oldLeft = mk('oldleft', half, clone(earlier, 0));
      fx.prepend(oldLeft);
    }
    // подложка — «поздний» разворот: либо живой текст, либо его снимок (если живой уже другой главы)
    let revealLive = null;
    if (later.src === this.flow) {
      // живой текст переключаем на «поздний» разворот только после того, как лист уже нарисован
      // (он целиком закрывает прежний разворот), иначе на кадр мелькает новая страница
      this.flow.style.transition = 'none';
      revealLive = () => (this.flow.style.transform = `translate3d(${-later.page * step}px,0,0)`);
    } else {
      const base = mk('base', pw, clone(later, 0));
      base.style.left = '0';
      base.shL.remove();
      base.shR.remove();
      fx.prepend(base);
    }
    fx.classList.add('pre'); // скрыт, пока не начнётся листание
    this.viewport.append(fx);

    const start = () => {
    fx.classList.remove('pre');
    // Вся анимация — на композиторе (transform и opacity), заранее рассчитанные ключевые кадры:
    // главный поток не участвует, поэтому лист не «замирает», даже если страница занята вёрсткой.
    const BEND = 46; // максимальный изгиб, градусов
    const DUR = 560;
    const N = 28;
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const shade = (d) => 0.5 * Math.abs(Math.sin((d * Math.PI) / 180));
    const kf = { strip: strips.map(() => []), fl: strips.map(() => []), fr: strips.map(() => []), bl: strips.map(() => []), br: strips.map(() => []), cast: [], old: [] };
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const e = ease(u);
      const p = fwd ? e : 1 - e;
      const deg = 180 * p;
      const bend = BEND * Math.sin(Math.PI * p);
      const per = S > 1 ? bend / (S - 1) : 0;
      let abs = deg - (S > 1 ? bend / 2 : 0);
      const A = [];
      strips.forEach((st, k) => {
        if (k > 0) abs += per;
        A.push(abs);
        kf.strip[k].push({ offset: u, transform: `rotateY(${-(k === 0 ? abs : per)}deg)` });
      });
      const J = [shade(A[0]), ...A.slice(1).map((v, k) => shade((v + A[k]) / 2)), shade(A[S - 1])];
      strips.forEach((st, k) => {
        kf.fl[k].push({ offset: u, opacity: J[k] });
        kf.fr[k].push({ offset: u, opacity: J[k + 1] });
        // обратная сторона отражена: её левый край — внешний край полоски
        kf.bl[k].push({ offset: u, opacity: J[k + 1] });
        kf.br[k].push({ offset: u, opacity: J[k] });
      });
      kf.cast.push({ offset: u, opacity: 0.75 * Math.sin(Math.PI * p) });
      kf.old.push({ offset: u, opacity: p > 0.5 ? 0.5 * Math.pow((p - 0.5) * 2, 2) : 0 });
    }
    const opts = { duration: DUR, easing: 'linear', fill: 'forwards' };
    const anims = [];
    strips.forEach((st, k) => {
      anims.push(st.strip.animate(kf.strip[k], opts));
      anims.push(st.front.shL.animate(kf.fl[k], opts), st.front.shR.animate(kf.fr[k], opts));
      anims.push(st.back.shL.animate(kf.bl[k], opts), st.back.shR.animate(kf.br[k], opts));
    });
    anims.push(cast.animate(kf.cast, opts));
    if (oldLeft) {
      oldLeft.shL.remove();
      anims.push(oldLeft.shR.animate(kf.old, opts));
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      this._fx = null;
      anims.forEach((x) => x.cancel());
      if (revealLive && final == null) revealLive();
      if (final != null) this.flow.style.transform = `translate3d(${-final * step}px,0,0)`;
      this._dropCover();
      // убираем лист на следующем кадре, когда живой текст уже нарисован, — без мерцания
      requestAnimationFrame(() => fx.remove());
    };
    this._fx = finish;
    anims[0].finished.then(finish, () => {});
    // два кадра на прорисовку листа, затем открываем то, что под ним
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (done) return;
        revealLive?.();
        this._dropCover();
      }),
    );
    };
    return { fx, start };
  }

  _changed(immediate) {
    this.hl?.schedule();
    this.dd?.schedule();
    this._updateStatus();
    this.cb.page();
    // во время листания снимки соседних страниц собираем уже после него (run в _prefetchSnaps ждёт конца анимации)
    if (this._curlGood && this.s.animation === 'flip') this._prefetchSnaps();
    else if (!this._fx && !this._pre) this._prefetchFlip();
    if (immediate) this._emitPos.flush();
    else this._emitPos();
  }

  _updateStatus() {
    if (!this.book) return;
    const st = this.status;
    const p = this.percent();
    st.title.textContent = this.book.titleFor(this.ch);
    st.page.textContent = this.s.mode === 'scroll' ? '' : `${this.page + 1} / ${this.pages}`;
    st.pct.textContent = (p * 100).toFixed(1).replace('.', ',') + '%';
    if (st.line) st.line.style.width = (p * 100).toFixed(2) + '%';
  }

  // ------------------------------------------------------------------ навигация --
  async next() {
    if (!this.book) return;
    if (this.s.mode === 'scroll') {
      const vp = this.viewport;
      if (vp.scrollTop + vp.clientHeight < vp.scrollHeight - 4) {
        vp.scrollBy({ top: Math.round(vp.clientHeight * 0.9), behavior: 'smooth' });
        return;
      }
      return this.nextChapter();
    }
    if (this.page < this.pages - 1) return this.goPage(this.page + 1);
    return this.nextChapter();
  }

  async prev() {
    if (!this.book) return;
    if (this.s.mode === 'scroll') {
      const vp = this.viewport;
      if (vp.scrollTop > 4) {
        vp.scrollBy({ top: -Math.round(vp.clientHeight * 0.9), behavior: 'smooth' });
        return;
      }
      return this.ch > 0 ? this.showChapter(this.ch - 1, { atEnd: true }) : this.cb.toast('Начало книги');
    }
    if (this.page > this.minPage) return this.goPage(this.page - 1);
    if (this.ch > 0) return this.showChapter(this.ch - 1, { atEnd: true, flip: 'prev' });
    this.cb.toast('Начало книги');
  }

  /** Пролистать несколько страниц (внутри главы; на границе — переход в соседнюю главу). */
  async skipPages(n) {
    if (!this.book) return;
    if (this.s.mode === 'scroll') {
      this.viewport.scrollBy({ top: n * this.viewport.clientHeight * 0.9, behavior: 'smooth' });
      return;
    }
    const target = this.page + n;
    if (target >= this.minPage && target < this.pages) return this.goPage(target);
    if (n > 0) return this.nextChapter();
    if (this.ch > 0) return this.showChapter(this.ch - 1, { atEnd: true, flip: 'prev' });
    return this.goPage(0);
  }

  async nextChapter() {
    if (this.ch < this.book.chapters.length - 1) {
      // на последнем развороте в правой колонке уже видно начало следующей главы — продолжаем с неё
      const lead = this.tailEl && this.page === this.pages - 1 ? 1 : undefined;
      // (если глава открыта подряд, берём ту же чётность, что и при открытии из содержания)
      await this.showChapter(this.ch + 1, { flip: 'next', lead });
      return true;
    }
    this.cb.toast('Конец книги');
    return false;
  }

  async skipChapter(dir) {
    if (dir > 0) return this.nextChapter();
    const atStart = this.s.mode === 'scroll' ? this.viewport.scrollTop < this._span().top + 4 : this.page <= this.minPage;
    if (!atStart) return this.goPage(0);
    if (this.ch > 0) return this.showChapter(this.ch - 1, { flip: 'prev' });
  }

  async goPercent(f) {
    const target = clamp(f, 0, 1) * this.total;
    let ch = 0;
    while (ch < this.book.chapters.length - 1 && this.cum[ch + 1] <= target) ch++;
    const len = this.book.chapters[ch].len;
    const frac = clamp((target - this.cum[ch]) / len, 0, 1);
    if (ch === this.ch) return this.goPos({ f: frac });
    await this.showChapter(ch, { pos: { f: frac } });
  }

  /** Переход к точке книги (оглавление, закладка, поиск) с запоминанием места «откуда». */
  async jump(target, { remember = true } = {}) {
    if (remember) this._pushHistory();
    if (target.ch === this.ch && !target.force) {
      if (target.id && this.goId(target.id)) return this._changed(true);
      if (target.b != null) this.goPos(target);
      else if (!target.id) this.goPage(0, false);
      return this._changed(true);
    }
    await this.showChapter(target.ch, { id: target.id, pos: target.b != null ? target : null });
  }

  _pushHistory() {
    const pos = this.getPos();
    if (!pos) return;
    this.history.push(pos);
    if (this.history.length > 30) this.history.shift();
    this.cb.history(this.history.length);
  }

  async goBack() {
    const pos = this.history.pop();
    this.cb.history(this.history.length);
    if (!pos) return;
    if (pos.ch === this.ch) {
      this.goPos(pos);
      this._changed(true);
    } else await this.showChapter(pos.ch, { pos });
  }

  // --------------------------------------------------------------- вспомогательное --
  excerpt(len = 110) {
    const pos = this.getPos();
    const block = pos && this.blocks[pos.b];
    if (!block) return '';
    let t = block.textContent.slice(pos.o || 0).replace(/\s+/g, ' ').trim();
    if (t.length < 30) {
      const next = this.blocks[pos.b + 1];
      if (next) t += ' ' + next.textContent.replace(/\s+/g, ' ').trim();
    }
    return t.length > len ? t.slice(0, len).trimEnd() + '…' : t;
  }

  _rangeFor(block, offset, length) {
    const rg = rangeAtOffset(block, offset);
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let n;
    let sum = 0;
    const end = offset + length;
    while ((n = w.nextNode())) {
      const len = plainLen(n.nodeValue);
      if (sum + len >= end) {
        rg.setEnd(n, rawIndex(n.nodeValue, end - sum));
        break;
      }
      sum += len;
    }
    return rg;
  }

  /** Подсветка текущего найденного слова. */
  flash(block, offset, length) {
    if (!globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
    try {
      CSS.highlights.set('found', new Highlight(this._rangeFor(block, offset, length)));
    } catch {
      /* подсветка необязательна */
    }
  }

  /** Подсветка всех совпадений в текущей главе: provider(ch) -> [{b, o, len}]. */
  setHits(provider) {
    this._hitsProvider = provider;
    this._paintHits();
  }

  _paintHits() {
    const H = globalThis.CSS?.highlights;
    if (!H || typeof Highlight === 'undefined') return;
    H.delete('hits');
    const list = this._hitsProvider?.(this.ch);
    if (!list?.length) return;
    const ranges = [];
    for (const h of list.slice(0, 1500)) {
      const block = this.blocks[h.b];
      if (!block) continue;
      try {
        ranges.push(this._rangeFor(block, h.o, h.len));
      } catch {
        /* пропускаем */
      }
    }
    if (ranges.length) H.set('hits', new Highlight(...ranges));
  }

  clearFind() {
    this._hitsProvider = null;
    this._clearHighlight();
  }

  _clearHighlight() {
    if (globalThis.CSS?.highlights) {
      CSS.highlights.delete('found');
      CSS.highlights.delete('hits');
    }
  }

  /** Страница, на которой находится позиция (только в постраничном режиме и в текущей главе), иначе null. */
  pageOfPos(pos) {
    if (!this.book || pos.ch !== this.ch) return null;
    const block = this.blocks[pos.b];
    if (!block) return null;
    const range = rangeAtOffset(block, pos.o || 0);
    const rect = [...range.getClientRects()].find((r) => r.width + r.height > 0) || block.getBoundingClientRect();
    if (this.s.mode === 'scroll') {
      const vr = this.viewport.getBoundingClientRect();
      return rect.top >= vr.top - 2 && rect.top < vr.bottom ? 0 : null;
    }
    return this._pageOfRect(rect);
  }

  /** Поиск по всей книге. Вызывает onResult для каждого совпадения. */
  async search(query, opts) {
    const found = await this.searchExact(query, opts);
    // ничего нет — возможно, запрос набран в другой раскладке
    if (found || opts.signal?.aborted) return found;
    const other = swapLayout(query);
    return other === query ? 0 : this.searchExact(other, opts);
  }

  async searchExact(query, { onResult, onProgress, signal, limit = 300 }) {
    // регистр, ё/е, апострофы, тире, кавычки и пробелы при сравнении не важны
    const q = foldText(query).s;
    if (!q.trim()) return 0;
    let found = 0;
    for (let ch = 0; ch < this.book.chapters.length; ch++) {
      if (signal?.aborted) return found;
      onProgress?.(ch / this.book.chapters.length);
      const html = await this.book.getChapter(ch);
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      const blocks = collectBlocks(tpl.content);
      for (let b = 0; b < blocks.length; b++) {
        const text = blocks[b].textContent;
        const { s, at } = foldText(text);
        let from = 0;
        let idx;
        while ((idx = s.indexOf(q, from)) !== -1) {
          const o = at[idx];
          const len = at[idx + q.length - 1] + 1 - o; // смещения — в тексте без мягких переносов
          const plain = text.replace(/\u00ad/g, '');
          const a = Math.max(0, o - 40);
          const snippet = (a > 0 ? '…' : '') + plain.slice(a, o + len + 60).replace(/\s+/g, ' ');
          onResult({ ch, b, o, len, snippet, hitAt: o - a + (a > 0 ? 1 : 0) });
          if (++found >= limit) return found;
          from = idx + q.length;
        }
      }
      if (ch % 4 === 3) await sleep(0);
    }
    onProgress?.(1);
    return found;
  }

  /** Содержимое сноски по ссылке (для всплывающей подсказки). */
  async noteFor(a) {
    if (a.dataset.href !== undefined) {
      const n = this.book.notes[a.dataset.href];
      return n ? { title: n.title, html: n.html } : null;
    }
    if (a.dataset.ch != null && a.dataset.id) {
      const html = await this.book.getChapter(Number(a.dataset.ch));
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      const t = [...tpl.content.querySelectorAll('[id]')].find((n) => n.id === a.dataset.id);
      if (!t) return null;
      const copy = t.cloneNode(true);
      copy.querySelectorAll('a[data-ch]').forEach((x) => {
        if (/^[\s↩↑^\[\]\d.]*$/.test(x.textContent)) x.remove();
        else x.replaceWith(...x.childNodes);
      });
      return { title: '', html: copy.innerHTML };
    }
    return null;
  }

  // ------------------------------------------------------------------ события --
  _bind() {
    const vp = this.viewport;

    // Перерисовка после загрузки картинок и при изменении размера
    this.flow.addEventListener('load', (e) => {
      if (e.target?.closest?.('.tail, .prevch')) return; // картинки в подклеенных главах вёрстку текущей не меняют
      this._dbg('load ' + (e.target?.tagName || ''));
      this._relayoutLater();
    }, true);
    new ResizeObserver(() => {
      this._dbg('ResizeObserver');
      if (this.visible && this.book) this._relayoutLater();
    }).observe(this.stage);

    vp.addEventListener('scroll', () => {
      if (this.s?.mode !== 'scroll') return;
      this._scrollCheck();
      this._changed();
    });

    // Тап: ссылки обрабатываем здесь, остальное — в приложение (зоны 3×3)
    this.stage.addEventListener('click', (e) => {
      if (this.selecting) return; // при выделении тап не листает и не открывает меню
      if (Date.now() - (this.gestureAt || 0) < 450) return;
      const a = e.target.closest?.('a');
      if (a) {
        if (a.dataset.href !== undefined || a.dataset.ch != null) {
          e.preventDefault();
          return this._followLink(a);
        }
        // внешняя ссылка: открываем в браузере телефона, а не в окне самой читалки
        const href = a.getAttribute('href') || '';
        if (/^(https?:|mailto:|tel:)/i.test(href)) {
          e.preventDefault();
          this.cb.openUrl(href);
        }
        return;
      }
      const sel = getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      const rect = this.stage.getBoundingClientRect();
      this.cb.tap({
        fx: (e.clientX - rect.left) / rect.width,
        fy: (e.clientY - rect.top) / rect.height,
        y: e.clientY - rect.top,
        h: rect.height,
      });
    });
  }

  async _followLink(a) {
    try {
      if (a.classList.contains('note')) {
        const note = await this.noteFor(a);
        if (note) return this.cb.note(note);
      }
      if (a.dataset.href !== undefined) {
        const t = this.book.resolveLink(a.dataset.href);
        if (t) return this.jump(t);
        const note = await this.noteFor(a);
        if (note) return this.cb.note(note);
        return this.cb.toast('Ссылка ведёт в никуда');
      }
      return this.jump({ ch: Number(a.dataset.ch), id: a.dataset.id || '' });
    } catch (err) {
      this.cb.toast('Не удалось перейти по ссылке');
    }
  }
}

/** Превращает адреса в тексте (https://…, www.…) в ссылки; текст остаётся прежним, поэтому позиции не сдвигаются. */
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"«»]+/gi;
export function linkify(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (!/(https?:\/\/|www\.)/i.test(n.nodeValue) || n.parentElement?.closest('a') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0;
    URL_RE.lastIndex = 0;
    let m;
    while ((m = URL_RE.exec(text))) {
      let url = m[0];
      // знаки препинания в конце — не часть адреса
      const trim = url.match(/[.,;:!?)\]}'…]+$/);
      if (trim) url = url.slice(0, -trim[0].length);
      if (url.length < 8) continue;
      if (m.index > last) frag.append(text.slice(last, m.index));
      const a = document.createElement('a');
      a.className = 'ext';
      a.href = /^www\./i.test(url) ? 'https://' + url : url;
      a.textContent = url;
      frag.append(a);
      last = m.index + url.length;
      URL_RE.lastIndex = last;
    }
    if (last === 0) continue;
    if (last < text.length) frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}

/** Часть настроек, от которой зависит разбивка на страницы. */
export function layoutSig(s) {
  return JSON.stringify([
    s.mode, s.fontFamily, s.fontSize, s.weight, s.bold, s.italic, s.lineHeight, s.letterSpacing, s.wordSpacing,
    s.marginTop, s.marginBottom, s.marginLeft, s.marginRight, s.columns, s.colGap, s.align, s.hyphens, s.indent,
    s.para, s.emptyLine, s.hang, s.dropcap, s.sectionNewPage, s.styles, s.status, s.stPos, s.stSize, s.colorHeading,
  ]);
}
