// Главный модуль: библиотека, панели чтения, диалоги.
import { $, el, esc, hashBuffer, pct } from './util.js';
import { library, prefs } from './store.js';
import { parseBook } from './parsers/index.js';
import { Reader } from './reader.js';
import { NativeReader } from './native-reader.js';
import { cfg } from './config.js';
import { createSettingsUI } from './settings-ui.js';
import { colorField } from './colorpicker.js';
import { attachGestures } from './gestures.js';
import * as native from './native.js';
import { initEco, polkaPage, addToPolka } from './eco.js';
import './glass-select.js';
import { frostEls } from './frost.js';
import { matcher, smartFilter } from './search.js';
import { readState } from './eco.js';
import { hasInfo, quickFb2Info } from './bookinfo.js';
import { PageIndexer, layoutKey, putPages, totalChars, pagesOf, charsPerPage } from './pageindex.js';
import { decodeText } from './util.js';
import { applyLook, resolveTheme } from './appearance.js';
import { STAMPS, UNDERLINES, RINGS, drawPreview } from './doodle.js';

// ============================================================ состояние =====
const state = { rec: null, book: null, menu: false, wake: null };

const readerEl = $('#reader');
// в приложении Android страницы рисует Java (если включено в настройках), всё остальное — то же самое
const reader = new (window.FoNative ? NativeReader : Reader)({
  root: readerEl,
  stage: $('#stage'),
  viewport: $('#viewport'),
  flow: $('#flow'),
  status: { title: $('#st-title'), page: $('#st-page'), pct: $('#st-pct'), line: $('#st-line i') },
  onPosition: (pos, percent) => savePosition(pos, percent),
  onTap: (zone) => onTap(zone),
  onNote: (note) => showNote(note),
  onToast: (msg) => toast(msg),
  onHistory: (n) => ($('#b-back').hidden = n === 0),
  onPage: () => updateBookmarkUi(),
  onCounted: () => onPagesCounted(),
  onOpenUrl: (u) => openExternal(u),
});
// ============================================================ утилиты UI =====
let toastTimer;
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function showLoading(text) {
  $('#loading-text').textContent = text || 'Загрузка…';
  $('#loading').hidden = false;
}
const hideLoading = () => ($('#loading').hidden = true);

/**
 * Стек «слоёв» (читалка, панели, диалоги). В браузере он связан с историей — работает кнопка «Назад».
 * В приложении Android «назад» приходит из нативной оболочки и вызывает window.__alBack().
 */
const NATIVE = native.isNative();
const layers = [];
function pushLayer(onClose, kind = '', intercept = null) {
  layers.push({ close: onClose, kind, intercept });
  if (!NATIVE) history.pushState({ layer: layers.length }, '');
}
function popLayer() {
  const top = layers.at(-1);
  // подраздел настроек: «назад» возвращает на уровень выше, а не закрывает панель
  if (top?.intercept?.()) {
    if (!NATIVE) history.pushState({ layer: layers.length }, '');
    return;
  }
  layers.pop();
  top?.close();
}
function closeTopLayer() {
  if (!layers.length) return;
  if (NATIVE) popLayer();
  else history.back();
}
window.addEventListener('popstate', () => popLayer());

/** Жест «назад» в приложении: закрываем самое верхнее, и только потом уходим из книги в библиотеку. */
function handleBack() {
  if (!$('#note').hidden) {
    $('#note').hidden = true;
    return true;
  }
  const top = layers.at(-1);
  if (!top) return false;
  if (top.kind === 'reader' && state.menu) {
    setMenu(false);
    return true;
  }
  popLayer();
  return true;
}
window.__alBack = handleBack;

function openSheet({ title, pad = false, onClose }) {
  const overlay = el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const body = el('div', { class: 'sheet-body' + (pad ? ' pad' : '') });
  const closeBtn = el('button', { class: 'icon-btn', 'aria-label': 'Закрыть', onclick: () => closeTopLayer() }, iconEl('i-close'));
  const titleEl = el('h2', { text: title });
  const sheet = el('div', { class: 'sheet' }, el('div', { class: 'sheet-head' }, titleEl, closeBtn), body);
  overlay.append(el('i', { class: 'bc-blur' }), sheet);
  const openedAt = Date.now();
  // после долгого тапа палец ещё на экране: игнорируем «закрывающий» клик сразу после открытия
  const outside = (e) => {
    if (e.target === overlay && Date.now() - openedAt > 600) closeTopLayer();
  };
  overlay.addEventListener('mousedown', outside);
  $('#dialog-root').append(overlay);
  const lock = readerEl.hidden; // на главной страница за окном не должна скроллиться и нажиматься
  if (lock) document.documentElement.classList.add('modal-open');
  let closed = false;
  const remove = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (lock && !document.querySelector('#dialog-root .overlay, .panel.modal')) document.documentElement.classList.remove('modal-open');
    onClose?.();
  };
  pushLayer(remove, 'modal');
  return { body, close: () => closeTopLayer(), root: overlay, setTitle: (t) => (titleEl.textContent = t) };
}

/** Выезжающая панель без затемнения: справа — настройки, слева — главы и закладки. */
const panels = { left: null, right: null };
function openPanel({ side, title, back = false, peek = false, onClose }) {
  panels[side]?.close();
  if (innerWidth < 760) panels[side === 'left' ? 'right' : 'left']?.close();
  const body = el('div', { class: 'sheet-body' });
  const closeBtn = el('button', { class: 'icon-btn', 'aria-label': 'Закрыть', onclick: () => closeTopLayer() }, iconEl('i-close'));
  const backBtn = el('button', { class: 'icon-btn back', 'aria-label': 'Назад', hidden: true }, iconEl('i-back'));
  const titleEl = el('h2', { text: title });
  const head = el('div', { class: 'sheet-head' }, back ? backBtn : null, titleEl);
  // «side» — логическая роль (содержание / настройки); с включённым обменом панели выезжают с противоположных сторон
  const shown = document.documentElement.dataset.swap === '1' ? (side === 'left' ? 'right' : 'left') : side;
  const inLib = !!$('#reader')?.hidden; // на главной настройки — отдельное окно по центру
  const root = el('aside', { class: 'panel ' + shown + (inLib ? ' modal' : ''), role: 'dialog', 'aria-label': title }, head, body);
  if (inLib) root.style.setProperty('--lib-top', Math.ceil(($('.lib-head')?.getBoundingClientRect().bottom || 90) + 8) + 'px');
  let eyeBtn = null;
  if (peek) {
    // «глазик»: пока держите палец, панель почти прозрачна — видно, как выглядит страница
    const eye = el('button', { class: 'icon-btn peek-btn', oncontextmenu: (e) => e.preventDefault(), 'aria-label': 'Подержать: посмотреть страницу сквозь панель' }, iconEl('i-eye'));
    const on = (v) => (e) => {
      e.preventDefault();
      root.classList.toggle('peek', v);
      document.documentElement.classList.toggle('peeking', v); // на главной убираем и размытие за окном
    };
    eye.addEventListener('pointerdown', on(true));
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) eye.addEventListener(ev, on(false));
    head.append(eye);
    eyeBtn = eye;
  }
  head.append(closeBtn);
  const inLib2 = !!$('#reader')?.hidden;
  const scrim = $('#panel-scrim') || el('div', { id: 'panel-scrim', class: 'panel-scrim' });
  if (!scrim.isConnected) {
    // тап за панелью только закрывает её и не доходит до книг и страницы
    scrim.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    scrim.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); for (const s of ['left', 'right']) panels[s]?.close(); });
    $('#panel-root').prepend(scrim);
  }
  scrim.classList.toggle('blur', inLib2);
  if (inLib2) document.documentElement.classList.add('modal-open');
  $('#panel-root').append(root);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('in')));
  let closed = false;
  const handle = {
    body,
    root,
    back: backBtn,
    head,
    close: () => {
      if (closed) return;
      const i = layers.findIndex((l) => l.close === remove);
      if (i >= 0) layers[i].intercept = null; // закрываем целиком, без шага «назад» по подразделам
      if (i >= 0 && i === layers.length - 1) closeTopLayer();
      else {
        if (i >= 0) layers.splice(i, 1);
        remove();
      }
    },
    setTitle: (t) => (titleEl.textContent = t),
  };
  const remove = () => {
    if (closed) return;
    closed = true;
    if (panels[side] === handle) panels[side] = null;
    if (!panels.left && !panels.right) $('#panel-scrim')?.remove();
    if (root.classList.contains('modal')) document.documentElement.classList.remove('modal-open');
    if (root.classList.contains('modal')) root.remove(); // окно по центру: без анимации закрытия (стекло с размытием дорого двигать)
    else {
      root.classList.remove('in');
      setTimeout(() => root.remove(), 260);
    }
    onClose?.();
  };
  panels[side] = handle;
  pushLayer(remove, 'panel', () => handle.onBack?.() === true);
  return handle;
}

