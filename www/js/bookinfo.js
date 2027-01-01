// Карточка книги: выбираем из первых страниц то, что нужно показать (фэндом, пейринг, метки, описание).
// Работает по строкам текста, поэтому подходит и для FB2-аннотации, и для «Preface» из EPUB, и для обычных титульных листов.

const LABELS = {
  fandom: ['фэндом', 'фандом', 'фэндомы', 'fandom', 'fandoms'],
  pairing: ['пэйринг и персонажи', 'пэйринг', 'персонажи', 'pairing', 'relationship', 'relationships', 'character', 'characters'],
  tags: ['метки', 'теги', 'tags', 'additional tags'],
  desc: ['описание', 'аннотация', 'summary', 'description'],
  rating: ['рейтинг', 'rating'],
  status: ['статус', 'status'],
  size: ['размер'],
  parts: ['кол-во частей', 'количество частей'],
  author: ['автор', 'autor', 'author'],
  booktitle: ['original book name', 'book name', 'название'],
  // подписи, которые нужно пропустить вместе с их текстом (примечания авторов и прочее)
  skip: [
    'направленность', 'беты (редакторы)', 'беты', 'гаммы', 'переводчик', 'оригинальный текст', 'посвящение',
    'публикация на других ресурсах', 'примечания', 'примечания автора', 'примечание', 'предупреждения', 'archive warning',
    'category', 'series', 'stats', 'notes', 'dedication', 'language', 'published', 'words',
  ],
};
const LABEL_KEY = new Map();
for (const [k, arr] of Object.entries(LABELS)) for (const l of arr) LABEL_KEY.set(l, k);

const NOISE = /^(?:no archive warnings apply|creator chose not to use archive warnings|fanworks|general audiences|teen and up audiences|mature|explicit|not rated|m\/m|f\/m|f\/f|gen|multi|other)$/i;

const clean = (s) => (s || '').replace(/[\u00ad\u200b]/g, '').replace(/\s+/g, ' ').trim();
const stripUrls = (s) => clean(s.replace(/\s*\(\s*https?:\/\/[^)]*\)/g, '').replace(/https?:\/\/\S+/g, ''));

/** Делит «а, б (в, г), д» по запятым вне скобок. */
export function splitList(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) {
      if (clean(cur)) out.push(clean(cur));
      cur = '';
    } else cur += ch;
  }
  if (clean(cur)) out.push(clean(cur));
  return out;
}

/** Строка вида «Фэндом: X» или «Фэндом:» → [ключ, остаток] либо null. */
function labelOf(line) {
  const m = /^\s*([^:：]{2,40}?)\s*[:：]\s*(.*)$/s.exec(line);
  if (!m) return null;
  const key = LABEL_KEY.get(m[1].toLowerCase().replace(/\s+/g, ' '));
  return key ? [key, m[2]] : null;
}

/** Разбирает строки с подписями. Возвращает { fandom: [..строки], … } и признак «подписи найдены». */
export function parseLabeled(lines) {
  const f = {};
  let cur = null;
  let found = 0;
  for (const raw of lines) {
    const line = clean(raw);
    if (!line) continue;
    const lb = labelOf(line);
    if (lb) {
      cur = lb[0];
      found++;
      if (lb[1].trim()) (f[cur] ||= []).push(lb[1].trim());
      continue;
    }
    if (cur && cur !== 'skip') (f[cur] ||= []).push(line);
    if (cur === null) continue;
  }
  return { fields: f, found };
}

function fromFields(f) {
  const info = {};
  const join = (k) => (f[k] || []).map(stripUrls).filter(Boolean);
  const fandom = splitList(join('fandom').join(', ')).filter((x) => !NOISE.test(x));
  if (fandom.length) info.fandom = fandom.map((x) => x.replace(/\(кроссовер\)/i, '').trim()).filter(Boolean);
  const pairing = join('pairing').join(', ');
  if (pairing) info.pairing = pairing;
  const tags = splitList(join('tags').join(', ')).filter((x) => !NOISE.test(x));
  if (tags.length) info.tags = tags.slice(0, 60);
  const desc = join('desc').join('\n');
  if (desc) info.desc = desc;
  const rating = join('rating')[0];
  if (rating) info.rating = rating;
  const status = join('status')[0];
  if (status) info.status = status;
  const size = join('size')[0];
  if (size) info.size = size.replace(/\s*страниц\S*/i, ' стр.').trim();
  const parts = join('parts')[0];
  if (parts) info.parts = parts;
  const author = join('author')[0];
  if (author) info.author = author;
  const bt = join('booktitle')[0];
  if (bt) info.booktitle = bt;
  return info;
}

