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
    if (st.lh > 0) own.push(`line-height:${st.lh}`);
    if (st.align) text.push(`text-align:${st.align}`);
    if (st.indent >= 0) text.push(`text-indent:${st.indent}em`);
    const decl = [...own, ...text];
    if (decl.length) out.push(`${def.sel.join(',')}{${decl.join(';')}}`);
    if (def.inner && text.length) out.push(`${def.inner.join(',')}{${text.join(';')}}`);
  }
  return out.join('\n');
}
