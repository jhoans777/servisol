/* Servisol Group · Servicios: el tiquete para imprimir (58 u 80 mm) y el PDF o la imagen para enviar.
   Todo funciona sin señal: las librerías están en js/vendor. No es factura electrónica de la DIAN.
   o: { ajustes, copia, km }. Los datos y los botones están en app.js. */
(() => {
  'use strict';
  const LIB = 'js/vendor/jspdf-3.0.4.js';
  const TZ = { timeZone: 'America/Bogota' };
  const EMPRESA = window.SERVISOL_EMPRESA.lineas; // js/empresa.js
  const W = 80, M = 5, ANCHO = W - 2 * M;
  const TT = window.TiqueteTermico;
  // Quien lee el QR con su cuenta de Servisol ve si el servicio es el mismo que está guardado
  const enlace = (r) => new URL('entregas.html?v=' + r.id, location.href).href;
  const placaTxt = (p) => String(p).replace(/^([A-Z]{3})(\d{3})$/, '$1-$2');
  const lineasDe = (o) => o?.ajustes?.tiquete_lineas || [];

  // La firma registrada de quien está conectado (js/firma.js): va en «Despachado por»
  const mia = () => window.Firma?.mia() || null;

  /* ---------- Tiquete térmico ---------- */
  const lista = (r, o = {}) => {
    const l = TT.remision({ numero: r.numero, provisional: r.codigo_provisional, fecha: r.entregado_en, salida: r.salio_en, cliente: r.cliente, direccion: r.direccion, ciudad: r.ciudad,
      conductor: r.conductor_nombre, placa: placaTxt(r.placa), km: o.km, items: r.items, observaciones: r.observaciones, recibe: r.recibe_nombre, cedula: r.recibe_cedula, firmada: !!r.firma_url, firma: o.archivo ? null : mia(), // la copia para la carpeta sale sola: no lleva la firma de quien tenga la página abierta
     
      lineas: lineasDe(o), qr: o.ajustes?.tiquete_qr === false ? '' : enlace(r), copia: o.copia, anulada: r.estado === 'anulada' });
    return o.ajustes?.tiquete_ascii ? TT.sencillo(l) : l;
  };
  const imprimir = (r, o = {}) => window.ServisolImpresora.imprimir(lista(r, o), { anchoMm: o.ajustes?.papel_mm || 58 });

  /* ---------- PDF de 80 mm ---------- */
  // La letra del PDF solo tiene los caracteres del español
  const limpio = (t) => String(t ?? '').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[–—−]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\n -~¡-ÿ]/g, '');
  const fecha = (t) => { const [a, m, d] = new Date(t).toLocaleDateString('en-CA', TZ).split('-'); return `${d}-${m}-${a}`; };
  const hora = (t) => limpio(new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }));
  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const titulo = (r) => (r.numero ? `No. ${r.numero}` : r.codigo_provisional || 'por enviar');

  let lib = null;
  const cargar = () => (lib = lib || new Promise((ok, mal) => {
    if (window.jspdf) return ok(window.jspdf.jsPDF);
    const s = document.createElement('script'); s.src = LIB;
    s.onload = () => ok(window.jspdf.jsPDF);
    s.onerror = () => { lib = null; s.remove(); mal(new Error('network')); };
    document.head.appendChild(s);
  }));

  const dibujar = (p, r, o) => {
    let y = 9;
    const letra = (t, negra) => { p.setFont('courier', negra ? 'bold' : 'normal'); p.setFontSize(t); p.setTextColor(0); };
    const centro = (t, tam, negra, alto) => { letra(tam, negra); p.splitTextToSize(limpio(t), ANCHO).forEach((l) => { p.text(l, W / 2, y, { align: 'center' }); y += alto; }); };
    const raya = () => { p.setLineDashPattern([1, 1], 0); p.setLineWidth(0.2); p.line(M, y - 2, W - M, y - 2); p.setLineDashPattern([], 0); y += 3; };
    // Si el dato no cabe al lado del nombre, sigue en otra línea
    const fila = (a, b, tam = 9) => {
      letra(tam); p.text(a, M, y);
      const x = M + p.getTextWidth(a) + 3;
      letra(tam, true);
      p.splitTextToSize(limpio(b) || '-', W - M - x).forEach((l) => { p.text(l, W - M, y, { align: 'right' }); y += 4.6; });
    };
    const L = window.LLEN_LOGO; // a color: js/logo-servicom.js
    p.addImage(L.datos, 'PNG', (W - 46) / 2, 4, 46, 46 * L.alto / L.ancho, 'logo', 'FAST'); y = 4 + 46 * L.alto / L.ancho + 5;
    (lineasDe(o).length ? lineasDe(o) : EMPRESA).forEach((l, i) => centro(l, i ? 8.5 : 9.5, !i, i ? 3.9 : 4.4));
    y += 2; raya();
    centro(`SERVICIO ${titulo(r)}`, 14, true, 6);
    if (!r.numero) centro('Número provisional: el oficial se asigna al enviarse.', 8.5, false, 3.9);
    else if (r.codigo_provisional) centro(`Provisional ${r.codigo_provisional}`, 8.5, false, 3.9);
    if (r.estado === 'anulada') centro('ANULADA', 18, true, 7);
    y += 1; raya();
    fila('Fecha', fecha(r.entregado_en)); fila('Ciudad', r.ciudad); fila('Señor(es)', r.cliente); fila('Dirección', r.direccion);
    if (r.telefono) fila('Teléfono', r.telefono);
    fila('Transportador', r.transportador); fila('Conductor', r.conductor_nombre); fila('Placa', placaTxt(r.placa));
    raya();
    letra(8.5); p.text('Descripción', M, y); p.text('Cantidad', W - M, y, { align: 'right' }); y += 5;
    r.items.forEach((i) => {
      letra(10.5, true);
      const c = limpio(`${num(i.cantidad)} ${i.unidad}`), ls = p.splitTextToSize(limpio(i.servicio), ANCHO - p.getTextWidth(c) - 3);
      p.text(c, W - M, y, { align: 'right' });
      ls.forEach((l) => { p.text(l, M, y); y += 4.8; });
    });
    y += 1; fila('Hora entrega', hora(r.entregado_en)); if (r.salio_en) fila('Hora salida', hora(r.salio_en));
    raya();
    letra(9); p.text('Observaciones:', M, y); y += 4.6;
    letra(9, true); p.splitTextToSize(limpio(r.observaciones) || '-', ANCHO).forEach((l) => { p.text(l, M, y); y += 4.6; });
    raya();
    const F = mia(), suya = F && F.nombre !== r.conductor_nombre ? `Firma: ${F.nombre}` : r.conductor_nombre;
    [['Despachado por', suya], ['Transportado por', ''], [o?.firma ? 'Recibido por' : 'Recibido por (firma y sello)', [r.recibe_nombre, r.recibe_cedula && `C.C. ${r.recibe_cedula}`].filter(Boolean).join(' · ')]].forEach(([t, quien], i) => {
      const alto = i === 2 ? 20 : 13;
      if (i === 2 && o?.firma) { try { p.addImage(o.firma, 'JPEG', M + 10, y + 1, 45, 18); } catch (e) { console.warn('[Servicios] firma', e); } }
      if (i === 0 && F) { window.Firma.pdf(p, F.trazos, M + 10, y - 1, 50, 13); p.setDrawColor(0); }
      y += alto;
      p.setLineWidth(0.3); p.line(M, y, W - M, y);
      letra(8.5); p.text(t, M, y + 4); y += 6;
      if (quien) { letra(9, true); p.splitTextToSize(limpio(quien), ANCHO).forEach((l) => { p.text(l, M, y + 2); y += 4.6; }); }
    });
    if (o?.ajustes?.tiquete_qr !== false) {
      const m = window.ServisolQR.matriz(enlace(r)), e = 24 / m.length, x0 = (W - 24) / 2; y += 4; p.setFillColor(0);
      m.forEach((f, j) => f.forEach((n, i) => { if (n) p.rect(x0 + i * e, y + j * e, e + 0.02, e + 0.02, 'F'); })); y += 28;
    }
    return y + 5;
  };
  const nombre = (r) => `Servicio-${r.numero || r.codigo_provisional || 'por-enviar'}`;
  const hacer = async (r, o = {}) => {
    const J = await cargar();
    const alto = dibujar(new J({ unit: 'mm', format: [W, 900] }), r, o); // una pasada para medir el largo
    const p = new J({ unit: 'mm', format: [W, Math.max(alto, W + 1)] });
    dibujar(p, r, o);
    return new File([p.output('blob')], `${nombre(r)}.pdf`, { type: 'application/pdf' });
  };

  /* ---------- Imagen: respaldo para WhatsApp cuando el celular no comparte PDF ---------- */
  const imagen = async (r, o = {}) => {
    const ls = lista(r, o), mm = o.ajustes?.papel_mm || 58, w = TT.anchoDe(mm), E = 2, L = 9.65, H = 21, M0 = 14, qr = ls.find((x) => x.qr)?.qr;
    const reng = ls.flatMap((x) => (x.qr || x.logo ? [] : x.firma ? [{ f: x.firma, t: '' }, { t: '' }, { t: '' }] : TT.texto([x], w).split('\n').map((t) => ({ t, n: x.n })))), lado = qr ? 130 : 0;
    const G = window.LOGO_TERMICO, aw = 230, ah = Math.round(aw * G.alto / G.ancho), top = M0 + ah + 10, dib = new Image(); dib.src = G.png; await dib.decode();
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = (w * L + M0 * 2) * E; c.height = (reng.length * H + top + M0 + (qr ? lado + 14 : 0)) * E;
    g.scale(E, E); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.textBaseline = 'top'; g.drawImage(dib, (w * L + M0 * 2 - aw) / 2, M0, aw, ah);
    reng.forEach((x, i) => { if (x.f) { g.lineWidth = 2; g.lineCap = g.lineJoin = 'round'; g.stroke(new Path2D(window.Firma.ruta(x.f, M0 + w * L / 2 - 110, top + i * H, 220, H * 3 + 12))); } g.font = `${x.n ? 700 : 400} 16px Consolas, "Roboto Mono", monospace`; [...x.t].forEach((l, j) => g.fillText(l, M0 + j * L, top + i * H)); });
    if (qr) { const m = window.ServisolQR.matriz(qr), e = lado / m.length, x0 = (w * L + M0 * 2 - lado) / 2, y0 = reng.length * H + top + 7; m.forEach((f, j) => f.forEach((n, i) => { if (n) g.fillRect(x0 + i * e, y0 + j * e, e + 0.3, e + 0.3); })); }
    const tipo = o.archivo ? 'jpeg' : 'png', b = await new Promise((ok) => c.toBlob(ok, `image/${tipo}`, 0.85));
    return new File([b], `${nombre(r)}.${o.archivo ? 'jpg' : 'png'}`, { type: `image/${tipo}` });
  };
  window.RemTiquete = { lista, imprimir, hacer, imagen, titulo };
})();
