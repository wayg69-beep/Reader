// Связь с приложением «Полка» (только Android): снимок библиотеки для неё и приём книг из неё.
import { library } from './store.js';
import { decodeText } from './util.js';
import { fb2Meta, quickFb2Info } from './bookinfo.js';
import * as native from './native.js';
import { el } from './util.js';
import { polkaLogin, polkaLogout, polkaName, uploadSnapshot, sendCard } from './polka.js';

let plugin = null;
function P() {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  plugin ||= cap.Plugins?.Eco || cap.registerPlugin?.('Eco') || null;
  return plugin;
}

/** Общий id книги: по названию файла, поэтому одинаков на всех устройствах. */
export function bookKey(name) {
  return String(name || '')
    .replace(/(\.(fb2|epub|txt|html?|zip))+$/i, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
export async function ecoId(name) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bookKey(name) || String(name)));
  return Array.from(new Uint8Array(buf).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

const covers = new Map(); // thumb -> уменьшенная обложка
async function smallCover(url) {
  if (!url) return '';
  if (covers.has(url)) return covers.get(url);
  let out = '';
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = Math.min(200, img.naturalWidth);
    c.height = Math.max(1, Math.round((c.width * img.naturalHeight) / img.naturalWidth));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', 0.72);
  } catch {
    /* без обложки */
  }
  covers.set(url, out);
  return out;
}

// Что сейчас с книгой и когда это менялось (по времени «Полка» решает, чьи сведения свежее)
export function readState(rec) {
  const p = rec.percent || 0;
  const moved = rec.progressAt || 0;
  const dated = rec.readSetAt || 0;
  const byPlace = p >= 0.98 ? 'done' : p > 0.005 ? 'in_progress' : '';
  let st;
  if (rec.readAt && (!moved || dated >= moved)) st = 'done';
  else st = byPlace || (rec.readAt ? 'done' : '');
  return { st, at: Math.max(moved, dated) };
}
// Отмечаем момент, когда сдвинулось место чтения (простое открытие книги не считается)
function stamp(rec) {
  const p = rec.percent || 0;
  if (rec.pSeen === undefined) rec.pSeen = p;
  else if (Math.abs(p - rec.pSeen) > 0.002) {
    rec.pSeen = p;
    rec.progressAt = Date.now();
  }
}

// Один раз на книгу дочитываем из файла то, чего нет в записи библиотеки
async function fillMeta(rec) {
  if (rec.eco) return;
  const eco = {};
  if (/\.fb2$/i.test(rec.name)) {
    try {
      const blob = await library.getFile(rec.id);
      if (blob) {
        const xml = decodeText(new Uint8Array(await blob.slice(0, 500000).arrayBuffer()));
        Object.assign(eco, fb2Meta(xml));
        if (!rec.info) rec.info = quickFb2Info(xml).info || {};
      }
    } catch {
      /* метаданных нет — не страшно */
    }
  }
  const fresh = await library.get(rec.id); // пока читали файл, запись могли изменить
  if (!fresh) return;
  fresh.eco = eco;
  if (!fresh.info && rec.info) fresh.info = rec.info;
  Object.assign(rec, fresh);
  await library.save(fresh);
}

let ctx = null;
let timer = null;
let chain = Promise.resolve();

async function snapshot() {
  const recs = await library.list();
  const books = [];
  for (const r of recs) {
    await fillMeta(r);
    books.push(await describe(r, recs));
  }
  return books;
}

async function describe(r, recs) {
    const i = r.info || {};
    const state = readState(r);
    return {
      eid: await ecoId(r.name),
      st: state.st,
      stAt: state.at,
      name: r.name,
      title: r.title || '',
      author: r.author || '',
      percent: r.percent || 0,
      readAt: r.readAt || '',
      year: r.eco?.year || i.year || '',
      genres: r.eco?.genres || i.genres || [],
      series: r.eco?.series || '',
      pages: String((i.size || '').match(/(\d+)\s*стр/i)?.[1] || ctx.pageCount(r, recs) || ''),
      desc: i.desc || '',
      tags: i.tags || [],
      fandom: i.fandom || [],
      pairing: i.pairing || '',
      rating: i.rating || '',
      status: i.status || '',
      cover: await smallCover(r.thumb),
    };
}

export function publish() {
  const p = P();
  if (!p || !ctx || library.inMemory) return chain;
  clearTimeout(timer);
  chain = chain
    .then(async () => {
      const device = (await p.device()).id;
      const books = await snapshot();
      await p.publish({ data: JSON.stringify({ v: 1, device, books }) });
      last = { device, books };
      uploadSnapshot(device, books).catch((e) => console.warn('polka upload', e)); // нет сети — отправим в другой раз
    })
    .catch((e) => console.warn('eco publish', e));
  return chain;
}
let last = null;
function schedule() {
  clearTimeout(timer);
  // пока открыта книга, позиция сохраняется часто — снимок делаем при выходе из неё или из приложения
  timer = setTimeout(() => { if (ctx.isReading()) schedule(); else publish(); }, 2000);
}

