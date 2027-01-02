// Экран настроек: список разделов → страницы с элементами управления, собранными из описания в settings.js.
import { el } from './util.js';
import { cfg } from './config.js';
import { ACTIONS, FONTS, PAGES, STYLE_DEFS, STYLE_FIELDS, THEMES } from './settings.js';
import { colorField } from './colorpicker.js';
import { saveTextFile } from './native.js';
import { lookPage } from './look-ui.js';

const PAGE_ICONS = { look: 'i-sparkle', colors: 'i-palette', font: 'i-text', page: 'i-columns', styles: 'i-layers', touch: 'i-touch', status: 'i-status', misc: 'i-sliders', backup: 'i-save' };

const CELL_ARROWS = ['↖', '↑', '↗', '←', '●', '→', '↙', '↓', '↘'];

export function createSettingsUI(ctx) {
  return function openSettings(startPage) {
    let editingTheme = null;
    const sheet = ctx.openPanel({ side: 'right', title: 'Настройки', back: true, peek: true });
    const stack = [];
    let current = null;

    const commit = () => ctx.commit();

    // ------------------------------------------------------------ элементы
    const sectionEl = (label) => el('div', { class: 'set-section', text: label });

    function rangeEl(it) {
      const v = Number(cfg.get(it.key));
      const out = el('span', { class: 'val', text: it.fmt(v) });
      const input = el('input', { type: 'range', min: it.min, max: it.max, step: it.step, value: v, 'aria-label': it.label });
      const fill = () => input.style.setProperty('--p', ((input.value - it.min) / (it.max - it.min)) * 100 + '%');
      fill();
      input.addEventListener('input', () => {
        fill();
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
      const row = colorField({
        label: it.label,
        value: cfg.get(it.key) || '',
        optional: it.optional,
        fallback: it.key.endsWith('colorBg') ? '#ffffff' : cfg.get('colorText') || '#000000',
        memKey: `${cfg.g.profile}:${it.key}`,
        onChange: (hex) => {
          cfg.set(it.key, hex);
          commit();
        },
        onReset: () => {
          cfg.set(it.key, '');
          commit();
        },
      });
      return el('div', { class: 'set-row cfrow' }, row);
    }

    const applyTheme = (t) => {
      cfg.set('colorText', t.text);
      cfg.set('colorBg', t.bg);
      cfg.set('colorLink', t.link);
      cfg.set('colorHeading', '');
      cfg.set('colorStatus', '');
      commit();
    };

    function presetsEl() {
      const themes = cfg.g.themes;
      const grid = el('div', { class: 'themes' });
      for (const t of themes) {
        const active = cfg.get('colorBg') === t.bg && cfg.get('colorText') === t.text;
        grid.append(
          el(
            'div',
            { class: 'theme', 'aria-pressed': String(active) },
            el(
              'button',
              {
                class: 'sw',
                style: `background:${t.bg};color:${t.text}`,
                'aria-label': 'Применить тему ' + t.name,
                onclick: () => {
                  applyTheme(t);
                  rerender();
                },
              },
              'Аа',
              el('u', { style: `color:${t.link}`, text: 'ссылка' }),
            ),
            el('small', { text: t.name }),
            el('button', {
              class: 'theme-edit',
              'aria-label': 'Изменить тему ' + t.name,
              onclick: () => {
                applyTheme(t);
                editingTheme = editingTheme === t.id ? null : t.id;
                rerender();
              },
            }, ctx.iconEl('i-edit')),
          ),
        );
      }
      const box = [el('div', { class: 'set-row col' }, grid)];
      const cur = themes.find((t) => t.id === editingTheme);
      if (cur) {
        const live = (key) => (hex) => {
          cur[key] = hex;
          cfg.set({ text: 'colorText', bg: 'colorBg', link: 'colorLink' }[key], hex);
          commit();
          cfg.save();
        };
        const name = el('input', { class: 'text-input', value: cur.name, maxlength: 24, 'aria-label': 'Название темы' });
        name.addEventListener('change', () => {
          cur.name = name.value.trim() || cur.name;
          cfg.save();
          rerender();
        });
        const def = THEMES.find((x) => x.id === cur.id);
        box.push(
          el('div', { class: 'edit-card' },
            el('b', { text: 'Тема «' + cur.name + '»' }),
            name,
            colorField({ label: 'Текст', value: cur.text, memKey: `t:${cur.id}:text`, onChange: live('text') }),
            colorField({ label: 'Фон', value: cur.bg, memKey: `t:${cur.id}:bg`, onChange: live('bg') }),
            colorField({ label: 'Ссылки', value: cur.link, memKey: `t:${cur.id}:link`, onChange: live('link') }),
            el('div', { class: 'set-actions tight' },
              el('button', { class: 'btn', onclick: () => { editingTheme = null; rerender(); } }, 'Готово'),
              def ? el('button', { class: 'btn', onclick: () => {
                Object.assign(cur, def);
                applyTheme(cur);
                cfg.save();
                rerender();
              } }, 'Вернуть стандартную') : null,
              !def ? el('button', { class: 'btn danger', onclick: () => {
                cfg.g.themes = cfg.g.themes.filter((x) => x !== cur);
                editingTheme = null;
                cfg.save();
                rerender();
              } }, 'Удалить') : null,
            ),
          ),
        );
      }
      box.push(
        el('div', { class: 'set-actions' },
          el('button', { class: 'btn', onclick: () => {
            const t = { id: 'u' + Date.now().toString(36), name: 'Моя тема ' + (themes.filter((x) => !x.std && !THEMES.some((d) => d.id === x.id)).length + 1), text: cfg.get('colorText'), bg: cfg.get('colorBg'), link: cfg.get('colorLink') };
            cfg.g.themes.push(t);
            editingTheme = t.id;
            cfg.save();
            rerender();
          } }, ctx.iconEl('i-plus'), 'Сохранить текущие цвета как тему'),
        ),
      );
      return box;
    }

    function profileEl() {
      const n = cfg.g.profileCount;
      const seg = el('div', { class: 'seg' });
      cfg.profiles.slice(0, n).forEach((p, i) =>
        seg.append(
          el('button', {
            text: p.name || `Профиль ${i + 1}`,
            'aria-pressed': String(i === cfg.g.profile),
            onclick: () => {
              cfg.set('profile', i);
              commit();
              rerender();
            },
          }),
        ),
      );
      const name = el('input', { class: 'text-input', value: cfg.profile.name, maxlength: 20, 'aria-label': 'Название профиля' });
      name.addEventListener('change', () => {
        cfg.set('name', name.value.trim() || 'Профиль');
        commit();
        rerender();
      });
      const count = el(
        'select',
        { 'aria-label': 'Количество профилей' },
        [1, 2, 3, 4, 5, 6].map((k) => el('option', { value: k, text: String(k), selected: k === n })),
      );
      count.addEventListener('change', () => {
        cfg.g.profileCount = Number(count.value);
        if (cfg.g.profile >= cfg.g.profileCount) cfg.set('profile', 0);
        commit();
        rerender();
      });
      const cycle = el('div', { class: 'cycle' });
      cfg.profiles.slice(0, n).forEach((p, i) => {
        const input = el('input', { type: 'checkbox', checked: !!cfg.g.cycle[i], 'aria-label': p.name });
        input.addEventListener('change', () => {
          const next = [...cfg.g.cycle];
          next[i] = input.checked;
          cfg.g.cycle = next;
          cfg.save();
        });
        cycle.append(el('label', { class: 'chk' }, input, el('span', { text: p.name || `Профиль ${i + 1}` })));
      });
      return [
        sectionEl('Профиль (всё ниже относится к выбранному профилю)'),
        el('div', { class: 'set-row col' }, seg),
        el('div', { class: 'set-row col' }, el('label', { text: 'Название профиля' }), name),
        el('div', { class: 'set-row' }, el('label', { text: 'Сколько профилей доступно' }), count),
        sectionEl('Переключаются кнопкой с солнцем'),
        el('div', { class: 'set-row col' }, cycle),
        el('div', { class: 'set-help', text: 'Профиль хранит шрифт, цвета, поля, колонки и яркость. Кнопка с солнцем в меню чтения переходит по отмеченным профилям по кругу.' }),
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
          rerender();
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
              rerender();
            },
          }, 'Удалить свои шрифты'),
        );
      }
      return box;
    }

    function backupEl() {
      const pick = el('input', { type: 'file', accept: '.json,application/json,text/plain', hidden: true });
      pick.addEventListener('change', async () => {
        const f = pick.files[0];
        pick.value = '';
        if (!f) return;
        try {
          cfg.importJson(await f.text());
          commit();
          ctx.toast('Настройки загружены');
          rerender();
        } catch (e) {
          ctx.toast(e.message || 'Не удалось прочитать файл настроек', 4000);
        }
      });
      return [
        el('div', { class: 'set-help', text: 'Все профили, темы, цвета, жесты и стили сохраняются в один файл. Его можно положить в любую папку и позже загрузить обратно.' }),
        el(
          'div',
          { class: 'set-actions' },
          el('button', { class: 'btn primary', onclick: async () => {
            const d = new Date();
            const pad = (x) => String(x).padStart(2, '0');
            const name = `alreader-settings-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
            try {
              if (await saveTextFile(name, 'application/json', cfg.exportJson())) ctx.toast('Файл с настройками сохранён');
            } catch (e) {
              ctx.toast(e.message || 'Не удалось сохранить файл', 4000);
            }
          } }, 'Сохранить в файл…'),
          el('button', { class: 'btn', onclick: () => pick.click() }, 'Загрузить из файла…'),
          pick,
        ),
        el(
          'div',
          { class: 'set-actions' },
          el('button', { class: 'btn danger', onclick: () => {
            if (!confirm('Сбросить все настройки, профили и жесты?')) return;
            cfg.reset();
            commit();
            rerender();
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
        case 'presets': return presetsEl();
        case 'profile': return profileEl();
        case 'grid': return [gridEl(it)];
        case 'userfonts': return [userFontsEl()];
        case 'backup': return backupEl();
        case 'look': return [lookPage(ctx, commit, rerender)];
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
            rerender();
          } }, 'Вернуть стандартные значения')) },
        ],
      };
    }

    function rerender() {
      const top = sheet.body.scrollTop;
      render(current);
      sheet.body.scrollTop = top;
    }

    function render(pageId) {
      current = pageId;
      const body = sheet.body;
      body.replaceChildren();
      // «глазик» — только там, где изменения видно за панелью: на главной это оформление, в книге — вид страницы
      const eye = sheet.head.querySelector('.peek-btn');
      const inLib = sheet.root.classList.contains('modal');
      const seen = inLib ? pageId === 'look' : ['colors', 'font', 'page', 'styles', 'status'].includes(pageId) || pageId.startsWith('style:');
      if (eye) eye.hidden = !seen;
      sheet.back.hidden = stack.length === 0;
      if (pageId === 'root') {
        sheet.setTitle('Настройки');
        for (const p of PAGES) {
          body.append(
            el('button', { class: 'menu-item', onclick: () => go(p.id) },
              el('span', { class: 'mi-ic' }, ctx.iconEl(PAGE_ICONS[p.id] || 'i-sliders')),
              el('div', { class: 'main' }, el('b', { text: p.title }), el('small', { text: p.hint })),
              chevron()),
          );
        }
        if (ctx.polkaPage) {
          body.append(
            el('button', { class: 'menu-item', onclick: () => go('polka') },
              el('span', { class: 'mi-ic' }, ctx.iconEl('i-save')),
              el('div', { class: 'main' }, el('b', { text: 'Полка' }), el('small', { text: 'Вход и синхронизация' })),
              chevron()),
          );
        }
        return;
      }
      if (pageId === 'polka') {
        sheet.setTitle('Полка');
        body.append(ctx.polkaPage(rerender));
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

    // жест «назад» в подразделе возвращает в список разделов; из списка — закрывает панель
    sheet.onBack = () => {
      if (!stack.length) return false;
      render(stack.pop());
      sheet.body.scrollTop = 0;
      return true;
    };

    if (startPage) {
      stack.push('root');
      render(startPage);
    } else render('root');
  };
}
