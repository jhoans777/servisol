/* Servisol Group · Puente con la impresora (window.ServisolImpresora).
   Hoy imprime con el navegador (window.print). Cuando esté la app de Android para la GOOJPRT PT-210, la app solo tiene que
   poner UNA de estas dos cosas y las páginas no cambian:
     1. window.ServisolAndroid = { imprimir(json) }        ← un @JavascriptInterface sirve tal cual
     2. ServisolImpresora.registrar({ nombre, imprimir })  ← imprimir recibe el mismo texto JSON
   `imprimir` devuelve (o promete) false si no pudo; entonces se usa el navegador.
   El JSON: { version: 1, anchoMm: 58, letras: 32, lineas: ['…'], qr: '…' | null, escpos: 'base64' }
     escpos  son los bytes listos para mandar por Bluetooth (ESC/POS): letra CP850, negrilla, centrado, y el logo, el QR y la firma como dibujo.
             En 80 mm (DigitalPos DIG-E200I) termina cortando el papel; la de 58 mm no tiene cuchilla. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const T = () => (nodo ? require('./tiquete-termico.js') : raiz.TiqueteTermico);
  const Q = () => (nodo ? require('./qr.js') : raiz.ServisolQR);
  const CP850 = { á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a, Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, '¿': 0xa8, '¡': 0xad, '³': 0xfc, '²': 0xfd, '°': 0xf8, '·': 0xfa, º: 0xa7, ª: 0xa6 };
  const letras = (t) => [...String(t)].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : CP850[c] ?? 0x3f));
  // Un dibujo como imagen (GS v 0): sirve en cualquier impresora ESC/POS. negro(x, y) dice si ese punto se pinta
  const dibujo = (w, h, negro) => {
    const ancho = Math.ceil(w / 8), out = [0x1d, 0x76, 0x30, 0, ancho & 255, ancho >> 8, h & 255, h >> 8];
    for (let y = 0; y < h; y++) for (let b = 0; b < ancho; b++) { let v = 0; for (let i = 0; i < 8; i++) if (negro(b * 8 + i, y)) v |= 128 >> i; out.push(v); }
    return out;
  };
  // El logo (js/logo-termico.js) ya viene en puntos de 8 en 8. Si la página no lo cargó, el tiquete sale sin él
  const dibujoLogo = () => {
    const L = nodo ? require('./logo-termico.js') : raiz.LOGO_TERMICO; if (!L) return [];
    const b = nodo ? Buffer.from(L.puntos, 'base64') : Uint8Array.from(atob(L.puntos), (c) => c.charCodeAt(0));
    return dibujo(L.ancho, L.alto, (x, y) => b[y * L.ancho / 8 + (x >> 3)] & (128 >> (x & 7)));
  };
  const dibujoQr = (texto) => {
    const m = Q().matriz(texto), e = Math.max(3, Math.floor(200 / (m.length + 4))), n = (m.length + 4) * e;
    return dibujo(n, n, (x, y) => m[Math.floor(y / e) - 2]?.[Math.floor(x / e) - 2]);
  };
  // La firma ('M x y L x y…' de js/firma.js): 48 x 12 mm a 8 puntos por mm, centrada y apoyada en la raya de abajo
  const dibujoFirma = (trazos) => {
    const W = 384, H = 96, G = 2, ls = String(trazos).split('M').slice(1).map((s) => s.split('L').map((p) => p.trim().split(/\s+/).map(Number))), ps = ls.flat();
    if (!ps.length || ps.some((p) => p.length !== 2 || !p.every(Number.isFinite))) return [];
    const an = Math.max(1, ...ps.map((p) => p[0])), al = Math.max(1, ...ps.map((p) => p[1])), k = Math.min((W - 2 * G) / an, (H - 2 * G) / al), x0 = (W - an * k) / 2, y0 = H - G - al * k, puntos = new Uint8Array(W * H);
    const pinta = (cx, cy) => { for (let y = Math.max(0, Math.ceil(cy - G)); y <= Math.min(H - 1, cy + G); y++) for (let x = Math.max(0, Math.ceil(cx - G)); x <= Math.min(W - 1, cx + G); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= G * G) puntos[y * W + x] = 1; };
    for (const l of ls) l.forEach(([a, b], i) => {
      const [c, d] = l[Math.max(0, i - 1)], pasos = Math.max(1, Math.ceil(Math.hypot(a - c, b - d) * k));
      for (let j = 0; j <= pasos; j++) pinta(x0 + (c + (a - c) * j / pasos) * k, y0 + (d + (b - d) * j / pasos) * k);
    });
    return dibujo(W, H, (x, y) => puntos[y * W + x]);
  };
  const escpos = (lista, anchoMm = 58) => {
    const w = T().anchoDe(anchoMm), out = [0x1b, 0x40, 0x1b, 0x74, 2]; // empezar de cero, letra CP850
    for (const r of lista) {
      if (r.logo) { const l = dibujoLogo(); if (l.length) out.push(0x1b, 0x61, 1, ...l, 10, 0x1b, 0x61, 0); continue; }
      if (r.qr) { out.push(0x1b, 0x61, 1, ...dibujoQr(r.qr), 10, 0x1b, 0x61, 0); continue; }
      if (r.firma) { out.push(0x1b, 0x61, 1, ...dibujoFirma(r.firma), 0x1b, 0x61, 0); continue; }
      // La letra grande es solo más alta: así siguen cabiendo las mismas letras por renglón
      out.push(0x1b, 0x45, r.n ? 1 : 0, 0x1d, 0x21, r.g ? 1 : 0);
      for (const l of T().texto([r], w).split('\n')) out.push(...letras(l), 10);
    }
    out.push(0x1b, 0x45, 0, 0x1d, 0x21, 0, 10, 10, 10);
    if (anchoMm >= 80) out.push(0x1d, 0x56, 0x42, 0); // avanza hasta la cuchilla y corta
    return Uint8Array.from(out);
  };
  const base64 = (b) => { if (nodo) return Buffer.from(b).toString('base64'); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
  const trabajo = (lista, anchoMm = 58) => ({ version: 1, anchoMm, letras: T().anchoDe(anchoMm), lineas: T().texto(lista, T().anchoDe(anchoMm)).split('\n'), qr: lista.find((r) => r.qr)?.qr || null, escpos: base64(escpos(lista, anchoMm)) });

  let puesto = null;
  const puente = () => puesto || (typeof raiz.ServisolAndroid?.imprimir === 'function' ? { nombre: 'Android', imprimir: (j) => raiz.ServisolAndroid.imprimir(j) } : null);
  // Devuelve por dónde salió: 'puente' o 'navegador'
  const imprimir = async (lista, { anchoMm = 58 } = {}) => {
    const p = puente();
    if (p) { try { if ((await p.imprimir(JSON.stringify(trabajo(lista, anchoMm)))) !== false) return 'puente'; } catch (e) { console.warn('[Impresora]', e); } }
    T().imprimir(lista, { anchoMm });
    return 'navegador';
  };
  const api = { registrar: (p) => { puesto = p; }, hayPuente: () => !!puente(), imprimir, trabajo, escpos };
  if (nodo) module.exports = api;
  else raiz.ServisolImpresora = api;
})(typeof window !== 'undefined' ? window : globalThis);
