// Разбор FictionBook 2 (FB2) в общую модель книги.
import { esc, decodeText } from '../util.js';
import { buildInfo, linesOf } from '../bookinfo.js';

const kids = (e, name) => [...e.children].filter((c) => c.localName === name);
const first = (e, name) => [...e.children].find((c) => c.localName === name) || null;
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

function hrefOf(e) {
  for (const a of e.attributes) if (/(^|:)href$/.test(a.name)) return a.value;
  return '';
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…' };
const decodeEntities = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(n);
      } catch {
        return '';
      }
    }
    return ENTITIES[e] ?? m;
  });

/**
 * Снисходительный разбор «почти XML»: незакрытые теги закрываются сами, лишние закрывающие
 * игнорируются, «голые» амперсанды не мешают. Нужен для кривых FB2 (как это делает AlReader).
 */
const INLINE_TAGS = new Set(['emphasis', 'strong', 'strikethrough', 'sub', 'sup', 'code', 'style']);
const BLOCK_TAGS = new Set(['p', 'v', 'subtitle', 'text-author', 'th', 'td']);
const CARRY_STOP = new Set(['section', 'body', 'title', 'epigraph', 'poem', 'stanza', 'cite', 'annotation', 'history', 'description']);
const CARRY_MAX = 40;

function lenientXml(text) {
  const doc = document.implementation.createDocument(null, null);
  const stack = [];
  // Незакрытые строчные теги (как <emphasis> без </emphasis> внутри абзаца):
  // как в AlReader, стиль продолжается на следующие абзацы до явного закрытия.
  let carry = [];
  let carried = 0;
  let root = null;
  const re =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+|<)/g;
  const addText = (t) => {
    if (t && stack.length) stack[stack.length - 1].appendChild(doc.createTextNode(t));
  };
  let m;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) addText(m[1]);
    else if (m[3] !== undefined) {
      const name = m[3];
      if (m[2] === '/') {
        let i = stack.length - 1;
        while (i >= 0 && stack[i].nodeName !== name) i--;
        if (i >= 0) {
          if (BLOCK_TAGS.has(name)) {
            for (let k = stack.length - 1; k > i; k--) {
              const n = stack[k];
              if (INLINE_TAGS.has(n.nodeName) && !carry.some((c) => c.name === n.nodeName)) carry.push({ name: n.nodeName, attrs: [...n.attributes].map((a) => [a.name, a.value]) });
            }
          } else if (CARRY_STOP.has(name)) {
            carry = [];
            carried = 0;
          } else if (INLINE_TAGS.has(name)) {
            carry = carry.filter((c) => c.name !== name);
          }
          stack.length = i;
        } else if (INLINE_TAGS.has(name)) {
          carry = carry.filter((c) => c.name !== name);
        }
      } else {
        if (!stack.length && root) continue;
        const el = doc.createElement(name);
        for (const a of m[4].matchAll(/([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
          try {
            el.setAttribute(a[1], decodeEntities(a[2] ?? a[3] ?? a[4] ?? ''));
          } catch {
            /* некорректное имя атрибута */
          }
        }
        if (stack.length) stack[stack.length - 1].appendChild(el);
        else {
          root = el;
          doc.appendChild(el);
        }
        if (!m[5]) stack.push(el);
        if (carry.length && BLOCK_TAGS.has(name) && !m[5]) {
          if (++carried > CARRY_MAX) carry = [];
          for (const c of carry) {
            const w = doc.createElement(c.name);
            for (const [k, v] of c.attrs) w.setAttribute(k, v);
            stack[stack.length - 1].appendChild(w);
            stack.push(w);
          }
        } else if (CARRY_STOP.has(name)) {
          carry = [];
          carried = 0;
        }
      }
    } else if (m[6] !== undefined) addText(m[6] === '<' ? '<' : decodeEntities(m[6]));
  }
  if (!root) throw new Error('Файл FB2 повреждён: не найдено ни одного тега');
  return doc;
}

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (!doc.getElementsByTagName('parsererror').length) return doc;
  return lenientXml(text);
}

function authorName(a) {
  return ['first-name', 'middle-name', 'last-name']
    .map((n) => clean(first(a, n)?.textContent))
    .filter(Boolean)
    .join(' ');
}

