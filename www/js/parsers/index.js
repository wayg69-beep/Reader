// Определение формата и разбор книги в общую модель.
import { extOf, toBuffer } from '../util.js';
import { openZip } from '../zip.js';
import { parseFB2 } from './fb2.js';
import { parseEPUB } from './epub.js';
import { parseTXT } from './txt.js';
import { parseHTML } from './html.js';

const UNSUPPORTED = new Set(['mobi', 'azw', 'azw3', 'prc', 'pdb', 'doc', 'docx', 'odt', 'rtf', 'pdf', 'djvu', 'chm', 'cbz', 'cbr', 'tcr']);

export const ACCEPT = '.fb2,.fb2.zip,.epub,.txt,.html,.htm,.xhtml,.zip';

/**
 * @param {string} name   имя файла
 * @param {ArrayBuffer} buf содержимое
 */
export async function parseBook(name, buf) {
  const ext = extOf(name);
  if (UNSUPPORTED.has(ext)) {
    throw new Error(`Формат .${ext} пока не поддерживается. Откройте FB2, EPUB, TXT, HTML или ZIP с ними.`);
  }
  const u8 = new Uint8Array(buf);
  if (u8.length === 0) throw new Error('Файл пустой');

  if (u8[0] === 0x50 && u8[1] === 0x4b) {
    const zip = await openZip(buf);
    if (zip.has('META-INF/container.xml')) return parseEPUB(zip, name);
    const candidates = zip.names.filter((n) => !n.endsWith('/') && /\.(fb2|epub|txt|html?|xhtml)$/i.test(n));
    if (!candidates.length) throw new Error('В архиве нет книг в поддерживаемом формате');
    const inner = candidates.find((n) => /\.fb2$/i.test(n)) || candidates[0];
    const data = await zip.read(inner);
    return parseBook(inner.split('/').pop(), toBuffer(data));
  }

  const head = new TextDecoder('latin1').decode(u8.subarray(0, 512)).toLowerCase();
  if (ext === 'fb2' || head.includes('<fictionbook')) return parseFB2(u8, name);
  if (['html', 'htm', 'xhtml'].includes(ext) || head.includes('<html') || head.includes('<!doctype html')) {
    return parseHTML(u8, name);
  }
  return parseTXT(u8, name);
}
