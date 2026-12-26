// Переносы слов своими силами. Системный `hyphens:auto` нужен словарь; в WebView на многих телефонах его нет.
// Если системные переносы не работают, расставляем мягкие переносы (U+00AD) сами.
// Смещения в тексте (закладки, выделения) считаются без этих символов — см. util.js (plainLen, rawIndex).

let native = null;
/** Умеет ли браузер переносить слова сам (проверка на длинном русском слове в узкой колонке). */
export function nativeHyphens() {
  if (native !== null) return native;
  if (globalThis.__forceShy) return (native = false); // для проверки
  try {
    const d = document.createElement('div');
    d.lang = 'ru';
    d.style.cssText =
      'position:absolute;left:-9999px;top:0;width:60px;font:16px serif;hyphens:auto;-webkit-hyphens:auto;overflow-wrap:normal;word-wrap:normal;word-break:normal;visibility:hidden';
    d.textContent = 'достопримечательность';
    document.body.append(d);
    native = d.scrollWidth <= 62;
    d.remove();
  } catch {
    native = true;
  }
  return native;
}

const SHY = '\u00ad';
const RU_V = 'аеёиоуыэюяАЕЁИОУЫЭЮЯ';
const RU_SIGN = 'ъьйЪЬЙ';
const EN_V = 'aeiouyAEIOUY';
const isRu = (c) => /[а-яёА-ЯЁ]/.test(c);

function breaksRu(w) {
  const n = w.length;
  const vow = [];
  for (let i = 0; i < n; i++) if (RU_V.includes(w[i])) vow.push(i);
  const out = new Set();
  for (let k = 0; k + 1 < vow.length; k++) {
    const a = vow[k];
    const b = vow[k + 1];
    const c = b - a - 1; // согласных между гласными
    let pos;
    if (c === 0) pos = b; // а-у
    else if (c === 1) pos = RU_SIGN.includes(w[a + 1]) ? a + 2 : a + 1;
    else {
      // первый согласный остаётся слева; й/ь/ъ тянутся к предыдущей букве
      pos = a + 2;
      if (RU_SIGN.includes(w[pos]) ) pos++;
    }
    if (pos > a && pos < b + 1 && !RU_SIGN.includes(w[pos] || '')) out.add(pos);
  }
  return [...out].filter((p) => p >= 2 && n - p >= 3).sort((x, y) => x - y);
}

const EN_SUFFIX = /(ing|tion|sion|ment|ness|able|ible|ful|less|ious|ical|ally|ence|ance)$/i;
function breaksEn(w) {
  const n = w.length;
  const lw = w.toLowerCase();
  const out = new Set();
  const isV = (i) => EN_V.includes(w[i]);
  // только надёжные места: двойные согласные (bet-ter) и суффиксы; остальное лучше не трогать
  for (let i = 3; i <= n - 3; i++) if (w[i - 1] === w[i] && !isV(i) && isV(i - 2)) out.add(i);
  const m = EN_SUFFIX.exec(lw);
  if (m && n - m[1].length >= 3 && m[1].length >= 3) out.add(n - m[1].length);
  return [...out].filter((p) => p >= 3 && n - p >= 3).sort((x, y) => x - y);
}

function hyphenateWord(w) {
  const ru = isRu(w[0]);
  if (w.length < (ru ? 5 : 7)) return w;
  const pts = ru ? breaksRu(w) : breaksEn(w);
  if (!pts.length) return w;
  let out = '';
  let last = 0;
  for (const p of pts) {
    out += w.slice(last, p) + SHY;
    last = p;
  }
  return out + w.slice(last);
}

const WORD = /[а-яёА-ЯЁ]{5,}|[a-zA-Z]{7,}/g;
const SKIP = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'CODE', 'SCRIPT', 'STYLE', 'TEXTAREA']);

/** Расставляет мягкие переносы в тексте под root (кроме заголовков, кода и ссылок-адресов). */
export function hyphenateTree(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (!n.nodeValue || n.nodeValue.length < 5 || n.nodeValue.includes(SHY)) return NodeFilter.FILTER_REJECT;
      for (let p = n.parentElement; p && p !== root; p = p.parentElement) {
        if (SKIP.has(p.tagName) || (p.tagName === 'A' && p.classList.contains('ext'))) return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (w.nextNode()) nodes.push(w.currentNode);
  for (const n of nodes) n.nodeValue = n.nodeValue.replace(WORD, hyphenateWord);
}
