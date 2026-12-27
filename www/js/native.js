// Мост к нативным функциям Android (плагин ReaderNative). В обычном браузере — безопасные запасные варианты.
const cap = () => window.Capacitor;
export const isNative = () => !!cap()?.isNativePlatform?.();

let plugin = null;
function P() {
  if (!isNative()) return null;
  if (!plugin) plugin = cap().Plugins?.ReaderNative || cap().registerPlugin?.('ReaderNative') || null;
  return plugin;
}
async function call(name, args) {
  const p = P();
  if (!p || typeof p[name] !== 'function') return null;
  try {
    return await p[name](args || {});
  } catch (e) {
    console.warn('ReaderNative.' + name, e);
    return null;
  }
}

/** Яркость окна: 0.01..1, либо -1 — вернуть системную. */
export const setBrightness = (value) => call('setBrightness', { value });
/** Текущая яркость 0..1 (или null, если узнать нельзя). */
export async function getBrightness() {
  const r = await call('getBrightness');
  return r && typeof r.value === 'number' ? r.value : null;
}
/** Тёмные значки строки состояния (light=true) — для светлого фона. */
export const setBarsLight = (light) => call('setBarsLight', { light: !!light });
export const setFullscreen = (on) => call('setFullscreen', { on: !!on });

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Сохранение текстового файла: системный диалог «Сохранить как» (Android) или скачивание (браузер). */
export async function saveTextFile(name, mime, text) {
  if (P()) {
    const r = await call('saveFile', { name, mime, data: toBase64(text) });
    if (!r) throw new Error('Не удалось сохранить файл');
    return r.saved !== false;
  }
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'JSON', accept: { [mime]: ['.json'] } }] });
      const w = await h.createWritable();
      await w.write(text);
      await w.close();
      return true;
    } catch (e) {
      if (e?.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

/** Открыть адрес во внешнем браузере. */
export const openUrl = (url) => call('openUrl', { url });

/** Выбор папки (системный диалог). Возвращает { uri, name } или null. */
export async function pickFolder() {
  const r = await call('pickFolder');
  return r && r.uri ? r : null;
}
/** Список файлов папки (рекурсивно): { files: [{name, uri, size}] } или null. */
export const listFolder = (uri) => call('listFolder', { uri });
/** Настоящее имя папки (в проводнике). */
export const folderName = (uri) => call('folderName', { uri }).then((r) => r?.name || null, () => null);
/** { granted, path } — есть ли «доступ ко всем файлам» и путь к папке Загрузки; null — в этой сборке метода нет. */
export const hasAllFiles = () => call('hasAllFiles');
/** Открывает системный экран, где включается «доступ ко всех файлам» для приложения. */
export const requestAllFiles = () => call('requestAllFiles');
/** Содержимое файла по uri как ArrayBuffer. */
export async function readFile(uri) {
  const r = await call('readFile', { uri });
  if (!r || typeof r.data !== 'string') return null;
  const bin = atob(r.data);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

/** Нативный экран чтения FB2: передаём книгу и оформление, Java рисует страницы сама. */
export async function openNative(buf, opts) {
  const u8 = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  const r = await call('openNative', { ...opts, data: btoa(bin) });
  return r !== null;
}

/** Прогресс чтения (0..1) из нативного экрана или null, если его не было. */
export async function getProgress(name) {
  const r = await call('getProgress', { name });
  return r && typeof r.percent === 'number' && r.percent >= 0 ? r.percent : null;
}

/** Настройки, изменённые на нативном экране чтения: JSON-массив пар [ключ, значение] или null. */
export async function getOverrides() {
  const r = await call('getOverrides');
  return r && typeof r.json === 'string' ? r.json : null;
}
export const clearOverrides = () => call('clearOverrides');