const CHAPTER_RE = /^(?:глава|chapter|часть|part|пролог|prologue|epilogue|эпилог)\b/i;

/**
 * Если подписей нет — пробуем вступление: абзацы до первой главы считаем описанием,
 * если их немного и они достаточно длинные.
 */
function leadDescription(lines) {
  const cut = lines.findIndex((l, i) => i > 0 && CHAPTER_RE.test(clean(l)) && clean(l).length < 60);
  if (cut < 0) return '';
  const head = lines.slice(0, cut).map(clean).filter(Boolean);
  const idx = head.findIndex((l) => l.length > 70);
  if (idx < 0) return '';
  const paras = head.slice(idx).filter((l) => l.length > 25);
  const text = paras.join('\n');
  if (paras.length < 2 || paras.length > 12 || text.length < 150 || text.length > 2400) return '';
  return text;
}

/** Титульный лист без подписей: «НАЗВАНИЕ / Автор» (когда в метаданных стоит «Unknown»). */
function titlePage(lines) {
  const L = lines.map(clean).filter(Boolean).slice(0, 14);
  const cyr = (s) => /[А-Яа-яЁё]/.test(s);
  const i = L.findIndex((l) => cyr(l) && l.length <= 60 && l.length >= 2 && !/^[«"“]/.test(l) && !/https?:/.test(l));
  if (i < 0) return {};
  let title = L[i];
  if (title === title.toUpperCase()) title = title.charAt(0) + title.slice(1).toLowerCase();
  const next = L[i + 1];
  const author = next && cyr(next) && next.length <= 40 && !/[.!?:]$/.test(next) && next.split(' ').length <= 4 ? next : '';
  return { title, author };
}

/**
 * @param {string[]} annotation строки аннотации/Preface (может быть пусто)
 * @param {string[]} lead       первые абзацы текста книги
 * @param {{title?:string, author?:string}} meta
 * Возвращает поля карточки; title/author — только как подсказка, если в метаданных их нет.
 */
export function buildInfo(annotation, lead, meta = {}) {
  let info = {};
  const a = parseLabeled(annotation);
  if (a.found >= 2) info = fromFields(a.fields);
  else if (annotation.length) {
    const t = annotation.map(clean).filter(Boolean).join('\n');
    if (t) info.desc = stripUrls(t);
  }
  delete info.author;
  delete info.booktitle; // автор книги берётся из её метаданных
  if (!info.desc && !info.fandom) {
    // титульные листы без аннотации: «AUTOR: …», «Fandom: …» в начале текста
    const l = parseLabeled(lead.slice(0, 40));
    if (l.found >= 1) {
      const f = fromFields(l.fields);
      if (f.author && !meta.author) info.authorHint = f.author;
      if (f.booktitle && !meta.title) info.titleHint = f.booktitle;
      delete f.author;
      delete f.booktitle;
      for (const [k, v] of Object.entries(f)) if (!(k in info)) info[k] = v;
    }
  }
  if (!info.desc) {
    const d = leadDescription(lead.slice(0, 60));
    if (d) info.desc = d;
  }
  if (!meta.title || /^(unknown|без названия|безымянн)/i.test(meta.title)) {
    const t = titlePage(lead);
    if (t.title) info.titleHint = t.title;
    if (t.author) info.authorHint = t.author; // метаданным «Unknown» верить нельзя — автор тоже оттуда
  }
  return info;
}

/** Достаёт строки из элемента (FB2/XHTML) — по одному на абзац. */
export function linesOf(el, limit = 120) {
  const out = [];
  const BLOCK = new Set(['p', 'v', 'subtitle', 'text-author', 'h1', 'h2', 'h3', 'h4', 'li', 'td', 'th', 'div', 'title', 'br', 'dt', 'dd', 'blockquote', 'dl', 'ul', 'ol', 'table', 'tbody', 'tr', 'section', 'article', 'h5', 'h6']);
  const walk = (n) => {
    if (out.length >= limit) return;
    const kids = [...n.children];
    if (n.localName && BLOCK.has(n.localName.toLowerCase()) && !kids.some((k) => BLOCK.has(k.localName.toLowerCase()) && k.localName !== 'br')) {
      const t = clean(n.textContent);
      if (t) out.push(t);
      return;
    }
    if (!kids.length) {
      const t = clean(n.textContent);
      if (t) out.push(t);
      return;
    }
    for (const k of kids) walk(k);
  };
  walk(el);
  return out;
}

export const hasInfo = (i) => !!i && !!(i.desc || i.fandom?.length || i.tags?.length || i.pairing);

/** Быстрый разбор начала FB2 (первые сотни КБ) — без построения DOM всей книги. */
const GENRES = {
  sf: 'фантастика', sf_fantasy: 'фэнтези', sf_history: 'альтернативная история', sf_action: 'боевая фантастика',
  sf_social: 'социальная фантастика', sf_horror: 'ужасы', sf_humor: 'юмористическая фантастика', sf_space: 'космическая фантастика',
  popadanec: 'попаданцы', popadantsy: 'попаданцы', city_fantasy: 'городское фэнтези', love_sf: 'любовная фантастика',
  detective: 'детектив', det_classic: 'классический детектив', thriller: 'триллер', adventure: 'приключения',
  love: 'любовный роман', love_contemporary: 'современный любовный роман', love_history: 'исторический любовный роман',
  prose_classic: 'классика', prose_contemporary: 'современная проза', prose_history: 'историческая проза',
  poetry: 'поэзия', dramaturgy: 'драматургия', child_tale: 'сказки', children: 'детская литература',
  sci_history: 'история', sci_psychology: 'психология', nonf_biography: 'биографии', humor: 'юмор', fanfiction: 'фанфик',
};

/** Год, жанры и серия из метаданных FB2 — для карточки в «Полке». */
export function fb2Meta(xml) {
  const ti = (/<title-info[^>]*>([\s\S]*?)<\/title-info>/i.exec(xml) || [])[1] || '';
  const meta = {};
  const date = /<date([^>]*)>([^<]*)<\/date>|<date([^>]*)\/>/i.exec(ti);
  const year = date && ((date[2] || '').match(/(1[5-9]|20)\d\d/) || (date[1] || date[3] || '').match(/(1[5-9]|20)\d\d/));
  if (year) meta.year = year[0];
  const genres = [...ti.matchAll(/<genre[^>]*>([^<]+)<\/genre>/gi)].map((m) => m[1].trim()).map((g) => GENRES[g.toLowerCase()] || (/[а-яё]/i.test(g) ? g : '')).filter(Boolean);
  if (genres.length) meta.genres = [...new Set(genres)];
  const seq = /<sequence[^>]*\bname="([^"]+)"/i.exec(ti);
  if (seq) meta.series = seq[1];
  return meta;
}

export function quickFb2Info(xml) {
  const tag = (s, t) => (new RegExp('<' + t + '[^>]*>([\\s\\S]*?)</' + t + '>', 'i').exec(s) || [])[1] || '';
  const text = (s) => clean(s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
  const desc = tag(xml, 'description');
  const ti = tag(desc, 'title-info');
  const title = text(tag(ti, 'book-title'));
  const au = tag(ti, 'author');
  const author = [tag(au, 'first-name'), tag(au, 'middle-name'), tag(au, 'last-name')].map(text).filter(Boolean).join(' ') || text(tag(au, 'nickname'));
  const ann = tag(ti, 'annotation');
  const para = (s) => (s.match(/<p[\s>][\s\S]*?<\/p>|<v[\s>][\s\S]*?<\/v>/gi) || []).map(text).filter(Boolean);
  const annotation = ann ? para(ann) : [];
  const bi = xml.search(/<body[\s>]/i);
  const lead = bi >= 0 ? para(xml.slice(bi, bi + 60000)).slice(0, 80) : [];
  const info = buildInfo(annotation, lead, { title, author });
  return { info, title, author };
}
