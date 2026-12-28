import { LOOK_DEFAULTS } from './appearance.js';
// Модель настроек: общие + 4 профиля (как в AlReader), темы, шрифты, действия, описание экранов.

import { TEXTURES } from './textures.js';

export const FONTS = [
  ['Georgia, "Times New Roman", serif', 'Georgia (системный)'],
  ['Lora, Georgia, serif', 'Lora — с засечками, любая толщина'],
  ['Bitter, Georgia, serif', 'Bitter — брусковые засечки, любая толщина'],
  ['"Liberation Serif", "Times New Roman", Times, serif', 'Times (Liberation Serif)'],
  ['"Noto Serif", "Droid Serif", Georgia, serif', 'Noto Serif (системный)'],
  ['serif', 'Системный с засечками'],
  ['Roboto, Arial, sans-serif', 'Roboto — любая толщина'],
  ['"Open Sans", Arial, sans-serif', 'Open Sans — любая толщина'],
  ['"Source Sans 3", Arial, sans-serif', 'Source Sans — любая толщина'],
  ['Carlito, Calibri, sans-serif', 'Carlito (как Calibri)'],
  ['system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', 'Системный без засечек'],
  ['"DejaVu Sans Mono", "Courier New", monospace', 'Моноширинный (DejaVu Mono)'],
  ['"Comic Relief", cursive', 'Рукописный (Comic Relief)'],
];

const LINK_L = '#1a5fb4';
const LINK_D = '#8ab4f8';
const t = (id, name, text, bg, link = null) => ({
  id, name, text, bg, link: link || (isDark(bg) ? LINK_D : LINK_L), std: true,
});
function isDark(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum < 128;
}

/** Готовые темы: их можно менять и добавлять свои (хранятся в настройках). */
export const THEMES = [
  t('paper', 'Бумага', '#1f1d1a', '#fbf8f1'),
  t('white', 'Белая', '#111111', '#ffffff'),
  t('sepia', 'Сепия', '#3b2f1e', '#f4ecd8'),
  t('warm', 'Тёплая', '#3a2a1a', '#f1dfbd'),
  t('mint', 'Мята', '#1e2d28', '#dcebe3'),
  t('gray', 'Серая', '#1c1c1c', '#d9d9d9'),
  t('dim', 'Тёмная', '#cfcfcf', '#1c1c1e'),
  t('graphite', 'Графит', '#c9ccd1', '#2b2f36'),
  t('bluenight', 'Синяя ночь', '#c8d3ea', '#141b2d'),
  t('moss', 'Мох', '#d4dcc8', '#1f2a22'),
  t('coffee', 'Кофе', '#e8d9c4', '#2d211a'),
  t('night', 'Ночь', '#9a9a9a', '#000000'),
];

// ---------------------------------------------------------------- стили элементов
const S = (size, extra = {}) => ({
  size, font: '', color: '', align: '', bold: '', italic: '', spacing: 0, left: 0, right: 0, indent: -1, lh: 0,
  outline: 0, outlineColor: '', shadow: 0, shadowColor: '', ...extra,
});

export const STYLE_DEFS = [
  { id: 'title', label: 'Заголовок', sel: ['.book h1', '.book h2', '.book h3', '.book h4', '.book h5', '.book h6'], def: S(135, { align: 'center', bold: 'yes', indent: 0, lh: 1.2 }) },
  { id: 'subtitle', label: 'Подзаголовок', sel: ['.book p.subtitle'], def: S(100, { align: 'center', bold: 'yes', indent: 0 }) },
  { id: 'annotation', label: 'Аннотация', sel: ['.book .annotation'], inner: ['.book .annotation p'], def: S(92, { indent: 0 }) },
  { id: 'epigraph', label: 'Эпиграф', sel: ['.book .epigraph'], inner: ['.book .epigraph p'], def: S(100, { italic: 'yes', left: 3, indent: 0 }) },
  { id: 'author', label: 'Автор (подпись)', sel: ['.book p.author'], def: S(100, { align: 'right', italic: 'yes', indent: 0 }) },
  { id: 'cite', label: 'Цитата', sel: ['.book .cite'], inner: ['.book .cite p'], def: S(100, { left: 1.5, indent: 0 }) },
  { id: 'poem', label: 'Стихи', sel: ['.book .poem'], inner: ['.book .poem p', '.book .poem p.v'], def: S(100, { align: 'left', left: 1.5, indent: 0 }) },
  { id: 'code', label: 'Код и форматированный текст', sel: ['.book code', '.book pre'], def: S(90, { indent: 0 }) },
  { id: 'note', label: 'Окно сносок', sel: ['#note-body'], inner: ['#note-body p'], def: S(100, { indent: 0 }) },
];

