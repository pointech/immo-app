// Service worker : reçoit les notifications même quand l'application est fermée.
const CACHE = 'immo-alertes-v14';
const SHELL = ['./', 'index.html', 'app.js', 'style.css', 'config.js', 'zones.js', 'dedupe.js', 'match.js', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Réseau d'abord, cache si pas de connexion.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request)),
  );
});

// Pastille rouge sur l'icône : nombre de nouveaux biens depuis la dernière ouverture de l'app.
const BADGE_KEY = 'badge-count';
async function addToBadge(n) {
  const c = await caches.open('immo-badge');
  const old = await c.match(BADGE_KEY);
  const total = (old ? Number(await old.text()) || 0 : 0) + n;
  await c.put(BADGE_KEY, new Response(String(total)));
  if (self.navigator.setAppBadge) await self.navigator.setAppBadge(total).catch(() => {});
}

self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data?.text() }; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(data.title || 'Immo Alertes', {
      body: data.body || 'De nouveaux biens correspondent à vos critères.',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      image: data.image,
      tag: data.tag,
      renotify: Boolean(data.tag),   // son et vibration même si une notification du même type est déjà affichée
      silent: false,
      vibrate: [200, 100, 200],
      data: { url: data.url || './' },
    }),
    addToBadge(Number(data.count) || 1),
  ]));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.openWindow(target));
});
