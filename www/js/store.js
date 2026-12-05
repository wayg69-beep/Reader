// Хранилище: библиотека и файлы книг в IndexedDB, настройки в localStorage.
// Если IndexedDB недоступна (например, приватный режим) — работаем в памяти.

let dbPromise = null;
const mem = { books: new Map(), files: new Map(), meta: new Map() };
let useMem = false;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (!('indexedDB' in globalThis)) {
      useMem = true;
      return resolve(null);
    }
    let req;
    try {
      req = indexedDB.open('alreader-web', 1);
    } catch {
      useMem = true;
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('books', { keyPath: 'id' });
      d.createObjectStore('files');
      d.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      useMem = true;
      resolve(null);
    };
    req.onblocked = () => {
      useMem = true;
      resolve(null);
    };
  });
  return dbPromise;
}

const asPromise = (req) =>
  new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });

async function getAll(storeName) {
  const db = await openDb();
  if (!db) return [...mem[storeName].values()];
  return asPromise(db.transaction(storeName).objectStore(storeName).getAll());
}

async function getOne(storeName, key) {
  const db = await openDb();
  if (!db) return mem[storeName].get(key);
  return asPromise(db.transaction(storeName).objectStore(storeName).get(key));
}

async function putOne(storeName, value, key) {
  const db = await openDb();
  if (!db) {
    mem[storeName].set(key ?? value.id, value);
    return;
  }
  const t = db.transaction(storeName, 'readwrite');
  const s = t.objectStore(storeName);
  if (key !== undefined) s.put(value, key);
  else s.put(value);
  await new Promise((res, rej) => {
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

async function delOne(storeName, key) {
  const db = await openDb();
  if (!db) {
    mem[storeName].delete(key);
    return;
  }
  const t = db.transaction(storeName, 'readwrite');
  t.objectStore(storeName).delete(key);
  await new Promise((res, rej) => {
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

export const library = {
  async list() {
    const all = await getAll('books');
    return all.sort((a, b) => (b.lastOpen || 0) - (a.lastOpen || 0));
  },
  get: (id) => getOne('books', id),
  save: (rec) => putOne('books', rec),
  async remove(id) {
    await delOne('books', id);
    await delOne('files', id);
  },
  putFile: (id, blob) => putOne('files', blob, id),
  getFile: (id) => getOne('files', id),
  getMeta: (key) => getOne('meta', key),
  putMeta: (key, value) => putOne('meta', value, key),
  delMeta: (key) => delOne('meta', key),
  get inMemory() {
    return useMem;
  },
};

export const prefs = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('alr.' + key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('alr.' + key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  },
};