function openExternal(url) {
  if (NATIVE) native.openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

function iconEl(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}

const hasDialog = () => !!$('#dialog-root').firstChild; // только модальные окна; панели не мешают чтению

// ============================================================ настройки =====
const eff = () => cfg.effective();

/** Значки строки состояния: на светлом фоне страницы — тёмные, на тёмном — светлые (в библиотеке фон тёмный). */
function updateBars(S) {
  let light = resolveTheme(S) === 'light'; // в библиотеке значки зависят от темы приложения
  if (!readerEl.hidden) {
    light = false;
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = S.colorBg || '#000';
    const v = c.fillStyle; // нормализованный #rrggbb
    const n = /^#([0-9a-f]{6})$/i.exec(v);
    if (n) {
      const x = parseInt(n[1], 16);
      const L = 0.2126 * ((x >> 16) & 255) + 0.7152 * ((x >> 8) & 255) + 0.0722 * (x & 255);
      light = L > 150;
    }
  }
  native.setBarsLight(light);
}

const LIB_BG = { dark: '#0b0d14', light: '#e9edf8' };
function setLibMeta() {
  document.querySelector('meta[name="theme-color"]').content = LIB_BG[resolveTheme(eff())];
}
window.addEventListener('lookchange', () => { if (readerEl.hidden) { setLibMeta(); if (NATIVE) updateBars(eff()); } });

function applyAll() {
  const S = eff();
  applyLook(S);
  if (readerEl.hidden) setLibMeta();
  document.documentElement.dataset.swap = S.swapPanels ? '1' : '0';
  if (!readerEl.hidden) applyBrightness(S.brightness);
  if (!readerEl.hidden) document.querySelector('meta[name="theme-color"]').content = S.colorBg;
  if (NATIVE) updateBars(S);
  if (state.full) applyInsets();
  reader.setSettings(S);
  updateWakeLock();
}

// ---- яркость: в приложении — настоящая яркость окна устройства, в браузере — затемнение страницы
let brightSent = null;
function applyBrightness(v) {
  v = Number(v) || 0;
  if (NATIVE) {
    const val = v > 0 ? Math.max(0.01, v / 100) : -1;
    if (val !== brightSent) {
      brightSent = val;
      native.setBrightness(val);
    }
    $('#dim').style.opacity = '0';
  } else $('#dim').style.opacity = v > 0 ? String(1 - Math.max(20, v) / 100) : '0';
}
function releaseBrightness() {
  brightSent = null;
  if (NATIVE) native.setBrightness(-1);
  $('#dim').style.opacity = '0';
}

let commitTimer;
function commit() {
  // не «откладываем» при каждом движении, а применяем не чаще раза в ~50 мс — цвет меняется прямо под пальцем
  if (commitTimer) return;
  commitTimer = setTimeout(() => {
    commitTimer = 0;
    cfg.save();
    applyAll();
  }, 50);
}
function commitNow() {
  clearTimeout(commitTimer);
  commitTimer = 0;
  cfg.save();
  applyAll();
}

async function updateWakeLock() {
  const want = cfg.g.keepAwake && !readerEl.hidden && document.visibilityState === 'visible';
  window.FoNative?.keepAwake?.(!!want); // в приложении Android веб-замок экрана может не работать
  try {
    if (want && !state.wake && navigator.wakeLock) {
      state.wake = await navigator.wakeLock.request('screen');
      state.wake.addEventListener('release', () => (state.wake = null));
    } else if (!want && state.wake) {
      await state.wake.release();
      state.wake = null;
    }
  } catch {
    /* не поддерживается — не страшно */
  }
}

// ---- свои шрифты (можно добавить несколько)
const userFonts = { list: [] };
async function loadUserFonts() {
  userFonts.list = [];
  try {
    let recs = (await library.getMeta('userFonts')) || [];
    const legacy = await library.getMeta('userFont');
    if (legacy && !recs.length) recs = [legacy];
    for (const r of recs) {
      const name = r.name.replace(/["\\]/g, '');
      const face = new FontFace(`UF ${name}`, await r.blob.arrayBuffer());
      await face.load();
      document.fonts.add(face);
      userFonts.list.push({ name, blob: r.blob });
      reader.addFont?.(name, r.blob);
    }
  } catch {
    /* шрифты необязательны */
  }
}
const fontsApi = {
  names: () => userFonts.list.map((f) => f.name),
  async add(file) {
    const name = file.name.replace(/\.\w+$/, '').replace(/["\\]/g, '');
    const recs = userFonts.list.filter((f) => f.name !== name).map((f) => ({ name: f.name, blob: f.blob }));
    recs.push({ name, blob: new Blob([await file.arrayBuffer()]) });
    await library.putMeta('userFonts', recs);
    await loadUserFonts();
    return name;
  },
  async clear() {
    await library.putMeta('userFonts', []);
    await library.delMeta('userFont');
    await loadUserFonts();
  },
};

const settingsUI = createSettingsUI({ openPanel, iconEl, commit, toast, fonts: fontsApi, polkaPage: NATIVE ? polkaPage : null });
function openSettings(page) {
  if (panels.right) return; // уже открыты (например, долгий тап по зоне «Настройки»)
  settingsUI(page);
}

// ============================================================ библиотека =====
function placeholderHue(s) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

async function makeThumb(url) {
  if (!url) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const h = 300;
    const w = Math.max(1, Math.round((img.naturalWidth / img.naturalHeight) * h));
    const c = document.createElement('canvas');
    c.width = Math.min(w, 400);
    c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  }
}

const libView = { q: '', sort: prefs.get('libSort', 'recent'), range: prefs.get('libFRange', null), fandoms: prefs.get('libFFandoms', []) };
// libView.range = [от, до|null]: null вместо «до» — без верхней границы
const inRange = (n) => { const r = libView.range; return !r || (n >= r[0] && (r[1] == null || n <= r[1])); };
const fkey = (x) => String(x).trim().toLowerCase().replace(/ё/g, 'е');
const filterCount = () => (libView.range ? 1 : 0) + (libView.fandoms.length ? 1 : 0);
const indexer = new PageIndexer({
  reader,
  readerHidden: () => readerEl.hidden,
  onProgress: (d, t) => { idxProgress = t ? [d, t] : null; filterInfo?.(); },
  onIndexed: () => { if (filterCount() || filterUi) refreshLibLater(); },
});
let idxProgress = null;
let filterInfo = null; // обновляет подпись в окне фильтров
let filterUi = false;
let refreshTimer = 0;
const refreshLibLater = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => renderLibrary(), 700); };
const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });
// дочитанная книга (по выставленной дате или по месту чтения)
const readDone = (r) => readState(r).st === 'done';
const readTime = (r) => (r.readAt ? Date.parse(r.readAt + 'T12:00:00') : 0);
// когда книгу читали: у дочитанной — выставленная дата, а не то, когда её последний раз открывали
const recentTime = (r) => (r.readAt && readDone(r) ? readTime(r) : r.lastOpen || 0);
const shownPart = (r) => (readDone(r) && r.readAt ? 1 : r.percent || 0);
function sortBooks(list) {
  const by = {
    recent: (a, b) => recentTime(b) - recentTime(a),
    title: (a, b) => collator.compare(a.title || a.name, b.title || b.name),
    author: (a, b) => collator.compare(a.author || '\uffff', b.author || '\uffff') || collator.compare(a.title || '', b.title || ''),
    added: (a, b) => (readTime(b) || b.added || 0) - (readTime(a) || a.added || 0),
    progress: (a, b) => shownPart(b) - shownPart(a),
  };
  return [...list].sort(by[libView.sort] || by.recent);
}


/** Крестик в поле поиска: виден, только когда там что-то набрано. */
function clearable(input) {
  if (!input.placeholder) input.placeholder = ' '; // по нему CSS узнаёт, пусто ли поле
  const x = el('button', { type: 'button', class: 'sx-clear', 'aria-label': 'Стереть' }, iconEl('i-close'));
  x.addEventListener('pointerdown', (e) => e.preventDefault()); // клавиатура не прячется
  x.addEventListener('click', () => {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  const wrap = el('span', { class: 'sx' });
  if (input.parentNode) input.before(wrap);
  wrap.append(input, x);
  return wrap;
}

/** Обложка книги: своя картинка или цветная заглушка с названием и автором. */
function coverEl(rec, withProgress = false) {
  return el(
    'div',
    { class: 'cover', style: `--ch:${placeholderHue(rec.title + rec.id)}` },
    rec.thumb
      ? el('img', { src: rec.thumb, alt: '' })
      : el('div', { class: 'ph-wrap' }, el('div', { class: 'ph-title', text: rec.title }), rec.author ? el('div', { class: 'ph-author', text: rec.author }) : null),
    el('i', { class: 'spine' }),
    ...frostEls(rec.title + rec.id, el),
    withProgress && shownPart(rec) > 0 ? el('div', { class: 'bar-progress' }, el('i', { style: `width:${Math.round(shownPart(rec) * 100)}%` })) : null,
  );
}

// ---- дата прочтения, проставляемая вручную (временно: для переноса из старой читалки; поле rec.readAt = 'ГГГГ-ММ-ДД')
const ruDate = (iso) => iso.split('-').reverse().join('.');
function readDateEl(rec, changed) {
  const now = new Date();
  const today = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const input = el('input', { type: 'date', class: 'text-input', min: '1990-01-01', max: today, 'aria-label': 'Дата прочтения' });
  input.value = rec.readAt || '';
  const clear = el('button', { class: 'icon-btn', 'aria-label': 'Убрать дату', onclick: () => { input.value = ''; store(); } }, iconEl('i-close'));
  clear.hidden = !rec.readAt;
  const store = () => {
    // пока год набирают с клавиатуры, в поле бывает «0002» — такое не сохраняем
    if (input.value && (input.value < input.min || input.value > today)) return;
    if (input.value) rec.readAt = input.value;
    else delete rec.readAt;
    rec.readSetAt = Date.now();
    clear.hidden = !rec.readAt;
    library.save(rec).catch(() => toast('Не удалось сохранить дату'));
    changed();
  };
  input.addEventListener('change', store);
  return el('div', { class: 'bc-sec' }, el('div', { class: 'bc-label', text: 'Прочитано' }), el('div', { class: 'bc-read' }, input, clear));
}

/** Карточка книги: описание из первых страниц, кнопки «Читать» и «Закрыть». */
async function openCard(rec) {
  const chips = (arr, cls) => el('div', { class: 'bc-chips ' + cls }, arr.map((t) => el('span', { class: 'bc-chip', text: t })));
  const body = el('div', { class: 'bc-body' });
  const head = el('div', { class: 'bc-head' });
  const overlay = el('div', { class: 'overlay bookcard-ov', role: 'dialog', 'aria-modal': 'true', 'aria-label': rec.title });
  let closed = false;
  const remove = () => {
    if (closed) return;
    closed = true;
    // закрываем сразу и целиком: стекло, размытие и содержимое исчезают вместе
    overlay.remove();
    document.documentElement.classList.remove('modal-open');
    if (dirty) renderLibrary();
  };
  let dirty = false;
  const read = el('button', { class: 'btn primary', onclick: () => { const i = layers.findIndex((l) => l.close === remove); if (i >= 0) layers.splice(i, 1); remove(); openBook(rec.id); } }, iconEl('i-book'), el('span', { text: 'Читать' }));
  const del = el(
    'button',
    {
      class: 'btn bc-del',
      'aria-label': 'Удалить из библиотеки',
      onclick: async () => {
        if (!confirm(`Удалить «${rec.title}» из библиотеки?`)) return;
        await library.remove(rec.id);
        dirty = true;
        closeTopLayer();
      },
    },
    iconEl('i-trash'),
    el('span', { text: 'Удалить' }),
  );
  const x = el('button', { class: 'icon-btn bc-x', 'aria-label': 'Закрыть', onclick: () => closeTopLayer() }, iconEl('i-close'));
  const sheet = el('div', { class: 'sheet bookcard' }, x, el('div', { class: 'bc-scroll' }, head, body), el('div', { class: 'bc-actions' }, del, read));
  overlay.append(el('i', { class: 'bc-blur' }), sheet);
  const openedAt = Date.now();
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay && Date.now() - openedAt > 350) closeTopLayer();
  });
  // тап за карточкой только закрывает её: книги под ней не нажимаются
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) e.stopPropagation();
  });
  $('#dialog-root').append(overlay);
  document.documentElement.classList.add('modal-open');
  pushLayer(remove, 'modal');

  const render = () => {
    const i = rec.info || {};
    head.replaceChildren(...[
      el('div', { class: 'bc-cover' }, coverEl(rec)),
      el(
        'div',
        { class: 'bc-main' },
        el('h2', { class: 'bc-title', text: rec.title }),
        rec.author ? el('div', { class: 'bc-author', text: rec.author }) : null,
        [i.size, i.parts ? `${i.parts} ${plural(+i.parts, 'часть', 'части', 'частей')}` : '', i.rating, i.status].filter(Boolean).length
          ? chips([i.size, i.parts ? `${i.parts} ${plural(+i.parts, 'часть', 'части', 'частей')}` : '', i.rating, i.status].filter(Boolean), 'meta')
          : null,
        i.fandom?.length ? el('div', { class: 'bc-sec' }, el('div', { class: 'bc-label', text: i.fandom.length > 1 ? 'Фэндомы' : 'Фэндом' }), chips(i.fandom, 'fandom')) : null,
        i.pairing ? el('div', { class: 'bc-sec' }, el('div', { class: 'bc-label', text: 'Пэйринг и персонажи' }), el('div', { class: 'bc-pairing', text: i.pairing })) : null,
        readDateEl(rec, () => { dirty = true; }),
        NATIVE ? el('button', { class: 'btn bc-polka', onclick: () => addToPolka(rec) }, 'Добавить в Полку') : null,
      ),
    ].filter(Boolean));
    body.replaceChildren(
      ...[i.tags?.length ? el('div', { class: 'bc-sec' }, el('div', { class: 'bc-label', text: 'Метки' }), chips(i.tags, 'tags')) : null,
      i.desc ? el('div', { class: 'bc-sec' }, el('div', { class: 'bc-label', text: 'Описание' }), el('div', { class: 'bc-desc' }, i.desc.split('\n').map((p) => el('p', { text: p })))) : null,
      !hasInfo(i) && rec.info ? el('div', { class: 'bc-empty', text: 'В начале книги нет описания.' }) : null,
      !rec.info ? el('div', { class: 'bc-empty', text: 'Читаю начало книги…' }) : null,
    ].filter(Boolean));
  };
  render();

  if (!rec.info) {
    // старые записи библиотеки: один раз разбираем начало файла и запоминаем результат.
    // Ждём конца анимации, чтобы не фризить первое открытие.
    await new Promise((r) => setTimeout(r, 420));
    try {
      if (closed) return;
      const blob = await library.getFile(rec.id);
      if (blob) {
        let res = null;
        if (/\.fb2$/i.test(rec.name)) {
          const buf = new Uint8Array(await blob.slice(0, 500000).arrayBuffer());
          res = quickFb2Info(decodeText(buf));
        } else {
          const book = await parseBook(rec.name, await blob.arrayBuffer());
          res = { info: book.info || {}, title: book.title, author: book.author };
          book.dispose?.();
        }
        rec.info = res.info || {};
        const hint = rec.info.titleHint || res.title;
        const ahint = rec.info.authorHint || res.author;
        if (hint && hint !== rec.title && /^(unknown|без названия)/i.test(rec.title)) { rec.title = hint; dirty = true; }
        if (ahint && ahint !== rec.author && (!rec.author || rec.author === 'knkshn')) { rec.author = ahint; dirty = true; }
        await library.save(rec);
      } else rec.info = {};
    } catch {
      rec.info = {};
    }
    if (!closed) render();
  }
}
const plural = (n, a, b, c) => ((n % 10 === 1 && n % 100 !== 11) ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);

