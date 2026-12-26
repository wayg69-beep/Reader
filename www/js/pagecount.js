// Нумерация страниц всей книги при текущей вёрстке: 1 колонка = 1 страница (в развороте на две колонки — две).
// Текущая глава считается по живой вёрстке, остальные — в скрытом блоке с теми же стилями, по очереди,
// не мешая чтению. Пока считается, непосчитанные главы оцениваются по плотности уже измеренных.
// Любое изменение вёрстки (шрифт, интервалы, поля, размер окна…) сбрасывает счёт и запускает его заново.
import { clamp, debounce } from './util.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class PageCounter {
  constructor(reader) {
    this.r = reader;
    this.tok = 0;
    this.later = debounce(() => this.run(), 400);
    this.reset();
  }

  /** Книга открыта или вёрстка изменилась: все замеры недействительны. */
  reset() {
    this.tok++;
    const book = this.r.book;
    const n = book ? book.chapters.length : 0;
    this.pages = new Array(n).fill(0); // страниц (колонок) в главе — только для измеренных
    this.meas = new Array(n).fill(false);
    this.anchors = new Map(); // `${глава}|${id}` → номер страницы внутри главы (с нуля)
    this.ids = new Map(); // глава → id из оглавления, положение которых нужно знать
    for (const t of book?.toc || []) {
      if (!t.id) continue;
      if (!this.ids.has(t.ch)) this.ids.set(t.ch, []);
      this.ids.get(t.ch).push(t.id);
    }
    this.start = [0];
    this.total = 0;
    this.done = false;
    this.rebuild();
  }

  stop() {
    this.tok++;
    this.later.cancel?.();
  }

  /** Номера первых страниц глав: измеренные берём как есть, остальные оцениваем. */
  rebuild() {
    const chs = this.r.book?.chapters;
    if (!chs) return;
    const n = this._n();
    let sp = 0;
    let ln = 0;
    chs.forEach((c, i) => {
      if (this.meas[i]) {
        sp += this.pages[i] / n;
        ln += c.len;
      }
    });
    const dens = sp > 0 && ln > 0 ? sp / ln : 1 / 1800;
    this.start = [0];
    chs.forEach((c, i) => {
      const p = this.meas[i] ? this.pages[i] : Math.max(1, Math.round(c.len * dens)) * n;
      this.start.push(this.start[i] + p);
    });
    this.total = this.start[chs.length];
  }

  _n() {
    return this.r.s?.mode === 'scroll' ? 1 : Math.max(1, this.r.cols || 1);
  }

  /** Строк-«страниц» в режиме прокрутки: высота текста без нижнего запаса, делённая на высоту экрана. */
  _rows(el) {
    const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
    return Math.max(1, Math.ceil((el.scrollHeight - pad) / Math.max(1, this.r.H)));
  }

  /** Текущая глава уже разверстана на экране — берём её страницы оттуда. */
  live() {
    const r = this.r;
    if (!r.book) return;
    const scroll = r.s.mode === 'scroll';
    this.pages[r.ch] = scroll ? Math.max(1, Math.ceil(r._span(true).height / Math.max(1, r.H))) : r.pages * r.cols;
    this.meas[r.ch] = true;
    this._anchors(r.ch, r.flow);
    this.rebuild();
  }

  /** Страница каждого якоря оглавления внутри главы. */
  _anchors(ch, el) {
    const ids = this.ids.get(ch);
    if (!ids) return;
    const r = this.r;
    const scroll = r.s.mode === 'scroll';
    const er = el.getBoundingClientRect();
    const colStep = r.step / Math.max(1, r.cols);
    const count = this.pages[ch];
    for (const id of ids) {
      let node = null;
      try {
        node = el.querySelector('#' + CSS.escape(id));
      } catch {
        /* некорректный идентификатор */
      }
      if (!node) continue;
      const q = node.getBoundingClientRect();
      const idx = scroll ? (q.top - er.top) / Math.max(1, r.H) : (q.left - er.left + 1) / colStep;
      this.anchors.set(`${ch}|${id}`, clamp(Math.floor(idx), 0, count - 1));
    }
  }

  /** Считаем остальные главы по очереди, уступая место интерфейсу. */
  async run() {
    const r = this.r;
    if (!r.book || !r.visible) return;
    const tok = ++this.tok;
    const n = r.book.chapters.length;
    let last = performance.now();
    for (let i = 0; i < n; i++) {
      if (tok !== this.tok) return;
      if (this.meas[i]) continue; // текущая глава (или та, куда уже перешли) измерена вживую
      try {
        await this._measure(i, tok);
      } catch {
        /* битую главу пропускаем — останется оценка */
      }
      if (tok !== this.tok) return;
      this.rebuild();
      if (performance.now() - last > 300) {
        last = performance.now();
        r.cb.counted();
      }
      await sleep(0);
    }
    this.done = true;
    r.cb.counted();
  }

  async _measure(i, tok) {
    const r = this.r;
    const html = await r.book.getChapter(i);
    if (tok !== this.tok || !r.visible) return;
    const scroll = r.s.mode === 'scroll';
    const n = scroll ? 1 : r.cols;
    // тот же элемент с теми же стилями и размерами, что и настоящий, только невидимый
    const m = r.flow.cloneNode(false);
    m.removeAttribute('id');
    m.setAttribute('aria-hidden', 'true');
    Object.assign(m.style, { position: 'absolute', left: '0px', top: '0px', visibility: 'hidden', pointerEvents: 'none', transition: 'none', transform: 'none' });
    if (scroll) m.style.width = r.flow.clientWidth + 'px';
    m.innerHTML = html;
    r._hy(m);
    r.viewport.append(m);
    try {
      const imgs = [...m.querySelectorAll('img')];
      if (imgs.length) await Promise.race([Promise.all(imgs.map((im) => im.decode().catch(() => {}))), sleep(300)]);
      if (tok !== this.tok) return;
      this.pages[i] = scroll ? this._rows(m) : Math.max(1, Math.round((m.scrollWidth + r.gap) / r.step)) * n;
      this.meas[i] = true;
      this._anchors(i, m);
    } finally {
      m.remove();
    }
  }

  // ---------------------------------------------------------------- для интерфейса --
  /** Номер текущей страницы (в развороте — левой колонки). */
  current() {
    const r = this.r;
    if (!r.book || !this.total) return 0;
    const cp = this.pages[r.ch] || 1;
    const idx = r.s.mode === 'scroll' ? Math.floor((r.viewport.scrollTop - r._span().top) / Math.max(1, r.H)) : r.page * r.cols;
    return (this.start[r.ch] || 0) + clamp(idx, 0, cp - 1) + 1;
  }

  /** Номер страницы для доли книги (по тексту), как её понимает перемотка. */
  atFraction(f) {
    const r = this.r;
    if (!r.book || !this.total) return 0;
    const n = r.book.chapters.length;
    const target = clamp(f, 0, 1) * r.total;
    let ch = 0;
    while (ch < n - 1 && r.cum[ch + 1] <= target) ch++;
    const len = Math.max(1, r.book.chapters[ch].len);
    const frac = clamp((target - r.cum[ch]) / len, 0, 1);
    const cp = Math.max(1, this.start[ch + 1] - this.start[ch]);
    return this.start[ch] + Math.min(cp - 1, Math.floor(frac * cp)) + 1;
  }

  /** Страница, с которой начинается глава или якорь оглавления. */
  startPage(ch, id) {
    return (this.start[ch] || 0) + (id ? this.anchors.get(`${ch}|${id}`) || 0 : 0) + 1;
  }
}