let taking = false;
async function takeRequest() {
  const p = P();
  if (!p || taking) return;
  taking = true;
  try {
    const r = await p.take();
    if (!r?.request) return;
    const q = JSON.parse(r.request);
    const eid = q.eid || (q.name ? await ecoId(q.name) : '');
    let found = null;
    for (const rec of await library.list()) if ((await ecoId(rec.name)) === eid) { found = rec; break; }
    let id = found?.id;
    if (!id) {
      if (!q.path) return ctx.toast('Этой книги нет в библиотеке');
      const data = await native.readFile(q.path);
      if (!data) return ctx.toast('Не удалось получить файл из Полки');
      const added = await ctx.addToLibrary({ name: q.name, size: data.byteLength }, data);
      id = added.id || added.rec.id;
      if (added.rec) {
        added.book.dispose?.();
        if (q.title && /^(unknown|без названия)/i.test(added.rec.title)) added.rec.title = q.title;
        if (q.author && !added.rec.author) added.rec.author = q.author;
        if (added.saved) await library.save(added.rec);
      }
    }
    await ctx.open(id);
    publish();
  } catch (e) {
    console.error(e);
    ctx.toast(e.message || 'Не удалось открыть книгу из Полки', 4500);
  } finally {
    taking = false;
  }
}

/** Кнопка «Добавить в Полку» на карточке книги. */
export async function addToPolka(rec) {
  try {
    const recs = await library.list();
    await fillMeta(rec);
    const b = await describe(rec, recs);
    await sendCard({
      type: 'book', title: b.title, status: b.st || 'want', year: b.year, country: b.author, pages: b.pages,
      cover: b.cover, tags: [...new Set([...b.genres, ...b.fandom, ...b.tags])].slice(0, 40),
      description: [b.desc, b.series ? 'Серия: ' + b.series : '', b.pairing ? 'Пэйринг: ' + b.pairing : ''].filter(Boolean).join('\n\n'),
      source: 'reader', readerId: b.eid,
    });
    ctx.toast('Отправлено в Полку: появится при следующем её открытии', 4000);
  } catch (e) {
    ctx.toast(e.message || 'Не удалось отправить', 4500);
  }
}

async function syncNow() {
  ctx.toast('Синхронизирую с Полкой…');
  try {
    await publish();
    if (!last) throw new Error('Не удалось собрать список книг');
    await uploadSnapshot(last.device, last.books, true);
    ctx.toast(`Готово: книг отправлено ${last.books.length}`);
  } catch (e) {
    ctx.toast(e.message || 'Не удалось синхронизировать', 4500);
  }
}

/** Раздел «Полка» в настройках: вход и синхронизация. */
export function polkaPage(rerender) {
  if (polkaName()) {
    return el('div', {},
      el('div', { class: 'set-help', text: `Вход выполнен: ${polkaName()}. Изменения уходят в облако сами, Полка забирает их при запуске.` }),
      el('div', { class: 'set-actions' },
        el('button', { class: 'btn primary', onclick: syncNow }, 'Синхронизировать'),
        el('button', { class: 'btn', onclick: () => { polkaLogout(); rerender(); } }, 'Выйти')),
    );
  }
  const name = el('input', { type: 'text', class: 'text-input', autocomplete: 'off', autocapitalize: 'off', 'aria-label': 'Имя пользователя' });
  const pass = el('input', { type: 'password', class: 'text-input', autocomplete: 'off', 'aria-label': 'Пароль' });
  const enter = el('button', { class: 'btn primary', onclick: async () => {
    if (!name.value.trim() || !pass.value) return ctx.toast('Заполни оба поля');
    enter.disabled = true;
    try {
      await polkaLogin(name.value.trim(), pass.value);
      rerender();
      syncNow();
    } catch (e) {
      ctx.toast(e.message, 4500);
      enter.disabled = false;
    }
  } }, 'Войти');
  return el('div', {},
    el('div', { class: 'set-help', text: 'Тот же вход, что в Полке. Новую учётную запись создают в ней.' }),
    el('div', { class: 'polka-form' },
      el('label', { class: 'polka-field' }, el('span', { text: 'Имя пользователя' }), name),
      el('label', { class: 'polka-field' }, el('span', { text: 'Пароль' }), pass),
      enter),
  );
}

export async function initEco(context) {
  if (!P()) return;
  ctx = context;
  const save = library.save;
  const remove = library.remove.bind(library);
  library.save = (rec) => { stamp(rec); return Promise.resolve(save(rec)).then((x) => { schedule(); return x; }); };
  library.remove = (id) => remove(id).then((x) => { publish(); return x; });
  window.addEventListener('fo-eco', takeRequest);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') publish();
    else takeRequest();
  });
  await takeRequest();
  publish();
}
