// Экран настроек: список разделов → страницы с элементами управления, собранными из описания в settings.js.
import { el } from './util.js';
import { cfg } from './config.js';
import { ACTIONS, FONTS, PAGES, STYLE_DEFS, STYLE_FIELDS, THEMES } from './settings.js';

const CELL_ARROWS = ['↖', '↑', '↗', '←', '●', '→', '↙', '↓', '↘'];

export function createSettingsUI(ctx) {
  return function openSettings(startPage) {
    const sheet = ctx.openSheet({ title: 'Настройки', back: true });
    const stack = [];
    let current = null;

    const commit = () => ctx.commit();

    // ------------------------------------------------------------ элементы
    const sectionEl = (label) => el('div', { class: 'set-section', text: label });

    function rangeEl(it) {
      const v = Number(cfg.get(it.key));
      const out = el('span', { class: 'val', text: it.fmt(v) });
      const input = el('input', { type: 'range', min: it.min, max: it.max, step: it.step, value: v, 'aria-label': it.label });
      input.addEventListener('input', () => {
        const n = Number(input.value);
        cfg.set(it.key, n);
        out.textContent = it.fmt(n);
        commit();
      });
      return el('div', { class: 'set-row range' }, el('label', {}, it.label, out), input);
    }

    function switchEl(it) {
      const input = el('input', { type: 'checkbox', role: 'switch', checked: !!cfg.get(it.key), 'aria-label': it.label });
      input.addEventListener('change', () => {
        cfg.set(it.key, input.checked);
        commit();
      });
      return el('div', { class: 'set-row' }, el('label', { text: it.label }), el('span', { class: 'switch' }, input, el('i')));
    }

    function selectEl(it, options = it.options) {
      const cur = String(cfg.get(it.key));
      const select = el(
        'select',
        { 'aria-label': it.label },
        options.map(([v, label]) => el('option', { value: String(v), text: label, selected: String(v) === cur })),
      );
      select.addEventListener('change', () => {
        const opt = options.find(([v]) => String(v) === select.value);
        cfg.set(it.key, opt ? opt[0] : select.value);
        commit();
      });
      return el('div', { class: 'set-row' }, el('label', { text: it.label }), select);
    }

    function fontEl(it) {
      const user = ctx.fonts.names().map((n) => [`"UF ${n}"`, `Свой: ${n}`]);
      const options = [...(it.inherit ? [['', 'Как в тексте']] : []), ...FONTS, ...user];
      const cur = cfg.get(it.key);
      if (cur && !options.some(([v]) => v === cur)) options.push([cur, cur]);
      return selectEl(it, options);
    }

    function colorEl(it) {
      const val = cfg.get(it.key);
      const auto = it.optional && !val;
      const input = el('input', { type: 'color', value: val || cfg.get('colorText') || '#000000', 'aria-label': it.label });
      const wrap = el('div', { class: 'color-wrap' + (auto ? ' auto' : '') }, input);
      input.addEventListener('input', () => {
        cfg.set(it.key, input.value);
        wrap.classList.remove('auto');
        commit();
      });
      if (it.optional) {
        wrap.append(
          el('button', {
            class: 'mini-btn',
            text: auto ? 'авто' : 'сбросить',
            onclick: () => {
              cfg.set(it.key, '');
              commit();
              render(current);
            },
          }),
        );
      }
      return el('div', { class: 'set-row' }, el('label', { text: it.label }), wrap);
    }

    function presetsEl() {
      const grid = el('div', { class: 'themes' });
      for (const t of THEMES) {
        const sw = el('div', {
          class: 'sw',
          style: `background-color:${t.bg};color:${t.text};${t.skin ? `background-image:url(skins/${t.skin}.png)` : ''}`,
          text: 'Аа',
        });
        const active = cfg.get('colorBg') === t.bg && cfg.get('colorText') === t.text && cfg.get('skin') === t.skin;
        grid.append(
          el(
            'button',
            {
              class: 'theme',
              'aria-pressed': String(active),
              onclick: () => {
                cfg.set('colorText', t.text);
                cfg.set('colorBg', t.bg);
                cfg.set('colorLink', t.link);
                cfg.set('skin', t.skin);
                cfg.set('colorHeading', '');
                cfg.set('colorStatus', '');
                commit();
                render(current);
              },
            },
            sw,
            el('small', { text: t.name }),
          ),
        );
      }
      return el('div', { class: 'set-row col' }, grid);
    }

    function profileEl() {
      const seg = el('div', { class: 'seg' });
      cfg.profiles.forEach((p, i) =>
        seg.append(
          el('button', {
            text: p.name || `Профиль ${i + 1}`,
            'aria-pressed': String(i === cfg.g.profile),
            onclick: () => {
              cfg.set('profile', i);
              commit();
              render(current);
            },
          }),
        ),
      );
      const name = el('input', { class: 'text-input', value: cfg.profile.name, maxlength: 20, 'aria-label': 'Название профиля' });
      name.addEventListener('change', () => {
        cfg.set('name', name.value.trim() || 'Профиль');
        commit();
        render(current);
      });
      return [
        sectionEl('Профиль (всё ниже относится к выбранному профилю)'),
        el('div', { class: 'set-row col' }, seg),
        el('div', { class: 'set-row col' }, el('label', { text: 'Название профиля' }), name),
        el('div', { class: 'set-help', text: 'Профили хранят шрифт, цвета, поля и колонки. Быстро переключаются кнопкой с солнцем в меню чтения.' }),
      ];
    }

    function gridEl(it) {
      const arr = cfg.get(it.key);
      const grid = el('div', { class: 'grid3' });
      arr.forEach((v, i) => {
        const select = el(
          'select',
          { 'aria-label': `Зона ${i + 1}` },
          ACTIONS.map(([id, label]) => el('option', { value: id, text: label, selected: id === v })),
        );
        select.addEventListener('change', () => {
          const next = [...cfg.get(it.key)];
          next[i] = select.value;
          cfg.set(it.key, next);
          commit();
        });
        grid.append(el('div', { class: 'cell' }, el('span', { text: CELL_ARROWS[i] }), select));
      });
      return el('div', { class: 'set-row col' }, grid);
    }

    function userFontsEl() {
      const pick = el('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2', hidden: true });
      pick.addEventListener('change', async () => {
        const f = pick.files[0];
        if (!f) return;
        try {
          const name = await ctx.fonts.add(f);
          cfg.set('fontFamily', `"UF ${name}"`);
          commit();
          ctx.toast('Шрифт добавлен');
          render(current);
        } catch {
          ctx.toast('Не удалось загрузить шрифт');
        }
      });
      const box = el('div', { class: 'set-actions' }, el('button', { class: 'btn', onclick: () => pick.click() }, 'Добавить свой шрифт…'), pick);
      if (ctx.fonts.names().length) {
        box.append(
          el('button', {
            class: 'btn danger',
            onclick: async () => {
              await ctx.fonts.clear();
              ctx.toast('Свои шрифты удалены');
              render(current);
            },
          }, 'Удалить свои шрифты'),
        );
      }
      return box;
    }

    function backupEl() {
      const area = el('textarea', { class: 'text-input', spellcheck: 'false', 'aria-label': 'Настройки в формате JSON' });
      area.value = cfg.exportJson();
      const apply = () => {
        try {
          cfg.importJson(area.value);
          commit();
          ctx.toast('Настройки применены');
          render(current);
        } catch (e) {
          ctx.toast(e.message || 'Не удалось прочитать настройки');
        }
      };
      return [
        el('div', { class: 'set-help', text: 'Скопируйте текст ниже, чтобы сохранить настройки. Чтобы восстановить — вставьте сохранённый текст и нажмите «Применить».' }),
        el('div', { class: 'set-row col' }, area),
        el(
          'div',
          { class: 'set-actions' },
          el('button', { class: 'btn', onclick: async () => {
            try {
              await navigator.clipboard.writeText(area.value);
              ctx.toast('Скопировано');
            } catch {
              area.select();
              ctx.toast('Выделено — скопируйте вручную');
            }
          } }, 'Скопировать'),
          el('button', { class: 'btn primary', onclick: apply }, 'Применить'),
          el('button', { class: 'btn danger', onclick: () => {
            if (!confirm('Сбросить все настройки, профили и жесты?')) return;
            cfg.reset();
            commit();
            render(current);
          } }, 'Сбросить всё'),
        ),
      ];
    }

    function styleListEl() {
      return STYLE_DEFS.map((d) =>
        el(
          'button',
          { class: 'menu-item', onclick: () => go('style:' + d.id) },
          el('div', { class: 'main' }, el('b', { text: d.label })),
          chevron(),
        ),
      );
    }

    function chevron() {
      const svg = ctx.iconEl('i-chev');
      svg.classList.add('chev');
      return svg;
    }

    function itemEls(it) {
      switch (it.type) {
        case 'section': return [sectionEl(it.label)];
        case 'range': return [rangeEl(it)];
        case 'switch': return [switchEl(it)];
        case 'select': return [selectEl(it)];
        case 'font': return [fontEl(it)];
        case 'color': return [colorEl(it)];
        case 'presets': return [presetsEl()];
        case 'profile': return profileEl();
        case 'grid': return [gridEl(it)];
        case 'userfonts': return [userFontsEl()];
        case 'backup': return backupEl();
        case 'stylelist': return styleListEl();
        default: return [];
      }
    }

    // ------------------------------------------------------------ страницы
    function stylePage(id) {
      const def = STYLE_DEFS.find((d) => d.id === id);
      const items = STYLE_FIELDS.map(([field, label, opts]) => ({ key: `styles.${id}.${field}`, label, ...opts }));
      return {
        title: def.label,
        items: [
          ...items,
          { type: 'custom', build: () => el('div', { class: 'set-actions' }, el('button', { class: 'btn', onclick: () => {
            cfg.set(`styles.${id}`, { ...def.def });
            commit();
            render(current);
          } }, 'Вернуть стандартные значения')) },
        ],
      };
    }

    function render(pageId) {
      current = pageId;
      const body = sheet.body;
      body.replaceChildren();
      sheet.back.hidden = stack.length === 0;
      if (pageId === 'root') {
        sheet.setTitle('Настройки');
        for (const p of PAGES) {
          body.append(
            el('button', { class: 'menu-item', onclick: () => go(p.id) },
              el('div', { class: 'main' }, el('b', { text: p.title }), el('small', { text: p.hint })),
              chevron()),
          );
        }
        return;
      }
      const page = pageId.startsWith('style:') ? stylePage(pageId.slice(6)) : PAGES.find((p) => p.id === pageId);
      sheet.setTitle(page.title);
      for (const it of page.items) {
        if (it.type === 'custom') body.append(it.build());
        else body.append(...itemEls(it));
      }
    }

    function go(pageId) {
      stack.push(current);
      render(pageId);
      sheet.body.scrollTop = 0;
    }

    sheet.back.addEventListener('click', () => {
      if (!stack.length) return;
      render(stack.pop());
      sheet.body.scrollTop = 0;
    });

    if (startPage) {
      stack.push('root');
      render(startPage);
    } else render('root');
  };
}
