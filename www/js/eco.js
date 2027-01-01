// Связь с приложением «Полка» (только Android): снимок библиотеки для неё и приём книг из неё.
import { library } from './store.js';
import { decodeText } from './util.js';
import { fb2Meta, quickFb2Info } from './bookinfo.js';
import * as native from './native.js';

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
    const i = r.info || {};
    books.push({
      eid: await ecoId(r.name),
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
    });
  }
  return books;
}

export function publish() {
  const p = P();
  if (!p || !ctx || library.inMemory) return chain;
  clearTimeout(timer);
  chain = chain
    .then(async () => p.publish({ data: JSON.stringify({ v: 1, at: Date.now(), books: await snapshot() }) }))
    .catch((e) => console.warn('eco publish', e));
  return chain;
}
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

/** Кнопка «Синхронизировать» в настройках. */
export async function syncWithPolka() {
  const p = P();
  if (!p) return;
  ctx.toast('Синхронизирую с Полкой…');
  await publish();
  const r = await p.openPolka();
  if (!r?.ok) ctx.toast('Приложение «Полка» не найдено', 4000);
}

export async function initEco(context) {
  if (!P()) return;
  ctx = context;
  const save = library.save;
  const remove = library.remove.bind(library);
  library.save = (rec) => Promise.resolve(save(rec)).then((x) => { schedule(); return x; });
  library.remove = (id) => remove(id).then((x) => { publish(); return x; });
  window.addEventListener('fo-eco', takeRequest);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') publish();
    else takeRequest();
  });
  await takeRequest();
  publish();
}
