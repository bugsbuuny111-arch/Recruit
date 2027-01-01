// Кешує лише оболонку. Дані кандидатів беруться із Supabase і тут не зберігаються.
const PRE = 'recruit-shell-', CACHE = PRE + 'v42';
const SHELL = ['./', './index.html', './city.js', './manifest.webmanifest', './rekrutacja-c-192.png', './rekrutacja-c-512.png', './rekrutacja-c-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PRE) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Число на іконці, поки застосунок закрито. Точне ставить сам застосунок, коли його відкривають
async function count(){ const c = await caches.open('recruit-badge'), n = (Number(await (await c.match('n'))?.text()) || 0) + 1; await c.put('n', new Response(String(n))); await self.navigator.setAppBadge?.(n); }
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch(x){}
  e.waitUntil(Promise.all([self.registration.showNotification(d.title || 'Rekrutacja', { body:d.body || '', icon:'./rekrutacja-c-192.png', lang:'uk' }), d.kind === 'apply' && count().catch(() => {}),
    self.clients.matchAll({ type:'window' }).then(l => l.forEach(c => c.postMessage('push')))]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type:'window', includeUncontrolled:true }).then(l => l[0] ? l[0].focus() : self.clients.openWindow('./')));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  e.respondWith(fetch(r, { cache: 'no-cache' }).then(res => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then(x => x.put(r, c)); } return res; }).catch(() => caches.match(r).then(x => x || (r.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
