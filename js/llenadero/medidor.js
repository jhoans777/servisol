/* Llenadero · cálculo del medidor, tarifas y cuadre.
   Viene de la app anterior (llenadero/js/meter.js, v2.7.0). Las fechas y horas van siempre en hora de Colombia. */
(function (global) {
  'use strict';

  const CFG = global.APP_CONFIG;

  function isInt(v) { return /^\d+$/.test(String(v == null ? '' : v)); }
  function num(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function money(n) { return '$' + num(n); }

  const TZ = 'America/Bogota';
  const FECHA = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const HORA = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function dateFromTs(ts) { return FECHA.format(new Date(ts || Date.now())); }
  function todayStr() { return dateFromTs(Date.now()); }
  function nowTime(ts) { return HORA.format(new Date(ts || Date.now())); }

  /* La misma empresa aunque la escriban distinto: igual que web.llen_norm_empresa en Supabase (Clientes → Empresas) */
  function normEmpresa(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase(); }
  /* La carga histórica entra sin lecturas (0 y 0): suma agua y plata, pero no es parte del medidor */
  function sinMedidor(d) { return !Number(d.ini) && !Number(d.fin); }

  /* Despachos de administradores y gerentes (supabase/84). Sin turno abierto quedan en el registro del día «hist-adm-…»,
     que no tiene lecturas propias; dentro del turno de otra persona cuentan los m³, pero la plata no entra a esa caja */
  function sinTurno(d) { return String(d.turnoId || '').indexOf('hist-adm-') === 0; }
  function deAdmin(d) { return !!d.porAdmin || sinTurno(d); }

  /* Lo que la empresa ya pagó de un despacho a crédito: completo, o la parte que abonó (supabase/68) */
  function pagado(d) {
    const valor = Number(d.valor) || 0;
    return d.modo !== 'Crédito' ? 0 : d.pago != null ? valor : Math.min(Number(d.abonado) || 0, valor);
  }

  function dateLabel(fecha) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) return String(fecha || '');
    const p = fecha.split('-');
    const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    try {
      return d.toLocaleDateString('es-CO', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    } catch (e) { return fecha; }
  }
  function normPlate(v) {
    let s = String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    return s.length > 3 ? s.slice(0, 3) + '-' + s.slice(3) : s;
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  let tarifaProvider = null;

  function setTarifaProvider(fn) {
    tarifaProvider = typeof fn === 'function' ? fn : null;
  }

  function currentTarifas() {
    try {
      const t = tarifaProvider ? tarifaProvider() : null;
      if (t && t.umbralM3 != null && t.tarifaMenor != null && t.tarifaMayor != null) return t;
    } catch (e) { /* usa configuración */ }
    return CFG.tarifas;
  }

  function tarifa(m3) {
    const m = Number(m3) || 0;
    const t = currentTarifas();
    return m < Number(t.umbralM3) ? m * Number(t.tarifaMenor) : m * Number(t.tarifaMayor);
  }

  function calcularM3(ini, fin) {
    if (!isInt(ini) || !isInt(fin)) return null;
    const m = Number(fin) - Number(ini);
    return m > 0 ? m : null;
  }

  function signed(n) {
    const v = Number(n) || 0;
    if (v === 0) return '0';
    return (v > 0 ? '+' : '-') + num(Math.abs(v));
  }

  function lastReading(state) {
    const list = (state.disp || []).filter(function (d) { return !sinMedidor(d); }).sort(function (a, b) { return a.ts - b.ts; });
    return list.length ? list[list.length - 1].fin : null;
  }

  function currentTurnDispatches(state, turnoId) {
    return (state.disp || [])
      .filter(function (d) { return d.turnoId === turnoId; })
      .sort(function (a, b) { return a.ts - b.ts; });
  }

  function suggestInitial(state) {
    const list = currentTurnDispatches(state, state.turno && state.turno.id);
    if (list.length) return list[list.length - 1].fin;
    if (state.turno && state.turno.ini != null) return state.turno.ini;
    const last = lastReading(state);
    if (last != null) return last;
    return null;
  }

  /* Estadísticas de un conjunto de despachos/gastos.
     Crédito: crVal es lo vendido; crPag lo que la empresa ya pagó y cartera lo que falta por cobrar. */
  function statsFor(dispatches, gastos, opts) {
    opts = opts || {};
    const list = (dispatches || []).slice().sort(function (a, b) { return a.ts - b.ts; });
    const by = {};
    const byVal = {};
    const byPend = {};
    const be = {};
    const nombres = {};
    const operadores = {};
    const adm = {};
    let admEf = 0, admM3 = 0;
    let ent = 0, reg = 0, cr = 0, co = 0, crVal = 0, crPag = 0, coVal = 0, ef = 0, tr = 0, gap = 0, hist = 0;
    let prev = null;

    list.forEach(function (d) {
      const m3 = Number(d.m3) || 0;
      const valor = Number(d.valor) || 0;
      const norm = normEmpresa(d.emp) || 'particular';
      const emp = nombres[norm] || (nombres[norm] = String(d.emp || 'Particular').replace(/\s+/g, ' ').trim());
      reg += m3;
      if (d.entrega) ent += m3; // agua para los viajes de Servicios, en $ 0
      const op = d.operador || 'Sin registrar';
      operadores[op] = (operadores[op] || 0) + 1;

      if (!be[emp]) be[emp] = { t: 0, cr: 0, co: 0, crVal: 0, coVal: 0, val: 0, count: 0 };
      be[emp].t += m3;
      be[emp].val += valor;
      be[emp].count += 1;

      if (d.modo === 'Crédito') {
        cr += m3;
        crVal += valor;
        crPag += pagado(d);
        be[emp].cr += m3;
        be[emp].crVal += valor;
        if (!by[emp]) { by[emp] = {}; byVal[emp] = {}; byPend[emp] = {}; }
        by[emp][d.placa] = (by[emp][d.placa] || 0) + m3;
        byVal[emp][d.placa] = (byVal[emp][d.placa] || 0) + valor;
        byPend[emp][d.placa] = (byPend[emp][d.placa] || 0) + (valor - pagado(d));
      } else {
        co += m3;
        coVal += valor;
        be[emp].co += m3;
        be[emp].coVal += valor;
        if (d.medio === 'Transferencia') tr += valor;
        else ef += valor;
      }

      if (deAdmin(d)) {
        const a = adm[op] || (adm[op] = { nombre: op, viajes: 0, m3: 0, efectivo: 0, transferencia: 0, credito: 0 });
        a.viajes += 1; a.m3 += m3;
        if (d.modo === 'Crédito') a.credito += valor;
        else if (d.medio === 'Transferencia') a.transferencia += valor;
        else { a.efectivo += valor; admEf += valor; }
        if (sinTurno(d)) admM3 += m3;
      }

      if (sinMedidor(d)) { hist += m3; return; }
      if (prev && Number(d.ini) > Number(prev.fin)) {
        const sameShift = d.turnoId && prev.turnoId && d.turnoId === prev.turnoId;
        if (sameShift || d.fecha === prev.fecha) gap += Number(d.ini) - Number(prev.fin);
      }
      prev = d;
    });

    const medidos = list.filter(function (d) { return !sinMedidor(d); });
    const gas = (gastos || []).reduce(function (a, g) { return a + (Number(g.valor) || 0); }, 0);
    const hasIni = opts.ini !== undefined && opts.ini !== null && opts.ini !== '';
    const hasEnd = opts.end !== undefined && opts.end !== null && opts.end !== '';
    const ti = hasIni
      ? Number(opts.ini)
      : (medidos.length ? Number(medidos[0].ini) : null);
    const last = hasEnd
      ? Number(opts.end)
      : (medidos.length ? Number(medidos[medidos.length - 1].fin) : null);
    const dif = ti !== null && last !== null ? last - ti : 0;

    return {
      disp: list,
      count: list.length,
      hasIni: hasIni,
      hasEnd: hasEnd,
      endReal: hasEnd,
      ti: ti,
      last: last,
      dif: dif,
      reg: reg,
      ent: ent,
      hist: hist,
      desc: ti === null ? 0 : dif - (reg - hist),
      gap: gap,
      cr: cr,
      co: co,
      crVal: crVal,
      crPag: crPag,
      coVal: coVal,
      cartera: crVal - crPag,
      ef: ef,
      tr: tr,
      gas: gas,
      efn: ef - admEf - gas, // en la caja de los turnos: sin lo que recibió administración
      adm: adm,
      admEf: admEf,
      admM3: admM3,
      total: ef + tr,
      by: by,
      byVal: byVal,
      byPend: byPend,
      be: be,
      operadores: operadores
    };
  }

  /* Cuadre de un día: cada turno con SUS lecturas y SUS despachos, y al final se suman las diferencias.
     El registro de administración no es un turno: no tiene lecturas y no se cuadra.
     turnos: [{ turno: { id, fecha, ini, end, operador }, disp }] */
  function cuadre(turnos) {
    const filas = (turnos || []).filter(function (x) { return !sinTurno({ turnoId: x.turno.id }); }).map(function (x) {
      const s = statsFor(x.disp, [], { ini: x.turno.ini, end: x.turno.end });
      return { turno: x.turno, ti: s.ti, last: s.last, hasEnd: s.hasEnd, dif: s.dif, reg: s.reg - s.hist, desc: s.desc, gap: s.gap };
    }).filter(function (f) { return f.ti !== null; });
    if (!filas.length) return null;
    const suma = function (k) { return filas.reduce(function (a, f) { return a + f[k]; }, 0); };
    return { filas: filas, ti: filas[0].ti, last: filas[filas.length - 1].last, dif: suma('dif'), reg: suma('reg'), desc: suma('desc'), gap: suma('gap'),
      hasEnd: filas.every(function (f) { return f.hasEnd; }) };
  }

  function stats(state, turnoId) {
    const t = state.turno && state.turno.id === turnoId ? state.turno : null;
    const disp = (state.disp || []).filter(function (d) { return d.turnoId === turnoId; });
    const gastos = (state.gastos || []).filter(function (g) { return g.turnoId === turnoId; });
    return statsFor(disp, gastos, {
      ini: t && t.ini != null ? t.ini : undefined,
      end: t && t.end != null ? t.end : undefined
    });
  }

  function explainText(s) {
    if (!s || !s.hasEnd) {
      return '⚠ Falta escribir la lectura REAL del medidor al cierre: el consumo mostrado es ESTIMADO según el último despacho y debe confirmarse con la lectura final REAL del medidor al cierre.';
    }
    if (s.desc === 0) {
      return 'Cuadre exacto (0 m³): el consumo del medidor coincide exactamente con los m³ registrados en los despachos.';
    }
    const abs = num(Math.abs(s.desc));
    if (s.desc < 0) {
      return 'Descuadre de -' + abs + ' m³: se registraron ' + abs + ' m³ MÁS en los despachos de lo que marcó el consumo del medidor (revisar si se anotó agua de más, si hubo error en una lectura o si el reloj no marcó ese volumen).';
    }
    return 'Descuadre de +' + abs + ' m³: el medidor registró ' + abs + ' m³ de consumo que NO quedaron anotados en los despachos (faltó registrar agua despachada o hubo fuga/purga sin anotar).';
  }

  function newTurno(ini, user) {
    const now = Date.now();
    return {
      id: 'T' + now.toString(36) + Math.random().toString(36).slice(2, 5),
      fecha: todayStr(),
      ini: ini !== null && ini !== undefined && isInt(ini) ? Number(ini) : null,
      end: null,
      abiertoEn: now,
      operador: user ? user.nombre : null,
      upd: now
    };
  }

  global.SCMeter = {
    isInt: isInt,
    num: num,
    money: money,
    signed: signed,
    dateFromTs: dateFromTs,
    todayStr: todayStr,
    nowTime: nowTime,
    dateLabel: dateLabel,
    normPlate: normPlate,
    esc: esc,
    setTarifaProvider: setTarifaProvider,
    currentTarifas: currentTarifas,
    tarifa: tarifa,
    calcularM3: calcularM3,
    lastReading: lastReading,
    currentTurnDispatches: currentTurnDispatches,
    suggestInitial: suggestInitial,
    normEmpresa: normEmpresa,
    sinMedidor: sinMedidor,
    statsFor: statsFor,
    cuadre: cuadre,
    pagado: pagado,
    stats: stats,
    explainText: explainText,
    newTurno: newTurno
  };
})(typeof window !== 'undefined' ? window : globalThis);
