// Число страниц каждой книги для библиотеки (фильтр по размеру).
//  • Считается тем же способом, что и в читалке: скрытая копия читалки с теми же стилями и размерами.
//  • У записи книги хранится до 4 последних результатов, каждый со своим «ключом вёрстки» (настройки + размер окна).
//    Если настройки изменились на минуту и вернулись, ключ снова совпадёт — числа не устаревают.
//  • Для книг без числа при текущем ключе даём оценку: знаки ÷ «знаков на страницу» (берётся по книгам, которые
//    уже считались при этой же вёрстке).
import { layoutSig } from './reader.js';
import { library } from './store.js';
import { parseBook } from './parsers/index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEEP = 4;

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
};

/** Ключ вёрстки: то, от чего зависит число страниц. */
export function layoutKey(s) {
  const d = document.documentElement;
  return hash(layoutSig(s) + '|' + d.clientWidth + 'x' + d.clientHeight);
}

export const totalChars = (book) => book.chapters.reduce((a, c) => a + (c.len || 0), 0);

/** Записывает результат подсчёта в запись книги (последние KEEP ключей). */
export function putPages(rec, key, n, chars) {
  const list = (rec.pg || []).filter((e) => e.k !== key);
  list.unshift({ k: key, n, t: Date.now() });
  rec.pg = list.slice(0, KEEP);
  if (chars) rec.chars = chars;
}

const exact = (rec, key) => rec.pg?.find((e) => e.k === key)?.n || 0;

/** «Знаков на страницу» при данном ключе — по уже посчитанным книгам. */
export function charsPerPage(recs, key) {
  let ch = 0;
  let pg = 0;
  for (const r of recs) {
    const n = exact(r, key);
    if (n && r.chars) {
      ch += r.chars;
      pg += n;
    }
  }
  if (pg) return ch / pg;
  // при этой вёрстке ещё ничего не считали — берём самую свежую из любых
  let best = null;
  for (const r of recs) for (const e of r.pg || []) if (r.chars && e.n && (!best || e.t > best.t)) best = { t: e.t, v: r.chars / e.n };
  return best ? best.v : 1800;
}

/** { n, approx } или null, если книга ещё не разобрана. */
export function pagesOf(rec, key, cpp) {
  const n = exact(rec, key);
  if (n) return { n, approx: false };
  if (rec.chars) return { n: Math.max(1, Math.round(rec.chars / cpp)), approx: true };
  return null;
}

// ------------------------------------------------------------------------------ измерение --
function makeGhost(reader) {
  const root = reader.root.cloneNode(false);
  root.hidden = false;
  root.removeAttribute('data-menu');
  root.className = '';
  Object.assign(root.style, { visibility: 'hidden', pointerEvents: 'none', zIndex: '-1' });
  const stage = document.createElement('div');
  stage.id = 'stage';
  const viewport = document.createElement('div');
  viewport.id = 'viewport';
  stage.append(viewport);
  root.append(stage);
  document.body.append(root);
  return { root, viewport };
}

async function measureBook(reader, book, abort) {
  const s = reader.s;
  const scroll = s.mode === 'scroll';
  const g = makeGhost(reader);
  try {
    const gap = s.colGap;
    const W = Math.max(50, g.viewport.clientWidth);
    const H = Math.max(50, g.viewport.clientHeight);
    let n = s.columns === 'auto' ? (W >= 1500 ? 3 : W >= 820 ? 2 : 1) : Number(s.columns) || 1;
    if (scroll) n = 1;
    while (n > 1 && (W - (n - 1) * gap) / n < 160) n--;
    const colW = Math.floor((W - (n - 1) * gap) / n);
    const pw = n * colW + (n - 1) * gap;
    const step = pw + gap;
    let total = 0;
    for (let i = 0; i < book.chapters.length; i++) {
      if (abort()) return 0;
      let html = '';
      try {
        html = await book.getChapter(i);
      } catch {
        /* пустая глава */
      }
      const m = document.createElement('div');
      m.className = 'book';
      m.style.cssText = `position:absolute;left:0;top:0;transition:none;transform:none;--w:${pw}px;--cw:${colW}px;--h:${H}px`;
      if (scroll) m.style.width = W + 'px';
      m.innerHTML = html;
      reader._hy(m);
      g.viewport.append(m);
      try {
        const imgs = [...m.querySelectorAll('img')];
        if (imgs.length) await Promise.race([Promise.all(imgs.map((im) => im.decode().catch(() => {}))), sleep(300)]);
        if (scroll) {
          const pad = parseFloat(getComputedStyle(m).paddingBottom) || 0;
          total += Math.max(1, Math.ceil((m.scrollHeight - pad) / H));
        } else total += Math.max(1, Math.round((m.scrollWidth + gap) / step)) * n;
      } finally {
        m.remove();
      }
      await sleep(0);
    }
    return total;
  } finally {
    g.root.remove();
  }
}

/**
 * Фоновая очередь: книги, у которых числа страниц ещё нет, разбираются по одной.
 * Работает, пока приложение на экране и читалка закрыта.
 */
export class PageIndexer {
  constructor({ reader, readerHidden, onProgress, onIndexed }) {
    this.reader = reader;
    this.readerHidden = readerHidden;
    this.onProgress = onProgress || (() => {});
    this.onIndexed = onIndexed || (() => {});
    this.running = false;
    this.again = false;
    this.done = 0;
    this.total = 0;
  }

  async kick() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this._pass();
      } while (this.again);
    } finally {
      this.running = false;
      this.onProgress(0, 0);
    }
  }

  async _idle() {
    while (!this.readerHidden() || document.hidden) await sleep(1500);
  }

  async _pass() {
    const todo = (await library.list()).filter((r) => !r.pgFail && !(r.pg?.length && r.chars) && r.format !== 'pdf');
    this.done = 0;
    this.total = todo.length;
    for (const r of todo) {
      await this._idle();
      this.onProgress(this.done, this.total);
      await this._one(r.id);
      this.done++;
      await sleep(120);
    }
  }

  async _one(id) {
    const reader = this.reader;
    if (!reader.s) return;
    let rec = await library.get(id);
    if (!rec || (rec.pg?.length && rec.chars)) return;
    let book = null;
    try {
      const blob = await library.getFile(id);
      if (!blob) throw new Error('нет файла');
      book = await parseBook(rec.name, await blob.arrayBuffer());
      await document.fonts?.ready;
      const key = layoutKey(reader.s);
      // вёрстка или окно поменялись, читалку открыли — результат уже не годится: отложим и сделаем позже
      const abort = () => !this.readerHidden() || layoutKey(reader.s) !== key;
      const n = await measureBook(reader, book, abort);
      if (!n) {
        if (!abort()) await this._fail(id);
        else this.again = true;
        return;
      }
      rec = (await library.get(id)) || rec; // за это время книгу могли читать
      putPages(rec, key, n, totalChars(book));
      if (!rec.info) rec.info = book.info || {};
      await library.save(rec);
      this.onIndexed(rec);
    } catch (e) {
      console.warn('pageindex', e);
      await this._fail(id);
    } finally {
      book?.dispose?.();
    }
  }

  async _fail(id) {
    const rec = await library.get(id);
    if (!rec) return;
    rec.pgFail = 1;
    await library.save(rec).catch(() => {});
  }
}