let libRecs = []; // последний список записей: нужен диалогам, чтобы не ждать базу
const cardCache = new Map(); // id → { sig, el, rec }: карточки не пересоздаются при каждой перерисовке
const hashOf = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
function cardFor(rec) {
  const sig = `${rec.title}\n${rec.author || ''}\n${rec.thumb ? rec.thumb.length : 0}\n${rec.percent > 0 ? pct(rec.percent) : ''}\n${rec.readAt || ''}\n${shownPart(rec).toFixed(3)}`;
  let c = cardCache.get(rec.id);
  if (!c || c.sig !== sig) {
    c = { sig, rec };
    const open = el(
      'button',
      { class: 'card-open', onclick: () => openCard(c.rec), 'aria-label': `О книге: ${rec.title}` },
      coverEl(rec, true),
      el('div', { class: 'p', text: rec.readAt ? `Прочитано ${ruDate(rec.readAt)}` : rec.percent > 0 ? `Прочитано ${pct(rec.percent)}` : 'Не начата' }),
    );
    // вариант снега на книге закреплён за файлом, а не за местом в списке
    const h = hashOf(rec.id);
    c.el = el('div', { class: 'card', 'data-sa': String(h % 5), 'data-sb': String((h >>> 8) % 7) }, open);
    cardCache.set(rec.id, c);
  }
  c.rec = rec;
  return c.el;
}

async function renderLibrary() {
  const all = await library.list();
  libRecs = all;
  const q = libView.q.trim();
  const key = layoutKey(reader.s || {});
  const cpp = charsPerPage(all, key);
  const fset = new Set(libView.fandoms);
  const found = q ? smartFilter(all, q, (r) => `${r.title} ${r.author || ''} ${r.name}`) : all;
  const list = sortBooks(found).filter((r) => {
    if (libView.range) {
      const pg = pagesOf(r, key, cpp);
      if (!pg || !inRange(pg.n)) return false;
    }
    if (fset.size && !(r.info?.fandom || []).some((f) => fset.has(fkey(f)))) return false;
    return true;
  });
  $('#btn-filter').classList.toggle('active', filterCount() > 0);
  $('#btn-filter').dataset.n = filterCount() || '';
  $('#lib-tools').hidden = all.length === 0;
  const grid = $('#book-list');
  const ids = new Set(all.map((r) => r.id));
  for (const id of cardCache.keys()) if (!ids.has(id)) cardCache.delete(id);
  const next = list.map(cardFor);
  if (all.length && !list.length) next.push(el('div', { class: 'empty-note', style: 'grid-column:1/-1', text: filterCount() ? 'Нет книг под выбранные фильтры' : 'Ничего не найдено' }));
  const cur = [...grid.children];
  // если набор и порядок те же — DOM не трогаем вообще (узоры и картинки не перерисовываются)
  if (cur.length !== next.length || cur.some((n, k) => n !== next[k])) grid.replaceChildren(...next);
  $('#empty').hidden = all.length > 0;
  $('#recent-title').hidden = all.length === 0;
}

// ============================================================ открытие книг =====
function pickFile() {
  const input = $('#file-input');
  // accept намеренно не задаём: Android не знает MIME-тип .fb2 и делает такие файлы неактивными в выборе
  input.removeAttribute('accept');
  input.value = '';
  input.click();
}

/** Разбирает книгу и кладёт её в библиотеку. Возвращает { rec, book } или { id, existed: true }. */
async function addToLibrary(file, buffer) {
  const buf = buffer || (await file.arrayBuffer());
  const id = await hashBuffer(buf);
  if (await library.get(id)) return { id, existed: true };
  const book = await parseBook(file.name, buf);
  const rec = {
    id,
    name: file.name,
    title: book.title,
    author: book.author,
    format: book.format,
    size: file.size ?? buf.byteLength,
    added: Date.now(),
    lastOpen: Date.now(),
    pos: null,
    percent: 0,
    bookmarks: [],
    thumb: await makeThumb(book.cover),
    info: book.info || {},
  };
  let saved = true;
  try {
    await library.putFile(id, new Blob([buf]));
    await library.save(rec);
  } catch {
    saved = false;
  }
  return { rec, book, saved };
}

async function importFile(file) {
  if (!readerEl.hidden) return toast('Сначала вернитесь в библиотеку');
  showLoading(`Открываю «${file.name}»…`);
  try {
    const r = await addToLibrary(file);
    if (r.existed) {
      hideLoading();
      return openBook(r.id);
    }
    if (!r.saved) toast('Не удалось сохранить книгу в библиотеке — её можно читать, но без закладки в списке');
    await startReading(r.rec, r.book);
  } catch (e) {
    console.error(e);
    toast(e.message || 'Не удалось открыть файл', 4500);
  } finally {
    hideLoading();
  }
}

/** Несколько файлов сразу: все добавляются в библиотеку; если файл один — он открывается. */
async function importFiles(files) {
  files = [...files];
  if (files.length === 1) return importFile(files[0]);
  if (!readerEl.hidden) return toast('Сначала вернитесь в библиотеку');
  let added = 0;
  let skipped = 0;
  const failed = [];
  showLoading('Добавляю книги…');
  try {
    for (let i = 0; i < files.length; i++) {
      $('#loading-text').textContent = `Добавляю ${i + 1} из ${files.length}: ${files[i].name}`;
      try {
        const r = await addToLibrary(files[i]);
        if (r.existed) skipped++;
        else {
          added++;
          r.book.dispose?.();
        }
      } catch (e) {
        failed.push(files[i].name);
      }
    }
  } finally {
    hideLoading();
  }
  await renderLibrary();
  indexer.kick();
  toast(`Добавлено: ${added}${skipped ? `, уже были: ${skipped}` : ''}${failed.length ? `, не удалось: ${failed.length}` : ''}`, 4500);
}

// ---- папка с книгами (только в приложении Android): выбрать папку один раз и добавлять книги оттуда
const BOOK_EXT = /\.(fb2|fb2\.zip|epub|txt|html?|zip)$/i;
/** Добавляет в библиотеку файлы из выбранной папки. */
async function addFolderFiles(chosen) {
  showLoading('Добавляю книги…');
  let added = 0;
  let skipped = 0;
  let failed = 0;
  for (let i = 0; i < chosen.length; i++) {
    $('#loading-text').textContent = `Добавляю ${i + 1} из ${chosen.length}: ${chosen[i].name}`;
    try {
      const data = await native.readFile(chosen[i].uri);
      if (!data) throw new Error('read');
      const r = await addToLibrary({ name: chosen[i].name, size: chosen[i].size }, data);
      if (r.existed) skipped++;
      else {
        added++;
        r.book.dispose?.();
      }
    } catch {
      failed++;
    }
  }
  hideLoading();
  await renderLibrary();
  indexer.kick();
  checkFolder();
  toast(`Добавлено: ${added}${skipped ? `, уже были: ${skipped}` : ''}${failed ? `, не удалось: ${failed}` : ''}`, 4500);
}

/** Папки под наблюдением. Раньше была одна («booksFolder») — переносим в список. */
function getFolders() {
  let list = prefs.get('booksFolders', null);
  if (!Array.isArray(list)) {
    const old = prefs.get('booksFolder', null);
    list = old ? [old] : [];
    prefs.set('booksFolders', list);
  }
  return list;
}
const setFolders = (list) => prefs.set('booksFolders', list);
/** Имя вида «1000012345» или «msf:…» — это номер документа, а не название. */
const badName = (n) => !n || /^(msf:)?\d+$/.test(n) || /^[a-z]+:\d+$/i.test(n);

/** При каждом заходе в приложение смотрим, не появились ли в выбранных папках новые книги. */
const folderCache = new Map(); // uri → список файлов из прошлого просмотра папки
let folderChecking = false;
async function checkFolder() {
  const banner = $('#folder-banner');
  const folders = getFolders();
  if (!NATIVE || !folders.length || !readerEl.hidden || folderChecking) {
    if (!folders.length) banner.hidden = true;
    return;
  }
  folderChecking = true;
  try {
    const known = await library.list();
    const seen = new Set(prefs.get('folderSeen', []));
    const fresh = [];
    const where = [];
    const taken = new Set();
    for (const cur of folders) {
      const r = await native.listFolder(cur.uri);
      if (!r?.files) continue;
      folderCache.set(cur.uri, r.files);
      const mine = r.files.filter((f) => {
        const key = f.name + ':' + f.size;
        if (!BOOK_EXT.test(f.name) || seen.has(key) || taken.has(key)) return false;
        return !known.some((k) => k.name === f.name && k.size === f.size);
      });
      mine.forEach((f) => taken.add(f.name + ':' + f.size));
      if (mine.length) where.push(`«${cur.name}»: ${mine.length}`);
      fresh.push(...mine);
    }
    if (!fresh.length) {
      banner.hidden = true;
      return;
    }
    banner.replaceChildren(
      el('span', { text: `Новых книг: ${fresh.length} (${where.join(', ')})` }),
      el('button', { class: 'btn primary', onclick: () => addFolderFiles(fresh) }, 'Добавить'),
      el('button', { class: 'btn', onclick: () => openFolder() }, 'Папки…'),
      el('button', { class: 'btn', onclick: () => {
        prefs.set('folderSeen', [...seen, ...fresh.map((f) => f.name + ':' + f.size)]);
        banner.hidden = true;
      } }, 'Не сейчас'),
    );
    banner.hidden = false;
  } finally {
    folderChecking = false;
  }
}

