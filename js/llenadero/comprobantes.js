/* Servisol Group · Llenadero: comprobantes en PDF (uno por venta, o uno por empresa con todo el día).
   Son comprobantes internos: no reemplazan la factura electrónica de la DIAN.
   Aquí solo se arma el archivo; los datos y los botones están en app.js. */
(() => {
  'use strict';
  const LIB = 'https://cdn.jsdelivr.net/npm/jspdf@3.0.4/dist/jspdf.umd.min.js';
  const TZ = { timeZone: 'America/Bogota' };
  const PET = [11, 79, 86], TINTA = [22, 37, 43], SUAVE = [79, 97, 105], TINTE = [232, 244, 245];
  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const plata = (n) => '$ ' + num(n);
  // La letra del PDF solo tiene los caracteres del español
  const limpio = (t) => String(t ?? '').replace(/[   ]/g, ' ').replace(/[–—−]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^ -~¡-ÿ]/g, '');
  const hora = (t) => limpio(new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }));
  const fechaLarga = (f) => limpio(new Date(f + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
  const cifra = (n) => String(n).padStart(5, '0');
  const numero = (d) => (d.numero == null ? '' : 'N.º ' + cifra(d.numero));
  // Si se cobró un valor a mano que no da exacto, no se inventa un precio por m³
  const precio = (d) => (d.m3 && Number.isInteger(d.valor / d.m3) ? plata(d.valor / d.m3) : '');
  const pago = (d) => (d.modo === 'Crédito' ? 'Crédito' : d.medio === 'Transferencia' ? 'Transferencia' : 'Efectivo');

  let lib = null, logo;
  const cargar = () => (lib = lib || new Promise((ok, mal) => {
    if (window.jspdf) return ok(window.jspdf.jsPDF);
    const s = document.createElement('script'); s.src = LIB;
    s.onload = () => ok(window.jspdf.jsPDF);
    s.onerror = () => { lib = null; s.remove(); mal(new Error('sin conexión')); };
    document.head.appendChild(s);
  }));
  const cargarLogo = async () => {
    if (logo !== undefined) return logo;
    try {
      const im = new Image(); im.src = 'img/logo-servisol-nav.png'; await im.decode();
      const c = document.createElement('canvas'); c.width = 560; c.height = 225;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 560, 225); x.drawImage(im, 0, 0, 560, 225);
      logo = c.toDataURL('image/png');
    } catch { logo = null; }
    return logo;
  };

  const letra = (p, t, color, estilo = 'normal') => { p.setFont('helvetica', estilo); p.setFontSize(t); p.setTextColor(...color); };
  const corta = (p, t, ancho) => {
    let s = limpio(t);
    if (p.getTextWidth(s) <= ancho) return s;
    while (s && p.getTextWidth(s + '...') > ancho) s = s.slice(0, -1);
    return s + '...';
  };
  const der = { align: 'right' };
  const AVISO = 'Comprobante interno. No reemplaza la factura electrónica de venta.';
  const encabezado = async (p, W, m, titulo, sub) => {
    const l = await cargarLogo();
    if (l) p.addImage(l, 'PNG', m, 7, 34, 13.7); else { letra(p, 15, PET, 'bold'); p.text('Servisol Group', m, 17); }
    letra(p, 7.5, SUAVE); const E = window.SERVISOL_EMPRESA?.lineas || []; // js/empresa.js
    p.text(limpio(E.length ? `${E[0]} · ${E[1]}` : 'Servisol Group'), m, 25.5);
    letra(p, 11, PET, 'bold'); p.text(titulo, W - m, 14, der);
    if (sub) { letra(p, 10, TINTA, 'bold'); p.text(sub, W - m, 20, der); }
    p.setDrawColor(...PET); p.setLineWidth(0.5); p.line(m, 29, W - m, 29);
  };
  const paraNombre = (t) => limpio(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const archivo = (p, nombre) => new File([p.output('blob')], nombre, { type: 'application/pdf' });

  /* Un despacho: hoja pequeña (A6), fácil de leer en el celular */
  const venta = async (d) => {
    const J = await cargar(), W = 105, m = 9, p = new J({ unit: 'mm', format: [W, 148] });
    await encabezado(p, W, m, 'Comprobante', numero(d));
    let y = 38;
    const fila = (a, b) => {
      if (!b) return;
      letra(p, 9, SUAVE); p.text(a, m, y);
      letra(p, 9.5, TINTA, 'bold'); p.text(corta(p, b, W - 2 * m - 27), W - m, y, der);
      y += 7.2;
    };
    fila('Fecha', fechaLarga(d.fecha)); fila('Hora', hora(d.ts)); fila('Cliente', d.emp);
    if (d.ec && d.ec !== d.emp) fila('Conductor', d.ec);
    fila('Placa', d.placa); fila('Observación', d.vale); fila('Producto', 'Agua');
    fila('Cantidad', `${num(d.m3)} m³`); fila('Precio por m³', precio(d)); fila('Forma de pago', pago(d));
    y += 1; p.setFillColor(...TINTE); p.roundedRect(m, y, W - 2 * m, 17, 3, 3, 'F');
    letra(p, 10, PET); p.text(d.modo === 'Crédito' ? 'Total por pagar' : 'Total pagado', m + 5, y + 10.5);
    letra(p, 17, PET, 'bold'); p.text(plata(d.valor), W - m - 5, y + 11.3, der);
    letra(p, 7, SUAVE); p.text('Atendió: ' + corta(p, d.operador, 60), m, 137); p.text(AVISO, m, 141.5);
    return archivo(p, `Comprobante-${d.numero ?? paraNombre(d.placa)}-${paraNombre(d.emp)}.pdf`);
  };

  /* Todo lo de una empresa en un día: hoja carta */
  const dia = async (g) => {
    const J = await cargar(), W = 216, H = 279, m = 16, p = new J({ unit: 'mm', format: 'letter' });
    await encabezado(p, W, m, 'Resumen de ventas', 'Ventas del día');
    letra(p, 9, SUAVE); p.text('Cliente', m, 38);
    letra(p, 15, TINTA, 'bold'); p.text(corta(p, g.nombre, W - 2 * m), m, 45);
    letra(p, 10, SUAVE); p.text(fechaLarga(g.fecha), m, 51.5);
    const X = { n: m + 3, h: m + 22, p: m + 45, v: m + 68, g: m + 106, m: m + 138, u: m + 160, t: W - m - 3 };
    let y = 58;
    const cabeza = () => {
      p.setFillColor(...PET); p.rect(m, y, W - 2 * m, 8, 'F');
      letra(p, 8.5, [255, 255, 255], 'bold');
      [['Comp.', X.n], ['Hora', X.h], ['Placa', X.p], ['Observación', X.v], ['Pago', X.g]].forEach(([t, x]) => p.text(t, x, y + 5.4));
      [['m³', X.m], ['Precio', X.u], ['Total', X.t]].forEach(([t, x]) => p.text(t, x, y + 5.4, der));
      y += 8;
    };
    cabeza();
    for (const d of g.lista) {
      if (y > H - 30) { p.addPage(); y = 16; cabeza(); }
      letra(p, 9, TINTA);
      p.text(d.numero == null ? '-' : cifra(d.numero), X.n, y + 5.4); p.text(hora(d.ts), X.h, y + 5.4); p.text(limpio(d.placa), X.p, y + 5.4);
      p.text(num(d.m3), X.m, y + 5.4, der); p.text(precio(d) || '-', X.u, y + 5.4, der);
      letra(p, 8, SUAVE); p.text(corta(p, d.vale, 36), X.v, y + 5.4); p.text(pago(d), X.g, y + 5.4);
      letra(p, 9, TINTA, 'bold'); p.text(plata(d.valor), X.t, y + 5.4, der);
      y += 8; p.setDrawColor(220, 228, 230); p.setLineWidth(0.2); p.line(m, y, W - m, y);
    }
    const mixto = g.pagado > 0 && g.credito > 0, alto = mixto ? 28 : 21;
    if (y + alto > H - 24) { p.addPage(); y = 10; }
    y += 7; p.setFillColor(...TINTE); p.roundedRect(W - m - 92, y, 92, alto, 3, 3, 'F');
    const fila = (a, b, grande) => {
      letra(p, grande ? 11 : 9.5, grande ? PET : SUAVE, grande ? 'bold' : 'normal'); p.text(a, W - m - 87, y + 7.5);
      letra(p, grande ? 15 : 10, grande ? PET : TINTA, 'bold'); p.text(b, W - m - 5, y + 7.5, der);
      y += grande ? 9 : 7.5;
    };
    fila(`${g.lista.length} ${g.lista.length === 1 ? 'viaje' : 'viajes'} · ${num(g.m3)} m³`, plata(g.total));
    if (mixto) fila('Ya pagado', plata(g.pagado));
    fila(g.credito ? 'Total por pagar' : 'Total pagado', plata(g.credito || g.pagado), true);
    const hojas = p.getNumberOfPages();
    for (let i = 1; i <= hojas; i++) {
      p.setPage(i); letra(p, 7.5, SUAVE); p.text(AVISO, m, H - 10);
      if (hojas > 1) p.text(`${i} de ${hojas}`, W - m, H - 10, der);
    }
    return archivo(p, `Ventas-${g.fecha}-${paraNombre(g.nombre)}.pdf`);
  };

  /* Ventas de un día agrupadas por empresa. Las particulares van por placa. */
  const agrupar = (disp, fecha, norm) => {
    const gs = new Map();
    for (const d of disp) {
      if (d.fecha !== fecha) continue;
      const part = norm(d.emp) === 'particular' || !d.emp, k = part ? 'p:' + d.placa : 'e:' + norm(d.emp);
      const g = gs.get(k) || { clave: k, nombre: part ? `Particular ${d.placa}` : d.emp, fecha, lista: [], m3: 0, total: 0, credito: 0, pagado: 0 };
      g.lista.push(d); g.m3 += d.m3; g.total += d.valor;
      if (d.modo === 'Crédito') g.credito += d.valor; else g.pagado += d.valor;
      gs.set(k, g);
    }
    return [...gs.values()].sort((a, b) => (a.clave[0] === b.clave[0] ? a.nombre.localeCompare(b.nombre) : a.clave[0] === 'e' ? -1 : 1));
  };

  window.LlenComprobantes = { venta, dia, agrupar, numero };
})();
