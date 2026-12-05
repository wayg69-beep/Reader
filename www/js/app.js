// Главный модуль: библиотека, панели чтения, диалоги.
import { $, el, esc, hashBuffer, pct } from './util.js';
import { library, prefs } from './store.js';
import { parseBook } from './parsers/index.js';
import { Reader } from './reader.js';
import { Tts } from './tts.js';
import { cfg } from './config.js';
import { createSettingsUI } from './settings-ui.js';
import { attachGestures } from './gestures.js';

// ============================================================ состояние =====
const state = { rec: null, book: null, menu: false, wake: null };

const readerEl = $('#reader');
const reader = new Reader({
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
});
const tts = new Tts(reader, {
  getRate: () => cfg.g.ttsRate,
  onState: (s) => {
    const use = $('#b-tts use');
    use.setAttribute('href', s === 'playing' ? '#i-pause' : '#i-play');
    $('#b-ttsstop').hidden = s === 'idle';
  },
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

/** Стек «слоёв» (читалка, диалоги) связан с историей браузера — работает кнопка «Назад». */
const layers = [];
function pushLayer(onClose) {
  layers.push(onClose);
  history.pushState({ layer: layers.length }, '');
}
function closeTopLayer() {
  if (layers.length) history.back();
}
window.addEventListener('popstate', () => {
  const close = layers.pop();
  if (close) close();
});

function openSheet({ title, pad = false, onClose, back = false }) {
  const overlay = el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const body = el('div', { class: 'sheet-body' + (pad ? ' pad' : '') });
  const closeBtn = el('button', { class: 'icon-btn', 'aria-label': 'Закрыть', onclick: () => closeTopLayer() }, iconEl('i-close'));
  const backBtn = el('button', { class: 'icon-btn back', 'aria-label': 'Назад', hidden: true }, iconEl('i-back'));
  const titleEl = el('h2', { text: title });
  const sheet = el('div', { class: 'sheet' }, el('div', { class: 'sheet-head' }, back ? backBtn : null, titleEl, closeBtn), body);
  overlay.append(sheet);
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closeTopLayer();
  });
  $('#dialog-root').append(overlay);
  let closed = false;
  const remove = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    onClose?.();
  };
  pushLayer(remove);
  return { body, close: () => closeTopLayer(), root: overlay, back: backBtn, setTitle: (t) => (titleEl.textContent = t) };
}

function iconEl(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}

const hasDialog = () => !!$('#dialog-root').firstChild;

// ============================================================ настройки =====
const eff = () => cfg.effective();

function applyAll() {
  const S = eff();
  document.documentElement.dataset.theme = S.uiTheme === 'auto' ? '' : S.uiTheme;
  $('#dim').style.opacity = String(1 - S.brightness / 100);
  if (!readerEl.hidden) document.querySelector('meta[name="theme-color"]').content = S.colorBg;
  reader.setSettings(S);
  updateWakeLock();
}

let commitTimer;
function commit() {
  clearTimeout(commitTimer);
  commitTimer = setTimeout(() => {
    cfg.save();
    applyAll();
  }, 90);
}
function commitNow() {
  clearTimeout(commitTimer);
  cfg.save();
  applyAll();
}

