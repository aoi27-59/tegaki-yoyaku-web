// ネットがなくても開けるように、アプリ本体を iPad に保存しておく仕組み(サービスワーカー)。
// 予約データは扱わない(予約は IndexedDB にあり、ここは画面とプログラムだけ)。
// ネットにつながるときは新しい版を取りにいき、つながらないときは保存しておいた版を使う。
const CACHE = 'tegaki-yoyaku-v5';
const FILES = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'fonts/fonts.css', 'fonts/noto-0.woff2', 'fonts/noto-1.woff2', 'fonts/noto-2.woff2', 'fonts/noto-3.woff2', 'fonts/noto-4.woff2', 'fonts/noto-5.woff2', 'fonts/noto-6.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
