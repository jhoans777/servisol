/* Llenadero · reportes en Excel (.xlsx) y resumen para WhatsApp.
   Viene de la app anterior (llenadero/js/reports.js, v2.7.0). Aquí solo se arman los archivos y los textos:
   los datos, los filtros y los botones están en informes.js.
   - Crédito pagado = el despacho ya quedó en un pago de la empresa (pago_credito_id, supabase/55).
     Si solo abonaron una parte sigue Pendiente, con lo abonado en Crédito Pagado ($) y el resto en Pendiente ($).
   - El recaudo de crédito (res.pagos) solo llega para administrador y gerente; si no llega, no se menciona. */
(function (global) {
  'use strict';

  const M = global.SCMeter;
  const CFG = global.APP_CONFIG;

  const THIN = { style: 'thin', color: { rgb: 'CBD5E1' } };
  const BORDER = { top: THIN, bottom: THIN, left: THIN, right: THIN };
  const MONEY = '"$"#,##0';
  const M3 = '0 "m³"';
  const TITLE_FILL = '0B4F56';
  const HEAD_FILL = '083A3F';
  const SECTION_FILL = 'E2E8F0';
  const TOTAL_FILL = 'E2E8F0';
  const VERDE = { f: 'DCFCE7', c: '14532D' };
  const AZUL = { f: 'DBEAFE', c: '1E3A8A' };
  const AMBAR = { f: 'FEF3C7', c: '92400E' };
  const ROJO = { f: 'FEE2E2', c: '991B1B' };
  const TURQUESA = { f: 'CCFBF1', c: '134E4A' };

  function isFecha(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')); }

  function finDeMes(month) {
    const p = month.split('-').map(Number);
    return month + '-' + String(new Date(p[0], p[1], 0).getDate()).padStart(2, '0');
  }

  /* Todos los días entre dos fechas, sin tope */
  function eachDate(from, to) {
    const out = [];
    const d = new Date(from + 'T12:00:00Z');
    for (let f = from; f <= to; f = d.toISOString().slice(0, 10)) {
      out.push(f);
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  }

  function estadoPago(d) { return d.modo !== 'Crédito' ? 'Contado' : d.pago != null ? 'Crédito Pagado' : 'Crédito Pendiente'; }
  function colorOf(d) { return d.modo === 'Crédito' ? (d.pago != null ? VERDE : AZUL) : d.medio === 'Transferencia' ? TURQUESA : VERDE; }
  /* Sin nombre propio, la app guarda el de la empresa: en el Excel el conductor queda vacío */
  function conductorOf(d) {
    const c = M.normEmpresa(d.ec);
    return c === M.normEmpresa(d.emp) || c === 'particular' ? '' : d.ec;
  }
  function suma(o) { return Object.keys(o).reduce(function (a, k) { return a + o[k]; }, 0); }

  /* ---------------- períodos ---------------- */

  /* Deja las fechas completas y en orden. Se usa antes de pedir los datos y al armar el reporte. */
  function periodo(filter) {
    const hoy = M.todayStr();
    if (filter.type === 'mes') {
      const month = /^\d{4}-\d{2}$/.test(String(filter.month || '')) ? filter.month : hoy.slice(0, 7);
      return { from: month + '-01', to: finDeMes(month) };
    }
    if (filter.type === 'rango') {
      const a = isFecha(filter.from) ? filter.from : hoy;
      const b = isFecha(filter.to) ? filter.to : a;
      return a <= b ? { from: a, to: b } : { from: b, to: a };
    }
    const day = isFecha(filter.day) ? filter.day : hoy;
    return { from: day, to: day };
  }

  /* Turnos que se cuadran en un día: los que vendieron ese día, completos. Un turno casi siempre se abre
     al cerrar el anterior, así que su fecha puede ser la del día antes. */
  function turnosDelDia(state, day) {
    const ids = new Set(state.disp.filter(function (d) { return d.fecha === day && !M.sinMedidor(d); }).map(function (d) { return d.turnoId; }));
    return state.cierres.map(deCierre).concat(state.turno ? [state.turno] : []).map(function (t) {
      return { turno: t, disp: state.disp.filter(function (d) { return d.turnoId === t.id; }) };
    }).filter(function (x) {
      // Un turno cerrado sin ventas también puede traer diferencia (el medidor se movió)
      return ids.has(x.turno.id) || (x.turno.fecha === day && !x.disp.length && x.turno.end != null && x.turno.ini != null);
    }).sort(function (a, b) { return (a.turno.abiertoEn || 0) - (b.turno.abiertoEn || 0); });
  }
  /* Un cierre (S.cierres) en la forma de un turno */
  function deCierre(c) {
    return { id: c.turnoId, fecha: c.fecha, ini: c.ini, end: c.last, operador: c.operador, abiertoEn: c.abiertoEn, cerradoEn: c.cerradoEn };
  }

  /* state: { disp, gastos, cierres, turno }. filter.type: turno (con filter.turno) | dia | mes | rango.
     extra.pagos: pagos de crédito activos del período (solo jefe)
     extra.recibido: lo que recibió cada administrador o gerente (web.llen_recibido_jefes); sin eso, sale de los despachos */
  function resolve(state, filter, extra) {
    const empresa = String(filter.empresa || '').trim();
    const norm = M.normEmpresa(empresa);
    let pagos = (extra && extra.pagos) || null;
    let disp, gastos, label, p, cuadre = null;

    if (filter.type === 'turno') {
      const t = filter.turno;
      p = { from: t.fecha, to: t.fecha };
      disp = state.disp.filter(function (d) { return d.turnoId === t.id; });
      gastos = state.gastos.filter(function (g) { return g.turnoId === t.id; });
      cuadre = M.cuadre([{ turno: t, disp: disp }]);
      label = 'Turno del ' + M.dateLabel(t.fecha);
    } else {
      p = periodo(filter);
      disp = state.disp.filter(function (d) { return d.fecha >= p.from && d.fecha <= p.to; });
      gastos = state.gastos.filter(function (g) { return g.fecha >= p.from && g.fecha <= p.to; });
      if (filter.type === 'dia') {
        if (!norm) cuadre = M.cuadre(turnosDelDia(state, p.from));
        label = 'Día ' + M.dateLabel(p.from);
      } else label = filter.type === 'mes' ? 'Mes ' + p.from.slice(0, 7) : 'Del ' + M.dateLabel(p.from) + ' al ' + M.dateLabel(p.to);
    }
    if (norm) {
      disp = disp.filter(function (d) { return (M.normEmpresa(d.emp) || 'particular') === norm; });
      if (pagos) pagos = pagos.filter(function (g) { return g.empresa_norm === norm; });
      /* Un gasto no se puede asignar a una empresa: se excluye para no restar dinero de otras. */
      gastos = [];
      label += ' · Empresa: ' + empresa;
    }
    const porHora = function (a, b) { return a.ts - b.ts; };
    disp = disp.slice().sort(porHora);
    gastos = gastos.slice().sort(porHora);
    const stats = M.statsFor(disp, gastos);
    const recibido = (extra && extra.recibido) || Object.keys(stats.adm).sort().map(function (k) { return stats.adm[k]; });
    return { filter: filter, label: label, empresa: empresa, from: p.from, to: p.to, disp: disp, gastos: gastos, pagos: pagos,
      cuadre: cuadre, stats: stats, recibido: recibido, operadores: Object.keys(stats.operadores) };
  }

  /* Las cifras de un período. No se mezclan fechas: lo vendido va por día de despacho; el recaudo, por día de pago. */
  function cifras(res) {
    const s = res.stats;
    const recaudo = res.pagos ? res.pagos.reduce(function (a, g) { return a + (Number(g.valor_total) || 0); }, 0) : null;
    return { m3: s.reg, viajes: s.count, contado: s.total, efectivo: s.ef, transferencia: s.tr, credito: s.crVal, pagado: s.crPag, pendiente: s.cartera,
      recaudo: recaudo, gastos: res.empresa ? null : s.gas, neta: recaudo === null || res.empresa ? null : s.total + recaudo - s.gas };
  }

  /* Filas de llen_estadisticas_periodo (supabase/56): lo vendido, y el día o mes con más m³ o más ventas (null si no hubo) */
  function ventas(x) { return Number(x.contado) + Number(x.credito_pagado) + Number(x.credito_pendiente); }
  function mejorPeriodo(series, medida) {
    const v = function (x) { return medida === 'm3' ? Number(x.m3) : ventas(x); };
    return series.reduce(function (a, x) { return v(x) > (a ? v(a) : 0) ? x : a; }, null);
  }

  /* ---------------- utilidades de hoja ---------------- */

  function cell(value, opts) {
    opts = opts || {};
    const isNum = typeof value === 'number' && isFinite(value);
    const style = {
      font: { name: 'Calibri', sz: opts.sz || 11, bold: !!opts.b, color: { rgb: opts.c || '0F172A' } },
      alignment: { horizontal: opts.h || (isNum ? 'right' : 'left'), vertical: 'center', wrapText: !!opts.w }
    };
    if (!opts.nb) style.border = BORDER;
    if (opts.f) style.fill = { patternType: 'solid', fgColor: { rgb: opts.f } };
    const out = { v: value == null ? '—' : value, t: isNum ? 'n' : 's', s: style };
    if (opts.z) out.z = opts.z;
    return out;
  }

  function mergeRow(data, merges, text, cols, opts) {
    const r = data.length;
    const row = [cell(text, opts)];
    for (let i = 1; i < cols; i++) row.push(cell('', opts));
    data.push(row);
    merges.push({ s: { r: r, c: 0 }, e: { r: r, c: cols - 1 } });
  }

  function section(data, merges, text, cols, color) {
    mergeRow(data, merges, text, cols, { b: 1, c: color ? color.c : '0F172A', f: color ? color.f : SECTION_FILL, nb: 1, w: 1 });
  }

  function titleBlock(data, merges, cols, title, resolved, userName) {
    mergeRow(data, merges, 'SERVISOL GROUP · ' + title, cols, { b: 1, c: 'FFFFFF', f: TITLE_FILL, nb: 1, sz: 15 });
    mergeRow(data, merges, resolved.label +
      '   ·   Despachos: ' + resolved.disp.length +
      '   ·   Operador(es): ' + (resolved.operadores.join(', ') || 'Sin despachos') +
      '   ·   Exportado: ' + M.todayStr() + ' por ' + (userName || 'Sin sesión'), cols, { b: 1, c: '475569', nb: 1, sz: 11 });
    data.push([cell('', { nb: 1 })]);
  }

  function headerRow(headers) {
    return headers.map(function (h) { return cell(h, { b: 1, c: 'FFFFFF', f: HEAD_FILL, h: 'center', w: 1 }); });
  }

  function hoja(data, anchos, merges) {
    const ws = global.XLSX.utils.aoa_to_sheet(data);
    ws['!cols'] = anchos.map(function (w) { return { wch: w }; });
    ws['!merges'] = merges;
    ws['!rows'] = data.map(function (row, i) {
      if (i === 0) return { hpt: 36 };
      if (i === 1) return { hpt: 24 };
      if (i === 3) return { hpt: 34 };
      const text = String(row[0] && row[0].v != null ? row[0].v : '');
      return { hpt: text.length > 85 ? 44 : text.length > 45 ? 30 : 22 };
    });
    return ws;
  }

  /* Hoja sencilla. cols: [[título, ancho, estilo]]; total: la última fila */
  function tabla(titulo, resolved, userName, cols, filas, total, vacio) {
    const data = [], merges = [];
    titleBlock(data, merges, cols.length, titulo, resolved, userName);
    data.push(headerRow(cols.map(function (c) { return c[0]; })));
    filas.forEach(function (f) { data.push(f.map(function (v, i) { return cell(v, cols[i][2]); })); });
    if (filas.length) data.push(total.map(function (v, i) { return cell(v, Object.assign({}, cols[i][2], { b: 1, f: TOTAL_FILL, c: null })); }));
    else mergeRow(data, merges, vacio, cols.length, { nb: 1 });
    return hoja(data, cols.map(function (c) { return c[1]; }), merges);
  }

  /* ---------------- detalle de despachos ---------------- */

  const DETALLE = [
    ['No. Remisión', 13, { h: 'center', z: '0000' }], ['Fecha', 12, { h: 'center' }], ['Hora', 9, { h: 'center' }], ['Placa', 11, { b: 1, h: 'center' }],
    ['Empresa', 32, { w: 1 }], ['Conductor', 24, { w: 1 }], ['Vale / Observación', 24, { w: 1 }], ['Cantidad (m³)', 13, { z: M3 }],
    ['Medio de Pago', 16, { h: 'center' }], ['Estado de pago', 19, { h: 'center' }],
    ['Contado ($)', 16, { z: MONEY }], ['Crédito Pagado ($)', 18, { z: MONEY }], ['Crédito Pendiente ($)', 20, { z: MONEY }],
    ['Lectura Inicial', 14, { z: '0' }], ['Lectura Final', 14, { z: '0' }], ['Operador', 22, { h: 'center' }]
  ];
  const TITULOS = DETALLE.map(function (x) { return x[0]; });

  /* Los valores de una fila, en el orden de DETALLE (los usan el Excel y el CSV) */
  function valores(d) {
    const v = Number(d.valor) || 0, e = estadoPago(d), sin = M.sinMedidor(d);
    return [d.numero == null ? 'Pendiente' : Number(d.numero), d.fecha, M.nowTime(d.ts), d.placa, String(d.emp || 'Particular').replace(/\s+/g, ' ').trim(), conductorOf(d), d.vale || '', Number(d.m3) || 0,
      d.entrega ? 'Servicio' : d.modo === 'Crédito' ? 'Crédito' : d.medio === 'Transferencia' ? 'Transferencia' : 'Efectivo', e,
      e === 'Contado' ? v : 0, M.pagado(d), e === 'Contado' ? 0 : v - M.pagado(d),
      sin ? 'Sin medidor' : Number(d.ini), sin ? 'Sin medidor' : Number(d.fin), d.operador || 'Sin registrar'];
  }

  function totalRow(label, m3, dinero, fill) {
    const st = { b: 1, f: fill || TOTAL_FILL };
    const fila = TITULOS.map(function () { return cell('', st); });
    fila[0] = cell(label, st);
    fila[7] = cell(m3, Object.assign({ z: M3 }, st));
    dinero.forEach(function (v, i) { fila[10 + i] = cell(v, Object.assign({ z: MONEY }, st)); });
    return fila;
  }

  /* porPago: separa contado, crédito pagado y pendiente (turno y diario); si no, va en orden de hora */
  function hojaDetalle(resolved, userName, titulo, porPago) {
    const data = [], merges = [], n = TITULOS.length, s = resolved.stats;
    const de = function (e) { return resolved.disp.filter(function (d) { return estadoPago(d) === e; }); };
    const poner = function (lista) {
      lista.forEach(function (d) {
        const color = colorOf(d);
        data.push(valores(d).map(function (v, i) { return cell(v, Object.assign({}, DETALLE[i][2], color)); }));
      });
    };
    titleBlock(data, merges, n, titulo, resolved, userName);
    data.push(headerRow(TITULOS));
    if (!resolved.disp.length) mergeRow(data, merges, 'Sin despachos en el período seleccionado.', n, { nb: 1 });
    else {
      if (!porPago) poner(resolved.disp);
      else [['Contado', 'CONTADO · DINERO PAGADO EN EL MOMENTO (EFECTIVO / TRANSFERENCIA)', VERDE], ['Crédito Pagado', 'CRÉDITO · YA PAGADO POR LA EMPRESA', VERDE],
        ['Crédito Pendiente', 'CRÉDITO · PENDIENTE POR COBRAR', AZUL]].forEach(function (g) {
        const lista = de(g[0]);
        if (lista.length) { section(data, merges, g[1], n, g[2]); poner(lista); }
      });
      const m3 = function (e) { return de(e).reduce(function (a, d) { return a + (Number(d.m3) || 0); }, 0); };
      data.push(totalRow('TOTAL CONTADO', s.co, [s.total, 0, 0], VERDE.f));
      data.push(totalRow('TOTAL CRÉDITO PAGADO', m3('Crédito Pagado'), [0, s.crPag, 0], VERDE.f));
      data.push(totalRow('TOTAL CRÉDITO PENDIENTE', m3('Crédito Pendiente'), [0, 0, s.cartera], AZUL.f));
      data.push(totalRow('TOTAL GENERAL', s.reg, [s.total, s.crPag, s.cartera]));
    }
    return hoja(data, DETALLE.map(function (x) { return x[1]; }), merges);
  }

  /* ---------------- cierre del turno o del día ---------------- */

  function hojaCierre(resolved, userName) {
    const s = resolved.stats, q = resolved.cuadre, cols = 3, data = [], merges = [];
    titleBlock(data, merges, cols, 'RESUMEN DEL CIERRE', resolved, userName);
    function kv(label, value, opts, z, extra) {
      opts = opts || {};
      data.push([cell(label, { b: !!opts.lb, f: opts.f, c: opts.c, w: 1 }), cell(value, { b: 1, h: 'right', z: z, f: opts.f, c: opts.c }), cell(extra || '', { f: opts.f, c: opts.c, w: 1 })]);
    }
    const fuerte = function (c) { return Object.assign({ lb: 1 }, c); };
    const tono = function (x) { return !x.hasEnd ? AMBAR : x.desc === 0 ? VERDE : ROJO; };

    if (!resolved.empresa) {
      section(data, merges, 'METRAJE Y CONSUMO DEL MEDIDOR', cols);
      if (!q) kv('Sin lecturas del medidor en este período', '—');
      else {
        q.filas.forEach(function (f, i) {
          if (q.filas.length > 1) section(data, merges, 'Turno ' + (i + 1) + ' · abierto el ' + M.dateLabel(f.turno.fecha) + (f.turno.operador ? ' · ' + f.turno.operador : ''), cols);
          kv('Lectura inicial', f.ti, {}, '0');
          kv('Lectura final REAL', f.hasEnd ? f.last : '— pendiente de escribir', f.hasEnd ? {} : fuerte(AMBAR), '0');
          kv('Consumo del medidor (m³)' + (f.hasEnd ? '' : ' · ESTIMADO'), f.dif, { f: 'FEF9C3', lb: 1 }, M3);
          kv('m³ registrados en los despachos del turno', f.reg, {}, M3);
          kv('Descuadre (m³)', f.desc, fuerte(tono(f)), M3);
          if (f.gap > 0) kv('Saltos entre carros (m³)', f.gap, AMBAR, M3);
        });
        if (q.filas.length > 1) kv('DESCUADRE TOTAL (suma de los ' + q.filas.length + ' turnos)', q.desc, fuerte(tono(q)), M3);
        mergeRow(data, merges, M.explainText(q), cols, { b: 1, w: 1, f: tono(q).f, c: tono(q).c });
      }
      if (s.admM3) kv('m³ que despachó administración sin turno abierto', s.admM3, {}, M3, 'Ya están en el total. No son de ningún turno: no cuentan en el descuadre');
      if (s.hist) kv('m³ de carga histórica (no pasan por el cuadre)', s.hist, {}, M3);
    }

    section(data, merges, 'VOLUMEN DESPACHADO', cols);
    kv('Total m³ registrados en despachos', s.reg, { lb: 1 }, M3);
    kv('m³ a crédito', s.cr, AZUL, M3);
    kv('m³ de contado', s.co, VERDE, M3);

    section(data, merges, 'DINERO', cols);
    kv('Efectivo cobrado', s.ef, VERDE, MONEY);
    kv('Transferencias', s.tr, TURQUESA, MONEY);
    kv('Total contado (efectivo + transferencias)', s.total, { f: 'FEF9C3', lb: 1 }, MONEY);
    if (!resolved.empresa) {
      kv('Gastos ($)', s.gas, ROJO, MONEY);
      if (s.admEf) kv('Efectivo que recibió administración', s.admEf, {}, MONEY, 'No está en la caja de los turnos');
      kv(s.admEf ? 'Efectivo en caja de los turnos (sin administración ni gastos)' : 'Efectivo en caja (efectivo − gastos)', s.efn, { lb: 1 }, MONEY);
    }
    kv('Crédito vendido', s.crVal, { lb: 1 }, MONEY);
    kv('      Ya pagado por las empresas', s.crPag, VERDE, MONEY);
    kv('      Pendiente por cobrar', s.cartera, fuerte(AZUL), MONEY);
    if (resolved.pagos) kv('Recaudo de crédito recibido en el día', cifras(resolved).recaudo, VERDE, MONEY, 'Pagos registrados en Clientes → Empresas, por fecha de pago');

    if (resolved.recibido.length) {
      section(data, merges, 'RECIBIDO POR ADMINISTRADORES Y GERENTES', cols);
      resolved.recibido.map(delJefe).forEach(function (q) {
        kv(q.nombre + ' · efectivo recibido', q.enMano, { lb: 1, f: 'FEF9C3' }, MONEY, q.viajes + ' viaje(s) · ' + q.m3 + ' m³' + (q.pagosEf ? ' · incluye ' + M.money(q.pagosEf) + ' de pagos de crédito' : ''));
        kv('      Transferencias', q.tr, {}, MONEY);
        if (q.pagosBanco) kv('      Pagos de crédito por banco', q.pagosBanco, {}, MONEY, 'Los registró; la plata llegó al banco');
        kv('      Crédito vendido', q.cr, {}, MONEY, 'Todavía no es plata recibida');
      });
    }

    section(data, merges, 'CRÉDITO POR EMPRESA / PLACA', cols);
    const falta = function (v) { return v ? 'pendiente ' + M.money(v) : 'pagado'; };
    const empresas = Object.keys(s.by);
    if (!empresas.length) kv('Sin crédito en el período', '');
    empresas.forEach(function (emp) {
      kv(emp, suma(s.byVal[emp]), fuerte(AZUL), MONEY, suma(s.by[emp]) + ' m³ · ' + falta(suma(s.byPend[emp])));
      Object.keys(s.by[emp]).forEach(function (p) { kv('      ' + p, s.byVal[emp][p], {}, MONEY, s.by[emp][p] + ' m³ · ' + falta(s.byPend[emp][p])); });
    });

    section(data, merges, 'm³ POR EMPRESA / CLIENTE', cols);
    const be = Object.keys(s.be);
    if (!be.length) kv('Sin despachos en el período', '');
    be.forEach(function (emp) {
      kv(emp, s.be[emp].t, { lb: 1 }, M3, 'Crédito ' + s.be[emp].cr + ' m³ · Contado ' + s.be[emp].co + ' m³ · ' + M.money(s.be[emp].val));
    });

    section(data, merges, 'DESPACHOS POR OPERADOR', cols);
    if (!resolved.operadores.length) kv('Sin despachos', '');
    resolved.operadores.forEach(function (op) { kv(op, s.operadores[op], {}, '0', 'despacho(s)'); });

    if (resolved.gastos.length) {
      section(data, merges, 'DETALLE DE GASTOS ($)', cols);
      resolved.gastos.forEach(function (g) { kv(M.nowTime(g.ts) + ' · ' + g.desc, g.valor, { f: 'FEF2F2' }, MONEY, g.operador || ''); });
    }
    return hoja(data, [48, 24, 62], merges);
  }

  /* ---------------- mes y rango ---------------- */

  function hojaResumen(resolved, userName) {
    const c = cifras(resolved), no = 'No se pudo consultar', data = [], merges = [];
    const filas = [['Agua despachada (m³)', c.m3, M3, 'Por fecha de despacho'], ['Viajes', c.viajes, '0', 'Por fecha de despacho'],
      ['Contado', c.contado, MONEY, 'Por fecha de despacho · efectivo ' + M.money(c.efectivo) + ' y transferencias ' + M.money(c.transferencia)],
      ['Crédito vendido', c.credito, MONEY, 'Por fecha de despacho'], ['      Pagado', c.pagado, MONEY, 'Ya quedó en un pago de la empresa'],
      ['      Pendiente', c.pendiente, MONEY, 'Falta por cobrar'],
      ['Recaudo de crédito real', c.recaudo === null ? no : c.recaudo, MONEY, 'Por fecha de pago; puede ser de ventas de otros meses']];
    if (!resolved.empresa) filas.push(['Gastos', c.gastos, MONEY, 'Por fecha del gasto'], ['CAJA NETA', c.neta === null ? no : c.neta, MONEY, 'Contado + Recaudo de crédito − Gastos']);
    titleBlock(data, merges, 3, 'RESUMEN DEL PERÍODO', resolved, userName);
    data.push(headerRow(['Concepto', 'Valor', 'Qué incluye']));
    filas.forEach(function (f) {
      const st = f[0] === 'CAJA NETA' ? { b: 1, f: 'FEF9C3' } : {};
      data.push([cell(f[0], st), cell(f[1], Object.assign({}, st, { b: 1, h: 'right', z: f[2] })), cell(f[3], Object.assign({ w: 1 }, st))]);
    });
    return hoja(data, [34, 22, 70], merges);
  }

  function hojaPorDia(resolved, userName) {
    const gastos = !resolved.empresa, en = function (z, c) { return Object.assign({ z: z }, c); };
    const cols = [['Fecha', 13, { h: 'center', b: 1 }], ['Despachos', 11, { h: 'center', z: '0' }], ['Total m³', 13, en(M3)], ['Crédito m³', 13, en(M3, AZUL)], ['Contado m³', 14, en(M3, VERDE)],
      ['Efectivo ($)', 16, en(MONEY)], ['Transferencias ($)', 18, en(MONEY)], ['Total Contado ($)', 18, en(MONEY, { b: 1 })],
      ['Crédito Pagado ($)', 18, en(MONEY, VERDE)], ['Crédito Pendiente ($)', 20, en(MONEY, AZUL)]]
      .concat(gastos ? [['Gastos ($)', 16, en(MONEY, ROJO)]] : [], [['Operadores', 30, { w: 1 }]]);
    const porDia = function (lista) {
      const m = {};
      lista.forEach(function (x) { (m[x.fecha] = m[x.fecha] || []).push(x); });
      return m;
    };
    const d = porDia(resolved.disp), g = porDia(resolved.gastos);
    const fila = function (primera, s, ops) {
      return [primera, s.count, s.reg, s.cr, s.co, s.ef, s.tr, s.total, s.crPag, s.cartera].concat(gastos ? [s.gas] : [], [ops]);
    };
    return tabla('RESUMEN POR DÍA', resolved, userName, cols, eachDate(resolved.from, resolved.to).map(function (f) {
      const s = M.statsFor(d[f], g[f]);
      return fila(f, s, Object.keys(s.operadores).join(', ') || '—');
    }), fila('TOTAL', resolved.stats, ''));
  }

  function hojaEmpresas(resolved, userName) {
    const cols = [['Empresa / Cliente', 34], ['Placa', 16, { b: 1, h: 'center' }], ['m³ Crédito', 14, Object.assign({ z: M3 }, AZUL)], ['m³ Contado', 14, Object.assign({ z: M3 }, VERDE)],
      ['m³ Total', 14, { z: M3, b: 1 }], ['Contado ($)', 18, Object.assign({ z: MONEY }, VERDE)], ['Crédito Pagado ($)', 20, Object.assign({ z: MONEY }, VERDE)],
      ['Crédito Pendiente ($)', 22, Object.assign({ z: MONEY }, AZUL)]];
    const data = [], merges = [], map = {}, cero = function () { return [0, 0, 0, 0, 0, 0]; }, total = cero();
    titleBlock(data, merges, cols.length, 'CONSOLIDADO POR EMPRESA / PLACA', resolved, userName);
    data.push(headerRow(cols.map(function (c) { return c[0]; })));
    resolved.disp.forEach(function (d) {
      const k = M.normEmpresa(d.emp) || 'particular', pk = String(d.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const m3 = Number(d.m3) || 0, v = Number(d.valor) || 0, e = estadoPago(d);
      const emp = map[k] = map[k] || { nombre: String(d.emp || 'Particular').replace(/\s+/g, ' ').trim(), suma: cero(), placas: {} };
      const pl = emp.placas[pk] = emp.placas[pk] || { placa: d.placa, suma: cero() };
      [total, emp.suma, pl.suma].forEach(function (x) {
        x[e === 'Contado' ? 1 : 0] += m3;
        x[2] += m3;
        if (e === 'Contado') x[3] += v; else { x[4] += M.pagado(d); x[5] += v - M.pagado(d); }
      });
    });
    const gris = function (a, b, nums, f) {
      data.push([a, b].concat(nums).map(function (v, i) { return cell(v, { b: 1, f: f, z: i < 2 ? undefined : i < 5 ? M3 : MONEY }); }));
    };
    const emps = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre); });
    emps.forEach(function (e) {
      gris(e.nombre, 'TOTAL EMPRESA', e.suma, SECTION_FILL);
      Object.keys(e.placas).sort().forEach(function (pk) {
        data.push(['', e.placas[pk].placa].concat(e.placas[pk].suma).map(function (v, i) { return cell(v, cols[i][2]); }));
      });
    });
    if (emps.length) gris('TOTAL GENERAL', '', total, TOTAL_FILL);
    else mergeRow(data, merges, 'Sin despachos en el período seleccionado.', cols.length, { nb: 1 });
    return hoja(data, cols.map(function (c) { return c[1]; }), merges);
  }

  function hojaGastos(resolved, userName) {
    return tabla('GASTOS', resolved, userName,
      [['Fecha', 13, { h: 'center' }], ['Hora', 10, { h: 'center' }], ['Concepto', 46, { w: 1 }], ['Valor ($)', 18, { z: MONEY }], ['Operador', 26]],
      resolved.gastos.map(function (g) { return [g.fecha, M.nowTime(g.ts), g.desc, g.valor, g.operador || '']; }), ['TOTAL', '', '', resolved.stats.gas, ''],
      resolved.empresa ? 'Los gastos son de todo el Llenadero: no se pueden repartir a una sola empresa.' : 'Sin gastos en el período.');
  }

  function delJefe(q) {
    const n = function (k) { return Number(q[k]) || 0; };
    return { nombre: q.nombre, viajes: n('viajes'), m3: n('m3'), ef: n('efectivo'), tr: n('transferencia'), cr: n('credito'), pagosEf: n('pagos_efectivo'), pagosBanco: n('pagos_banco'), enMano: n('efectivo') + n('pagos_efectivo') };
  }

  function hojaRecibido(resolved, userName) {
    const filas = resolved.recibido.map(delJefe).map(function (q) { return [q.nombre, q.viajes, q.m3, q.ef, q.pagosEf, q.enMano, q.tr, q.pagosBanco, q.cr]; });
    const total = ['TOTAL'];
    for (let i = 1; i < 9; i++) total.push(filas.reduce(function (a, f) { return a + f[i]; }, 0));
    return tabla('RECIBIDO POR ADMINISTRADORES Y GERENTES (NO ESTÁ EN LA CAJA DE LOS TURNOS)', resolved, userName,
      [['Nombre', 32, { b: 1 }], ['Viajes', 9, { h: 'center', z: '0' }], ['m³', 11, { z: M3 }], ['Ventas en efectivo ($)', 21, { z: MONEY }], ['Pagos de crédito en efectivo ($)', 29, { z: MONEY }],
        ['TOTAL EFECTIVO ($)', 21, { z: MONEY, b: 1, f: 'FEF9C3' }], ['Transferencias ($)', 19, { z: MONEY }], ['Pagos de crédito por banco ($)', 28, { z: MONEY }], ['Crédito vendido ($)', 20, { z: MONEY }]],
      filas, total, 'Ningún administrador o gerente recibió plata en el período.');
  }

  function hojaPagos(resolved, userName) {
    return tabla('PAGOS DE CRÉDITO RECIBIDOS (POR FECHA DE PAGO)', resolved, userName,
      [['Comprobante No.', 17, { h: 'center', z: '0000' }], ['Fecha de pago', 15, { h: 'center' }], ['Empresa', 38, { w: 1 }], ['Placas', 36, { w: 1 }], ['Método', 18], ['Referencia', 22],
        ['Valor ($)', 20, { z: MONEY }]],
      (resolved.pagos || []).map(function (g) { return [g.numero ? Number(g.numero) : '', g.fecha_pago, g.empresa, (g.placas || []).join(', '), g.metodo, g.referencia || '', Number(g.valor_total) || 0]; }),
      ['TOTAL', '', '', '', '', '', cifras(resolved).recaudo],
      resolved.pagos ? 'Sin pagos de crédito en el período.' : 'No se pudieron consultar los pagos. Descargue de nuevo con conexión.');
  }

  /* ---------------- archivo ---------------- */

  /* Llenadero_Turno_… (pestaña Turno) y Llenadero_Diario_… (pestaña Reportes) nunca se llaman igual */
  function nombre(resolved, ext) {
    const f = resolved.filter;
    let n;
    if (f.type === 'turno') {
      const fin = f.turno.cerradoEn, dia = fin && M.dateFromTs(fin);
      n = 'Turno_' + resolved.from + (fin ? '_cierre_' + (dia !== resolved.from ? dia + '_' : '') + M.nowTime(fin).replace(':', '') : '_abierto');
    } else n = f.type === 'dia' ? 'Diario_' + resolved.from : f.type === 'mes' ? 'Mensual_' + resolved.from.slice(0, 7) : 'Rango_' + resolved.from + '_a_' + resolved.to;
    const emp = resolved.empresa.normalize('NFD').replace(/[^A-Za-z0-9 -]/g, '').trim().replace(/\s+/g, '-').slice(0, 40);
    return 'Llenadero_' + n + (emp ? '_' + emp : '') + '.' + ext;
  }

  function libro(resolved, userName) {
    const wb = global.XLSX.utils.book_new(), t = resolved.filter.type;
    const poner = function (n, ws) { global.XLSX.utils.book_append_sheet(wb, ws, n); };
    if (t === 'turno' || t === 'dia') {
      poner(t === 'turno' ? 'Despachos_Turno' : 'Despachos_Dia', hojaDetalle(resolved, userName, t === 'turno' ? 'REPORTE DEL TURNO' : 'REPORTE DIARIO DE DESPACHO DE AGUA', true));
      poner('Resumen_Cierre', hojaCierre(resolved, userName));
      return wb;
    }
    poner('Resumen', hojaResumen(resolved, userName));
    poner(t === 'mes' ? 'Detalle_Mensual' : 'Detalle_Rango', hojaDetalle(resolved, userName, t === 'mes' ? 'DETALLE MENSUAL DE DESPACHOS' : 'DETALLE DE DESPACHOS POR RANGO'));
    poner('Resumen_Por_Dia', hojaPorDia(resolved, userName));
    poner('Consolidado_Empresas', hojaEmpresas(resolved, userName));
    poner('Recibio_Administracion', hojaRecibido(resolved, userName));
    poner('Gastos', hojaGastos(resolved, userName));
    poner('Pagos_Credito', hojaPagos(resolved, userName));
    return wb;
  }

  function csv(resolved) {
    const s = resolved.stats, q = resolved.cuadre, c = cifras(resolved);
    const rows = [['SERVISOL GROUP · REPORTE DE DESPACHO DE AGUA'], ['Período', resolved.label], ['Empresa', resolved.empresa || 'Todas'], [], TITULOS]
      .concat(resolved.disp.map(valores), [[], ['RESUMEN']]);
    if (q) rows.push(['Consumo del medidor (m³)', q.dif], ['Descuadre (m³)', q.desc], ['Explicación del descuadre', M.explainText(q)]);
    rows.push(['Total m³ registrados', s.reg], ['m³ crédito', s.cr], ['m³ contado', s.co], ['Efectivo cobrado', s.ef], ['Transferencias', s.tr], ['Total contado', s.total]);
    if (!resolved.empresa) rows.push(['Gastos ($)', s.gas]);
    resolved.recibido.map(delJefe).forEach(function (q) { rows.push(['Recibió ' + q.nombre, 'Efectivo', q.enMano, 'Transferencias', q.tr, 'Crédito vendido', q.cr]); });
    rows.push(['Crédito vendido', s.crVal], ['Crédito pagado', s.crPag], ['Crédito pendiente', s.cartera]);
    if (c.recaudo !== null) rows.push(['Recaudo de crédito real (por fecha de pago)', c.recaudo]);
    if (c.neta !== null) rows.push(['Caja neta', c.neta]);
    return '\ufeff' + rows.map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
  }

  /* → { file, csv }. Si la librería de Excel no cargó, sale un CSV */
  function archivo(resolved, userName) {
    try {
      if (!global.XLSX || !global.XLSX.utils) throw new Error('xlsx-js-style no disponible');
      const out = global.XLSX.write(libro(resolved, userName), { bookType: 'xlsx', type: 'array' });
      return { file: new File([out], nombre(resolved, 'xlsx'), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), csv: false };
    } catch (e) {
      console.warn('[Llenadero] No se pudo generar .xlsx, se descarga CSV:', e);
      return { file: new File([csv(resolved)], nombre(resolved, 'csv'), { type: 'text/csv;charset=utf-8' }), csv: true };
    }
  }

  /* ---------------- WhatsApp ---------------- */

  function whatsapp(resolved) {
    const s = resolved.stats, q = resolved.cuadre, c = cifras(resolved), t = resolved.filter.type, cierre = t === 'turno' || t === 'dia';
    const l = ['*' + (cierre ? 'CIERRE AGUA' : 'RESUMEN AGUA') + ' · ' + CFG.app.empresa + '*', '_' + resolved.label + '_',
      'Operador(es): ' + (resolved.operadores.join(', ') || 'Sin despachos'), ''];
    // El cuadre del medidor solo tiene sentido en un turno o en un día completo
    if (q) {
      const varios = q.filas.length > 1;
      q.filas.forEach(function (f, i) {
        l.push((varios ? 'Turno ' + (i + 1) + ': medidor ' : 'Consumo del medidor: ') + M.num(f.dif) + ' m³ (' + f.ti + ' → ' + (f.hasEnd ? f.last : 'pendiente') + ')' +
          (varios ? ' · registrado ' + M.num(f.reg) + ' m³ · descuadre ' + M.signed(f.desc) + ' m³' : ''));
      });
      if (!varios) l.push('Lectura final REAL: ' + (q.hasEnd ? q.last : 'PENDIENTE de escribir al cierre'));
      l.push('Descuadre' + (varios ? ' total' : '') + ': ' + M.signed(q.desc) + ' m³', '*Explicación:* ' + M.explainText(q));
    }
    if (cierre && s.admM3) l.push('Administración despachó sin turno abierto: ' + M.num(s.admM3) + ' m³');
    l.push('Total registrado en despachos: ' + M.num(s.reg) + ' m³ (contado ' + M.num(s.co) + ' · crédito ' + M.num(s.cr) + ')',
      'Despachos: ' + s.count, '', 'Efectivo cobrado: ' + M.money(s.ef), 'Transferencias: ' + M.money(s.tr));
    if (!resolved.empresa) {
      l.push('Gastos ($): ' + M.money(s.gas));
      if (cierre) resolved.gastos.forEach(function (g) { l.push('   - ' + g.desc + ': ' + M.money(g.valor)); });
    }
    l.push('*Total contado: ' + M.money(s.total) + '*', '*Crédito vendido: ' + M.money(s.crVal) + '*');
    if (s.crPag) l.push('   Ya pagado: ' + M.money(s.crPag));
    if (s.crVal) l.push('   Pendiente por cobrar: ' + M.money(s.cartera));
    if (c.recaudo !== null) l.push('*Recaudo de crédito real: ' + M.money(c.recaudo) + '*');
    if (c.neta !== null) l.push('*Caja neta: ' + M.money(c.neta) + '* (contado + recaudo − gastos)');

    if (resolved.recibido.length) {
      l.push('', '*Recibieron administradores y gerentes:*');
      resolved.recibido.map(delJefe).forEach(function (q) { l.push(q.nombre + ': efectivo ' + M.money(q.enMano) + ' · transferencias ' + M.money(q.tr) + ' · crédito vendido ' + M.money(q.cr)); });
    }

    const deben = Object.keys(s.byPend).filter(function (e) { return suma(s.byPend[e]) > 0; });
    if (deben.length) {
      l.push('', '*Crédito pendiente por empresa:*');
      deben.forEach(function (e) {
        l.push(e + ': ' + M.money(suma(s.byPend[e])));
        if (cierre) Object.keys(s.byPend[e]).forEach(function (p) { if (s.byPend[e][p] > 0) l.push('  - ' + p + ': ' + s.by[e][p] + ' m³ · ' + M.money(s.byPend[e][p])); });
      });
    }
    const be = Object.keys(s.be);
    if (be.length) {
      l.push('', '*m³ por empresa:*');
      be.forEach(function (e) { l.push(e + ': ' + s.be[e].t + ' m³ (' + M.money(s.be[e].val) + ')'); });
    }
    return l.join('\n');
  }

  global.SCReports = { periodo: periodo, resolve: resolve, deCierre: deCierre, cifras: cifras, ventas: ventas, mejorPeriodo: mejorPeriodo, delJefe: delJefe, eachDate: eachDate, estadoPago: estadoPago,
    libro: libro, archivo: archivo, nombre: nombre, whatsapp: whatsapp };
})(typeof window !== 'undefined' ? window : globalThis);
