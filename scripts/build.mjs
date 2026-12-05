// Сборка: копирует www/ в dist/ и подставляет версию и список файлов в service worker.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'www');
const out = join(root, 'dist');

if (!existsSync(src)) throw new Error('Не найдена папка www/');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(src, out, { recursive: true });

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(out)
  .map((p) => relative(out, p).split(sep).join('/'))
  .filter((p) => p !== 'sw.js');
const build = (process.env.GITHUB_SHA || String(Date.now())).slice(0, 12);

const swPath = join(out, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
sw = sw.replace("'__BUILD__'", JSON.stringify(build)).replace("'__FILES__'", JSON.stringify(JSON.stringify(['./', ...files])));
writeFileSync(swPath, sw);

console.log(`Готово: dist/ (${files.length + 1} файлов, сборка ${build})`);