async function updateWakeLock() {
  const want = cfg.g.keepAwake && !readerEl.hidden && document.visibilityState === 'visible';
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

const openSettings = createSettingsUI({ openSheet, iconEl, commit, toast, fonts: fontsApi });

// ============================================================ библиотека =====
function placeholderColor(s) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 38% 36%)`;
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

async function renderLibrary() {
  const list = await library.list();
  const grid = $('#book-list');
  grid.replaceChildren();
  for (const rec of list) {
    const cover = el(
      'div',
      { class: 'cover', style: `--ph:${placeholderColor(rec.title + rec.id)}` },
      rec.thumb ? el('img', { src: rec.thumb, alt: '' }) : el('div', { class: 'ph-title', text: rec.title }),
      rec.percent > 0 ? el('div', { class: 'bar-progress' }, el('i', { style: `width:${Math.round(rec.percent * 100)}%` })) : null,
    );
    const open = el(
      'button',
      { class: 'card-open', onclick: () => openBook(rec.id), 'aria-label': `Читать: ${rec.title}` },
      cover,
      el('div', { class: 't', text: rec.title }),
      rec.author ? el('div', { class: 'a', text: rec.author }) : null,
      el('div', { class: 'p', text: rec.percent > 0 ? `Прочитано ${pct(rec.percent)}` : 'Не начата' }),
    );
    const del = el(
      'button',
      {
        class: 'card-del',
        'aria-label': 'Удалить из библиотеки',
        onclick: async (e) => {
          e.stopPropagation();
          if (!confirm(`Удалить «${rec.title}» из библиотеки?`)) return;
          await library.remove(rec.id);
          renderLibrary();
        },
      },
      iconEl('i-trash'),
    );
    grid.append(el('div', { class: 'card' }, open, del));
  }
  $('#empty').hidden = list.length > 0;
  $('#recent-title').hidden = list.length === 0;
}

// ============================================================ открытие книг =====
function pickFile() {
  const input = $('#file-input');
  // accept намеренно не задаём: Android не знает MIME-тип .fb2 и делает такие файлы неактивными в выборе
  input.removeAttribute('accept');
  input.value = '';
  input.click();
}

async function importFile(file) {
  if (!readerEl.hidden) return toast('Сначала вернитесь в библиотеку');
  showLoading(`Открываю «${file.name}»…`);
  try {
    const buf = await file.arrayBuffer();
    const id = await hashBuffer(buf);
    const existing = await library.get(id);
    if (existing) {
      hideLoading();
      return openBook(id);
    }
    const book = await parseBook(file.name, buf);
    const rec = {
      id,
      name: file.name,
      title: book.title,
      author: book.author,
      format: book.format,
      size: file.size,
      added: Date.now(),
      lastOpen: Date.now(),
      pos: null,
      percent: 0,
      bookmarks: [],
      thumb: await makeThumb(book.cover),
    };
    try {
      await library.putFile(id, new Blob([buf]));
      await library.save(rec);
    } catch {
      toast('Не удалось сохранить книгу в библиотеке — её можно читать, но без закладки в списке');
    }
    await startReading(rec, book);
  } catch (e) {
    console.error(e);
    toast(e.message || 'Не удалось открыть файл', 4500);
  } finally {
    hideLoading();
  }
}

async function openBook(id) {
  showLoading('Открываю книгу…');
  try {
    const rec = await library.get(id);
    const blob = await library.getFile(id);
    if (!rec || !blob) throw new Error('Файл книги не найден в хранилище');
    const book = await parseBook(rec.name, await blob.arrayBuffer());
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
  library.save(rec).catch(() => {});
  $('#library').hidden = true;
  readerEl.hidden = false;
  applyAll();
  $('#bar-title').textContent = book.title;
  $('#bar-author').textContent = book.author || '';
  document.title = `${book.title} — AlReader`;
  setMenu(false);
  pushLayer(closeReader);
  await reader.open(book, rec.pos);
  updateWakeLock();
}

function closeReader() {
  if (readerEl.hidden) return;
  tts.stop();
  const pos = reader.getPos();
  if (pos && state.rec) {
    state.rec.pos = pos;
    state.rec.percent = reader.percent();
    library.save(state.rec).catch(() => {});
  }
  reader.close();
  readerEl.hidden = true;
  $('#library').hidden = false;
  document.title = 'AlReader';
  document.querySelector('meta[name="theme-color"]').content = '#1c1c22';
  state.rec = state.book = null;
  $('#note').hidden = true;
  updateWakeLock();
  renderLibrary();
}

function savePosition(pos, percent) {
  const rec = state.rec;
  if (!rec) return;
  rec.pos = pos;
  rec.percent = percent;
  library.save(rec).catch(() => {});
  if (!$('#seek').matches(':active')) {
    $('#seek').value = Math.round(percent * 1000);
    $('#seek-label').textContent = pct(percent);
  }
}

// ============================================================ панели и жесты =====
function setMenu(open) {
  state.menu = open;
  readerEl.dataset.menu = open ? 'open' : 'closed';
  if (open) {
    const p = reader.percent();
    $('#seek').value = Math.round(p * 1000);
    $('#seek-label').textContent = pct(p);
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
  toc: () => openToc(),
  bookmarks: () => openBookmarks(),
  addbm: () => addBookmark(),
  search: () => openSearch(),
  settings: () => openSettings(),
  library: () => closeTopLayer(),
  fontup: () => stepSetting('fontSize', 1, 10, 60, 'Шрифт', (v) => v + ' px'),
  fontdown: () => stepSetting('fontSize', -1, 10, 60, 'Шрифт', (v) => v + ' px'),
  brightup: () => stepSetting('brightness', 10, 20, 100, 'Яркость', (v) => v + '%'),
  brightdown: () => stepSetting('brightness', -10, 20, 100, 'Яркость', (v) => v + '%'),
  profile: () => nextProfile(),
  tts: () => toggleTts(),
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
  cfg.set('profile', (cfg.g.profile + 1) % cfg.profiles.length);
  commitNow();
  toast(`Профиль: ${cfg.profile.name}`, 1200);
}

function toggleTts() {
  if (!tts.supported) return toast('Озвучка не поддерживается в этом браузере');
  setMenu(false);
  tts.toggle();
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
let pinchBase = 0;
attachGestures($('#stage'), {
  config: () => cfg.g,
  mode: () => cfg.g.mode,
  fired: () => (reader.gestureAt = Date.now()),
  swipe: (d) => runAction(cfg.g['swipe' + d]),
  two: (d) => runAction(cfg.g['two2' + d]),
  longTap: ({ fx, fy }) => runAction(cfg.g.longs[zoneIndex(fx, fy)]),
  tune(kind, phase, frac) {
    if (kind === 'brightness') {
      if (phase === 'start') tuneBase = cfg.get('brightness');
      const v = Math.round(Math.min(100, Math.max(20, tuneBase - frac * 140)));
      $('#dim').style.opacity = String(1 - v / 100);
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

// ---- закладки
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
  toast('Закладка добавлена');
}

function openBookmarks() {
  const sheet = openSheet({ title: 'Закладки' });
  const render = () => {
    sheet.body.replaceChildren(
      el('div', { class: 'set-actions' }, el('button', { class: 'btn primary', onclick: () => { addBookmark(); render(); } }, iconEl('i-plus'), 'Добавить закладку здесь')),
    );
    const items = [...state.rec.bookmarks].sort((a, b) => a.percent - b.percent);
    if (!items.length) sheet.body.append(el('div', { class: 'empty-note', text: 'Закладок пока нет' }));
    for (const bm of items) {
      const row = el(
        'div',
        { class: 'list-item', style: 'cursor:pointer', role: 'button', tabindex: '0' },
        el(
          'div',
          { class: 'main' },
          el('div', { class: 'l1', text: bm.text }),
          el('div', { class: 'l2', text: `${bm.title} · ${pct(bm.percent)} · ${new Date(bm.ts).toLocaleDateString('ru-RU')}` }),
        ),
        el(
          'button',
          {
            class: 'icon-btn',
            'aria-label': 'Удалить закладку',
            onclick: (e) => {
              e.stopPropagation();
              state.rec.bookmarks = state.rec.bookmarks.filter((x) => x.id !== bm.id);
              library.save(state.rec).catch(() => {});
              render();
            },
          },
          iconEl('i-trash'),
        ),
      );
      const go = async () => {
        sheet.close();
        setMenu(false);
        await reader.jump({ ch: bm.ch, b: bm.b, o: bm.o, f: bm.f });
      };
      row.addEventListener('click', go);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') go();
      });
      sheet.body.append(row);
    }
  };
  render();
}

// ---- оглавление
function openToc() {
  const sheet = openSheet({ title: 'Содержание' });
  const toc = state.book.toc;
  let cur = -1;
  toc.forEach((t, i) => {
    if (t.ch <= reader.ch) cur = i;
  });
  toc.forEach((t, i) => {
    const row = el(
      'button',
      { class: 'list-item toc-item' + (i === cur ? ' current' : ''), style: `--lvl:${Math.min(t.level || 0, 4)}`, onclick: async () => {
        sheet.close();
        setMenu(false);
        await reader.jump({ ch: t.ch, id: t.id });
      } },
      el('div', { class: 'main' }, el('div', { class: 'l1', text: t.title || `Часть ${i + 1}` })),
    );
    sheet.body.append(row);
  });
  sheet.body.querySelector('.current')?.scrollIntoView({ block: 'center' });
}

// ---- поиск
function openSearch() {
  let abort = null;
  const sheet = openSheet({ title: 'Поиск по книге', onClose: () => abort?.abort() });
  const input = el('input', { type: 'search', placeholder: 'Что искать?', autocomplete: 'off', enterkeyhint: 'search' });
  const info = el('div', { class: 'search-info' });
  const list = el('div');
  sheet.body.append(el('div', { class: 'search-box' }, input), info, list);
  setTimeout(() => input.focus(), 60);

  const run = async () => {
    const q = input.value.trim();
    abort?.abort();
    list.replaceChildren();
    if (q.length < 2) {
      info.textContent = q ? 'Введите хотя бы 2 символа' : '';
      return;
    }
    abort = new AbortController();
    const mine = abort;
    let n = 0;
    info.textContent = 'Ищу…';
    const total = await reader.search(q, {
      signal: mine.signal,
      onProgress: (f) => {
        if (!mine.signal.aborted && f < 1) info.textContent = `Ищу… ${Math.round(f * 100)}% · найдено: ${n}`;
      },
      onResult: (r) => {
        n++;
        const before = r.snippet.slice(0, r.hitAt);
        const hit = r.snippet.slice(r.hitAt, r.hitAt + r.len);
        const after = r.snippet.slice(r.hitAt + r.len);
        const row = el(
          'button',
          { class: 'list-item', onclick: async () => {
            sheet.close();
            setMenu(false);
            await reader.jump({ ch: r.ch, b: r.b, o: r.o });
            const block = reader.blocks[r.b];
            if (block) reader.flash(block, r.o, r.len);
          } },
          el('div', { class: 'main' }, el('div', { class: 'l1' }, before, el('mark', { text: hit }), after), el('div', { class: 'l2', text: state.book.titleFor(r.ch) })),
        );
        list.append(row);
      },
    });
    if (!mine.signal.aborted) info.textContent = total ? `Найдено: ${total}${total >= 300 ? '+ (показаны первые 300)' : ''}` : 'Ничего не найдено';
  };
  let t;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(run, 450);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(t);
      run();
    }
  });
}

// ---- о программе
function openAbout() {
  const sheet = openSheet({ title: 'О программе', pad: true });
  sheet.body.classList.add('about');
  sheet.body.innerHTML = `
    <p><b>AlReader Web</b> — веб-версия читалки AlReader на чистых HTML, CSS и JavaScript. Работает без интернета, книги хранятся прямо в браузере.</p>
    <p><b>Форматы:</b> FB2, FB2.ZIP, EPUB, TXT (UTF-8, Windows-1251, CP866, KOI8-R), HTML, ZIP.</p>
    <p><b>Управление:</b></p>
    <ul>
      <li>тап по левому/правому краю — страница назад/вперёд, по центру — меню;</li>
      <li>свайп влево/вправо — листание;</li>
      <li>клавиатура: <kbd>←</kbd> <kbd>→</kbd> <kbd>PgUp</kbd> <kbd>PgDn</kbd> <kbd>Пробел</kbd>, <kbd>M</kbd> — меню, <kbd>B</kbd> — закладка, <kbd>+</kbd>/<kbd>−</kbd> — размер шрифта, <kbd>F</kbd> — во весь экран.</li>
    </ul>
    <p style="color:var(--ui-muted);font-size:13px">Текстуры тем оформления взяты из оригинального приложения AlReader (Neverland Co).</p>`;
}

// ============================================================ привязки =====
$('#btn-open').addEventListener('click', pickFile);
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-act="open"]')) pickFile();
});
$('#btn-about').addEventListener('click', openAbout);
$('#file-input').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (f) importFile(f);
});

$('#b-library').addEventListener('click', () => closeTopLayer());
$('#b-toc').addEventListener('click', openToc);
$('#b-bookmarks').addEventListener('click', openBookmarks);
$('#b-search').addEventListener('click', openSearch);
$('#b-settings').addEventListener('click', () => openSettings());
$('#b-addbm').addEventListener('click', addBookmark);
$('#b-prevch').addEventListener('click', () => reader.skipChapter(-1));
$('#b-nextch').addEventListener('click', () => reader.skipChapter(1));
$('#b-back').addEventListener('click', () => reader.goBack());
$('#note-close').addEventListener('click', () => ($('#note').hidden = true));

$('#b-tts').addEventListener('click', toggleTts);
$('#b-profile').addEventListener('click', nextProfile);
$('#b-ttsstop').addEventListener('click', () => tts.stop());

const seek = $('#seek');
seek.addEventListener('input', () => ($('#seek-label').textContent = pct(seek.value / 1000)));
seek.addEventListener('change', () => reader.goPercent(seek.value / 1000));

// Полноэкранный режим (там, где доступен)
if (document.fullscreenEnabled) {
  const b = $('#b-full');
  b.hidden = false;
  b.addEventListener('click', toggleFullscreen);
}
function toggleFullscreen() {
  if (!document.fullscreenEnabled) return;
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

// Клавиатура
document.addEventListener('keydown', (e) => {
  if (readerEl.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === 'Escape') {
    if (hasDialog()) return closeTopLayer();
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
      addBookmark();
      break;
    case 'f':
    case 'F':
    case 'а':
    case 'А':
      toggleFullscreen();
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
  const f = e.dataTransfer?.files?.[0];
  if (f) importFile(f);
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
  updateWakeLock();
});
window.addEventListener('pagehide', flush);

// Service worker (офлайн) — только в браузере, не в Android-обёртке
if ('serviceWorker' in navigator && !window.Capacitor && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ============================================================ запуск =====
(async function init() {
  await loadUserFonts();
  applyAll();
  await renderLibrary();
  if (library.inMemory) toast('Хранилище браузера недоступно: библиотека будет работать только до закрытия страницы', 5000);
  window.__alreader = { reader, state, cfg }; // удобно для отладки в консоли
})();
