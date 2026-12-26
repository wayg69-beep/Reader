// Общие вспомогательные функции.

export const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const stripExt = (name) => name.replace(/\.(fb2\.zip|txt\.zip|[^./\\]+)$/i, '');
export const extOf = (name) => (name.match(/\.([^./\\]+)$/) || [, ''])[1].toLowerCase();
export const baseName = (path) => path.split(/[\\/]/).pop();
export const dirName = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');

/** Склеивает относительный путь внутри архива: join('OEBPS/', '../img/a.png') -> 'img/a.png' */
export function joinPath(baseDir, rel) {
  const parts = (baseDir + rel).split('/');
  const out = [];
  for (const p of parts) {
    if (p === '' || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

export function safeDecodeURI(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function toBuffer(u8) {
  return u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength
    ? u8.buffer
    : u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

/** Быстрый идентификатор файла. */
export async function hashBuffer(buf) {
  try {
    if (globalThis.crypto?.subtle) {
      const d = await crypto.subtle.digest('SHA-1', buf);
      return [...new Uint8Array(d)]
        .slice(0, 10)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    /* падаем на запасной вариант */
  }
  const u = new Uint8Array(buf);
  let h = 2166136261 >>> 0;
  const step = Math.max(1, (u.length / 65536) | 0);
  for (let i = 0; i < u.length; i += step) {
    h ^= u[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return 'f' + h.toString(16) + u.length.toString(16);
}

/** Декодирование текста: BOM → объявленная кодировка → UTF-8 → эвристика для кириллицы. */
export function decodeText(bytes, hint) {
  const u = bytes;
  if (u[0] === 0xef && u[1] === 0xbb && u[2] === 0xbf) return dec('utf-8', u.subarray(3));
  if (u[0] === 0xff && u[1] === 0xfe) return dec('utf-16le', u.subarray(2));
  if (u[0] === 0xfe && u[1] === 0xff) return dec('utf-16be', u.subarray(2));
  if (hint) return dec(hint, u);
  // Объявленная кодировка в XML / HTML
  const head = latin1(u.subarray(0, 1024));
  const m =
    head.match(/<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i) ||
    head.match(/<meta[^>]*charset\s*=\s*["']?([\w-]+)/i);
  if (m) return dec(m[1], u);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u);
  } catch {
    return guessLegacy(u);
  }
}

function dec(label, u) {
  try {
    return new TextDecoder(label).decode(u);
  } catch {
    return new TextDecoder('utf-8').decode(u);
  }
}

function latin1(u) {
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return s;
}

function guessLegacy(u) {
  const sample = u.length > 200000 ? u.subarray(0, 200000) : u;
  let high = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] >= 0x80) high++;
  if (!high) return dec('windows-1252', u);
  let best = 'windows-1251';
  let bestScore = -Infinity;
  for (const label of ['windows-1251', 'ibm866', 'koi8-r']) {
    const s = dec(label, sample);
    let lower = 0;
    let upper = 0;
    let junk = 0;
    for (const ch of s) {
      if (/[а-яё]/.test(ch)) lower++;
      else if (/[А-ЯЁ]/.test(ch)) upper++;
      else if (/[─-▟ -¿]/.test(ch)) junk++;
    }
    const score = lower - upper * 2 - junk * 2;
    if (score > bestScore) {
      bestScore = score;
      best = label;
    }
  }
  return dec(best, u);
}

export function debounce(fn, ms) {
  let t;
  const wrapped = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  wrapped.flush = (...a) => {
    clearTimeout(t);
    fn(...a);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export const pct = (v) => (v * 100).toFixed(v >= 0.995 || v === 0 ? 0 : 1).replace('.0', '') + '%';

/** Элементы, которые считаются «блоками» для запоминания позиции. */
const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'PRE', 'FIGURE']);
const TEXT_CONTAINERS = new Set(['DIV', 'BLOCKQUOTE', 'TD', 'TH', 'SECTION', 'ARTICLE', 'ASIDE', 'DD', 'DT']);

export function collectBlocks(root) {
  const out = [];
  for (const node of root.querySelectorAll('*')) {
    if (BLOCK_TAGS.has(node.tagName)) {
      out.push(node);
    } else if (TEXT_CONTAINERS.has(node.tagName)) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3 && c.nodeValue.trim()) {
          out.push(node);
          break;
        }
      }
    }
  }
  return out;
}

/** Длина строки без мягких переносов (U+00AD): смещения в тексте не зависят от того, расставлены ли переносы. */
export function plainLen(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) !== 173) n++;
  return n;
}
/** Индекс в строке (с мягкими переносами), которому соответствует смещение plain «без переносов». */
export function rawIndex(s, plain) {
  let p = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 173) continue;
    if (p === plain) return i;
    p++;
  }
  return s.length;
}
export const noShy = (s) => s.replace(/\u00ad/g, '');

export function textOffsetIn(block, node, offset) {
  try {
    const r = document.createRange();
    r.selectNodeContents(block);
    r.setEnd(node, offset);
    return plainLen(r.toString());
  } catch {
    return 0;
  }
}

/** Возвращает Range длиной в 1 символ (или схлопнутый) для смещения в блоке. */
export function rangeAtOffset(block, offset) {
  const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let n;
  let sum = 0;
  let last = null;
  while ((n = w.nextNode())) {
    const len = plainLen(n.nodeValue);
    if (len) last = n;
    if (sum + len > offset) {
      const r = document.createRange();
      r.setStart(n, rawIndex(n.nodeValue, offset - sum));
      r.setEnd(n, rawIndex(n.nodeValue, offset - sum + 1));
      return r;
    }
    sum += len;
  }
  if (last) {
    const r = document.createRange();
    r.setStart(last, Math.max(0, last.nodeValue.length - 1));
    r.setEnd(last, last.nodeValue.length);
    return r;
  }
  const r = document.createRange();
  r.selectNodeContents(block);
  return r;
}

export function caretRangeAt(x, y) {
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (!p) return null;
    const r = document.createRange();
    r.setStart(p.offsetNode, p.offset);
    r.collapse(true);
    return r;
  }
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  return null;
}
