// Servisol Group · Lo que usa la función "drive": nombres de los archivos y el recibo como imagen PNG, sin navegador.
// Lo une armar.mjs. TT, QR, EMP vienen de la página (js/tiquete-termico.js, js/qr.js, js/empresa.js); L son las letras y el logo (letras.json).
const piezas = (TT, QR, L) => {
  const TZ = 'America/Bogota';
  const dia = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
  const limpio = (t, largo, si) => String(t ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, largo).replace(/[. ]+$/, '') || si;
  // Los mismos nombres de la carpeta del computador: Servicios «26-12», Parqueadero «2026-12». Llenadero «26-12», con una carpeta para cada cosa
  const mesDe = (w) => (w.modulo === 'parqueadero' ? dia(w.fecha).slice(0, 7) : dia(w.fecha).slice(2, 7));
  const carpetaDe = (w) => mesDe(w) + (w.modulo !== 'llenadero' ? '' : w.datos.clase === 'venta' ? '/Transferencias' : '/Pagos de crédito');
  const nombre = (w) => {
    const d = w.datos;
    if (w.modulo === 'parqueadero') return `${limpio(d.empresa, 80, 'Particular')} - ${limpio(d.placa, 80, '')} - ${mesDe(w)}`;
    const [, m, x] = dia(w.fecha).split('-');
    if (w.modulo === 'llenadero') {
      const que = d.clase === 'venta' ? limpio(String(d.placa || '').replace(/-/g, ''), 12, 'Sin placa') : d.clase === 'pago' ? `Pago ${d.numero}` : 'Saldo a favor';
      return `${x}-${m} ${limpio(d.empresa, 60, 'Particular')} - ${que} - $ ${String(Math.round(Number(d.valor) || 0)).replace(/\B(?=(\d{3})+$)/g, '.')}`;
    }
    return `${x}-${m} ${limpio(d.cliente, 60, 'Sin nombre')} - No. ${d.numero}${w.tipo === 'foto' ? ' foto' : d.estado === 'anulada' ? ' ANULADO' : ''}`;
  };

  const abrir = async (t) => { const b = Uint8Array.from(atob(t), (c) => c.charCodeAt(0)); return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); };
  let hechas = null; const letras = () => (hechas = hechas || Promise.all([abrir(L.letras), abrir(L.logo.d)]));
  const crc = (() => { const T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }); return (b) => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
  // g: un número de 0 (blanco) a 15 (negro) por punto
  const png = async (g, w, h) => {
    const fila = Math.ceil(w / 2), datos = new Uint8Array((fila + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) datos[y * (fila + 1) + 1 + (x >> 1)] |= (15 - g[y * w + x]) << (x & 1 ? 0 : 4);
    if (w & 1) for (let y = 0; y < h; y++) datos[y * (fila + 1) + fila] |= 15;
    const z = new Uint8Array(await new Response(new Blob([datos]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    const parte = (n, d) => { const r = new Uint8Array(d.length + 12), v = new DataView(r.buffer); v.setUint32(0, d.length); for (let i = 0; i < 4; i++) r[4 + i] = n.charCodeAt(i); r.set(d, 8); v.setUint32(d.length + 8, crc(r.subarray(4, d.length + 8))); return r; };
    const cab = new Uint8Array(13), v = new DataView(cab.buffer); v.setUint32(0, w); v.setUint32(4, h); cab.set([4, 0, 0, 0, 0], 8); // 16 grises
    const ps = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), parte('IHDR', cab), parte('IDAT', z), parte('IEND', new Uint8Array())], out = new Uint8Array(ps.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of ps) { out.set(x, i); i += x.length; } return out;
  };

  // Los mismos renglones del tiquete que imprime Servicios (js/remisiones/tiquete.js), sin la firma registrada de nadie
  const renglones = (r, a) => {
    const l = TT.remision({ numero: r.numero, provisional: r.codigo_provisional, fecha: r.entregado_en, salida: r.salio_en, cliente: r.cliente, direccion: r.direccion, ciudad: r.ciudad, conductor: r.conductor_nombre,
      placa: String(r.placa).replace(/^([A-Z]{3})(\d{3})$/, '$1-$2'), items: r.items, observaciones: r.observaciones, recibe: r.recibe_nombre, cedula: r.recibe_cedula, firmada: !!r.firma_url, firma: null,
      lineas: a.tiquete_lineas || [], qr: a.tiquete_qr === false ? '' : `https://servisol.com.co/entregas.html?v=${r.id}`, anulada: r.estado === 'anulada' });
    return a.tiquete_ascii ? TT.sencillo(l) : l;
  };
  const recibo = async (r, a) => {
    const [F, G] = await letras(), ls = renglones(r, a), n = TT.anchoDe(a.papel_mm || 58), M = 28, W = n * L.w + M * 2, qr = ls.find((x) => x.qr)?.qr;
    const reng = ls.flatMap((x) => (x.qr || x.logo ? [] : TT.texto([x], n).split('\n').map((t) => ({ t, n: x.n })))), top = M + L.logo.h + 20, lado = 260, H = reng.length * L.h + top + M + (qr ? lado + 28 : 0), g = new Uint8Array(W * H);
    const punto = (B, i) => (i & 1 ? B[i >> 1] & 15 : B[i >> 1] >> 4);
    for (let y = 0, x0 = (W - L.logo.w) >> 1; y < L.logo.h; y++) for (let x = 0; x < L.logo.w; x++) g[(y + M) * W + x0 + x] = punto(G, y * L.logo.w + x);
    reng.forEach((f, j) => [...f.t.normalize('NFC').replace(/[\u00a0\u202f\u2009]/g, ' ')].forEach((l, i) => {
      if (l === ' ') return; let k = L.chars.indexOf(l); if (k < 0) k = L.chars.indexOf('?');
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) { const v = punto(F, (y + (f.n ? L.h : 0)) * L.an + k * L.w + x); if (v) g[(top + j * L.h + y) * W + M + i * L.w + x] = v; }
    }));
    if (qr) { const m = QR.matriz(qr), e = Math.floor(lado / m.length), x0 = (W - e * m.length) >> 1, y0 = top + reng.length * L.h + 14; m.forEach((f, j) => f.forEach((si, i) => { if (si) for (let y = 0; y < e; y++) g.fill(15, (y0 + j * e + y) * W + x0 + i * e, (y0 + j * e + y) * W + x0 + (i + 1) * e); })); }
    return png(g, W, H);
  };
  return { mesDe, carpetaDe, nombre, renglones, recibo };
};
if (typeof module !== 'undefined' && module.exports) module.exports = piezas;
