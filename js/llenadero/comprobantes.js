/* Servisol Group · Llenadero: la remisión de cada despacho (PDF, vista previa e impresión; botones en remision.js)
   y el resumen en PDF de una empresa con todo el día.
   Son documentos internos: no reemplazan la factura electrónica de la DIAN.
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
  const cifra = (n) => String(n).padStart(4, '0');
  // Si se cobró un valor a mano que no da exacto, no se inventa un precio por m³
  const precio = (d) => (d.m3 && Number.isInteger(d.valor / d.m3) ? plata(d.valor / d.m3) : '');
  const pago = (d) => (d.modo === 'Crédito' ? (d.pago != null ? 'Crédito pagado' : 'Crédito') : d.medio === 'Transferencia' ? 'Transferencia' : 'Efectivo');

  let lib = null;
  const cargar = () => (lib = lib || new Promise((ok, mal) => {
    if (window.jspdf) return ok(window.jspdf.jsPDF);
    const s = document.createElement('script'); s.src = LIB;
    s.onload = () => ok(window.jspdf.jsPDF);
    s.onerror = () => { lib = null; s.remove(); mal(new Error('sin conexión')); };
    document.head.appendChild(s);
  }));
  const LOGO = window.LLEN_LOGO; // logo.js

  const letra = (p, t, color, estilo = 'normal') => { p.setFont('helvetica', estilo); p.setFontSize(t); p.setTextColor(...color); };
  const corta = (p, t, ancho) => {
    let s = limpio(t);
    if (p.getTextWidth(s) <= ancho) return s;
    while (s && p.getTextWidth(s + '...') > ancho) s = s.slice(0, -1);
    return s + '...';
  };
  const der = { align: 'right' };
  const AVISO = 'Comprobante interno. No reemplaza la factura electrónica de venta.';
  const encabezado = (p, W, m, titulo, sub) => {
    p.addImage(LOGO.datos, 'PNG', m, 5.5, 34, 34 * LOGO.alto / LOGO.ancho, 'logo', 'FAST');
    letra(p, 7.5, SUAVE); const E = window.SERVISOL_EMPRESA?.servisol || {}; // js/empresa.js
    p.text(limpio([E.razon || 'Servisol Group', E.nit && `NIT ${E.nit}`].filter(Boolean).join(' · ')), m, 25.5);
    letra(p, 11, PET, 'bold'); p.text(titulo, W - m, 14, der);
    if (sub) { letra(p, 10, TINTA, 'bold'); p.text(sub, W - m, 20, der); }
    p.setDrawColor(...PET); p.setLineWidth(0.5); p.line(m, 29, W - m, 29);
  };
  const paraNombre = (t) => limpio(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const archivo = (p, nombre) => new File([p.output('blob')], nombre, { type: 'application/pdf' });

  /* Todo lo de una empresa en un día: hoja carta */
  const dia = async (g) => {
    const J = await cargar(), W = 216, H = 279, m = 16, p = new J({ unit: 'mm', format: 'letter' });
    encabezado(p, W, m, 'Resumen de ventas', g.parcial ? 'Resumen parcial del día · no es factura' : 'Resumen del día · no es factura');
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
    return archivo(p, `Resumen-del-dia-${g.fecha}-${paraNombre(g.nombre)}.pdf`);
  };

  /* Ventas de un día agrupadas por empresa. Las particulares van por placa. */
  const agrupar = (disp, fecha, norm) => {
    const gs = new Map();
    for (const d of disp) {
      if (d.fecha !== fecha) continue;
      const part = norm(d.emp) === 'particular' || !d.emp, k = part ? 'p:' + d.placa : 'e:' + norm(d.emp);
      const g = gs.get(k) || { clave: k, nombre: part ? `Particular ${d.placa}` : d.emp, fecha, lista: [], m3: 0, total: 0, credito: 0, creditoPagado: 0, pagado: 0 };
      g.lista.push(d); g.m3 += d.m3; g.total += d.valor;
      // credito: lo que falta por cobrar. pagado: contado + crédito que la empresa ya pagó
      if (d.modo === 'Crédito') { const p = window.SCMeter.pagado(d); g.credito += d.valor - p; g.pagado += p; g.creditoPagado += p; }
      else g.pagado += d.valor;
      gs.set(k, g);
    }
    return [...gs.values()].sort((a, b) => (a.clave[0] === b.clave[0] ? a.nombre.localeCompare(b.nombre) : a.clave[0] === 'e' ? -1 : 1));
  };

  /* ---------- Remisión de despacho ----------
     El diseño se escribe una sola vez (dibujarRemision, en mm) y sale por dos "lápices":
     SVG para la vista previa y la impresión, y jsPDF para el archivo. Así quedan iguales.
     Siempre es media hoja carta horizontal; 'doble' pone original y copia en una hoja carta. */
  const RW = 215.9, RH = 139.7, MG = 12, PT = 0.3528;
  const NEGRO = [20, 28, 32], ROJO = [196, 18, 26], BORDE = [84, 108, 114], FINA = [150, 170, 175], CABEZA = [209, 233, 235], PLACA = [255, 246, 208];
  const numRem = (d) => (d.numero == null ? '' : cifra(d.numero));
  const fechaRem = (f) => String(f || '').split('-').reverse().join(' / ');
  const horaRem = (h) => { const [a, b] = String(h || '').split(':').map(Number); return h ? `${a % 12 || 12}:${String(b).padStart(2, '0')} ${a < 12 ? 'a. m.' : 'p. m.'}` : ''; };

  const lapizPdf = (p) => ({
    ancho: (t, tam, negra) => { letra(p, tam, NEGRO, negra ? 'bold' : 'normal'); return p.getTextWidth(t); },
    texto: (t, x, y, tam, negra, color = NEGRO, al = 'left') => { letra(p, tam, color, negra ? 'bold' : 'normal'); p.text(t, x, y, { align: al }); },
    linea: (a, b, c, d, color = FINA, g = 0.25, puntos = false) => {
      p.setDrawColor(...color); p.setLineWidth(g); if (puntos) p.setLineDashPattern([1.5, 1.5], 0);
      p.line(a, b, c, d); if (puntos) p.setLineDashPattern([], 0);
    },
    caja: (x, y, w, h, { r = 0, relleno = null, borde = null, g = 0.35 } = {}) => {
      if (relleno) p.setFillColor(...relleno);
      if (borde) { p.setDrawColor(...borde); p.setLineWidth(g); }
      p.roundedRect(x, y, w, h, r, r, relleno && borde ? 'FD' : relleno ? 'F' : 'S');
    },
    firma: (t, x, y, w, h) => window.Firma?.pdf(p, t, x, y, w, h),
    logo: (x, y, h) => p.addImage(LOGO.datos, 'PNG', x, y, h * LOGO.ancho / LOGO.alto, h, 'logo', 'FAST'),
  });

  const LETRA_SVG = 'Helvetica, Arial, sans-serif';
  let regla = null;
  const lapizSvg = (out) => {
    const e = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const n = (v) => +v.toFixed(3), rgb = (c) => `rgb(${c.join(',')})`;
    return {
      ancho: (t, tam, negra) => {
        regla = regla || document.createElement('canvas').getContext('2d');
        regla.font = `${negra ? 'bold ' : ''}100px ${LETRA_SVG}`; return regla.measureText(t).width / 100 * tam * PT;
      },
      texto: (t, x, y, tam, negra, color = NEGRO, al = 'left') => out.push(`<text x="${n(x)}" y="${n(y)}" font-size="${n(tam * PT)}"${negra ? ' font-weight="700"' : ''} fill="${rgb(color)}"${al === 'left' ? '' : ` text-anchor="${al === 'center' ? 'middle' : 'end'}"`}>${e(t)}</text>`),
      linea: (a, b, c, d, color = FINA, g = 0.25, puntos = false) => out.push(`<line x1="${n(a)}" y1="${n(b)}" x2="${n(c)}" y2="${n(d)}" stroke="${rgb(color)}" stroke-width="${g}"${puntos ? ' stroke-dasharray="1.5 1.5"' : ''}/>`),
      caja: (x, y, w, h, { r = 0, relleno = null, borde = null, g = 0.35 } = {}) => out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${r}" fill="${relleno ? rgb(relleno) : 'none'}"${borde ? ` stroke="${rgb(borde)}" stroke-width="${g}"` : ''}/>`),
      firma: (t, x, y, w, h) => { if (window.Firma) out.push(window.Firma.svg(t, x, y, w, h)); },
      logo: (x, y, h) => out.push(`<image href="${LOGO.datos}" x="${n(x)}" y="${n(y)}" width="${n(h * LOGO.ancho / LOGO.alto)}" height="${h}"/>`),
    };
  };

  // Parte un texto en renglones que quepan; si no alcanza el espacio, el último termina en "..."
  const renglones = (k, t, ancho, max, tam, negra) => {
    const cabe = (s) => k.ancho(s, tam, negra) <= ancho, ls = [''];
    for (let pal of limpio(t).split(/\s+/).filter(Boolean)) {
      const junto = ls[ls.length - 1] ? `${ls[ls.length - 1]} ${pal}` : pal;
      if (cabe(junto)) { ls[ls.length - 1] = junto; continue; }
      if (ls[ls.length - 1]) ls.push('');
      while (!cabe(pal)) { let c = pal.length - 1; while (c > 1 && !cabe(pal.slice(0, c))) c--; ls[ls.length - 1] = pal.slice(0, c); ls.push(''); pal = pal.slice(c); }
      ls[ls.length - 1] = pal;
    }
    if (ls.length <= max) return ls;
    let u = ls[max - 1]; while (u && !cabe(u + '...')) u = u.slice(0, -1);
    return [...ls.slice(0, max - 1), u + '...'];
  };

  // Medidas (mm) y letras (pt)
  const M = { logo: 18.5, caja: [42, 18.5], razon: 13, sub: 9, paso: 4.6, datos: 33.5, fila: 9.4, etq: 6.2, val: 10, tabla: 64.5, cab: 6, filas: 5, alto: 5.8, letra: 9.5, firmas: 101.5, altoFirmas: 21.5, pie: 127, nombre: 8 };

  const dibujarRemision = (k, r, y0, copia) => {
    const m = MG, A = RW - 2 * m, der = RW - m, Y = (v) => y0 + v;

    // Encabezado: logo, datos de Servisol y número
    k.logo(m, Y(m), M.logo);
    const [cw, ch] = M.caja, E = window.SERVISOL_EMPRESA?.servisol || {}, x1 = m + M.logo * 2.16 + 4, x2 = der - cw - 4, cx = (x1 + x2) / 2;
    const lineas = [[E.razon || 'Servisol Group', M.razon, true, PET], [E.nit && `NIT ${E.nit}`, M.sub, true]]
      .filter(([t]) => t).flatMap(([t, tam, negra, color]) => renglones(k, t, x2 - x1, 2, tam, negra).map((s) => [s, tam, negra, color]));
    let y = Y(m + ch / 2) - ((lineas.length - 1) * M.paso) / 2 + 1.5;
    lineas.forEach(([t, tam, negra, color]) => { k.texto(t, cx, y, tam, negra, color, 'center'); y += M.paso; });
    const bx = der - cw / 2, by = Y(m);
    k.caja(der - cw, by, cw, ch, { r: 2.5, borde: PET, g: 0.5 });
    k.texto('REMISIÓN', bx, by + ch * 0.29, 11, true, PET, 'center');
    k.texto(r.numero ? `No. ${r.numero}` : 'No. pendiente', bx, by + ch * 0.63, r.numero ? 16 : 11, true, ROJO, 'center');
    k.texto('COMPROBANTE DE DESPACHO', bx, by + ch * 0.87, 5.8, false, SUAVE, 'center');

    // Datos: título pequeño arriba y el dato debajo. Lo vacío queda con una raya para escribir a mano
    const casilla = (etq, val, x, hasta, fila) => {
      const t = Y(M.datos + fila * M.fila), an = hasta - x - 5, b = t + M.fila * 0.8, s = limpio(val).trim();
      k.texto(etq, x + 2.5, t + M.fila * 0.33, M.etq, true, SUAVE);
      if (!s) return k.linea(x + 2.5, b + 0.6, hasta - 2.5, b + 0.6);
      let tam = M.val; while (tam > M.val * 0.7 && k.ancho(s, tam, true) > an) tam -= 0.5;
      k.texto(renglones(k, s, an, 1, tam, true)[0], x + 2.5, b, tam, true);
    };
    const a1 = m + 134, b1 = m + 96, b2 = m + 144, c2 = m + 144, yd = Y(M.datos), yp = yd + 2 * M.fila, placa = limpio(r.placa).trim();
    casilla('EMPRESA / SEÑOR(ES)', r.senor, m, a1, 0); casilla('FECHA DE SERVICIO', fechaRem(r.fecha), a1, der, 0);
    casilla('DIRECCIÓN DEL LLENADERO', E.direccion, m, b1, 1); casilla('TELÉFONO', E.telefonos?.join(' - '), b1, b2, 1); casilla('CIUDAD', r.ciudad, b2, der, 1);
    casilla('CONDUCTOR', r.conductor, m, c2, 2);
    if (!placa) casilla('PLACA VEHÍCULO', '', c2, der, 2);
    else {
      k.texto('PLACA VEHÍCULO', c2 + 2.5, yp + M.fila * 0.33, M.etq, true, SUAVE);
      const tp = M.val + 1, pw = Math.min(k.ancho(placa, tp, true) + 7, der - c2 - 5), ph = M.fila * 0.49, py = yp + M.fila * 0.42;
      k.caja(c2 + 2.5, py, pw, ph, { r: 1.2, relleno: PLACA, borde: NEGRO, g: 0.4 });
      k.texto(placa, c2 + 2.5 + pw / 2, py + ph / 2 + tp * PT * 0.36, tp, true, NEGRO, 'center');
    }
    [1, 2].forEach((i) => k.linea(m, yd + i * M.fila, der, yd + i * M.fila));
    [[a1, 0], [b1, 1], [b2, 1], [c2, 2]].forEach(([x, i]) => k.linea(x, yd + i * M.fila, x, yd + (i + 1) * M.fila));
    k.caja(m, yd, A, 3 * M.fila, { r: 2.5, borde: BORDE });

    // Detalle: el suministro y el TOTAL en el último renglón. Siempre ocupa el mismo alto
    const yt = Y(M.tabla), yf = yt + M.cab, yz = yf + M.filas * M.alto;
    const C = [m, m + 23, m + 103, m + 129, m + 155, m + 169, der], medio = (i) => (C[i] + C[i + 1]) / 2, dinero = (v) => `$ ${num(v)}`;
    const desc = renglones(k, r.descripcion, C[2] - C[1] - 5, M.filas - 1, M.letra, true);
    const filas = M.filas, alto = M.alto, letraF = M.letra;
    const base = (i) => yf + i * alto + alto / 2 + letraF * PT * 0.36, yT = yz - alto;
    // Achica la letra lo necesario para que el texto quepa; si aun así no cabe, termina en "..."
    const ajustado = (t, x, y, an, al = 'left') => {
      let tam = letraF; while (tam > 6.5 && k.ancho(t, tam, true) > an) tam -= 0.25;
      k.texto(renglones(k, t, an, 1, tam, true)[0], x, y, tam, true, NEGRO, al);
    };
    k.caja(m, yt, A, M.cab, { r: 2.5, relleno: CABEZA }); k.caja(m, yt + 3, A, M.cab - 3, { relleno: CABEZA });
    for (let i = 1; i < filas - 1; i += 2) k.caja(m, yf + i * alto, A, alto, { relleno: TINTE });
    k.caja(m, yT, A, alto, { r: 2.5, relleno: CABEZA }); k.caja(m, yT, A, alto - 2.5, { relleno: CABEZA });
    ['CANTIDAD', 'DESCRIPCIÓN', 'HORA ENTREGA', 'HORA SALIDA', 'UNIDAD', 'VALOR'].forEach((t, i) => k.texto(t, medio(i), yt + M.cab / 2 + 1.1, i > 1 && i < 5 ? M.etq : M.etq + 0.8, true, PET, 'center'));
    [[r.m3 ? num(r.m3) : '', 0], [horaRem(r.entrega), 2], [horaRem(r.salida), 3], ['m³', 4]].forEach(([t, i]) => k.texto(limpio(t), medio(i), base(0), letraF, true, NEGRO, 'center'));
    desc.forEach((t, i) => k.texto(t, C[1] + 2.5, base(i), letraF, true));
    ajustado(dinero(r.valor), der - 2.5, base(0), der - C[5] - 4, 'right');
    k.texto('TOTAL', C[5] - 3, base(filas - 1), letraF + 0.5, true, NEGRO, 'right');
    ajustado(dinero(r.valor), der - 2.5, base(filas - 1), der - C[5] - 4, 'right');
    for (let i = 1; i < filas - 1; i++) k.linea(m, yf + i * alto, der, yf + i * alto, FINA, 0.18);
    k.linea(m, yf, der, yf, BORDE); k.linea(m, yT, der, yT, BORDE, 0.5);
    C.slice(1, -1).forEach((x, i) => k.linea(x, yt, x, i === 4 ? yz : yT));
    k.caja(m, yt, A, yz - yt, { r: 2.5, borde: BORDE });

    const yF = Y(M.firmas), yB = yF + M.altoFirmas, n = 4, an = A / n, xo = m + 3 * an + 2.5;
    k.texto('OBSERVACIONES', xo, yF + 3.8, M.etq, true, SUAVE);
    renglones(k, r.observaciones, an - 5, 4, 7.5, false).forEach((t, i) => k.texto(t, xo, yF + 7.8 + i * 3.2, 7.5, false));
    ['DESPACHADO POR', 'TRANSPORTADO POR', 'RECIBIDO POR'].forEach((t, i) => {
      const x = m + i * an, yl = yB - 5.5;
      k.texto(t, x + 2.5, yF + 3.8, M.etq, true, SUAVE);
      k.linea(x + 5, yl, x + an - 5, yl, NEGRO, 0.25);
      if (!i && r.firma) return; // firmado: debajo de la raya va el nombre de quien firma
      k.texto(i === 2 ? 'Firma y sello' : 'Firma', x + an / 2, yB - 2.4, M.etq - 0.7, false, SUAVE, 'center');
    });
    if (r.firma) {
      // Quien despachó va arriba y quien firma, abajo: no se confunde la firma de uno con el nombre del otro
      if (r.despacho && r.despacho !== r.firma.nombre) renglones(k, r.despacho, an - 5, 1, 7, false).forEach((t) => k.texto(t, m + 2.5, yF + 6.9, 7, false));
      k.firma(r.firma.trazos, m + 6, yF + 7.4, an - 12, yB - 5.9 - yF - 7.4);
      renglones(k, r.firma.nombre, an - 4, 1, 6.5, true).forEach((t) => k.texto(t, m + an / 2, yB - 2.4, 6.5, true, NEGRO, 'center'));
    } else renglones(k, r.despacho, an - 12, 1, M.nombre, false).forEach((t) => k.texto(t, m + an / 2, yB - 6.8, M.nombre, false, NEGRO, 'center'));
    for (let i = 1; i < n; i++) k.linea(m + i * an, yF, m + i * an, yB);
    k.caja(m, yF, A, M.altoFirmas, { r: 2.5, borde: BORDE });

    // Pie
    k.texto('Documento de control interno de despacho de Servisol Group. No reemplaza la factura electrónica de venta.', m, Y(M.pie), M.etq - 0.2, false, SUAVE);
    if (copia) k.texto(copia, der, Y(M.pie), M.etq + 0.8, true, PET, 'right');
  };
  const dibujarHoja = (k, r, doble) => {
    dibujarRemision(k, r, 0, doble ? 'ORIGINAL' : '');
    if (!doble) return;
    k.linea(MG, RH, RW - MG, RH, SUAVE, 0.25, true); // línea de corte
    dibujarRemision(k, r, RH, 'COPIA');
  };

  const remisionSvg = (r, doble = false) => {
    const out = [], h = doble ? RH * 2 : RH; dibujarHoja(lapizSvg(out), r, doble);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${RW} ${h}" font-family="${LETRA_SVG}" style="stroke:none;stroke-width:0" role="img" aria-label="Vista previa de la remisión"><rect width="${RW}" height="${h}" fill="#fff"/>${out.join('')}</svg>`;
  };
  const remision = async (r, doble, nombre) => {
    const J = await cargar(), h = doble ? RH * 2 : RH, p = new J({ unit: 'mm', format: [RW, h], orientation: h > RW ? 'portrait' : 'landscape' });
    dibujarHoja(lapizPdf(p), r, doble);
    return archivo(p, nombre);
  };

  const bajar = (f) => {
    const a = document.createElement('a'), u = URL.createObjectURL(f);
    a.href = u; a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  };

  window.LlenComprobantes = { dia, agrupar, numRem, remision, remisionSvg, preparar: cargar, bajar,
    // Para los papeles de Clientes → Empresas (cuenta.js): los mismos lápices, letras y colores
    taller: { cargar, archivo, lapizPdf, lapizSvg, renglones, limpio, num, cifra, LETRA_SVG, color: { PET, SUAVE, NEGRO, ROJO, BORDE, FINA } } };
})();
