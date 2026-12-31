/* Servisol Group · Aviso «Esta sección necesita internet».
   Solo para las páginas que no trabajan sin señal: Inicio, Servi 10, Nómina, Usuarios y las del Portal de clientes. No guarda nada ni toca sus archivos o datos:
   con internet pasan igual que siempre; sin internet sale el aviso en vez del error del navegador.
   Lo registra js/zona.js. Servicios, Llenadero y Parqueadero tienen el suyo (sw.js) y no pasan por aquí. */
'use strict';
const PAGINAS = ['', 'index.html', 'servi10.html', 'nomina.html', 'usuarios.html', 'portal.html', 'clientes.html', 'drive.html'];
const AVISO = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin internet · Servisol</title>
<link rel="icon" href="data:,"><style>
:root{color-scheme:light;--fondo:#f4f7f7;--sup:#fff;--tinta:#16252b;--suave:#4f6169;--rojo:#c8161d;--borde:rgba(22,37,43,.12)}
html[data-tema=oscuro]{color-scheme:dark;--fondo:#081a1e;--sup:#0f282d;--tinta:#e2eef0;--suave:#9db4b9;--borde:rgba(207,233,236,.13)}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--fondo);color:var(--tinta);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{margin:16px;padding:28px 24px;max-width:340px;text-align:center;background:var(--sup);border-radius:18px;box-shadow:0 0 0 1px var(--borde)}
h1{margin:0 0 6px;font-size:21px;line-height:1.25}p{margin:0 0 20px;color:var(--suave)}
button{width:100%;min-height:50px;border:0;border-radius:12px;background:var(--rojo);color:#fff;font:inherit;font-weight:700}
</style><script>try{var t=localStorage.getItem('servisol-tema');if(t?t==='oscuro':matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.dataset.tema='oscuro'}catch(e){}</script></head>
<body><main><h1>Esta sección necesita internet.</h1><p>Revise la señal y vuelva a intentar.</p><button type="button" onclick="location.reload()">Reintentar</button></main></body></html>`;
const aviso = () => new Response(AVISO, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('fetch', (e) => {
  const q = e.request;
  if (q.mode !== 'navigate' || q.method !== 'GET') return;
  const base = new URL(self.registration.scope).pathname, u = new URL(q.url);
  if (!u.pathname.startsWith(base) || !PAGINAS.includes(u.pathname.slice(base.length))) return;
  e.respondWith(navigator.onLine === false ? aviso() : fetch(q).catch(aviso));
});
