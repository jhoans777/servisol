/* Servisol Group · Servicios: reportes del gerente y del administrador.
   Arriba, las cuentas (sin pantalla; las revisa pruebas/remisiones-reportes.test.js). Abajo, la pestaña Reportes.
   - Las cantidades se suman por unidad: nunca m³ con galones o kg.
   - Las horas de una salida cerrada tarde no cuentan: la hora de regreso no es la real.
   - Los datos vienen de web.rem_* y el servidor revisa el permiso (web.rem_reporte, supabase/79).
   - Precios, gastos y ganancia solo llegan si es administrador: el servidor no se los manda al gerente. */
(function (raiz) {
  'use strict';
  const C = typeof module !== 'undefined' && module.exports ? require('./calculos.js') : raiz.RemCalculos;
  const { normal, diaDe, masDias, recorrido, unidades, claveCliente, mantenimiento, grupo, codigoProvisional } = C;
  const HORAS_TARDE = 16;    // una salida más larga se cerró tarde
  const COL = 5 * 36e5;      // Colombia va 5 horas detrás de UTC, sin horario de verano

  const horasDe = (s) => (s.volvio_en ? (new Date(s.volvio_en) - new Date(s.salio_en)) / 36e5 : 0);
  const cerradaTarde = (s) => s.estado === 'cerrada' && ((s.cerrada_por != null && s.cerrada_por !== s.conductor) || horasDe(s) > HORAS_TARDE);

  /* ---------- Períodos: { desde, hasta }, los dos días incluidos. La semana va de lunes a domingo ---------- */
  const periodo = (tipo, a, b) => {
    if (tipo === 'dia') return { desde: a, hasta: a };
    if (tipo === 'siete') return { desde: masDias(a, -6), hasta: a };
    if (tipo === 'semana') { const d = (new Date(a + 'T00:00:00Z').getUTCDay() + 6) % 7, l = masDias(a, -d); return { desde: l, hasta: masDias(l, 6) }; }
    if (tipo === 'mes') { const [y, m] = a.split('-').map(Number); return { desde: `${a.slice(0, 7)}-01`, hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }; }
    return a <= b ? { desde: a, hasta: b } : { desde: b, hasta: a };
  };

  // El período de antes, para comparar. Si el actual va por la mitad, se compara con la misma cantidad de días.
  const anterior = (tipo, p, hoy) => {
    const hasta = p.hasta > hoy && p.desde <= hoy ? hoy : p.hasta, n = C.entreDias(p.desde, hasta);
    if (tipo === 'mes') { const fin = masDias(p.desde, -1), ini = fin.slice(0, 8) + '01', igual = hasta === p.hasta ? fin : masDias(ini, n); return { desde: ini, hasta: igual < fin ? igual : fin }; }
    if (tipo === 'semana') { const ini = masDias(p.desde, -7); return { desde: ini, hasta: masDias(ini, n) }; }
    return { desde: masDias(p.desde, -n - 1), hasta: masDias(p.desde, -1) };
  };
  // Qué cambió en un renglón de la auditoría: [campo, antes, después]
  const CALLA = /^(id|.*_id|.*_en|.*_por|.*_por_nombre|normal|conductor|conflicto|revision_jefe|sin_senal)$/;
  const cambios = (a) => {
    if (!a.antes || !a.despues || typeof a.antes !== 'object' || Array.isArray(a.antes)) return [];
    const t = (v) => (v == null || v === '' ? 'vacío' : Array.isArray(v) ? v.map((i) => (i?.servicio ? `${i.cantidad} ${i.unidad} ${i.servicio}` : String(i))).join(', ') || 'vacío' : v === true ? 'sí' : v === false ? 'no' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    return Object.keys(a.despues).filter((k) => !CALLA.test(k) && JSON.stringify(a.antes[k] ?? null) !== JSON.stringify(a.despues[k] ?? null)).map((k) => [k.replace(/_/g, ' '), t(a.antes[k]), t(a.despues[k])]);
  };

  /* ---------- Cuentas ---------- */
  /* d: { salidas, remisiones (hasta unos días después del período, para saber qué salidas no entregaron), vehiculos, clientes, abiertas, ajustes,
          preoperacionales, correcciones, finanzas, gastos (estos dos, solo si es administrador) }
     f: { desde, hasta, placa, conductor, cliente, estado (de la facturación) } */
  const calcular = (d, f) => {
    const dentro = (t) => { const x = diaDe(t); return x >= f.desde && x <= f.hasta; };
    const mia = (x) => (!f.placa || x.placa === f.placa) && (!f.conductor || x.conductor === f.conductor);
    const suyas = d.remisiones.filter((r) => mia(r) && (!f.cliente || claveCliente(r) === f.cliente));
    const vig = suyas.filter((r) => r.estado === 'vigente'), con = new Set(vig.map((r) => r.salida_id));
    const remisiones = vig.filter((r) => dentro(r.entregado_en) && (!f.estado || (r.estado_facturacion || 'pendiente') === f.estado)), anuladas = suyas.filter((r) => r.estado === 'anulada' && dentro(r.entregado_en));
    // Con un cliente escogido, cuentan las salidas en las que se le entregó algo
    const todas = d.salidas.filter((s) => mia(s) && dentro(s.salio_en) && (!f.cliente || con.has(s.id)));
    const salidas = todas.filter((s) => s.estado !== 'anulada'), abiertas = (d.abiertas || []).filter(mia);
    const km = (l) => l.reduce((t, s) => t + recorrido(s), 0);
    const sinEntregas = f.cliente ? [] : salidas.filter((s) => s.estado === 'cerrada' && !con.has(s.id));
    const alertas = salidas.flatMap((s) => C.alertasKm(s, C.topes(d.ajustes, d.vehiculos.find((v) => v.placa === s.placa))).map((a) => ({ ...a, salida: s })));

    const sp = grupo(salidas, (s) => s.placa), libre = !f.conductor && !f.cliente;
    const placas = new Set([...sp.keys(), ...(libre ? d.vehiculos.filter((v) => v.activo && (!f.placa || v.placa === f.placa)).map((v) => v.placa) : [])]);
    const vehiculos = [...placas].map((placa) => {
      const v = d.vehiculos.find((x) => x.placa === placa), l = sp.get(placa) || [];
      return { placa, descripcion: v?.descripcion || '', viajes: l.length, km: km(l), ultimoKm: v?.km ?? null, alertas: alertas.filter((a) => a.salida.placa === placa), mant: mantenimiento(v) };
    }).sort((a, b) => b.km - a.km || a.placa.localeCompare(b.placa));

    const revisiones = f.cliente ? [] : (d.preoperacionales || []).filter((x) => mia(x) && dentro(x.hecho_en)), fallas = revisiones.filter((x) => !x.todo_bien);
    const deRem = new Map(suyas.map((r) => [r.id, r])), correcciones = (d.correcciones || []).filter((x) => (!f.conductor || x.conductor === f.conductor) && ((!f.placa && !f.cliente) || deRem.has(x.remision_id)));

    const sc = grupo(salidas, (s) => s.conductor), rc = grupo(remisiones, (r) => r.conductor), ac = grupo(f.cliente ? [] : abiertas, (s) => s.conductor);
    const conductores = [...new Set([...sc.keys(), ...rc.keys(), ...ac.keys()])].map((id) => {
      const s = sc.get(id) || [], r = rc.get(id) || [], ab = ac.get(id) || [], tarde = s.filter(cerradaTarde);
      return { id, nombre: (s[0] || r[0] || ab[0]).conductor_nombre, salidas: s.length, remisiones: r.length, km: km(s), abiertas: ab.length, tarde: tarde.length,
        horas: Math.round(s.filter((x) => x.estado === 'cerrada' && !cerradaTarde(x)).reduce((t, x) => t + horasDe(x), 0) * 10) / 10,
        cerradas: s.filter((x) => x.estado === 'cerrada' && !cerradaTarde(x)).length, correcciones: correcciones.filter((x) => x.conductor === id).length, fallas: fallas.filter((x) => x.conductor === id).length };
    }).sort((a, b) => b.remisiones - a.remisiones || b.km - a.km);

    const clientes = [...grupo(remisiones, claveCliente)].map(([clave, l]) => ({ clave, nombre: d.clientes.find((c) => c.id === clave)?.nombre || l[0].cliente,
      remisiones: l, unidades: unidades(l), valor: C.suma(l, (r) => r.valor), sinPrecio: l.filter((r) => r.valor == null).length, facturacion: l.reduce((t, r) => { t[r.estado_facturacion || 'pendiente']++; return t; }, { pendiente: 0, facturada: 0, no_facturable: 0 }) }))
      .sort((a, b) => b.remisiones.length - a.remisiones.length || a.nombre.localeCompare(b.nombre, 'es'));

    // La plata mira vehículo, conductor y cliente. El filtro de facturación no: un gasto no se puede partir por facturas.
    let plata = null;
    if (d.gastos && d.finanzas) {
      const ss = d.salidas.filter((s) => mia(s) && s.estado !== 'anulada'), ids = new Set(ss.map((s) => s.id)), rs = d.remisiones.filter((r) => mia(r) && r.estado === 'vigente' && dentro(r.entregado_en)), de = new Set(rs.map((r) => r.id));
      const p = C.rentabilidad({ salidas: ss, remisiones: rs, finanzas: d.finanzas.filter((x) => de.has(x.remision_id)), gastos: d.gastos.filter((g) => (!f.placa || g.placa === f.placa) && (!f.conductor || ids.has(g.salida_id))) });
      if (f.cliente) { const suyo = p.clientes.filter((c) => c.clave === f.cliente), c = suyo[0]; plata = { ...p, clientes: suyo, vehiculos: [], categorias: [], viajes: p.viajes.filter((v) => rs.some((r) => r.salida_id === v.salida.id && claveCliente(r) === f.cliente)), total: { ingresos: c?.ingresos || 0, gastos: c?.gastos || 0, margen: c?.margen || 0, km: 0, sinPrecio: c?.sinPrecio || 0, sinRepartir: 0 } }; }
      else plata = p;
    }
    const porDia = (() => { const m = grupo(remisiones, (r) => diaDe(r.entregado_en)), out = []; for (let x = f.desde; x <= f.hasta && out.length < 401; x = masDias(x, 1)) out.push([x, (m.get(x) || []).length]); return out; })();

    return { plata, gastos: plata ? d.gastos.filter((g) => !f.placa || g.placa === f.placa) : [], porDia, revisiones, fallas, correcciones, salidas, remisiones, anuladas, salidasAnuladas: todas.filter((s) => s.estado === 'anulada'), abiertas, sinEntregas, alertas, vehiculos, conductores, clientes,
      km: km(salidas), unidades: unidades(remisiones) };
  };

  /* ---------- Hojas del Excel (las arma js/parqueadero/excel.js) ---------- */
  const FACT = { pendiente: 'Pendiente', facturada: 'Facturado', no_facturable: 'No facturable' };
  const MANT = { sin: 'Sin configurar', al_dia: 'Al día', proximo: 'Próximo', vencido: 'Vencido' };
  const pared = (t) => (t ? new Date(t).getTime() - COL : null); // la hora que marcaba el reloj en Colombia
  const c = (t, tipo = 'texto', ancho) => ({ t, tipo, ...(ancho ? { ancho } : {}) });
  // x: { documentos, inactivos, auditoria } — lo que no depende de las cuentas
  const GASTO = { combustible: 'Combustible', peajes: 'Peajes', viaticos: 'Viáticos', mantenimiento: 'Mantenimiento', lavado: 'Lavado', otros: 'Otros' };
  const hojas = (r, titulo, x = {}) => [
    { nombre: 'Resumen', titulo, columnas: [c('Concepto', 'texto', 30), c('Total', 'decimal', 14)], filas: [['Salidas', r.salidas.length], ['Kilómetros', r.km], ['Servicios', r.remisiones.length],
      ...r.unidades.map((u) => [`Entregado en ${u.unidad}`, u.total]), ['Salidas sin servicios', r.sinEntregas.length], ['Alertas de kilometraje', r.alertas.length], ['Servicios anulados', r.anuladas.length], ['Fallas reportadas', r.fallas.length], ['Correcciones pedidas', r.correcciones.length],
      ...(r.plata ? [['Ingresos', r.plata.total.ingresos], ['Gastos', r.plata.total.gastos], ['Ganancia', r.plata.total.margen], ['Servicios sin precio', r.plata.total.sinPrecio]] : [])] },
    { nombre: 'Servicios', filtro: true, columnas: [c('No.', 'num', 9), c('Provisional', 'texto', 15), c('Entrega', 'fechahora'), c('Cliente', 'texto', 30), c('Servicio', 'texto', 28), c('Cantidad', 'decimal', 11), c('Unidad', 'texto', 10),
      c('Placa', 'texto', 10), c('Conductor', 'texto', 24), c('Facturación', 'texto', 14), c('Factura', 'texto', 14), c('Fecha factura', 'fecha', 13), c('Recibió', 'texto', 24), c('Impreso', 'num', 9), c('Observaciones', 'texto', 40), ...(r.plata ? [c('Valor del servicio', 'plata', 18)] : [])],
    filas: r.remisiones.flatMap((x) => x.items.map((i, n) => [x.numero, x.codigo_provisional, pared(x.entregado_en), x.cliente, i.servicio, Number(i.cantidad), i.unidad, x.placa, x.conductor_nombre,
      FACT[x.estado_facturacion || 'pendiente'], x.numero_factura, x.fecha_factura, x.recibe_nombre, x.impresiones_count, x.observaciones, ...(r.plata ? [n ? null : x.valor] : [])])) },
    { nombre: 'Clientes', filtro: true, columnas: [c('Cliente', 'texto', 30), c('Servicios', 'num'), c('Unidad'), c('Total', 'decimal'), c('Por facturar', 'num'), c('Facturados', 'num'), c('No facturables', 'num', 15)],
      // Una fila por unidad; las cuentas de remisiones van solo en la primera para que no se sumen dos veces
      filas: r.clientes.flatMap((x) => x.unidades.map((u, i) => [x.nombre, i ? null : x.remisiones.length, u.unidad, u.total, ...(i ? [null, null, null] : [x.facturacion.pendiente, x.facturacion.facturada, x.facturacion.no_facturable])])) },
    { nombre: 'Vehículos', filtro: true, columnas: [c('Placa', 'texto', 10), c('Descripción', 'texto', 24), c('Viajes', 'num'), c('Km', 'num'), c('Último km', 'num'), c('Alertas', 'num'), c('Mantenimiento', 'texto', 16), c('Le faltan (km)', 'num', 15)],
      filas: r.vehiculos.map((v) => [v.placa, v.descripcion, v.viajes, v.km, v.ultimoKm, v.alertas.length, MANT[v.mant.estado], v.mant.faltan]) },
    { nombre: 'Conductores', filtro: true, columnas: [c('Conductor', 'texto', 26), c('Servicios', 'num'), c('Salidas', 'num'), c('Km', 'num'), c('Horas en ruta', 'decimal'), c('Cerradas tarde', 'num', 15), c('Abiertas ahora', 'num', 15), c('Correcciones', 'num', 13), c('Fallas', 'num')],
      filas: r.conductores.map((x) => [x.nombre, x.remisiones, x.salidas, x.km, x.horas, x.tarde, x.abiertas, x.correcciones, x.fallas]) },
    { nombre: 'Salidas', filtro: true, columnas: [c('Salió', 'fechahora'), c('Volvió', 'fechahora'), c('Placa', 'texto', 10), c('Conductor', 'texto', 24), c('Km al salir', 'num'), c('Km al llegar', 'num'), c('Recorrido', 'num'), c('Salto de km', 'num'), c('Estado', 'texto', 12), c('Cerrada por', 'texto', 24), c('Nota', 'texto', 34)],
      filas: r.salidas.map((s) => [pared(s.salio_en), pared(s.volvio_en), s.placa, s.conductor_nombre, s.km_inicial, s.km_final, s.estado === 'cerrada' ? recorrido(s) : null, s.km_salto, s.estado === 'cerrada' ? 'Cerrada' : 'En ruta', s.cerrada_por_nombre, s.nota_cierre]) },
    { nombre: 'Anuladas', filtro: true, columnas: [c('Qué', 'texto', 12), c('No.', 'num', 9), c('Fecha', 'fechahora'), c('Cliente o placa', 'texto', 28), c('Conductor', 'texto', 24), c('Anuló', 'texto', 24), c('Cuándo', 'fechahora'), c('Motivo', 'texto', 40)],
      filas: [...r.anuladas.map((x) => ['Servicio', x.numero, pared(x.entregado_en), x.cliente, x.conductor_nombre, x.anulada_por_nombre, pared(x.anulada_en), x.motivo]),
        ...r.salidasAnuladas.map((s) => ['Salida', null, pared(s.salio_en), s.placa, s.conductor_nombre, s.anulada_por_nombre, pared(s.anulada_en), s.motivo])] },
    ...(r.plata ? [
      { nombre: 'Ganancia', filtro: true, columnas: [c('Tipo', 'texto', 12), c('Vehículo o cliente', 'texto', 30), c('Ingresos', 'plata', 15), c('Gastos', 'plata', 15), c('Ganancia', 'plata', 15), c('Km', 'num'), c('Ingreso por km', 'plata', 15), c('Gasto por km', 'plata', 14), c('Ganancia por km', 'plata', 16), c('Km por galón', 'decimal', 13), c('Sin precio', 'num')],
        filas: [...r.plata.vehiculos.map((v) => ['Vehículo', v.placa, v.ingresos, v.gastos, v.margen, v.km, v.ingresoKm, v.gastoKm, v.margenKm, v.kmGalon, null]), ...r.plata.clientes.map((v) => ['Cliente', v.cliente, v.ingresos, v.gastos, v.margen, null, null, null, null, null, v.sinPrecio])] },
      { nombre: 'Viajes', filtro: true, columnas: [c('Salió', 'fechahora'), c('Placa', 'texto', 10), c('Conductor', 'texto', 24), c('Servicios', 'num'), c('Km', 'num'), c('Ingresos', 'plata', 15), c('Gastos', 'plata', 15), c('Ganancia', 'plata', 15)],
        filas: r.plata.viajes.map((v) => [pared(v.salida.salio_en), v.salida.placa, v.salida.conductor_nombre, v.entregas, v.km, v.ingresos, v.gastos, v.margen]) },
      { nombre: 'Gastos', filtro: true, columnas: [c('Fecha', 'fecha', 12), c('Placa', 'texto', 10), c('Qué fue', 'texto', 16), c('Valor', 'plata', 15), c('Galones', 'decimal'), c('Recibo', 'texto', 16), c('Nota', 'texto', 34)],
        filas: r.gastos.map((g) => [g.fecha, g.placa, GASTO[g.categoria], Number(g.monto), g.galones == null ? null : Number(g.galones), g.comprobante_num, g.nota]) }] : []),
    { nombre: 'Revisiones', filtro: true, columnas: [c('Fecha', 'fechahora'), c('Placa', 'texto', 10), c('Conductor', 'texto', 24), c('Resultado', 'texto', 12), c('Qué tenía', 'texto', 30), c('Grave', 'texto', 8), c('Nota', 'texto', 34), c('Atendió', 'texto', 24)],
      filas: r.revisiones.map((x) => [pared(x.hecho_en), x.placa, x.conductor_nombre, x.todo_bien ? 'Todo bien' : 'Falla', x.fallas.join(', '), x.grave ? 'Sí' : '', x.nota, x.atendida_por_nombre]) },
    { nombre: 'Vencimientos', filtro: true, columnas: [c('Vehículo o conductor', 'texto', 26), c('Documento', 'texto', 28), c('Número', 'texto', 18), c('Entidad', 'texto', 22), c('Vence', 'fecha', 12), c('Días', 'num'), c('Estado', 'texto', 12)],
      filas: (x.documentos || []).map((d) => [d.placa || d.conductor_nombre, d.titulo, d.numero, d.entidad, d.fecha_vencimiento, d.dias, C.VENCE[d.estado]]) },
    { nombre: 'Clientes inactivos', filtro: true, columnas: [c('Cliente', 'texto', 30), c('Días sin pedir', 'num', 15), c('Último servicio', 'fechahora'), c('Pedía cada (días)', 'decimal', 17), c('Servicios', 'num'), c('Teléfono', 'texto', 18)],
      filas: (x.inactivos || []).map((i) => [i.nombre, i.dias, pared(i.ultima), i.cada, i.entregas, i.telefono]) },
    { nombre: 'Auditoría', filtro: true, columnas: [c('Cuándo', 'fechahora'), c('Quién', 'texto', 24), c('Qué hizo', 'texto', 28), c('Sobre', 'texto', 30), c('Motivo', 'texto', 34), c('Cambió', 'texto', 60)],
      filas: (x.auditoria || []).map((a) => [pared(a.cuando), a.quien_nombre, a.accion.replace('remisión', 'servicio').replace('valor de la entrega', 'valor del servicio'), a.referencia, a.motivo, cambios(a).map(([k, p, q]) => `${k}: ${p} → ${q}`).join('; ')]) },
  ];

  /* =========================================================
     LA PESTAÑA. k es el contexto que arma app.js (eventosJefe)
     ========================================================= */
  const montar = (k) => {
    const { $, $$, esc, num, plata, cuando, plural, hoyStr, avisar } = raiz.Zona;
    const caja = $('#reportes');
    let tipo = 'mes', D = null, R = null, A = null, F = null, X = {}, act = [], pedido = 0, hallado = null, aviso = '', parte = 'resumen', verAud = 40;
    const hoy = () => hoyStr();
    const PARTES = [['resumen', 'Resumen'], ['vehiculos', 'Vehículos'], ['conductores', 'Conductores'], ['clientes', 'Clientes'], ...(k.admin ? [['ganancia', 'Ganancia']] : []), ['revisiones', 'Revisiones'], ['vence', 'Vencimientos'], ['auditoria', 'Auditoría']];
    caja.innerHTML = `
      <div class="al-dia no-papel"><span data-al-dia></span><button type="button" class="btn btn--claro btn--chico" data-actualizar>Actualizar</button></div>
      <div id="rep-abiertas"></div>
      <form class="buscar no-papel" id="rep-buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="rep-q" placeholder="No., PROV-XXXX o factura" autocomplete="off" aria-label="Buscar por número de servicio, código provisional o factura"><button type="submit" class="enlace">Buscar</button></form>
      <div id="rep-hallado" class="no-papel"></div>
      <div class="tarjeta no-papel"><div class="seg seg--cinco" role="group" aria-label="Período">${[['dia', 'Hoy'], ['siete', '7 días'], ['semana', 'Semana'], ['mes', 'Mes'], ['rango', 'Rango']].map(([a, b]) => `<button type="button" data-per="${a}" aria-pressed="${a === tipo}">${b}</button>`).join('')}</div>
        <div id="rep-fechas" class="dos"></div>
        <div class="dos dos--txt"><div><label for="rep-placa">Vehículo</label><select id="rep-placa" class="campo"></select></div><div><label for="rep-cond">Conductor</label><select id="rep-cond" class="campo"></select></div></div>
        <div class="dos dos--txt"><div><label for="rep-cli">Cliente</label><select id="rep-cli" class="campo"></select></div><div><label for="rep-est">Facturación</label><select id="rep-est" class="campo"><option value="">Todas</option>${Object.entries(FACT).map(([a, b]) => `<option value="${a}">${b}</option>`).join('')}</select></div></div>
        <div class="dos dos--txt rep-salen"><button type="button" class="btn btn--claro" id="rep-xlsx" disabled>Exportar Excel</button><button type="button" class="btn btn--claro" id="rep-pdf" disabled>Imprimir o PDF</button></div></div>
      <div class="chips chips--fila no-papel" role="group" aria-label="Secciones">${PARTES.map(([a, b]) => `<button type="button" class="chip" data-sec="${a}" aria-pressed="${a === parte}">${b}</button>`).join('')}</div>
      <div id="rep-cuerpo" class="pila" aria-live="polite"></div>`;

    const fechas = () => {
      const campo = (id, t, tp, v) => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" type="${tp}" value="${v}" max="${tp === 'month' ? hoy().slice(0, 7) : hoy()}"></div>`;
      $('#rep-fechas').innerHTML = tipo === 'mes' ? campo('rep-a', 'Mes', 'month', hoy().slice(0, 7)) : tipo === 'rango' ? campo('rep-a', 'Desde', 'date', hoy().slice(0, 8) + '01') + campo('rep-b', 'Hasta', 'date', hoy()) : tipo === 'semana' ? campo('rep-a', 'Un día de la semana', 'date', hoy()) : '';
    };
    const corta = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const opciones = () => {
      const poner = (id, todos, lista) => { const s = $(id), v = s.value; if (v && !lista.some(([x]) => x === v)) lista.push([v, s.selectedOptions[0].textContent]);
        s.innerHTML = `<option value="">${todos}</option>` + lista.sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([x, t]) => `<option value="${esc(x)}">${esc(t)}</option>`).join(''); s.value = v; };
      const unicos = (l) => [...new Map(l).entries()], d = k.datos(), sal = [...(D?.salidas || []), ...k.vivo().abiertas], rem = D?.remisiones || [];
      poner('#rep-placa', 'Todos', unicos([...sal.map((s) => [s.placa, k.placaTxt(s.placa)]), ...d.vehiculos.map((v) => [v.placa, [k.placaTxt(v.placa), v.descripcion].filter(Boolean).join(' · ')])]));
      poner('#rep-cond', 'Todos', unicos([...rem, ...sal].map((x) => [x.conductor, x.conductor_nombre])));
      poner('#rep-cli', 'Todos', unicos([...rem.map((r) => [claveCliente(r), r.cliente]), ...d.clientes.map((x) => [x.id, x.nombre])]));
    };

    const cargar = async () => {
      const a = $('#rep-a')?.value || hoy(), b = $('#rep-b')?.value;
      if (tipo === 'rango' && !b) return;
      const n = ++pedido, p = periodo(tipo, a, b), q = anterior(tipo, p, hoy());
      if (!D || D.desde !== p.desde || D.hasta !== p.hasta) { D = null; R = null; }
      aviso = ''; pintar();
      try {
        const [d, antes, ac] = await Promise.all([k.rpc('rem_reporte', { p_desde: p.desde, p_hasta: p.hasta }), k.rpc('rem_reporte', { p_desde: q.desde, p_hasta: q.hasta, p_corto: true }), k.rpc('rem_clientes_actividad')]);
        if (n !== pedido) return;
        D = { ...p, ...d, antes: { ...q, ...antes } }; act = ac;
      } catch (e) { if (n !== pedido) return; aviso = k.textoError(e); }
      pintar();
    };

    /* --- Dibujo --- */
    const kpi = (t, v, s, os) => `<div class="kpi${os ? ' kpi--os' : ''}"><small>${t}</small><b>${v}</b><em>${s}</em></div>`;
    // "12 % más que antes". Si antes era cero no hay porcentaje.
    const vs = (a, b) => { if (!b) return a ? 'Antes no hubo' : 'Igual que antes'; const p = Math.round((a - b) / Math.abs(b) * 100); return p === 0 ? 'Igual que antes' : `${num(Math.abs(p))} % ${p > 0 ? 'más' : 'menos'} que antes`; };
    const barra = (n, max) => `<span class="barra" aria-hidden="true"><i style="width:${n > 0 && max ? Math.max(2, Math.round((n / max) * 100)) : 0}%"></i></span>`;
    const us = (l) => l.map((u) => `${num(u.total)} ${esc(u.unidad)}`).join(' · ');
    const mantHtml = (m) => m.estado === 'sin' ? '<span class="badge">Sin mantenimiento configurado</span>'
      : `<span class="badge badge--${{ al_dia: 'ok', proximo: 'co', vencido: 'mal' }[m.estado]}">Mantenimiento ${{ al_dia: `al día · faltan ${num(m.faltan)} km`, proximo: `próximo · faltan ${num(m.faltan)} km`, vencido: `vencido${m.faltan ? ` hace ${num(-m.faltan)} km` : ''}` }[m.estado]}</span>`;
    const alertaTxt = (a) => ({ menos: `marcaba ${num(-a.km)} km menos que la última vez`, salto: `salió con ${num(a.km)} km de más`, recorrido: `recorrió ${num(a.km)} km en una salida` }[a.tipo]);
    const anulo = (x) => `Anuló ${esc(x.anulada_por_nombre || 'sin dato')}${x.anulada_en ? ' · ' + esc(cuando(x.anulada_en)) : ''}<br>Motivo: ${esc(x.motivo)}`;
    const btnSal = (s, a, b, der = '') => `<button type="button" class="fila fila--btn" data-sal="${esc(s.id)}">${k.chapa(s.placa)}<span class="fila__d"><b>${a}</b><small>${b}</small></span>${der}</button>`;
    const btnRem = (r, b) => `<button type="button" class="fila fila--btn" data-rem="${esc(r.id)}"><span class="fila__d"><b>No. ${r.numero}${r.codigo_provisional ? ` · ${esc(r.codigo_provisional)}` : ''} · ${esc(r.cliente)}</b><small>${b}</small></span></button>`;
    const panel = (t, sub, cuerpo) => `<section class="panel"><h2>${t}${sub ? `<small>${sub}</small>` : ''}</h2>${cuerpo}</section>`;
    const vacio = (t) => `<p class="vacio">${t}</p>`, linea = (a, b) => `<div class="co-l"><span>${a}</span><b>${b}</b></div>`, insignia = (n, uno, varios, c = '') => (n ? `<span class="badge${c ? ' badge--' + c : ''}">${plural(n, uno, varios)}</span>` : '');
    // Una columna por día. En el celular con un mes caben porque el ancho se reparte.
    const dias = (l) => { const m = Math.max(1, ...l.map((x) => x[1])); return l.length < 2 || l.length > 62 ? '' : panel('Servicios por día', `máximo ${num(m === 1 && !l.some((x) => x[1]) ? 0 : m)}`, `<div class="dias" role="img" aria-label="Servicios por día. ${l.filter((x) => x[1]).map(([d, n]) => `${corta(d)}: ${n}`).join(', ') || 'Sin servicios'}">${l.map(([d, n]) => `<i title="${corta(d)}: ${n}" style="height:${n ? Math.max(4, n / m * 100) : 0}%"></i>`).join('')}</div><div class="dias__p"><span>${corta(l[0][0])}</span><span>${corta(l.at(-1)[0])}</span></div>`); };

    const secciones = {
      resumen: () => {
        const p = R.plata?.total, q = A.plata?.total;
        return `<div class="kpis">${kpi('Servicios', num(R.remisiones.length), vs(R.remisiones.length, A.remisiones.length), true)}${kpi('Kilómetros', num(R.km), vs(R.km, A.km))}${kpi('Salidas', num(R.salidas.length), vs(R.salidas.length, A.salidas.length))}${kpi('Sin servicios', num(R.sinEntregas.length), 'Salidas cerradas')}
          ${p ? kpi('Ingresos', plata(p.ingresos), vs(p.ingresos, q.ingresos)) + kpi('Gastos', plata(p.gastos), vs(p.gastos, q.gastos)) + kpi('Ganancia', plata(p.margen), vs(p.margen, q.margen), true) : ''}${kpi('Alertas de km', num(R.alertas.length), 'Saltos o recorridos largos')}</div>
        <p class="nota nota--0">«Antes» es del ${corta(D.antes.desde)} al ${corta(D.antes.hasta)}.</p>${p?.sinPrecio ? `<div class="alerta">${plural(p.sinPrecio, 'servicio no tiene', 'servicios no tienen')} precio y no están en los ingresos. Póngales precio en Ventas.</div>` : ''}
        ${R.unidades.length ? `<div class="tarjeta">${R.unidades.map((u) => linea(`Entregado en ${esc(u.unidad)}`, `${num(u.total)} ${esc(u.unidad)}`)).join('')}</div>` : ''}${dias(R.porDia)}
        ${F.cliente && R.salidas.length ? '<p class="nota nota--0">Los km son de toda la salida, aunque en ella se haya atendido a otros clientes.</p>' : ''}
        ${R.sinEntregas.length ? panel('Salidas sin servicios', '', `<div class="lista">${R.sinEntregas.map((s) => btnSal(s, esc(s.conductor_nombre), `${esc(cuando(s.salio_en))} · ${num(recorrido(s))} km${s.nota_cierre ? '<br>' + esc(s.nota_cierre) : ''}`)).join('')}</div>`) : ''}
        ${panel('Anuladas', '', `<div class="lista">${R.anuladas.map((r) => btnRem(r, anulo(r))).join('')}${R.salidasAnuladas.map((s) => btnSal(s, 'Salida de ' + esc(s.conductor_nombre), anulo(s))).join('')}</div>${R.anuladas.length + R.salidasAnuladas.length ? '' : vacio('Ninguna en este período.')}`)}`;
      },
      vehiculos: () => { const mk = Math.max(0, ...R.vehiculos.map((v) => v.km)); return panel('Por vehículo', 'km recorridos', R.vehiculos.map((v) => `<div class="rep-f"><div class="rep-f__a">${k.chapa(v.placa)}<span class="fila__d"><b>${num(v.km)} km</b><small>${plural(v.viajes, 'viaje', 'viajes')}${v.ultimoKm != null ? ` · va en ${num(v.ultimoKm)} km` : ''}</small></span></div>${barra(v.km, mk)}<div class="rep-f__b">${mantHtml(v.mant)}</div>
        ${v.alertas.map((a) => `<button type="button" class="enlace enlace--rojo" data-sal="${esc(a.salida.id)}">${esc(cuando(a.salida.salio_en))}: ${alertaTxt(a)}</button>`).join('')}</div>`).join('') || vacio('No hay vehículos.')); },
      conductores: () => { const mc = Math.max(0, ...R.conductores.map((x) => x.remisiones)); return panel('Por conductor', 'servicios', R.conductores.map((x) => `<div class="rep-f"><div class="rep-f__a"><span class="fila__d"><b>${esc(x.nombre)}</b><small>${plural(x.salidas, 'salida', 'salidas')} · ${num(x.km)} km · ${num(x.horas)} h en ruta${x.cerradas ? ` (${num(Math.round(x.horas / x.cerradas * 10) / 10)} h por salida)` : ''}</small></span><b>${num(x.remisiones)}</b></div>${barra(x.remisiones, mc)}
        <div class="rep-f__b">${insignia(x.abiertas, 'salida abierta', 'salidas abiertas', 'co')}${x.tarde ? `<span class="badge badge--mal">${plural(x.tarde, 'cerrada tarde', 'cerradas tarde')}: sus horas no cuentan</span>` : ''}${insignia(x.correcciones, 'corrección pedida', 'correcciones pedidas')}${insignia(x.fallas, 'falla reportada', 'fallas reportadas')}</div></div>`).join('') || vacio('Sin movimiento en este período.')); },
      clientes: () => { const ml = Math.max(0, ...R.clientes.map((x) => x.remisiones.length)); return panel('Por cliente', 'servicios', R.clientes.map((x, i) => `<details class="rep-f" data-cli="${esc(x.clave)}"><summary><div class="rep-f__a"><span class="fila__d"><b>${i + 1}. ${esc(x.nombre)}</b><small>${us(x.unidades)}${R.plata && x.valor ? ' · ' + plata(x.valor) : ''}</small></span><b>${num(x.remisiones.length)}</b></div>${barra(x.remisiones.length, ml)}
        <div class="rep-f__b">${x.facturacion.pendiente ? `<span class="badge badge--co">${num(x.facturacion.pendiente)} por facturar</span>` : ''}${insignia(x.facturacion.facturada, 'facturado', 'facturados', 'ok')}${insignia(x.facturacion.no_facturable, 'no facturable', 'no facturables')}</div></summary>
        <div class="lista">${x.remisiones.map((r) => btnRem(r, `${esc(cuando(r.entregado_en))} · ${us(unidades([r]))} · ${FACT[r.estado_facturacion || 'pendiente']}${r.numero_factura ? ' ' + esc(r.numero_factura) : ''}`)).join('')}</div></details>`).join('') || vacio('No hay servicios en este período.'))
        + panel('Dejaron de pedir', `más de ${num(k.ajustes().dias_inactivo)} días`, X.inactivos.map((c) => `<details class="rep-f" data-cli="i:${esc(c.id)}"><summary><div class="rep-f__a"><span class="fila__d"><b>${esc(c.nombre)}</b><small>Último servicio: ${esc(cuando(c.ultima))}</small></span><span class="badge badge--co">${plural(c.dias, 'día', 'días')}</span></div></summary>${linea('Pedía', c.cada == null ? 'Una sola vez' : c.cada < 1 ? 'Varias veces al día' : `Cada ${num(c.cada)} días`)}${linea('Servicios en total', num(c.entregas))}${linea('Cantidad en total', us(c.unidades))}${c.telefono ? `<a class="btn btn--claro btn--bloque" href="tel:${esc(c.telefono.replace(/[^0-9+]/g, ''))}">Llamar: ${esc(c.telefono)}</a>` : ''}</details>`).join('') || vacio('Todos los clientes están activos.')); },
      ganancia: () => { const p = R.plata, t = p.total, signo = (n) => `<b${n < 0 ? ' class="menos"' : ''}>${plata(n)}</b>`, fila = (izq, v, resto) => `<div class="rep-f"><div class="rep-f__a">${izq}${signo(v.margen)}</div><small class="nota">Ingresos ${plata(v.ingresos)} · Gastos ${plata(v.gastos)}</small>${resto}</div>`;
        return `<div class="kpis">${kpi('Ingresos', plata(t.ingresos), vs(t.ingresos, A.plata.total.ingresos))}${kpi('Gastos', plata(t.gastos), vs(t.gastos, A.plata.total.gastos))}${kpi('Ganancia', plata(t.margen), t.ingresos ? `${num(Math.round(t.margen / t.ingresos * 100))} % de los ingresos` : 'Sin ingresos', true)}${kpi('Ganancia por km', t.margenKm == null ? '–' : plata(t.margenKm), t.ingresoKm == null ? '' : `Entra ${plata(t.ingresoKm)}, sale ${plata(t.gastoKm)}`)}</div>
        ${F.estado ? '<p class="nota nota--0">El filtro de facturación no cambia esta sección.</p>' : ''}${t.sinPrecio ? `<div class="alerta">${plural(t.sinPrecio, 'servicio sin precio', 'servicios sin precio')}: la ganancia real es mayor.</div>` : ''}
        ${p.categorias.length ? panel('Gastos', plata(t.gastos), p.categorias.map((x) => `<div class="rep-f"><div class="rep-f__a"><span class="fila__d"><b>${GASTO[x.categoria]}</b></span><b>${plata(x.monto)}</b></div>${barra(x.monto, p.categorias[0].monto)}</div>`).join('')) : ''}
        ${p.vehiculos.length ? panel('Por vehículo', 'ganancia', p.vehiculos.map((v) => fila(`${k.chapa(v.placa)}<span class="fila__d"></span>`, v, `<div class="rep-f__b">${v.margenKm == null ? '' : `<span class="badge">${plata(v.margenKm)} por km</span>`}${v.kmGalon == null ? '' : `<span class="badge">${num(v.kmGalon)} km por galón</span>`}</div>`)).join('')) : ''}
        ${panel('Por cliente', 'ganancia', p.clientes.map((c) => fila(`<span class="fila__d"><b>${esc(c.cliente)}</b></span>`, c, c.sinPrecio ? `<div class="rep-f__b">${insignia(c.sinPrecio, 'sin precio', 'sin precio', 'co')}</div>` : '')).join('') || vacio('Sin servicios en este período.'))}
        ${t.sinRepartir > 0 ? `<p class="nota nota--0">${plata(t.sinRepartir)} en gastos no son de una salida con servicios: cuentan en el vehículo, no en los clientes.</p>` : ''}
        ${panel('Por viaje', 'los 30 más recientes', `<div class="lista">${p.viajes.slice(0, 30).map((v) => btnSal(v.salida, esc(v.salida.conductor_nombre), `${esc(cuando(v.salida.salio_en))} · ${plural(v.entregas, 'servicio', 'servicios')} · ${num(v.km)} km`, `<span class="fila__v">${signo(v.margen)}</span>`)).join('') || vacio('Sin salidas en este período.')}</div>`)}`; },
      revisiones: () => { const bien = R.revisiones.length - R.fallas.length, sin = R.salidas.filter((s) => !D.preoperacionales.some((x) => x.salida_id === s.id)).length, cuales = [...grupo(R.fallas.flatMap((x) => x.fallas), (x) => x)].map(([t, l]) => [t, l.length]).sort((a, b) => b[1] - a[1]);
        return `<div class="kpis">${kpi('Todo bien', num(bien), 'revisiones')}${kpi('Con fallas', num(R.fallas.length), plural(R.fallas.filter((x) => x.grave).length, 'grave', 'graves'))}${kpi('Sin atender', num(R.fallas.filter((x) => !x.atendida_en).length), 'fallas')}${kpi('Sin revisión', num(sin), 'salidas')}</div>
        ${cuales.length ? `<div class="tarjeta">${cuales.map(([t, n]) => linea(esc(t), num(n))).join('')}</div>` : ''}
        ${panel('Fallas reportadas', '', `<div class="lista">${R.fallas.map((x) => `<div class="fila">${k.chapa(x.placa)}<span class="fila__d"><b>${esc(x.fallas.join(', '))}</b><small>${esc(cuando(x.hecho_en))} · ${esc(x.conductor_nombre)}${x.nota ? '<br>' + esc(x.nota) : ''}${x.atendida_en ? `<br>La atendió ${esc(x.atendida_por_nombre)} · ${esc(cuando(x.atendida_en))}` : ''}</small></span><span class="badge badge--${x.atendida_en ? 'ok' : x.grave ? 'mal' : 'co'}">${x.atendida_en ? 'Atendida' : x.grave ? 'Grave' : 'Pendiente'}</span></div>`).join('') || vacio('Ninguna en este período.')}</div>`)}
        ${panel('Correcciones pedidas', '', `<div class="lista">${R.correcciones.map((x) => `<div class="fila"><span class="fila__d"><b>No. ${x.numero} · ${esc(x.conductor_nombre)}</b><small>${esc(x.nota)}${x.respuesta ? '<br>Respuesta: ' + esc(x.respuesta) : ''}</small></span><span class="badge badge--${{ pendiente: 'co', aprobada: 'ok', rechazada: 'mal' }[x.estado]}">${{ pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada' }[x.estado]}</span></div>`).join('') || vacio('Ninguna en este período.')}</div>`)}`; },
      vence: () => { const l = X.documentos, m = k.datos().vehiculos.filter((v) => v.activo && (!F.placa || v.placa === F.placa)).map((v) => [v, mantenimiento(v)]); return panel('Documentos', 'a hoy', `<div class="lista">${l.map(k.docs.fila).join('') || vacio('No hay documentos guardados. Agréguelos en Ajustes.')}</div>`) + panel('Mantenimiento', 'a hoy', `<div class="lista">${m.map(([v, x]) => `<div class="fila">${k.chapa(v.placa)}<span class="fila__d">${mantHtml(x)}</span></div>`).join('') || vacio('No hay vehículos.')}</div>`); },
      auditoria: () => { const l = X.auditoria, copias = R.remisiones.filter((r) => r.impresiones_count > 1), forzadas = R.salidas.filter((s) => s.cerrada_por && s.cerrada_por !== s.conductor), choques = [...R.salidas, ...R.remisiones].filter((x) => x.motivo_revision), pend = k.vivo();
        return panel('Por revisar', 'todas las fechas', `<div class="lista">${pend.revisar_remisiones.map((r) => btnRem(r, `${esc(cuando(r.entregado_en))} · ${esc(r.conductor_nombre)}<br>${esc(r.revision_nota)}`)).join('')}${pend.revisar_salidas.map((s) => btnSal(s, esc(s.conductor_nombre), `${esc(cuando(s.salio_en))}<br>${esc(s.revision_nota)}`)).join('')}</div>${pend.revisar_remisiones.length + pend.revisar_salidas.length ? '' : vacio('Nada por revisar.')}`)
        + `<div class="tarjeta">${linea('Tiquetes impresos', num(R.remisiones.reduce((t, r) => t + (r.impresiones_count || 0), 0)))}${linea('Servicios con copia', num(copias.length))}${linea('Salidas que cerró un jefe', num(forzadas.length))}${linea('Llegaron con conflicto', num(choques.length))}${linea('Conflictos ya revisados', num(choques.filter((x) => !x.revision_jefe).length))}</div>`
        + (copias.length ? panel('Impresas más de una vez', '', `<div class="lista">${copias.map((r) => btnRem(r, `${num(r.impresiones_count)} veces · ${esc(r.conductor_nombre)}`)).join('')}</div>`) : '')
        + panel('Cambios', num(l.length), `<div class="lista">${l.map((a, i) => `<div class="fila${i >= verAud ? ' solo-papel' : ''}"><span class="fila__d"><b class="mayus">${esc(a.accion.replace('remisión', 'servicio').replace('valor de la entrega', 'valor del servicio'))}${a.referencia && !/^[0-9a-f-]{36}$/.test(a.referencia) ? ' · ' + esc(a.referencia) : ''}</b><small>${esc(cuando(a.cuando))} · ${esc(a.quien_nombre || 'Sistema')}${a.motivo ? '<br>' + esc(a.motivo) : ''}${cambios(a).slice(0, 4).map(([c0, x, y]) => `<br>${esc(c0)}: ${esc(x)} → ${esc(y)}`).join('')}</small></span></div>`).join('') || vacio('Nada en este período.')}</div>${l.length > verAud ? '<button type="button" class="enlace no-papel" data-mas>Ver más</button>' : ''}`); },
    };

    const pintar = () => {
      k.alDia();
      $('#rep-abiertas').innerHTML = k.abiertasHtml();
      opciones();
      $('#rep-hallado').innerHTML = !hallado ? '' : `<div class="tarjeta lista">${hallado.map(k.filaRem).join('') || vacio('No hay un servicio con ese número, código o factura.')}</div>`;
      const c0 = $('#rep-cuerpo');
      if (!D) R = null;
      $('#rep-xlsx').disabled = $('#rep-pdf').disabled = !D;
      if (!D) { c0.innerHTML = aviso ? `<div class="alerta alerta--mal">${esc(aviso)}</div>` : vacio('Cargando…'); return; }
      const g = k.datos(), base = { vehiculos: g.vehiculos, clientes: g.clientes, ajustes: k.ajustes() };
      F = { desde: D.desde, hasta: D.hasta, placa: $('#rep-placa').value, conductor: $('#rep-cond').value, cliente: $('#rep-cli').value, estado: $('#rep-est').value };
      R = calcular({ ...D, ...base, abiertas: k.vivo().abiertas }, F); A = calcular({ ...D.antes, ...base }, { ...F, desde: D.antes.desde, hasta: D.antes.hasta });
      X = { auditoria: D.auditoria, documentos: k.docs.lista().filter((d) => (!F.placa || d.placa === F.placa) && (!F.conductor || d.conductor === F.conductor)), inactivos: C.inactivos(g.clientes, act, hoy(), k.ajustes().dias_inactivo).filter((x) => !F.cliente || x.id === F.cliente) };
      const abiertos = new Set($$('details[open]', c0).map((x) => x.dataset.cli));
      // En pantalla se ve una sección; en el papel salen todas
      c0.innerHTML = `${aviso ? `<div class="alerta alerta--mal">${esc(aviso)}</div>` : ''}<div class="papel-cab"><img src="img/logo-servisol-nav.png" alt="Servisol Group"><b>Reporte de Servicios</b></div><p class="nota nota--0" id="rep-titulo">${esc(titulo())}</p>
        ${PARTES.map(([id]) => `<div class="pila rep-sec${id === parte ? '' : ' solo-papel'}" data-seccion="${id}">${secciones[id]()}</div>`).join('')}`;
      $$('details', c0).forEach((x) => { x.open = abiertos.has(x.dataset.cli); });
    };
    const titulo = () => {
      const t = (id) => ($(id).value ? $(id).selectedOptions[0].textContent : '');
      return [F.desde === F.hasta ? corta(F.desde) : `${corta(F.desde)} a ${corta(F.hasta)}`, t('#rep-placa'), t('#rep-cond'), t('#rep-cli'), t('#rep-est')].filter(Boolean).join(' · ');
    };

    /* --- Botones --- */
    caja.addEventListener('click', (e) => {
      const b = e.target.closest('[data-per],[data-sec],[data-rem],[data-sal],[data-doc],[data-mas]'); if (!b) return;
      if (b.dataset.per) { tipo = b.dataset.per; $$('[data-per]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); fechas(); cargar(); return; }
      if (b.dataset.sec) { parte = b.dataset.sec; $$('[data-sec]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $$('[data-seccion]', caja).forEach((x) => x.classList.toggle('solo-papel', x.dataset.seccion !== parte)); b.scrollIntoView({ inline: 'center', block: 'nearest' }); return; }
      if (b.dataset.mas !== undefined) { verAud += 100; return pintar(); }
      if (b.dataset.doc) return k.docs.abrir(b.dataset.doc);
      const p = k.vivo();
      if (b.dataset.rem) k.abrirRem([...(D?.remisiones || []), ...(hallado || []), ...p.revisar_remisiones].find((x) => x.id === b.dataset.rem));
      else k.abrirSal([...(D?.salidas || []), ...p.abiertas, ...p.revisar_salidas].find((x) => x.id === b.dataset.sal));
    });
    caja.addEventListener('change', (e) => { if (e.target.closest('#rep-fechas')) cargar(); else if (e.target.matches('select')) pintar(); });
    const buscar = async () => { const q = $('#rep-q').value.trim(); hallado = q ? await k.rpc('rem_buscar', { p_texto: q }) : null; pintar(); };
    $('#rep-buscar').addEventListener('submit', (e) => { e.preventDefault(); buscar().catch((err) => avisar(k.textoError(err), 'mal')); });
    $('#rep-q').addEventListener('input', (e) => { if (!e.target.value && hallado) { hallado = null; pintar(); } });
    $('#rep-xlsx').addEventListener('click', () => {
      if (!R) return;
      const b = raiz.ParqExcel.libro(hojas(R, 'Servicios · ' + titulo(), X)), a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([b], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `Servicios ${F.desde}${F.hasta !== F.desde ? ' a ' + F.hasta : ''}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    });
    // En el papel se ven todas los servicios de cada cliente
    let cerrados = [];
    raiz.addEventListener('beforeprint', () => { cerrados = $$('details:not([open])', caja); cerrados.forEach((x) => { x.open = true; }); });
    raiz.addEventListener('afterprint', () => { cerrados.forEach((x) => { x.open = false; }); });
    $('#rep-pdf').addEventListener('click', () => raiz.print());

    fechas();
    return { cargar, pintar, refrescar: () => Promise.all([cargar(), hallado && buscar().catch(() => {})]) };
  };

  const api = { HORAS_TARDE, FACT, MANT, codigoProvisional, anterior, cambios, recorrido, alertasKm: C.alertasKm, mantenimiento, horasDe, cerradaTarde, periodo, claveCliente, unidades, calcular, hojas, montar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.RemReportes = api;
})(typeof window !== 'undefined' ? window : globalThis);
