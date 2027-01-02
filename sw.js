/* Servisol Group · Servicios, Llenadero y Parqueadero sin señal.
   Cada página se registra aparte y guarda SOLO lo suyo, en su propia copia: entregas.html (y la dirección vieja remisiones.html, que lleva a ella),
   llenadero.html y parqueadero.html. El Parqueadero lo carga desde sw-avisos.js, porque allí también llegan los avisos de mensualidades.
   Las demás páginas (Servi 10, Nómina, Usuarios, Inicio) no pasan por aquí: necesitan internet (sw-internet.js).
   - Con internet siempre se usa lo publicado, y se guarda una copia completa.
   - Sin internet (o si no contesta en 5 segundos) se abre la última copia completa: una copia nueva reemplaza a la anterior solo si bajó entera.
   - Los datos (Supabase) no pasan por aquí: los maneja la página.
   Si agrega un archivo a una de esas páginas, agréguelo también a su lista (lo revisan pruebas/remisiones-offline.test.js y pruebas/sin-senal.test.js). */
'use strict';
const LETRAS = 'servisol-letras-1';
const ARCHIVOS = ['entregas.html', 'remisiones.html', 'manifest.json', 'css/zona.css', 'css/barra.css', 'css/remisiones.css', 'js/tema.js', 'js/vendor/supabase-2.120.0.js', 'js/vendor/jspdf-3.0.4.js', 'js/supabase.js', 'js/barra.js', 'js/zona.js',
  'js/firma.js', 'js/empresa.js', 'js/qr.js', 'js/logo-termico.js', 'js/logo-servicom.js', 'js/tiquete-termico.js', 'js/impresora.js', 'js/parqueadero/excel.js', 'js/parqueadero/avisos.js', 'js/remisiones/calculos.js', 'js/remisiones/cola.js', 'js/remisiones/tiquete.js', 'js/remisiones/evidencia.js', 'js/remisiones/asignar.js', 'js/remisiones/documentos.js', 'js/remisiones/ventas.js', 'js/remisiones/clientes.js',
  'js/remisiones/reportes.js', 'js/remisiones/vivo.js', 'js/remisiones/ajustes.js', 'js/drive/estado.js', 'js/remisiones/carpeta.js', 'js/remisiones/app.js', 'img/logo-servisol-nav.png', 'img/favicon.png', 'img/apple-touch-icon.png'];
const COMUNES = ['css/zona.css', 'css/barra.css', 'js/tema.js', 'js/vendor/supabase-2.120.0.js', 'js/supabase.js', 'js/barra.js', 'js/zona.js', 'js/sin-senal.js', 'js/mi-turno.js', 'js/empresa.js', 'js/tiquete-termico.js', 'js/turnos-caja.js', 'js/parqueadero/excel.js',
  'img/logo-servisol-nav.png', 'img/favicon.png', 'img/apple-touch-icon.png'];
const ARCHIVOS_LLENADERO = ['llenadero.html', 'js/logo-termico.js', 'manifest-llenadero.json', 'css/llenadero-placas.css', 'css/llenadero-remision.css', 'css/llenadero-empresas.css', 'css/llenadero-informes.css', 'css/llenadero-mes.css', 'js/vendor/jspdf-3.0.4.js', 'js/firma.js', 'js/impresora.js',
  'js/llenadero/medidor.js', 'js/llenadero/reportes.js', 'js/llenadero/precios.js', 'js/logo-servicom.js', 'js/llenadero/comprobantes.js', 'js/llenadero/remision.js', 'js/llenadero/capacidad.js', 'js/llenadero/empresa-campo.js', 'js/llenadero/placas.js', 'js/llenadero/cuenta.js',
  'js/llenadero/soporte.js', 'js/drive/estado.js', 'js/llenadero/fotos.js', 'js/llenadero/pago-viajes.js', 'js/llenadero/empresas.js', 'js/llenadero/nuevo-cliente.js', 'js/llenadero/carpeta.js', 'js/llenadero/recibos-carpeta.js', 'js/llenadero/pagos-recientes.js', 'js/llenadero/mes.js', 'js/llenadero/informes.js', 'js/llenadero/cierre-dia.js', 'js/llenadero/app.js', ...COMUNES];
