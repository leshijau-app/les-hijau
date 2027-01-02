// Service worker: aplikasi tetap terbuka tanpa internet.
const CACHE = 'leshijau-v6';
const SHELL = ['./', './index.html', './js/config.js', './js/store.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/logo-header.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                       // sinkronisasi (POST) selalu ke jaringan
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // halaman sendiri: coba jaringan dulu agar versi baru langsung terpakai, jatuh ke cache saat offline
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)); return r; }).catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => { const c = res.clone(); caches.open(CACHE).then(x => x.put(req, c)); return res; })));
  }
});