// ---------------------------------------------------------------- действия
export const ACTIONS = [
  ['none', 'Ничего'],
  ['next', 'Страница вперёд'],
  ['prev', 'Страница назад'],
  ['next10', 'Вперёд на 10 страниц'],
  ['prev10', 'Назад на 10 страниц'],
  ['nextch', 'Следующая глава'],
  ['prevch', 'Предыдущая глава'],
  ['menu', 'Меню'],
  ['toc', 'Содержание'],
  ['bookmarks', 'Закладки'],
  ['addbm', 'Быстрая закладка'],
  ['highlight', 'Выделение текста'],
  ['search', 'Поиск'],
  ['settings', 'Настройки'],
  ['library', 'В библиотеку'],
  ['fontup', 'Шрифт крупнее'],
  ['fontdown', 'Шрифт мельче'],
  ['brightup', 'Ярче'],
  ['brightdown', 'Темнее'],
  ['profile', 'Следующий профиль (день/ночь)'],
  ['fullscreen', 'Полный экран'],
  ['back', 'Вернуться после перехода по ссылке'],
  ['start', 'В начало книги'],
  ['end', 'В конец книги'],
  ['status', 'Показать/скрыть строку состояния'],
];
const EDGE = [
  ['none', 'Ничего'],
  ['brightness', 'Яркость'],
  ['font', 'Размер шрифта'],
];
const STATUS_TAP = [['zone', 'Как обычный тап по зоне'], ...ACTIONS];

// ---------------------------------------------------------------- значения по умолчанию
export const GLOBAL_DEFAULTS = {
  profile: 0,
  mode: 'pages',
  animation: 'flip',
  uiTheme: 'auto',
  ...LOOK_DEFAULTS,
  keepAwake: false,
  nativeRead: true,
  swapPanels: false,
  flipDebug: false,
  profileCount: 4,
  cycle: [true, true, false, false, false, false],
  autoFull: false,
  themes: THEMES.map((x) => ({ ...x })),
  // тапы 3×3: ряд за рядом (верх, середина, низ)
  taps: ['prev', 'menu', 'next', 'prev', 'menu', 'next', 'prev', 'next', 'next'],
  longs: Array(9).fill('none'),
  zoneSize: 33,
  swipeL: 'next', swipeR: 'prev', swipeU: 'none', swipeD: 'none',
  edgeL: 'brightness', edgeR: 'none',
  two2L: 'none', two2R: 'none', two2U: 'none', two2D: 'none',
  pinch: 'font',
  statusTap: 'zone',
  // строка состояния
  status: true, stPos: 'bottom', stSize: 12,
  stTitle: true, stPage: true, stPct: true, stClock: true, stBattery: true, stLine: false,
};

const styleDefaults = () => Object.fromEntries(STYLE_DEFS.map((d) => [d.id, { ...d.def }]));

export const PROFILE_DEFAULTS = {
  name: 'Профиль',
  fontFamily: FONTS[0][0], fontSize: 20, weight: 400, bold: false, italic: false,
  lineHeight: 1.45, letterSpacing: 0, wordSpacing: 0, textOpacity: 100,
  colorText: '#1f1d1a', colorBg: '#fbf8f1', colorLink: LINK_L, colorHeading: '', colorStatus: '',
  colorSelection: '#7fb2ff', colorFound: '#7fd6c2', colorFoundCur: '#ff9d5c',
  brightness: 0, hlReal: 60, hlBlend: 'normal', texture: 'none', texOver: false, texMode: 'map', texScale: 100, texAlpha: 45,
  marginTop: 18, marginBottom: 18, marginLeft: 22, marginRight: 22,
  columns: 'auto', colGap: 40,
  align: 'justify', hyphens: true, indent: 1.4, para: 0, emptyLine: 1,
  dropcap: false, sectionNewPage: false, hang: true,
  styles: styleDefaults(),
};

