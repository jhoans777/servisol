/* Servisol Group · Entregas sin señal.
   Solo atiende entregas.html, y la dirección vieja remisiones.html, que lleva a ella (así se registra en js/remisiones/app.js): las demás páginas no pasan por aquí.
   - Con internet siempre se usa lo publicado, y se guarda una copia completa.
   - Sin internet (o si no contesta en 5 segundos) se abre la última copia completa: una copia nueva reemplaza a la anterior solo si bajó entera.
   - Los datos (Supabase) no pasan por aquí: los maneja la página.
   Si agrega un archivo a entregas.html, agréguelo también a ARCHIVOS (lo revisa pruebas/remisiones-offline.test.js). */
'use strict';
const COPIA = 'servisol-remisiones-1', LETRAS = 'servisol-letras-1';
const ARCHIVOS = ['entregas.html', 'remisiones.html', 'manifest.json', 'css/zona.css', 'css/remisiones.css', 'js/tema.js', 'js/vendor/supabase-2.120.0.js', 'js/vendor/jspdf-3.0.4.js', 'js/supabase.js', 'js/zona.js',
  'js/empresa.js', 'js/qr.js', 'js/tiquete-termico.js', 'js/impresora.js', 'js/parqueadero/excel.js', 'js/parqueadero/avisos.js', 'js/remisiones/calculos.js', 'js/remisiones/cola.js', 'js/remisiones/tiquete.js', 'js/remisiones/evidencia.js', 'js/remisiones/asignar.js', 'js/remisiones/documentos.js', 'js/remisiones/ventas.js',
  'js/remisiones/reportes.js', 'js/remisiones/vivo.js', 'js/remisiones/ajustes.js', 'js/remisiones/app.js', 'img/logo-servisol-nav.png', 'img/favicon.png', 'img/apple-touch-icon.png'];
const urlDe = (f) => new URL(f, self.registration.scope).href;
const deCopia = new Set(); // páginas que se abrieron con la copia: todo lo suyo sale de ahí

// Todo o nada: si un archivo falla, se queda la copia anterior
const guardarTodo = async () => {
  const rs = await Promise.all(ARCHIVOS.map(async (f) => { const r = await fetch(urlDe(f), { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return [urlDe(f), r]; }));
  const c = await caches.open(COPIA); await Promise.all(rs.map(([u, r]) => c.put(u, r)));
};
const guardada = async (u) => (await caches.open(COPIA)).match(u, { ignoreSearch: true });
const conLimite = (p, ms) => Promise.race([p, new Promise((_, mal) => setTimeout(() => mal(new Error('lento')), ms))]);

self.addEventListener('install', (e) => e.waitUntil(guardarTodo().then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('servisol-remisiones-') && k !== COPIA) await caches.delete(k);
  await self.clients.claim();
})()));

/* Los avisos al celular del jefe (SQL 82 y función "avisos"): se muestran y, al tocarlos, abren En vivo */
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.titulo || 'Entregas', { body: d.texto || 'Toque para ver.', icon: 'img/apple-touch-icon.png', badge: 'img/favicon.png', lang: 'es', tag: d.tag || 'remisiones', renotify: true }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const abierta = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => new URL(c.url).pathname.endsWith('/entregas.html'));
    if (abierta) { abierta.postMessage('ver-vivo'); return abierta.focus(); }
    return self.clients.openWindow('entregas.html');
  })());
});

self.addEventListener('fetch', (e) => {
  const q = e.request, u = new URL(q.url);
  if (q.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    return e.respondWith((async () => { const c = await caches.open(LETRAS), ya = await c.match(q); if (ya) return ya; const r = await fetch(q); if (r.ok || r.type === 'opaque') c.put(q, r.clone()); return r; })());
  }
  if (u.origin !== self.location.origin) return;
  if (q.mode === 'navigate') {
    return e.respondWith((async () => {
      try { const r = await conLimite(fetch(q), 5000); if (r.status >= 500) throw new Error('servidor'); if (r.ok) e.waitUntil(guardarTodo().catch(() => {})); return r; }
      catch (err) { const ya = await guardada(urlDe(u.pathname.endsWith('/remisiones.html') ? 'remisiones.html' : 'entregas.html')); if (!ya) throw err; deCopia.add(e.resultingClientId); return ya; }
    })());
  }
  e.respondWith((async () => {
    const ya = await guardada(q.url);
    if (ya && deCopia.has(e.clientId)) return ya;
    try { return await conLimite(fetch(q), ya ? 8000 : 60000); } catch (err) { if (ya) return ya; throw err; }
  })());
});
