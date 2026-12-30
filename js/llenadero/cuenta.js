/* Servisol Group · Llenadero: los papeles de Clientes → Empresas, en hoja carta:
   - Estado de cuenta: placas, despachos pendientes y total por pagar.
   - Comprobante de pago: número, remisiones cubiertas, valor y lo que queda debiendo (o PAZ Y SALVO).
   - Compras y pagos (extracto): saldo anterior + compras − pagos = saldo final (supabase/76).
   Se arman en el navegador con los mismos lápices de comprobantes.js (SVG para ver e imprimir, jsPDF para el archivo):
   no se guarda ningún PDF en Supabase. Fondo blanco, sin rellenos, para gastar poca tinta. */
window.LlenCuenta = (() => {
  'use strict';
  const T = window.LlenComprobantes.taller, { renglones, limpio, num, cifra } = T, { PET, SUAVE, NEGRO, ROJO, BORDE, FINA } = T.color;
  const W = 215.9, H = 279.4, m = 14, A = W - 2 * m, der = W - m, FIN = H - 15;
  const plata = (n) => `$ ${num(n)}`;
  const fecha = (f) => String(f || '').split('-').reverse().join('/');
  const PIE = 'Documento interno de Servicom Industriales S.A.S. No reemplaza la factura electrónica de venta.';

  /* ---------- Piezas. h = { k: lápiz, y: renglón actual, pagina(): hoja nueva } ---------- */
  const cabe = (h, alto) => { if (h.y + alto > FIN) { h.pagina(); h.y = m; return false; } return true; };
  const encabezado = (h, titulo, abajo, color) => {
    const k = h.k, E = window.SERVISOL_EMPRESA?.servisol || {}, cw = 62, ch = 18.5, bx = der - cw / 2, x = m + 44;
    k.logo(m, m, 18.5);
    const ls = [[E.razon || 'Servisol Group', 12, true, PET], [E.nit && `NIT ${E.nit}`, 8.5], [E.direccion, 8.5], [E.telefonos?.length && `Tel. ${E.telefonos.join(' - ')}`, 8.5]].filter(([t]) => t);
    let y = m + ch / 2 - ((ls.length - 1) * 4.4) / 2 + 1.4;
    ls.forEach(([t, tam, negra, c]) => { k.texto(renglones(k, t, der - cw - 4 - x, 1, tam, negra)[0], x, y, tam, negra, c); y += 4.4; });
    k.caja(der - cw, m, cw, ch, { r: 2.5, borde: PET, g: 0.5 });
    k.texto(titulo, bx, m + 7, 11, true, PET, 'center');
    k.texto(abajo, bx, m + 14.2, abajo.length > 14 ? 11 : 14, true, color, 'center');
    h.y = m + ch + 6;
  };
  // Datos en casillas: filas de [etiqueta, valor, ancho en mm, renglones máximos]
  const casillas = (h, filas) => {
    const k = h.k, y0 = h.y;
    filas.forEach((fila, i) => {
      const celdas = fila.map(([etq, val, an, max = 1]) => [etq, renglones(k, val || '-', an - 5, max, 10, true), an]);
      const alto = 5.4 + Math.max(...celdas.map((c) => c[1].length)) * 4.4;
      let x = m;
      celdas.forEach(([etq, ls, an], j) => {
        k.texto(etq, x + 2.5, h.y + 3.6, 6.4, true, SUAVE);
        ls.forEach((t, n) => k.texto(t, x + 2.5, h.y + 8.1 + n * 4.4, 10, true));
        if (j) k.linea(x, h.y, x, h.y + alto);
        x += an;
      });
      h.y += alto;
      if (i < filas.length - 1) k.linea(m, h.y, der, h.y);
    });
    k.caja(m, y0, A, h.y - y0, { r: 2.5, borde: BORDE });
    h.y += 7;
  };
  // cols: [título, x, alineación]. Si se acaba la hoja, sigue en otra con los títulos repetidos
  const tabla = (h, titulo, cols, filas, total) => {
    const k = h.k, alto = 5.8;
    const cabeza = () => {
      cols.forEach(([t, x, al]) => k.texto(t, x, h.y + 4, 7, true, PET, al));
      k.linea(m, h.y + 6, der, h.y + 6, BORDE, 0.4); h.y += 6;
    };
    cabe(h, 24); // el título no queda solo al final de una hoja
    k.texto(titulo, m, h.y + 3, 9.5, true, PET); h.y += 5.5; cabeza();
    filas.forEach((f) => {
      if (!cabe(h, alto)) cabeza();
      f.forEach((t, i) => k.texto(limpio(t), cols[i][1], h.y + 4.1, 9, false, NEGRO, cols[i][2]));
      h.y += alto; k.linea(m, h.y, der, h.y, FINA, 0.15);
    });
    if (total) {
      if (!cabe(h, alto + 1)) cabeza();
      total.forEach((t, i) => t && k.texto(limpio(t), cols[i][1], h.y + 4.6, 9.5, true, NEGRO, cols[i][2]));
      h.y += alto + 1; k.linea(m, h.y, der, h.y, BORDE, 0.4);
    }
    h.y += 7;
  };
  const C1 = m + 2.5, C9 = der - 2.5;
  // plataCols: [título, campo]. Son tres cuando algún viaje tiene un abono (el valor del viaje no es lo que se paga o se debe)
  const tablaDespachos = (h, titulo, ds, plataCols = [['VALOR', 'valor']]) => {
    const partes = plataCols.length > 1, ancho = partes ? 27 : 0, total = (k) => ds.reduce((a, d) => a + Number(d[k]), 0);
    const xs = partes ? [C1, m + 30, m + 64, m + 101] : [C1, m + 40, m + 78, m + 132];
    tabla(h, titulo,
      [['FECHA', xs[0]], ['REMISIÓN', xs[1]], ['PLACA', xs[2]], ['m³', xs[3], 'right'], ...plataCols.map(([t], i) => [t, C9 - (plataCols.length - 1 - i) * ancho, 'right'])],
      ds.map((d) => [fecha(d.fecha), d.numero == null ? '-' : `No. ${cifra(d.numero)}`, d.placa, num(d.m3), ...plataCols.map(([, k]) => plata(d[k]))]),
      ['TOTAL', `${num(ds.length)} ${ds.length === 1 ? 'despacho' : 'despachos'}`, '', num(total('m3')), ...plataCols.map(([, k]) => plata(total(k)))]);
  };
  const recuadro = (h, etq, valor, color) => {
    cabe(h, 16);
    h.k.caja(der - 96, h.y, 96, 12, { r: 2.5, borde: color, g: 0.6 });
    h.k.texto(etq, der - 92, h.y + 7.4, 9.5, true, color); h.k.texto(valor, der - 4, h.y + 7.8, 14, true, color, 'right');
    h.y += 15;
  };

  // "4 viajes del 21/12/2026. Placas: TOD 417, WZA 006"
  const concepto = (r) => { if (r.anticipo) return 'Pago por adelantado: queda como saldo a favor'; const v = r.dias && r.despachos.length ? `${r.despachos.length} ${r.despachos.length === 1 ? 'viaje' : 'viajes'} ${r.dias}` : '';
    return r.todo ? `Pago total${v && ': ' + v}` : r.abono ? `Abono a ${v}. Placas: ${r.placas.join(', ')}` : `${v && v + '. '}Placas: ${r.placas.join(', ')}`; };

  /* ---------- Los dos documentos ---------- */
  const estado = (h, r) => {
    // De un día o de unas fechas: el papel lleva la fecha de esos viajes, no la de hoy
    const [d1, d2] = r.rango || [], dias = r.rango && (d1 === d2 ? fecha(d1) : `${fecha(d1)} al ${fecha(d2)}`);
    encabezado(h, 'ESTADO DE CUENTA', dias || fecha(r.fecha), NEGRO);
    casillas(h, [[['EMPRESA', r.empresa, A - 50, 2], [dias ? 'FECHA DE LOS VIAJES' : 'FECHA DE CORTE', dias || fecha(r.fecha), 50, 2]],
      [['CORREO', r.correo, A - 50], ['DESPACHOS PENDIENTES', String(r.despachos.length), 50]]]);
    if (r.despachos.length) {
      tabla(h, 'Resumen por placa', [['PLACA', C1], ['VIAJES', m + 62, 'right'], ['m³', m + 100, 'right'], ['PENDIENTE', C9, 'right']],
        r.placas.map((p) => [p.placa, num(p.viajes), num(p.m3), plata(p.valor)]));
      tablaDespachos(h, 'Despachos pendientes', r.despachos, r.despachos.some((d) => d.abonado > 0) ? [['VALOR', 'valor'], ['ABONADO', 'abonado'], ['DEBE', 'debe']] : undefined);
    } else { h.k.texto('No tiene despachos pendientes de pago.', m, h.y + 2, 10); h.y += 8; }
    if (r.saldo > 0) recuadro(h, 'TOTAL A PAGAR', plata(r.saldo), ROJO); else recuadro(h, 'AL DÍA', plata(0), PET);
  };
  // Saldo que puede ser a favor del cliente (negativo)
  const conSigno = (n) => (n < 0 ? `- ${plata(-n)}` : plata(n));
  const extracto = (h, r) => {
    const dias = r.desde === r.hasta ? fecha(r.desde) : `${fecha(r.desde)} al ${fecha(r.hasta)}`;
    encabezado(h, 'COMPRAS Y PAGOS', dias, NEGRO);
    casillas(h, [[['EMPRESA', r.empresa, A - 50, 2], ['FECHAS', dias, 50, 2]],
      [['SALDO ANTERIOR', conSigno(r.anterior), A / 4], ['+ COMPRAS', plata(r.compras), A / 4], ['- PAGOS', plata(r.pagos), A / 4], ['= SALDO FINAL', conSigno(r.final), A / 4]]]);
    let s = r.anterior;
    const filas = r.movimientos.map((x) => {
      s += x.compra - x.pago;
      const que = x.tipo === 'viajes' ? `${num(x.viajes)} ${x.viajes === 1 ? 'viaje' : 'viajes'} - ${num(x.m3)} m³ - ${x.placas.join(', ')}` : x.tipo === 'nota' ? `Nota de ajuste No. ${cifra(x.numero)}: ${x.nota || ''}`
        : `${x.tipo === 'anticipo' ? 'Pago, queda a favor' : `Pago No. ${cifra(x.numero)}`} - ${x.metodo}${x.referencia ? ` - Ref. ${x.referencia}` : ''}`;
      return [fecha(x.fecha), renglones(h.k, que, 92, 1, 9, false)[0], x.compra ? plata(x.compra) : '', x.pago ? plata(x.pago) : '', conSigno(s)];
    });
    tabla(h, 'Movimientos', [['FECHA', C1], ['QUÉ', m + 24], ['COMPRA', C9 - 48, 'right'], ['PAGO', C9 - 24, 'right'], ['SALDO', C9, 'right']],
      [[fecha(r.desde), 'Saldo anterior', '', '', conSigno(r.anterior)], ...filas], ['TOTAL', '', plata(r.compras), plata(r.pagos), conSigno(r.final)]);
    if (r.final > 0) recuadro(h, 'SALDO POR PAGAR', plata(r.final), ROJO); else recuadro(h, r.final < 0 ? 'SALDO A SU FAVOR' : 'AL DÍA', plata(-r.final), PET);
  };
  const pago = (h, r) => {
    const k = h.k;
    encabezado(h, r.anticipo ? 'RECIBO DE PAGO' : r.ajuste ? 'NOTA DE AJUSTE' : 'COMPROBANTE DE PAGO', r.anticipo ? fecha(r.fecha) : `No. ${cifra(r.numero)}`, ROJO);
    if (r.anulado) {
      const ls = renglones(k, `Motivo: ${r.anulado.motivo}`, A - 50, 2, 9, false), alto = Math.max(11, 5 + ls.length * 4.2);
      k.caja(m, h.y, A, alto, { r: 2.5, borde: ROJO, g: 0.7 });
      k.texto('ANULADO', m + 4, h.y + alto / 2 + 1.8, 14, true, ROJO);
      ls.forEach((t, i) => k.texto(t, m + 46, h.y + alto / 2 + 1.2 - (ls.length - 1) * 2.1 + i * 4.2, 9, false, ROJO));
      h.y += alto + 5;
    }
    casillas(h, [[['EMPRESA', r.empresa, A - 50, 2], ['FECHA DE PAGO', fecha(r.fecha), 50]],
      [['MÉTODO', r.metodo, 50], ['REFERENCIA', r.referencia, A - 50]],
      [['CONCEPTO', concepto(r), A, 3]],
      ...(r.nota ? [[['NOTA', r.nota, A, 2]]] : [])]);
    if (!r.anticipo) tablaDespachos(h, 'Remisiones cubiertas', r.despachos, r.despachos.some((d) => d.pagado !== d.valor) ? [['DEBÍA', 'debia'], ['PAGADO', 'pagado'], ['QUEDA', 'debe']] : undefined);
    recuadro(h, r.anulado ? 'VALOR ANULADO' : r.ajuste ? 'VALOR AJUSTADO' : 'VALOR PAGADO', plata(r.valor), r.anulado ? ROJO : PET);
    if (r.favor > 0 && !r.anulado) { recuadro(h, 'QUEDA A SU FAVOR', plata(r.favor), PET); if (!r.anticipo) { k.texto(`En total entregó ${plata(r.valor + r.favor)}.`, der, h.y, 7.5, false, SUAVE, 'right'); h.y += 5; } }
    // El comprobante no dice cuánto queda debiendo la empresa (pedido del 2026-12-22): eso va en el estado de cuenta.
    // Si con este pago quedó en cero, sí lleva el paz y salvo, con la fecha en que se registró
    if (!r.anulado && !r.anticipo && !(r.saldo > 0)) {
      recuadro(h, 'PAZ Y SALVO', '$ 0', PET);
      k.texto(`Saldo de crédito de agua al ${r.registrado}, cuando se registró este pago.`, der, h.y, 7.5, false, SUAVE, 'right'); h.y += 5;
    }
    cabe(h, 30); h.y += 4;
    const an = A / 2, yl = h.y + 20;
    [['RECIBIDO POR (SERVICOM INDUSTRIALES)', m], ['ENTREGADO POR (CLIENTE)', m + an]].forEach(([t, x], i) => {
      k.texto(t, x + 2.5, h.y + 4, 6.4, true, SUAVE);
      k.linea(x + 10, yl, x + an - 10, yl, NEGRO, 0.25);
      const firma = !i && r.firma;
      if (firma) k.firma(r.firma.trazos, x + 14, h.y + 6, an - 28, 13.5);
      k.texto(firma ? renglones(k, r.firma.nombre, an - 10, 1, 8, true)[0] : 'Firma', x + an / 2, yl + 3.8, firma ? 8 : 6.5, !!firma, firma ? NEGRO : SUAVE, 'center');
    });
    k.linea(m + an, h.y, m + an, h.y + 26); k.caja(m, h.y, A, 26, { r: 2.5, borde: BORDE });
    h.y += 30;
  };
  const dibujar = (h, r) => ({ pago, extracto }[r.tipo] || estado)(h, r);
  const pie = (k, i, n) => { k.texto(PIE, m, H - 10, 7, false, SUAVE); if (n > 1) k.texto(`Hoja ${i} de ${n}`, der, H - 10, 7, true, SUAVE, 'right'); };

  const svg = (r) => {
    const out = [], hojas = [], k = T.lapizSvg(out), cortar = () => hojas.push(out.splice(0));
    dibujar({ k, y: m, pagina: cortar }, r); cortar();
    return hojas.map((ps, i) => {
      pie(k, i + 1, hojas.length); ps.push(...out.splice(0));
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="${T.LETRA_SVG}" style="stroke:none;stroke-width:0" role="img" aria-label="Hoja ${i + 1} de ${hojas.length}"><rect width="${W}" height="${H}" fill="#fff"/>${ps.join('')}</svg>`;
    }).join('');
  };
  const pdf = async (r, nombre) => {
    const J = await T.cargar(), p = new J({ unit: 'mm', format: [W, H], compress: true }), k = T.lapizPdf(p);
    dibujar({ k, y: m, pagina: () => p.addPage() }, r);
    const n = p.getNumberOfPages();
    for (let i = 1; i <= n; i++) { p.setPage(i); pie(k, i, n); }
    return T.archivo(p, nombre);
  };
  return { svg, pdf, fecha, concepto };
})();