const ARCHIVOS_PARQUEADERO = ['parqueadero.html', 'manifest-parqueadero.json', 'css/parqueadero.css', 'js/parqueadero/cobro.js', 'js/parqueadero/cuenta-cobro.js', 'js/parqueadero/reparto.js', 'js/parqueadero/turnos.js', 'js/parqueadero/excel-turnos.js',
  'js/drive/estado.js', 'js/parqueadero/respaldo.js', 'js/firma.js', 'js/parqueadero/recibo.js', 'js/parqueadero/logo-servi10.js', 'js/impresora.js', 'js/parqueadero/avisos.js', 'js/parqueadero/reportes.js', 'js/parqueadero/reporte-dia.js', 'js/parqueadero/app.js', ...COMUNES];
// Al cambiar una lista se sube el número de su copia
const PAGINAS = {
  'entregas.html': { copia: 'servisol-remisiones-9', archivos: ARCHIVOS },
  'llenadero.html': { copia: 'servisol-llenadero-9', archivos: ARCHIVOS_LLENADERO },
  'parqueadero.html': { copia: 'servisol-parqueadero-10', archivos: ARCHIVOS_PARQUEADERO },
};
const PAGINA = Object.keys(PAGINAS).find((p) => self.registration.scope.endsWith('/' + p)) || 'entregas.html';
const COPIA = PAGINAS[PAGINA].copia, FAMILIA = COPIA.replace(/\d+$/, '');
const urlDe = (f) => new URL(f, self.registration.scope).href;
const deCopia = new Set(); // páginas que se abrieron con la copia: todo lo suyo sale de ahí

// Todo o nada: si un archivo falla, se queda la copia anterior
const guardarTodo = async () => {
  const rs = await Promise.all(PAGINAS[PAGINA].archivos.map(async (f) => { const r = await fetch(urlDe(f), { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return [urlDe(f), new Response(await r.blob(), { headers: r.headers })]; })); // se baja completo aquí: a medio bajar, unos archivos trancan a los otros
  const c = await caches.open(COPIA); await Promise.all(rs.map(([u, r]) => c.put(u, r)));
};
const guardada = async (u) => (await caches.open(COPIA)).match(u, { ignoreSearch: true });
const conLimite = (p, ms) => Promise.race([p, new Promise((_, mal) => setTimeout(() => mal(new Error('lento')), ms))]);

// Los avisos del Parqueadero no pueden depender de que baje la copia: si falla, se guarda la próxima vez que se abra la página
self.addEventListener('install', (e) => e.waitUntil(guardarTodo().catch((err) => { if (PAGINA !== 'parqueadero.html') throw err; }).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(FAMILIA) && k !== COPIA) await caches.delete(k);
  await self.clients.claim();
})()));

/* Los avisos al celular del jefe (SQL 82 y función "avisos"): se muestran y, al tocarlos, abren En vivo (los del Parqueadero están en sw-avisos.js) */
if (PAGINA === 'entregas.html') {
  self.addEventListener('push', (e) => {
    let d = {}; try { d = e.data.json(); } catch {}
    e.waitUntil(self.registration.showNotification(d.titulo || 'Servicios', { body: d.texto || 'Toque para ver.', icon: 'img/apple-touch-icon.png', badge: 'img/favicon.png', lang: 'es', tag: d.tag || 'remisiones', renotify: true }));
  });
  self.addEventListener('notificationclick', (e) => {
    e.notification.close();
    e.waitUntil((async () => {
      const abierta = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => new URL(c.url).pathname.endsWith('/entregas.html'));
      if (abierta) { abierta.postMessage('ver-vivo'); return abierta.focus(); }
      return self.clients.openWindow('entregas.html');
    })());
  });
}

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
      catch (err) { const ya = await guardada(urlDe(PAGINA === 'entregas.html' && u.pathname.endsWith('/remisiones.html') ? 'remisiones.html' : PAGINA)); if (!ya) throw err; deCopia.add(e.resultingClientId); return ya; }
    })());
  }
  e.respondWith((async () => {
    const ya = await guardada(q.url);
    if (ya && deCopia.has(e.clientId)) return ya;
    try { return await conLimite(fetch(q), ya ? 8000 : 60000); } catch (err) { if (ya) return ya; throw err; }
  })());
});
