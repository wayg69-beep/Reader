// Разбор HTML и общая «чистка» разметки (используется и для EPUB).
import { esc, decodeText } from '../util.js';

const KILL = 'script,style,link,meta,iframe,object,embed,form,input,button,select,textarea,audio,video,source,noscript,base,title,head';
const KEEP_ATTRS = new Set(['id', 'href', 'src', 'alt', 'colspan', 'rowspan', 'title', 'name']);

export function parseHtmlDoc(text, preferXml) {
  if (preferXml) {
    const d = new DOMParser().parseFromString(text, 'application/xhtml+xml');
    if (!d.getElementsByTagName('parsererror').length) return { doc: d, xml: true };
  }
  return { doc: new DOMParser().parseFromString(text, 'text/html'), xml: false };
}

/**
 * Удаляет опасные элементы и стили. Оставляет структуру. Атрибуты epub:type и role
 * перед удалением превращаются в data-noteref="1" для ссылок на сноски.
 */
export function sanitizeTree(root) {
  root.querySelectorAll(KILL).forEach((n) => n.remove());
  for (const node of root.querySelectorAll('*')) {
    const isNoteRef =
      node.localName === 'a' &&
      [...node.attributes].some(
        (a) => /(^|:)(type|role)$/.test(a.name) && /noteref/.test(a.value),
      );
    for (const a of [...node.attributes]) {
      if (!KEEP_ATTRS.has(a.name) && !(a.localName === 'href' && node.localName === 'image')) {
        node.removeAttribute(a.name);
      }
    }
    if (isNoteRef) node.setAttribute('data-noteref', '1');
  }
}

export function textLengthOf(node) {
  return (node.textContent || '').length;
}

export function parseHTML(bytes, fileName = '') {
  const text = decodeText(bytes);
  const { doc } = parseHtmlDoc(text, false);
  const body = doc.body || doc.documentElement;
  const title = (doc.title || '').trim() || fileName.replace(/\.[^.]+$/, '');
  sanitizeTree(body);
  // Внешние картинки в офлайн-читалке не загрузить — оставляем только data:
  body.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (!/^data:image\//i.test(src)) img.remove();
  });
  let uid = 0;
  const toc = [];
  body.querySelectorAll('h1,h2,h3').forEach((h) => {
    const t = h.textContent.replace(/\s+/g, ' ').trim();
    if (!t) return;
    const id = h.id || 'h' + ++uid;
    h.id = id;
    toc.push({ title: t, ch: 0, id, level: Number(h.tagName[1]) - 1 });
  });
  // Ссылки: внутренние — по якорям, внешние — в новой вкладке
  body.querySelectorAll('a[href]').forEach((a) => {
    const h = a.getAttribute('href') || '';
    if (h.startsWith('#')) {
      a.setAttribute('data-href', h.slice(1));
      a.setAttribute('href', '#');
    } else if (/^(https?:|mailto:)/i.test(h)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    } else a.replaceWith(...a.childNodes);
  });
  const html = body.innerHTML;
  const ids = new Set([...body.querySelectorAll('[id]')].map((n) => n.id));
  return {
    format: 'html',
    title,
    author: '',
    lang: doc.documentElement.getAttribute('lang') || 'ru',
    cover: null,
    chapters: [{ title, len: Math.max(1, textLengthOf(body)) }],
    toc: toc.length ? toc : [{ title, ch: 0, id: '', level: 0 }],
    notes: {},
    titleFor: () => title,
    async getChapter() {
      return html;
    },
    resolveLink: (id) => (ids.has(id) ? { ch: 0, id } : null),
    dispose() {},
  };
}

export { esc };
