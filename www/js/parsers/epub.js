// Разбор EPUB: container.xml → OPF → spine; оглавление из nav или NCX.
import { buildInfo, linesOf } from '../bookinfo.js';
import { decodeText, dirName, joinPath, safeDecodeURI, stripExt } from '../util.js';
import { parseHtmlDoc, sanitizeTree } from './html.js';

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

const byLocal = (root, name) => [...root.getElementsByTagNameNS('*', name)];
const textOf = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');

function parseXml(text, what) {
  const d = new DOMParser().parseFromString(text.replace(/^﻿/, ''), 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error(`EPUB повреждён: не читается ${what}`);
  return d;
}

function splitHref(href) {
  const i = href.indexOf('#');
  return i < 0 ? [href, ''] : [href.slice(0, i), href.slice(i + 1)];
}

export async function parseEPUB(zip, fileName = '') {
  const containerEntry = zip.find('META-INF/container.xml');
  if (!containerEntry) throw new Error('Это не EPUB: нет META-INF/container.xml');
  const container = parseXml(decodeText(await zip.read(containerEntry)), 'container.xml');
  const rootPath = byLocal(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!rootPath) throw new Error('EPUB: не найден файл описания (OPF)');
  const opf = parseXml(decodeText(await zip.read(rootPath)), 'OPF');
  const opfDir = dirName(rootPath);

  // --- метаданные ----------------------------------------------------------------
  const title = textOf(byLocal(opf, 'title')[0]) || stripExt(fileName);
  let author = byLocal(opf, 'creator').map(textOf).filter(Boolean).join(', ');
  const lang = textOf(byLocal(opf, 'language')[0]) || 'ru';

  // --- manifest / spine ---------------------------------------------------------
  const manifest = new Map();
  for (const it of byLocal(opf, 'item')) {
    const href = it.getAttribute('href');
    if (!href) continue;
    manifest.set(it.getAttribute('id'), {
      id: it.getAttribute('id'),
      path: joinPath(opfDir, safeDecodeURI(splitHref(href)[0])),
      type: it.getAttribute('media-type') || '',
      props: it.getAttribute('properties') || '',
    });
  }
  const spineEl = byLocal(opf, 'spine')[0];
  const spineItems = byLocal(opf, 'itemref')
    .map((r) => manifest.get(r.getAttribute('idref')))
    .filter((m) => m && /x?html|xml/.test(m.type) && !/ncx/.test(m.type));
  if (!spineItems.length) throw new Error('EPUB: пустой список глав');

  const pathToCh = new Map();
  const chapters = spineItems.map((m, i) => {
    pathToCh.set(m.path, i);
    pathToCh.set(m.path.toLowerCase(), i);
    const entry = zip.find(m.path);
    return { path: m.path, title: '', len: Math.max(1, entry?.usize || 1) };
  });
  const chOfPath = (p) => pathToCh.get(p) ?? pathToCh.get(p.toLowerCase());

  // --- картинки (по требованию, с кэшем) ---------------------------------------
  const blobUrls = new Map();
  async function imageUrl(path) {
    if (blobUrls.has(path)) return blobUrls.get(path);
    const entry = zip.find(path);
    if (!entry) return null;
    try {
      const data = await zip.read(entry);
      const ext = (path.match(/\.(\w+)$/) || [, ''])[1].toLowerCase();
      const mi = [...manifest.values()].find((m) => m.path === path);
      const type = mi?.type && mi.type.startsWith('image/') ? mi.type : MIME[ext] || 'application/octet-stream';
      const url = URL.createObjectURL(new Blob([data], { type }));
      blobUrls.set(path, url);
      return url;
    } catch {
      return null;
    }
  }

  // --- обложка -------------------------------------------------------------------
  let coverUrl = null;
  try {
    const metaCover = byLocal(opf, 'meta').find((m) => m.getAttribute('name') === 'cover');
    const item =
      [...manifest.values()].find((m) => m.props.split(/\s+/).includes('cover-image')) ||
      (metaCover && manifest.get(metaCover.getAttribute('content')));
    if (item) coverUrl = await imageUrl(item.path);
  } catch {
    /* без обложки */
  }

  // --- оглавление ----------------------------------------------------------------
  const toc = [];
  function addTocEntry(label, href, base, level) {
    if (!href) return;
    const [p, frag] = splitHref(href);
    const path = p ? joinPath(base, safeDecodeURI(p)) : null;
    const ch = path != null ? chOfPath(path) : undefined;
    if (ch == null || !label) return;
    toc.push({ title: label, ch, id: frag ? `c${ch}_${safeDecodeURI(frag)}` : '', level });
  }
  try {
    const navItem = [...manifest.values()].find((m) => m.props.split(/\s+/).includes('nav'));
    if (navItem && zip.find(navItem.path)) {
      const { doc } = parseHtmlDoc(decodeText(await zip.read(navItem.path)), true);
      const navs = [...doc.getElementsByTagName('nav')];
      const nav =
        navs.find((n) => [...n.attributes].some((a) => a.localName === 'type' && /toc/.test(a.value))) || navs[0];
      const walk = (ol, level) => {
        for (const li of ol.children) {
          if (li.localName !== 'li') continue;
          const a = [...li.children].find((c) => c.localName === 'a');
          const span = [...li.children].find((c) => c.localName === 'span');
          if (a) addTocEntry(textOf(a), a.getAttribute('href'), dirName(navItem.path), level);
          else if (span) toc.push({ title: textOf(span), ch: toc.at(-1)?.ch ?? 0, id: '', level });
          const sub = [...li.children].find((c) => c.localName === 'ol');
          if (sub) walk(sub, level + 1);
        }
      };
      const ol = nav && [...nav.children].find((c) => c.localName === 'ol');
      if (ol) walk(ol, 0);
    }
    if (!toc.length) {
      const ncxId = spineEl?.getAttribute('toc');
      const ncx =
        (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
      if (ncx && zip.find(ncx.path)) {
        const d = parseXml(decodeText(await zip.read(ncx.path)), 'NCX');
        const walk = (parent, level) => {
          for (const np of parent.children) {
            if (np.localName !== 'navPoint') continue;
            const label = textOf(byLocal(np, 'text')[0]);
            const content = [...np.children].find((c) => c.localName === 'content');
            addTocEntry(label, content?.getAttribute('src'), dirName(ncx.path), level);
            walk(np, level + 1);
          }
        };
        const map = byLocal(d, 'navMap')[0];
        if (map) walk(map, 0);
      }
    }
  } catch {
    /* оглавление необязательно */
  }
  if (!toc.length) chapters.forEach((c, i) => toc.push({ title: `Часть ${i + 1}`, ch: i, id: '', level: 0 }));
  for (const t of toc) if (!t.id && !chapters[t.ch].title) chapters[t.ch].title = t.title;

  // --- загрузка главы -----------------------------------------------------------------
  const cache = new Map();
  async function loadChapter(i) {
    if (cache.has(i)) return cache.get(i);
    const ch = chapters[i];
    const text = decodeText(await zip.read(ch.path));
    const { doc, xml } = parseHtmlDoc(text, true);
    const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
    const baseDir = dirName(ch.path);
    sanitizeTree(body);

    // SVG-обёртки обложек → обычные картинки
    for (const svg of [...body.getElementsByTagName('svg')]) {
      const image = [...svg.getElementsByTagName('image')][0];
      if (image) {
        const href = [...image.attributes].find((a) => a.localName === 'href')?.value || '';
        const img = doc.createElementNS('http://www.w3.org/1999/xhtml', 'img');
        img.setAttribute('src', href);
        img.setAttribute('alt', '');
        svg.replaceWith(img);
      } else svg.remove();
    }

    // Картинки
    await Promise.all(
      [...body.getElementsByTagName('img')].map(async (img) => {
        const src = img.getAttribute('src') || '';
        if (/^data:image\//i.test(src)) return;
        const url = /^[a-z]+:/i.test(src) ? null : await imageUrl(joinPath(baseDir, safeDecodeURI(splitHref(src)[0])));
        if (url) img.setAttribute('src', url);
        else img.remove();
      }),
    );

    // Идентификаторы и ссылки
    for (const n of [...body.querySelectorAll('[id],[name]')]) {
      const id = n.getAttribute('id') || n.getAttribute('name');
      if (id) n.setAttribute('id', `c${i}_${id}`);
      n.removeAttribute('name');
    }
    for (const a of [...body.getElementsByTagName('a')]) {
      const href = a.getAttribute('href');
      if (href == null) continue;
      if (/^(https?:|mailto:)/i.test(href)) {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        continue;
      }
      const [p, frag] = splitHref(href);
      const target = p ? chOfPath(joinPath(baseDir, safeDecodeURI(p))) : i;
      if (target == null || /^[a-z]+:/i.test(p)) {
        a.removeAttribute('href');
        continue;
      }
      a.setAttribute('href', '#');
      a.setAttribute('data-ch', String(target));
      if (frag) a.setAttribute('data-id', `c${target}_${safeDecodeURI(frag)}`);
      if (a.getAttribute('data-noteref')) a.classList.add('note');
    }

    let html;
    if (xml) {
      const ser = new XMLSerializer();
      html = [...body.childNodes].map((n) => ser.serializeToString(n)).join('');
      html = html.replace(/\sxmlns(:\w+)?="[^"]*"/g, '');
    } else html = body.innerHTML;
    cache.set(i, html);
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    return html;
  }

  // --- карточка книги: из Preface (AO3 и т. п.), описания в OPF и первых страниц -------------
  let info = {};
  try {
    const lines = [];
    for (let i = 0; i < Math.min(3, chapters.length); i++) {
      const h = await loadChapter(i);
      const d = new DOMParser().parseFromString('<body>' + h + '</body>', 'text/html');
      lines.push(...linesOf(d.body, 80));
    }
    const odesc = byLocal(opf, 'description').map(textOf).filter(Boolean)[0];
    const odoc = odesc ? new DOMParser().parseFromString(odesc, 'text/html') : null;
    const olines = odoc ? linesOf(odoc.body, 40) : [];
    info = buildInfo(lines, [], { title, author });
    // AO3: «Summary» лежит отдельным блоком; если описания нет — берём из OPF
    if (!info.desc) {
      const si = lines.findIndex((l) => /^summary$/i.test(l));
      if (si >= 0) {
        const acc = [];
        for (const l of lines.slice(si + 1)) {
          if (/^(notes|see the end|chapter \d)/i.test(l)) break;
          acc.push(l);
        }
        if (acc.length) info.desc = acc.join('\n');
      }
    }
    if (!info.desc && olines.length) info.desc = olines.join('\n');
    if (info.authorHint && !author) author = info.authorHint;
    const year = (byLocal(opf, 'date').map(textOf)[0] || '').match(/^\s*(\d{4})/);
    if (year) info.year = year[1];
    const subjects = byLocal(opf, 'subject').map(textOf).filter(Boolean).slice(0, 12);
    if (subjects.length) info.genres = subjects;
  } catch {
    info = {};
  }

  const titleFor = (i) => {
    let best = null;
    for (const t of toc) if (t.ch <= i) best = t;
    return best?.title || chapters[i]?.title || title;
  };

  return {
    format: 'epub',
    title,
    author,
    info,
    lang,
    cover: coverUrl,
    chapters: chapters.map((c) => ({ title: c.title, len: c.len })),
    toc,
    notes: {},
    titleFor,
    getChapter: loadChapter,
    resolveLink: () => null,
    dispose() {
      for (const u of blobUrls.values()) URL.revokeObjectURL(u);
      blobUrls.clear();
      cache.clear();
    },
  };
}
