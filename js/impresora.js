/* Servisol Group · Puente con la impresora (window.ServisolImpresora).
   Hoy imprime con el navegador (window.print). Cuando esté la app de Android para la GOOJPRT PT-210, la app solo tiene que
   poner UNA de estas dos cosas y las páginas no cambian:
     1. window.ServisolAndroid = { imprimir(json) }        ← un @JavascriptInterface sirve tal cual
     2. ServisolImpresora.registrar({ nombre, imprimir })  ← imprimir recibe el mismo texto JSON
   `imprimir` devuelve (o promete) false si no pudo; entonces se usa el navegador.
   El JSON: { version: 1, anchoMm: 58, letras: 32, lineas: ['…'], qr: '…' | null, escpos: 'base64' }
     escpos  son los bytes listos para mandar por Bluetooth (ESC/POS): letra CP850, negrilla, centrado y el QR como dibujo. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const T = () => (nodo ? require('./tiquete-termico.js') : raiz.TiqueteTermico);
  const Q = () => (nodo ? require('./qr.js') : raiz.ServisolQR);
  const CP850 = { á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a, Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, '¿': 0xa8, '¡': 0xad, '³': 0xfc, '²': 0xfd, '°': 0xf8, '·': 0xfa, º: 0xa7, ª: 0xa6 };
  const letras = (t) => [...String(t)].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : CP850[c] ?? 0x3f));
  // El QR como imagen (GS v 0): sirve en cualquier impresora ESC/POS
  const dibujoQr = (texto) => {
    const m = Q().matriz(texto), e = Math.max(3, Math.floor(200 / (m.length + 4))), n = (m.length + 4) * e, ancho = Math.ceil(n / 8), out = [0x1d, 0x76, 0x30, 0, ancho & 255, ancho >> 8, n & 255, n >> 8];
    for (let y = 0; y < n; y++) for (let b = 0; b < ancho; b++) { let v = 0; for (let i = 0; i < 8; i++) { const x = b * 8 + i; if (m[Math.floor(y / e) - 2]?.[Math.floor(x / e) - 2]) v |= 128 >> i; } out.push(v); }
    return out;
  };
  const escpos = (lista, anchoMm = 58) => {
    const w = T().anchoDe(anchoMm), out = [0x1b, 0x40, 0x1b, 0x74, 2]; // empezar de cero, letra CP850
    for (const r of lista) {
      if (r.qr) { out.push(0x1b, 0x61, 1, ...dibujoQr(r.qr), 10, 0x1b, 0x61, 0); continue; }
      // La letra grande es solo más alta: así siguen cabiendo las mismas letras por renglón
      out.push(0x1b, 0x45, r.n ? 1 : 0, 0x1d, 0x21, r.g ? 1 : 0);
      for (const l of T().texto([r], w).split('\n')) out.push(...letras(l), 10);
    }
    out.push(0x1b, 0x45, 0, 0x1d, 0x21, 0, 10, 10, 10);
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