export function parseFB2(bytes, fileName = '') {
  const doc = parseXml(decodeText(bytes));
  const root = doc.documentElement;
  if (root.localName !== 'FictionBook') throw new Error('Это не FB2-файл');

  const desc = first(root, 'description');
  const ti = desc && first(desc, 'title-info');
  const rawTitle = clean(ti && first(ti, 'book-title')?.textContent);
  let title = rawTitle || fileName.replace(/\.[^.]+$/, '');
  let author = ti ? kids(ti, 'author').map(authorName).filter(Boolean).join(', ') : '';
  const lang = clean(ti && first(ti, 'lang')?.textContent) || 'ru';
  const annotation = ti && first(ti, 'annotation');
  const seq = ti && first(ti, 'sequence');

  // --- карточка книги: фэндом, метки, описание из аннотации и первых абзацев -------------
  let info = {};
  try {
    const b0 = kids(root, 'body').find((b) => !/^(notes|comments)$/i.test(b.getAttribute('name') || ''));
    info = buildInfo(annotation ? linesOf(annotation, 200) : [], b0 ? linesOf(b0, 80) : [], { title: rawTitle, author });
    if (info.titleHint) title = info.titleHint;
    if (info.authorHint) author = info.authorHint;
  } catch {
    info = {};
  }

  // --- картинки -------------------------------------------------------------
  const rawImages = new Map();
  const blobUrls = new Map();
  for (const b of kids(root, 'binary')) {
    rawImages.set(b.getAttribute('id'), {
      type: b.getAttribute('content-type') || 'image/jpeg',
      b64: b.textContent.replace(/\s+/g, ''),
    });
  }
  const imgUrl = (id) => {
    if (blobUrls.has(id)) return blobUrls.get(id);
    const raw = rawImages.get(id);
    if (!raw) return null;
    try {
      const bin = atob(raw.b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u8], { type: raw.type }));
      blobUrls.set(id, url);
      return url;
    } catch {
      return null;
    }
  };

  // --- превращение элементов в HTML ------------------------------------------
  let uid = 0;
  const toc = [];
  const chapters = [];
  const notes = {};
  const idAttr = (e) => {
    const id = e.getAttribute('id');
    return id ? ` id="bk-${esc(id)}"` : '';
  };

  function imageHtml(e, inline) {
    const id = hrefOf(e).replace(/^#/, '');
    const url = imgUrl(id);
    if (!url) return '';
    const alt = esc(e.getAttribute('alt') || '');
    if (inline) return `<img class="inl" src="${url}" alt="${alt}">`;
    return `<figure${idAttr(e)}><img src="${url}" alt="${alt}"></figure>`;
  }

  function inline(node) {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) out += esc(n.nodeValue);
      else if (n.nodeType === 1) out += inlineEl(n);
    }
    return out;
  }

  function inlineEl(e) {
    switch (e.localName) {
      case 'emphasis':
        return `<em>${inline(e)}</em>`;
      case 'strong':
        return `<strong>${inline(e)}</strong>`;
      case 'strikethrough':
        return `<s>${inline(e)}</s>`;
      case 'sub':
        return `<sub>${inline(e)}</sub>`;
      case 'sup':
        return `<sup>${inline(e)}</sup>`;
      case 'code':
        return `<code>${inline(e)}</code>`;
      case 'style':
        return `<span class="st-${esc(e.getAttribute('name') || '')}">${inline(e)}</span>`;
      case 'image':
        return imageHtml(e, true);
      case 'a': {
        const h = hrefOf(e);
        if (h.startsWith('#')) {
          const note = e.getAttribute('type') === 'note';
          return `<a href="#" data-href="${esc(h.slice(1))}"${note ? ' class="note"' : ''}>${inline(e)}</a>`;
        }
        if (/^(https?:|mailto:)/i.test(h)) {
          return `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${inline(e)}</a>`;
        }
        return inline(e);
      }
      default:
        return inline(e);
    }
  }

  function blocks(e, level) {
    let out = '';
    for (const c of e.children) out += block(c, level);
    return out;
  }

  function titleInner(t) {
    return kids(t, 'p')
      .map((p) => inline(p))
      .filter((s) => s.trim())
      .join('<br>');
  }

  function block(e, level) {
    switch (e.localName) {
      case 'p':
        return `<p${idAttr(e)}>${inline(e)}</p>`;
      case 'empty-line':
        return '<div class="empty"></div>';
      case 'subtitle':
        return `<p class="subtitle"${idAttr(e)}>${inline(e)}</p>`;
      case 'text-author':
        return `<p class="author">${inline(e)}</p>`;
      case 'date':
        return `<p class="date">${inline(e)}</p>`;
      case 'image':
        return imageHtml(e, false);
      case 'epigraph':
        return `<blockquote class="epigraph">${blocks(e, level)}</blockquote>`;
      case 'cite':
        return `<blockquote class="cite">${blocks(e, level)}</blockquote>`;
      case 'annotation':
        return `<div class="annotation">${blocks(e, level)}</div>`;
      case 'poem': {
        let h = '<div class="poem">';
        for (const c of e.children) {
          if (c.localName === 'title') h += `<p class="poem-title">${titleInner(c)}</p>`;
          else if (c.localName === 'stanza') {
            h += '<div class="stanza">';
            for (const v of c.children) {
              if (v.localName === 'v') h += `<p class="v">${inline(v)}</p>`;
              else if (v.localName === 'title') h += `<p class="poem-title">${titleInner(v)}</p>`;
              else h += block(v, level);
            }
            h += '</div>';
          } else h += block(c, level);
        }
        return h + '</div>';
      }
      case 'table': {
        let h = '<table>';
        for (const tr of kids(e, 'tr')) {
          h += '<tr>';
          for (const td of tr.children) {
            const tag = td.localName === 'th' ? 'th' : 'td';
            const cs = td.getAttribute('colspan');
            const rs = td.getAttribute('rowspan');
            h += `<${tag}${cs ? ` colspan="${esc(cs)}"` : ''}${rs ? ` rowspan="${esc(rs)}"` : ''}>${inline(td)}</${tag}>`;
          }
          h += '</tr>';
        }
        return h + '</table>';
      }
      case 'section':
        return sectionHtml(e, level + 1);
      case 'title':
        return '';
      default:
        return '';
    }
  }

  const textLen = (e) => e.textContent.length;

  /** HTML секции (включая вложенные), заголовки попадают в оглавление. */
  function sectionHtml(sec, level, chIndex = chapters.length) {
    let h = '';
    const secId = sec.getAttribute('id');
    const hid = secId ? 'bk-' + secId : 's' + ++uid;
    const t = first(sec, 'title');
    const lv = Math.min(6, level + 1);
    if (t) {
      const inner = titleInner(t);
      if (inner.trim()) {
        h += `<h${lv} id="${esc(hid)}">${inner}</h${lv}>`;
        toc.push({ title: clean(t.textContent), ch: chIndex, id: hid, level: level - 1 });
      }
    } else if (secId) {
      h += `<a id="${esc(hid)}"></a>`;
    }
    for (const c of sec.children) {
      if (c.localName === 'title') continue;
      h += block(c, level);
    }
    return h;
  }

  function pushChapter(title, html, len) {
    chapters.push({ title, html, len: Math.max(len, 1) });
  }

  function addSection(sec, level) {
    const subs = kids(sec, 'section');
    const t = clean(first(sec, 'title')?.textContent);
    const label = t || `Часть ${chapters.length + 1}`;
    if (subs.length && textLen(sec) > 120000) {
      // Большую секцию режем по подсекциям.
      let html = '';
      let len = 0;
      let titled = false;
      const flush = () => {
        if (html.trim()) {
          pushChapter(titled ? `${label} (продолжение)` : label, html, len);
          titled = true;
        }
        html = '';
        len = 0;
      };
      const secId = sec.getAttribute('id');
      const hid = secId ? 'bk-' + secId : 's' + ++uid;
      const tt = first(sec, 'title');
      if (tt && titleInner(tt).trim()) {
        const lv = Math.min(6, level + 1);
        html += `<h${lv} id="${esc(hid)}">${titleInner(tt)}</h${lv}>`;
        toc.push({ title: t, ch: chapters.length, id: hid, level: level - 1 });
        len += t.length;
      }
      for (const c of sec.children) {
        if (c.localName === 'title') continue;
        if (c.localName === 'section') {
          flush();
          addSection(c, level + 1);
        } else {
          html += block(c, level);
          len += textLen(c);
        }
      }
      flush();
    } else {
      const idx = chapters.length;
      const html = sectionHtml(sec, level, idx);
      pushChapter(label, html, textLen(sec));
    }
  }

  // --- вступительная страница ---------------------------------------------------
  let intro = '';
  const cover = ti && first(ti, 'coverpage');
  const coverImg = cover && first(cover, 'image');
  let coverUrl = null;
  if (coverImg) {
    coverUrl = imgUrl(hrefOf(coverImg).replace(/^#/, ''));
    if (coverUrl) intro += `<figure class="cover"><img src="${coverUrl}" alt=""></figure>`;
  }
  intro += `<h1 class="book-title">${esc(title)}</h1>`;
  if (author) intro += `<p class="book-author">${esc(author)}</p>`;
  if (seq) {
    const sn = seq.getAttribute('name');
    const num = seq.getAttribute('number');
    if (sn) intro += `<p class="book-seq">${esc(sn)}${num ? ' #' + esc(num) : ''}</p>`;
  }
  if (annotation) intro += `<div class="annotation">${blocks(annotation, 1)}</div>`;

  // --- тела книги ----------------------------------------------------------------
  const bodies = kids(root, 'body');
  const isNotes = (b) => /^(notes|comments)$/i.test(b.getAttribute('name') || '');

  function collectNotes(sec) {
    const id = sec.getAttribute('id');
    if (id) {
      const t = first(sec, 'title');
      let h = '';
      for (const c of sec.children) if (c.localName !== 'title' && c.localName !== 'section') h += block(c, 1);
      notes[id] = { title: clean(t?.textContent), html: h };
    }
    for (const s of kids(sec, 'section')) collectNotes(s);
  }
  for (const b of bodies.filter(isNotes)) for (const s of kids(b, 'section')) collectNotes(s);

  const mainBodies = bodies.filter((b) => !isNotes(b));
  let introDone = false;
  for (const body of mainBodies) {
    if (!introDone) {
      const bt = first(body, 'title');
      if (bt && titleInner(bt).trim() && clean(bt.textContent) !== title) {
        intro += `<p class="subtitle">${titleInner(bt)}</p>`;
      }
      for (const ep of kids(body, 'epigraph')) intro += block(ep, 1);
      for (const im of kids(body, 'image')) intro += block(im, 1);
      pushChapter(title, intro, Math.max(500, intro.length / 4));
      introDone = true;
    }
    for (const c of body.children) {
      if (c.localName === 'section') addSection(c, 1);
    }
  }
  if (!introDone) pushChapter(title, intro, 500);
  if (chapters.length === 1) {
    // Нет секций вообще — возможно, абзацы лежат прямо в body.
    const body = mainBodies[0];
    let h = '';
    if (body) for (const c of body.children) if (c.localName !== 'title') h += block(c, 1);
    if (h.trim()) pushChapter(title, h, h.length / 2);
  }

  // Карта якорей: id → номер главы
  const anchors = {};
  chapters.forEach((c, i) => {
    for (const m of c.html.matchAll(/\sid="bk-([^"]+)"/g)) anchors[m[1]] = i;
  });

  const titleFor = (i) => {
    let best = null;
    for (const t of toc) if (t.ch <= i) best = t;
    return best?.title || chapters[i]?.title || title;
  };

  return {
    format: 'fb2',
    title,
    author,
    info,
    lang,
    cover: coverUrl,
    chapters: chapters.map((c) => ({ title: c.title, len: c.len })),
    toc: toc.length ? toc : chapters.map((c, i) => ({ title: c.title, ch: i, id: '', level: 0 })),
    notes,
    anchors,
    titleFor,
    async getChapter(i) {
      return chapters[i].html;
    },
    resolveLink(id) {
      const ch = anchors[id];
      return ch == null ? null : { ch, id: 'bk-' + id };
    },
    dispose() {
      for (const u of blobUrls.values()) URL.revokeObjectURL(u);
      blobUrls.clear();
    },
  };
}
