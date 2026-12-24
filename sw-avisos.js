/* Servisol Group · Parqueadero: avisos en el celular y página sin señal.
   Una página solo puede tener un trabajador: este muestra los avisos de mensualidades y, con sw.js, guarda la copia para abrir sin internet.
   No guarda datos: esos los maneja la página (js/sin-senal.js). */
'use strict';
importScripts('sw.js'); // instala, activa y responde las páginas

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