// двойной ползунок: шкала корневая (короткие книги не слипаются), «магниты» на контрольных значениях, но выбрать можно любое
function rangeSlider(max, init, onInput, onDone) {
  const pos = (v) => Math.sqrt(Math.max(0, v) / max);
  const val = (p) => Math.round(p * p * max);
  let ticks = [0, 50, 100, 200, 400, 800, 1600, 3200].filter((t) => t < max * 0.85);
  ticks.push(max);
  let lo = init ? Math.min(init[0], max) : 0;
  let hi = init && init[1] != null ? Math.min(init[1], max) : max;
  const label = el('div', { class: 'rs-label' });
  const fill = el('i', { class: 'rs-fill' });
  const tLo = el('button', { class: 'rs-thumb', 'aria-label': 'Минимум страниц', type: 'button' });
  const tHi = el('button', { class: 'rs-thumb', 'aria-label': 'Максимум страниц', type: 'button' });
  const track = el('div', { class: 'rs-track' }, fill, tLo, tHi);
  const tickEls = ticks.map((t) => el('span', { class: 'rs-tick', style: `left:${pos(t) * 100}%`, text: String(t) }));
  const dots = ticks.map((t) => el('i', { class: 'rs-dot', style: `left:${pos(t) * 100}%` }));
  track.append(...dots);
  const box = el('div', { class: 'rs' }, label, track, el('div', { class: 'rs-ticks' }, ...tickEls));
  const draw = () => {
    tLo.style.left = pos(lo) * 100 + '%';
    tHi.style.left = pos(hi) * 100 + '%';
    fill.style.left = pos(lo) * 100 + '%';
    fill.style.width = (pos(hi) - pos(lo)) * 100 + '%';
    label.textContent = lo <= 0 && hi >= max ? 'Любое количество страниц' : `${lo} – ${hi >= max ? max + '+' : hi} стр.`;
  };
  const drag = (thumb, isLo) => {
    thumb.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      thumb.setPointerCapture(e.pointerId);
      const rect = track.getBoundingClientRect();
      const move = (ev) => {
        const x = Math.min(rect.width, Math.max(0, ev.clientX - rect.left));
        let v = val(x / rect.width);
        for (const t of ticks) if (Math.abs(pos(t) * rect.width - x) < 11) { v = t; break; }
        if (isLo) lo = Math.min(v, hi);
        else hi = Math.max(v, lo);
        draw();
        onInput(lo, hi);
      };
      const up = () => {
        thumb.removeEventListener('pointermove', move);
        thumb.removeEventListener('pointerup', up);
        thumb.removeEventListener('pointercancel', up);
        onDone(lo, hi);
      };
      thumb.addEventListener('pointermove', move);
      thumb.addEventListener('pointerup', up);
      thumb.addEventListener('pointercancel', up);
    });
    thumb.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
      if (!d) return;
      const step = Math.max(1, Math.round(max / 100));
      if (isLo) lo = Math.max(0, Math.min(hi, lo + d * step));
      else hi = Math.min(max, Math.max(lo, hi + d * step));
      draw();
      onInput(lo, hi);
      onDone(lo, hi);
    });
  };
  drag(tLo, true);
  drag(tHi, false);
  draw();
  return {
    el: box,
    reset: () => { lo = 0; hi = max; draw(); },
  };
}

function openFilters() {
  const sheet = openSheet({ title: 'Фильтры', pad: true, onClose: () => { filterUi = false; filterInfo = null; } });
  sheet.root.classList.add('flt-ov');
  filterUi = true;
  const body = sheet.body;
  body.classList.add('filters');
  const key0 = layoutKey(reader.s || {});
  const cpp0 = charsPerPage(libRecs, key0);
  let maxP = 50;
  for (const r of libRecs) maxP = Math.max(maxP, pagesOf(r, key0, cpp0)?.n || 0);
  const store = (lo, hi) => {
    libView.range = lo <= 0 && hi >= maxP ? null : [lo, hi >= maxP ? null : hi];
    prefs.set('libFRange', libView.range);
  };
  let rt = 0;
  const live = (lo, hi) => { store(lo, hi); clearTimeout(rt); rt = setTimeout(() => { renderLibrary(); paint(); }, 90); };
  const slider = rangeSlider(maxP, libView.range, live, (lo, hi) => { store(lo, hi); renderLibrary(); paint(); });
  const save = () => {
    prefs.set('libFFandoms', libView.fandoms);
    renderLibrary();
    paint();
  };
  const note = el('p', { class: 'flt-note' });
  const fandomBox = el('div', { class: 'bc-chips flt-chips fandom flt-scroll' });
  const search = el('input', { type: 'search', class: 'flt-search', placeholder: 'Найти фандом', autocomplete: 'off', 'aria-label': 'Найти фандом' });
  const clear = el('button', { class: 'btn', onclick: () => { libView.range = null; libView.fandoms = []; prefs.set('libFRange', null); slider.reset(); save(); } }, 'Сбросить');
  const done = el('button', { class: 'btn primary', onclick: () => sheet.close() }, 'Готово');
  body.append(
    el('div', { class: 'bc-label', text: 'Страницы' }), slider.el,
    el('div', { class: 'bc-label', text: 'Фандомы' }), clearable(search), fandomBox,
    note,
    el('div', { class: 'set-actions tight' }, clear, done),
  );
  const toggle = (arr, id) => { const i = arr.indexOf(id); if (i < 0) arr.push(id); else arr.splice(i, 1); };
  function paint() {
    const key = layoutKey(reader.s || {});
    const cpp = charsPerPage(libRecs, key);
    let unknown = 0, approx = 0;
    for (const r of libRecs) {
      const pg = pagesOf(r, key, cpp);
      if (!pg) unknown++;
      else if (pg.approx) approx++;
    }
    // фандомы, которые знает читалка; с учётом выбранного диапазона страниц
    const byPages = (r) => { if (!libView.range) return true; const pg = pagesOf(r, key, cpp); return !!pg && inRange(pg.n); };
    const map = new Map();
    for (const r of libRecs) {
      if (!byPages(r)) continue;
      for (const f of new Set((r.info?.fandom || []).map(fkey))) {
        const name = (r.info.fandom || []).find((x) => fkey(x) === f);
        const e = map.get(f) || { name, n: 0 };
        e.n++;
        map.set(f, e);
      }
    }
    for (const f of libView.fandoms) if (!map.has(f)) map.set(f, { name: f, n: 0 });
    const score = matcher(search.value);
    const items = [...map.entries()].filter(([k, e]) => score(e.name) || libView.fandoms.includes(k)).sort((a, b) => b[1].n - a[1].n || collator.compare(a[1].name, b[1].name));
    fandomBox.replaceChildren(...(items.length ? items.map(([k, e]) => el('button', {
      class: 'bc-chip flt-chip' + (libView.fandoms.includes(k) ? ' on' : ''),
      onclick: () => { toggle(libView.fandoms, k); save(); },
    }, e.name, el('small', { text: String(e.n) }))) : [el('span', { class: 'flt-empty', text: 'Фандомов пока нет' })]));
    const bits = [`Найдено книг: ${document.querySelectorAll('#book-list .card').length}`];
    if (idxProgress) bits.push(`считаю страницы: ${idxProgress[0]} из ${idxProgress[1]}`);
    else if (unknown) bits.push(`не разобрано книг: ${unknown}`);
    if (approx && !idxProgress) bits.push(`у ${approx} число страниц примерное`);
    note.textContent = bits.join(' · ');
  }
  filterInfo = paint;
  search.addEventListener('input', paint);
  paint();
}

// Загрузки: системный выбор папки их не отдаёт, поэтому нужен «доступ ко всем файлам» — включается один раз
let pendingAccess = false;
async function addDownloads(redraw) {
  const r = await native.hasAllFiles();
  if (!r) return toast('Для этого нужна новая сборка приложения', 3500);
  const add = () => {
    const list = getFolders();
    if (list.some((x) => x.uri === r.path)) toast('Загрузки уже отслеживаются', 2000);
    else {
      setFolders([...list, { uri: r.path, name: 'Загрузки' }]);
      toast('Загрузки подключены', 2500);
      checkFolder();
    }
    redraw?.();
  };
  if (r.granted) return add();
  pendingAccess = true;
  toast('Включите «Разрешить доступ ко всем файлам» и вернитесь в приложение', 5000);
  native.requestAllFiles();
}
async function afterAccess() {
  if (!pendingAccess) return;
  const r = await native.hasAllFiles();
  if (!r?.granted) return;
  pendingAccess = false;
  const list = getFolders();
  if (!list.some((x) => x.uri === r.path)) {
    setFolders([...list, { uri: r.path, name: 'Загрузки' }]);
    toast('Загрузки подключены', 2500);
  }
  checkFolder();
}

async function openFolder() {
  const sheet = openSheet({ title: 'Папки с книгами', pad: true });
  const body = sheet.body;
  const draw = async () => {
    body.replaceChildren();
    const folders = getFolders();
    body.append(
      el('p', { text: folders.length
        ? 'Приложение следит за этими папками и предложит добавить новые книги.'
        : 'Папки не выбраны. Выберите папку, где лежат книги — приложение запомнит её. Можно добавить несколько.' }),
    );
    for (const f of folders) {
      const nameEl = el('b', { text: f.name });
      const row = el('div', { class: 'folder-row' },
        el('span', { class: 'folder-name' }, iconEl('i-folder'), nameEl),
        el('button', { class: 'btn', onclick: () => scan(f) }, 'Книги'),
        el('button', { class: 'btn', onclick: () => {
          setFolders(getFolders().filter((x) => x.uri !== f.uri));
          toast(`Папка «${f.name}» больше не отслеживается`, 2500);
          checkFolder();
          draw();
        } }, 'Убрать'),
      );
      body.append(row);
      // у старых записей вместо названия мог остаться номер — спрашиваем настоящее имя
      if (badName(f.name)) {
        native.folderName(f.uri).then((n) => {
          if (!n || n === f.name) return;
          setFolders(getFolders().map((x) => (x.uri === f.uri ? { ...x, name: n } : x)));
          nameEl.textContent = n;
        });
      }
    }
    body.append(
      el('div', { class: 'set-actions tight' },
        el('button', { class: 'btn', onclick: () => addDownloads(draw) }, iconEl('i-folder'), 'Загрузки (Downloads)'),
        el('button', { class: 'btn primary', onclick: async () => {
          const r = await native.pickFolder();
          if (!r?.uri) return;
          const list = getFolders();
          if (list.some((x) => x.uri === r.uri)) toast('Эта папка уже в списке', 2000);
          else {
            setFolders([...list, { uri: r.uri, name: r.name || r.uri }]);
            checkFolder();
          }
          draw();
        } }, iconEl('i-folder'), folders.length ? 'Добавить ещё папку…' : 'Выбрать папку…'),
      ),
    );
  };
  const sig = (fs) => fs.map((f) => f.name + ':' + f.size).join('|');
  function show(cur, files) {
    const known = libRecs;
    const has = (f) => known.some((k) => k.name === f.name && k.size === f.size);
    const list0 = files.filter((f) => BOOK_EXT.test(f.name));
    const nodes = [];
    if (!list0.length) {
      nodes.push(el('p', { text: 'В папке нет книг подходящих форматов.' }), el('div', { class: 'set-actions tight' }, el('button', { class: 'btn', onclick: draw }, 'Назад')));
      body.replaceChildren(...nodes);
      return;
    }
    const checks = [];
    const list = el('div', { class: 'folder-list' });
    for (const f of list0) {
      const input = el('input', { type: 'checkbox', checked: !has(f) });
      checks.push({ f, input });
      list.append(el('label', { class: 'chk' }, input, el('span', { text: f.name + (has(f) ? ' (уже в библиотеке)' : '') })));
    }
    const addBtn = el('button', { class: 'btn primary', onclick: async () => {
      const chosen = checks.filter((c) => c.input.checked).map((c) => c.f);
      if (!chosen.length) return;
      sheet.close();
      await addFolderFiles(chosen);
    } }, 'Добавить выбранные');
    body.replaceChildren(
      el('p', { text: `Папка «${cur.name}», найдено книг: ${list0.length}` }),
      el('div', { class: 'set-actions tight' }, addBtn, el('button', { class: 'btn', onclick: () => checks.forEach((c) => (c.input.checked = true)) }, 'Выбрать все'), el('button', { class: 'btn', onclick: draw }, 'Папки и Загрузки')),
      list,
    );
  }
  async function scan(cur) {
    const cached = folderCache.get(cur.uri);
    // есть прошлый список — показываем его сразу, свежий подгружаем тихо; нет — одна строка «Ищу книги…»
    if (cached) show(cur, cached);
    else body.replaceChildren(el('p', { text: 'Ищу книги…' }));
    const r = await native.listFolder(cur.uri);
    if (!body.isConnected) return;
    if (!r || !r.files) {
      const byPath = cur.uri.startsWith('/');
      if (!cached) body.replaceChildren(
        el('p', { text: byPath ? 'Нет доступа к папке. Включите «Доступ ко всем файлам» для приложения.' : 'Не удалось прочитать папку. Уберите её и добавьте заново.' }),
        el('div', { class: 'set-actions tight' },
          byPath ? el('button', { class: 'btn primary', onclick: () => { pendingAccess = true; native.requestAllFiles(); } }, 'Включить доступ') : null,
          el('button', { class: 'btn', onclick: draw }, 'Назад')));
      return;
    }
    folderCache.set(cur.uri, r.files);
    if (!cached || sig(cached) !== sig(r.files)) show(cur, r.files);
  }
  const only = getFolders();
  // одна папка — сразу её содержимое, без промежуточного экрана; «Назад» ведёт к списку папок
  if (only.length === 1) await scan(only[0]);
  else await draw();
}

