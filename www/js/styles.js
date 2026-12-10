// Генерация CSS для стилей элементов (заголовки, эпиграфы, стихи…) из настроек профиля.
import { STYLE_DEFS } from './settings.js';

const yesNo = (v, on, off) => (v === 'yes' ? on : v === 'no' ? off : null);

export function buildStyleCss(styles, s) {
  const out = [];
  for (const def of STYLE_DEFS) {
    const st = { ...def.def, ...(styles?.[def.id] || {}) };
    const color = st.color || (def.id === 'title' ? s.colorHeading : '');
    const own = [];
    const text = [];
    if (st.size > 0) own.push(`font-size:${st.size / 100}em`);
    if (st.font) own.push(`font-family:${st.font}`);
    if (color) own.push(`color:${color}`);
    const b = yesNo(st.bold, 'font-weight:700', 'font-weight:400');
    if (b) own.push(b);
    const i = yesNo(st.italic, 'font-style:italic', 'font-style:normal');
    if (i) own.push(i);
    if (st.spacing) own.push(`letter-spacing:${st.spacing}em`);
    if (st.left > 0) own.push(`margin-left:${st.left}em`);
    if (st.right > 0) own.push(`margin-right:${st.right}em`);
    // у заголовка высота строки — целое число пикселей: позиция текста не дробная и совпадает со снимком анимации
    if (st.lh > 0) own.push(def.id === 'title' ? `line-height:round(calc(${st.lh} * 1em), 1px)` : `line-height:${st.lh}`);
    if (st.outline > 0) own.push(`-webkit-text-stroke:${st.outline * 2}px ${st.outlineColor || s.colorBg}`, 'paint-order:stroke fill');
    if (st.shadow > 0) own.push(`text-shadow:${Math.max(1, st.shadow / 3)}px ${Math.max(1, st.shadow / 3)}px ${st.shadow}px ${st.shadowColor || 'rgba(0,0,0,.55)'}`);
    if (st.align) text.push(`text-align:${st.align}`);
    if (st.indent >= 0) text.push(`text-indent:${st.indent}em`);
    const decl = [...own, ...text];
    if (decl.length) out.push(`${def.sel.join(',')}{${decl.join(';')}}`);
    if (def.inner && text.length) out.push(`${def.inner.join(',')}{${text.join(';')}}`);
  }
  const mix = (c, n) => `color-mix(in srgb, ${c} ${n}%, transparent)`;
  out.push(`#reader ::selection{background:${mix(s.colorSelection || '#7fb2ff', 60)};color:inherit}`);
  out.push(`::highlight(hits){background-color:${mix(s.colorFound || '#7fd6c2', 60)}}`);
  out.push(`::highlight(found){background-color:${mix(s.colorFoundCur || '#ff9d5c', 90)}}`);
  return out.join('\n');
}
