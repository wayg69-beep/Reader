# AlReader Web

Веб-версия читалки AlReader, переписанная на чистых **HTML + CSS + JavaScript** (без фреймворков и сборщиков).
Умеет упаковываться в Android-приложение (APK) через Capacitor прямо в GitHub Actions.

## Что умеет
- Форматы: **FB2, FB2.ZIP, EPUB, TXT** (UTF-8 / Windows-1251 / CP866 / KOI8-R), **HTML**, ZIP с ними.
- Постраничное чтение (CSS-колонки) и режим прокрутки, свайпы, тапы по краям, клавиатура.
- Оглавление, закладки, поиск по книге, сноски во всплывающем окне, «назад» после перехода по ссылке.
- Запоминание места чтения (устойчиво к смене шрифта и поворота экрана), библиотека с обложками.
- 17 тем, включая текстуры оригинального AlReader; шрифт, интервал, поля, переносы, красная строка, яркость.
- Озвучка (Web Speech API), свой шрифт, не гасить экран, работа офлайн (PWA).

Не перенесено из оригинала: MOBI/DOC/DOCX/ODT/RTF/PDB, OPDS-каталоги, словари, анимация «скручивания» страницы, профили настроек.

## Запуск локально
```bash
npm start        # http://localhost:8080
```

## Сборка в GitHub Actions
1. Создайте репозиторий и залейте содержимое этой папки (`git init && git add . && git commit && git push`).
2. **APK:** workflow `Build` запускается при пуше. Готовый файл: вкладка **Actions → запуск → Artifacts → AlReader-debug-apk**.
   При пуше тега `v1.0.0` APK прикрепляется ещё и к GitHub Release.
3. **Сайт:** Settings → Pages → Source: *GitHub Actions*, затем Actions → *Deploy to GitHub Pages* → Run workflow.

APK подписан отладочным ключом — для установки разрешите «установку из неизвестных источников».
Для публикации в Google Play нужна подпись release-ключом (добавляется в `android/app/build.gradle`).

## Структура
```
www/            исходники приложения (index.html, css/, js/, skins/, icons/)
www/js/parsers/ разбор FB2, EPUB, TXT, HTML
scripts/        build.mjs (сборка в dist/), serve.mjs (локальный сервер)
.github/workflows/  build.yml (веб + APK), pages.yml (GitHub Pages)
```
Текстуры тем взяты из оригинального AlReader (Neverland Co) — учтите это при публичном распространении.
