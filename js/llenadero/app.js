/* Servisol Group · Llenadero de agua
   - Entra con la misma cuenta de la página (cédula o correo). Lo pueden usar los
     administradores y los empleados con la app "llenadero" asignada en Usuarios.
   - Los datos viven en tablas de Supabase (esquema web, tablas llen_*), protegidas
     con reglas RLS: ver supabase/04-llenadero.sql. Ocultar botones aquí es solo
     comodidad; la seguridad real está en Supabase.
   - Sin señal: cada cambio queda en una cola en este celular y se sube solo
     cuando vuelve la conexión.
   - Las reglas del medidor, el cuadre y los reportes vienen de la app anterior
     (js/llenadero/medidor.js y reportes.js). */
(() => {
  'use strict';
  const Z = window.Zona, M = window.SCMeter, R = window.SCReports;
  const LIB_XLSX = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js';
  const { $, $$, esc, soloNum, avisar, mostrar, ponerEstado, cargarScript } = Z;
  const esEntero = (v) => /^\d+$/.test(String(v ?? ''));
  const plata = (n) => '$ ' + M.num(n);
  const hora = (ts) => new Date(ts).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
  const nuevoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sinGuion = (p) => String(p || '').replace(/-/g, '');

  const IC = {
    despacho: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    turno: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    placas: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h10"/>',
    reportes: '<path d="M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-6"/>',
    resumen: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    hoja: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    impresora: '<path d="M7 8V3h10v5M7 17H4v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7h-3M7 14h10v7H7z"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>',
    candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    alerta: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    mal: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16h.01"/>',
  };
  const ic = Z.iconos(IC);

  /* ---------- Estado ---------- */
  let sb = null, yo = null, esAdmin = false;
  let filas = { placas: [], turnos: [], despachos: [], gastos: [], config: {} };
  // Correos de clientes y placas de contado: se piden solo cuando se necesitan y quedan en memoria (cargarClientes)
  let extra = { listo: false, contado: [], contadoOk: null, clientes: [], clientesOk: null };
  let cola = [], rechazados = [];
  let S = null;              // estado en el formato de la app anterior (lo usan medidor.js y reportes.js)
  let vista = 'despacho';
  const ui = { modo: null, medio: localStorage.getItem('llen_medio') === 'Transferencia' ? 'Transferencia' : 'Efectivo',
    editId: null, iniManual: false, valorOtro: false, empTocado: false, repModo: 'turno', repTipo: 'dia' };
  const clave = (n) => `llen_${n}_${yo?.id || ''}`;

  /* ---------- Avisos y preguntas ---------- */
  const preguntar = (titulo, texto, si = 'Sí') => new Promise((ok) => {
    const d = $('#dlg-preg'); $('#pr-t').textContent = titulo; $('#pr-txt').textContent = texto; $('#pr-si').textContent = si;
    d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => ok(d.returnValue === 'si'), { once: true });
  });
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
  const salir = async () => {
    if (!cola.length) return true;
    return preguntar('Hay cambios sin subir', `Este celular tiene ${cola.length} cambio(s) que todavía no llegan al servidor. Si cierra la sesión se pierden.`, 'Cerrar de todos modos');
  };

  /* ---------- Datos ---------- */
  const leerCola = () => {
    try { cola = JSON.parse(localStorage.getItem(clave('cola'))) || []; } catch { cola = []; }
    try { rechazados = JSON.parse(localStorage.getItem(clave('rechazados'))) || []; } catch { rechazados = []; }
  };
  const guardarCola = () => {
    localStorage.setItem(clave('cola'), JSON.stringify(cola));
    localStorage.setItem(clave('rechazados'), JSON.stringify(rechazados));
  };

  /* ---------- Lectura (cuida el tráfico de Supabase) ----------
     - Completa: el mes actual y el anterior (lo que usan Resumen, Clientes y Reportes) + el turno abierto.
       Se hace al entrar, al cerrar o abrir turno, al tocar "En línea" y cada 10 minutos.
     - Liviana (cada 20 s): solo el turno abierto, sus despachos y gastos, placas y configuración.
       Los turnos cerrados ya no cambian (RLS), así que no hace falta volver a bajarlos.
     - Fechas más viejas (reportes, facturas de otro día): se traen cuando se piden (asegurarDesde). */
  const traerTodo = async (tabla, orden, filtro = (q) => q) => {
    let out = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await filtro(sb.from(tabla).select('*')).order(orden, { ascending: true }).range(desde, desde + 999);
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
  ]);
  const ponerComunes = ([placas, config]) => {
    filas.placas = placas; filas.config = Object.fromEntries(config.map((c) => [c.clave, c.valor]));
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
    filas = { ...filas, turnos, despachos, gastos, desde };
    ponerComunes(comunes);
    ultimaCompleta = Date.now();
  };
  const leerLiviana = async () => {
    const abierto = filas.turnos.find((t) => !t.cerrado_en);
    if (!abierto || !filas.desde || Date.now() - ultimaCompleta > COMPLETA_CADA) return leerCompleta();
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
      try { localStorage.setItem(clave('cache'), JSON.stringify(filas)); } catch {}
      return true;
    } catch (e) {
      if (!esRed(e)) console.warn('[Llenadero] No se pudieron leer los datos:', e);
      return false;
    } finally { cargando = null; }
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
        construir();
        return true;
      } catch { return false; } finally { pidiendo = null; }
    })());
  };
  // Trae lo que falte desde "fecha" (reportes o facturas de días fuera de la ventana)
  const asegurarDesde = async (fecha) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '') || !filas.desde || fecha >= filas.desde) return true;
    if (!navigator.onLine) { avisar('Para ver fechas anteriores necesita conexión.', 'mal'); return false; }
    const hasta = filas.desde, rango = (q) => q.gte('fecha', fecha).lt('fecha', hasta);
    try {
      const [t, d, g] = await Promise.all([traerTodo('llen_turnos', 'abierto_en', rango), traerTodo('llen_despachos', 'creado_en', rango), traerTodo('llen_gastos', 'creado_en', rango)]);
      const sumar = (lista, nuevos) => { const ya = new Set(lista.map((x) => x.id)); return nuevos.filter((x) => !ya.has(x.id)).concat(lista); };
      filas.turnos = sumar(filas.turnos, t); filas.despachos = sumar(filas.despachos, d); filas.gastos = sumar(filas.gastos, g);
      filas.desde = fecha;
      construir();
      return true;
    } catch (e) {
      if (!esRed(e)) console.warn('[Llenadero] fechas anteriores:', e);
      avisar('No se pudieron traer esas fechas. Intente de nuevo.', 'mal');
      return false;
    }
  };

  const mapDesp = (r) => ({
    id: r.id, numero: r.numero ?? null, ts: Date.parse(r.creado_en), fecha: r.fecha, turnoId: r.turno_id, placa: r.placa,
    emp: r.empresa || 'Particular', ec: r.conductor || r.empresa || 'Particular', vale: r.vale || '', auth: !!r.autorizada,
    ini: Number(r.ini), fin: Number(r.fin), m3: Number(r.m3), modo: r.modo,
    medio: r.modo === 'Crédito' ? 'N/A - Crédito abierto' : (r.medio || 'Efectivo'),
    valor: Number(r.valor) || 0, operador: r.operador || 'Sin registrar', editadoPor: r.editado_por || null,
  });
  const mapGasto = (r) => ({ id: r.id, ts: Date.parse(r.creado_en), fecha: r.fecha, turnoId: r.turno_id, desc: r.concepto, valor: Number(r.valor) || 0, operador: r.operador });
  // Capacidad del tanque (medidas en cm, volúmenes en m³); null = sin registrar
  const mapCap = (r) => r.alto_cm == null || r.capacidad_recomendada_m3 == null ? null : {
    alto: Number(r.alto_cm), ancho: Number(r.ancho_cm), largo: Number(r.largo_cm),
    calc: Number(r.capacidad_calculada_m3), rec: Number(r.capacidad_recomendada_m3) };
  const mapPlaca = (r) => ({ placa: r.placa, empresa: r.empresa || 'Particular', color: r.color || '', vol: Number(r.vol) || 0,
    modo: r.modo === 'contado' ? 'contado' : 'credito', sugerido: r.sugerido == null ? null : Number(r.sugerido), tarifaM3: Number(r.tarifa_m3) || 7000,
    cap: mapCap(r) });
  const normCliente = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); // igual que nombre_norm en Supabase
  const mapContado = (r) => ({ id: r.id, norm: r.placa_normalizada, display: r.placa_display, nota: r.nota_corta || '', correo: r.correo || '', activo: r.activo !== false, cap: mapCap(r) });

  /* Arma el estado: lo que vino del servidor + lo que está en la cola de este celular */
  const construir = () => {
    const desp = new Map(filas.despachos.map((r) => [r.id, mapDesp(r)]));
    const gas = new Map(filas.gastos.map((r) => [r.id, mapGasto(r)]));
    const placas = new Map(filas.placas.map((r) => [r.placa, mapPlaca(r)]));
    const turnos = filas.turnos.map((t) => ({ ...t }));
    const nombres = { ...(filas.config.nombres || {}) };
    for (const op of cola) {
      if (op.t === 'desp') desp.set(op.d.id, { ...mapDesp(op.d), numero: desp.get(op.d.id)?.numero ?? null, pend: true });
      else if (op.t === 'despBorrar') desp.delete(op.id);
      else if (op.t === 'gasto') gas.set(op.d.id, { ...mapGasto(op.d), pend: true });
      else if (op.t === 'gastoBorrar') gas.delete(op.id);
      else if (op.t === 'placa') placas.set(op.d.placa, { ...mapPlaca(op.d), cap: placas.get(op.d.placa)?.cap ?? null, pend: true });
      else if (op.t === 'placaBorrar') placas.delete(op.placa);
      else if (op.t === 'turno') { const t = turnos.find((x) => x.id === op.id); if (t) Object.assign(t, op.cambios); }
      else if (op.t === 'nombre') nombres[op.placa] = op.nombre;
    }
    const abierto = turnos.find((t) => !t.cerrado_en);
    const t = filas.config.tarifas || {};
    S = {
      turno: abierto ? { id: abierto.id, fecha: abierto.fecha, ini: abierto.ini, end: abierto.fin, abiertoEn: Date.parse(abierto.abierto_en), operador: abierto.operador } : null,
      disp: [...desp.values()].sort((a, b) => a.ts - b.ts),
      gastos: [...gas.values()].sort((a, b) => a.ts - b.ts),
      cierres: turnos.filter((x) => x.cerrado_en).map((x) => ({
        id: 'C' + x.id, turnoId: x.id, fecha: x.fecha, cerradoEn: Date.parse(x.cerrado_en), ini: x.ini, last: x.fin,
        hasEnd: x.fin != null, endReal: x.fin != null, operador: x.resumen?.operador || x.operador || 'Sin registrar', resumen: x.resumen || {},
      })).sort((a, b) => b.cerradoEn - a.cerradoEn),
      plates: [...placas.values()].sort((a, b) => a.placa.localeCompare(b.placa)),
      contado: extra.contado.map(mapContado).sort((a, b) => a.norm.localeCompare(b.norm)),
      clientes: extra.clientes.map((c) => ({ nombre: c.nombre, norm: normCliente(c.nombre), correo: c.correo })),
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
  const encolar = (...ops) => { cola.push(...ops); guardarCola(); construir(); pintar(); vaciar(); };
  const filaDesp = (d) => {
    const { id, turno_id, creado_en, fecha, placa, empresa, conductor, vale, autorizada, ini, fin, m3, modo, medio, valor, operador, editado_por, actualizado_en } = d;
    return { id, turno_id, creado_en, fecha, placa, empresa, conductor, vale, autorizada, ini, fin, m3, modo, medio, valor, operador, editado_por, actualizado_en };
  };
  const enviar = async (op) => {
    let r;
    if (op.t === 'desp') {
      r = op.nuevo ? await sb.from('llen_despachos').insert(filaDesp(op.d))
        : await sb.from('llen_despachos').update(filaDesp(op.d)).eq('id', op.d.id).select('id');
      if (!r.error && !op.nuevo && !r.data?.length) r = { error: { code: 'X', message: 'el turno ya fue cerrado' } };
    } else if (op.t === 'despBorrar') r = await sb.from('llen_despachos').delete().eq('id', op.id);
    else if (op.t === 'gasto') r = await sb.from('llen_gastos').insert(op.d);
    else if (op.t === 'gastoBorrar') r = await sb.from('llen_gastos').delete().eq('id', op.id);
    else if (op.t === 'placa') r = await sb.from('llen_placas').upsert({ ...op.d, actualizado_en: new Date().toISOString() });
    else if (op.t === 'placaBorrar') r = await sb.from('llen_placas').delete().eq('placa', op.placa);
    else if (op.t === 'turno') r = await sb.from('llen_turnos').update(op.cambios).eq('id', op.id);
    else if (op.t === 'nombre') {
      const { data, error } = await sb.from('llen_config').select('valor').eq('clave', 'nombres').maybeSingle();
      if (error) throw error;
      r = await sb.from('llen_config').update({ valor: { ...(data?.valor || {}), [op.placa]: op.nombre }, actualizado_en: new Date().toISOString() }).eq('clave', 'nombres');
    }
    if (r?.error && !(r.error.code === '23505' && (op.t === 'desp' || op.t === 'gasto'))) throw r.error; // 23505: ya había llegado
  };
  const describir = (op) => op.t === 'desp' ? `el despacho de ${op.d.placa} (${op.d.m3} m³)` : op.t === 'gasto' ? `el gasto "${op.d.concepto}"`
    : op.t === 'placa' ? `la placa ${op.d.placa}` : op.t === 'despBorrar' ? 'el borrado de un despacho' : op.t === 'gastoBorrar' ? 'el borrado de un gasto'
    : op.t === 'placaBorrar' ? `el borrado de la placa ${op.placa}` : op.t === 'turno' ? 'la lectura del turno' : 'un cambio';
  let vaciando = false;
  const vaciar = async () => {
    if (vaciando || !sb) return;
    if (!cola.length) return estadoRed();
    if (!navigator.onLine) return estadoRed();
    vaciando = true; estadoRed();
    let rechazo = false;
    try {
      while (cola.length) {
        const op = cola[0];
        try { await enviar(op); }
        catch (e) {
          if (esRed(e)) break;
          console.warn('[Llenadero] Rechazado:', op, e);
          if (op.t === 'desp' || op.t === 'gasto') rechazados.push({ cuando: Date.now(), que: describir(op), d: op.d });
          avisar(`No se pudo guardar ${describir(op)}. ${/cerrado/.test(e.message) || e.code === '42501' ? 'El turno ya estaba cerrado o no tiene permiso.' : 'Revise los datos.'}`, 'mal');
          rechazo = true;
        }
        cola.shift(); guardarCola();
      }
    } finally { vaciando = false; }
    if (await cargar()) { construir(); pintar(); }
    estadoRed();
    if (rechazo) pintar();
  };
  const estadoRed = () => {
    const b = $('#red'); if (!b) return;
    const est = !navigator.onLine ? 'sin' : cola.length ? 'pendiente' : 'ok';
    b.dataset.estado = est;
    $('span', b).textContent = est === 'sin' ? (cola.length ? `Sin señal · ${cola.length} por subir` : 'Sin señal')
      : est === 'pendiente' ? `Subiendo ${cola.length}…` : 'En línea';
    b.title = est === 'sin' ? 'Los despachos se guardan en este celular y se suben cuando vuelva la señal.' : 'Toque para actualizar';
  };
  window.addEventListener('online', () => { estadoRed(); vaciar(); });
  window.addEventListener('offline', estadoRed);

  /* ---------- Arranque de la app ---------- */
  const iniciarApp = async () => {
    leerCola();
    try { const c = JSON.parse(localStorage.getItem(clave('cache'))); if (c) { delete c.contado; delete c.contadoOk; filas = c; } } catch {}
    construir();
    mostrar('app');
    armarInterfaz();
    vista = esAdmin ? 'resumen' : 'despacho';
    irA(vista);
    window.MiTurno.mostrar($('#mi-turno'), sb, yo);
    if (await cargar(true)) construir();
    pintar(); estadoRed(); vaciar();
    setInterval(() => { if (!document.hidden && !vaciando && !cola.length && navigator.onLine) cargar().then((ok) => { if (ok) { construir(); pintarSinTocarFormulario(); } }); }, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) vaciar(); });
  };

  const TABS = () => [...(esAdmin ? [['resumen', 'Resumen']] : []), ['despacho', 'Despacho'], ['turno', 'Turno'], ['placas', 'Clientes'], ['reportes', 'Reportes']];
  const armarInterfaz = () => {
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente del llenadero' : 'Operador del llenadero');
    Z.pestanas(TABS(), ic);
    if (esAdmin) Z.barraAdmin(yo, 'llenadero');
    $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#pestanas-arriba').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', () => { vaciar(); if (extra.listo) cargarClientes(true); cargar(true).then((ok) => { if (ok) { construir(); pintar(); avisar('Datos actualizados.'); } }); });
    Z.menuCuenta(); window.Firma?.iniciar(sb, yo);
    eventosDespacho(); eventosTurno(); eventosPlacas(); eventosReportes(); eventosHistorico();
  };

  const TITULOS = { resumen: 'Llenadero', despacho: 'Llenadero', turno: 'Turno de hoy', placas: 'Clientes', reportes: 'Reportes' };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    $('#cab-titulo').textContent = TITULOS[v];
    $('#medidor').hidden = v === 'resumen' || v === 'placas' || v === 'reportes';
    pintar();
    window.scrollTo(0, 0);
  };

  const pintar = () => {
    if (!S) return;
    pintarTitulo(); pintarMedidor(); LlenRemision.alActualizar();
    if (vista === 'despacho') pintarDespacho();
    else if (vista === 'turno') pintarTurno();
    else if (vista === 'placas') pintarPlacas();
    else if (vista === 'reportes') pintarReportes();
    else if (vista === 'resumen') pintarResumen();
  };
  // Al actualizar solo, no borrar lo que el operador está escribiendo
  const pintarSinTocarFormulario = () => {
    const activo = document.activeElement;
    if (activo && activo.matches('input, select') && activo.closest('.vista:not([hidden])') && vista !== 'despacho') return pintarMedidor();
    pintar();
  };

  const pintarTitulo = () => {
    const hoy = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#titulo-sub').textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1) +
      (S.turno ? ` · turno abierto${S.turno.operador ? ' por ' + S.turno.operador : ''} desde las ${hora(S.turno.abiertoEn)}` : ' · no hay turno abierto');
  };

  /* ---------- Franja del medidor / abrir turno ---------- */
  const pintarMedidor = () => {
    const el = $('#medidor');
    if (!S.turno) {
      el.className = 'medidor medidor--sin';
      const sug = M.lastReading(S);
      el.innerHTML = `<p><b>No hay un turno abierto.</b> Mire el medidor y escriba con cuánto empieza.${sug != null ? ` <span class="sug">La última lectura fue ${M.num(sug)}.</span>` : ''}</p>
        <form class="abrir" id="form-abrir" novalidate>
          <label for="abrir-ini">Lectura inicial del medidor</label>
          <div class="abrir__fila">
            <input class="campo campo--num" id="abrir-ini" inputmode="numeric" autocomplete="off" value="${sug ?? ''}" placeholder="Ej. 125430">
            <button type="submit" class="btn btn--rojo">Abrir turno</button>
          </div></form>`;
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
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'form-abrir') return;
    e.preventDefault();
    const btn = $('button', e.target), v = soloNum($('#abrir-ini').value);
    if (!esEntero(v)) return avisar('Escriba la lectura del medidor.', 'mal');
    if (!navigator.onLine) return avisar('Para abrir el turno necesita conexión.', 'mal');
    ocupado(btn, true);
    const { error } = await sb.from('llen_turnos').insert({ id: nuevoId('T'), fecha: M.todayStr(), ini: Number(v), operador: yo.nombre });
    ocupado(btn, false);
    if (error) return avisar(error.code === '23505' ? 'Otro operador ya abrió el turno. Actualizando…' : 'No se pudo abrir el turno.', 'mal'), cargar(true).then(() => { construir(); pintar(); });
    await cargar(true); construir(); pintar(); avisar('Turno abierto.', 'ok');
  });

  /* =========================================================
     1 · NUEVO DESPACHO
     ========================================================= */
  const placaDe = (v) => S.plates.find((p) => p.placa === v) || null;
  const listaTurno = () => S.turno ? M.currentTurnDispatches(S, S.turno.id) : [];
  // Precio por m³ acordado con una empresa; null = se cobra con la tarifa general
  const normEmp = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const precioDe = (empresa) => { const k = normEmp(empresa); return (k && k !== 'particular' && Number(S.precios[k]?.precio)) || null; };
  const valorCalculado = (m3, p) => { const x = p?.tarifaM3 || precioDe(p?.empresa); return x ? m3 * x : M.tarifa(m3); };
  const calc = () => {
    const i = $('#ini').value, f = $('#fin').value, m = M.calcularM3(i, f), p = placaDe($('#placa').value), auto = m ? valorCalculado(m, p) : 0;
    const manual = $('#valor').value;
    return { p, m, auto, val: ui.valorOtro && esEntero(manual) ? Number(manual) : auto, i, f };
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

  const pintarDespacho = () => {
    const sinTurno = !S.turno;
    if (!ui.iniManual && !ui.editId && S.turno && document.activeElement !== $('#ini')) {
      const sug = M.suggestInitial(S); $('#ini').value = sug == null ? '' : String(sug);
    }
    ponerFinal();
    const placa = $('#placa').value, c = calc(), p = c.p, ok = !sinTurno && (!!p || sinGuion(placa).length >= 5);
    const credito = !!p && p.modo === 'credito';
    if (!credito) { if (ok) ui.modo = 'Contado'; else if (ui.modo === 'Crédito') ui.modo = null; }
    $('#placa').disabled = sinTurno;
    ver3(c.m);
    $('#paso1').classList.toggle('paso-bloq', sinTurno);
    $('#paso2').classList.toggle('paso-bloq', !ok);
    $('#paso3').classList.toggle('paso-bloq', !(ok && c.m > 0));
    $('#guardar').disabled = $('#guardar-imprimir').disabled = !(ok && c.m > 0);
    $('.paso__n', $('#paso1')).className = 'paso__n' + (ok ? ' ok' : '');
    $('.paso__n', $('#paso1')).textContent = ok ? '✓' : '1';
    $('#placa-limpiar').hidden = !placa;

    $('#placa-estado').innerHTML = p
      ? `<b>${esc(p.empresa)}${p.color ? ` <small>(${esc(p.color)})</small>` : ''}</b><span class="badge ${credito ? 'badge--cr' : 'badge--co'}">${credito ? 'Crédito' : 'Solo contado'}</span> <span class="badge badge--ok">Autorizada</span>`
      : ok ? '<span class="badge badge--mal">No autorizada · paga de contado</span>' : '';

    // Sugerencias: placas que coinciden, o las más usadas recientemente
    let sug = [];
    if (!p && !sinTurno) {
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
      ? `<div class="alerta">Este carro ya cargó ${repetidos.length} ${repetidos.length === 1 ? 'vez' : 'veces'} en el turno. Último: ${hora(ult.ts)} · ${ult.m3} m³ (${ult.modo}).</div>` : '';
    // Capacidad del tanque: solo informa; no cambia los m³ ni la lectura del medidor
    $('#placa-capacidad').innerHTML = sinTurno ? '' : window.LlenPlacas.tarjetaDespacho(placa, p);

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
    if (c.m > 100) av += `<div class="alerta">Son ${M.num(c.m)} m³. Revise que la cantidad esté bien.</div>`;
    $('#lectura-avisos').innerHTML = av;

    // Pago
    $$('[data-modo]').forEach((b) => {
      b.setAttribute('aria-pressed', String(ui.modo === b.dataset.modo));
      if (b.dataset.modo === 'Crédito') { b.disabled = !credito; b.title = credito ? '' : 'Esta placa no está autorizada para crédito'; }
    });
    $('#medios').hidden = ui.modo !== 'Contado';
    $$('[data-medio]').forEach((b) => b.setAttribute('aria-pressed', String(ui.medio === b.dataset.medio)));
    const tarifa = c.m ? Math.round(c.auto / c.m) : 0, pactado = precioDe(p?.empresa);
    // Con precio de empresa, el empleado vende a ese precio
    const puedeValor = esAdmin || !pactado || ui.valorOtro;
    $('#total').innerHTML = c.m > 0 && ui.modo ? `
      <div><small>${ui.valorOtro ? 'Valor escrito a mano' : `Valor (${c.m} m³ × ${plata(tarifa)})`}</small><b>${plata(c.val)}</b></div>
      <div style="text-align:right"><small>${ui.modo === 'Crédito' ? 'Va a crédito (por cobrar)' : 'Pagado ahora · ' + ui.medio}</small><br>
        ${puedeValor ? `<button type="button" class="enlace" data-valor-otro>${ui.valorOtro ? 'Usar el cálculo' : 'Otro valor'}</button>` : ''}</div>` : '';
    $('#valor-otro').hidden = !(ui.valorOtro && c.m > 0);
    $('#valor-botones').innerHTML = p && normEmp(p.empresa) !== 'particular' && (pactado || esAdmin) && c.m > 0
      ? `<span class="precio-emp">${pactado ? `Precio de ${esc(p.empresa)}: <b>${plata(pactado)}</b> por m³` : 'Se cobra con la tarifa general'}</span>${esAdmin ? `<button type="button" class="enlace" data-precio="${esc(p.empresa)}">Cambiar precio</button>` : ''}` : '';

    // Empresa: se llena sola con el nombre recordado o la empresa de la placa
    if (!ui.empTocado && document.activeElement !== $('#emp')) $('#emp').value = S.nombres[placa] || (p ? p.empresa : '');

    const pend = rechazados.length ? `<div class="alerta alerta--mal"><b>No se pudieron guardar ${rechazados.length} registro(s):</b> ${rechazados.map((x) => esc(x.que)).join('; ')}. Vuelva a anotarlos si hace falta. <button type="button" class="enlace" data-descartar-rech>Entendido</button></div>` : '';
    $('#editando').innerHTML = pend + (ui.editId ? '<div class="alerta alerta--info"><b>Corrigiendo un despacho.</b> <button type="button" class="enlace" data-cancelar-edicion>Cancelar</button></div>' : '') + ultimoHtml();
    $('#guardar span').textContent = ui.editId ? 'Guardar cambios' : 'Guardar despacho';
  };

  // Tras guardar: la remisión del último despacho, a la mano
  const ultimoHtml = () => {
    const d = !ui.editId && ui.ultimo && S.disp.find((x) => x.id === ui.ultimo);
    return d ? `<div class="alerta alerta--info ultimo"><span>Guardado: <b>${esc(d.placa)}</b> · ${d.m3} m³ · ${plata(d.valor)}</span><button type="button" class="btn btn--pet btn--chico" data-rem="${esc(d.id)}">${ic('impresora')}<span>Generar factura</span></button></div>` : '';
  };

  const limpiarFormulario = () => {
    ui.editId = null; ui.iniManual = false; ui.m3 = null; ui.valorOtro = false; ui.empTocado = false; ui.modo = null;
    ['#placa', '#m3', '#fin', '#valor', '#emp', '#vale'].forEach((s) => { $(s).value = ''; });
    $('#ini').value = '';
  };

  const guardarDespacho = () => {
    if (!S.turno) return avisar('Primero abra el turno.', 'mal');
    const placa = $('#placa').value, c = calc(), p = c.p;
    if (!(p || sinGuion(placa).length >= 5)) return avisar('Escriba la placa (mínimo 5 letras y números).', 'mal');
    if (!c.m && !esEntero(c.f)) return avisar('Escriba cuántos m³ lleva.', 'mal');
    if (!esEntero(c.i) || !esEntero(c.f)) return avisar('Las lecturas deben ser números enteros.', 'mal');
    if (Number(c.f) <= Number(c.i)) return avisar('La lectura final debe ser mayor que la inicial.', 'mal');
    if (!ui.modo) return avisar('Elija crédito o contado.', 'mal');
    if (!p && ui.modo === 'Crédito') return avisar('Placa no autorizada: el pago es de contado.', 'mal');
    if (ui.valorOtro && !esEntero($('#valor').value)) return avisar('Escriba el valor en números o use el cálculo.', 'mal');
    const viejo = ui.editId ? S.disp.find((d) => d.id === ui.editId) : null;
    const empTxt = $('#emp').value.trim(), empresa = p ? p.empresa : (empTxt || 'Particular');
    const ahora = new Date().toISOString();
    const d = {
      id: viejo ? viejo.id : nuevoId('D'), turno_id: viejo ? viejo.turnoId : S.turno.id,
      creado_en: viejo ? new Date(viejo.ts).toISOString() : ahora, fecha: viejo ? viejo.fecha : M.todayStr(),
      placa, empresa, conductor: empTxt || empresa, vale: $('#vale').value.trim(), autorizada: !!p,
      ini: Number(c.i), fin: Number(c.f), m3: c.m, modo: ui.modo, medio: ui.modo === 'Contado' ? ui.medio : null, valor: c.val,
      operador: viejo ? viejo.operador : yo.nombre, editado_por: viejo ? yo.nombre : null, actualizado_en: ahora,
    };
    const ops = [{ t: 'desp', nuevo: !viejo, d }];
    if (empTxt && empTxt !== 'Particular' && !(p && empTxt === p.empresa) && S.nombres[placa] !== empTxt) ops.push({ t: 'nombre', placa, nombre: empTxt });
    if (!S.turno.operador) ops.push({ t: 'turno', id: S.turno.id, cambios: { operador: yo.nombre } });
    if (ui.modo === 'Contado') localStorage.setItem('llen_medio', ui.medio);
    const editando = !!viejo;
    ui.ultimo = d.id;
    limpiarFormulario();
    encolar(...ops);
    avisar(editando ? 'Despacho corregido.' : `Despacho guardado: ${c.m} m³${navigator.onLine ? '' : ' (se sube cuando vuelva la señal)'}`, 'ok');
    if (editando) irA('turno'); else { window.scrollTo({ top: 0, behavior: 'smooth' }); }
    return d.id;
  };

  const editarDespacho = (id) => {
    const d = S.disp.find((x) => x.id === id); if (!d) return;
    if (d.turnoId !== S.turno?.id) return avisar('Ese despacho es de un turno cerrado: ya no se puede cambiar.', 'mal');
    ui.editId = id; ui.iniManual = true; ui.m3 = null; ui.empTocado = true; ui.modo = d.modo;
    if (d.modo === 'Contado') ui.medio = d.medio === 'Transferencia' ? 'Transferencia' : 'Efectivo';
    $('#placa').value = d.placa; $('#ini').value = d.ini; $('#fin').value = d.fin; $('#emp').value = d.ec; $('#vale').value = d.vale || '';
    const auto = valorCalculado(d.m3, placaDe(d.placa)); ui.valorOtro = d.valor !== auto; $('#valor').value = ui.valorOtro ? d.valor : '';
    irA('despacho');
  };
  const borrarDespacho = async (id) => {
    const d = S.disp.find((x) => x.id === id); if (!d) return;
    if (!(await preguntar('¿Eliminar este despacho?', `${d.placa} · ${d.m3} m³ · ${plata(d.valor)}\nSe elimina para todos los operadores.`, 'Eliminar'))) return;
    // Si todavía no había subido, basta con sacarlo de la cola
    const enCola = cola.findIndex((o) => o.t === 'desp' && o.nuevo && o.d.id === id);
    if (enCola >= 0) { cola = cola.filter((o) => !(o.t === 'desp' && o.d.id === id)); guardarCola(); construir(); pintar(); }
    else encolar({ t: 'despBorrar', id });
    if (ui.editId === id) limpiarFormulario();
    avisar('Despacho eliminado.');
  };

  const eventosDespacho = () => {
    const placa = $('#placa');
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
      const m = e.target.closest('[data-modo]'); if (m && !m.disabled) { ui.modo = m.dataset.modo; pintarDespacho(); return; }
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
      if (e.target.closest('[data-descartar-rech]')) { rechazados = []; guardarCola(); pintarDespacho(); }
    });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-nueva-placa]')) abrirPlaca(null, $('#placa').value); });
  };

  /* =========================================================
     2 · TURNO Y CIERRE
     ========================================================= */
  const kpi = (t, v, e, os = false) => `<div class="kpi${os ? ' kpi--os' : ''}"><small>${t}</small><b>${v}</b>${e ? `<em>${e}</em>` : ''}</div>`;
  const badgePago = (d) => d.modo === 'Crédito' ? '<span class="badge badge--cr">Crédito</span>'
    : d.medio === 'Transferencia' ? '<span class="badge badge--tr">Transf.</span>' : '<span class="badge badge--co">Efectivo</span>';
  const botonRem = (d) => `<button type="button" class="rem-btn" data-rem="${esc(d.id)}" aria-label="Generar factura de ${esc(d.placa)}">${ic('impresora')}<span>Generar factura</span></button>`;
  const filaDespacho = (d, acciones) => `
    <div class="fila"><span class="chapa">${esc(d.placa)}</span>
      <div class="fila__d"><b>${esc(d.ec || d.emp)}</b><small>${hora(d.ts)} · ${esc(d.operador)}${d.vale ? ' · ' + esc(d.vale) : ''}${d.pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div>
      <div class="fila__v"><b>${d.m3} m³</b>${badgePago(d)}</div>
      ${acciones ? `<div class="fila__acc">${botonRem(d)}<button type="button" data-editar="${esc(d.id)}" aria-label="Corregir">${ic('lapiz')}</button><button type="button" class="borrar" data-borrar="${esc(d.id)}" aria-label="Eliminar">${ic('basura')}</button></div>` : ''}
    </div>`;

  const cuadreHtml = (st) => {
    if (st.ti == null) return '';
    if (!st.hasEnd) return `<div class="cuadre cuadre--amb">${ic('alerta')}<div><b>Falta la lectura real del medidor</b><p>Escríbala al terminar para confirmar el cuadre y poder cerrar el turno.</p></div></div>`;
    const lineas = st.gap > 0 ? `<ul><li>${M.num(st.gap)} m³ son saltos entre carros (el medidor subió sin registrar).</li></ul>` : '';
    if (st.desc === 0) return `<div class="cuadre cuadre--ok">${ic('ok')}<div><b>Cuadra exacto · 0 m³</b><p>El medidor marcó ${M.num(st.dif)} m³ y se registraron ${M.num(st.reg)} m³.</p>${lineas}</div></div>`;
    return `<div class="cuadre cuadre--mal">${ic('mal')}<div><b>Descuadre de ${M.signed(st.desc)} m³</b><p>${esc(M.explainText(st))}</p>${lineas}</div></div>`;
  };

  const pintarTurno = () => {
    if (!S.turno) {
      $('#turno-kpis').innerHTML = ''; $('#cuadre').innerHTML = ''; $('#gastos').innerHTML = ''; $('#t-despachos').innerHTML = '<p class="vacio">No hay turno abierto.</p>'; $('#t-credito').innerHTML = '';
      $('#cerrar-turno').disabled = true; return;
    }
    $('#cerrar-turno').disabled = false;
    const st = M.stats(S, S.turno.id), nEmp = Object.keys(st.by).length;
    $('#turno-kpis').innerHTML =
      kpi('Agua despachada', `${M.num(st.reg)} m³`, `${st.count} despacho${st.count === 1 ? '' : 's'}`, true) +
      kpi('Recaudo contado', plata(st.total), `Efectivo ${M.num(st.ef)} · Transf. ${M.num(st.tr)}`) +
      kpi('A crédito', plata(st.crVal), `${nEmp} empresa${nEmp === 1 ? '' : 's'}`) +
      kpi('Gastos', plata(st.gas), `Efectivo en caja ${plata(st.efn)}`);
    const tIni = $('#t-ini'), tFin = $('#t-fin');
    if (document.activeElement !== tIni) tIni.value = S.turno.ini ?? '';
    if (document.activeElement !== tFin) tFin.value = S.turno.end ?? '';
    $('#cuadre').innerHTML = cuadreHtml(st);

    const gastos = S.gastos.filter((g) => g.turnoId === S.turno.id);
    $('#gastos').innerHTML = gastos.length ? gastos.map((g) => `
      <div class="fila"><div class="fila__d"><b>${esc(g.desc)}</b><small>${hora(g.ts)} · ${esc(g.operador)}${g.pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div>
        <div class="fila__v"><b>${plata(g.valor)}</b></div>
        <div class="fila__acc"><button type="button" class="borrar" data-borrar-gasto="${esc(g.id)}" aria-label="Eliminar gasto">${ic('basura')}</button></div></div>`).join('')
      : '<p class="vacio">Sin gastos en este turno.</p>';

    const q = sinGuion($('#t-buscar').value.toUpperCase());
    const ds = M.currentTurnDispatches(S, S.turno.id).slice().reverse()
      .filter((d) => !q || [d.placa, d.emp, d.ec, d.vale].some((x) => sinGuion(String(x || '').toUpperCase()).includes(q)));
    $('#t-despachos').innerHTML = ds.length ? ds.map((d) => filaDespacho(d, true)).join('') : `<p class="vacio">${q ? 'Nada coincide con la búsqueda.' : 'Aún no hay despachos en este turno.'}</p>`;

    const emps = Object.keys(st.by);
    $('#t-credito').innerHTML = emps.length ? emps.map((emp) => {
      const m3 = Object.values(st.by[emp]).reduce((a, b) => a + b, 0), val = Object.values(st.byVal[emp] || {}).reduce((a, b) => a + b, 0);
      return `<div class="fila"><div class="fila__d"><b>${esc(emp)}</b><small>${Object.keys(st.by[emp]).map(esc).join(' · ')}</small></div><div class="fila__v"><b>${plata(val)}</b><small>${M.num(m3)} m³</small></div></div>`;
    }).join('') : '<p class="vacio">Sin despachos a crédito en este turno.</p>';
  };

  const guardarLectura = (campo, el) => {
    if (!S.turno) return;
    const v = soloNum(el.value), val = v === '' ? null : Number(v);
    const actual = campo === 'ini' ? S.turno.ini : S.turno.end;
    if (val === (actual ?? null)) return;
    if (campo === 'fin' && val != null && S.turno.ini != null && val < S.turno.ini) { avisar('La lectura final no puede ser menor que la inicial del turno.', 'mal'); el.value = actual ?? ''; return; }
    encolar({ t: 'turno', id: S.turno.id, cambios: { [campo]: val } });
  };

  const cerrarTurno = async () => {
    if (!S.turno) return;
    const btn = $('#cerrar-turno');
    if (!navigator.onLine) return avisar('Para cerrar el turno necesita conexión.', 'mal');
    if (cola.length) { await vaciar(); if (cola.length) return avisar('Todavía hay cambios por subir. Espere la señal e intente de nuevo.', 'mal'); }
    const st = M.stats(S, S.turno.id);
    const necesitaFin = st.count > 0 || st.ti != null;
    if (necesitaFin && !st.hasEnd) { avisar('Falta la lectura final REAL del medidor.', 'mal'); $('#t-fin').focus(); return; }
    const texto = `Se guarda el cierre (${M.num(st.reg)} m³, descuadre ${M.signed(st.desc)} m³) y empieza un turno nuevo` +
      (st.hasEnd ? ` con la lectura ${M.num(st.last)}.` : '.') + '\nDespués ya no se pueden cambiar sus despachos ni gastos.';
    if (!(await preguntar('¿Cerrar el turno?', texto, 'Cerrar turno'))) return;
    const { disp, ...resumen } = st;
    resumen.operador = yo.nombre;
    resumen.gastosDetalle = S.gastos.filter((g) => g.turnoId === S.turno.id).map(({ desc, valor }) => ({ desc, valor }));
    ocupado(btn, true);
    const { error } = await sb.rpc('llen_cerrar_turno', { p_turno: S.turno.id, p_fin: st.hasEnd ? st.last : null, p_resumen: resumen, p_nuevo: nuevoId('T'), p_operador: yo.nombre });
    ocupado(btn, false);
    if (error) { avisar(/cerrado/.test(error.message) ? 'Ese turno ya lo cerró otra persona.' : /lectura/.test(error.message) ? error.message : 'No se pudo cerrar el turno. Intente de nuevo.', 'mal'); }
    else avisar('Turno cerrado. Ya empezó el turno nuevo.', 'ok');
    await cargar(true); ui.ultimo = null; construir(); pintar();
    if (!error && st.count && await preguntar('Turno cerrado', '¿Quiere hacer las facturas de las empresas?', 'Ver facturas')) { ui.facDia = null; irA('reportes'); }
  };

  const eventosTurno = () => {
    ['#t-ini', '#t-fin', '#g-valor'].forEach((s) => $(s).addEventListener('input', (e) => { e.target.value = soloNum(e.target.value); }));
    $('#t-ini').addEventListener('change', (e) => guardarLectura('ini', e.target));
    $('#t-fin').addEventListener('change', (e) => guardarLectura('fin', e.target));
    $('#t-buscar').addEventListener('input', pintarTurno);
    $('#form-gasto').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!S.turno) return avisar('Primero abra el turno.', 'mal');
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
      const enCola = cola.some((o) => o.t === 'gasto' && o.d.id === id);
      if (enCola) { cola = cola.filter((o) => !(o.t === 'gasto' && o.d.id === id)); guardarCola(); construir(); pintar(); }
      else encolar({ t: 'gastoBorrar', id });
    });
    $('#t-despachos').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-editar]'); if (ed) return editarDespacho(ed.dataset.editar);
      const bo = e.target.closest('[data-borrar]'); if (bo) borrarDespacho(bo.dataset.borrar);
    });
    $('#cerrar-turno').addEventListener('click', cerrarTurno);
  };

  /* =========================================================
     3 · CLIENTES (la pestaña está en placas.js)
     ========================================================= */
  const pintarPlacas = () => window.LlenPlacas.pintarVista();

  let placaEditando = null, fpModo = 'credito';
  const dlgPlaca = $('#dlg-placa'), formPlaca = $('#form-placa');
  const abrirPlaca = (placa, sugerida = '') => {
    const p = placa ? placaDe(placa) : null;
    placaEditando = p ? p.placa : null;
    $('#dp-t').textContent = p ? 'Editar vehículo' : 'Registrar vehículo';
    $('#fp-placa').value = p ? p.placa : M.normPlate(sugerida || ''); $('#fp-placa').readOnly = !!p;
    $('#fp-empresa').value = p ? (p.empresa === 'Particular' ? '' : p.empresa) : '';
    $('#fp-color').value = p?.color || ''; $('#fp-vol').value = p?.vol || ''; $('#fp-tarifa').value = p?.tarifaM3 || 7000;
    fpModo = p ? p.modo : 'credito';
    $$('[data-fp-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fpModo === fpModo)));
    $('#fp-borrar').hidden = !(p && esAdmin);
    window.LlenPlacas.bloqueEditor(p ? p.placa : null);
    ponerEstado(formPlaca, '');
    dlgPlaca.showModal();
    (p ? $('#fp-empresa') : $('#fp-placa')).focus();
  };
  const eventosPlacas = () => {
    window.LlenPlacas.iniciar({
      sb: () => sb, S: () => S, jefe: () => esAdmin, avisar, preguntar, normCliente, cargarClientes, abrirVehiculo: (placa) => abrirPlaca(placa),
      visible: () => vista === 'placas',
      // La capacidad a crédito vive en llen_placas; la de contado, en la lista que se guarda en memoria
      recargar: async (credito) => { if (await (credito ? cargar() : cargarClientes(true))) { construir(); pintarSinTocarFormulario(); window.LlenPlacas.alActualizar(); } },
    });
    dlgPlaca.addEventListener('click', (e) => {
      if (e.target === dlgPlaca || e.target.closest('[data-cerrar]')) return dlgPlaca.close();
      const m = e.target.closest('[data-fp-modo]');
      if (m) { fpModo = m.dataset.fpModo; $$('[data-fp-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b === m))); }
    });
    $('#fp-placa').addEventListener('input', (e) => { e.target.value = M.normPlate(e.target.value); });
    $('#fp-vol').addEventListener('input', (e) => { e.target.value = soloNum(e.target.value); });
    $('#fp-tarifa').addEventListener('input', (e) => { e.target.value = soloNum(e.target.value); });
    formPlaca.addEventListener('submit', (e) => {
      e.preventDefault();
      const placa = M.normPlate($('#fp-placa').value);
      if (sinGuion(placa).length < 5) return ponerEstado(formPlaca, 'Escriba la placa completa (ej. ABC-123).');
      if (!placaEditando && placaDe(placa)) return ponerEstado(formPlaca, 'Esa placa ya está registrada. Búsquela en la lista para editarla.');
      const vol = soloNum($('#fp-vol').value);
      if (vol && Number(vol) > 100) return ponerEstado(formPlaca, 'Los m³ habituales deben ser 100 o menos.');
      const tarifa = soloNum($('#fp-tarifa').value);
      encolar({ t: 'placa', d: { placa, empresa: $('#fp-empresa').value.trim() || 'Particular', color: $('#fp-color').value.trim(), vol: vol ? Number(vol) : null, modo: fpModo, tarifa_m3: tarifa ? Number(tarifa) : 7000 } });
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
     4 · REPORTES
     ========================================================= */
  const estadoDeTurno = (t) => ({ ...S, turno: { id: t.turnoId || t.id, fecha: t.fecha, ini: t.ini, end: t.last ?? t.end ?? null } });
  const descargarExcel = async (resuelto, btn) => {
    if (btn) ocupado(btn, true);
    try {
      await cargarScript(LIB_XLSX, 'XLSX').catch(() => null); // si no carga, reportes.js descarga un CSV
      const r = R.exportXlsx(resuelto, yo.nombre);
      avisar(r.fallback ? `Sin conexión para Excel: se descargó ${r.filename}` : `Descargado: ${r.filename}`, 'ok');
    } finally { if (btn) ocupado(btn, false); }
  };
  const enviarWhatsApp = async (texto) => {
    try { await navigator.clipboard.writeText(texto); } catch {}
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  };

  const pintarReportes = () => {
    const cont = $('#reportes');
    let h = '<div class="rep">';
    h += `<div class="seg seg--pet ancho" role="group" aria-label="Qué turno ver">
      <button type="button" data-rep-modo="turno" aria-pressed="${ui.repModo === 'turno'}">Turno de hoy</button>
      <button type="button" data-rep-modo="anteriores" aria-pressed="${ui.repModo === 'anteriores'}">Turnos anteriores</button></div>`;
    const fd = ui.facDia || M.todayStr(), gs = LlenComprobantes.agrupar(S.disp, fd, normEmp);
    h += `<div class="tarjeta ancho"><div class="fac-cab"><h2 style="font-size:17px">Facturas del día</h2><input type="date" id="fac-dia" class="campo" value="${fd}" max="${M.todayStr()}" aria-label="Día de las facturas"></div>
      <div class="lista">${gs.length ? gs.map((g) => `<div class="fila"><div class="fila__d"><b>${esc(g.nombre)}</b><small>${g.lista.length} viaje${g.lista.length === 1 ? '' : 's'} · ${M.num(g.m3)} m³${g.credito ? ` · debe ${plata(g.credito)}` : ' · pagado'}</small></div><div class="fila__v"><b>${plata(g.total)}</b></div>
        <div class="fila__acc"><button type="button" data-fac="${esc(g.clave)}" aria-label="Factura de ${esc(g.nombre)}">${ic('hoja')}</button></div></div>`).join('') : '<p class="vacio">No hay ventas ese día.</p>'}</div>
      ${gs.length ? `<details class="rem-dia"${ui.remDia === false ? '' : ' open'}><summary>Ventas del día, una por una</summary><div class="lista">${gs.flatMap((g) => g.lista).sort((a, b) => b.ts - a.ts).map((d) => `<div class="fila"><span class="chapa">${esc(d.placa)}</span><div class="fila__d"><b>${esc(d.ec || d.emp)}</b><small>${hora(d.ts)} · ${M.num(d.m3)} m³</small></div><div class="fila__acc">${botonRem(d)}</div></div>`).join('')}</div></details>` : ''}</div>`;
    if (ui.repModo === 'turno') {
      if (!S.turno) h += '<p class="vacio ancho">No hay turno abierto.</p>';
      else {
        const res = R.resolve(S, { type: 'turno' }), st = res.stats;
        h += `<div class="kpis ancho" style="grid-template-columns:1fr 1fr">${kpi('Agua despachada', `${M.num(st.reg)} m³`, `${st.count} despachos`)}${kpi('Efectivo en caja', plata(st.efn), 'después de gastos')}</div>`;
        h += `<div style="display:flex;flex-direction:column;gap:10px">
          <button type="button" class="accion" data-rep-wa="turno"><span class="accion__ic accion__ic--wa">${ic('wa')}</span><span class="accion__d"><b>Enviar resumen por WhatsApp</b><small>Se copia y se abre WhatsApp para elegir a quién</small></span><span class="accion__fl">›</span></button>
          <button type="button" class="accion" data-rep-xlsx="turno"><span class="accion__ic">${ic('hoja')}</span><span class="accion__d"><b>Excel del turno</b><small>Despachos, pagos, gastos y cuadre</small></span><span class="accion__fl">›</span></button></div>`;
        h += `<div><h2 class="t-sec" style="margin:0 2px 8px">Así se ve el resumen</h2><pre class="wa-prev">${esc(R.whatsapp(res))}</pre></div>`;
      }
    } else {
      const cs = S.cierres.slice(0, esAdmin ? 60 : 30);
      h += `<div class="tarjeta lista ancho">${cs.length ? cs.map((c) => {
        const r = c.resumen || {};
        return `<div class="fila"><div class="fila__d"><b>${esc(M.dateLabel(String(c.fecha)))}</b><small>${esc(c.operador)} · cerrado ${hora(c.cerradoEn)}${r.desc != null ? ' · descuadre ' + M.signed(r.desc) + ' m³' : ''}</small></div>
          <div class="fila__v"><b>${r.reg != null ? M.num(r.reg) + ' m³' : ''}</b><small>${r.total != null ? plata(r.total) : ''}</small></div>
          <div class="fila__acc"><button type="button" data-rep-wa-c="${esc(c.turnoId)}" aria-label="Resumen por WhatsApp">${ic('wa')}</button><button type="button" data-rep-xlsx-c="${esc(c.turnoId)}" aria-label="Descargar Excel">${ic('hoja')}</button></div></div>`;
      }).join('') : '<p class="vacio">Todavía no hay turnos cerrados.</p>'}</div>`;
    }
    if (esAdmin) {
      const hoy = M.todayStr();
      const empresas = [...new Set([...S.plates.map((p) => p.empresa), ...S.disp.map((d) => d.emp)])].filter(Boolean).sort((a, b) => a.localeCompare(b));
      h += `<div class="tarjeta"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
        <h2 style="font-size:17px;margin:0">Reportes en Excel</h2>
        <button type="button" class="enlace" id="btn-historico">+ Carga histórica</button></div>
        <div class="seg seg--tres" style="margin-top:12px" role="group" aria-label="Tipo de reporte">
          ${[['dia', 'Diario'], ['mes', 'Mensual'], ['rango', 'Por rango']].map(([k, n]) => `<button type="button" data-rep-tipo="${k}" aria-pressed="${ui.repTipo === k}">${n}</button>`).join('')}</div>
        <div class="filtros">
          ${ui.repTipo === 'dia' ? `<div><label for="r-dia">Día</label><input type="date" id="r-dia" class="campo" value="${hoy}" max="${hoy}"></div>` : ''}
          ${ui.repTipo === 'mes' ? `<div><label for="r-mes">Mes</label><input type="month" id="r-mes" class="campo" value="${hoy.slice(0, 7)}"></div>` : ''}
          ${ui.repTipo === 'rango' ? `<div class="dos"><div><label for="r-desde">Desde</label><input type="date" id="r-desde" class="campo" value="${hoy.slice(0, 8)}01"></div><div><label for="r-hasta">Hasta</label><input type="date" id="r-hasta" class="campo" value="${hoy}"></div></div>
            <div><label for="r-emp">Empresa (opcional)</label><select id="r-emp" class="campo"><option value="">Todas</option>${empresas.map((x) => `<option>${esc(x)}</option>`).join('')}</select></div>` : ''}
          <button type="button" class="btn btn--pet btn--bloque" data-rep-admin>${ic('hoja')}<span>Descargar Excel</span></button>
          <button type="button" class="btn btn--claro btn--bloque" data-rep-admin-wa>${ic('wa')}<span>Resumen por WhatsApp</span></button>
        </div></div>`;
      const t = S.tarifas;
      const conEmp = new Map(); empresas.forEach((x) => { const k = normEmp(x); if (k && k !== 'particular' && !conEmp.has(k)) conEmp.set(k, x); });
      h += `<div class="tarjeta"><h2 style="font-size:17px">Precio por empresa</h2><p style="margin:4px 0 8px;color:var(--tinta-suave);font-size:13.5px">Lo que paga cada empresa por m³. La que no tenga precio paga la tarifa general.</p>
        <div class="lista">${[...conEmp.values()].map((x) => { const v = precioDe(x); return `<div class="fila"><div class="fila__d"><b>${esc(x)}</b></div><div class="fila__v">${v ? `<b>${plata(v)}</b><small>por m³</small>` : '<small>Tarifa general</small>'}</div><div class="fila__acc"><button type="button" data-precio="${esc(x)}" aria-label="Cambiar el precio de ${esc(x)}">${ic('lapiz')}</button></div></div>`; }).join('') || '<p class="vacio">Aún no hay empresas.</p>'}</div></div>`;
      h += `<form class="tarjeta" id="form-tarifas" novalidate><h2 style="font-size:17px">Tarifas por m³</h2>
        <p style="margin:4px 0 12px;color:var(--tinta-suave);font-size:13.5px">El valor de cada despacho se calcula con esto. Cambiarlas no modifica despachos ya guardados.</p>
        <div class="dos"><div><label for="ta-menor">Menos de ${t.umbralM3} m³ (por m³)</label><input id="ta-menor" class="campo" inputmode="numeric" value="${t.tarifaMenor}"></div>
          <div><label for="ta-mayor">Desde ${t.umbralM3} m³ (por m³)</label><input id="ta-mayor" class="campo" inputmode="numeric" value="${t.tarifaMayor}"></div></div>
        <label for="ta-umbral" style="margin-top:10px">Cambia de tarifa a partir de (m³)</label><input id="ta-umbral" class="campo" inputmode="numeric" value="${t.umbralM3}">
        <button type="submit" class="btn btn--rojo btn--bloque" style="margin-top:14px">Guardar tarifas</button></form>`;
    } else {
      h += `<div class="candado ancho">${ic('candado')}<span>Los reportes del mes, el crédito acumulado de las empresas y los turnos de otros operadores los ven solo el administrador y el gerente del llenadero.</span></div>`;
    }
    cont.innerHTML = h + '</div>';
  };
  /* ---------- Carga histórica de ventas de días pasados (admin y gerente) ---------- */
  const diaAnterior = (f) => { const [y, m, d] = f.split('-').map(Number); const x = new Date(y, m - 1, d); x.setDate(x.getDate() - 1);
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const filaHistorico = () => `<tr>
    <td><input type="time" class="campo" data-c="hora" value="12:00"></td>
    <td><input class="campo chapa-campo" data-c="placa" maxlength="7" autocapitalize="characters" placeholder="Placa"></td>
    <td><input class="campo" data-c="empresa" maxlength="80" placeholder="Particular"></td>
    <td><input class="campo" inputmode="numeric" data-c="m3" placeholder="m³"></td>
    <td><input class="campo" inputmode="numeric" data-c="valor" placeholder="Valor"></td>
    <td><select class="campo" data-c="pago"><option value="Efectivo">Efectivo</option><option value="Transferencia">Transferencia</option><option value="Crédito">Crédito</option></select></td>
    <td><input class="campo" data-c="vale" maxlength="120" placeholder="Opcional"></td>
    <td><button type="button" class="enlace enlace--rojo" data-quitar aria-label="Quitar fila">✕</button></td></tr>`;
  const abrirHistorico = () => {
    if (!esAdmin) return;
    const d = $('#dlg-historico'), hoy = M.todayStr();
    $('#ch-fecha').value = diaAnterior(hoy); $('#ch-fecha').max = diaAnterior(hoy);
    $('#ch-filas').innerHTML = filaHistorico();
    $('.estado', d).textContent = '';
    d.showModal();
  };
  const eventosHistorico = () => {
    const d = $('#dlg-historico');
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-cerrar]')) return d.close();
      if (e.target.closest('#ch-agregar')) return $('#ch-filas').insertAdjacentHTML('beforeend', filaHistorico());
      const q = e.target.closest('[data-quitar]');
      if (q) { const tr = q.closest('tr'), cuerpo = $('#ch-filas'); if ($$('tr', cuerpo).length > 1) tr.remove(); }
    });
    $('#form-historico').addEventListener('submit', async (e) => {
      e.preventDefault();
      const est = $('.estado', d), btn = $('button[type=submit]', d), fecha = $('#ch-fecha').value, hoy = M.todayStr();
      if (!fecha || fecha >= hoy) { est.textContent = 'Elija una fecha anterior a hoy.'; return; }
      const filas = $$('tr', $('#ch-filas')).map((tr) => {
        const g = (c) => $(`[data-c="${c}"]`, tr).value.trim();
        return { hora: g('hora') || '12:00', placa: sinGuion(g('placa')).toUpperCase(), empresa: g('empresa') || 'Particular',
          m3: Number(g('m3')) || 0, valor: Number(g('valor')) || 0, modo: g('pago') === 'Crédito' ? 'Crédito' : 'Contado',
          medio: g('pago') === 'Transferencia' ? 'Transferencia' : 'Efectivo', vale: g('vale') };
      }).filter((f) => f.placa && f.m3 > 0);
      if (!filas.length) { est.textContent = 'Agregue al menos una fila con placa y m³.'; return; }
      if (!navigator.onLine) { est.textContent = 'Para cargar ventas históricas necesita conexión.'; return; }
      ocupado(btn, true); est.textContent = '';
      try {
        const { error } = await sb.rpc('llen_cargar_historico', { p_fecha: fecha, p_filas: filas });
        if (error) throw error;
        d.close();
        avisar(`${filas.length} venta(s) histórica(s) guardada(s) en el ${fecha}.`, 'ok');
        if (await cargar(true)) { construir(); pintar(); }
      } catch (err) {
        est.textContent = /permiso|denied|403/i.test(err.message || '') ? 'No tiene permiso para esto.' : 'No se pudo guardar. Revise los datos y su conexión.';
      } finally { ocupado(btn, false); }
    });
  };
  const filtroAdmin = () => ui.repTipo === 'dia' ? { type: 'dia', day: $('#r-dia')?.value }
    : ui.repTipo === 'mes' ? { type: 'mes', month: $('#r-mes')?.value }
    : { type: 'rango', from: $('#r-desde')?.value, to: $('#r-hasta')?.value, empresa: $('#r-emp')?.value || '' };
  // Reportes del jefe: si piden fechas fuera de la ventana cargada, se traen primero
  const inicioFiltro = (f) => f.type === 'dia' ? f.day : f.type === 'mes' ? (f.month ? f.month + '-01' : '') : f.from;
  const reporteAdmin = async (wa, btn) => {
    const f = filtroAdmin();
    if (btn) ocupado(btn, true);
    try { if (!(await asegurarDesde(inicioFiltro(f)))) return; }
    finally { if (btn) ocupado(btn, false); }
    return wa ? enviarWhatsApp(R.whatsapp(R.resolve(S, f))) : descargarExcel(R.resolve(S, f), btn);
  };
  const eventosReportes = () => {
    const cont = $('#reportes');
    cont.addEventListener('change', async (e) => { if (e.target.id === 'fac-dia') { ui.facDia = e.target.value || null; await asegurarDesde(ui.facDia); pintarReportes(); } });
    cont.addEventListener('click', (e) => {
      const b = (s) => e.target.closest(s);
      if (b('[data-rep-modo]')) { ui.repModo = b('[data-rep-modo]').dataset.repModo; return pintarReportes(); }
      if (b('[data-rep-tipo]')) { ui.repTipo = b('[data-rep-tipo]').dataset.repTipo; return pintarReportes(); }
      if (b('[data-rep-wa]')) return enviarWhatsApp(R.whatsapp(R.resolve(S, { type: 'turno' })));
      if (b('[data-rep-xlsx]')) return descargarExcel(R.resolve(S, { type: 'turno' }), b('[data-rep-xlsx]'));
      const c = b('[data-rep-wa-c]') || b('[data-rep-xlsx-c]');
      if (c) {
        const id = c.dataset.repWaC || c.dataset.repXlsxC, cierre = S.cierres.find((x) => x.turnoId === id);
        if (!cierre) return;
        const res = R.resolve(estadoDeTurno(cierre), { type: 'turno' });
        return c.dataset.repWaC ? enviarWhatsApp(R.whatsapp(res)) : descargarExcel(res, c);
      }
      if (b('#btn-historico')) return abrirHistorico();
      if (b('[data-rep-admin]') || b('[data-rep-admin-wa]')) return reporteAdmin(!!b('[data-rep-admin-wa]'), b('[data-rep-admin]'));
    });
    cont.addEventListener('toggle', (e) => { if (e.target.matches('.rem-dia') && e.target.isConnected) ui.remDia = e.target.open; }, true);
    cont.addEventListener('input', (e) => { if (e.target.id?.startsWith('ta-')) e.target.value = soloNum(e.target.value); });
    cont.addEventListener('submit', async (e) => {
      if (e.target.id !== 'form-tarifas') return;
      e.preventDefault();
      const menor = soloNum($('#ta-menor').value), mayor = soloNum($('#ta-mayor').value), umbral = soloNum($('#ta-umbral').value);
      if (!menor || !mayor || !umbral || Number(umbral) < 1) return avisar('Complete las tres casillas con números.', 'mal');
      if (!navigator.onLine) return avisar('Para cambiar las tarifas necesita conexión.', 'mal');
      const btn = $('button[type=submit]', e.target); ocupado(btn, true);
      const valor = { umbralM3: Number(umbral), tarifaMenor: Number(menor), tarifaMayor: Number(mayor) };
      const { error } = await sb.from('llen_config').upsert({ clave: 'tarifas', valor, actualizado_en: new Date().toISOString() });
      ocupado(btn, false);
      if (error) return avisar('No se pudieron guardar las tarifas.', 'mal');
      filas.config.tarifas = valor; construir(); pintar(); avisar('Tarifas guardadas.', 'ok');
    });
  };

  /* ---------- Precio por m³ de una empresa ---------- */
  let empPrecio = '';
  const dlgPrecio = $('#dlg-precio'), formPrecio = $('#form-precio');
  const notaPrecio = () => {
    const v = Number(soloNum($('#pe-precio').value));
    $('#pe-nota').textContent = v ? `Ejemplo: 18 m³ = ${plata(18 * v)}. No cambia las ventas ya guardadas.` : 'Vacío: paga la tarifa general.';
  };
  const abrirPrecio = (emp) => {
    empPrecio = emp;
    $('#pe-t').textContent = `Precio para ${emp}`;
    $('#pe-precio').value = precioDe(emp) ? M.num(precioDe(emp)) : '';
    ponerEstado(formPrecio, ''); notaPrecio(); dlgPrecio.showModal(); $('#pe-precio').select();
  };
  $('#pe-precio').addEventListener('input', (e) => { const v = soloNum(e.target.value).replace(/^0+/, '').slice(0, 7); e.target.value = v ? M.num(v) : ''; notaPrecio(); });
  dlgPrecio.addEventListener('click', (e) => { if (e.target === dlgPrecio || e.target.closest('[data-cerrar]')) dlgPrecio.close(); });
  formPrecio.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!navigator.onLine) return ponerEstado(formPrecio, 'Para cambiar el precio necesita conexión.');
    const btn = $('button[type=submit]', formPrecio), v = Number(soloNum($('#pe-precio').value)) || null, emp = empPrecio;
    if (btn.getAttribute('aria-busy')) return;
    ocupado(btn, true);
    try {
      // Se lee antes de guardar, por si otro jefe acaba de cambiar el de otra empresa
      const { data, error } = await sb.from('llen_config').select('valor').eq('clave', 'precios').maybeSingle();
      if (error) throw error;
      const valor = { ...(data?.valor || {}) };
      if (v) valor[normEmp(emp)] = { nombre: emp, precio: v }; else delete valor[normEmp(emp)];
      const r = await sb.from('llen_config').upsert({ clave: 'precios', valor, actualizado_en: new Date().toISOString() });
      if (r.error) throw r.error;
      filas.config.precios = valor; construir(); pintar(); dlgPrecio.close();
      avisar(v ? `${emp} paga ${plata(v)} por m³.` : `${emp} paga la tarifa general.`, 'ok');
    } catch (err) { console.warn('[Llenadero] precio:', err); ponerEstado(formPrecio, 'No se pudo guardar el precio. Intente de nuevo.'); }
    finally { ocupado(btn, false); }
  });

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
    const fd = ui.facDia || M.todayStr(), g = LlenComprobantes.agrupar(S.disp, fd, normEmp).find((x) => x.clave === k);
    if (!g || porSubir(g.lista)) return;
    abrirComprobante(g.nombre, [['Día', M.dateLabel(fd)], ['Viajes', String(g.lista.length)], ['Cantidad', `${M.num(g.m3)} m³`], ['Total', plata(g.total)], ...(g.credito ? [['Por pagar', plata(g.credito)]] : [])],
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
    const b = e.target.closest('[data-fac],[data-precio],[data-rem]'); if (!b) return;
    if (b.dataset.rem) LlenRemision.abrir(b.dataset.rem);
    else if (b.dataset.fac) compDia(b.dataset.fac); else if (esAdmin) abrirPrecio(b.dataset.precio);
  });

  // remision.js: el correo se busca por la empresa; en contado, primero el de la placa
  LlenRemision.iniciar({
    despacho: (id) => S.disp.find((x) => x.id === id), cargarClientes,
    correoDe: ({ empresa, placa, modo }) => {
      const x = modo === 'Contado' && S.contado.find((c) => c.activo && c.norm === LlenCapacidad.normPlaca(placa)), n = normCliente(empresa);
      return (x && x.correo) || (n && S.clientes.find((c) => c.norm === n)?.correo) || '';
    },
  });

  /* =========================================================
     5 · RESUMEN (administrador)
     ========================================================= */
  const pintarResumen = () => {
    const hoy = M.todayStr(), mes = hoy.slice(0, 7);
    const dAnt = new Date(); dAnt.setDate(1); dAnt.setMonth(dAnt.getMonth() - 1);
    const mesAnt = M.dateFromTs(dAnt.getTime()).slice(0, 7);
    const sHoy = M.statsFor(S.disp.filter((d) => d.fecha === hoy), S.gastos.filter((g) => g.fecha === hoy));
    const sMes = M.statsFor(S.disp.filter((d) => String(d.fecha).startsWith(mes)), []);
    const m3Ant = S.disp.filter((d) => String(d.fecha).startsWith(mesAnt)).reduce((a, d) => a + d.m3, 0);
    const nombreMesAnt = dAnt.toLocaleDateString('es-CO', { month: 'long' });
    const cambio = m3Ant ? Math.round(((sMes.reg - m3Ant) / m3Ant) * 100) : null;
    const empMes = Object.keys(sMes.by);

    // Últimos 14 días
    const dias = [];
    for (let k = 13; k >= 0; k--) { const d = new Date(); d.setDate(d.getDate() - k); dias.push(M.dateFromTs(d.getTime())); }
    const porDia = Object.fromEntries(dias.map((f) => [f, 0]));
    S.disp.forEach((d) => { if (d.fecha in porDia) porDia[d.fecha] += d.m3; });
    const max = Math.max(1, ...Object.values(porDia));

    const hoyLista = S.disp.filter((d) => d.fecha === hoy).slice().reverse();
    const st = S.turno ? M.stats(S, S.turno.id) : null;

    $('#resumen').innerHTML = `
      <div class="res-kpis">
        ${kpi('Agua hoy', `${M.num(sHoy.reg)} m³`, `${sHoy.count} despacho${sHoy.count === 1 ? '' : 's'}`, true)}
        ${kpi('Recaudo contado hoy', plata(sHoy.total), `Efectivo ${M.num(sHoy.ef)} · Transf. ${M.num(sHoy.tr)}`)}
        ${kpi('A crédito hoy', plata(sHoy.crVal), `${Object.keys(sHoy.by).length} empresas`)}
        ${kpi('Crédito del mes', plata(sMes.crVal), `${empMes.length} empresa${empMes.length === 1 ? '' : 's'}`)}
        ${kpi('Agua este mes', `${M.num(sMes.reg)} m³`, cambio == null ? `${sMes.count} despachos` : `${cambio >= 0 ? '+' : ''}${cambio} % que ${nombreMesAnt}`)}
      </div>
      <div class="res-cols">
        <div class="res-col">
          <div class="panel"><h2>m³ por día <small>últimos 14 días</small></h2>
            <div class="graf" role="img" aria-label="Metros cúbicos despachados por día en los últimos 14 días">
              ${dias.map((f) => `<div class="${f === hoy ? 'hoy' : ''}"><i style="height:${Math.round((porDia[f] / max) * 100)}%">${porDia[f] ? `<span>${porDia[f]}</span>` : ''}</i><small>${f === hoy ? 'Hoy' : Number(f.slice(8))}</small></div>`).join('')}
            </div></div>
          <div class="panel"><h2>Despachos de hoy <small>${hoyLista.length}</small></h2>
            ${hoyLista.length ? `<div class="tabla-env"><table class="tabla"><thead><tr><th>Hora</th><th>Placa</th><th>Empresa / conductor</th><th>Pago</th><th>Operador</th><th class="n">m³</th><th class="n">Valor</th><th></th></tr></thead><tbody>
              ${hoyLista.map((d) => `<tr><td>${hora(d.ts)}</td><td><span class="chapa">${esc(d.placa)}</span></td><td>${esc(d.ec || d.emp)}</td><td>${badgePago(d)}</td><td>${esc(d.operador)}</td><td class="n">${d.m3}</td><td class="n">${plata(d.valor)}</td><td>${botonRem(d)}</td></tr>`).join('')}
            </tbody></table></div>` : '<p class="vacio">Todavía no hay despachos hoy.</p>'}
          </div>
        </div>
        <div class="res-col">
          <div class="panel"><h2>Turno</h2>
            ${S.turno ? `<div class="turno-estado"><i></i><div><b>Abierto${S.turno.operador ? ' · ' + esc(S.turno.operador) : ''}</b><br><small>Desde ${hora(S.turno.abiertoEn)} · medidor ${M.num(M.suggestInitial(S) ?? 0)} · descuadre ${M.signed(st.desc)} m³${st.hasEnd ? '' : ' (aprox.)'}</small></div></div>
              <button type="button" class="btn btn--claro btn--bloque" style="margin-top:14px" data-tab="turno">Ver turno y cerrar</button>`
              : '<p class="vacio" style="text-align:left">No hay turno abierto.</p><button type="button" class="btn btn--claro btn--bloque" data-tab="despacho">Abrir turno</button>'}
          </div>
          <div class="panel"><h2>Crédito por empresa <small>este mes</small></h2>
            <div class="lista">${empMes.length ? empMes.map((emp) => ({ emp, val: Object.values(sMes.byVal[emp] || {}).reduce((a, b) => a + b, 0), n: Object.keys(sMes.by[emp]).length, c: S.disp.filter((d) => d.modo === 'Crédito' && d.emp === emp && String(d.fecha).startsWith(mes)).length }))
              .sort((a, b) => b.val - a.val).map((x) => `<div class="fila"><div class="fila__d"><b>${esc(x.emp)}</b><small>${x.n} placa${x.n === 1 ? '' : 's'} · ${x.c} despacho${x.c === 1 ? '' : 's'}</small></div><div class="fila__v"><b style="color:var(--cr)">${plata(x.val)}</b></div></div>`).join('')
              : '<p class="vacio">Sin despachos a crédito este mes.</p>'}</div>
          </div>
          <div class="panel"><h2>Reportes</h2>
            <button type="button" class="btn btn--pet btn--bloque" data-tab="reportes">${ic('hoja')}<span>Excel y WhatsApp</span></button></div>
        </div>
      </div>`;
  };
  $('#resumen').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });

  /* ---------- Arranque ---------- */
  Z.sesion({ etiqueta: 'Llenadero', app: 'llenadero', antesDeSalir: salir,
    alSalir: () => [clave('cola'), clave('cache'), clave('rechazados')].forEach((k) => localStorage.removeItem(k)),
    alEntrar: async (cliente, p, j) => { sb = cliente; yo = p; esAdmin = j; await iniciarApp(); } });
})();