export function makeProfiles() {
  const mk = (name, themeId) => {
    const th = THEMES.find((x) => x.id === themeId);
    return { ...structuredClone(PROFILE_DEFAULTS), name, colorText: th.text, colorBg: th.bg, colorLink: th.link };
  };
  return [mk('День', 'paper'), mk('Ночь', 'night'), mk('Сепия', 'sepia'), mk('Серая', 'gray'), mk('Тёмная', 'dim'), mk('Белая', 'white')];
}

// ---------------------------------------------------------------- экраны настроек
const R = (key, label, min, max, step, fmt, extra = {}) => ({ type: 'range', key, label, min, max, step, fmt, ...extra });
const SW = (key, label) => ({ type: 'switch', key, label });
const SEL = (key, label, options) => ({ type: 'select', key, label, options });
const pctf = (v) => v + '%';
const pxf = (v) => v + ' px';
const emf = (v) => Number(v).toFixed(1) + ' em';

export const PAGES = [
  { id: 'look', title: 'Оформление', hint: 'Тема, цвета, снег, стеклянный интерфейс', items: [{ type: 'look' }] },
  {
    id: 'colors', title: 'Профили и цвета', hint: 'Профили, темы, цвета текста и фона, выделение, яркость',
    items: [
      { type: 'profile' },
      { type: 'section', label: 'Готовые темы' },
      { type: 'presets' },
      { type: 'section', label: 'Цвета' },
      { type: 'color', key: 'colorText', label: 'Текст' },
      { type: 'color', key: 'colorBg', label: 'Фон' },
      { type: 'color', key: 'colorLink', label: 'Ссылки' },
      { type: 'color', key: 'colorHeading', label: 'Заголовки', optional: true },
      { type: 'color', key: 'colorStatus', label: 'Строка состояния', optional: true },
      R('textOpacity', 'Прозрачность текста', 30, 100, 1, pctf),
      { type: 'section', label: 'Текстура бумаги (не зависит от темы)' },
      SEL('texture', 'Текстура', [['none', 'Без текстуры'], ...TEXTURES.map((t) => [t[0], t[2] + (t[4] ? ' (плоская)' : '')])]),
      SEL('texMode', 'Как накладывать', [['map', 'Фактура поверх моего цвета (контраст)'], ['add', 'Добавить: только светлые участки карты'], ['sub', 'Вычесть: только тёмные участки карты'], ['color', 'Цвет самой текстуры (заменяет мой фон)']]),
      R('texAlpha', 'Насколько заметна текстура', 0, 100, 1, pctf),
      SW('texOver', 'Текстура поверх текста и выделений (а не только под ними)'),
      R('texScale', 'Размер зерна', 50, 500, 5, pctf),
      { type: 'section', label: 'Выделение и поиск' },
      SEL('hlBlend', 'Режим наложения выделений', [['normal', 'Обычный (краска сверху, как гуашь)'], ['multiply', 'Умножение (как маркер на светлом)'], ['darken', 'Затемнение'], ['screen', 'Экран (светится на тёмном)'], ['lighten', 'Осветление'], ['overlay', 'Перекрытие'], ['soft-light', 'Мягкий свет'], ['color', 'Цвет (красит, сохраняя яркость текста)']]),
      R('hlReal', 'Реализм маркера (0 — ровная заливка)', 0, 100, 1, pctf),
      { type: 'color', key: 'colorSelection', label: 'Выделенный текст' },
      { type: 'color', key: 'colorFound', label: 'Найденные слова' },
      { type: 'color', key: 'colorFoundCur', label: 'Текущее найденное слово' },
      { type: 'section', label: 'Яркость' },
      R('brightness', 'Яркость экрана (в этом профиле)', 0, 100, 1, (v) => (v ? v + '%' : 'системная')),
    ],
  },
  {
    id: 'font', title: 'Шрифт и текст', hint: 'Гарнитура, размер, начертание, интервалы, выравнивание, переносы',
    items: [
      { type: 'font', key: 'fontFamily', label: 'Шрифт' },
      { type: 'userfonts' },
      R('fontSize', 'Размер шрифта', 10, 60, 1, pxf),
      SEL('weight', 'Толщина символа', [[300, 'Тонкий'], [400, 'Обычный'], [500, 'Средний'], [600, 'Полужирный'], [800, 'Жирный'], [900, 'Очень жирный']]),
      SW('bold', 'Полужирный'),
      SW('italic', 'Курсив'),
      R('lineHeight', 'Межстрочное расстояние', 0.9, 2.6, 0.05, (v) => Number(v).toFixed(2)),
      R('letterSpacing', 'Разрядка (между буквами)', -0.05, 0.4, 0.01, (v) => Number(v).toFixed(2) + ' em'),
      R('wordSpacing', 'Ширина пробела (добавка)', -0.2, 0.8, 0.02, (v) => Number(v).toFixed(2) + ' em'),
      SEL('align', 'Выравнивание текста', [['justify', 'По ширине'], ['left', 'По левому краю'], ['right', 'По правому краю'], ['center', 'По центру']]),
      SW('hyphens', 'Переносы слов'),
      SW('hang', 'Висячие строки (заполнять страницу до низа)'),
      R('indent', 'Красная строка', 0, 4, 0.1, emf),
      R('para', 'Отступ между абзацами', 0, 2, 0.1, emf),
      R('emptyLine', 'Высота пустой строки', 0, 3, 0.1, emf),
      SW('dropcap', 'Буквица (первая буква после заголовка)'),
    ],
  },
  {
    id: 'page', title: 'Страница и колонки', hint: 'Режим чтения, количество колонок, поля, листание',
    items: [
      SEL('mode', 'Режим чтения', [['pages', 'Страницы'], ['scroll', 'Прокрутка']]),
      SEL('animation', 'Анимация листания', [['flip', 'Как в книге, с изгибом (1–2 колонки)'], ['flip1', 'Как в книге, плоский лист'], ['slide', 'Сдвиг'], ['fade', 'Появление'], ['none', 'Без анимации']]),
      SEL('columns', 'Колонок на странице', [['auto', 'Автоматически (2 на широком экране)'], ['1', '1'], ['2', '2'], ['3', '3']]),
      R('colGap', 'Расстояние между колонками', 10, 120, 1, pxf),
      { type: 'section', label: 'Поля' },
      R('marginTop', 'Сверху', 0, 120, 1, pxf),
      R('marginBottom', 'Снизу', 0, 120, 1, pxf),
      R('marginLeft', 'Слева', 0, 160, 1, pxf),
      R('marginRight', 'Справа', 0, 160, 1, pxf),
      SW('sectionNewPage', 'Разделы внутри главы с новой страницы'),
    ],
  },
  { id: 'styles', title: 'Стили элементов', hint: 'Заголовки, эпиграфы, стихи, цитаты, аннотация…', items: [{ type: 'stylelist' }] },
  {
    id: 'touch', title: 'Тап-зоны и жесты', hint: 'Действия по тапам 3×3, свайпам, краям экрана и двум пальцам',
    items: [
      { type: 'section', label: 'Короткие тапы (сетка 3×3)' },
      { type: 'grid', key: 'taps' },
      R('zoneSize', 'Ширина крайних зон', 15, 45, 1, pctf),
      SEL('statusTap', 'Тап по строке состояния', STATUS_TAP),
      { type: 'section', label: 'Долгие тапы (сетка 3×3)' },
      { type: 'grid', key: 'longs' },
      { type: 'section', label: 'Свайпы одним пальцем' },
      SEL('swipeL', 'Справа налево', ACTIONS),
      SEL('swipeR', 'Слева направо', ACTIONS),
      SEL('swipeU', 'Снизу вверх', ACTIONS),
      SEL('swipeD', 'Сверху вниз', ACTIONS),
      { type: 'section', label: 'Вертикальный свайп вдоль кромки экрана' },
      SEL('edgeL', 'Левая кромка', EDGE),
      SEL('edgeR', 'Правая кромка', EDGE),
      { type: 'section', label: 'Жесты двумя пальцами' },
      SEL('two2L', 'Справа налево', ACTIONS),
      SEL('two2R', 'Слева направо', ACTIONS),
      SEL('two2U', 'Снизу вверх', ACTIONS),
      SEL('two2D', 'Сверху вниз', ACTIONS),
      SEL('pinch', 'Щипок (масштабирование)', [['font', 'Меняет размер шрифта'], ['none', 'Ничего']]),
    ],
  },
  {
    id: 'status', title: 'Строка состояния', hint: 'Что показывать внизу или вверху страницы',
    items: [
      SW('status', 'Показывать строку состояния'),
      SEL('stPos', 'Положение', [['bottom', 'Внизу'], ['top', 'Вверху']]),
      R('stSize', 'Размер текста', 9, 22, 1, pxf),
      SW('stTitle', 'Название главы'),
      SW('stPage', 'Номер страницы'),
      SW('stPct', 'Проценты'),
      SW('stClock', 'Время'),
      SW('stBattery', 'Заряд батареи'),
      SW('stLine', 'Линия прочитанного'),
    ],
  },
  {
    id: 'misc', title: 'Экран и прочее', hint: 'Экран, диагностика, расположение панелей',
    items: [
      SW('keepAwake', 'Не гасить экран при чтении'),
      SW('nativeRead', 'Нативные страницы: текст и листание рисует Android, а не веб-движок (только в приложении, режим «Страницы»)'),
      SW('flipDebug', 'Диагностика листания (кнопка LOG вверху справа: журнал, копирование, отправка)'),
      SW('swapPanels', 'Поменять местами «Содержание» и «Настройки» (слева/справа)'),
      SW('autoFull', 'Полный экран при открытии книги'),
    ],
  },
  { id: 'backup', title: 'Резервная копия настроек', hint: 'Сохранить настройки в файл и загрузить из файла', items: [{ type: 'backup' }] },
];

