/* Servisol Group · Remisiones: el tiquete en PDF de 80 mm, para enviar o imprimir.
   Lleva los mismos campos de la remisión de papel. No es factura electrónica de la DIAN.
   Aquí solo se arma el archivo; los datos y los botones están en app.js. */
(() => {
  'use strict';
  const LIB = 'https://cdn.jsdelivr.net/npm/jspdf@3.0.4/dist/jspdf.umd.min.js';
  const TZ = { timeZone: 'America/Bogota' };
  const EMPRESA = window.SERVISOL_EMPRESA.lineas; // js/empresa.js
  const W = 80, M = 5, ANCHO = W - 2 * M;
  // La letra del PDF solo tiene los caracteres del español
  const limpio = (t) => String(t ?? '').replace(/[   ]/g, ' ').replace(/[–—−]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\n -~¡-ÿ]/g, '');
  const fecha = (t) => { const [a, m, d] = new Date(t).toLocaleDateString('en-CA', TZ).split('-'); return `${d}-${m}-${a}`; };
  const hora = (t) => limpio(new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }));
  const num = (n) => Number(n || 0).toLocaleString('es-CO');

  let lib = null;
  const cargar = () => (lib = lib || new Promise((ok, mal) => {
    if (window.jspdf) return ok(window.jspdf.jsPDF);
    const s = document.createElement('script'); s.src = LIB;
    s.onload = () => ok(window.jspdf.jsPDF);
    s.onerror = () => { lib = null; s.remove(); mal(new Error('network')); };
    document.head.appendChild(s);
  }));

  const dibujar = (p, r) => {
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
    centro('Servisol Group', 16, true, 6);
    EMPRESA.forEach((l) => centro(l, 8.5, false, 3.9));
    y += 2; raya();
    centro(`REMISIÓN No. ${r.numero}`, 14, true, 6);
    if (r.estado === 'anulada') centro('ANULADA', 18, true, 7);
    raya();
    fila('Fecha', fecha(r.entregado_en)); fila('Ciudad', r.ciudad); fila('Señor(es)', r.cliente); fila('Dirección', r.direccion);
    fila('Teléfono', r.telefono); fila('Transportador', r.transportador); fila('Conductor', r.conductor_nombre); fila('Placa', String(r.placa).replace(/^([A-Z]{3})(\d{3})$/, '$1-$2'));
    raya();
    letra(8.5); p.text('Descripción', M, y); p.text('Cantidad', W - M, y, { align: 'right' }); y += 5;
    r.items.forEach((i) => {
      letra(10.5, true);
      const c = limpio(`${num(i.cantidad)} ${i.unidad}`), ls = p.splitTextToSize(limpio(i.servicio), ANCHO - p.getTextWidth(c) - 3);
      p.text(c, W - M, y, { align: 'right' });
      ls.forEach((l) => { p.text(l, M, y); y += 4.8; });
    });
    y += 1; fila('Hora entrega', hora(r.entregado_en)); fila('Hora salida', hora(r.salio_en));
    raya();
    letra(9); p.text('Observaciones:', M, y); y += 4.6;
    letra(9, true); p.splitTextToSize(limpio(r.observaciones) || '-', ANCHO).forEach((l) => { p.text(l, M, y); y += 4.6; });
    raya();
    ['Despachado por', 'Transportado por', 'Recibido por (firma y sello)'].forEach((t, i) => {
      y += i === 2 ? 20 : 13;
      p.setLineWidth(0.3); p.line(M, y, W - M, y);
      letra(8.5); p.text(t, M, y + 4); y += 6;
    });
    return y + 5;
  };

  const hacer = async (r) => {
    const J = await cargar();
    const alto = dibujar(new J({ unit: 'mm', format: [W, 900] }), r); // una pasada para medir el largo
    const p = new J({ unit: 'mm', format: [W, Math.max(alto, W + 1)] });
    dibujar(p, r);
    return new File([p.output('blob')], `Remision-${r.numero}.pdf`, { type: 'application/pdf' });
  };
  window.RemTiquete = { hacer };
})();
