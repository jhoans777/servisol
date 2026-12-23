/* Servisol Group · Avisos del Parqueadero en el celular.
   Solo muestra el aviso y, al tocarlo, abre la lista. No guarda páginas ni datos (eso lo hace sw.js, solo en Remisiones). */
'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.titulo || 'Parqueadero', {
    body: d.texto || 'Revise las mensualidades.', icon: 'img/apple-touch-icon.png', badge: 'img/favicon.png', lang: 'es', tag: 'parq-mensualidades', renotify: true,
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const abierta = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => new URL(c.url).pathname.endsWith('/parqueadero.html'));
    if (abierta) { abierta.postMessage('ver-avisos'); return abierta.focus(); }
    return self.clients.openWindow('parqueadero.html#avisos');
  })());
});
