/* Servisol Group · Remisiones: reportes del gerente y del administrador.
   Arriba, las cuentas (sin pantalla; las revisa pruebas/remisiones-reportes.test.js). Abajo, la pestaña Reportes.
   - Las cantidades se suman por unidad: nunca m³ con galones o kg.
   - Las horas de una salida cerrada tarde no cuentan: la hora de regreso no es la real.
   - Los datos vienen de web.rem_* y el servidor revisa el permiso (supabase/72-remisiones-reportes.sql). */
(function (raiz) {
  'use strict';
  const KM_RARO = 1500;      // de aquí en adelante casi siempre es un número mal escrito
  const HORAS_TARDE = 16;    // una salida más larga se cerró tarde
  const COL = 5 * 36e5;      // Colombia va 5 horas detrás de UTC, sin horario de verano
  const normal = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const diaDe = (t) => new Date(new Date(t).getTime() - COL).toISOString().slice(0, 10);
  const masDias = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

  // PROV- y las 4 primeras letras del UUID. El servidor hace la misma cuenta (web.rem_codigo).
  const codigoProvisional = (id) => 'PROV-' + String(id).replace(/-/g, '').slice(0, 4).toUpperCase();
  // Lo escrito en el buscador → { numero, codigo }. "4352" puede ser cualquiera de los dos.
  const buscado = (t) => {
    const x = String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), prov = x.startsWith('PROV'), resto = prov ? x.slice(4) : x.replace(/^NO/, '');
    const numero = !prov && /^\d{1,12}$/.test(resto) ? Number(resto) : null, codigo = /^[0-9A-F]{4,32}$/.test(resto) ? 'PROV-' + resto : null;
    return numero || codigo ? { numero, codigo } : null;
  };

  /* ---------- Kilómetros y mantenimiento ---------- */
  const recorrido = (s) => (s.estado === 'cerrada' && s.km_final != null ? s.km_final - s.km_inicial : 0);
  // Lo que no cuadra en una salida: el carro marcaba menos o mucho más que la última vez, o recorrió demasiado
  const alertasKm = (s) => {
    const salto = s.km_salto !== undefined ? s.km_salto : s.km_sugerido > 0 ? s.km_inicial - s.km_sugerido : null, out = [];
    if (salto != null && salto < 0) out.push({ tipo: 'menos', km: salto }); else if (salto > KM_RARO) out.push({ tipo: 'salto', km: salto });
    if (recorrido(s) > KM_RARO) out.push({ tipo: 'recorrido', km: recorrido(s) });
    return out;
  };
  // estado: sin (no se ha configurado), al_dia, proximo (falta el 10 % o menos) o vencido
  const mantenimiento = (v) => {
    if (!v?.mant_cada_km || v.mant_ultimo_km == null) return { estado: 'sin', faltan: null, toca: null };
    const toca = v.mant_ultimo_km + v.mant_cada_km, faltan = toca - v.km;
    return { estado: faltan <= 0 ? 'vencido' : faltan <= v.mant_cada_km * 0.1 ? 'proximo' : 'al_dia', faltan, toca };
  };
  const horasDe = (s) => (s.volvio_en ? (new Date(s.volvio_en) - new Date(s.salio_en)) / 36e5 : 0);
  const cerradaTarde = (s) => s.estado === 'cerrada' && ((s.cerrada_por != null && s.cerrada_por !== s.conductor) || horasDe(s) > HORAS_TARDE);

  /* ---------- Períodos: { desde, hasta }, los dos días incluidos. La semana va de lunes a domingo ---------- */
  const periodo = (tipo, a, b) => {
    if (tipo === 'dia') return { desde: a, hasta: a };
    if (tipo === 'semana') { const d = (new Date(a + 'T00:00:00Z').getUTCDay() + 6) % 7, l = masDias(a, -d); return { desde: l, hasta: masDias(l, 6) }; }
    if (tipo === 'mes') { const [y, m] = a.split('-').map(Number); return { desde: `${a.slice(0, 7)}-01`, hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }; }
    return a <= b ? { desde: a, hasta: b } : { desde: b, hasta: a };
  };

  /* ---------- Cuentas ---------- */
  const claveCliente = (r) => r.cliente_id || 'n:' + normal(r.cliente);
  const red = (n) => Math.round(n * 100) / 100;
  // [{ unidad, total }] de una lista de remisiones; "Gal" y "gal" son la misma unidad
  const unidades = (rems) => {
    const m = new Map();
    for (const r of rems) for (const i of r.items || []) {
      const k = normal(i.unidad), x = m.get(k) || { unidad: String(i.unidad || '').trim() || 'sin unidad', total: 0 };
      x.total = red(x.total + Number(i.cantidad || 0)); m.set(k, x);
    }
    return [...m.values()];
  };
  /* d: { salidas, remisiones (hasta unos días después del período, para saber qué salidas no entregaron), vehiculos, clientes, abiertas }
     f: { desde, hasta, placa, conductor, cliente } */
  const calcular = (d, f) => {
    const dentro = (t) => { const x = diaDe(t); return x >= f.desde && x <= f.hasta; };
    const mia = (x) => (!f.placa || x.placa === f.placa) && (!f.conductor || x.conductor === f.conductor);
    const suyas = d.remisiones.filter((r) => mia(r) && (!f.cliente || claveCliente(r) === f.cliente));
    const vig = suyas.filter((r) => r.estado === 'vigente'), con = new Set(vig.map((r) => r.salida_id));
    const remisiones = vig.filter((r) => dentro(r.entregado_en)), anuladas = suyas.filter((r) => r.estado === 'anulada' && dentro(r.entregado_en));
    // Con un cliente escogido, cuentan las salidas en las que se le entregó algo
    const todas = d.salidas.filter((s) => mia(s) && dentro(s.salio_en) && (!f.cliente || con.has(s.id)));
    const salidas = todas.filter((s) => s.estado !== 'anulada'), abiertas = (d.abiertas || []).filter(mia);
    const grupo = (lista, clave) => { const m = new Map(); for (const x of lista) { const k = clave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
    const km = (l) => l.reduce((t, s) => t + recorrido(s), 0);
    const sinEntregas = f.cliente ? [] : salidas.filter((s) => s.estado === 'cerrada' && !con.has(s.id));
    const alertas = salidas.flatMap((s) => alertasKm(s).map((a) => ({ ...a, salida: s })));

    const sp = grupo(salidas, (s) => s.placa), libre = !f.conductor && !f.cliente;
    const placas = new Set([...sp.keys(), ...(libre ? d.vehiculos.filter((v) => v.activo && (!f.placa || v.placa === f.placa)).map((v) => v.placa) : [])]);
    const vehiculos = [...placas].map((placa) => {
      const v = d.vehiculos.find((x) => x.placa === placa), l = sp.get(placa) || [];
      return { placa, descripcion: v?.descripcion || '', viajes: l.length, km: km(l), ultimoKm: v?.km ?? null, alertas: alertas.filter((a) => a.salida.placa === placa), mant: mantenimiento(v) };
    }).sort((a, b) => b.km - a.km || a.placa.localeCompare(b.placa));

    const sc = grupo(salidas, (s) => s.conductor), rc = grupo(remisiones, (r) => r.conductor), ac = grupo(f.cliente ? [] : abiertas, (s) => s.conductor);
    const conductores = [...new Set([...sc.keys(), ...rc.keys(), ...ac.keys()])].map((id) => {
      const s = sc.get(id) || [], r = rc.get(id) || [], ab = ac.get(id) || [], tarde = s.filter(cerradaTarde);
      return { id, nombre: (s[0] || r[0] || ab[0]).conductor_nombre, salidas: s.length, remisiones: r.length, km: km(s), abiertas: ab.length, tarde: tarde.length,
        horas: Math.round(s.filter((x) => x.estado === 'cerrada' && !cerradaTarde(x)).reduce((t, x) => t + horasDe(x), 0) * 10) / 10 };
    }).sort((a, b) => b.remisiones - a.remisiones || b.km - a.km);

    const clientes = [...grupo(remisiones, claveCliente)].map(([clave, l]) => ({ clave, nombre: d.clientes.find((c) => c.id === clave)?.nombre || l[0].cliente,
      remisiones: l, unidades: unidades(l), facturacion: l.reduce((t, r) => { t[r.estado_facturacion || 'pendiente']++; return t; }, { pendiente: 0, facturada: 0, no_facturable: 0 }) }))
      .sort((a, b) => b.remisiones.length - a.remisiones.length || a.nombre.localeCompare(b.nombre, 'es'));

    return { salidas, remisiones, anuladas, salidasAnuladas: todas.filter((s) => s.estado === 'anulada'), abiertas, sinEntregas, alertas, vehiculos, conductores, clientes,
      km: km(salidas), unidades: unidades(remisiones) };
  };

  /* ---------- Hojas del Excel (las arma js/parqueadero/excel.js) ---------- */
  const FACT = { pendiente: 'Pendiente', facturada: 'Facturada', no_facturable: 'No facturable' };
  const MANT = { sin: 'Sin configurar', al_dia: 'Al día', proximo: 'Próximo', vencido: 'Vencido' };
  const pared = (t) => (t ? new Date(t).getTime() - COL : null); // la hora que marcaba el reloj en Colombia
  const c = (t, tipo = 'texto', ancho) => ({ t, tipo, ...(ancho ? { ancho } : {}) });
  const hojas = (r, titulo) => [
    { nombre: 'Resumen', titulo, columnas: [c('Concepto', 'texto', 30), c('Total', 'decimal', 14)], filas: [['Salidas', r.salidas.length], ['Kilómetros', r.km], ['Remisiones', r.remisiones.length],
      ...r.unidades.map((u) => [`Entregado en ${u.unidad}`, u.total]), ['Salidas sin entregas', r.sinEntregas.length], ['Alertas de kilometraje', r.alertas.length], ['Remisiones anuladas', r.anuladas.length]] },
    { nombre: 'Remisiones', filtro: true, columnas: [c('No.', 'num', 9), c('Provisional', 'texto', 15), c('Entrega', 'fechahora'), c('Cliente', 'texto', 30), c('Servicio', 'texto', 28), c('Cantidad', 'decimal', 11), c('Unidad', 'texto', 10),
      c('Placa', 'texto', 10), c('Conductor', 'texto', 24), c('Facturación', 'texto', 14), c('Factura', 'texto', 14), c('Fecha factura', 'fecha', 13), c('Observaciones', 'texto', 40)],
    filas: r.remisiones.flatMap((x) => x.items.map((i) => [x.numero, x.codigo_provisional, pared(x.entregado_en), x.cliente, i.servicio, Number(i.cantidad), i.unidad, x.placa, x.conductor_nombre,
      FACT[x.estado_facturacion || 'pendiente'], x.numero_factura, x.fecha_factura, x.observaciones])) },
    { nombre: 'Clientes', filtro: true, columnas: [c('Cliente', 'texto', 30), c('Remisiones', 'num'), c('Unidad'), c('Total', 'decimal'), c('Por facturar', 'num'), c('Facturadas', 'num'), c('No facturables', 'num', 15)],
      // Una fila por unidad; las cuentas de remisiones van solo en la primera para que no se sumen dos veces
      filas: r.clientes.flatMap((x) => x.unidades.map((u, i) => [x.nombre, i ? null : x.remisiones.length, u.unidad, u.total, ...(i ? [null, null, null] : [x.facturacion.pendiente, x.facturacion.facturada, x.facturacion.no_facturable])])) },
    { nombre: 'Vehículos', filtro: true, columnas: [c('Placa', 'texto', 10), c('Descripción', 'texto', 24), c('Viajes', 'num'), c('Km', 'num'), c('Último km', 'num'), c('Alertas', 'num'), c('Mantenimiento', 'texto', 16), c('Le faltan (km)', 'num', 15)],
      filas: r.vehiculos.map((v) => [v.placa, v.descripcion, v.viajes, v.km, v.ultimoKm, v.alertas.length, MANT[v.mant.estado], v.mant.faltan]) },
    { nombre: 'Conductores', filtro: true, columnas: [c('Conductor', 'texto', 26), c('Remisiones', 'num'), c('Salidas', 'num'), c('Km', 'num'), c('Horas en ruta', 'decimal'), c('Cerradas tarde', 'num', 15), c('Abiertas ahora', 'num', 15)],
      filas: r.conductores.map((x) => [x.nombre, x.remisiones, x.salidas, x.km, x.horas, x.tarde, x.abiertas]) },
    { nombre: 'Salidas', filtro: true, columnas: [c('Salió', 'fechahora'), c('Volvió', 'fechahora'), c('Placa', 'texto', 10), c('Conductor', 'texto', 24), c('Km al salir', 'num'), c('Km al llegar', 'num'), c('Recorrido', 'num'), c('Salto de km', 'num'), c('Estado', 'texto', 12), c('Cerrada por', 'texto', 24), c('Nota', 'texto', 34)],
      filas: r.salidas.map((s) => [pared(s.salio_en), pared(s.volvio_en), s.placa, s.conductor_nombre, s.km_inicial, s.km_final, s.estado === 'cerrada' ? recorrido(s) : null, s.km_salto, s.estado === 'cerrada' ? 'Cerrada' : 'En ruta', s.cerrada_por_nombre, s.nota_cierre]) },
    { nombre: 'Anuladas', filtro: true, columnas: [c('Qué', 'texto', 12), c('No.', 'num', 9), c('Fecha', 'fechahora'), c('Cliente o placa', 'texto', 28), c('Conductor', 'texto', 24), c('Anuló', 'texto', 24), c('Cuándo', 'fechahora'), c('Motivo', 'texto', 40)],
      filas: [...r.anuladas.map((x) => ['Remisión', x.numero, pared(x.entregado_en), x.cliente, x.conductor_nombre, x.anulada_por_nombre, pared(x.anulada_en), x.motivo]),
        ...r.salidasAnuladas.map((s) => ['Salida', null, pared(s.salio_en), s.placa, s.conductor_nombre, s.anulada_por_nombre, pared(s.anulada_en), s.motivo])] },
  ];

  /* =========================================================
     LA PESTAÑA. k trae de app.js: sb, datos(), pend(), todas, leer, abiertasHtml, filaRem, chapa, placaTxt, textoError, abrirRem, abrirSal
     ========================================================= */
  const montar = (k) => {
    const { $, $$, esc, num, cuando, plural, hoyStr, avisar } = raiz.Zona;
    const caja = $('#reportes');
    let tipo = 'mes', D = null, R = null, F = null, pedido = 0, hallado = null, aviso = '';
    const hoy = hoyStr();
    caja.innerHTML = `
      <div id="rep-abiertas"></div>
      <form class="buscar no-papel" id="rep-buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="rep-q" placeholder="No. de remisión o PROV-XXXX" autocomplete="off" aria-label="Buscar remisión por número"><button type="submit" class="enlace">Buscar</button></form>
      <div id="rep-hallado" class="no-papel"></div>
      <div class="tarjeta no-papel"><div class="seg seg--cuatro" role="group" aria-label="Período">${[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['rango', 'Rango']].map(([a, b]) => `<button type="button" data-per="${a}" aria-pressed="${a === tipo}">${b}</button>`).join('')}</div>
        <div id="rep-fechas" class="dos"></div>
        <label for="rep-placa">Vehículo</label><select id="rep-placa" class="campo"></select>
        <div class="dos dos--txt"><div><label for="rep-cond">Conductor</label><select id="rep-cond" class="campo"></select></div><div><label for="rep-cli">Cliente</label><select id="rep-cli" class="campo"></select></div></div>
        <div class="dos dos--txt"><button type="button" class="btn btn--claro" id="rep-xlsx" disabled>Exportar Excel</button><button type="button" class="btn btn--claro" id="rep-pdf" disabled>Imprimir o PDF</button></div></div>
      <div id="rep-cuerpo" class="pila" aria-live="polite"></div>`;

    const fechas = () => {
      const campo = (id, t, tp, v) => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" type="${tp}" value="${v}" max="${tp === 'month' ? hoy.slice(0, 7) : hoy}"></div>`;
      $('#rep-fechas').innerHTML = tipo === 'mes' ? campo('rep-a', 'Mes', 'month', hoy.slice(0, 7)) : tipo === 'rango' ? campo('rep-a', 'Desde', 'date', hoy.slice(0, 8) + '01') + campo('rep-b', 'Hasta', 'date', hoy)
        : campo('rep-a', tipo === 'dia' ? 'Día' : 'Un día de la semana', 'date', hoy);
    };
    const corta = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const opciones = () => {
      const poner = (id, todos, lista) => { const s = $(id), v = s.value; if (v && !lista.some(([x]) => x === v)) lista.push([v, s.selectedOptions[0].textContent]);
        s.innerHTML = `<option value="">${todos}</option>` + lista.sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([x, t]) => `<option value="${esc(x)}">${esc(t)}</option>`).join(''); s.value = v; };
      const unicos = (l) => [...new Map(l).entries()], d = k.datos(), sal = [...(D?.salidas || []), ...k.pend().abiertas], rem = D?.remisiones || [];
      poner('#rep-placa', 'Todos', unicos([...sal.map((s) => [s.placa, k.placaTxt(s.placa)]), ...d.vehiculos.map((v) => [v.placa, [k.placaTxt(v.placa), v.descripcion].filter(Boolean).join(' · ')])]));
      poner('#rep-cond', 'Todos', unicos([...rem, ...sal].map((x) => [x.conductor, x.conductor_nombre])));
      poner('#rep-cli', 'Todos', unicos([...rem.map((r) => [claveCliente(r), r.cliente]), ...d.clientes.map((x) => [x.id, x.nombre])]));
    };

    const cargar = async () => {
      const a = $('#rep-a').value, b = $('#rep-b')?.value;
      if (!a || (tipo === 'rango' && !b)) return;
      const n = ++pedido, p = periodo(tipo, a, b), ini = (d) => `${d}T00:00:00-05:00`;
      if (!D || D.desde !== p.desde || D.hasta !== p.hasta) { D = null; R = null; }
      aviso = ''; pintar();
      try {
        const [salidas, remisiones] = await Promise.all([
          k.todas(() => k.sb.from('rem_salidas').select('*').gte('salio_en', ini(p.desde)).lt('salio_en', ini(masDias(p.hasta, 1))).order('salio_en', { ascending: false }).order('id')),
          k.todas(() => k.sb.from('rem_remisiones').select('*').gte('entregado_en', ini(p.desde)).lt('entregado_en', ini(masDias(p.hasta, 4))).order('entregado_en', { ascending: false }).order('id')),
        ]);
        if (n !== pedido) return;
        D = { ...p, salidas, remisiones };
      } catch (e) { if (n !== pedido) return; aviso = k.textoError(e); }
      pintar();
    };

    /* --- Dibujo --- */
    const kpi = (t, v, s, os) => `<div class="kpi${os ? ' kpi--os' : ''}"><small>${t}</small><b>${v}</b><em>${s}</em></div>`;
    const barra = (n, max) => `<span class="barra" aria-hidden="true"><i style="width:${n && max ? Math.max(2, Math.round((n / max) * 100)) : 0}%"></i></span>`;
    const us = (l) => l.map((u) => `${num(u.total)} ${esc(u.unidad)}`).join(' · ');
    const mantHtml = (m) => m.estado === 'sin' ? '<span class="badge">Sin mantenimiento configurado</span>'
      : `<span class="badge badge--${{ al_dia: 'ok', proximo: 'co', vencido: 'mal' }[m.estado]}">Mantenimiento ${{ al_dia: `al día · faltan ${num(m.faltan)} km`, proximo: `próximo · faltan ${num(m.faltan)} km`, vencido: `vencido${m.faltan ? ` hace ${num(-m.faltan)} km` : ''}` }[m.estado]}</span>`;
    const alertaTxt = (a) => ({ menos: `marcaba ${num(-a.km)} km menos que la última vez`, salto: `salió con ${num(a.km)} km de más`, recorrido: `recorrió ${num(a.km)} km en una salida` }[a.tipo]);
    const anulo = (x) => `Anuló ${esc(x.anulada_por_nombre || 'sin dato')}${x.anulada_en ? ' · ' + esc(cuando(x.anulada_en)) : ''}<br>Motivo: ${esc(x.motivo)}`;
    const btnSal = (s, a, b, der = '') => `<button type="button" class="fila fila--btn" data-sal="${esc(s.id)}">${k.chapa(s.placa)}<span class="fila__d"><b>${a}</b><small>${b}</small></span>${der}</button>`;
    const btnRem = (r, b) => `<button type="button" class="fila fila--btn" data-rem="${esc(r.id)}"><span class="fila__d"><b>No. ${r.numero}${r.codigo_provisional ? ` · ${esc(r.codigo_provisional)}` : ''} · ${esc(r.cliente)}</b><small>${b}</small></span></button>`;
    const panel = (t, sub, cuerpo) => `<section class="panel"><h2>${t}${sub ? `<small>${sub}</small>` : ''}</h2>${cuerpo}</section>`;
    const vacio = (t) => `<p class="vacio">${t}</p>`;

    const pintar = () => {
      $('#rep-abiertas').innerHTML = k.abiertasHtml();
      opciones();
      $('#rep-hallado').innerHTML = !hallado ? '' : `<div class="tarjeta lista">${hallado.map(k.filaRem).join('') || vacio('No hay una remisión con ese número o código.')}</div>`;
      const c0 = $('#rep-cuerpo');
      if (!D) R = null;
      $('#rep-xlsx').disabled = $('#rep-pdf').disabled = !D;
      if (!D) { c0.innerHTML = aviso ? `<div class="alerta alerta--mal">${esc(aviso)}</div>` : vacio('Cargando…'); return; }
      const g = k.datos(), pend = k.pend();
      F = { desde: D.desde, hasta: D.hasta, placa: $('#rep-placa').value, conductor: $('#rep-cond').value, cliente: $('#rep-cli').value };
      R = calcular({ ...D, vehiculos: g.vehiculos, clientes: g.clientes, abiertas: pend.abiertas }, F);
      const abiertos = new Set($$('details[open]', c0).map((x) => x.dataset.cli));
      const mk = Math.max(0, ...R.vehiculos.map((v) => v.km)), mc = Math.max(0, ...R.conductores.map((x) => x.remisiones)), ml = Math.max(0, ...R.clientes.map((x) => x.remisiones.length));
      const revisar = [...pend.revisarRem, ...pend.revisarSal];
      c0.innerHTML = `${aviso ? `<div class="alerta alerta--mal">${esc(aviso)}</div>` : ''}
        <div class="papel-cab"><b>Servisol Group · Reporte de Remisiones</b></div>
        <p class="nota nota--0" id="rep-titulo">${esc(titulo())}</p>
        <div class="kpis">${kpi('Remisiones', num(R.remisiones.length), R.anuladas.length ? plural(R.anuladas.length, 'anulada', 'anuladas') : 'Ninguna anulada', true)}${kpi('Kilómetros', num(R.km), plural(R.salidas.length, 'salida', 'salidas'))}
          ${kpi('Sin entregas', num(R.sinEntregas.length), 'Salidas cerradas')}${kpi('Alertas de km', num(R.alertas.length), 'Saltos o recorridos raros')}</div>
        ${R.unidades.length ? `<div class="tarjeta">${R.unidades.map((u) => `<div class="co-l"><span>Entregado en ${esc(u.unidad)}</span><b>${num(u.total)} ${esc(u.unidad)}</b></div>`).join('')}</div>` : ''}
        ${F.cliente && R.salidas.length ? '<p class="nota nota--0">Los km son de toda la salida, aunque en ella se haya atendido a otros clientes.</p>' : ''}
        ${panel('Por vehículo', 'km recorridos', R.vehiculos.map((v) => `<div class="rep-f"><div class="rep-f__a">${k.chapa(v.placa)}<span class="fila__d"><b>${num(v.km)} km</b><small>${plural(v.viajes, 'viaje', 'viajes')}${v.ultimoKm != null ? ` · va en ${num(v.ultimoKm)} km` : ''}</small></span></div>${barra(v.km, mk)}<div class="rep-f__b">${mantHtml(v.mant)}</div>
          ${v.alertas.map((a) => `<button type="button" class="enlace enlace--rojo" data-sal="${esc(a.salida.id)}">${esc(cuando(a.salida.salio_en))}: ${alertaTxt(a)}</button>`).join('')}</div>`).join('') || vacio('No hay vehículos.'))}
        ${panel('Por conductor', 'remisiones', R.conductores.map((x) => `<div class="rep-f"><div class="rep-f__a"><span class="fila__d"><b>${esc(x.nombre)}</b><small>${plural(x.salidas, 'salida', 'salidas')} · ${num(x.km)} km · ${num(x.horas)} h en ruta</small></span><b>${num(x.remisiones)}</b></div>${barra(x.remisiones, mc)}
          ${x.abiertas || x.tarde ? `<div class="rep-f__b">${x.abiertas ? `<span class="badge badge--co">${plural(x.abiertas, 'salida abierta', 'salidas abiertas')}</span>` : ''}${x.tarde ? `<span class="badge badge--mal">${plural(x.tarde, 'cerrada tarde', 'cerradas tarde')}: sus horas no cuentan</span>` : ''}</div>` : ''}</div>`).join('') || vacio('Sin movimiento en este período.'))}
        ${panel('Por cliente', 'remisiones', R.clientes.map((x, i) => `<details class="rep-f" data-cli="${esc(x.clave)}"${abiertos.has(x.clave) ? ' open' : ''}><summary><div class="rep-f__a"><span class="fila__d"><b>${i + 1}. ${esc(x.nombre)}</b><small>${us(x.unidades)}</small></span><b>${num(x.remisiones.length)}</b></div>${barra(x.remisiones.length, ml)}
          <div class="rep-f__b">${x.facturacion.pendiente ? `<span class="badge badge--co">${num(x.facturacion.pendiente)} por facturar</span>` : ''}${x.facturacion.facturada ? `<span class="badge badge--ok">${plural(x.facturacion.facturada, 'facturada', 'facturadas')}</span>` : ''}${x.facturacion.no_facturable ? `<span class="badge">${plural(x.facturacion.no_facturable, 'no facturable', 'no facturables')}</span>` : ''}</div></summary>
          <div class="lista">${x.remisiones.map((r) => btnRem(r, `${esc(cuando(r.entregado_en))} · ${us(unidades([r]))} · ${FACT[r.estado_facturacion || 'pendiente']}${r.numero_factura ? ' ' + esc(r.numero_factura) : ''}`)).join('')}</div></details>`).join('') || vacio('No hay remisiones en este período.'))}
        ${panel('Por revisar', 'todas las fechas', `<div class="lista">${pend.revisarRem.map((r) => btnRem(r, `${esc(cuando(r.entregado_en))} · ${esc(r.conductor_nombre)}<br>${esc(r.revision_nota)}`)).join('')}${pend.revisarSal.map((s) => btnSal(s, esc(s.conductor_nombre), `${esc(cuando(s.salio_en))}<br>${esc(s.revision_nota)}`)).join('')}</div>${revisar.length ? '' : vacio('Nada por revisar.')}`)}
        ${R.sinEntregas.length ? panel('Salidas sin entregas', '', `<div class="lista">${R.sinEntregas.map((s) => btnSal(s, esc(s.conductor_nombre), `${esc(cuando(s.salio_en))} · ${num(recorrido(s))} km${s.nota_cierre ? '<br>' + esc(s.nota_cierre) : ''}`)).join('')}</div>`) : ''}
        ${panel('Anuladas', '', `<div class="lista">${R.anuladas.map((r) => btnRem(r, anulo(r))).join('')}${R.salidasAnuladas.map((s) => btnSal(s, 'Salida de ' + esc(s.conductor_nombre), anulo(s))).join('')}</div>${R.anuladas.length + R.salidasAnuladas.length ? '' : vacio('Ninguna en este período.')}`)}`;
    };
    const titulo = () => {
      const t = (id) => ($(id).value ? $(id).selectedOptions[0].textContent : '');
      return [F.desde === F.hasta ? corta(F.desde) : `${corta(F.desde)} a ${corta(F.hasta)}`, t('#rep-placa'), t('#rep-cond'), t('#rep-cli')].filter(Boolean).join(' · ');
    };

    /* --- Botones --- */
    caja.addEventListener('click', (e) => {
      const b = e.target.closest('[data-per],[data-rem],[data-sal]'); if (!b) return;
      if (b.dataset.per) { tipo = b.dataset.per; $$('[data-per]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); fechas(); cargar(); return; }
      const p = k.pend();
      if (b.dataset.rem) k.abrirRem([...(D?.remisiones || []), ...(hallado || []), ...p.revisarRem].find((x) => x.id === b.dataset.rem));
      else k.abrirSal([...(D?.salidas || []), ...p.abiertas, ...p.revisarSal].find((x) => x.id === b.dataset.sal));
    });
    caja.addEventListener('change', (e) => { if (e.target.closest('#rep-fechas')) cargar(); else if (e.target.matches('select')) pintar(); });
    const buscar = async () => {
      const q = buscado($('#rep-q').value);
      if (!$('#rep-q').value.trim()) hallado = null;
      else if (!q) hallado = [];
      else {
        const o = [q.numero != null && `numero.eq.${q.numero}`, q.codigo && `codigo_provisional.like.${q.codigo}%`].filter(Boolean).join(',');
        hallado = await k.leer(k.sb.from('rem_remisiones').select('*').or(o).order('entregado_en', { ascending: false }).limit(20));
      }
      pintar();
    };
    $('#rep-buscar').addEventListener('submit', (e) => { e.preventDefault(); buscar().catch((err) => avisar(k.textoError(err), 'mal')); });
    $('#rep-q').addEventListener('input', (e) => { if (!e.target.value && hallado) { hallado = null; pintar(); } });
    $('#rep-xlsx').addEventListener('click', () => {
      if (!R) return;
      const b = raiz.ParqExcel.libro(hojas(R, 'Remisiones · ' + titulo())), a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([b], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `Remisiones ${F.desde}${F.hasta !== F.desde ? ' a ' + F.hasta : ''}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    });
    // En el papel se ven todas las remisiones de cada cliente
    let cerrados = [];
    raiz.addEventListener('beforeprint', () => { cerrados = $$('details:not([open])', caja); cerrados.forEach((x) => { x.open = true; }); });
    raiz.addEventListener('afterprint', () => { cerrados.forEach((x) => { x.open = false; }); });
    $('#rep-pdf').addEventListener('click', () => raiz.print());

    fechas();
    return { cargar, pintar, refrescar: () => Promise.all([cargar(), hallado && buscar().catch(() => {})]) };
  };

  const api = { KM_RARO, HORAS_TARDE, FACT, MANT, codigoProvisional, buscado, recorrido, alertasKm, mantenimiento, horasDe, cerradaTarde, periodo, claveCliente, unidades, calcular, hojas, montar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.RemReportes = api;
})(typeof window !== 'undefined' ? window : globalThis);