async function openBook(id) {
  showLoading('Открываю книгу…');
  try {
    const rec = await library.get(id);
    const blob = await library.getFile(id);
    if (!rec || !blob) throw new Error('Файл книги не найден в хранилище');
    const buf = await blob.arrayBuffer();
    const book = await parseBook(rec.name, buf);
    await startReading(rec, book);
  } catch (e) {
    console.error(e);
    toast(e.message || 'Не удалось открыть книгу', 4500);
  } finally {
    hideLoading();
  }
}

async function startReading(rec, book) {
  state.rec = rec;
  state.book = book;
  rec.lastOpen = Date.now();
  rec.bookmarks ||= [];
  rec.highlights ||= [];
  rec.doodles ||= [];
  library.save(rec).catch(() => {});
  $('#library').hidden = true;
  readerEl.hidden = false;
  applyAll();
  $('#bar-title').textContent = book.title;
  $('#bar-author').textContent = book.author || '';
  document.title = `${book.title} — FoReader`;
  setMenu(false);
  pushLayer(closeReader, 'reader');
  if (cfg.g.autoFull) setFullscreen(true);
  currentBrightness().then((v) => (brightCache = v));
  reader.dd.blend = ddStyle.blend;
  await reader.open(book, rec.pos, rec.highlights, rec.doodles);
  updateWakeLock();
}

function leaveReader() {
  while (layers.length) {
    const top = layers.pop();
    top.close();
    if (top.kind === 'reader') break;
  }
}

function closeReader() {
  if (readerEl.hidden) return;
  closeFind();
  finishHl(false);
  panels.left?.close();
  panels.right?.close();
  releaseBrightness();
  if (state.full) setFullscreen(false);
  const pos = reader.getPos();
  if (pos && state.rec) {
    state.rec.pos = pos;
    state.rec.percent = reader.percent();
    library.save(state.rec).catch(() => {});
  }
  reader.close();
  readerEl.hidden = true;
  $('#library').hidden = false;
  document.title = 'FoReader';
  setLibMeta();
  if (NATIVE) updateBars(eff());
  state.rec = state.book = null;
  $('#note').hidden = true;
  updateWakeLock();
  renderLibrary();
  setTimeout(() => indexer.kick(), 1500);
}

// «25/367 · 6,8%»: номер страницы по всей книге (колонка = страница) и процент
const seekText = (frac, page) => (page && reader.pc.total ? `${page}/${reader.pc.total} · ` : '') + pct(frac);

function setSeek(frac) {
  const seek = $('#seek');
  seek.value = Math.round(frac * 1000);
  seek.style.setProperty('--p', frac * 100 + '%');
  $('#seek-label').textContent = seekText(frac, reader.pc.current());
}

// страницы пересчитаны (или уточнены): обновляем подпись у полосы прогресса и номера в содержании
let tocPagesRefresh = null;
function onPagesCounted() {
  if (!state.rec || readerEl.hidden) return;
  if (reader.pc.done && reader.pc.total && state.book?.chapters && reader.s) {
    // читалка сосчитала всю книгу при текущей вёрстке — запоминаем для библиотеки (прежние результаты остаются)
    const key = layoutKey(reader.s), rec = state.rec;
    if (rec.pg?.[0]?.k !== key || rec.pg[0].n !== reader.pc.total) {
      putPages(rec, key, reader.pc.total, totalChars(state.book));
      library.save(rec).catch(() => {});
    }
  }
  if (state.menu && !$('#seek').matches(':active')) setSeek(reader.percent());
  tocPagesRefresh?.();
}

function savePosition(pos, percent) {
  const rec = state.rec;
  if (!rec) return;
  rec.pos = pos;
  rec.percent = percent;
  library.save(rec).catch(() => {});
  if (!$('#seek').matches(':active')) setSeek(percent);
}

// ============================================================ панели и жесты =====
function setMenu(open) {
  state.menu = open;
  readerEl.dataset.menu = open ? 'open' : 'closed';
  if (open) {
    setSeek(reader.percent());
  }
}

// ---- действия, которые можно назначать на тапы и жесты
const stepSetting = (key, delta, min, max, label, fmt) => {
  const v = Math.min(max, Math.max(min, Math.round((Number(cfg.get(key)) + delta) * 100) / 100));
  cfg.set(key, v);
  commitNow();
  toast(`${label}: ${fmt(v)}`, 900);
};
const RUN = {
  none: () => {},
  next: () => reader.next(),
  prev: () => reader.prev(),
  next10: () => reader.skipPages(10),
  prev10: () => reader.skipPages(-10),
  nextch: () => reader.skipChapter(1),
  prevch: () => reader.skipChapter(-1),
  menu: () => setMenu(!state.menu),
  toc: () => openLeft('toc'),
  bookmarks: () => openLeft('bm'),
  addbm: () => toggleBookmark(),
  highlight: () => openHl(),
  search: () => openFind(),
  settings: () => openSettings(),
  library: () => leaveReader(),
  fontup: () => stepSetting('fontSize', 1, 10, 60, 'Шрифт', (v) => v + ' px'),
  fontdown: () => stepSetting('fontSize', -1, 10, 60, 'Шрифт', (v) => v + ' px'),
  brightup: () => stepBright(10),
  brightdown: () => stepBright(-10),
  profile: () => nextProfile(),
  fullscreen: () => toggleFullscreen(),
  back: () => reader.goBack(),
  start: () => reader.goPercent(0),
  end: () => reader.goPercent(1),
  status: () => {
    cfg.set('status', !cfg.g.status);
    commitNow();
  },
};
function runAction(name) {
  if (hasDialog()) return;
  (RUN[name] || RUN.none)();
}

function nextProfile() {
  const ids = [];
  for (let i = 0; i < cfg.g.profileCount; i++) if (cfg.g.cycle[i] || i === cfg.g.profile) ids.push(i);
  const list = ids.filter((i) => cfg.g.cycle[i]);
  if (list.length < 1 || (list.length === 1 && list[0] === cfg.g.profile)) return toast('Для переключения отметьте профили в настройках', 2400);
  const next = list.find((i) => i > cfg.g.profile) ?? list[0];
  cfg.set('profile', next);
  commitNow();
  toast(`Профиль: ${cfg.profile.name}`, 1200);
}

async function currentBrightness() {
  const v = Number(cfg.get('brightness')) || 0;
  if (v > 0) return v;
  const d = NATIVE ? await native.getBrightness() : null;
  return d != null ? Math.round(d * 100) : 100;
}
async function stepBright(delta) {
  const v = Math.min(100, Math.max(1, (await currentBright()) + delta));
  cfg.set('brightness', v);
  commitNow();
  toast(`Яркость: ${v}%`, 900);
}
const currentBright = currentBrightness;

