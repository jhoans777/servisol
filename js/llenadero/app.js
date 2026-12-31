/* Servisol Group · Llenadero de agua
   - Entra con la misma cuenta de la página (cédula o correo). Lo pueden usar los
     administradores y los empleados con la app "llenadero" asignada en Usuarios.
   - Los datos viven en tablas de Supabase (esquema web, tablas llen_*), protegidas
     con reglas RLS: ver supabase/04-llenadero.sql. Ocultar botones aquí es solo
     comodidad; la seguridad real está en Supabase.
   - Sin señal: abre con la última copia y se siguen registrando despachos, gastos y
     placas nuevas. Quedan guardados en este equipo (js/sin-senal.js) y suben solos
     cuando vuelve la conexión. Lo demás (turno, consignar, pagos, informes) pide internet.
   - Las reglas del medidor, el cuadre y los reportes vienen de la app anterior
     (js/llenadero/medidor.js y reportes.js). */
(() => {
  'use strict';
  const Z = window.Zona, M = window.SCMeter;
  const { $, $$, esc, soloNum, avisar, mostrar, ponerEstado } = Z;
  const esEntero = (v) => /^\d+$/.test(String(v ?? ''));
  const plata = (n) => '$ ' + M.num(n);
  const hora = (ts) => new Date(ts).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });
  const SS = window.SinSenal, Q = SS.crear('llenadero');
  const nuevoId = (p) => p + SS.uuid();
  const sinGuion = (p) => String(p || '').replace(/-/g, '');

  const IC = {
    despacho: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    turno: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    placas: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h10"/>',
    reportes: '<path d="M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-6"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    hoja: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    impresora: '<path d="M7 8V3h10v5M7 17H4v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7h-3M7 14h10v7H7z"/>',
    alerta: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    mal: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16h.01"/>',
  };
  const ic = Z.iconos(IC);

  /* ---------- Estado ---------- */
  let sb = null, yo = null, esAdmin = false;
  let filas = { placas: [], turnos: [], despachos: [], gastos: [], config: {} };
  // Correos de clientes y placas de contado: se piden solo cuando se necesitan y quedan en memoria (cargarClientes)
  let extra = { listo: false, contado: [], contadoOk: null, clientes: [], clientesOk: null };
  // Lo que falta por subir, y lo que el servidor no recibió (sigue guardado hasta que se resuelva)
  const cola = () => Q.lista().filter((op) => !op.error), retenidos = () => Q.lista().filter((op) => op.error);
  let S = null;              // estado en el formato de la app anterior (lo usan medidor.js y reportes.js)
  let vista = 'despacho';
  const ui = { modo: null, medio: 'Efectivo',
    editId: null, iniManual: false, valorOtro: false, empTocado: false };
  const clave = (n) => `llen_${n}_${yo?.id || ''}`;

  /* ---------- Avisos y preguntas ---------- */
  const preguntar = (titulo, texto, si = 'Sí') => new Promise((ok) => {
    const d = $('#dlg-preg'); $('#pr-t').textContent = titulo; $('#pr-txt').textContent = texto; $('#pr-si').textContent = si;
    d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => ok(d.returnValue === 'si'), { once: true });
  });
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
  // Con registros sin subir no se cierra la sesión: se quedarían en este equipo sin que nadie los vea
  const salir = async () => {
    if (!yo) return true;
    await Q.releer().catch(() => {});
    if (cola().length && navigator.onLine) { await vaciar(); if (cola().length) await vaciar(); }
    const n = Q.lista().length;
    if (n) avisar(retenidos().length ? 'No se puede cerrar la sesión: hay registros que el servidor no recibió. Resuélvalos en el aviso de arriba.'
      : `No se puede cerrar la sesión: hay ${n === 1 ? '1 registro' : n + ' registros'} por enviar. Busque señal y toque «Enviar ahora».`, 'mal');
    return !n;
  };

  /* ---------- Datos ---------- */
  // Lo que dejó la versión anterior de la página en localStorage pasa a la cola nueva; se borra de allá solo cuando ya quedó guardado
  const pasarLoViejo = async () => {
    for (const [n, hacer] of [['cola', (op) => ({ ...op, sinRed: true })], ['rechazados', (x) => ({ t: x.d?.placa ? 'desp' : 'gasto', nuevo: true, d: x.d, error: 'No se pudo guardar' })]]) {
      let l = []; try { l = JSON.parse(localStorage.getItem(clave(n))) || []; } catch {}
      for (const x of l) await Q.poner(hacer(x));
      localStorage.removeItem(clave(n));
    }
  };
  // La foto para abrir sin señal. De los clientes solo va el nombre: sin correos ni teléfonos
  let lecturaFoto = null, lecturaEn = 0;
  const guardarFoto = () => {
    if (!filas.desde) return;
    const ab = filas.turnos.find((t) => !t.cerrado_en)?.id, ventana = (l) => l.filter((x) => x.fecha >= filas.desde || x.turno_id === ab || x.id === ab);
    return Q.guardarFoto({ filas: { ...filas, turnos: ventana(filas.turnos), despachos: ventana(filas.despachos), gastos: ventana(filas.gastos) },
      contado: extra.contado.map(({ correo, ...x }) => x), clientes: extra.clientes.map((c) => ({ nombre: c.nombre })), lectura: TC.estado()?.lectura ?? lecturaFoto, lecturaEn });
  };
  const ponerFoto = async () => {
    let c = (await Q.foto())?.d;
    if (!c) { try { const v = JSON.parse(localStorage.getItem(clave('cache'))); if (v) { delete v.contado; delete v.contadoOk; c = { filas: v }; } } catch {} }
    if (!c?.filas) return;
    filas = c.filas; extra = { ...extra, contado: c.contado || [], clientes: c.clientes || [] };
    lecturaFoto = c.lectura ?? null; lecturaEn = c.lecturaEn || 0;
  };

  /* ---------- Lectura (cuida el tráfico de Supabase) ----------
     - Completa: el mes actual y el anterior (lo que usan Turno, Clientes y Reportes) + el turno abierto.
       Se hace al entrar, al cerrar o abrir turno, al tocar "En línea" y cada 10 minutos.
     - Liviana (cada 20 s): solo el turno abierto, sus despachos y gastos, placas y configuración.
       Los turnos cerrados ya no cambian (RLS), así que no hace falta volver a bajarlos.
     - Un período, un día o un turno (Reportes, facturas): se leen frescos cuando se piden (leerPeriodo, leerDia, leerTurnos)
       y quedan en memoria; a localStorage solo va la ventana. */
  const traerTodo = async (tabla, orden, filtro = (q) => q, columnas = '*') => {
    const conId = /^llen_(turnos|despachos|gastos|pagos_credito|recaudo|anticipos|anulados)$/.test(tabla); // desempate fijo: las páginas no repiten ni saltan filas
    let out = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await (conId ? filtro(sb.from(tabla).select(columnas)).order(orden, { ascending: true }).order('id', { ascending: true })
        : filtro(sb.from(tabla).select(columnas)).order(orden, { ascending: true })).range(desde, desde + 999);
      if (error) throw error;
      out = out.concat(data);
      if (data.length < 1000) return out;
    }
  };
  const inicioVentana = () => { const [y, m] = M.todayStr().split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); };
  const COMPLETA_CADA = 10 * 60e3;
  let ultimaCompleta = 0;
  const leerComunes = () => Promise.all([
    traerTodo('llen_placas', 'placa'),
    sb.from('llen_config').select('clave, valor').then(({ data, error }) => { if (error) throw error; return data; }),
    // El agua que asignó el gerente en Servicios y falta cargar (supabase/99). Si falla, se deja la última lista y lo demás sigue
    Z.rpc(sb, 'llen_viajes', {}, 15000).catch((e) => { if (esRed(e) || SS.sesionVencida(e)) throw e; console.warn('[Llenadero] viajes:', e); return filas.viajes || []; }),
  ]);
  const ponerComunes = ([placas, config, viajes]) => {
    filas.placas = placas; filas.viajes = viajes; filas.config = Object.fromEntries(config.map((c) => [c.clave, c.valor]));
  };
  const leerCompleta = async () => {
    const desde = inicioVentana();
    const [comunes, turnos, despachos, gastos] = await Promise.all([
      leerComunes(),
      traerTodo('llen_turnos', 'abierto_en', (q) => q.or(`fecha.gte.${desde},cerrado_en.is.null`)),
      traerTodo('llen_despachos', 'creado_en', (q) => q.gte('fecha', desde)),
      traerTodo('llen_gastos', 'creado_en', (q) => q.gte('fecha', desde)),
    ]);
    // Despachos y gastos del turno abierto aunque haya empezado antes de la ventana
    const abierto = turnos.find((t) => !t.cerrado_en);
    if (abierto && abierto.fecha < desde) {
      const [d, g] = await Promise.all([traerTodo('llen_despachos', 'creado_en', (q) => q.eq('turno_id', abierto.id).lt('fecha', desde)),
        traerTodo('llen_gastos', 'creado_en', (q) => q.eq('turno_id', abierto.id).lt('fecha', desde))]);
      despachos.unshift(...d); gastos.unshift(...g);
    }
    // Lo más viejo que ya se pidió en esta sesión se conserva (los turnos, solo si estaban cerrados)
    const viejos = (lista, nuevos) => { const ya = new Set(nuevos.map((x) => x.id)); return lista.filter((x) => x.fecha < desde && !ya.has(x.id)).concat(nuevos); };
    filas = { ...filas, turnos: viejos(filas.turnos.filter((t) => t.cerrado_en), turnos), despachos: viejos(filas.despachos, despachos), gastos: viejos(filas.gastos, gastos), desde };
    ponerComunes(comunes);
    ultimaCompleta = Date.now();
  };
  const leerLiviana = async () => {
    const abierto = filas.turnos.find((t) => !t.cerrado_en);
    if (!filas.desde || Date.now() - ultimaCompleta > COMPLETA_CADA) return leerCompleta();
    if (!abierto) { // de noche o entre turnos: solo ver si ya abrieron uno y lo despachado hoy
      const hoy = M.todayStr();
      const [comunes, turnos, despachos] = await Promise.all([leerComunes(), traerTodo('llen_turnos', 'abierto_en', (q) => q.is('cerrado_en', null)), traerTodo('llen_despachos', 'creado_en', (q) => q.eq('fecha', hoy))]);
      if (turnos.length) return leerCompleta();
      filas.despachos = filas.despachos.filter((x) => x.fecha !== hoy).concat(despachos);
      return ponerComunes(comunes);
    }
    const [comunes, turnos, despachos, gastos] = await Promise.all([
      leerComunes(),
      traerTodo('llen_turnos', 'abierto_en', (q) => q.or(`cerrado_en.is.null,id.eq."${String(abierto.id).replace(/["\\]/g, '')}"`)),
      traerTodo('llen_despachos', 'creado_en', (q) => q.eq('turno_id', abierto.id)),
      traerTodo('llen_gastos', 'creado_en', (q) => q.eq('turno_id', abierto.id)),
    ]);
    // Si otro operador cerró el turno (o abrió otro), se lee todo de nuevo
    const ahora = turnos.find((t) => !t.cerrado_en);
    if (!ahora || ahora.id !== abierto.id) return leerCompleta();
    filas.turnos = filas.turnos.filter((t) => t.id !== abierto.id).concat(turnos.filter((t) => t.id === abierto.id));
    filas.despachos = filas.despachos.filter((r) => r.turno_id !== abierto.id).concat(despachos);
    filas.gastos = filas.gastos.filter((r) => r.turno_id !== abierto.id).concat(gastos);
    ponerComunes(comunes);
  };
  let cargando = null;
  // Si se pide una lectura completa mientras corre una liviana, se espera y se hace la completa
  const cargar = (completa = false) => cargando ? (completa ? cargando.then(() => cargar(true)) : cargando) : (cargando = (async () => {
    try {
      await (completa ? leerCompleta() : leerLiviana());
      caida = vencida = false;
      guardarFoto()?.then(() => localStorage.removeItem(clave('cache')));
      return true;
    } catch (e) {
      if (esRed(e)) caida = true; else if (SS.sesionVencida(e)) vencida = true;
      if (!esRed(e)) console.warn('[Llenadero] No se pudieron leer los datos:', e);
      return false;
    } finally { cargando = null; estadoRed(); }
  })());
  /* Clientes (supabase/45) y placas de contado (supabase/44): NO van en la lectura de cada 20 s.
     Se traen una vez al abrir Clientes, Generar factura o al despachar una placa de contado, y otra vez al guardar.
     Si alguna tabla no está instalada, el resto del llenadero sigue igual. */
  let pidiendo = null;
  const cargarClientes = (forzar = false) => {
    if (extra.listo && !forzar) return Promise.resolve(true);
    if (pidiendo) return forzar ? pidiendo.then(() => cargarClientes(true)) : pidiendo;
    const opcional = (p) => p.catch((e) => { if (esRed(e)) throw e; console.warn('[Llenadero] clientes:', e); return null; });
    return (pidiendo = (async () => {
      try {
        const [contado, clientes] = await Promise.all([opcional(traerTodo('llenadero_placas_contado', 'placa_normalizada')), opcional(traerTodo('llen_clientes', 'nombre_norm'))]);
        extra = { listo: true, contado: contado || [], contadoOk: !!contado, clientes: (clientes || []).filter((c) => c.activo !== false), clientesOk: !!clientes };
        guardarFoto(); construir();
        return true;
      } catch { return false; } finally { pidiendo = null; }
    })());
  };
  /* Lecturas frescas para reportes y facturas. Reemplazan en memoria lo que había de esas fechas o de esos turnos. */
  let leidos = []; // períodos viejos ya leídos completos en esta sesión: [{ a, b }]
  const tiene = (a, b) => !!filas.desde && (a >= filas.desde || leidos.some((r) => r.a <= a && r.b >= b));
  const leerPeriodo = async (a, b) => {
    const rango = (q) => q.gte('fecha', a).lte('fecha', b), fuera = (x) => x.fecha < a || x.fecha > b;
    const [d, g] = await Promise.all([traerTodo('llen_despachos', 'creado_en', rango), traerTodo('llen_gastos', 'creado_en', rango)]);
    filas.despachos = filas.despachos.filter(fuera).concat(d); filas.gastos = filas.gastos.filter(fuera).concat(g);
    if (!tiene(a, b)) leidos.push({ a, b });
    construir();
  };
  const leerTurnos = async (ids) => {
    if (!ids.length) return;
    const deEllos = (q) => q.in('turno_id', ids), otro = (x) => !ids.includes(x.turno_id);
    const [t, d, g] = await Promise.all([traerTodo('llen_turnos', 'abierto_en', (q) => q.in('id', ids)), traerTodo('llen_despachos', 'creado_en', deEllos), traerTodo('llen_gastos', 'creado_en', deEllos)]);
    filas.turnos = filas.turnos.filter((x) => !ids.includes(x.id)).concat(t);
    filas.despachos = filas.despachos.filter(otro).concat(d); filas.gastos = filas.gastos.filter(otro).concat(g);
    construir();
  };
  // Un día para reportar: sus ventas y, completos, los turnos que vendieron ese día (para cuadrar cada medidor)
  const leerDia = async (f) => {
    const [, t] = await Promise.all([leerPeriodo(f, f), traerTodo('llen_turnos', 'abierto_en', (q) => q.eq('fecha', f), 'id')]);
    await leerTurnos([...new Set([...t.map((x) => x.id), ...filas.despachos.filter((x) => x.fecha === f).map((x) => x.turno_id)])]);
  };

  const mapDesp = (r) => ({
    id: r.id, numero: r.numero ?? null, ts: Date.parse(r.creado_en), fecha: r.fecha, turnoId: r.turno_id, placa: r.placa,
    emp: r.empresa || 'Particular', ec: r.conductor || r.empresa || 'Particular', vale: r.vale || '', auth: !!r.autorizada,
    ini: Number(r.ini), fin: Number(r.fin), m3: Number(r.m3), modo: r.modo,
    medio: r.modo === 'Crédito' ? 'N/A - Crédito abierto' : (r.medio || 'Efectivo'),
    valor: Number(r.valor) || 0, operador: r.operador || 'Sin registrar', editadoPor: r.editado_por || null,
    pago: r.pago_credito_id ?? null, // crédito: null = pendiente por cobrar (supabase/55)
    entrega: r.entrega_id || null, // agua para un viaje de Servicios: va en $ 0 (supabase/99)
    motivoValor: r.motivo_valor || '', // por qué se cobró menos de la tarifa (supabase/76)
    porAdmin: !!r.por_admin, // lo registró un administrador o gerente en el turno de otra persona: no va a esa caja (supabase/71 y 84)
    abonado: Number(r.abonado) || 0, // crédito: lo que ya pagaron de este viaje (supabase/68)
  });
  const mapGasto = (r) => ({ id: r.id, ts: Date.parse(r.creado_en), fecha: r.fecha, turnoId: r.turno_id, desc: r.concepto, valor: Number(r.valor) || 0, operador: r.operador });
  // Capacidad del tanque (medidas en cm, volúmenes en m³); null = sin registrar
  const mapCap = (r) => r.alto_cm == null || r.capacidad_recomendada_m3 == null ? null : {
    alto: Number(r.alto_cm), ancho: Number(r.ancho_cm), largo: Number(r.largo_cm),
    calc: Number(r.capacidad_calculada_m3), rec: Number(r.capacidad_recomendada_m3) };
  const mapPlaca = (r) => ({ placa: r.placa, empresa: r.empresa || 'Particular', color: r.color || '', vol: Number(r.vol) || 0,
    modo: r.modo === 'contado' ? 'contado' : 'credito', sugerido: r.sugerido == null ? null : Number(r.sugerido), tarifaM3: Number(r.tarifa_m3) || 8000, // ya no cobra: ver precios.js
   
    cap: mapCap(r) });
  const normCliente = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); // igual que nombre_norm en Supabase
  const mapContado = (r) => ({ id: r.id, norm: r.placa_normalizada, display: r.placa_display, nota: r.nota_corta || '', correo: r.correo || '', activo: r.activo !== false, cap: mapCap(r) });

  const turnoAdmin = (fecha) => 'hist-adm-' + fecha.replace(/-/g, ''); // el registro del día de administradores y gerentes
  const mapCierre = (x) => ({
    id: 'C' + x.id, turnoId: x.id, fecha: x.fecha, abiertoEn: Date.parse(x.abierto_en), cerradoEn: Date.parse(x.cerrado_en), ini: x.ini, last: x.fin,
    hasEnd: x.fin != null, endReal: x.fin != null, operador: x.resumen?.operador || x.operador || 'Sin registrar', resumen: x.resumen || {},
    abrio: x.operador, numero: x.numero, base: x.base, saldo: x.neto != null,
  });

  /* Arma el estado: lo que vino del servidor + lo que está en la cola de este celular */
  const construir = () => {
    const desp = new Map(filas.despachos.map((r) => [r.id, mapDesp(r)]));
    const gas = new Map(filas.gastos.map((r) => [r.id, mapGasto(r)]));
    const placas = new Map(filas.placas.map((r) => [r.placa, mapPlaca(r)]));
    const turnos = filas.turnos.map((t) => ({ ...t }));
    const nombres = { ...(filas.config.nombres || {}) };
    for (const op of SS.ordenar(cola())) {
      if (op.t === 'desp') desp.set(op.d.id, { ...mapDesp(op.d), numero: desp.get(op.d.id)?.numero ?? null, pago: desp.get(op.d.id)?.pago ?? null, abonado: desp.get(op.d.id)?.abonado ?? 0, pend: true });
      else if (op.t === 'despBorrar' || op.t === 'despAnular') desp.delete(op.id);
      else if (op.t === 'gasto') gas.set(op.d.id, { ...mapGasto(op.d), pend: true });
      else if (op.t === 'gastoBorrar') gas.delete(op.id);
      else if (op.t === 'placa') placas.set(op.d.placa, { ...mapPlaca(op.d), cap: placas.get(op.d.placa)?.cap ?? null, tarifaM3: op.d.tarifa_m3 ?? placas.get(op.d.placa)?.tarifaM3 ?? 8000, pend: true });
      else if (op.t === 'placaBorrar') placas.delete(op.placa);
      else if (op.t === 'turno') { const t = turnos.find((x) => x.id === op.id); if (t) Object.assign(t, op.cambios); }
      else if (op.t === 'nombre') nombres[op.placa] = op.nombre;
    }
    const abierto = turnos.find((t) => !t.cerrado_en), adm = yo.rol === 'admin', idAdm = turnoAdmin(M.todayStr());
    const t = filas.config.tarifas || {};
    S = {
      turno: abierto ? { id: abierto.id, fecha: abierto.fecha, ini: abierto.ini, end: abierto.fin, abiertoEn: Date.parse(abierto.abierto_en), operador: abierto.operador,
        numero: abierto.numero, base: abierto.base, vence: Date.parse(abierto.vence_en), mio: abierto.abierto_por === yo.id }
        // Administrador sin turno abierto: sus despachos quedan en el registro del día, sin caja. El gerente sí abre turno (supabase/95)
        : adm ? { id: idAdm, fecha: M.todayStr(), ini: null, end: null, abiertoEn: Date.parse(M.todayStr() + 'T00:00:00-05:00'), operador: 'Administración', admin: true } : null,
      disp: [...desp.values()].sort((a, b) => a.ts - b.ts),
      viajes: (filas.viajes || []).filter((v) => ![...desp.values()].some((d) => d.entrega === v.id)),
      gastos: [...gas.values()].sort((a, b) => a.ts - b.ts),
      cierres: turnos.filter((x) => x.cerrado_en && (abierto || !adm || x.id !== idAdm)).map(mapCierre).sort((a, b) => b.cerradoEn - a.cerradoEn),
      plates: [...placas.values()].sort((a, b) => a.placa.localeCompare(b.placa)),
      contado: extra.contado.map(mapContado).sort((a, b) => a.norm.localeCompare(b.norm)),
      clientes: extra.clientes.map((c) => ({ nombre: c.nombre, norm: normCliente(c.nombre), correo: c.correo || '', telefono: c.telefono || '' })),
      clientesListo: extra.listo, clientesOk: extra.clientesOk, contadoOk: extra.contadoOk,
      capacidadLista: extra.contadoOk ?? filas.placas.some((r) => 'alto_cm' in r),
      nombres,
      precios: filas.config.precios || {},
      tarifas: { umbralM3: Number(t.umbralM3) || 4, tarifaMenor: Number(t.tarifaMenor) || 0, tarifaMayor: Number(t.tarifaMayor) || 0 },
    };
    M.setTarifaProvider(() => S.tarifas);
  };

  /* ---------- Cola: subir cambios ---------- */
  const esRed = (e) => !navigator.onLine || (!e?.code && /fetch|network|load failed|timeout|aborted/i.test(String(e?.message || e)));
  let caida = false, vencida = false; // caida: hay barras de señal pero el servidor no contesta. vencida: hay que entrar otra vez
  const encolar = (...ops) => {
    const x = { origen: esAdmin && !S.turno?.mio ? 'administracion' : 'turno', sinRed: !navigator.onLine || caida };
    const guardado = Promise.all(ops.map((op) => Q.poner({ ...x, ...op }))).catch((e) => { console.warn('[Llenadero]', e); avisar('Este equipo no pudo guardar el registro. No cierre la página hasta que se envíe.', 'mal'); });
    construir(); pintar(); estadoRed();
    return guardado.then(() => vaciar());
  };
  const conLimite = (p) => Promise.race([p, new Promise((_, mal) => setTimeout(() => mal(new Error('timeout')), 25000))]);
  const filaDesp = (d) => {
    const { id, turno_id, creado_en, fecha, placa, empresa, conductor, vale, autorizada, ini, fin, m3, modo, medio, valor, operador, editado_por, actualizado_en, motivo_valor = '', entrega_id } = d;
    return { id, turno_id, creado_en, fecha, placa, empresa, conductor, vale, autorizada, ini, fin, m3, modo, medio, valor, operador, editado_por, actualizado_en, motivo_valor, ...(entrega_id ? { entrega_id } : {}) };
  };
  const enviar = async (op) => {
    let r;
    if (op.t === 'desp') {
      r = op.nuevo ? await sb.from('llen_despachos').insert(filaDesp(op.d))
        : await sb.from('llen_despachos').update(filaDesp(op.d)).eq('id', op.d.id).select('id');
      if (!r.error && !op.nuevo && !r.data?.length) r = { error: { code: 'X', message: 'el turno ya fue cerrado' } };
    } else if (op.t === 'despBorrar') r = await sb.from('llen_despachos').delete().eq('id', op.id); // de una cola vieja
    else if (op.t === 'despAnular') return Z.rpc(sb, 'llen_anular_despacho', { p_id: op.id, p_motivo: op.motivo }, 20000);
    else if (op.t === 'gasto') r = await sb.from('llen_gastos').insert(op.d);
    else if (op.t === 'gastoBorrar') r = await sb.from('llen_gastos').delete().eq('id', op.id);
    else if (op.t === 'placa' && op.nueva) r = await sb.from('llen_placas').insert({ ...op.d, actualizado_en: new Date().toISOString() }); // si ya la registraron en otro equipo, queda como está allá
    else if (op.t === 'placa') r = await sb.from('llen_placas').upsert({ ...op.d, actualizado_en: new Date().toISOString() });
    else if (op.t === 'placaBorrar') r = await sb.from('llen_placas').delete().eq('placa', op.placa);
    else if (op.t === 'turno') r = await sb.from('llen_turnos').update(op.cambios).eq('id', op.id);
    else if (op.t === 'nombre') {
      const { data, error } = await sb.from('llen_config').select('valor').eq('clave', 'nombres').maybeSingle();
      if (error) throw error;
      r = await sb.from('llen_config').update({ valor: { ...(data?.valor || {}), [op.placa]: op.nombre }, actualizado_en: new Date().toISOString() }).eq('clave', 'nombres');
    }
    if (r?.error && !(r.error.code === '23505' && (op.t === 'desp' || op.t === 'gasto' || op.nueva))) throw r.error; // 23505: ya había llegado
  };
  const describir = (op) => op.t === 'desp' ? `el despacho de ${op.d.placa} (${op.d.m3} m³)` : op.t === 'gasto' ? `el gasto "${op.d.concepto}"`
    : op.t === 'placa' ? `la placa ${op.d.placa}` : op.t === 'despBorrar' || op.t === 'despAnular' ? 'la anulación de un despacho' : op.t === 'gastoBorrar' ? 'el borrado de un gasto'
    : op.t === 'placaBorrar' ? `el borrado de la placa ${op.placa}` : op.t === 'turno' ? 'la lectura del turno' : 'un cambio';
  const porQueRechazo = (e) => /DESPACHO_PAGADO/.test(e.message) ? 'Ya está incluido en un pago de la empresa: un gerente debe anular ese pago primero.'
    : /TURNO_|SIN_TURNO|SOLO_JEFE|MES_CERRADO|DESPACHO_ANULADO|FALTA_MOTIVO|VIAJE_/.test(e.message) ? textoCaja(e) : /cerrado/.test(e.message) || e.code === '42501' ? 'El turno ya estaba cerrado o no tiene permiso.' : 'Revise los datos.';
  /* El servidor contestó que no. Lo hecho sin señal pasa a la bandeja de revisión del administrador (supabase/86); si no se puede, se queda aquí.
     Lo que se rechaza en el momento, con internet, también se queda hasta que la persona lo corrija. */
  const retener = async (op, e) => {
    console.warn('[Llenadero] Rechazado:', op.t, e);
    const que = describir(op), txt = porQueRechazo(e);
    if (op.sinRed && !['nombre', 'placaBorrar', 'despBorrar'].includes(op.t)) {
      const d = op.d || { ...op.cambios, id: op.id };
      try {
        await conLimite(Z.rpc(sb, 'llen_a_revision', { p_op: { id: op.k, tipo: op.t === 'desp' && !op.nuevo ? 'despCorregir' : op.t, hecho: op.hecho, origen: op.origen, turno: d.turno_id || d.turnoId || null, placa: d.placa || '', datos: { ...d, ...(op.motivo ? { motivo: op.motivo } : {}) } }, p_error: String(e.message || '').slice(0, 200) }));
        await Q.quitar(op.k);
        return avisar(`El servidor no aceptó ${que}. ${txt} Quedó en revisión del administrador.`, 'mal');
      } catch (e2) { if (!SS.rechazo(e2)) throw e2; } // sin red: se intenta después. Sin el 86: se queda en este equipo
    } else if (!['desp', 'gasto', 'placa'].includes(op.t)) { await Q.quitar(op.k); return avisar(`No se pudo guardar ${que}. ${txt}`, 'mal'); }
    await Q.cambiar(op.k, { error: txt });
    avisar(`No se pudo guardar ${que}. ${txt}`, 'mal');
  };
  let vaciando = null, otra = false;
  const vaciar = () => {
    if (vaciando) { otra = true; return vaciando; }
    if (!sb || !cola().length || !navigator.onLine) { estadoRed(); return Promise.resolve(); }
    let cambio = false;
    vaciando = (async () => {
      estadoRed();
      await Q.solo(async () => {
        await Q.releer(); // otra pestaña pudo haber enviado algo
        for (let op; (op = SS.siguiente(Q.lista()));) {
          try {
            try { await conLimite(enviar(op)); await Q.quitar(op.k); }
            catch (e) { if (!SS.rechazo(e)) throw e; await retener(op, e); }
            caida = vencida = false; cambio = true; estadoRed();
          } catch (e) {
            if (SS.sesionVencida(e)) vencida = true; else caida = true;
            await Q.cambiar(op.k, { sinRed: true }); break;
          }
        }
      });
      if (cambio && await cargar()) { cajaEn = anulados.en = 0; } // la caja se vuelve a pedir de una vez, sin esperar 20 s
      if (cambio) { construir(); pintar(); }
    })().catch((e) => console.warn('[Llenadero] envío:', e)).finally(() => { vaciando = null; estadoRed(); LlenFotos.subir(); if (otra) { otra = false; if (!caida && !vencida) vaciar(); } });
    return vaciando;
  };
  const estadoRed = () => {
    const b = $('#red'); if (!b || !yo) return;
    const n = cola().length, sin = !navigator.onLine || caida, est = sin ? 'sin' : n ? 'pendiente' : 'ok';
    b.dataset.estado = est;
    $('span', b).textContent = est === 'sin' ? 'Sin señal' : est === 'pendiente' ? `Subiendo ${n}…` : 'En línea';
    b.title = est === 'sin' ? 'Los despachos se guardan en este equipo y se suben cuando vuelva la señal.' : 'Toque para actualizar';
    const r = retenidos(), demora = sin || cola().some((op) => op.sinRed || Date.now() - op.n > 5000); // con buena señal no aparece y desaparece en cada despacho
    SS.franja($('#sin-senal'), { sinRed: sin, n: demora ? n : 0, vencida, ajenas: Q.ajenas(), texto: 'Sin internet — puede seguir registrando despachos, gastos y placas.',
      retenidos: r.map((op) => `${describir(op)}: ${op.error}`), soltar: r.some((op) => !op.sinRed) });
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ss-enviar],[data-ss-entrar],[data-ss-reintentar],[data-ss-soltar]'); if (!b) return;
    if ('ssEntrar' in b.dataset) { mostrar('entrar'); return $('#en-usuario').focus(); }
    if ('ssSoltar' in b.dataset) { // solo lo que se rechazó en el momento, con la persona al frente; lo hecho sin señal no se puede soltar
      if (!(await preguntar('¿Ya lo corrigió?', 'Se quitan de esta lista los registros que el servidor no aceptó. Si todavía no los volvió a anotar, no los quite.', 'Sí, quitar'))) return;
      for (const op of retenidos().filter((x) => !x.sinRed)) await Q.quitar(op.k);
      return estadoRed();
    }
    if ('ssReintentar' in b.dataset) for (const op of retenidos()) await Q.cambiar(op.k, { error: null });
    if (!navigator.onLine) { estadoRed(); return avisar('Todavía no hay internet. Lo guardado se envía solo cuando vuelva.', 'mal'); }
    ocupado(b, true); await vaciar(); ocupado(b, false);
    if (!Q.lista().length) avisar('Todo quedó enviado.', 'ok'); else if (caida) avisar('El servidor no contestó. Lo guardado sigue en este equipo.', 'mal');
  });
  window.addEventListener('online', () => { estadoRed(); vaciar(); });
  window.addEventListener('offline', estadoRed);

  /* ---------- Arranque de la app ---------- */
  const iniciarApp = async () => {
    await Q.abrir(yo.id); await pasarLoViejo();
    for (const op of retenidos().filter((x) => x.sinRed)) await Q.cambiar(op.k, { error: null }); // al abrir se intenta otra vez
    await ponerFoto();
    construir();
    mostrar('app');
    armarInterfaz();
    irA('despacho'); // siempre se abre en Despacho, también el administrador
    estadoRed(); // la franja sale de una vez, sin esperar al servidor
    window.MiTurno.mostrar($('#mi-turno'), sb, yo);
    if (navigator.onLine && await cargar(true)) { construir(); cargarClientes(); if (esAdmin) porRevisar.cargar(); }
    pintar(); estadoRed(); vaciar();
    const revisarVence = () => { if (navigator.onLine && vencido() && !$('#dlg').open && Date.now() - estadoEn > 60000) leerEstado().then(() => releer()); };
    leerEstado(); // también cierra lo que ya venció
    setInterval(() => { if (!document.hidden) revisarVence(); }, 20000);
    setInterval(() => { if (!document.hidden && !vaciando && !cola().length && navigator.onLine) cargar().then((ok) => { if (ok) { construir(); pintarSinTocarFormulario(); } }); }, 20000);
    setInterval(() => { if (!document.hidden && cola().length) vaciar(); }, 30000); // hay barras pero no hubo internet: se vuelve a intentar
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { vaciar(); if (esAdmin && navigator.onLine) porRevisar.cargar(); } });
  };

  // Por importancia en el día: Despacho va primero y es la que abre
  const TABS = () => [['despacho', 'Despacho'], ['turno', 'Turno'], ['placas', 'Clientes'], ['reportes', 'Reportes']];
  const armarInterfaz = () => {
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente del llenadero' : 'Operador del llenadero');
    Z.pestanas(TABS(), ic);
    if (esAdmin) Z.barraAdmin(yo, 'llenadero');
    $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#pestanas-arriba').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', () => { vaciar(); if (extra.listo) cargarClientes(true); if (vista === 'placas') LlenPlacas.alAbrir(); if (vista === 'reportes') LlenInformes.alAbrir(); cargar(true).then((ok) => { if (ok) { construir(); pintar(); avisar('Datos actualizados.'); } }); });
    Z.menuCuenta(); window.Firma?.iniciar(sb, yo); LlenSoporte.iniciar({ sb: () => sb, avisar });
    LlenFotos.iniciar({ sb: () => sb, avisar, jefe: () => esAdmin, admin: () => yo.rol === 'admin', turno: () => S?.turno?.id, enCola: (id) => cola().some((o) => o.t === 'desp' && o.d.id === id) }); eventosGuia();
    eventosDespacho(); eventosTurno(); eventosPlacas(); eventosReportes(); eventosCierreDia();
  };

  const TITULOS = { despacho: 'Llenadero', turno: 'Turno de hoy', placas: 'Clientes', reportes: 'Reportes' };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    $('#cab-titulo').textContent = TITULOS[v];
    $('#medidor').hidden = v === 'placas' || v === 'reportes';
    if (v === 'placas') LlenPlacas.alAbrir();
    if (v === 'reportes') { LlenInformes.alAbrir(); if (esAdmin) LlenFotos.cargar(); }
    pintar();
    window.scrollTo(0, 0);
  };

  const pintar = () => {
    if (!S) return;
    pintarTitulo(); pintarMedidor(); LlenRemision.alActualizar();
    if (vista === 'despacho') pintarDespacho();
    else if (vista === 'turno') pintarTurno();
    else if (vista === 'placas') pintarPlacas();
    else if (vista === 'reportes') LlenInformes.pintar();
  };
  // Al actualizar solo, no borrar lo que el operador está escribiendo. Reportes no toca sus filtros, así que siempre se refresca
  const pintarSinTocarFormulario = () => {
    const activo = document.activeElement;
    if (activo && activo.matches('input, select') && activo.closest('.vista:not([hidden])') && vista !== 'despacho' && vista !== 'reportes') return pintarMedidor();
    pintar();
  };

  const pintarTitulo = () => {
    const hoy = new Date().toLocaleDateString('es-CO', { timeZone: 'America/Bogota', weekday: 'long', day: 'numeric', month: 'long' });
    $('#titulo-sub').textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1) +
      (S.turno?.admin ? ' · administración, sin turno abierto' : S.turno ? ` · turno abierto${S.turno.operador ? ' por ' + S.turno.operador : ''} desde las ${hora(S.turno.abiertoEn)}` : ' · no hay turno abierto');
  };

  /* ---------- Franja del medidor / abrir turno ---------- */
  // ¿Puede registrar? Su propio turno, antes de medianoche. En el turno de otra persona, el administrador y el gerente (supabase/84 y 95)
  const vencido = () => !!S.turno?.vence && Date.now() >= S.turno.vence;
  const puede = () => !!S.turno && (S.turno.mio ? !vencido() : esAdmin);
  const porQueNo = () => !S.turno ? 'Primero abra su turno.' : !S.turno.mio ? `El turno abierto es de ${S.turno.operador || 'otra persona'}: solo esa persona registra.` : 'Su turno terminó a las 12:00 de la noche. Consigne, ciérrelo y abra el nuevo.';
  // La dice el servidor (el empleado no ve los turnos de otros); si después hubo un despacho aquí, la de ese
  const ultimaLectura = () => { const a = TC.estado()?.lectura ?? lecturaFoto, u = S.disp.filter((d) => d.fin > 0).at(-1); return a == null || (u && u.ts > lecturaEn) ? M.lastReading(S) : a; };
  document.addEventListener('input', (e) => { if (e.target.id === 'abrir-ini') e.target.dataset.tocado = '1'; });
  const pintarMedidor = () => {
    const el = $('#medidor');
    if (!S.turno) {
      el.className = 'medidor medidor--sin';
      if ($('#abrir-ini', el)?.dataset.tocado) return; // ya está escribiendo la lectura
      const sug = ultimaLectura();
      el.innerHTML = `<p><b>No hay un turno abierto.</b> Mire el medidor y escriba con cuánto empieza.${sug != null ? ` <span class="sug">La última lectura fue ${M.num(sug)}.</span>` : ''}</p>
        <form class="abrir" id="form-abrir" novalidate>
          <label for="abrir-ini">Lectura inicial del medidor</label>
          <div class="abrir__fila">
            <input class="campo campo--num" id="abrir-ini" inputmode="numeric" autocomplete="off" value="${sug ?? ''}" placeholder="Ej. 125430">
            <button type="submit" class="btn btn--rojo">Abrir turno</button>
          </div></form>`;
      return;
    }
    if (S.turno.admin) {
      const ult = ultimaLectura();
      el.className = 'medidor medidor--sin';
      el.innerHTML = `<p><b>No hay turno abierto.</b> Lo que usted registre queda como administración, sin caja ni cierre.${ult != null ? ` <span class="sug">La última lectura fue ${M.num(ult)}.</span>` : ''}</p>`;
      return;
    }
    if (!puede()) {
      el.className = 'medidor medidor--sin';
      el.innerHTML = `<p><b>${esc(porQueNo())}</b> ${S.turno.mio ? 'Si no lo cierra, se cierra solo y lo que falte queda en su saldo.' : 'Cuando lo cierre, usted abre el suyo. Si ya se fue, pídale a un administrador que lo cierre.'}</p>`;
      return;
    }
    el.className = 'medidor';
    const st = M.stats(S, S.turno.id), ahora = M.suggestInitial(S);
    el.innerHTML = `
      <div class="t"><span>Turno${S.turno.operador ? ' de ' + esc(S.turno.operador.split(' ')[0]) : ''} · desde ${hora(S.turno.abiertoEn)}</span><em>${st.count} despacho${st.count === 1 ? '' : 's'}</em></div>
      <button type="button" class="medidor__ini${S.turno.ini == null ? ' medidor__ini--falta' : ''}" data-ir-ini title="Cambiar la lectura inicial">
        <small>Empezó en</small><b>${S.turno.ini == null ? 'Falta' : M.num(S.turno.ini)}</b><i>${S.turno.ini == null ? 'Escribirla' : 'Cambiar'}</i></button>
      <div><small>Medidor ahora</small><b>${ahora == null ? '—' : M.num(ahora)}</b></div>
      <div><small>Agua del turno</small><b>${M.num(st.reg)} m³</b></div>
      <div title="${st.hasEnd ? 'Con la lectura real del medidor' : 'Aproximado: falta la lectura real del medidor'}"><small>Descuadre</small><b>${M.signed(st.desc)}${st.hasEnd ? '' : '<small style="display:inline;margin-left:4px">≈</small>'}</b></div>`;
  };
  // "Empezó en": lleva a la pestaña Turno con la lectura inicial lista para corregir
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-ir-ini]')) return;
    irA('turno');
    setTimeout(() => { const i = $('#t-ini'); i.scrollIntoView({ block: 'center', behavior: 'smooth' }); i.focus({ preventScroll: true }); i.select(); }, 60);
  });
  let idAbrir = null; // el mismo si se repite el envío
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'form-abrir') return;
    e.preventDefault();
    const btn = $('button', e.target), v = soloNum($('#abrir-ini').value);
    if (!esEntero(v)) return avisar('Escriba la lectura del medidor.', 'mal');
    if (!navigator.onLine) return avisar('Para abrir el turno necesita conexión.', 'mal');
    const antes = ultimaLectura(), dif = antes == null ? 0 : Number(v) - antes;
    if (dif && !(await preguntar('El medidor no coincide', `La última lectura fue ${M.num(antes)} y usted escribió ${M.num(Number(v))}: ${dif > 0 ? `hay ${M.num(dif)} m³ que nadie registró` : `son ${M.num(-dif)} m³ menos`}. Mire otra vez el medidor. Si está bien, ábralo así: queda en el reporte para revisar.`, 'Está bien, abrir'))) return $('#abrir-ini')?.focus();
    ocupado(btn, true);
    let mal = null;
    try { await Z.rpc(sb, 'llen_abrir_turno', { p_id: idAbrir || (idAbrir = nuevoId('T')), p_ini: Number(v) }, 20000); idAbrir = null; } catch (err) { mal = err; }
    ocupado(btn, false);
    if (mal) { avisar(textoCaja(mal), 'mal'); if (await cargar(true)) { construir(); pintar(); } return; }
    TC.cargar();
    await cargar(true); construir(); pintar(); avisar('Turno abierto.', 'ok');
  });

  /* =========================================================
     1 · NUEVO DESPACHO
     ========================================================= */
  const placaDe = (v) => S.plates.find((p) => p.placa === v) || null;
  const sugerida = () => S.turno?.admin ? ultimaLectura() : M.suggestInitial(S); // sin turno: la última lectura de todas
  const listaTurno = () => S.turno ? M.currentTurnDispatches(S, S.turno.id) : [];
  // Lo que se ve en pantalla y lo que se guarda salen de aquí (la regla está en precios.js)
  const valorCalculado = (m3, p, modo) => LlenPrecios.valor(m3, { modo, empresa: p?.empresa, precios: S.precios });
  const modoDe = (p) => (p?.modo === 'credito' ? ui.modo || 'Crédito' : 'Contado');
  const calc = () => {
    const i = $('#ini').value, f = $('#fin').value, m = M.calcularM3(i, f), p = placaDe($('#placa').value), auto = m ? valorCalculado(m, p, modoDe(p)) : 0;
    const manual = $('#valor').value;
    return { p, m, auto: ui.viaje ? 0 : auto, val: ui.viaje ? 0 : ui.valorOtro && esEntero(manual) ? Number(manual) : auto, i, f };
  };
  const finAnterior = () => {
    const l = listaTurno();
    if (ui.editId) { const i = l.findIndex((d) => d.id === ui.editId); return i > 0 ? l[i - 1].fin : (S.turno?.ini ?? null); }
    return l.length ? l[l.length - 1].fin : null;
  };

  // Se escriben los m³ y la lectura final sale sola: inicial + m³
  const ponerFinal = () => {
    if (!ui.m3) return;
    const i = $('#ini').value; $('#fin').value = esEntero(i) ? String(Number(i) + ui.m3) : '';
  };
  const ver3 = (m) => {
    const inp = $('#m3');
    if (document.activeElement !== inp) inp.value = ui.m3 || m || '';
  };

  /* --- Agua para los servicios: el gerente asigna el viaje en Servicios y aquí se carga. Va en $ 0: se cobra allá. --- */
  const sinRaya = (t) => String(t || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const cuandoViaje = (v) => { const h = M.todayStr(); return v.entregada ? '<span class="badge badge--mal">Ya entregó</span>' : v.fecha > h ? '<span class="badge">Mañana</span>' : v.fecha < h ? '<span class="badge badge--co">Atrasada</span>' : v.urgente ? '<span class="badge badge--mal">Urgente</span>' : ''; };
  const pintarViajes = () => {
    const el = $('#viajes'), v = ui.viaje, l = S.viajes; el.hidden = !puede() || (!v && (!l.length || !!ui.editId)); if (el.hidden) return;
    el.innerHTML = v ? `<div class="tarjeta viaje-ya"><small>Agua para un servicio</small><b>${esc(v.cliente)}</b><p>${v.m3 ? `El gerente asignó ${M.num(v.m3)} m³. ` : ''}Queda en $ 0: se cobra en Servicios.</p>${ui.editId ? '' : '<button type="button" class="enlace" data-viaje-no>No es este servicio</button>'}</div>`
      : `<div class="tarjeta"><div class="paso"><b>Servicios por cargar</b><small>${l.length}</small></div><div class="lista">${l.map((x) => `<button type="button" class="fila viaje" data-viaje="${esc(x.id)}"><span class="chapa">${esc(M.normPlate(x.placa))}</span><span class="fila__d"><b>${esc(x.cliente)}</b><small>${esc([x.descripcion, x.conductor].filter(Boolean).join(' · '))}</small></span><span class="fila__v"><b>${x.m3 ? `${M.num(x.m3)} m³` : 'Sin cantidad'}</b>${cuandoViaje(x)}</span></button>`).join('')}</div></div>`;
  };
  const elegirViaje = (id) => {
    const v = S.viajes.find((x) => x.id === id); if (!v) return pintarDespacho();
    limpiarFormulario(); ui.viaje = v; ui.empTocado = true; ui.m3 = Math.round(Number(v.m3)) || null; $('#placa').value = M.normPlate(v.placa); $('#m3').value = ui.m3 || '';
    pintarDespacho(); $('#paso2').scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const pintarDespacho = () => {
    const sinTurno = !puede(), viaje = ui.viaje;
    // Mientras se escogía, otra persona pudo anotar esa carga
    if (viaje && !ui.editId && S.disp.some((d) => d.entrega === viaje.id)) { limpiarFormulario(); avisar('Ese servicio ya quedó anotado.', 'mal'); return pintarDespacho(); }
    pintarViajes();
    if (!ui.iniManual && !ui.editId && S.turno && document.activeElement !== $('#ini')) {
      const sug = sugerida(); $('#ini').value = sug == null ? '' : String(sug);
    }
    ponerFinal();
    const placa = $('#placa').value, c = calc(), p = c.p, ok = !sinTurno && (!!p || sinGuion(placa).length >= 5);
    const credito = !!p && p.modo === 'credito';
    if (!credito || viaje) { if (ok) ui.modo = 'Contado'; else if (ui.modo === 'Crédito') ui.modo = null; }
    $('#placa').disabled = sinTurno || !!viaje;
    $('#paso3').hidden = $('#guardar-imprimir').hidden = !!viaje; $('[data-nueva-placa]', $('#paso1')).hidden = !!viaje;
    ver3(c.m);
    $('#paso1').classList.toggle('paso-bloq', sinTurno);
    $('#paso2').classList.toggle('paso-bloq', !ok);
    $('#paso3').classList.toggle('paso-bloq', !(ok && c.m > 0));
    $('#guardar').disabled = $('#guardar-imprimir').disabled = !(ok && c.m > 0);
    $('.paso__n', $('#paso1')).className = 'paso__n' + (ok ? ' ok' : '');
    $('.paso__n', $('#paso1')).textContent = ok ? '✓' : '1';
    $('#placa-limpiar').hidden = !placa || !!viaje;

    $('#placa-estado').innerHTML = viaje ? `<b>${esc(viaje.descripcion || 'Carro de Servisol')}</b><span class="badge badge--ok">Servicio</span>` : p
      ? `<b>${esc(p.empresa)}${p.color ? ` <small>(${esc(p.color)})</small>` : ''}</b><span class="badge ${credito ? 'badge--cr' : 'badge--co'}">${credito ? 'Crédito' : 'Solo contado'}</span> <span class="badge badge--ok">Autorizada</span>`
      : ok ? '<span class="badge badge--mal">No autorizada · paga de contado</span>' : '';

    // Sugerencias: placas que coinciden, o las más usadas recientemente
    let sug = [];
    if (!p && !sinTurno && !viaje) {
      const q = sinGuion(placa);
      if (q) sug = S.plates.filter((x) => sinGuion(x.placa).includes(q)).slice(0, 8);
      else {
        const vistas = new Set(); for (let k = S.disp.length - 1; k >= 0 && vistas.size < 8; k--) vistas.add(S.disp[k].placa);
        sug = [...vistas].map(placaDe).filter(Boolean);
        if (sug.length < 4) sug = sug.concat(S.plates.filter((x) => !vistas.has(x.placa))).slice(0, 8);
      }
    }
    $('#sugerencias').innerHTML = sug.map((x) => `<button type="button" class="chip" data-elegir="${esc(x.placa)}">${esc(x.placa)}<small>${esc(x.empresa)}</small></button>`).join('');

    const repetidos = listaTurno().filter((d) => d.placa === placa && d.id !== ui.editId);
    const ult = repetidos[repetidos.length - 1];
    $('#placa-avisos').innerHTML = repetidos.length
      ? `<div class="alerta">Este carro ya cargó ${repetidos.length} ${repetidos.length === 1 ? 'vez' : 'veces'} en el turno. Último: ${hora(ult.ts)} · ${ult.m3} m³ (${ult.entrega ? 'Servicio' : ult.modo}).</div>` : '';
    // Escribieron la placa a mano y ese carro tiene agua asignada: se ofrece, para que no quede como venta
    const suyos = viaje || ui.editId ? [] : S.viajes.filter((x) => sinRaya(x.placa) === sinRaya(placa));
    if (suyos.length) $('#placa-avisos').insertAdjacentHTML('beforeend', suyos.map((x) => `<div class="alerta"><b>Este carro tiene un servicio por cargar:</b> ${esc(x.cliente)}${x.m3 ? `, ${M.num(x.m3)} m³` : ''}. <button type="button" class="enlace" data-viaje="${esc(x.id)}">Es ese servicio</button></div>`).join(''));
    // Capacidad del tanque: solo informa; no cambia los m³ ni la lectura del medidor
    $('#placa-capacidad').innerHTML = sinTurno || viaje ? '' : window.LlenPlacas.tarjetaDespacho(placa, p);

    // Lecturas
    $('#rapidos').innerHTML = p?.vol > 0 && esEntero(c.i) ? `<button type="button" data-sumar="${p.vol}" aria-pressed="${c.m === p.vol}" title="Lo que lleva normalmente">Habitual: ${p.vol} m³</button>` : '';
    let av = '';
    if (esEntero(c.i) && esEntero(c.f) && Number(c.f) <= Number(c.i)) av += '<div class="alerta alerta--mal">La lectura final debe ser mayor que la inicial: el medidor sube al despachar.</div>';
    const pf = finAnterior();
    if (esEntero(c.i) && pf != null && !ui.editId) {
      if (Number(c.i) > pf) av += `<div class="alerta">El medidor subió entre carros sin registrar: faltan ${Number(c.i) - pf} m³ (el carro anterior terminó en ${M.num(pf)}).</div>`;
      else if (Number(c.i) < pf) av += `<div class="alerta">La lectura inicial (${M.num(c.i)}) es menor que la final del carro anterior (${M.num(pf)}).</div>`;
    }
    if (p?.vol && c.m && c.m !== p.vol) av += `<div class="alerta alerta--info">Este carro lleva normalmente ${p.vol} m³ (hoy registra ${c.m} m³).</div>`;
    if (viaje?.m3 && c.m && Math.abs(c.m - Number(viaje.m3)) >= 1) av += `<div class="alerta">El gerente asignó ${M.num(viaje.m3)} m³ y va a anotar ${M.num(c.m)} m³. Si el carro cargó eso, guárdelo así.</div>`;
    if (c.m > 100) av += `<div class="alerta">Son ${M.num(c.m)} m³. Revise que la cantidad esté bien.</div>`;
    $('#lectura-avisos').innerHTML = av;

    // Pago
    $$('[data-modo]').forEach((b) => {
      b.setAttribute('aria-pressed', String(ui.modo === b.dataset.modo));
      if (b.dataset.modo === 'Crédito') { b.disabled = !credito; b.title = credito ? '' : 'Esta placa no está autorizada para crédito'; }
    });
    $('#medios').hidden = ui.modo !== 'Contado';
    LlenFotos.mostrar(ui.modo === 'Contado' && ui.medio === 'Transferencia' && !viaje && !ui.editId);
    $$('[data-medio]').forEach((b) => b.setAttribute('aria-pressed', String(ui.medio === b.dataset.medio)));
    const tarifa = c.m ? Math.round(c.auto / c.m) : 0, aCredito = credito && modoDe(p) === 'Crédito', pactado = aCredito ? LlenPrecios.deEmpresa(S.precios, p.empresa) : null;
    // A crédito, el empleado cobra siempre el precio de la empresa
    const puedeValor = esAdmin || !aCredito || ui.valorOtro, bajo = ui.valorOtro && esEntero($('#valor').value) && c.val < c.auto;
    $('#total').innerHTML = c.m > 0 && ui.modo ? `
      <div><small>${ui.valorOtro ? 'Valor escrito a mano' : `Valor (${c.m} m³ × ${plata(tarifa)})`}</small><b>${plata(c.val)}</b></div>
      <div style="text-align:right"><small>${ui.modo === 'Crédito' ? 'Va a crédito (por cobrar)' : 'Pagado ahora · ' + ui.medio}</small><br>
        ${puedeValor ? `<button type="button" class="enlace" data-valor-otro>${ui.valorOtro ? 'Usar el cálculo' : 'Otro valor'}</button>` : ''}</div>` : '';
    $('#valor-otro').hidden = !(ui.valorOtro && c.m > 0);
    $('#valor-bajo').hidden = !(bajo && esAdmin); $('#valor-no').hidden = !(bajo && !esAdmin);
    $('#valor-botones').innerHTML = aCredito && c.m > 0
      ? `<span class="precio-emp">${pactado ? `Precio de ${esc(p.empresa)}: <b>${plata(pactado)}</b> por m³` : `${esc(p.empresa)} sin precio propio: <b>${plata(LlenPrecios.SIN_PRECIO)}</b> por m³`}</span>${esAdmin ? `<button type="button" class="enlace" data-precio="${esc(p.empresa)}">Cambiar precio</button>` : ''}` : '';

    // Empresa: se llena sola con el nombre recordado o la empresa de la placa
    if (!ui.empTocado && document.activeElement !== $('#emp')) $('#emp').value = S.nombres[placa] || (p ? p.empresa : '');

    $('#editando').innerHTML = (ui.editId ? '<div class="alerta alerta--info"><b>Corrigiendo un despacho.</b> <button type="button" class="enlace" data-cancelar-edicion>Cancelar</button></div>' : '') + ultimoHtml();
    $('#guardar span').textContent = ui.editId ? 'Guardar cambios' : viaje ? 'Guardar carga' : 'Guardar despacho';
  };

  // Tras guardar: la remisión del último despacho, a la mano
  const ultimoHtml = () => {
    const d = !ui.editId && ui.ultimo && S.disp.find((x) => x.id === ui.ultimo);
    return d ? `<div class="alerta alerta--info ultimo"><span>Guardado: <b>${esc(d.placa)}</b> · ${d.m3} m³ · ${d.entrega ? `servicio a ${esc(d.ec)}` : plata(d.valor)}</span>${d.entrega ? '' : `<button type="button" class="btn btn--pet btn--chico" data-rem="${esc(d.id)}">${ic('impresora')}<span>Generar factura</span></button>${LlenFotos.boton(d)}`}</div>` : '';
  };

  const limpiarFormulario = () => {
    ui.editId = null; ui.viaje = null; ui.iniManual = false; ui.m3 = null; ui.valorOtro = false; ui.empTocado = false; ui.modo = null;
    ui.medio = 'Efectivo'; // «Transferencia» se escoge en cada venta: no queda puesta para el carro siguiente
    ['#placa', '#m3', '#fin', '#valor', '#valor-motivo', '#emp', '#vale'].forEach((s) => { $(s).value = ''; });
    $('#ini').value = '';
  };

  const guardarDespacho = () => {
    if (!puede()) return avisar(porQueNo(), 'mal');
    const placa = $('#placa').value, c = calc(), viaje = ui.viaje, p = viaje ? null : c.p;
    if (!(p || sinGuion(placa).length >= 5)) return avisar('Escriba la placa (mínimo 5 letras y números).', 'mal');
    if (!c.m && !esEntero(c.f)) return avisar('Escriba cuántos m³ lleva.', 'mal');
    if (!esEntero(c.i) || !esEntero(c.f)) return avisar('Las lecturas deben ser números enteros.', 'mal');
    if (Number(c.f) <= Number(c.i)) return avisar('La lectura final debe ser mayor que la inicial.', 'mal');
    if (!ui.modo) return avisar('Elija crédito o contado.', 'mal');
    if (!p && ui.modo === 'Crédito') return avisar('Placa no autorizada: el pago es de contado.', 'mal');
    if (ui.valorOtro && !esEntero($('#valor').value)) return avisar('Escriba el valor en números o use el cálculo.', 'mal');
    const viejo = ui.editId ? S.disp.find((d) => d.id === ui.editId) : null, bajo = c.val < c.auto, motivoValor = bajo ? $('#valor-motivo').value.trim() : '';
    if (bajo && !esAdmin) return avisar(ERR_CAJA.SOLO_JEFE_VALOR, 'mal');
    if (bajo && motivoValor.length < 3) { avisar('Escriba por qué cobra menos de la tarifa.', 'mal'); return $('#valor-motivo').focus(); }
    const empTxt = viaje ? viaje.cliente : $('#emp').value.trim(), empresa = viaje ? 'Servicios' : p ? p.empresa : (empTxt || 'Particular');
    const ahora = new Date().toISOString();
    const d = {
      id: viejo ? viejo.id : nuevoId('D'), turno_id: viejo ? viejo.turnoId : S.turno.admin ? turnoAdmin(M.todayStr()) : S.turno.id,
      creado_en: viejo ? new Date(viejo.ts).toISOString() : ahora, fecha: viejo ? viejo.fecha : M.todayStr(),
      placa, empresa, conductor: empTxt || empresa, vale: viaje ? 'Para servicio' : $('#vale').value.trim(), autorizada: !!p || !!viaje,
      ini: Number(c.i), fin: Number(c.f), m3: c.m, modo: ui.modo, medio: ui.modo === 'Contado' && !viaje ? ui.medio : null, valor: c.val,
      operador: viejo ? viejo.operador : yo.nombre, editado_por: viejo ? yo.nombre : null, actualizado_en: ahora, motivo_valor: motivoValor, ...(viaje ? { entrega_id: viaje.id } : {}),
    };
    const ops = [{ t: 'desp', nuevo: !viejo, d }];
    if (!viaje && empTxt && empTxt !== 'Particular' && !(p && empTxt === p.empresa) && S.nombres[placa] !== empTxt) ops.push({ t: 'nombre', placa, nombre: empTxt });
    const editando = !!viejo;
    ui.ultimo = d.id;
    const conFoto = !editando && LlenFotos.tomar(d), sinFoto = !editando && !conFoto && d.medio === 'Transferencia';
    limpiarFormulario();
    encolar(...ops);
    avisar(editando ? 'Despacho corregido.' : `${viaje ? 'Carga para el servicio guardada' : 'Despacho guardado'}: ${c.m} m³${navigator.onLine ? '' : ' (se sube cuando vuelva la señal)'}${sinFoto ? '. Falta la foto del comprobante' : conFoto && !navigator.onLine ? '. No cierre la página hasta que suba la foto' : ''}`, 'ok');
    if (editando) irA('turno'); else { window.scrollTo({ top: 0, behavior: 'smooth' }); }
    return d.id;
  };

  const editarDespacho = (id) => {
    const d = S.disp.find((x) => x.id === id); if (!d) return;
    if (d.turnoId !== S.turno?.id) return avisar('Ese despacho es de un turno cerrado: ya no se puede cambiar.', 'mal');
    if (!puede() || (d.porAdmin && !esAdmin)) return avisar(d.porAdmin && puede() ? 'Ese despacho lo registró la administración: solo un administrador o un gerente lo cambia.' : porQueNo(), 'mal');
    ui.viaje = d.entrega ? { id: d.entrega, cliente: d.ec, m3: null, placa: d.placa, descripcion: '' } : null;
    ui.editId = id; ui.iniManual = true; ui.m3 = null; ui.empTocado = true; ui.modo = d.modo;
    if (d.modo === 'Contado') ui.medio = d.medio === 'Transferencia' ? 'Transferencia' : 'Efectivo';
    $('#placa').value = d.placa; $('#ini').value = d.ini; $('#fin').value = d.fin; $('#emp').value = d.ec; $('#vale').value = d.vale || '';
    const auto = valorCalculado(d.m3, placaDe(d.placa), d.modo); ui.valorOtro = !d.entrega && d.valor !== auto; $('#valor').value = ui.valorOtro ? d.valor : ''; $('#valor-motivo').value = d.motivoValor;
    irA('despacho');
  };
  // No se borra: queda tachado con el motivo, quién y cuándo (supabase/76)
  const anularDespacho = (id) => {
    const d = S.disp.find((x) => x.id === id); if (!d) return;
    const { f } = abrir(`<h2 id="dlg-t">Anular este despacho</h2><p>${esc(d.placa)} · ${d.m3} m³ · ${plata(d.valor)}. Deja de contar en la caja y en los reportes, pero queda a la vista con el motivo.</p>
      <label for="ad-m">Motivo</label><input id="ad-m" class="campo" autocomplete="off" maxlength="200"><div class="chips">${['Placa equivocada', 'Cantidad equivocada', 'Está repetido', 'No cargó'].map((t) => `<button type="button" class="chip" data-ad="${t}">${t}</button>`).join('')}</div>${pie('Anular')}`, async () => {
      const motivo = $('#ad-m').value.trim(); if (motivo.length < 3) throw new Error('FALTA_MOTIVO');
      if (!S.disp.some((x) => x.id === id)) return;
      if (ui.editId === id) limpiarFormulario();
      // Sube también si la venta aún estaba en la cola: primero la venta y después su anulación
      encolar({ t: 'despAnular', id, motivo, quien: yo.nombre, cuando: Date.now(), d });
      avisar(`Despacho anulado${navigator.onLine ? '.' : ' (se sube cuando vuelva la señal).'}`);
    }, true);
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-ad]'); if (b) $('#ad-m').value = b.dataset.ad; });
  };
  // Las anuladas del turno: se piden solo con la pestaña Turno a la vista
  const anulados = { turno: '', lista: [], en: 0 };
  const cargarAnulados = async () => {
    const id = S.turno.id; if (anulados.turno !== id) { anulados.turno = id; anulados.lista = []; }
    anulados.en = Date.now();
    try { const r = await traerTodo('llen_anulados', 'anulado_en', (q) => q.eq('turno_id', id)); if (anulados.turno === id) { anulados.lista = r; if (vista === 'turno') pintarAnulados(); } }
    catch (e) { if (!esRed(e)) console.warn('[Llenadero] anulados:', e); }
  };
  const pintarAnulados = () => {
    const ya = new Set(anulados.lista.map((a) => a.id)), l = [...(anulados.turno === S.turno?.id ? anulados.lista : []).map((a) => ({ d: mapDesp(a.despacho), motivo: a.motivo, quien: a.anulo, cuando: Date.parse(a.anulado_en) })),
      ...cola().filter((o) => o.t === 'despAnular' && o.d.turnoId === S.turno?.id && !ya.has(o.id)).map((o) => ({ ...o, pend: true }))];
    $('#t-anulados').innerHTML = !l.length ? '' : `<h2 class="t-sec">Anulados <small>no cuentan en la caja</small></h2><div class="tarjeta lista">${l.map(({ d, motivo, quien, cuando, pend }) => `<div class="fila"><span class="chapa tachado">${esc(d.placa)}</span><div class="fila__d"><b class="tachado">${esc(d.ec || d.emp)}</b><small>${hora(d.ts)}${d.numero ? ` · No. ${String(d.numero).padStart(4, '0')}` : ''} · ${esc(d.operador)}</small><small class="ver-todo">${esc(motivo)} · anuló ${esc(quien)} a las ${hora(cuando)}${pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div><div class="fila__v"><b class="tachado">${d.m3} m³</b><small>${plata(d.valor)}</small></div></div>`).join('')}</div>`;
  };

  const eventosDespacho = () => {
    const placa = $('#placa');
    $('[data-vista="despacho"]').addEventListener('click', (e) => {
      const b = e.target.closest('[data-viaje],[data-viaje-no]'); if (!b) return;
      if (b.dataset.viaje) return elegirViaje(b.dataset.viaje);
      limpiarFormulario(); pintarDespacho();
    });
    placa.addEventListener('clientes-listos', () => pintarDespacho());
    placa.addEventListener('input', () => {
      const pos = placa.value.length; placa.value = M.normPlate(placa.value); ui.empTocado = false; ui.valorOtro = false;
      if (pos) placa.setSelectionRange(placa.value.length, placa.value.length);
      pintarDespacho();
    });
    $('#placa-limpiar').addEventListener('click', () => { placa.value = ''; ui.empTocado = false; pintarDespacho(); placa.focus(); });
    $('#sugerencias').addEventListener('click', (e) => {
      const b = e.target.closest('[data-elegir]'); if (!b) return;
      placa.value = b.dataset.elegir; ui.empTocado = false; pintarDespacho(); $('#m3').focus();
    });
    ['#ini', '#fin', '#valor'].forEach((s) => $(s).addEventListener('input', (e) => {
      e.target.value = soloNum(e.target.value);
      if (s === '#ini') ui.iniManual = e.target.value !== '';
      if (s === '#fin') ui.m3 = null;
      pintarDespacho();
    }));
    $('#rapidos').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sumar]'); if (!b || !esEntero($('#ini').value)) return;
      ui.m3 = Number(b.dataset.sumar); $('#m3').value = ui.m3; pintarDespacho();
    });
    $('#m3').addEventListener('input', (e) => {
      e.target.value = soloNum(e.target.value).slice(0, 4).replace(/^0+/, '');
      ui.m3 = Number(e.target.value) || null;
      if (!ui.m3) $('#fin').value = '';
      pintarDespacho();
    });
    $('#paso3').addEventListener('click', (e) => {
      const m = e.target.closest('[data-modo]'); if (m && !m.disabled) {
        if (ui.modo !== m.dataset.modo) ui.valorOtro = false; // crédito y contado no cobran igual
        ui.modo = m.dataset.modo; pintarDespacho(); return;
      }
      const md = e.target.closest('[data-medio]'); if (md) { ui.medio = md.dataset.medio; pintarDespacho(); return; }
      if (e.target.closest('[data-valor-otro]')) {
        ui.valorOtro = !ui.valorOtro; if (ui.valorOtro) $('#valor').value = String(calc().auto || ''); pintarDespacho();
        if (ui.valorOtro) $('#valor').focus(); return;
      }
    });
    $('#emp').addEventListener('input', () => { ui.empTocado = true; });
    $('#guardar').addEventListener('click', guardarDespacho);
    $('#guardar-imprimir').addEventListener('click', () => { const id = guardarDespacho(); if (id) LlenRemision.abrir(id); });
    $('#editando').addEventListener('click', (e) => {
      if (e.target.closest('[data-cancelar-edicion]')) { limpiarFormulario(); pintarDespacho(); }
    });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-nueva-placa]')) abrirPlaca(null, $('#placa').value); });
  };

  /* =========================================================
     2 · TURNO Y CIERRE
     ========================================================= */
  const kpi = (t, v, e, os = false) => `<div class="kpi${os ? ' kpi--os' : ''}"><small>${t}</small><b>${v}</b>${e ? `<em>${e}</em>` : ''}</div>`;
  const badgePago = (d) => d.entrega ? '<span class="badge badge--ok">Servicio</span>' : d.modo === 'Crédito' ? (d.pago != null ? '<span class="badge badge--ok">Crédito pagado</span>' : `<span class="badge badge--cr">${d.abonado > 0 ? 'Crédito con abono' : 'Crédito'}</span>`)
    : d.medio === 'Transferencia' ? '<span class="badge badge--tr">Transf.</span>' : '<span class="badge badge--co">Efectivo</span>';
  const botonRem = (d) => d.entrega ? '' : `<button type="button" class="rem-btn" data-rem="${esc(d.id)}" aria-label="Generar factura de ${esc(d.placa)}">${ic('impresora')}<span>Generar factura</span></button>`;
  const filaDespacho = (d, acciones) => `
    <div class="fila"><span class="chapa">${esc(d.placa)}</span>
      <div class="fila__d"><b>${esc(d.ec || d.emp)}</b><small>${hora(d.ts)} · ${esc(d.operador)}${d.vale ? ' · ' + esc(d.vale) : ''}${d.porAdmin ? ' · administración' : ''}${d.pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div>
      <div class="fila__v"><b>${d.m3} m³</b>${badgePago(d)}</div>
      ${acciones ? `<div class="fila__acc">${LlenFotos.boton(d)}${botonRem(d)}${acciones === 'factura' ? '' : `<button type="button" data-editar="${esc(d.id)}" aria-label="Corregir">${ic('lapiz')}</button><button type="button" class="borrar" data-borrar="${esc(d.id)}" aria-label="Anular" title="Anular">${ic('basura')}</button>`}</div>` : ''}
    </div>`;

  const cuadreHtml = (st) => {
    if (st.ti == null) return '';
    if (!st.hasEnd) return `<div class="cuadre cuadre--amb">${ic('alerta')}<div><b>Falta la lectura real del medidor</b><p>Escríbala al terminar para confirmar el cuadre y poder cerrar el turno.</p></div></div>`;
    const lineas = st.gap > 0 ? `<ul><li>${M.num(st.gap)} m³ son saltos entre carros (el medidor subió sin registrar).</li></ul>` : '';
    if (st.desc === 0) return `<div class="cuadre cuadre--ok">${ic('ok')}<div><b>Cuadra exacto · 0 m³</b><p>El medidor marcó ${M.num(st.dif)} m³ y se registraron ${M.num(st.reg)} m³.</p>${lineas}</div></div>`;
    return `<div class="cuadre cuadre--mal">${ic('mal')}<div><b>Descuadre de ${M.signed(st.desc)} m³</b><p>${esc(M.explainText(st))}</p>${lineas}</div></div>`;
  };

  const pintarTurno = () => {
    LlenInformes.pintarTurno(); LlenCierreDia.pintar(); if (vista === 'turno' && !esAdmin) LlenFotos.cargar();
    const registra = puede(), conCaja = !!S.turno && !S.turno.admin, mio = !!S.turno?.mio;
    pintarSaldo();
    $('#t-abierto').hidden = !S.turno; $('#turno-kpis').hidden = !S.turno;
    $('#t-lecturas').hidden = !conCaja; $('#t-gastos').hidden = !conCaja; $('#form-gasto').hidden = !registra;
    $('#t-ini').disabled = $('#t-fin').disabled = !(mio || esAdmin);
    $('#t-cerrar').hidden = !mio; $('#t-caja').hidden = !(conCaja && (mio || esAdmin));
    if (vista === 'turno' && navigator.onLine && Date.now() - estadoEn > 20000) { estadoEn = Date.now(); leerEstado(); }
    if (!S.turno) return;
    pintarAnulados();
    if (vista === 'turno' && navigator.onLine && !cola().length && (anulados.turno !== S.turno.id || Date.now() - anulados.en > 20000)) cargarAnulados();
    if (!$('#t-caja').hidden) {
      pintarCaja();
      if (vista === 'turno' && !cajaCargando && (caja?.turno !== S.turno.id || Date.now() - cajaEn > 20000)) cargarCaja();
    }
    const st = M.stats(S, S.turno.id), nEmp = Object.keys(st.by).length;
    $('#turno-kpis').innerHTML =
      kpi('Agua despachada', `${M.num(st.reg)} m³`, `${st.count} despacho${st.count === 1 ? '' : 's'}${st.ent ? ` · ${M.num(st.ent)} m³ para servicios` : ''}`, true) +
      kpi('Recaudo contado', plata(st.total), `Efectivo ${M.num(st.ef)} · Transf. ${M.num(st.tr)}`) +
      kpi('A crédito', plata(st.crVal), `${nEmp} empresa${nEmp === 1 ? '' : 's'}`) +
      kpi('Gastos', plata(st.gas), S.turno.admin ? 'Sin turno no hay gastos' : `Efectivo en caja ${plata(st.efn)}`);
    const tIni = $('#t-ini'), tFin = $('#t-fin');
    if (document.activeElement !== tIni) tIni.value = S.turno.ini ?? '';
    if (document.activeElement !== tFin) tFin.value = S.turno.end ?? '';
    $('#cuadre').innerHTML = cuadreHtml(st);

    const gastos = S.gastos.filter((g) => g.turnoId === S.turno.id);
    $('#gastos').innerHTML = gastos.length ? gastos.map((g) => `
      <div class="fila"><div class="fila__d"><b>${esc(g.desc)}</b><small>${hora(g.ts)} · ${esc(g.operador)}${g.pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div>
        <div class="fila__v"><b>${plata(g.valor)}</b></div>
        ${registra ? `<div class="fila__acc"><button type="button" class="borrar" data-borrar-gasto="${esc(g.id)}" aria-label="Eliminar gasto">${ic('basura')}</button></div>` : ''}</div>`).join('')
      : '<p class="vacio">Sin gastos en este turno.</p>';

    const q = sinGuion($('#t-buscar').value.toUpperCase());
    const ds = M.currentTurnDispatches(S, S.turno.id).slice().reverse()
      .filter((d) => !q || [d.placa, d.emp, d.ec, d.vale].some((x) => sinGuion(String(x || '').toUpperCase()).includes(q)));
    $('#t-despachos').innerHTML = ds.length ? ds.map((d) => filaDespacho(d, registra && (!d.porAdmin || esAdmin) ? true : 'factura')).join('') : `<p class="vacio">${q ? 'Nada coincide con la búsqueda.' : 'Aún no hay despachos en este turno.'}</p>`;

    const emps = Object.keys(st.by);
    $('#t-credito').innerHTML = emps.length ? emps.map((emp) => {
      const m3 = Object.values(st.by[emp]).reduce((a, b) => a + b, 0), val = Object.values(st.byVal[emp] || {}).reduce((a, b) => a + b, 0);
      return `<div class="fila"><div class="fila__d"><b>${esc(emp)}</b><small>${Object.keys(st.by[emp]).map(esc).join(' · ')}</small></div><div class="fila__v"><b>${plata(val)}</b><small>${M.num(m3)} m³</small></div></div>`;
    }).join('') : '<p class="vacio">Sin despachos a crédito en este turno.</p>';
  };

  /* ---------- Caja del turno (71): consignar, hacer cierre, saldos ----------
     Se lee del servidor (llen_cuentas). Consignar y hacer cierre siempre necesitan conexión y subir antes la cola.
     Las ventanas y el tiquete están en js/turnos-caja.js, igual que en el Parqueadero. */
  const TT = window.TiqueteTermico;
  const { abrir, pie } = Z.ventana((e) => textoCaja(e));
  const ERR_CAJA = {
    ...window.TurnosCaja.ERRORES,
    VALOR_NO_VALIDO: 'Escriba un valor válido.',
    VALOR_CAMBIO: 'La caja cambió mientras tanto. Ya se actualizó: revise y vuelva a cerrar.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    SIN_TURNO: 'No hay turno abierto.',
    ADMIN_NO_ABRE: 'Los administradores no abren turno: pueden registrar directamente.',
    TURNO_ABIERTO: 'Otra persona ya abrió el turno. Debe cerrarlo para que usted abra el suyo.',
    TURNO_DE_OTRO: 'El turno abierto es de otra persona.',
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    NO_EXISTE: 'Esa consignación ya no existe.',
    YA_ARREGLADO: 'Eso ya estaba arreglado. Cierre y vuelva a abrir la lista.',
    CAMBIO_EL_VALOR: 'Ese valor cambió mientras tanto. Cierre y vuelva a abrir la lista.',
    SOLO_JEFE_VALOR: 'Solo un gerente o un administrador puede cobrar menos de la tarifa.',
    SOLO_JEFE_CREDITO: 'Solo un gerente o un administrador autoriza a una placa para crédito.',
    DESPACHO_ANULADO: 'Ese despacho ya estaba anulado.',
    VIAJE_YA_CARGADO: 'Otra persona ya anotó la carga de ese servicio.',
    VIAJE_NO_EXISTE: 'Ese servicio ya no está en la lista. Actualice la página.',
    MES_CERRADO: 'Ese mes ya está cerrado: no se puede cambiar.',
    MEDIDOR_NO_CUADRA: 'Diga por qué no cuadra el medidor. Si no sabe, toque «No sé».',
    FECHA_NO_VALIDA: 'Esa fecha no es válida.',
    FALTA_FOTO: 'Falta la foto del comprobante. Tómela o, si no puede ahora, toque el botón otra vez: queda como «Falta la foto» y la sube después.',
  };
  const textoBaseCaja = Z.errores(ERR_CAJA, { etiqueta: 'Llenadero', instalar: 'Falta instalar en Supabase el archivo 71 (turnos obligatorios y saldos).',
    sinRed: 'No hay conexión: no se guardó. Intente de nuevo cuando vuelva la señal.' });
  const textoCaja = (e) => window.TurnosCaja.textoError(e, plata) || textoBaseCaja(e);
  const releer = async () => { caja = null; const ok = await cargar(true); construir(); await leerEstado(); if (S.turno && !S.turno.admin) await cargarCaja(); pintar(); return ok; };
  const TC = window.TurnosCaja.crear({ punto: 'llenadero', sb: () => sb, abrir, pie, avisar, textoError: textoCaja, alCambiar: () => releer(), foto: window.LlenSoporte });
  document.addEventListener('soporte-puesto', (e) => { if (e.detail.tipo === 'consignacion') for (const k of [...(caja?.consignaciones || []), ...(TC.estado()?.mias || [])]) if (k.id === e.detail.id) k.soporte = e.detail.ruta; });
  let estadoEn = 0;
  // Saldo de la persona y cierre de lo vencido (respaldo del reloj de Supabase)
  const leerEstado = async () => { const antes = TC.estado(), en = estadoEn = Date.now(); await TC.cargar(); if (TC.estado() !== antes) lecturaEn = en; if (vista === 'turno') pintarSaldo(); if (!S.turno || S.turno.admin) pintarMedidor(); };
  const pintarSaldo = () => {
    const e = TC.estado(), c = S.turno?.mio && caja?.turno === S.turno.id && !caja.error ? caja.pendiente : null;
    $('#t-saldo').innerHTML = e?.sinInstalar ? `<div class="alerta alerta--mal">${esc(textoCaja({ code: 'PGRST202' }))}</div>` : TC.bloqueSaldo(c, !S.turno?.mio);
    $('#t-mias').innerHTML = TC.bloqueMias();
    const b = $('#t-revisar'); b.hidden = !esAdmin || !e || !!e.sinInstalar;
    b.textContent = `Consignaciones y saldos${e?.por_verificar ? ` · ${M.num(e.por_verificar)} por verificar` : ''}`;
  };
  const menos = (n) => (n < 0 ? '− ' : '') + plata(Math.abs(n));
  const linea = (a, b) => `<div class="cuenta-l"><span>${a}</span><b>${b}</b></div>`;
  let caja = null, cajaEn = 0, cajaCargando = false;
  const leerCaja = async (id) => Z.rpc(sb, 'llen_cuentas', { p_turno: id }, 15000);
  const cargarCaja = async () => {
    if (!S?.turno || !navigator.onLine) return;
    cajaCargando = true;
    const id = S.turno.id;
    try { caja = await leerCaja(id); } catch (e) { caja = { turno: id, error: e }; }
    finally { cajaEn = Date.now(); cajaCargando = false; }
    if (vista === 'turno') pintarCaja();
  };
  const filaConsig = (k) => TC.fila(k, `<button type="button" class="enlace" data-reimp-consig="${esc(k.id)}">Reimprimir</button>`);
  const pintarCaja = () => {
    const c = caja?.turno === S?.turno?.id ? caja : null, nota = $('#caja-nota'), b = $('#t-consignar');
    pintarSaldo();
    if (!c || c.error) {
      $('#caja-kpis').innerHTML = ''; $('#consigs').innerHTML = '';
      nota.hidden = false; nota.textContent = !c ? (navigator.onLine ? 'Cargando la caja…' : 'Sin conexión: la caja se ve cuando vuelva la señal.') : textoCaja(c.error);
      b.disabled = !navigator.onLine; return;
    }
    const n = c.consignaciones.filter((k) => !k.anulado).length;
    $('#caja-kpis').innerHTML = kpi('Por consignar', plata(Math.max(0, c.pendiente)), c.pendiente < 0 ? `Los gastos pasan el efectivo por ${plata(-c.pendiente)}` : 'De este turno', true) + kpi('Efectivo esperado', menos(c.debe), 'Efectivo menos gastos')
      + kpi('Consignado', plata(c.consignado), `${n} ${n === 1 ? 'consignación' : 'consignaciones'}`) + (S.turno.base ? kpi('Base', plata(S.turno.base), 'Se queda en la caja') : '')
      + (c.administracion ? kpi('Cobró administración', plata(c.administracion), 'No está en esta caja') : '');
    nota.hidden = !cola().length; nota.textContent = cola().length ? `Hay ${cola().length} cambio(s) por subir: la caja se actualiza cuando suban.` : '';
    $('#consigs').innerHTML = c.consignaciones.map(filaConsig).join('');
    b.disabled = c.pendiente <= 0 && !cola().length && !TC.estado()?.saldo?.total;
  };
  // Antes de consignar o cerrar: con señal y sin cambios por subir
  const listoParaCaja = async (que) => {
    if (!navigator.onLine) { avisar(`Para ${que} necesita conexión.`, 'mal'); return false; }
    if (cola().length) { await vaciar(); if (cola().length) await vaciar(); }
    if (Q.lista().length) { avisar(retenidos().length ? 'Hay registros que el servidor no recibió. Resuélvalos primero en el aviso de arriba.' : 'Todavía hay cambios por subir. Espere la señal e intente de nuevo.', 'mal'); return false; }
    return true;
  };
  const turnoCaja = async () => { // el turno con su caja recién leída
    const c = await leerCaja(S.turno.id); caja = c; cajaEn = Date.now(); pintarCaja();
    return { ...c, id: S.turno.id, base: S.turno.base };
  };
  const consignar = async () => { // un solo botón: recibe lo del turno y lo de turnos anteriores
    if (!(await listoParaCaja('consignar'))) return;
    try { await leerEstado(); TC.consignar(S.turno?.mio ? await turnoCaja() : null); } catch (e) { avisar(textoCaja(e), 'mal'); }
  };
  // Tirilla de cierre de un turno ya cerrado (lo guardado en su resumen)
  const datosCierre = (c) => {
    const r = c.resumen || {}, k = r.caja;
    return k && { sede: 'Llenadero', turno: c.numero, abrio: c.abrio || c.operador, base: c.base, saldo: c.saldo, administracion: k.administracion, consignado: k.consignado, abiertoEn: c.abiertoEn, cerro: k.cerradoPor || r.operador, cerradoEn: c.cerradoEn,
      lecturas: { ini: c.ini, fin: c.last, m3: r.reg, descuadre: c.hasEnd ? r.desc : null },
      efectivo: k.efectivo, transferencias: k.transferencias, credito: k.credito, gastos: k.gastos, consignaciones: r.consignaciones || [],
      pendiente: k.pendiente, contado: k.contado, motivo: k.motivo };
  };
  const imprimirCierre = (id, copia) => {
    const c = S.cierres.find((x) => x.turnoId === id), d = c && datosCierre(c);
    if (!d) return avisar('Ese turno se cerró antes de la caja con consignaciones: no tiene tiquete de cierre.', 'mal');
    TC.imprimir(TT.cierre({ ...d, copia }));
  };

  const guardarLectura = (campo, el) => {
    if (!S.turno || S.turno.admin) return;
    const v = soloNum(el.value), val = v === '' ? null : Number(v);
    const actual = campo === 'ini' ? S.turno.ini : S.turno.end;
    if (val === (actual ?? null)) return;
    if (campo === 'fin' && val != null && S.turno.ini != null && val < S.turno.ini) { avisar('La lectura final no puede ser menor que la inicial del turno.', 'mal'); el.value = actual ?? ''; return; }
    encolar({ t: 'turno', id: S.turno.id, cambios: { [campo]: val } });
  };

  const cerrarTurno = async (aviso = '', previo = {}) => {
    if (!S.turno?.mio) return;
    if (!(await listoParaCaja('hacer el cierre'))) return;
    const st = M.stats(S, S.turno.id);
    const necesitaFin = st.count > 0 || st.ti != null;
    if (necesitaFin && !st.hasEnd) { avisar(ERR_CAJA.FALTA_LECTURA, 'mal'); $('#t-fin').focus(); return; }
    let t, medidor = previo.medidor || ''; // se conserva si va a consignar y vuelve
    try { await leerEstado(); t = await turnoCaja(); } catch (e) { return avisar(textoCaja(e), 'mal'); }
    const { disp, byPend, ...resumen } = st;
    resumen.operador = yo.nombre;
    // Si el medidor no cuadra se pide el motivo, pero siempre se puede cerrar. Lo ve el gerente en Cuentas del mes (supabase/91)
    const pideMedidor = st.hasEnd && st.desc !== 0;
    resumen.gastosDetalle = S.gastos.filter((g) => g.turnoId === t.id).map(({ desc, valor }) => ({ desc, valor }));
    TC.cerrar(t, {
      funcion: 'llen_cerrar_turno', datos: { p_fin: st.hasEnd ? st.last : null, p_resumen: resumen },
      arriba: `${linea('Agua despachada', `${M.num(st.reg)} m³`)}${pideMedidor ? '' : linea('Descuadre del medidor', '0 m³')}
        ${linea('Efectivo', plata(t.efectivo))}${linea('Transferencias', plata(t.transferencias))}${linea('A crédito', plata(t.credito))}${linea('Gastos', menos(-t.gastos))}${pideMedidor ? `
        <div class="cuadre cuadre--mal" id="cm-medidor">${ic('mal')}<div><b>El medidor no cuadra: ${M.signed(st.desc)} m³</b><p>Fue de ${M.num(st.ti)} a ${M.num(st.last)}: ${M.num(st.dif)} m³. Usted anotó ${M.num(st.reg)} m³. Mire otra vez el medidor: si escribió mal la lectura, cancele y corríjala.</p></div></div>
        <label for="cm-motivo">¿Por qué no cuadra el medidor?</label><input id="cm-motivo" class="campo" autocomplete="off" maxlength="200" value="${esc(medidor)}">
        <div class="chips">${(st.desc > 0 ? ['Faltó anotar un carro', 'Hubo una fuga', 'Se purgó la línea', 'No sé'] : ['Anoté agua de más', 'La lectura inicial estaba mal', 'No sé']).map((x) => `<button type="button" class="chip" data-cm="${x}">${x}</button>`).join('')}</div>` : ''}`,
      alAbrir: (f) => {
        f.addEventListener('click', (e) => { const b = e.target.closest('[data-cm]'); if (b) medidor = $('#cm-motivo').value = b.dataset.cm; });
        f.addEventListener('input', (e) => { if (e.target.id === 'cm-motivo') medidor = e.target.value; });
      },
      antes: (f) => { if (!pideMedidor) return; const m = $('#cm-motivo', f).value.trim(); if (m.length < 3) { $('#cm-motivo', f).focus(); throw new Error('MEDIDOR_NO_CUADRA'); } resumen.motivoMedidor = m; },
      nota: 'Después de cerrar ya no se pueden cambiar sus despachos ni gastos. El siguiente turno lo abre quien reciba.',
      tiqueteCierre: (x) => TT.cierre(datosCierre(mapCierre(x))),
      alTerminar: () => { ui.ultimo = null; LlenInformes.abrirCerrado(t.id); }, // sigue el resumen para WhatsApp y Excel
      repetir: (d, cambio) => cerrarTurno(cambio ? ERR_CAJA.VALOR_CAMBIO : '', { ...d, medidor }),
    }, typeof aviso === 'string' ? aviso : '', previo);
  };

  const eventosTurno = () => {
    ['#t-ini', '#t-fin', '#g-valor'].forEach((s) => $(s).addEventListener('input', (e) => { e.target.value = soloNum(e.target.value); }));
    $('#t-ini').addEventListener('change', (e) => guardarLectura('ini', e.target));
    $('#t-fin').addEventListener('change', (e) => guardarLectura('fin', e.target));
    $('#t-buscar').addEventListener('input', pintarTurno);
    $('#form-gasto').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!puede() || S.turno.admin) return avisar(S.turno?.admin ? 'Sin turno abierto no hay caja para el gasto.' : porQueNo(), 'mal');
      const v = soloNum($('#g-valor').value);
      if (!esEntero(v) || Number(v) <= 0) { avisar('Escriba el valor del gasto.', 'mal'); $('#g-valor').focus(); return; }
      const ahora = new Date().toISOString();
      encolar({ t: 'gasto', d: { id: nuevoId('G'), turno_id: S.turno.id, creado_en: ahora, fecha: M.todayStr(), concepto: $('#g-concepto').value.trim() || 'Gasto', valor: Number(v), operador: yo.nombre } });
      $('#g-concepto').value = ''; $('#g-valor').value = '';
      avisar('Gasto agregado.', 'ok');
    });
    $('#gastos').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-borrar-gasto]'); if (!b) return;
      const id = b.dataset.borrarGasto, g = S.gastos.find((x) => x.id === id);
      if (!(await preguntar('¿Eliminar este gasto?', `${g?.desc || ''} · ${plata(g?.valor || 0)}`, 'Eliminar'))) return;
      const enCola = !vaciando && cola().find((o) => o.t === 'gasto' && o.d.id === id);
      if (enCola) { await Q.quitar(enCola.k); construir(); pintar(); estadoRed(); }
      else encolar({ t: 'gastoBorrar', id });
    });
    $('#t-despachos').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-editar]'); if (ed) return editarDespacho(ed.dataset.editar);
      const bo = e.target.closest('[data-borrar]'); if (bo) anularDespacho(bo.dataset.borrar);
    });
    const alTocar = (id, hacer) => $(id).addEventListener('click', async (e) => { const b = e.currentTarget; ocupado(b, true); try { await hacer(); } finally { ocupado(b, false); } });
    alTocar('#cerrar-turno', () => cerrarTurno()); alTocar('#t-consignar', () => consignar()); alTocar('#t-revisar', () => TC.abrirPanel());
    $('#t-saldo').addEventListener('click', (e) => { if (e.target.closest('[data-tc-saldo]')) consignar(); });
    $('#consigs').addEventListener('click', (e) => { const x = e.target.closest('[data-reimp-consig]'), k = x && caja?.consignaciones?.find((y) => y.id === x.dataset.reimpConsig); if (k) TC.reimprimir(k, caja); });
    $('#t-mias').addEventListener('click', (e) => { const x = e.target.closest('[data-tc-mia]'), k = x && TC.estado()?.mias?.find((y) => y.id === x.dataset.tcMia); if (k) TC.reimprimir(k); });
  };

  /* =========================================================
     3 · CLIENTES (la pestaña está en placas.js)
     ========================================================= */
  const pintarPlacas = () => window.LlenPlacas.pintarVista();

  let placaEditando = null, fpModo = 'credito', campoEmp = null;
  const dlgPlaca = $('#dlg-placa'), formPlaca = $('#form-placa');
  const abrirPlaca = (placa, sugerida = '') => {
    const p = placa ? placaDe(placa) : null;
    placaEditando = p ? p.placa : null;
    $('#dp-t').textContent = p ? 'Editar vehículo' : 'Registrar vehículo';
    $('#fp-placa').value = p ? p.placa : M.normPlate(sugerida || ''); $('#fp-placa').readOnly = !!p;
    campoEmp.iniciar(p && p.empresa !== 'Particular' ? p.empresa : '');
    $('#fp-color').value = p?.color || ''; $('#fp-vol').value = p?.vol || '';
    fpModo = p ? p.modo : esAdmin ? 'credito' : 'contado';
    // Autorizar crédito es solo de gerente y administrador (lo exige también Supabase, 76)
    $('[data-fp-modo=credito]').disabled = !esAdmin && p?.modo !== 'credito'; $('#fp-solo').hidden = esAdmin;
    $$('[data-fp-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fpModo === fpModo)));
    $('#fp-borrar').hidden = !(p && esAdmin);
    window.LlenPlacas.bloqueEditor(p ? p.placa : null);
    ponerEstado(formPlaca, '');
    dlgPlaca.showModal();
    (p ? $('#fp-empresa') : $('#fp-placa')).focus();
  };
  const eventosPlacas = () => {
    if (esAdmin) {
      LlenPrecios.iniciar({ sb: () => sb, S: () => S, avisar, guardado: (clave, valor) => { filas.config[clave] = valor; construir(); pintar(); } });
      $('#p-precios').dataset.jefe = '1';
    } else $('#p-precios').remove();
    if (esAdmin) window.LlenEmpresas.iniciar({ sb: () => sb, S: () => S, avisar, normCliente, mapDesp, botonRem, repintar: () => { if (vista === 'placas') pintarPlacas(); } });
    window.LlenPlacas.iniciar({
      sb: () => sb, S: () => S, jefe: () => esAdmin, avisar, preguntar, normCliente, cargarClientes, abrirVehiculo: (placa) => abrirPlaca(placa),
      visible: () => vista === 'placas',
      // La capacidad a crédito vive en llen_placas; la de contado, en la lista que se guarda en memoria
      recargar: async (credito) => { if (await (credito ? cargar() : cargarClientes(true))) { construir(); pintarSinTocarFormulario(); window.LlenPlacas.alActualizar(); } },
    });
    if (esAdmin) window.LlenNuevo.iniciar({
      sb: () => sb, S: () => S, avisar, cargarClientes, guardarPlaca: (d) => encolar({ t: 'placa', nueva: !placaDe(d.placa), d }),
      // Después de crear una empresa: placas, precios y empresas de una vez (si había una lectura en camino, se espera)
      recargar: async () => { if (cargando) await cargando; await Promise.all([cargar(), cargarClientes(true)]); construir(); pintar(); },
    });
    campoEmp = LlenEmpresaCampo.poner($('#fp-empresa'), window.LlenPlacas.nombresEmpresas);
    dlgPlaca.addEventListener('click', (e) => {
      if (e.target === dlgPlaca || e.target.closest('[data-cerrar]')) return dlgPlaca.close();
      const m = e.target.closest('[data-fp-modo]');
      if (m) { fpModo = m.dataset.fpModo; $$('[data-fp-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b === m))); }
    });
    $('#fp-placa').addEventListener('input', (e) => { e.target.value = M.normPlate(e.target.value); });
    $('#fp-vol').addEventListener('input', (e) => { e.target.value = soloNum(e.target.value); });
    formPlaca.addEventListener('submit', (e) => {
      e.preventDefault();
      const placa = M.normPlate($('#fp-placa').value);
      if (sinGuion(placa).length < 5) return ponerEstado(formPlaca, 'Escriba la placa completa (ej. ABC-123).');
      if (!placaEditando && placaDe(placa)) return ponerEstado(formPlaca, 'Esa placa ya está registrada. Búsquela en la lista para editarla.');
      const vol = soloNum($('#fp-vol').value);
      if (vol && Number(vol) > 100) return ponerEstado(formPlaca, 'Los m³ habituales deben ser 100 o menos.');
      const empresa = campoEmp.resolver(); if (empresa == null) return ponerEstado(formPlaca, ''); // falta decidir si es la empresa parecida
      if (!esAdmin && fpModo === 'credito' && M.normEmpresa(empresa || 'Particular') !== M.normEmpresa(placaDe(placa)?.empresa || '')) return ponerEstado(formPlaca, 'Solo un gerente o un administrador cambia la empresa de una placa a crédito.');
      if (placaEditando && !navigator.onLine) return ponerEstado(formPlaca, 'Para cambiar una placa que ya existe necesita internet. Sin señal solo se registran placas nuevas.');
      encolar({ t: 'placa', nueva: !placaEditando, d: { placa, empresa: empresa || 'Particular', color: $('#fp-color').value.trim(), vol: vol ? Number(vol) : null, modo: fpModo,
        ...(placaEditando ? {} : { tarifa_m3: LlenPrecios.SIN_PRECIO }) } }); // al editar no se toca la tarifa vieja de la placa
      dlgPlaca.close();
      avisar(placaEditando ? 'Placa actualizada.' : `Placa ${placa} registrada.`, 'ok');
      if (vista === 'despacho') { $('#placa').value = placa; ui.empTocado = false; pintarDespacho(); }
    });
    $('#fp-borrar').addEventListener('click', async () => {
      if (!placaEditando) return;
      dlgPlaca.close();
      if (!(await preguntar(`¿Eliminar la placa ${placaEditando}?`, 'Deja de estar autorizada. Los despachos anteriores se conservan.', 'Eliminar'))) return;
      encolar({ t: 'placaBorrar', placa: placaEditando });
      avisar('Placa eliminada.');
    });
  };

  /* =========================================================
     4 · REPORTES (la pestaña, y el Excel y WhatsApp del turno, están en informes.js)
     ========================================================= */
  // Lo que se hizo sin señal y el servidor no pudo guardar: lo revisa un administrador o un gerente
  const porRevisar = SS.bandeja({ punto: 'llenadero', rpc: (n, d) => Z.rpc(sb, n, d, 20000), abrir, pie, textoError: textoCaja, el: $('#por-revisar') });
  SS.bloquear(() => navigator.onLine, '[data-tab="reportes"],[data-sub="dia"],[data-dia-guardar],[data-dia-anular],#cerrar-turno,#t-consignar,#t-revisar,[data-tc-saldo],#t-xlsx,#rs-xlsx,[data-rd-xlsx],[data-cuenta="empresas"],[data-ver-precios],[data-ver-tarifas],[data-precio],#fp-borrar,'
    + '[data-emp-pagar],[data-emp-pagar-de],[data-emp-anular],[data-emp-anular-ant],#form-pago,#form-anular,#form-cli,#form-cap,#form-tarifas,#form-precio,#form-historico,#mc-guardar,#ch-abrir,[data-m-cerrar],[data-m-confirmar],[data-m-reabrir],[data-cap-nueva],[data-cap-reactivar],[data-vehiculo]', avisar);
  const eventosReportes = () => LlenInformes.iniciar({
    sb: () => sb, S: () => S, jefe: () => esAdmin, yo: () => yo, avisar, ic, preguntar, alConfirmar: () => leerEstado(), hora, badgePago, botonRem, traerTodo, tiene, leerPeriodo, leerDia, leerTurnos, irA, visible: () => vista === 'reportes',
    tieneCierre: (id) => !!S?.cierres.find((c) => c.turnoId === id)?.resumen?.caja, imprimirCierre: (id, copia) => imprimirCierre(id, copia),
  });

  const eventosCierreDia = () => LlenCierreDia.iniciar({ rpc: (n, d) => Z.rpc(sb, n, d, 20000), jefe: () => esAdmin, admin: () => !!TC.estado()?.admin, avisar, abrir, pie, verTurno: (id, b) => LlenInformes.abrirCerrado(id, b),
    textoError: (e) => (Z.sinInstalar(e) ? 'Falta instalar en Supabase el archivo 94 (cierre del día).' : textoCaja(e)) });

  /* ---------- Resumen del día de una empresa, en PDF ---------- */
  const dlgComp = $('#dlg-comp');
  let pdf = null, vezPdf = 0;
  const abrirComprobante = async (titulo, lineas, hacer, texto) => {
    const t = ++vezPdf, est = $('.estado', dlgComp); pdf = null;
    $('#co-t').textContent = titulo;
    $('#co-datos').innerHTML = lineas.map(([a, b]) => `<div class="co-l"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
    est.textContent = ''; $('#co-wa').disabled = $('#co-bajar').disabled = true;
    if (!dlgComp.open) dlgComp.showModal();
    try {
      const f = await hacer();
      if (t !== vezPdf) return;
      pdf = { f, texto }; $('#co-wa').disabled = $('#co-bajar').disabled = false;
    } catch (e) { console.warn('[Llenadero] PDF:', e); if (t === vezPdf) est.textContent = 'No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'; }
  };
  const porSubir = (l) => l.some((d) => d.pend) && (avisar('Espere a que se suba el despacho para que tenga número.', 'mal'), true);
  const compDia = (k) => {
    const fd = LlenInformes.diaFacturas(), g = LlenComprobantes.agrupar(S.disp, fd, M.normEmpresa).find((x) => x.clave === k);
    if (!g || porSubir(g.lista)) return;
    // El operador solo recibe sus ventas: si ese día vendió otra persona, a este resumen le faltan viajes
    g.parcial = !esAdmin;
    abrirComprobante(g.nombre, [...(g.parcial ? [['Ojo', 'Solo trae los viajes que usted registró']] : []), ['Día', M.dateLabel(fd)], ['Viajes', String(g.lista.length)], ['Cantidad', `${M.num(g.m3)} m³`], ['Total', plata(g.total)], ...(g.credito ? [['Por pagar', plata(g.credito)]] : [])],
      () => LlenComprobantes.dia(g), `Servisol Group: ventas del ${M.dateLabel(fd)} para ${g.nombre}, ${M.num(g.m3)} m³, ${plata(g.total)}.`);
  };
  const bajarPdf = () => LlenComprobantes.bajar(pdf.f);
  $('#co-bajar').addEventListener('click', () => { if (pdf) bajarPdf(); });
  $('#co-wa').addEventListener('click', async () => {
    if (!pdf) return;
    // En el celular se comparte el archivo; si el navegador no puede, se descarga y se abre WhatsApp
    if (navigator.canShare?.({ files: [pdf.f] })) {
      try { await navigator.share({ files: [pdf.f], title: pdf.f.name }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    bajarPdf(); window.open('https://wa.me/?text=' + encodeURIComponent(pdf.texto), '_blank', 'noopener');
    $('.estado', dlgComp).textContent = 'El PDF quedó en Descargas: adjúntelo en el chat de WhatsApp.';
  });
  dlgComp.addEventListener('click', (e) => { if (e.target === dlgComp || e.target.closest('[data-cerrar]')) dlgComp.close(); });
  dlgComp.addEventListener('close', () => { vezPdf++; pdf = null; });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fac],[data-rem]'); if (!b) return;
    if (b.dataset.rem) LlenRemision.abrir(b.dataset.rem);
    else compDia(b.dataset.fac);
  });

  /* ---------- Guía de uso (menú de la cuenta) ---------- */
  const eventosGuia = () => {
    const d = $('#dlg-guia');
    if (!esAdmin) $$('[data-guia-jefe]', d).forEach((x) => x.remove());
    $('#ver-guia').addEventListener('click', () => { $('#cuenta-menu').hidden = true; $('#av').setAttribute('aria-expanded', 'false'); d.showModal(); d.scrollTop = 0; });
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-cerrar]')) d.close(); });
  };

  // remision.js: el celular se busca por la empresa
  LlenRemision.iniciar({
    despacho: (id) => S.disp.find((x) => x.id === id) || window.LlenEmpresas.despacho(id), cargarClientes,
    telefonoDe: (empresa) => { const n = normCliente(empresa); return (n && S.clientes.find((c) => c.norm === n)?.telefono) || ''; },
  });

  // Solo dentro de la app de Android (servisol-android)
  if (window.ServisolAndroid?.elegir) { const b = $('#elegir-impresora'); b.hidden = false; b.addEventListener('click', () => window.ServisolAndroid.elegir().catch((e) => avisar(e.message, 'mal'))); }

  /* ---------- Arranque ---------- */
  Z.sesion({ etiqueta: 'Llenadero', app: 'llenadero', cache: 'llenp_', sinSenal: true, antesDeSalir: salir,
    alSalir: () => { localStorage.removeItem(clave('cache')); if (yo) Q.borrarFoto(); },
    alEntrar: async (cliente, p, j) => {
      if (yo) return location.reload(); // entró otra vez porque la sesión se había vencido
      sb = cliente; yo = p; esAdmin = j; await iniciarApp();
    } });
  // Para abrir sin señal. Solo cubre esta página
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', { scope: './llenadero.html' }).catch((e) => console.warn('[Llenadero] sin modo sin señal', e));
})();
