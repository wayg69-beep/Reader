// Минимальный читатель ZIP (без зависимостей): хранение + deflate через DecompressionStream.
import { safeDecodeURI } from './util.js';

function decodeName(bytes, utf8Flag) {
  if (utf8Flag) return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('ibm866').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Этот браузер не умеет распаковывать ZIP (нет DecompressionStream)');
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function openZip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Файл не является ZIP-архивом');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);

  const entries = new Map();
  const lower = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true);
    const el = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = decodeName(u8.subarray(p + 46, p + 46 + nl), flags & 0x800);
    const entry = { name, method, csize, usize, off };
    entries.set(name, entry);
    lower.set(name.toLowerCase(), entry);
    p += 46 + nl + el + cl;
  }

  /** Поиск записи: точное имя → декодированное → без регистра. */
  function find(name) {
    return (
      entries.get(name) ||
      entries.get(safeDecodeURI(name)) ||
      lower.get(name.toLowerCase()) ||
      lower.get(safeDecodeURI(name).toLowerCase()) ||
      null
    );
  }

  async function read(nameOrEntry) {
    const e = typeof nameOrEntry === 'string' ? find(nameOrEntry) : nameOrEntry;
    if (!e) throw new Error('В архиве нет файла: ' + nameOrEntry);
    const lnl = dv.getUint16(e.off + 26, true);
    const lel = dv.getUint16(e.off + 28, true);
    const start = e.off + 30 + lnl + lel;
    const data = u8.subarray(start, start + e.csize);
    if (e.method === 0) return data.slice();
    if (e.method !== 8) throw new Error('Неподдерживаемый метод сжатия ZIP: ' + e.method);
    return inflateRaw(data);
  }

  return {
    names: [...entries.keys()],
    find,
    has: (n) => !!find(n),
    read,
  };
}