// ---- безопасные зоны (вырезы, строка состояния): запоминаем их в обычном режиме и держим такими же в полном экране,
// чтобы текст стоял на том же месте независимо от того, видна ли строка состояния
const insets = prefs.get('insets', {});
const insetKey = () => (innerWidth > innerHeight ? 'l' : 'p');
const FULL_GAP = 14; // px: поле в полном экране, если своё стоит на нуле
function applyInsets() {
  const v = insets[insetKey()];
  for (const side of ['top', 'bottom', 'left', 'right']) {
    // в полном экране верх и низ берём настоящие: место скрытых панелей отдаётся тексту, остаётся только вырез камеры
    const live = state.full && (side === 'top' || side === 'bottom');
    // в обычном экране при нулевом поле текст отделяют системные панели; без них оставляем небольшой зазор
    if (live && !Number(side === 'top' ? eff().marginTop : eff().marginBottom)) {
      document.documentElement.style.setProperty('--sa-' + side, `max(env(safe-area-inset-${side}, 0px), ${FULL_GAP}px)`);
    } else if (v && !live) document.documentElement.style.setProperty('--sa-' + side, v[side] + 'px');
    else document.documentElement.style.removeProperty('--sa-' + side);
  }
}
function measureInsets() {
  if (state.full) return;
  const probe = el('div', { style: 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)' });
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const v = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
  probe.remove();
  insets[insetKey()] = v;
  prefs.set('insets', insets);
  applyInsets();
}
window.addEventListener('resize', () => (state.full ? applyInsets() : measureInsets()));

// ---- полный экран
async function setFullscreen(on) {
  if (on) {
    // 1) запомнить зоны, пока строка состояния ещё видна; в полном экране они остаются прежними
    measureInsets();
  }
  state.full = on;
  applyInsets();
  if (!on) setTimeout(measureInsets, 600);
  // панели прячутся не мгновенно, и новые отступы приходят с задержкой — подгоняем страницу несколько раз
  // (если размер не изменился, ничего не происходит)
  for (const t of [60, 350, 800]) setTimeout(() => reader.refit(), t);
  if (NATIVE) await native.setFullscreen(on);
  else if (document.fullscreenEnabled) {
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
}
function toggleFullscreen() {
  if (!NATIVE && !document.fullscreenEnabled) return toast('Полный экран здесь недоступен');
  setFullscreen(!state.full);
}

function zoneIndex(fx, fy) {
  const z = cfg.g.zoneSize / 100;
  const col = fx < z ? 0 : fx > 1 - z ? 2 : 1;
  const row = fy < z ? 0 : fy > 1 - z ? 2 : 1;
  return row * 3 + col;
}

function onTap({ fx, fy, y, h }) {
  if (!$('#note').hidden) {
    $('#note').hidden = true;
    return;
  }
  // пока открыта панель, тап по книге только закрывает её (обе, целиком)
  if (panels.left || panels.right) {
    panels.left?.close();
    panels.right?.close();
    return;
  }
  if (state.menu) return setMenu(false);
  const S = eff();
  if (S.status && cfg.g.statusTap !== 'zone') {
    const inStatus = S.stPos === 'bottom' ? h - y < S.stSize + 24 : y < S.stSize + 24;
    if (inStatus) return runAction(cfg.g.statusTap);
  }
  runAction(cfg.g.taps[zoneIndex(fx, fy)]);
}

// Жесты на сенсорном экране
let tuneBase = 0;
let brightCache = 50;
let pinchBase = 0;
attachGestures($('#stage'), {
  blocked: () => reader.selecting,
  config: () => cfg.g,
  mode: () => cfg.g.mode,
  fired: () => (reader.gestureAt = Date.now()),
  swipe: (d) => runAction(cfg.g['swipe' + d]),
  two: (d) => runAction(cfg.g['two2' + d]),
  longTap: ({ fx, fy }) => runAction(cfg.g.longs[zoneIndex(fx, fy)]),
  tune(kind, phase, frac) {
    if (kind === 'brightness') {
      if (phase === 'start') {
        tuneBase = brightCache;
        currentBrightness().then((v) => (tuneBase = v));
      }
      const v = Math.round(Math.min(100, Math.max(1, tuneBase - frac * 140)));
      applyBrightness(v);
      toast(`Яркость: ${v}%`, 700);
      if (phase === 'end') {
        cfg.set('brightness', v);
        commitNow();
      }
    } else if (kind === 'font') {
      if (phase === 'start') tuneBase = cfg.get('fontSize');
      const v = Math.round(Math.min(60, Math.max(10, tuneBase - frac * 40)));
      toast(`Шрифт: ${v} px`, 700);
      if (phase === 'end' && v !== cfg.get('fontSize')) {
        cfg.set('fontSize', v);
        commitNow();
      }
    }
  },
  pinch(phase, scale) {
    if (phase === 'start') pinchBase = cfg.get('fontSize');
    const v = Math.round(Math.min(60, Math.max(10, pinchBase * scale)));
    if (phase === 'move') toast(`Шрифт: ${v} px`, 600);
    if (phase === 'end' && v !== cfg.get('fontSize')) {
      cfg.set('fontSize', v);
      commitNow();
    }
  },
});

function showNote(note) {
  const body = $('#note-body');
  body.innerHTML = (note.title ? `<b class="nt">${esc(note.title)}</b>` : '') + note.html;
  $('#note').hidden = false;
}

// ---- закладки: «+» на странице с закладкой убирает её
function bookmarksHere() {
  const rec = state.rec;
  if (!rec || !reader.book) return [];
  return rec.bookmarks.filter((bm) => bm.ch === reader.ch && reader.pageOfPos(bm) === (cfg.g.mode === 'scroll' ? 0 : reader.page));
}
function addBookmark() {
  const rec = state.rec;
  const pos = reader.getPos();
  if (!rec || !pos) return;
  rec.bookmarks.push({
    id: Date.now().toString(36),
    ch: pos.ch,
    b: pos.b,
    o: pos.o,
    f: pos.f,
    text: reader.excerpt() || '(без текста)',
    title: state.book.titleFor(pos.ch),
    percent: reader.percent(),
    ts: Date.now(),
  });
  library.save(rec).catch(() => {});
}
function toggleBookmark() {
  const rec = state.rec;
  if (!rec) return;
  const here = bookmarksHere();
  if (here.length) {
    const ids = new Set(here.map((b) => b.id));
    rec.bookmarks = rec.bookmarks.filter((b) => !ids.has(b.id));
    library.save(rec).catch(() => {});
    toast('Закладка убрана');
  } else {
    addBookmark();
    toast('Закладка добавлена');
  }
  updateBookmarkUi();
  if (panels.left?.refresh) panels.left.refresh();
}
function updateBookmarkUi() {
  if (!state.rec || readerEl.hidden) return;
  const on = bookmarksHere().length > 0;
  $('#ribbon').hidden = !on;
  $('#b-addbm').classList.toggle('on', on);
  $('#b-addbm').setAttribute('aria-label', on ? 'Убрать закладку с этой страницы' : 'Поставить закладку на этой странице');
}

// ---- левая панель: содержание и закладки
function openLeft(tab = 'toc') {
  if (panels.left && panels.left.tab === tab) return panels.left.close();
  const panel = openPanel({ side: 'left', title: 'Книга' });
  panel.tab = tab;
  const tabs = el('div', { class: 'tabs', role: 'tablist' });
  const list = el('div');
  const tabBtn = (id, label) => {
    const b = el('button', { role: 'tab', text: label, onclick: () => {
      panel.tab = id;
      render();
    } });
    b.dataset.id = id;
    return b;
  };
  tabs.append(tabBtn('toc', 'Содержание'), tabBtn('bm', 'Закладки'), tabBtn('hl', 'Выделения'));
  panel.body.append(tabs, list);

  const go = async (target) => {
    panel.close();
    setMenu(false);
    await reader.jump(target);
  };
  const renderToc = () => {
    const toc = state.book.toc;
    let cur = -1;
    toc.forEach((t, i) => {
      if (t.ch <= reader.ch) cur = i;
    });
    if (!toc.length) list.append(el('div', { class: 'empty-note', text: 'В этой книге нет оглавления' }));
    const pageEls = [];
    toc.forEach((t, i) => {
      const pg = el('span', { class: 'toc-pg', text: String(reader.pc.startPage(t.ch, t.id)) });
      pageEls.push([pg, t]);
      list.append(
        el('button', { class: 'list-item toc-item' + (i === cur ? ' current' : ''), style: `--lvl:${Math.min(t.level || 0, 4)}`, onclick: () => go({ ch: t.ch, id: t.id }) },
          el('div', { class: 'main' }, el('div', { class: 'l1', text: t.title || `Часть ${i + 1}` })),
          pg),
      );
    });
    // номера страниц уточняются по мере пересчёта и при любом изменении вёрстки
    tocPagesRefresh = () => pageEls.forEach(([pg, t]) => (pg.textContent = String(reader.pc.startPage(t.ch, t.id))));
    list.querySelector('.current')?.scrollIntoView({ block: 'center' });
  };
  const renderBm = () => {
    const here = bookmarksHere().length > 0;
    list.append(el('div', { class: 'set-actions' }, el('button', { class: 'btn primary', onclick: () => toggleBookmark() }, iconEl('i-bookmark'), here ? 'Убрать закладку с этой страницы' : 'Добавить закладку здесь')));
    const items = [...state.rec.bookmarks].sort((a, b) => a.percent - b.percent);
    if (!items.length) list.append(el('div', { class: 'empty-note', text: 'Закладок пока нет' }));
    for (const bm of items) {
      const row = el('div', { class: 'list-item', style: 'cursor:pointer', role: 'button', tabindex: '0' },
        el('div', { class: 'main' },
          el('div', { class: 'l1', text: bm.text }),
          el('div', { class: 'l2', text: `${bm.title} · ${pct(bm.percent)} · ${new Date(bm.ts).toLocaleDateString('ru-RU')}` })),
        el('button', { class: 'icon-btn', 'aria-label': 'Удалить закладку', onclick: (e) => {
          e.stopPropagation();
          state.rec.bookmarks = state.rec.bookmarks.filter((x) => x.id !== bm.id);
          library.save(state.rec).catch(() => {});
          updateBookmarkUi();
          render();
        } }, iconEl('i-trash')));
      row.addEventListener('click', () => go({ ch: bm.ch, b: bm.b, o: bm.o, f: bm.f }));
      row.addEventListener('keydown', (e) => e.key === 'Enter' && row.click());
      list.append(row);
    }
  };
  const renderHl = () => {
    // по порядку в книге: глава, блок, место в блоке — а не по времени создания
    const items = [...reader.hl.items].sort((a, b) => (+a.ch || 0) - (+b.ch || 0) || (+a.s.b || 0) - (+b.s.b || 0) || (+a.s.o || 0) - (+b.s.o || 0) || (+a.e.b || 0) - (+b.e.b || 0) || (+a.e.o || 0) - (+b.e.o || 0));
    if (!items.length) {
      list.append(el('div', { class: 'empty-note', text: 'Выделений пока нет' }));
      return;
    }
    for (const it of items) {
      const chip = el('span', { class: 'hl-chip', style: `background:${it.color};opacity:${Math.max(0.35, it.alpha / 100)}` });
      const where = it.mode === 'over' ? 'над текстом' : 'под текстом';
      const row = el('div', { class: 'list-item', style: 'cursor:pointer', role: 'button', tabindex: '0' },
        chip,
        el('div', { class: 'main' },
          el('div', { class: 'l1', text: it.text || '(без текста)' }),
          el('div', { class: 'l2', text: `${it.title || ''} · ${pct(it.percent || 0)} · ${where}` })),
        el('button', { class: 'icon-btn', 'aria-label': 'Изменить выделение', onclick: async (e) => {
          e.stopPropagation();
          await go({ ch: it.ch, b: it.s.b, o: it.s.o });
          openHl(it.id);
        } }, iconEl('i-edit')),
        el('button', { class: 'icon-btn', 'aria-label': 'Удалить выделение', onclick: (e) => {
          e.stopPropagation();
          reader.hl.remove(it.id);
          library.save(state.rec).catch(() => {});
          render();
        } }, iconEl('i-trash')));
      row.addEventListener('click', () => go({ ch: it.ch, b: it.s.b, o: it.s.o }));
      row.addEventListener('keydown', (e) => e.key === 'Enter' && row.click());
      list.append(row);
    }
  };
  function render() {
    list.replaceChildren();
    tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === panel.tab)));
    panel.setTitle(panel.tab === 'toc' ? 'Содержание' : panel.tab === 'bm' ? 'Закладки' : 'Выделения');
    if (panel.tab === 'toc') renderToc();
    else if (panel.tab === 'bm') renderBm();
    else renderHl();
  }
  panel.refresh = () => panel.tab === 'bm' && render();
  render();
}

// ---- поиск: строка над ползунком в нижней панели, переход к предыдущему/следующему слову
const find = { on: false, q: '', hits: [], idx: -1, abort: null, timer: 0 };

function openFind() {
  if (!state.rec) return;
  find.on = true;
  $('#findbar').hidden = false;
  setMenu(true);
  if (!find.layer) {
    find.layer = true;
    pushLayer(() => {
      find.layer = false;
      closeFind(true);
    }, 'find');
  }
  setTimeout(() => $('#find-input').focus(), 80);
}
function closeFind(fromLayer) {
  if (!find.on) return;
  find.on = false;
  find.abort?.abort();
  find.hits = [];
  find.idx = -1;
  find.q = '';
  $('#findbar').hidden = true;
  $('#find-input').value = '';
  $('#find-count').textContent = '';
  reader.clearFind();
  if (!fromLayer && find.layer) {
    find.layer = false;
    const i = layers.findIndex((l) => l.kind === 'find');
    if (i === layers.length - 1) closeTopLayer();
    else if (i >= 0) layers.splice(i, 1);
  }
}
const hitsForChapter = (ch) => find.hits.filter((h) => h.ch === ch);

function updateFindCount() {
  $('#find-count').textContent = find.hits.length ? `${find.idx >= 0 ? find.idx + 1 : '–'} / ${find.hits.length}${find.hits.length >= 2000 ? '+' : ''}` : find.q ? '0' : '';
}

