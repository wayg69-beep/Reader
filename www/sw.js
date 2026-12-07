// Service worker: кэширует оболочку приложения, чтобы читалка работала без интернета.
// Версию сборки и список файлов подставляет scripts/build.mjs.
const BUILD = "hl-marker-2";
let FILES = [];
try {
  FILES = JSON.parse("[\"./\",\"css/style.css\",\"icons/icon-192.png\",\"icons/icon-512.png\",\"icons/icon-maskable-512.png\",\"icons/icon.svg\",\"index.html\",\"js/app.js\",\"js/colorpicker.js\",\"js/config.js\",\"js/curl.js\",\"js/gestures.js\",\"js/highlight.js\",\"js/pagecount.js\",\"js/native.js\",\"js/parsers/epub.js\",\"js/parsers/fb2.js\",\"js/parsers/html.js\",\"js/parsers/index.js\",\"js/parsers/txt.js\",\"js/reader.js\",\"js/settings-ui.js\",\"js/settings.js\",\"js/snap.js\",\"js/store.js\",\"js/styles.js\",\"js/util.js\",\"js/zip.js\",\"manifest.webmanifest\"]");
} catch {
  /* режим разработки без сборки */
}
const CACHE = 'alreader-' + BUILD;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.length ? FILES : ['./']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('alreader-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req)
          .then((res) => {
            if (res.ok && FILES.length) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => caches.match('./')),
    ),
  );
});
