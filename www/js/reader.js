// Движок чтения: постраничный вывод через CSS-колонки или обычная прокрутка.
import { caretRangeAt, clamp, collectBlocks, debounce, rangeAtOffset, textOffsetIn } from './util.js';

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
      toast: o.onToast || (() => {}),
      history: o.onHistory || (() => {}),
      chapter: o.onChapter || (() => {}),
    };
    this.s = null;
    this.book = null;
    this.ch = 0;
    this.page = 0;
    this.pages = 1;
    this.blocks = [];
    this.cum = [0];
    this.total = 1;
    this.W = 0;
    this.H = 0;
    this.gap = 40;
    this.history = [];
    this._token = 0;
    this.visible = false;

    this._emitPos = debounce(() => {
      const pos = this.getPos();
      if (pos) this.cb.position(pos, this.percent());
    }, 350);
    this._relayoutLater = debounce(() => this.relayout(), 150);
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
    const layoutKeys = ['mode', 'fontFamily', 'fontSize', 'bold', 'lineHeight', 'margin', 'vmargin', 'align', 'hyphens', 'indent', 'para', 'status'];
    if (layoutKeys.some((k) => old[k] !== s[k])) this.relayout(pos);
  }

  _applyStyle() {
    const s = this.s;
    const r = this.root.style;
    r.setProperty('--fs', s.fontSize + 'px');
    r.setProperty('--lh', s.lineHeight);
    r.setProperty('--ff', s.fontFamily === 'user' ? '"AlUserFont", Georgia, serif' : s.fontFamily);
    r.setProperty('--fw', s.bold ? '700' : '400');
    r.setProperty('--align', s.align);
    r.setProperty('--hyph', s.hyphens ? 'auto' : 'manual');
    r.setProperty('--indent', s.indent + 'em');
    r.setProperty('--para', s.para + 'em');
    r.setProperty('--mx', s.margin + 'px');
    r.setProperty('--mt', s.vmargin + 'px');
    r.setProperty('--mb', s.vmargin + (s.status ? 26 : 0) + 'px');
    r.setProperty('--gap', this.gap + 'px');
    this.root.dataset.mode = s.mode;
    this.root.dataset.anim = s.animation;
  }

  // ------------------------------------------------------------------- загрузка --
  async open(book, pos) {
    this.close();
    this.book = book;
    this.history = [];
    this.cb.history(0);
    this.cum = [0];
    for (const c of book.chapters) this.cum.push(this.cum[this.cum.length - 1] + c.len);
    this.total = Math.max(1, this.cum[this.cum.length - 1]);
    this.flow.lang = book.lang || 'ru';
    this._applyStyle();
    this.visible = true;
    await this.showChapter(clamp(pos?.ch ?? 0, 0, book.chapters.length - 1), { pos });
  }

  close() {
    this._token++;
    this._emitPos.cancel();
    this.visible = false;
    this.book?.dispose?.();
    this.book = null;
    this.flow.innerHTML = '';
    this.blocks = [];
  }

  async showChapter(ch, opts = {}) {
    const token = ++this._token;
    const html = await this.book.getChapter(ch);
    if (token !== this._token) return;
    this.ch = ch;
    this._lastPos = null;
    this.flow.style.transition = 'none';
    this.flow.innerHTML = html;
    this.blocks = collectBlocks(this.flow);
    this.blocks.forEach((b, i) => (b.dataset.b = i));
    this._measure();
    await this._imagesReady();
    if (token !== this._token) return;
    this._paginate();
    this.cb.chapter(ch);
    if (opts.atEnd) this.goPage(this.s.mode === 'scroll' ? Infinity : this.pages - 1, false);
    else if (opts.id && this.goId(opts.id)) {
      /* перешли к якорю */
    } else if (opts.pos) this.goPos(opts.pos);
    else this.goPage(0, false);
    this._changed(true);
  }

  async _imagesReady() {
    const imgs = [...this.flow.querySelectorAll('img')];
    if (!imgs.length) return;
    await Promise.race([Promise.all(imgs.map((i) => i.decode().catch(() => {}))), sleep(1200)]);
  }

  _measure() {
    this.W = Math.max(50, this.viewport.clientWidth);
    this.H = Math.max(50, this.viewport.clientHeight);
    this.flow.style.setProperty('--w', this.W + 'px');
    this.flow.style.setProperty('--h', this.H + 'px');
  }

  _paginate() {
    if (this.s.mode === 'scroll') {
      this.pages = 1;
      this.page = 0;
      this.flow.style.transform = '';
      return;
    }
    this.viewport.scrollTop = 0;
    const sw = this.flow.scrollWidth;
    this.pages = Math.max(1, Math.round((sw + this.gap) / (this.W + this.gap)));
  }

  relayout(pos) {
    if (!this.book || !this.visible) return;
    pos = pos || this._lastPos || this.getPos();
    this._measure();
    this._paginate();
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
      const block = node && node.closest ? node.closest('[data-b]') : null;
      if (!block || !this.flow.contains(block)) continue;
      const pos = {
        ch: this.ch,
        b: Number(block.dataset.b),
        o: textOffsetIn(block, range.startContainer, range.startOffset),
        f,
      };
      this._lastPos = pos;
      return pos;
    }
    // запасной вариант: первый блок, начало которого уже на странице
    const vr = r;
    for (const b of this.blocks) {
      const br = b.getBoundingClientRect();
      if (br.bottom > vr.top && br.right > vr.left && br.left < vr.right) {
        return { ch: this.ch, b: Number(b.dataset.b), o: 0, f };
      }
    }
    return { ch: this.ch, b: 0, o: 0, f };
  }

  _fraction() {
    if (this.s.mode === 'scroll') {
      const max = this.viewport.scrollHeight - this.viewport.clientHeight;
      return max > 0 ? this.viewport.scrollTop / max : 0;
    }
    return this.pages > 1 ? this.page / (this.pages - 1) : 0;
  }

  percent() {
    if (!this.book) return 0;
    let frac;
    if (this.s.mode === 'scroll') {
      const sh = this.viewport.scrollHeight;
      frac = sh > 0 ? (this.viewport.scrollTop + this.viewport.clientHeight) / sh : 1;
    } else frac = (this.page + 1) / this.pages;
    const len = this.book.chapters[this.ch].len;
    return clamp((this.cum[this.ch] + len * clamp(frac, 0, 1)) / this.total, 0, 1);
  }

  _pageOfRect(rect) {
    const fr = this.flow.getBoundingClientRect();
    return clamp(Math.floor((rect.left - fr.left + 1) / (this.W + this.gap)), 0, this.pages - 1);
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
        const max = this.viewport.scrollHeight - this.viewport.clientHeight;
        this.viewport.scrollTop = max * pos.f;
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
      const max = this.viewport.scrollHeight - this.viewport.clientHeight;
      this.viewport.scrollTop = p === Infinity ? max : 0;
      return this._changed();
    }
    p = clamp(p, 0, this.pages - 1);
    this.flow.style.transition = animate && this.s.animation === 'slide' ? 'transform .2s ease-out' : 'none';
    this.flow.style.transform = `translate3d(${-p * (this.W + this.gap)}px,0,0)`;
    this.page = p;
    this._clearHighlight();
    this._changed();
  }

  _changed(immediate) {
    this._updateStatus();
    if (immediate) this._emitPos.flush();
    else this._emitPos();
  }

  _updateStatus() {
    if (!this.book) return;
    const st = this.status;
    st.title.textContent = this.book.titleFor(this.ch);
    st.page.textContent = this.s.mode === 'scroll' ? '' : `${this.page + 1} / ${this.pages}`;
    st.pct.textContent = (this.percent() * 100).toFixed(1).replace('.', ',') + '%';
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
    if (this.page > 0) return this.goPage(this.page - 1);
    if (this.ch > 0) return this.showChapter(this.ch - 1, { atEnd: true });
    this.cb.toast('Начало книги');
  }

  async nextChapter() {
    if (this.ch < this.book.chapters.length - 1) {
      await this.showChapter(this.ch + 1, {});
      return true;
    }
    this.cb.toast('Конец книги');
    return false;
  }

  async skipChapter(dir) {
    if (dir > 0) return this.nextChapter();
    const atStart = this.s.mode === 'scroll' ? this.viewport.scrollTop < 4 : this.page === 0;
    if (!atStart) return this.goPage(0);
    if (this.ch > 0) return this.showChapter(this.ch - 1, {});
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

  /** Тексты блоков от текущей позиции до конца главы — для озвучки. */
  ttsQueue() {
    const pos = this.getPos();
    const start = pos ? pos.b : 0;
    const out = [];
    for (let i = start; i < this.blocks.length; i++) {
      let t = this.blocks[i].textContent.replace(/\s+/g, ' ').trim();
      if (i === start && pos?.o) t = t.slice(pos.o).trim();
      if (t) out.push({ b: i, text: t });
    }
    return out;
  }

  revealBlock(b) {
    const block = this.blocks[b];
    if (!block) return;
    const rect = block.getClientRects()[0] || block.getBoundingClientRect();
    if (this.s.mode === 'scroll') {
      const vr = this.viewport.getBoundingClientRect();
      if (rect.top < vr.top || rect.bottom > vr.bottom) this._scrollToRect(rect);
    } else {
      const p = this._pageOfRect(rect);
      if (p !== this.page) this.goPage(p);
    }
  }

  setReading(b) {
    this._clearHighlight();
    const block = this.blocks[b];
    if (!block || !globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
    const r = document.createRange();
    r.selectNodeContents(block);
    CSS.highlights.set('speaking', new Highlight(r));
  }

  flash(block, offset, length) {
    if (!globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
    try {
      const rg = rangeAtOffset(block, offset);
      const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      // расширяем диапазон до нужной длины
      let n;
      let sum = 0;
      const end = offset + length;
      while ((n = w.nextNode())) {
        const len = n.nodeValue.length;
        if (sum + len >= end) {
          rg.setEnd(n, end - sum);
          break;
        }
        sum += len;
      }
      CSS.highlights.set('found', new Highlight(rg));
    } catch {
      /* подсветка необязательна */
    }
  }

  _clearHighlight() {
    if (globalThis.CSS?.highlights) {
      CSS.highlights.delete('found');
      CSS.highlights.delete('speaking');
    }
  }

  /** Поиск по всей книге. Вызывает onResult для каждого совпадения. */
  async search(query, { onResult, onProgress, signal, limit = 300 }) {
    const q = query.toLowerCase();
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
        const low = text.toLowerCase();
        let from = 0;
        let idx;
        while ((idx = low.indexOf(q, from)) !== -1) {
          const a = Math.max(0, idx - 40);
          const snippet = (a > 0 ? '…' : '') + text.slice(a, idx + q.length + 60).replace(/\s+/g, ' ');
          onResult({ ch, b, o: idx, len: q.length, snippet, hitAt: idx - a + (a > 0 ? 1 : 0) });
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
    this.flow.addEventListener('load', () => this._relayoutLater(), true);
    new ResizeObserver(() => {
      if (this.visible && this.book) this._relayoutLater();
    }).observe(this.stage);

    vp.addEventListener('scroll', () => {
      if (this.s?.mode === 'scroll') this._changed();
    });

    // Касания: тап по зонам и свайпы
    let sx = 0;
    let sy = 0;
    let st = 0;
    this.stage.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      sx = t.clientX;
      sy = t.clientY;
      st = Date.now();
    }, { passive: true });
    this.stage.addEventListener('touchend', (e) => {
      if (this.s.mode !== 'pages') return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (Date.now() - st < 700 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        this._swiped = Date.now();
        if (dx < 0) this.next();
        else this.prev();
      }
    }, { passive: true });

    this.stage.addEventListener('click', async (e) => {
      if (Date.now() - (this._swiped || 0) < 400) return;
      const a = e.target.closest?.('a');
      if (a) {
        if (a.dataset.href !== undefined || a.dataset.ch != null) {
          e.preventDefault();
          return this._followLink(a);
        }
        return; // внешние ссылки открываются сами
      }
      const sel = getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      const rect = this.stage.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      let zone = 'center';
      if (x < 0.3) zone = 'left';
      else if (x > 0.7) zone = 'right';
      else if (this.s.mode === 'scroll') zone = y < 0.25 ? 'left' : y > 0.75 ? 'right' : 'center';
      if (this.s.tapSwap && zone !== 'center') zone = zone === 'left' ? 'right' : 'left';
      this.cb.tap(zone);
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