async function runFind() {
  const q = $('#find-input').value.trim();
  find.abort?.abort();
  find.q = q;
  find.hits = [];
  find.idx = -1;
  reader.setHits(null);
  updateFindCount();
  if (q.length < 2) {
    $('#find-count').textContent = q ? 'мин. 2' : '';
    return;
  }
  const abort = (find.abort = new AbortController());
  $('#find-count').textContent = '…';
  await reader.search(q, { signal: abort.signal, limit: 2000, onResult: (r) => find.hits.push(r) });
  if (abort.signal.aborted) return;
  reader.setHits(hitsForChapter);
  // ближайшее совпадение от текущего места
  const pos = reader.getPos();
  let i = find.hits.findIndex((h) => h.ch > pos.ch || (h.ch === pos.ch && (h.b > pos.b || (h.b === pos.b && h.o >= (pos.o || 0)))));
  if (i < 0) i = 0;
  if (find.hits.length) await gotoHit(i);
  else updateFindCount();
}

async function gotoHit(i) {
  if (!find.hits.length) return;
  find.idx = (i + find.hits.length) % find.hits.length;
  const h = find.hits[find.idx];
  updateFindCount();
  await reader.jump({ ch: h.ch, b: h.b, o: h.o }, { remember: false });
  const block = reader.blocks[h.b];
  if (block) reader.flash(block, h.o, h.len);
  reader.setHits(hitsForChapter);
}

// ---- выделение маркером: панель вместо меню, мазки пальцем, «галочка» сохраняет, «крестик» отменяет
const hlStyle = { color: '#ffe14d', alpha: 55, mode: 'under', ...prefs.get('hl', {}) };
const hl = { on: false, layer: false };

function syncHlUi() {
  $('#hl-under').setAttribute('aria-pressed', String(hlStyle.mode !== 'over'));
  $('#hl-over').setAttribute('aria-pressed', String(hlStyle.mode === 'over'));
  $('#hl-over-sw').checked = hlStyle.mode === 'over';
  const a = $('#hl-alpha');
  a.value = hlStyle.alpha;
  a.style.setProperty('--p', ((hlStyle.alpha - 5) / 95) * 100 + '%');
  $('#hl-alpha-val').textContent = hlStyle.alpha + '%';
  $('#hl-undo').disabled = !reader.hl.canUndo();
  $('#hl-erase').setAttribute('aria-pressed', String(reader.hl.tool === 'erase'));
}

function openHl(editId = null) {
  if (!state.rec || !reader.book || hl.on || dd.on) return;
  // правка существующего: берём его вид, а сохранённый «обычный» вид маркера не трогаем
  hl.prev = null;
  if (editId) {
    const it = reader.hl.items.find((x) => x.id === editId);
    if (!it) return;
    hl.prev = { ...hlStyle };
    Object.assign(hlStyle, { color: it.color, alpha: it.alpha, mode: it.mode });
  }
  closeFind();
  panels.left?.close();
  panels.right?.close();
  $('#note').hidden = true;
  hl.on = true;
  readerEl.classList.add('hlmode');
  $('#hlbar').hidden = false;
  $('#hlbar').classList.remove('folded');
  readerEl.classList.remove('hl-hidden');
  setMenu(true);
  $('#hl-color').replaceChildren(
    colorField({
      label: 'Цвет', value: hlStyle.color, memKey: 'hl-color', fallback: '#ffe14d',
      onChange: (hex) => {
        hlStyle.color = hex;
        reader.hl.setStyle({ color: hex });
      },
    }),
  );
  reader.hl.startSelecting(hlStyle, syncHlUi, editId);
  syncHlUi();
  if (!hl.layer) {
    hl.layer = true;
    pushLayer(() => {
      hl.layer = false;
      finishHl(false); // «назад» — отмена
    }, 'hl');
  }
}

function finishHl(save) {
  if (!hl.on) return;
  hl.on = false;
  let added = 0;
  let changed = false;
  if (save) {
    ({ added, changed } = reader.hl.commit());
    if (changed) library.save(state.rec).catch(() => {});
  } else reader.hl.cancel();
  if (hl.prev) Object.assign(hlStyle, hl.prev);
  hl.prev = null;
  prefs.set('hl', hlStyle);
  readerEl.classList.remove('hlmode', 'hl-hidden');
  $('#hlbar').hidden = true;
  $('#hl-color').replaceChildren();
  if (hl.layer) {
    hl.layer = false;
    const i = layers.findIndex((l) => l.kind === 'hl');
    if (i === layers.length - 1) closeTopLayer();
    else if (i >= 0) layers.splice(i, 1);
  }
  setMenu(false);
  if (save) toast(added ? (added > 1 ? 'Выделения сохранены' : 'Выделение сохранено') : changed ? 'Изменения сохранены' : 'Ничего не изменено');
}

$('#b-hl').addEventListener('click', () => openHl());
$('#hl-done').addEventListener('click', () => finishHl(true));
$('#hl-cancel').addEventListener('click', () => finishHl(false));
$('#hl-undo').addEventListener('click', () => reader.hl.undo());
$('#hl-erase').addEventListener('click', () => {
  reader.hl.setTool(reader.hl.tool === 'erase' ? 'draw' : 'erase');
  syncHlUi();
});
$('#hl-prev').addEventListener('click', () => reader.prev());
$('#hl-next').addEventListener('click', () => reader.next());
$('#hl-fold').addEventListener('click', () => readerEl.classList.toggle('hl-hidden', $('#hlbar').classList.toggle('folded')));
$('#hl-over-sw').addEventListener('change', (e) => {
  hlStyle.mode = e.target.checked ? 'over' : 'under';
  reader.hl.setStyle({ mode: hlStyle.mode });
  syncHlUi();
});
for (const [id, mode] of [['hl-under', 'under'], ['hl-over', 'over']]) {
  $('#' + id).addEventListener('click', () => {
    hlStyle.mode = mode;
    reader.hl.setStyle({ mode });
    syncHlUi();
  });
}
$('#hl-alpha').addEventListener('input', (e) => {
  hlStyle.alpha = Number(e.target.value);
  reader.hl.setStyle({ alpha: hlStyle.alpha });
  syncHlUi();
});


// ---- пометки от руки: значки, подчёркивания, обводки
const DD_COLORS = ['#ff5d8f', '#e63946', '#ff9f1c', '#ffd166', '#2a9d8f', '#4d96ff', '#9b5de5', '#1d1d1f', '#ffffff'];
const ddStyle = { kind: 'stamp', shapes: { stamp: 'heart', ring: 'oval', ul: 'wave' }, color: '#ff5d8f', alpha: 92, size: 26, width: 10, blend: 'normal', ...prefs.get('dd', {}) };
const dd = { on: false, layer: false };
const DD_LISTS = { stamp: STAMPS, ring: RINGS, ul: UNDERLINES };

function ddShape() {
  return ddStyle.shapes[ddStyle.kind] || DD_LISTS[ddStyle.kind][0][0];
}

function ddPush() {
  reader.dd.setStyle({ kind: ddStyle.kind, shape: ddShape(), color: ddStyle.color, alpha: ddStyle.alpha, size: ddStyle.size / 10, width: ddStyle.width / 10 });
}

function ddRenderShapes() {
  const box = $('#dd-shapes');
  box.replaceChildren();
  for (const [id, name] of DD_LISTS[ddStyle.kind]) {
    const b = el('button', { type: 'button', title: name, 'aria-label': name, 'aria-pressed': String(id === ddShape()) });
    const cv = document.createElement('canvas');
    b.append(cv);
    b.addEventListener('click', () => {
      ddStyle.shapes[ddStyle.kind] = id;
      ddPush();
      syncDdUi();
    });
    box.append(b);
    drawPreview(cv, ddStyle.kind, id, ddStyle.color === '#ffffff' ? '#b8b2a6' : ddStyle.color, 11);
  }
}

function syncDdUi() {
  const bar = $('#ddbar');
  bar.dataset.kind = ddStyle.kind;
  for (const b of $('#dd-kinds').children) b.setAttribute('aria-pressed', String(b.dataset.kind === ddStyle.kind));
  ddRenderShapes();
  for (const b of $('#dd-sw').children) b.setAttribute('aria-pressed', String(b.dataset.c === ddStyle.color));
  const sl = (id, v, min, max, txt) => {
    const a = $('#' + id);
    a.value = v;
    a.style.setProperty('--p', ((v - min) / (max - min)) * 100 + '%');
    $('#' + id + '-val').textContent = txt;
  };
  sl('dd-size', ddStyle.size, 8, 60, (ddStyle.size / 10).toFixed(1) + ' em');
  sl('dd-wid', ddStyle.width, 5, 30, '×' + (ddStyle.width / 10).toFixed(1));
  sl('dd-alpha', ddStyle.alpha, 15, 100, ddStyle.alpha + '%');
  $('#dd-blend').value = ddStyle.blend;
  $('#dd-undo').disabled = !reader.dd.canUndo();
  $('#dd-erase').setAttribute('aria-pressed', String(reader.dd.tool === 'erase'));
}

function openDd() {
  if (!state.rec || !reader.book || dd.on || hl.on) return;
  closeFind();
  panels.left?.close();
  panels.right?.close();
  $('#note').hidden = true;
  dd.on = true;
  readerEl.classList.add('hlmode');
  $('#ddbar').hidden = false;
  $('#ddbar').classList.remove('folded');
  readerEl.classList.remove('hl-hidden');
  setMenu(true);
  $('#dd-sw').replaceChildren(...DD_COLORS.map((c) => {
    const b = el('button', { type: 'button', 'aria-label': c, style: `background:${c}` });
    b.dataset.c = c;
    b.addEventListener('click', () => {
      ddStyle.color = c;
      ddPush();
      syncDdUi();
      ddColorField();
    });
    return b;
  }));
  ddColorField();
  reader.dd.setBlend(ddStyle.blend);
  reader.dd.start({}, syncDdUi);
  ddPush();
  syncDdUi();
  if (!dd.layer) {
    dd.layer = true;
    pushLayer(() => {
      dd.layer = false;
      finishDd(false);
    }, 'dd');
  }
}

function ddColorField() {
  $('#dd-color').replaceChildren(
    colorField({
      label: 'Цвет', value: ddStyle.color, memKey: 'dd-color', fallback: '#ff5d8f',
      onChange: (hex) => {
        ddStyle.color = hex;
        ddPush();
        for (const b of $('#dd-sw').children) b.setAttribute('aria-pressed', String(b.dataset.c === hex));
        ddRenderShapes();
      },
    }),
  );
}

function finishDd(save) {
  if (!dd.on) return;
  dd.on = false;
  let changed = false;
  if (save) {
    ({ changed } = reader.dd.commit());
    if (changed) library.save(state.rec).catch(() => {});
  } else reader.dd.cancel();
  prefs.set('dd', ddStyle);
  readerEl.classList.remove('hlmode', 'hl-hidden');
  $('#ddbar').hidden = true;
  $('#dd-color').replaceChildren();
  if (dd.layer) {
    dd.layer = false;
    const i = layers.findIndex((l) => l.kind === 'dd');
    if (i === layers.length - 1) closeTopLayer();
    else if (i >= 0) layers.splice(i, 1);
  }
  setMenu(false);
  if (save) toast(changed ? 'Пометки сохранены' : 'Ничего не изменено');
}

