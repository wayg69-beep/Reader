// Настройки по умолчанию, темы, шрифты.

export const FONTS = [
  ['Georgia, "Times New Roman", serif', 'Georgia (с засечками)'],
  ['"Palatino Linotype", Palatino, "Book Antiqua", serif', 'Palatino'],
  ['"Times New Roman", Times, serif', 'Times New Roman'],
  ['system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', 'Системный (без засечек)'],
  ['Verdana, Geneva, sans-serif', 'Verdana'],
  ['"Courier New", ui-monospace, monospace', 'Моноширинный'],
];

const dark = (id, name, bg, fg, tex) => ({ id, name, bg, fg, tex, dark: true });
const light = (id, name, bg, fg, tex) => ({ id, name, bg, fg, tex, dark: false });

export const THEMES = [
  light('paper', 'Бумага', '#fbf8f1', '#1f1d1a'),
  light('white', 'Белая', '#ffffff', '#111111'),
  light('sepia', 'Сепия', '#f4ecd8', '#3b2f1e'),
  light('gray', 'Серая', '#d9d9d9', '#1c1c1c'),
  dark('dim', 'Тёмная', '#1c1c1e', '#cfcfcf'),
  dark('night', 'Ночь', '#000000', '#9a9a9a'),
  // Текстуры из оригинального AlReader
  light('oldpaper', 'Старая бумага', '#c3b16b', '#2b2412', 'skins/oldpaper-light.png'),
  light('sand', 'Песок', '#c6b980', '#2b2412', 'skins/sand-light.png'),
  light('pargeting', 'Штукатурка', '#bdae86', '#2b2412', 'skins/pargeting-light.png'),
  light('marble', 'Мрамор', '#e3e0d8', '#1f1d1a', 'skins/marble-light.png'),
  light('granite', 'Гранит', '#dae7d5', '#1d241b', 'skins/granite-light.png'),
  dark('wood', 'Дерево', '#6c4923', '#f1e3c8', 'skins/wood.png'),
  dark('woodlight', 'Дерево светлое', '#5a412e', '#f1e3c8', 'skins/wood-light.png'),
  dark('wooddark', 'Дерево тёмное', '#241a12', '#d8c9a8', 'skins/wood-dark.png'),
  dark('leather', 'Кожа', '#2b2720', '#d6cdb8', 'skins/leather-dark.png'),
  dark('leather2', 'Кожа 2', '#322e25', '#d6cdb8', 'skins/leather2-dark.png'),
  dark('paperdark', 'Тёмная бумага', '#393939', '#d0d0d0', 'skins/paper-dark.png'),
];

export const DEFAULTS = {
  theme: 'paper',
  fontFamily: FONTS[0][0],
  fontSize: 20,
  bold: false,
  lineHeight: 1.45,
  margin: 22,
  vmargin: 18,
  align: 'justify',
  hyphens: true,
  indent: 1.4,
  para: 0,
  mode: 'pages',
  animation: 'slide',
  tapSwap: false,
  status: true,
  brightness: 100,
  keepAwake: false,
  ttsRate: 1,
};

/** Описание экрана настроек: рисуется универсальным генератором в app.js */
export const SCHEMA = [
  { section: 'Оформление' },
  { key: 'theme', label: 'Тема', type: 'themes' },
  { key: 'brightness', label: 'Яркость', type: 'range', min: 20, max: 100, step: 1, fmt: (v) => v + '%' },
  { section: 'Текст' },
  { key: 'fontFamily', label: 'Шрифт', type: 'font' },
  { key: 'fontSize', label: 'Размер шрифта', type: 'range', min: 12, max: 44, step: 1, fmt: (v) => v + ' px' },
  { key: 'bold', label: 'Жирный шрифт', type: 'switch' },
  { key: 'lineHeight', label: 'Межстрочный интервал', type: 'range', min: 1, max: 2.4, step: 0.05, fmt: (v) => v.toFixed(2) },
  {
    key: 'align',
    label: 'Выравнивание',
    type: 'select',
    options: [
      ['justify', 'По ширине'],
      ['left', 'По левому краю'],
    ],
  },
  { key: 'hyphens', label: 'Переносы слов', type: 'switch' },
  { key: 'indent', label: 'Красная строка', type: 'range', min: 0, max: 3, step: 0.1, fmt: (v) => v.toFixed(1) + ' em' },
  { key: 'para', label: 'Отступ между абзацами', type: 'range', min: 0, max: 1.5, step: 0.1, fmt: (v) => v.toFixed(1) + ' em' },
  { section: 'Страница' },
  {
    key: 'mode',
    label: 'Режим чтения',
    type: 'select',
    options: [
      ['pages', 'Страницы'],
      ['scroll', 'Прокрутка'],
    ],
  },
  {
    key: 'animation',
    label: 'Листание',
    type: 'select',
    options: [
      ['slide', 'Со сдвигом'],
      ['none', 'Мгновенно'],
    ],
  },
  { key: 'margin', label: 'Поля по бокам', type: 'range', min: 0, max: 80, step: 1, fmt: (v) => v + ' px' },
  { key: 'vmargin', label: 'Поля сверху и снизу', type: 'range', min: 0, max: 80, step: 1, fmt: (v) => v + ' px' },
  { key: 'status', label: 'Строка состояния', type: 'switch' },
  { key: 'tapSwap', label: 'Поменять зоны листания местами', type: 'switch' },
  { key: 'keepAwake', label: 'Не гасить экран', type: 'switch' },
  { section: 'Озвучка' },
  { key: 'ttsRate', label: 'Скорость речи', type: 'range', min: 0.5, max: 2, step: 0.1, fmt: (v) => v.toFixed(1) + '×' },
];
