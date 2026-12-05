// Разбор TXT: определение кодировки, абзацев и глав.
import { esc, decodeText, stripExt } from '../util.js';

const HEADING_RE =
  /^\s*((глава|часть|книга|раздел|пролог|эпилог|предисловие|послесловие|введение|заключение|chapter|part|book|prologue|epilogue|preface)(\s+[\divxlcмdIVXLCД]+[.:)]?)?(\s*[.:—–-]\s*.{0,60})?|[IVXLC]{1,7}\.?|\d{1,3}\.?)\s*$/i;

function splitParagraphs(lines) {
  // Блоки, разделённые пустыми строками
  const blocks = [];
  let cur = [];
  for (const raw of lines) {
    if (!raw.trim()) {
      if (cur.length) blocks.push(cur);
      cur = [];
    } else cur.push(raw.trim());
  }
  if (cur.length) blocks.push(cur);
  if (!blocks.length) return [];

  const multi = blocks.filter((b) => b.length > 1);
  const lens = multi.flat().map((l) => l.length).sort((a, b) => a - b);
  const median = lens.length ? lens[lens.length >> 1] : 0;
  const hardWrapped = multi.length > blocks.length * 0.35 && median > 40;
  if (hardWrapped) return blocks.map((b) => b.join(' '));
  return blocks.flat();
}

function looksBinary(bytes) {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return false; // UTF-16
  const n = Math.min(bytes.length, 8192);
  let ctrl = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27)) ctrl++;
  }
  return ctrl > n * 0.02;
}

export function parseTXT(bytes, fileName = '') {
  if (looksBinary(bytes)) {
    throw new Error(
      `«${fileName}» не похож на текстовую книгу. Выберите сам файл книги (.epub, .fb2, .txt), а не служебный файл (например, .mrk с закладками).`,
    );
  }
  const text = decodeText(bytes).replace(/\r\n?/g, '\n');
  const title = stripExt(fileName) || 'Без названия';
  const paragraphs = splitParagraphs(text.split('\n'));

  const chapters = [];
  const toc = [];
  let cur = { title, items: [], len: 0 };
  let uid = 0;

  const flush = (continued) => {
    if (!cur.items.length) return;
    chapters.push({
      title: continued ? `${cur.title} (${cur.part})` : cur.title,
      html: cur.items.join(''),
      len: Math.max(cur.len, 1),
    });
  };

  const CHUNK = 60000;
  let partNo = 1;
  for (const p of paragraphs) {
    const isHeading = p.length <= 70 && HEADING_RE.test(p);
    if (isHeading && cur.len > 200) {
      flush(partNo > 1);
      cur = { title: p, items: [], len: 0 };
      partNo = 1;
    }
    if (isHeading) {
      const id = 't' + ++uid;
      cur.items.push(`<h2 id="${id}">${esc(p)}</h2>`);
      if (cur.title === title || cur.len === 0) cur.title = p;
      toc.push({ title: p, ch: chapters.length, id, level: 0 });
    } else {
      cur.items.push(`<p>${esc(p)}</p>`);
    }
    cur.len += p.length;
    if (cur.len > CHUNK && !isHeading) {
      cur.part = partNo;
      flush(true);
      partNo++;
      cur = { title: cur.title, items: [], len: 0, part: partNo };
      // Заголовок для продолжения не нужен, нумерация остаётся в названии
    }
  }
  cur.part = partNo;
  flush(partNo > 1);
  if (!chapters.length) chapters.push({ title, html: '<p>Файл пуст</p>', len: 1 });

  const finalToc = toc.length
    ? toc
    : chapters.map((c, i) => ({ title: chapters.length > 1 ? `Часть ${i + 1}` : title, ch: i, id: '', level: 0 }));
  const titleFor = (i) => {
    let best = null;
    for (const t of finalToc) if (t.ch <= i) best = t;
    return best?.title || chapters[i]?.title || title;
  };

  return {
    format: 'txt',
    title,
    author: '',
    lang: 'ru',
    cover: null,
    chapters: chapters.map((c) => ({ title: c.title, len: c.len })),
    toc: finalToc,
    notes: {},
    titleFor,
    async getChapter(i) {
      return chapters[i].html;
    },
    resolveLink: () => null,
    dispose() {},
  };
}
