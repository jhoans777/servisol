/* Servisol Group · Parqueadero: lo que debe una empresa por sus placas mensuales, en PDF y en mensaje de WhatsApp.
   Es un estado de cuenta: no reemplaza la factura electrónica de la DIAN. No se guarda nada en Supabase.
   Reutiliza el logo y los lápices del Llenadero (logo.js y comprobantes.js), que se traen solo al hacer un PDF.
   Las cuentas (porEmpresa, mensaje) las revisa pruebas/parqueadero-cuenta-cobro.test.js. */
(function (raiz) {
  'use strict';
  const C = typeof require === 'function' && typeof module !== 'undefined' ? require('./cobro.js') : raiz.ParqCobro;
  const num = (n) => Number(n || 0).toLocaleString('es-CO'), plata = (n) => '$ ' + num(n);
  const fecha = (d) => String(d || '').split('-').reverse().join('/');
  const meses = (n) => `${n} ${n === 1 ? 'mes' : 'meses'}`;
  const PIE = 'Estado de cuenta. No reemplaza la factura electrónica de venta.';

  /* Las empresas que deben, primero la que más debe. valorMes(m): lo que paga esa placa al mes (0 si falta).
     placas: { placa, conductor, desde (hasta dónde pagó), meses, mes, total }; sinValor: placas que deben, pero no tienen valor del mes */
  const porEmpresa = (mensuales, hoy, valorMes) => {
    const m = new Map();
    for (const x of mensuales) {
      const empresa = (x.empresa || '').trim(), debe = C.estadoMes(x, hoy).meses;
      if (!empresa || !debe) continue;
      if (!m.has(empresa)) m.set(empresa, { empresa, nit: '', telefonos: [], placas: [], sinValor: [], total: 0 });
      const e = m.get(empresa), mes = Number(valorMes(x) || 0), placa = C.mostrar(x.placa);
      e.nit = e.nit || x.nit || '';
      if (x.tel_cliente && !e.telefonos.includes(x.tel_cliente)) e.telefonos.push(x.tel_cliente);
      if (!mes) { e.sinValor.push(placa); continue; }
      e.placas.push({ placa, conductor: x.conductor || '', desde: x.vence, meses: debe, mes, total: mes * debe }); e.total += mes * debe;
    }
    for (const e of m.values()) e.placas.sort((a, b) => a.desde.localeCompare(b.desde) || a.placa.localeCompare(b.placa));
    return [...m.values()].sort((a, b) => b.total - a.total || a.empresa.localeCompare(b.empresa, 'es'));
  };
  const mensaje = (e, hoy) => [`Hola, ${e.empresa}. Le escribimos del parqueadero de Servisol Group.`, '',
    `Este es su estado de cuenta al ${fecha(hoy)}:`,
    ...e.placas.map((p) => `• ${p.placa}: ${meses(p.meses)}, ${plata(p.total)} (venció el ${fecha(p.desde)})`), '',
    `*Total por pagar: ${plata(e.total)}*`, '', 'Si ya pagó, por favor envíenos el comprobante. ¡Gracias!'].join('\n');
  const nombre = (e, hoy) => `Estado-de-cuenta-${e.empresa.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${fecha(hoy).replace(/\//g, '-')}.pdf`;

  /* ---------- PDF en hoja carta ---------- */
  const W = 215.9, H = 279.4, M = 14, DER = W - M, FIN = H - 16;
  const traer = (src) => new Promise((ok, mal) => {
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); mal(new Error('network')); }; document.head.append(s);
  });
  let piezas = null;
  const taller = async () => {
    piezas = piezas || (async () => {
      if (!raiz.LLEN_LOGO) await traer('js/llenadero/logo.js'); // primero el logo: comprobantes.js lo toma al cargar
      if (!raiz.LlenComprobantes) await traer('js/llenadero/comprobantes.js');
    })();
    try { await piezas; return raiz.LlenComprobantes.taller; } catch (e) { piezas = null; throw e; }
  };
  const pdf = async (e, hoy) => {
    const T = await taller(), J = await T.cargar(), p = new J({ unit: 'mm', format: [W, H], compress: true }), k = T.lapizPdf(p);
    const { PET, SUAVE, NEGRO, ROJO, BORDE, FINA } = T.color, L = raiz.SERVISOL_EMPRESA.lineas;
    const una = (t, x, y, ancho, tam, negra, color, al) => k.texto(T.renglones(k, t, ancho, 1, tam, negra)[0] || '', x, y, tam, negra, color, al);
    k.logo(M, M, 18.5);
    [['Servisol Group · Parqueadero', 12, true, PET], [`${L[0]} · ${L[1]}`, 8.5], [`${L[2]}, Mamonal, Cartagena`, 8.5], [`Tel. ${L[5]}`, 8.5]]
      .forEach(([t, tam, negra, color], i) => una(t, M + 44, M + 4 + i * 4.6, 78, tam, !!negra, color || NEGRO));
    k.caja(DER - 60, M, 60, 18.5, { r: 2.5, borde: PET, g: 0.5 });
    k.texto('ESTADO DE CUENTA', DER - 30, M + 7, 11, true, PET, 'center'); k.texto(fecha(hoy), DER - 30, M + 14.2, 13, true, NEGRO, 'center');
    let y = M + 26;
    k.caja(M, y, W - 2 * M, 14, { r: 2.5, borde: BORDE });
    k.texto('EMPRESA', M + 3, y + 4.5, 6.5, true, SUAVE); una(e.empresa, M + 3, y + 10.5, 118, 11, true, NEGRO);
    k.texto('NIT O CÉDULA', DER - 58, y + 4.5, 6.5, true, SUAVE); una(e.nit || '-', DER - 58, y + 10.5, 54, 11, true, NEGRO);
    y += 27;
    const X = [M + 2, M + 34, M + 104, M + 124, DER - 32, DER - 2];
    const cabeza = () => {
      [['PLACA'], ['CONDUCTOR'], ['VENCIÓ', 'right'], ['MESES', 'right'], ['VALOR DEL MES', 'right'], ['DEBE', 'right']].forEach(([t, al], i) => k.texto(t, X[i], y, 7, true, PET, al));
      k.linea(M, y + 2, DER, y + 2, BORDE, 0.4); y += 2;
    };
    k.texto('Mensualidades pendientes', M, y - 6, 10, true, PET); cabeza();
    for (const f of e.placas) {
      if (y + 7 > FIN) { p.addPage(); y = M + 4; cabeza(); }
      k.texto(f.placa, X[0], y + 4.8, 9.5, true, NEGRO); una(f.conductor || '-', X[1], y + 4.8, 48, 9, false, NEGRO);
      [fecha(f.desde), String(f.meses), plata(f.mes), plata(f.total)].forEach((t, i) => k.texto(t, X[i + 2], y + 4.8, 9, i === 3, NEGRO, 'right'));
      y += 7; k.linea(M, y, DER, y, FINA, 0.15);
    }
    if (y + 26 > FIN) { p.addPage(); y = M; }
    y += 7;
    k.caja(DER - 100, y, 100, 13, { r: 2.5, borde: ROJO, g: 0.6 });
    k.texto('TOTAL POR PAGAR', DER - 96, y + 8, 9.5, true, ROJO); k.texto(plata(e.total), DER - 4, y + 8.6, 14, true, ROJO, 'right');
    const n = p.getNumberOfPages();
    for (let i = 1; i <= n; i++) { p.setPage(i); k.texto(PIE, M, H - 10, 7.5, false, SUAVE); if (n > 1) k.texto(`Hoja ${i} de ${n}`, DER, H - 10, 7.5, true, SUAVE, 'right'); }
    return T.archivo(p, nombre(e, hoy));
  };

  const api = { porEmpresa, mensaje, nombre, pdf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ParqCuenta = api;
})(typeof window !== 'undefined' ? window : globalThis);