export const STYLE_FIELDS = [
  ['size', 'Размер (в % от текста)', { type: 'range', min: 50, max: 260, step: 5, fmt: pctf }],
  ['font', 'Шрифт', { type: 'font', inherit: true }],
  ['color', 'Цвет', { type: 'color', optional: true }],
  ['align', 'Выравнивание', { type: 'select', options: [['', 'Как в тексте'], ['left', 'По левому краю'], ['center', 'По центру'], ['right', 'По правому краю'], ['justify', 'По ширине']] }],
  ['bold', 'Полужирный', { type: 'select', options: [['', 'Как в тексте'], ['yes', 'Да'], ['no', 'Нет']] }],
  ['italic', 'Курсив', { type: 'select', options: [['', 'Как в тексте'], ['yes', 'Да'], ['no', 'Нет']] }],
  ['spacing', 'Разрядка', { type: 'range', min: -0.05, max: 0.5, step: 0.01, fmt: (v) => Number(v).toFixed(2) + ' em' }],
  ['left', 'Левый отступ', { type: 'range', min: 0, max: 8, step: 0.1, fmt: emf }],
  ['right', 'Правый отступ', { type: 'range', min: 0, max: 8, step: 0.1, fmt: emf }],
  ['indent', 'Красная строка', { type: 'range', min: -1, max: 5, step: 0.1, fmt: (v) => (v < 0 ? 'как в тексте' : emf(v)) }],
  ['outline', 'Обводка (толщина)', { type: 'range', min: 0, max: 4, step: 0.25, fmt: (v) => (v ? v + ' px' : 'нет') }],
  ['outlineColor', 'Цвет обводки', { type: 'color', optional: true }],
  ['shadow', 'Тень (размытие)', { type: 'range', min: 0, max: 12, step: 0.5, fmt: (v) => (v ? v + ' px' : 'нет') }],
  ['shadowColor', 'Цвет тени', { type: 'color', optional: true }],
  ['lh', 'Межстрочное расстояние', { type: 'range', min: 0, max: 2.6, step: 0.05, fmt: (v) => (v <= 0 ? 'как в тексте' : Number(v).toFixed(2)) }],
];
