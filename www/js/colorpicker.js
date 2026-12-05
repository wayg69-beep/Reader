// Свой выбор цвета: квадрат насыщенности/яркости, ползунок оттенка, ввод кода и палитра.
// Положение ползунков запоминается, поэтому при повторном открытии они стоят там же, где были.
import { el } from './util.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function hexToRgb(hex) {
  let h = String(hex || '').trim().replace(/^#/, '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}
export function hsvToRgb(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
const hsvHex = ({ h, s, v }) => rgbToHex(...hsvToRgb(h, s, v));

export const PALETTE = [
  '#000000', '#1f1d1a', '#3b2f1e', '#555555', '#8a8a8a', '#cfcfcf', '#ffffff',
  '#b3261e', '#e8590c', '#f2b01e', '#2f9e44', '#12a594', '#1c7ed6', '#5f3dc4', '#c2255c',
  '#7fb2ff', '#7fd6c2', '#ff9d5c', '#f1dfbd', '#dcebe3', '#2b2f36', '#141b2d',
];

// запоминаем ползунки по ключу поля, пока значение не изменили снаружи
const memory = new Map();

/**
 * @param {object} o
 *  label — подпись; value — '#rrggbb' или '' (авто); optional — можно сбросить в «авто»;
 *  fallback — цвет, с которого начинается выбор для «авто»; memKey — ключ для запоминания ползунков;
 *  onChange(hex) — на каждое изменение; onReset() — сброс в «авто»
 */
export function colorField({ label, value, optional, fallback = '#808080', memKey, onChange, onReset }) {
  const auto = optional && !value;
  let hex = hexToRgb(value) ? value.toLowerCase() : '';
  const mem = memory.get(memKey);
  let hsv;
  if (mem && mem.hex === (hex || fallback.toLowerCase())) hsv = { ...mem.hsv };
  else {
    const rgb = hexToRgb(hex || fallback) || [128, 128, 128];
    hsv = rgbToHsv(...rgb);
  }

  const swatch = el('span', { class: 'cf-sw' });
  const code = el('span', { class: 'cf-code' });
  const head = el(
    'button',
    { class: 'cf-head', type: 'button', 'aria-expanded': 'false' },
    el('span', { class: 'cf-label', text: label }),
    code,
    swatch,
  );
  const root = el('div', { class: 'cf' }, head);

  let built = null;
  const paint = (fromInput) => {
    const cur = hsvHex(hsv);
    swatch.style.background = hex || 'transparent';
    swatch.classList.toggle('auto', !hex);
    code.textContent = hex ? hex.toUpperCase() : 'авто';
    if (built) {
      built.sv.style.setProperty('--hue', hsv.h);
      built.thumb.style.left = hsv.s * 100 + '%';
      built.thumb.style.top = (1 - hsv.v) * 100 + '%';
      built.thumb.style.background = cur;
      built.hue.value = hsv.h;
      built.hue.style.setProperty('--thumb', `hsl(${hsv.h} 100% 50%)`);
      if (!fromInput) built.input.value = cur.toUpperCase();
      built.input.classList.remove('bad');
      built.palette.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === cur));
    }
  };
  const apply = (fromInput) => {
    hex = hsvHex(hsv);
    memory.set(memKey, { hex, hsv: { ...hsv } });
    paint(fromInput);
    onChange?.(hex);
  };

  function build() {
    const sv = el('div', { class: 'cf-sv' });
    const thumb = el('i', { class: 'cf-thumb' });
    sv.append(thumb);
    const pick = (e) => {
      const r = sv.getBoundingClientRect();
      hsv.s = clamp((e.clientX - r.left) / r.width, 0, 1);
      hsv.v = 1 - clamp((e.clientY - r.top) / r.height, 0, 1);
      apply();
    };
    sv.addEventListener('pointerdown', (e) => {
      sv.setPointerCapture(e.pointerId);
      pick(e);
    });
    sv.addEventListener('pointermove', (e) => {
      if (sv.hasPointerCapture(e.pointerId)) pick(e);
    });
    const hue = el('input', { type: 'range', min: 0, max: 360, step: 1, class: 'hue', 'aria-label': 'Оттенок' });
    hue.addEventListener('input', () => {
      hsv.h = Number(hue.value);
      apply();
    });
    const input = el('input', { class: 'cf-hex', spellcheck: 'false', autocapitalize: 'off', maxlength: 7, 'aria-label': 'Код цвета' });
    input.addEventListener('input', () => {
      const v = input.value.startsWith('#') ? input.value : '#' + input.value;
      const rgb = hexToRgb(v);
      input.classList.toggle('bad', !rgb);
      if (!rgb) return;
      const next = rgbToHsv(...rgb);
      // у серых цветов оттенок не определён — оставляем прежний, чтобы ползунок не прыгал
      hsv = { h: next.s > 0.02 && next.v > 0.02 ? next.h : hsv.h, s: next.s, v: next.v };
      apply(true);
    });
    const buttons = [];
    if (optional) {
      buttons.push(
        el('button', { class: 'mini-btn', type: 'button', onclick: () => {
          hex = '';
          memory.delete(memKey);
          paint();
          onReset?.();
        } }, 'Авто'),
      );
    }
    const actions = el('div', { class: 'cf-actions' },
      el('button', { class: 'mini-btn', type: 'button', onclick: () => {
        // отмена: возвращаем значение, которое было при открытии редактора
        hex = startHex;
        const rgb = hexToRgb(hex || fallback) || [128, 128, 128];
        const n = rgbToHsv(...rgb);
        hsv = { h: n.s > 0.02 && n.v > 0.02 ? n.h : hsv.h, s: n.s, v: n.v };
        if (hex) memory.set(memKey, { hex, hsv: { ...hsv } });
        else memory.delete(memKey);
        paint();
        if (hex) onChange?.(hex);
        else onReset?.();
        collapse();
      } }, 'Отмена'),
      el('button', { class: 'mini-btn primary', type: 'button', onclick: () => collapse() }, 'Готово'),
    );
    const palette = el('div', { class: 'cf-palette' });
    for (const c of PALETTE) {
      palette.append(el('button', { type: 'button', class: 'cf-chip', 'data-c': c, style: `background:${c}`, 'aria-label': c, onclick: () => {
        const rgb = hexToRgb(c);
        const n = rgbToHsv(...rgb);
        hsv = { h: n.s > 0.02 && n.v > 0.02 ? n.h : hsv.h, s: n.s, v: n.v };
        apply();
      } }));
    }
    const ed = el('div', { class: 'cf-editor' }, sv, hue, el('div', { class: 'cf-line' }, input, ...buttons), palette, actions);
    built = { sv, thumb, hue, input, palette, ed };
    root.append(ed);
    paint();
  }

  let startHex = hex;
  function collapse() {
    built?.ed.classList.remove('open');
    head.setAttribute('aria-expanded', 'false');
    root.classList.remove('open');
  }
  head.addEventListener('click', () => {
    if (!built) build();
    const open = !built.ed.classList.contains('open');
    if (open) startHex = hex;
    built.ed.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
    root.classList.toggle('open', open);
    if (open) paint();
  });
  paint();
  return root;
}
