// Экран «Оформление»: тема, цвета, снег.
import { el } from './util.js';
import { cfg } from './config.js';
import { PRESETS, LOOK_DEFAULTS, accentOf } from './appearance.js';

export function lookPage(ctx, commit, rerender) {
  const root = el('div', { class: 'look' });
  const set = (k, v) => cfg.set(k, v);
  const icon = (id) => ctx.iconEl(id);

  // тема
  const modes = [['auto', 'Как в системе', 'i-auto'], ['light', 'Светлая', 'i-sun'], ['dark', 'Тёмная', 'i-moon']];
  const seg = el('div', { class: 'seg look-modes', role: 'group', 'aria-label': 'Тема' },
    modes.map(([v, t, ic]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(cfg.get('uiTheme') === v), onclick: () => { set('uiTheme', v); commit(); rerender(); } }, icon(ic), el('span', { text: t }));
      return b;
    }));

  // пресеты
  const pres = el('div', { class: 'look-presets' }, PRESETS.map((p) => {
    const b = el('button', {
      type: 'button', class: 'look-sw', 'aria-label': p.name, 'aria-pressed': String(cfg.get('uiPreset') === p.id),
      onclick: () => { set('uiHue1', p.h1); set('uiLit1', p.l1); set('uiHue2', p.h2); set('uiLit2', p.l2); set('uiPreset', p.id); commit(); rerender(); },
    }, el('i', { style: `background:linear-gradient(135deg,${accentOf(p.h1, p.l1)},${accentOf(p.h2, p.l2)})` }), el('small', { text: p.name }));
    return b;
  }));

  // слайдеры цвета
  function slider(label, key, min, max, track, hueKey) {
    const input = el('input', { type: 'range', min, max, step: 1, value: cfg.get(key), 'aria-label': label });
    const fill = () => input.style.setProperty('--p', ((input.value - min) / (max - min)) * 100 + '%');
    fill();
    input.style.setProperty('--trk', typeof track === 'function' ? track() : track);
    input.addEventListener('input', () => {
      fill(); set(key, +input.value); set('uiPreset', 'custom'); commit();
      pres.querySelectorAll('.look-sw').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      root.querySelectorAll('input[data-lit]').forEach((i) => i.style.setProperty('--trk', litTrack(i.dataset.lit)));
    });
    return input;
  }
  const litTrack = (n) => { const h = cfg.get('uiHue' + n); return `linear-gradient(90deg,hsl(${h} 88% 22%),hsl(${h} 88% 52%),hsl(${h} 88% 82%))`; };
  const HUE = 'linear-gradient(90deg,#f33,#fa3,#ee3,#3d6,#3cd,#38f,#93f,#f3c,#f33)';
  function colorBlock(n, title) {
    const h = slider('Оттенок', 'uiHue' + n, 0, 360, HUE);
    const l = slider('Яркость', 'uiLit' + n, 30, 82, litTrack(n));
    l.dataset.lit = n;
    return el('div', { class: 'look-card' },
      el('div', { class: 'look-head' }, el('b', { text: title }), el('i', { class: 'dot', style: `background:${accentOf(cfg.get('uiHue' + n), cfg.get('uiLit' + n))}` })),
      el('label', { class: 'look-lab' }, 'Оттенок'), h,
      el('label', { class: 'look-lab' }, 'Яркость'), l);
  }
  const sw = (label, hint, key) => {
    const input = el('input', { type: 'checkbox', role: 'switch', checked: !!cfg.get(key), 'aria-label': label });
    input.addEventListener('change', () => { set(key, input.checked); commit(); });
    return el('div', { class: 'set-row' }, el('label', {}, el('b', { text: label }), el('small', { text: hint })), el('span', { class: 'switch' }, input, el('i')));
  };

  root.append(
    el('div', { class: 'set-section', text: 'Тема' }), el('div', { class: 'look-pad' }, seg),
    el('div', { class: 'set-section', text: 'Цвета темы' }), el('div', { class: 'look-pad' }, pres),
    colorBlock(1, 'Основной'), colorBlock(2, 'Акцент'),
    el('div', { class: 'set-section', text: 'Снег' }),
    sw('Шапки снега и сосульки', 'На панелях, кнопках и обложках', 'uiSnowCaps'),
    sw('Падающий снег', 'Только пока открыты меню и библиотека', 'uiSnowFall'),
    el('div', { class: 'set-actions' }, el('button', { class: 'btn', onclick: () => {
      for (const k of Object.keys(LOOK_DEFAULTS)) set(k, LOOK_DEFAULTS[k]);
      set('uiTheme', 'auto'); commit(); rerender();
    } }, icon('i-reset'), 'Вернуть как было')),
  );
  return root;
}