$('#b-dd').addEventListener('click', () => openDd());
$('#dd-done').addEventListener('click', () => finishDd(true));
$('#dd-cancel').addEventListener('click', () => finishDd(false));
$('#dd-undo').addEventListener('click', () => reader.dd.undo());
$('#dd-erase').addEventListener('click', () => {
  reader.dd.setTool(reader.dd.tool === 'erase' ? 'draw' : 'erase');
  syncDdUi();
});
$('#dd-prev').addEventListener('click', () => reader.prev());
$('#dd-next').addEventListener('click', () => reader.next());
$('#dd-fold').addEventListener('click', () => readerEl.classList.toggle('hl-hidden', $('#ddbar').classList.toggle('folded')));
for (const b of $('#dd-kinds').children) {
  b.addEventListener('click', () => {
    ddStyle.kind = b.dataset.kind;
    reader.dd.setTool('draw');
    ddPush();
    syncDdUi();
  });
}
for (const [id, key] of [['dd-size', 'size'], ['dd-wid', 'width'], ['dd-alpha', 'alpha']]) {
  $('#' + id).addEventListener('input', (e) => {
    ddStyle[key] = Number(e.target.value);
    ddPush();
    syncDdUi();
  });
}
$('#dd-blend').addEventListener('change', (e) => {
  ddStyle.blend = e.target.value;
  reader.dd.setBlend(ddStyle.blend);
});

// ---- о программе
function openAbout() {
  const sheet = openSheet({ title: 'О программе', pad: true });
  sheet.body.classList.add('about');
  sheet.body.innerHTML = `
    <p><b>FoReader</b> — читалка книг на HTML, CSS и JavaScript по мотивам AlReader. Работает без интернета, книги хранятся в самом приложении.</p>
    <p><b>Форматы:</b> FB2, FB2.ZIP, EPUB, TXT (UTF-8, Windows-1251, CP866, KOI8-R), HTML, ZIP.</p>
    <p><b>Управление:</b></p>
    <ul>
      <li>тап по левому/правому краю — страница назад/вперёд, по центру — меню;</li>
      <li>свайп влево/вправо — листание;</li>
      <li>клавиатура: <kbd>←</kbd> <kbd>→</kbd> <kbd>PgUp</kbd> <kbd>PgDn</kbd> <kbd>Пробел</kbd>, <kbd>M</kbd> — меню, <kbd>B</kbd> — закладка, <kbd>+</kbd>/<kbd>−</kbd> — размер шрифта, <kbd>F</kbd> — во весь экран.</li>
    </ul>
    `;
}

// ============================================================ привязки =====
$('#btn-open').addEventListener('click', pickFile);
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-act="open"]')) pickFile();
});
$('#btn-settings').addEventListener('click', () => (panels.right ? panels.right.close() : openSettings()));
$('#file-input').addEventListener('change', (e) => {
  const files = e.target.files;
  if (files.length) importFiles(files);
});
$('#btn-folder').addEventListener('click', () => openFolder());
$('#btn-filter').addEventListener('click', () => openFilters());
$('#lib-search').addEventListener('input', (e) => {
  libView.q = e.target.value;
  renderLibrary();
});
$('#lib-search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') e.target.blur();
});
// на планшете поиск и сортировка живут в шапке. Смотрим на размер экрана, а не окна:
// открытая клавиатура уменьшает окно, и поле поиска не должно из-за этого переезжать
function placeLibTools() {
  const wide = Math.min(screen.width, screen.height) >= 600;
  const head = $('.lib-head');
  if (wide === head.classList.contains('wide')) return;
  head.classList.toggle('wide', wide);
  if (wide) head.insertBefore($('#lib-tools'), head.querySelector('.lib-actions'));
  else $('#folder-banner').after($('#lib-tools'));
}
placeLibTools();
window.addEventListener('resize', placeLibTools);
clearable($('#lib-search'));
clearable($('#find-input'));
// фон и снег держат высоту всего экрана: клавиатура уменьшает окно, но картинка не должна сдвигаться
let bgW = 0;
let bgH = 0;
function pinBackground() {
  if (innerWidth !== bgW) { bgW = innerWidth; bgH = 0; } // повернули экран — меряем заново
  bgH = Math.max(bgH, innerHeight);
  document.documentElement.style.setProperty('--full-h', bgH + 'px');
}
pinBackground();
window.addEventListener('resize', pinBackground);

// фокус не должен «залипать» в поиске: Android прячет клавиатуру, но поле остаётся выбранным
const searching = () => (document.activeElement?.matches?.('input[type="search"]') ? document.activeElement : null);
let kbW = innerWidth;
let kbLow = innerHeight; // самая маленькая высота окна, пока клавиатура открыта
window.addEventListener('resize', () => {
  const h = innerHeight;
  if (innerWidth !== kbW) { kbW = innerWidth; kbLow = h; return; }
  if (h - kbLow > 120) { searching()?.blur(); kbLow = h; } // окно выросло — клавиатуру убрали
  else kbLow = Math.min(kbLow, h);
});
document.addEventListener('focusin', () => { kbLow = innerHeight; });
// нажали мимо поля — фокус снимается; списки выбора делают это сразу, иначе нажатие снова открывает клавиатуру
document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('select')) searching()?.blur(); }, true);
document.addEventListener('click', (e) => { if (!e.target.closest?.('input, label, .sx')) searching()?.blur(); }, true);
$('#lib-sort').value = libView.sort;
$('#lib-sort').addEventListener('change', (e) => {
  libView.sort = e.target.value;
  prefs.set('libSort', libView.sort);
  renderLibrary();
});
if (NATIVE) $('#btn-folder').hidden = false;

$('#b-library').addEventListener('click', () => leaveReader());
$('#b-toc').addEventListener('click', () => openLeft('toc'));
$('#b-bookmarks').addEventListener('click', () => openLeft('bm'));
$('#b-search').addEventListener('click', () => (find.on ? closeFind() : openFind()));
$('#b-settings').addEventListener('click', () => (panels.right ? panels.right.close() : openSettings()));
$('#b-addbm').addEventListener('click', toggleBookmark);
$('#find-close').addEventListener('click', () => closeFind());
$('#find-next').addEventListener('click', () => gotoHit(find.idx + 1));
$('#find-prev').addEventListener('click', () => gotoHit(find.idx - 1));
$('#find-input').addEventListener('input', () => {
  clearTimeout(find.timer);
  find.timer = setTimeout(runFind, 450);
});
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  clearTimeout(find.timer);
  if (find.q === $('#find-input').value.trim() && find.hits.length) gotoHit(find.idx + (e.shiftKey ? -1 : 1));
  else runFind();
  e.target.blur(); // клавиатура прячется, фокус возвращается к тексту; кнопки ▲ ▼ листают совпадения
});
$('#b-prevch').addEventListener('click', () => reader.skipChapter(-1));
$('#b-nextch').addEventListener('click', () => reader.skipChapter(1));
$('#b-back').addEventListener('click', () => reader.goBack());
$('#note-close').addEventListener('click', () => ($('#note').hidden = true));

$('#b-profile').addEventListener('click', nextProfile);

const seek = $('#seek');
seek.addEventListener('input', () => {
  $('#seek-label').textContent = seekText(seek.value / 1000, reader.pc.atFraction(seek.value / 1000));
  seek.style.setProperty('--p', seek.value / 10 + '%');
});
seek.addEventListener('change', () => reader.goPercent(seek.value / 1000));

// Полноэкранный режим (в приложении — скрывает строку состояния и кнопки навигации)
if (NATIVE || document.fullscreenEnabled) {
  const b = $('#b-full');
  b.hidden = false;
  b.addEventListener('click', toggleFullscreen);
}
document.addEventListener('fullscreenchange', () => {
  if (!NATIVE) state.full = !!document.fullscreenElement;
});

// Клавиатура
document.addEventListener('keydown', (e) => {
  if (readerEl.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === 'Escape') {
    if (hasDialog() || layers.length > 1) return handleBack();
    if (!$('#note').hidden) return ($('#note').hidden = true);
    return setMenu(!state.menu);
  }
  if (hasDialog() || typing) return;
  switch (e.key) {
    case 'ArrowRight':
    case 'PageDown':
    case 'ArrowDown':
      if (cfg.g.mode === 'scroll' && e.key === 'ArrowDown') return;
      e.preventDefault();
      reader.next();
      break;
    case ' ':
      e.preventDefault();
      e.shiftKey ? reader.prev() : reader.next();
      break;
    case 'ArrowLeft':
    case 'PageUp':
    case 'ArrowUp':
      if (cfg.g.mode === 'scroll' && e.key === 'ArrowUp') return;
      e.preventDefault();
      reader.prev();
      break;
    case 'Home':
      e.preventDefault();
      reader.goPercent(0);
      break;
    case 'End':
      e.preventDefault();
      reader.goPercent(1);
      break;
    case 'm':
    case 'M':
    case 'ь':
    case 'Ь':
      setMenu(!state.menu);
      break;
    case 'b':
    case 'B':
    case 'и':
    case 'И':
      toggleBookmark();
      break;
    case 'f':
    case 'F':
    case 'а':
    case 'А':
      toggleFullscreen();
      break;
    case 'h':
    case 'H':
    case 'р':
    case 'Р':
      openHl();
      break;
    case '+':
    case '=':
      RUN.fontup();
      break;
    case '-':
    case '_':
      RUN.fontdown();
      break;
    default:
  }
});

// Перетаскивание файлов
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) {
    dragDepth++;
    $('#drop').hidden = false;
  }
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $('#drop').hidden = true;
  }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop').hidden = true;
  const fs = e.dataTransfer?.files;
  if (fs?.length) importFiles(fs);
});

// Файлы, открытые через «Открыть с помощью» в установленном PWA
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    for (const h of params.files || []) importFile(await h.getFile());
  });
}

// Часы и батарея в строке состояния
function tickClock() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  $('#st-clock').textContent = `${hh}:${mm}${state.battery != null ? ' · ' + state.battery + '%' : ''}`;
}
navigator.getBattery?.().then((b) => {
  const upd = () => {
    state.battery = Math.round(b.level * 100);
    tickClock();
  };
  upd();
  b.addEventListener('levelchange', upd);
}).catch(() => {});
tickClock();
setInterval(tickClock, 20000);

// Сохранение позиции при уходе со страницы
const flush = () => {
  if (!readerEl.hidden && state.rec) {
    const pos = reader.getPos();
    if (pos) {
      state.rec.pos = pos;
      state.rec.percent = reader.percent();
      library.save(state.rec).catch(() => {});
    }
  }
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
  else { afterAccess(); checkFolder(); }
  updateWakeLock();
});
window.addEventListener('pagehide', flush);

// Service worker (офлайн) — только в браузере, не в Android-обёртке
if ('serviceWorker' in navigator && !window.Capacitor && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ============================================================ запуск =====
(async function init() {
  measureInsets();
  await loadUserFonts();
  applyAll();
  await renderLibrary();
  setTimeout(() => indexer.kick(), 3000);
  checkFolder();
  initEco({
    toast,
    addToLibrary,
    isReading: () => !readerEl.hidden,
    open: async (id) => {
      for (let i = 0; i < 12 && layers.length; i++) closeTopLayer();
      if (!readerEl.hidden) { flush(); closeReader(); }
      await openBook(id);
    },
    pageCount: (rec, all) => pagesOf(rec, layoutKey(reader.s || {}), charsPerPage(all, layoutKey(reader.s || {})))?.n,
  });
  if (library.inMemory) toast('Хранилище браузера недоступно: библиотека будет работать только до закрытия страницы', 5000);
  window.__alreader = { reader, state, cfg }; // удобно для отладки в консоли
})();
