// «Понимающий» поиск: регистр, ё/е, апострофы и знаки препинания, чужая раскладка, опечатки.
const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./~QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?";
const RU = "ёйцукенгшщзхъфывапролджэячсмитьбю.ЁЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,";
const toRu = new Map([...EN].map((c, i) => [c, RU[i]]));
const toEn = new Map([...RU].map((c, i) => [c, EN[i]]));
toEn.set('.', '.').set(',', ',');

/** Тот же набор клавиш в другой раскладке: «ghbdtn» → «привет», «рщгыу» → «house». */
export function swapLayout(s) {
  const map = /[а-яё]/i.test(s) ? toEn : toRu;
  return [...s].map((c) => map.get(c) ?? c).join('');
}

const APOS = /['’‘ʼ`´]/;
const SKIP = /[\u0300-\u036f\u00ad\u200b-\u200d\ufeff]/; // ударения и невидимые знаки
// один знак → во что он превращается при сравнении ('' — пропускается)
function fold(c) {
  if (APOS.test(c) || SKIP.test(c)) return '';
  const l = c.toLowerCase();
  if (l === 'ё') return 'е';
  if (l >= 'à' && l <= 'ž') return l.normalize('NFD')[0];
  if (/\s/.test(l)) return ' ';
  if (/[‐-―−]/.test(l)) return '-';
  if (l === '«' || l === '»' || l === '“' || l === '”' || l === '„') return '"';
  if (l === '…') return '.';
  return l.length === 1 ? l : c;
}

/** Строка для поиска по библиотеке: только слова через пробел. */
export function norm(s) {
  let out = '';
  for (const c of String(s || '')) out += fold(c);
  return out.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// сколько опечаток простительно слову такой длины
const slack = (n) => (n < 4 ? 0 : n < 7 ? 1 : 2);

/** Есть ли в начале слова word (или во всём слове) фрагмент, отличающийся от q не более чем на max правок. */
function near(q, word, max) {
  if (word.length < q.length - max) return false;
  let prev2 = null;
  let prev = Array.from({ length: q.length + 1 }, (_, i) => i);
  for (let j = 1; j <= Math.min(word.length, q.length + max); j++) {
    const row = [j];
    for (let i = 1; i <= q.length; i++) {
      let v = Math.min(prev[i] + 1, row[i - 1] + 1, prev[i - 1] + (q[i - 1] === word[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && q[i - 1] === word[j - 2] && q[i - 2] === word[j - 1]) v = Math.min(v, prev2[i - 2] + 1); // переставленные буквы
      row.push(v);
    }
    if (row[q.length] <= max) return true; // набрано только начало слова
    prev2 = prev;
    prev = row;
  }
  return false;
}

/**
 * Готовит проверку по запросу. Результат: (текст) => 2 — точное совпадение, 1 — с опечатками, 0 — мимо.
 * Пустой запрос подходит всему.
 */
export function matcher(query) {
  const raw = String(query || '').trim();
  const variants = [...new Set([norm(raw), norm(swapLayout(raw))])].filter(Boolean);
  if (!variants.length) return () => 2;
  return (text) => {
    const hay = norm(text);
    const solid = hay.replace(/ /g, '');
    if (variants.some((v) => hay.includes(v) || (v.length > 3 && solid.includes(v.replace(/ /g, ''))))) return 2;
    const words = hay.split(' ');
    const fuzzy = variants.some((v) => v.split(' ').every((q) => words.some((w) => w.includes(q) || (slack(q.length) && near(q, w, slack(q.length))))));
    return fuzzy ? 1 : 0;
  };
}

/** Фильтр списка: если есть точные совпадения, показываем только их, иначе — похожие. */
export function smartFilter(list, query, textOf) {
  const score = matcher(query);
  const scored = list.map((x) => [x, score(textOf(x))]);
  const best = Math.max(0, ...scored.map(([, s]) => s));
  return scored.filter(([, s]) => s && s === best).map(([x]) => x);
}

/** Для поиска по тексту книги: сжатая строка и позиции её знаков в исходной (без мягких переносов). */
export function foldText(text) {
  let s = '';
  const at = [];
  let plain = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 173) continue;
    const f = fold(text[i]);
    if (f && !(f === ' ' && s.endsWith(' '))) {
      s += f;
      at.push(plain);
    }
    plain++;
  }
  at.push(plain);
  return { s, at };
}
