/* Servisol Group · Remisiones (salidas de los vehículos, kilometraje y remisión del cliente)
   - Entra con la misma cuenta de la página. Lo usan el administrador y quien tenga el
     puesto "remisiones" en Usuarios.
   - Los datos están en Supabase (tablas web.rem_*). Todo cambio pasa por funciones del servidor
     (supabase/17, 18, 72, 77, 78 y 79), que revisan el permiso. Ocultar botones aquí es solo comodidad.
   - Lo del conductor se guarda primero en el celular (js/remisiones/cola.js) y luego se envía. El número lo pone
     el servidor; mientras tanto se usa un código provisional (PROV-7F3A) sacado de su UUID.
   - El conductor solo ve tres pasos (iniciar día, remisión, terminar día) y sus remisiones recientes. Nunca ve plata.
   - Lo del jefe está aparte: vivo.js, asignar.js, ventas.js, documentos.js, reportes.js y ajustes.js. El comprobante de entrega, en evidencia.js. Las cuentas, en calculos.js. */
(() => {
  'use strict';
  const Z = window.Zona, R = window.RemReportes, C = window.RemCalculos, Q = window.RemCola, E = window.RemEvidencia;
  const TRANSPORTADOR = 'Servisol Group';
  const { $, $$, esc, soloNum, num, TZ, hoyStr, hora, cuando, plural, sinTildes, avisar, ocupado, mostrar, ponerEstado } = Z;
  const placaTxt = (p) => (/^[A-Z]{3}\d{3}$/.test(p) ? p.slice(0, 3) + '-' + p.slice(3) : p);
  const chapa = (p) => `<span class="chapa">${esc(placaTxt(p))}</span>`;
  // 40 · 7,5 · 1.200 (el punto de miles no es decimal)
  const cantidadDe = (v) => {
    let t = String(v ?? '').trim();
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
    t = t.replace(',', '.');
    return /^\d{1,7}(\.\d{1,2})?$/.test(t) && Number(t) > 0 ? Number(t) : null;
  };

  const IC = {
    vivo: '<circle cx="12" cy="12" r="2.5"/><path d="M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16"/>',
    imprimir: '<path d="M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z"/>',
    viaje: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    historial: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
    reportes: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    ajustes: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    asignar: '<path d="M9 4h6v3H9zM9 5H6v16h12V5h-3M9 14l2 2 4-4"/>',
    ventas: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
  };
  const ic = Z.iconos(IC);

  /* ---------- Estado ---------- */
  const VACIO = { vehiculos: [], clientes: [], servicios: [], siguiente: null, ajustes: {}, salidas: [], remisiones: [], enRuta: [], asignaciones: [], correcciones: [] };
  let sb = null, yo = null, jefe = false, admin = false, D = VACIO, vista = 'viaje', cargado = false;
  let paso = 'inicio', verRem = null, trabajo = null, comp = null; // pasos del conductor: inicio, nueva, remision, lista, volver
  const ajustes = () => C.conAjustes(D.ajustes);
  const claveCache = () => 'rem_cache_' + yo.id;

  /* ---------- Avisos, errores y ventanas ---------- */
  const ERRORES = {
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    REPETIDO: 'Ese registro ya existía. Intente de nuevo.',
    SIN_VEHICULO: 'Ese vehículo ya no está disponible. Elija otro.',
    FALTA_KM: 'Escriba el kilometraje.',
    KM_MENOR: 'El kilometraje al llegar no puede ser menor que al salir.',
    YA_TIENE_SALIDA: 'Usted ya tiene una salida abierta. Ciérrela primero.',
    CARRO_EN_TALLER: 'Ese vehículo está en mantenimiento. Elija otro.',
    AJUSTE_NO_VALIDO: 'Revise los números: hay uno que no se puede usar.',
    CARRO_OCUPADO: 'Ese vehículo tiene una salida abierta con otra persona. Pídale al gerente que la cierre.',
    SIN_SALIDA: 'Esa salida ya no existe. Actualice la lista.',
    SALIDA_CERRADA: 'Esa salida ya se cerró.',
    SALIDA_ABIERTA: 'Esa salida sigue abierta. Primero ciérrela.',
    FALTA_CLIENTE: 'Escriba el nombre del cliente.',
    FALTA_SERVICIO: 'Elija el servicio.',
    FALTA_CANTIDAD: 'Escriba la cantidad.',
    FALTA_NUMERO: 'Falta el número con el que empiezan las remisiones. El administrador lo escribe en Ajustes.',
    TIENE_REMISIONES: 'Esa salida tiene remisiones. Primero hay que anularlas.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    PLACA_NO_VALIDA: 'Esa placa no es válida: use de 3 a 9 letras y números.',
    YA_EXISTE: 'Ya hay uno con ese nombre.',
    NUMERO_NO_VALIDO: 'Escriba un número válido.',
    YA_FACTURADA: 'Esa remisión ya está facturada. Primero cambie su facturación.',
    ESTA_ANULADA: 'Esa remisión está anulada.',
    FALTA_FACTURA: 'Escriba el número de la factura.',
    FECHA_NO_VALIDA: 'La fecha no puede ser de un día que no ha llegado.',
    FALTA_MANTENIMIENTO: 'Escriba cada cuántos km se hace (de 100 a 500.000) y en qué km fue el último.',
    FALTA_QUIEN: 'Elija el conductor o el vehículo.',
    TRABAJO_CERRADO: 'Esa entrega ya se hizo o se canceló.',
    FALTA_FALLA: 'Marque qué tiene el carro.',
    CLIENTE_NO_ESTA: 'Ese cliente no está en la lista. Agréguelo en Ajustes.',
    FOTO_NO_SUBE: 'El servidor no recibió la foto.',
    VARIOS_CLIENTES: 'Escoja remisiones de un solo cliente.',
    FACTURA_DE_OTRO: 'Ese número de factura ya es de otro cliente.',
    FACTURA_COBRADA: 'Esa factura ya está pagada. Primero quite el pago.',
    ESTADO_NO_VALIDO: 'Elija el estado de la facturación.',
    PRECIO_NO_VALIDO: 'Escriba el valor.',
    FALTA_CATEGORIA: 'Elija qué fue el gasto.',
    SALIDA_DE_OTRO_CARRO: 'Esa salida es de otro vehículo.',
    FALTA_DUENO: 'Elija de quién es el documento.',
    FALTA_TIPO: 'Elija el documento. Si es otro, escriba cuál.',
    FALTA_VENCIMIENTO: 'Escriba cuándo vence. No puede ser antes de que se expidió.',
    ARCHIVO_GRANDE: 'El archivo pesa más de 5 MB.',
    FOTO_NO_VALIDA: 'Ese archivo no es una foto que se pueda leer.',
    PERIODO_NO_VALIDO: 'Elija un período de máximo 400 días.',
    NUMERO_USADO: 'Ese número es menor que el de una remisión ya hecha.',
  };
  const sinInstalar = Z.sinInstalar;
  const textoError = Z.errores(ERRORES, { etiqueta: 'Remisiones', instalar: 'Falta instalar Remisiones en Supabase (archivos 17, 18, 72, 77, 78 y 79).' });
  const rpc = (nombre, datos) => Z.rpc(sb, nombre, datos, 15000);
  const { abrir, pie } = Z.ventana(textoError);
  const pedirMotivo = (titulo, texto, boton, hacer) => abrir(`<h2 id="dlg-t">${titulo}</h2><p>${texto}</p>
    <label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off">${pie(boton)}`, async (f) => {
    const m = $('#x-motivo', f).value.trim();
    if (m.length < 3) throw new Error('FALTA_MOTIVO');
    await hacer(m);
  }, true);
  // Los kilómetros se ven con puntos: 84.210
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-miles]')) return;
    const v = soloNum(e.target.value).slice(0, 7);
    e.target.value = v ? num(v) : '';
  }, true);
  // Antes de guardar algo delicado se pregunta: el primer toque muestra qué va a pasar y el segundo lo hace
  const confirmado = (f, texto) => {
    if (f.dataset.ok === texto) return true;
    f.dataset.ok = texto; $('.estado', f).textContent = texto + ' Toque otra vez para confirmar.'; return false;
  };
  const numeroDe = (inp) => { const v = soloNum(inp.value); return v === '' ? null : Number(v); };

  /* ---------- Lo que falta por enviar (js/remisiones/cola.js) ---------- */
  const cola = Q.lista;
  let vencida = false; // la sesión se venció: hay que entrar otra vez, sin perder lo guardado
  const mandar = ({ t, d, tarde }) => {
    if (t === 'salir') return rpc('rem_salir', { p_id: d.id, p_placa: d.placa, p_servicio: d.servicio, p_km: d.km, p_hora: d.hora, p_sin_senal: !!tarde });
    if (t === 'cliente') return rpc('rem_cliente_nuevo', { p_nombre: d.nombre, p_direccion: d.direccion, p_ciudad: d.ciudad, p_telefono: d.telefono });
    if (t === 'volver') return rpc('rem_volver', { p_id: d.id, p_km: d.km, p_hora: d.hora, p_nota: d.nota || null, p_sin_senal: !!tarde });
    if (t === 'falla') return (async () => { if (d.foto) await E.subir(sb, `fallas/${d.id}/foto.jpg`, E.archivoDe(d.foto));
      return rpc('rem_preoperacional', { p_id: d.id, p_placa: d.placa, p_todo_bien: d.bien, p_fallas: d.fallas, p_nota: d.nota, p_grave: d.grave, p_salida: d.salida || null, p_hora: d.hora }); })();
    if (t === 'evidencia') return (async () => { for (const k of ['firma', 'foto']) if (d[k]) await E.subir(sb, `entregas/${d.remision}/${k}.jpg`, E.archivoDe(d[k]));
      return rpc('rem_evidencia', { p_id: d.remision, p_recibe: d.recibe, p_cedula: d.cedula, p_lat: d.gps?.lat ?? null, p_lng: d.gps?.lng ?? null, p_precision: d.gps?.precision ?? null, p_ubicacion_en: d.gps?.en ?? null }); })();
    if (t === 'correccion') return rpc('rem_pedir_correccion', { p_id: d.id, p_remision: d.remision, p_que: d.que, p_nota: d.nota });
    if (t === 'trabajo') return rpc('rem_trabajo', { p_id: d.trabajo, p_remision: d.remision || null });
    if (t === 'impresion') return rpc('rem_impresa', { p_id: d.remision, p_veces: d.veces });
    return rpc('rem_crear', { p_id: d.id, p_salida: d.salida, p_cliente: d.cliente, p_direccion: d.direccion, p_ciudad: d.ciudad,
      p_telefono: d.telefono, p_transportador: d.transportador, p_items: d.items, p_observaciones: d.observaciones, p_hora: d.hora, p_codigo: d.prov || null, p_salida_datos: d.datos || null });
  };
  const primero = (r, lista) => [r, ...lista.filter((x) => x.id !== r.id)];
  const aplicar = (op, r) => {
    if (op.t === 'cliente') { if (r) D = { ...D, clientes: primero(r, D.clientes) }; }
    else if (op.t === 'remision') D = { ...D, remisiones: primero(r, D.remisiones) };
    else if (op.t === 'impresion') D = { ...D, remisiones: D.remisiones.map((x) => (x.id === op.d.remision ? { ...x, impresiones_count: r } : x)) };
    else if (op.t === 'evidencia') D = { ...D, remisiones: D.remisiones.map((x) => (x.id === r.id ? r : x)) };
    else if (op.t === 'correccion') D = { ...D, correcciones: primero(r, D.correcciones) };
    else if (op.t === 'trabajo') D = { ...D, asignaciones: D.asignaciones.map((x) => (x.id === r.id ? r : x)) };
    else if (['salir', 'volver'].includes(op.t)) D = { ...D, salidas: primero(r, D.salidas), vehiculos: op.t === 'volver' ? D.vehiculos.map((v) => (v.placa === r.placa ? { ...v, km: r.km_final } : v)) : D.vehiculos };
    cambio++;
  };
  let enviando = null, cambio = 0;
  const enviar = () => {
    if (enviando) return enviando;
    enviando = Q.solo(async () => {
      let op = null, mando = false;
      await Q.releer(); // otra pestaña pudo haber enviado algo
      try {
        while ((op = Q.siguiente(cola()))) {
          let r;
          try { r = await mandar(op); }
          catch (e) {
            if (!Q.rechazo(e)) throw e; // sin red o sesión vencida: se intenta después
            // El servidor dijo que no. Se queda guardado y se sigue con lo que no dependa de esto.
            if (Q.menor(op)) await Q.quitar(op.k); else await Q.cambiar(op.k, { error: textoError(e) });
            continue;
          }
          // Si mientras se enviaba ya se mostró el código provisional, se manda otra vez con él (no se duplica)
          const ahora = cola().find((x) => x.k === op.k); if (ahora?.d.prov && !op.d.prov) continue;
          aplicar(op, r); await Q.quitar(op.k); mando = true; vencida = false;
        }
      } catch (e) {
        if (Q.sesionVencida(e) && navigator.onLine) vencida = true;
        // Lo que no salió en el momento ya no se puede rechazar por un choque
        for (const x of [...cola()]) if (!x.tarde) await Q.cambiar(x.k, { tarde: true });
      }
      estadoRed();
      if (mando) { pintar(); cargar(); }
    }).finally(() => { enviando = null; });
    return enviando;
  };
  /* Guarda en el celular y trata de enviar. Si el servidor lo rechaza en el momento, se avisa en el formulario y no queda nada a medias. */
  // anexos: lo que va pegado (firma, trabajo asignado). Se guarda antes de enviar, por si se cierra la app.
  const guardar = async (t, d, anexos = []) => {
    if (enviando) await enviando;
    if (t === 'remision' && !navigator.onLine) d.prov = C.codigoProvisional(d.id);
    const op = await Q.poner(t, d, !navigator.onLine || cola().length > 0), esta = () => cola().find((x) => x.k === op.k), van = [];
    for (const [a, b] of anexos) van.push(await Q.poner(a, b, true));
    await enviar();
    const x = esta();
    if (x?.error && !x.tarde) { for (const o of [...van, x]) await Q.quitar(o.k); estadoRed(); throw Object.assign(new Error('RECHAZO'), { texto: x.error }); }
    await ponerProvisional(); pintar(); estadoRed();
    return !esta(); // true: ya quedó en el servidor
  };
  // Toda remisión que se quedó en el celular lleva su código provisional
  const ponerProvisional = async () => { for (const x of cola().filter((o) => o.t === 'remision' && !o.d.prov)) await Q.cambiar(x.k, { d: { ...x.d, prov: C.codigoProvisional(x.d.id) } }); };
  const reintentar = async () => { for (const x of cola().filter((o) => o.error)) await Q.cambiar(x.k, { error: null, tarde: true }); return ponerse(); };
  // Solo una salida que quedó vacía. Las entregas no se pueden borrar desde aquí.
  const descartar = (k) => {
    const op = cola().find((x) => x.k === k); if (!op || !Q.puedeDescartar(op, cola())) return;
    abrir(`<h2 id="dlg-t">¿Quitar esta salida?</h2><p>No tiene entregas. Se quita de este celular para que pueda iniciar otra vez.</p>${pie('Quitar')}`, async () => {
      if (!Q.puedeDescartar(op, cola())) return;
      // La revisión del carro sí se envía: puede traer una falla
      for (const x of cola().filter((o) => o.k === k || o.d.salida === op.d.id || o.d.id === op.d.id)) if (x.t === 'falla') await Q.cambiar(x.k, { d: { ...x.d, salida: null } }); else await Q.quitar(x.k);
      pintar(); estadoRed();
    }, true);
  };

  /* Lo del servidor más lo que todavía no se envía */
  const mio = () => {
    let salida = D.salidas.find((s) => s.estado === 'abierta') || null;
    let salidas = D.salidas.filter((s) => s.estado !== 'abierta'), rems = [...D.remisiones];
    const km = Object.fromEntries(D.vehiculos.map((v) => [v.placa, v.km])), ocupados = new Set(D.enRuta);
    for (const { t, d } of cola()) {
      if (t === 'salir') { if (salida?.id !== d.id) salida = { id: d.id, placa: d.placa, servicio: d.servicio, km_inicial: d.km, salio_en: d.hora, estado: 'abierta', pend: true }; ocupados.delete(d.placa); }
      else if (t === 'volver') {
        if (salida?.id === d.id) { salidas = [{ ...salida, km_final: d.km, volvio_en: d.hora, estado: 'cerrada', pend: true }, ...salidas]; km[salida.placa] = d.km; ocupados.delete(salida.placa); salida = null; }
      } else if (t === 'remision' && !rems.some((r) => r.id === d.id)) {
        const s = [salida, ...salidas].find((x) => x?.id === d.salida);
        rems = [{ ...d, salida_id: d.salida, entregado_en: d.hora, salio_en: s?.salio_en, placa: s?.placa || '', conductor_nombre: yo.nombre, codigo_provisional: d.prov, estado: 'vigente', pend: true }, ...rems];
      }
    }
    const correcciones = [...D.correcciones], hechos = new Set(); let asignaciones = D.asignaciones;
    for (const { t, d } of cola()) {
      if (t === 'evidencia') rems = rems.map((x) => (x.id !== d.remision ? x : { ...x, recibe_nombre: x.recibe_nombre || d.recibe, recibe_cedula: x.recibe_cedula || d.cedula, firma: d.firma, foto: d.foto }));
      if (t === 'correccion') correcciones.unshift({ id: d.id, remision_id: d.remision, nota: d.nota, estado: 'pendiente', pend: true });
      if (t === 'trabajo') { if (d.remision) hechos.add(d.trabajo); else asignaciones = asignaciones.map((a) => (a.id === d.trabajo ? { ...a, estado: 'en_curso' } : a)); }
    }
    // Los suyos y los del carro que lleva (el jefe los recibe todos)
    const trabajos = asignaciones.filter((a) => ['pendiente', 'en_curso'].includes(a.estado) && !hechos.has(a.id) && (a.conductor === yo.id || (!a.conductor && salida && a.placa === salida.placa)))
      .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.prioridad < b.prioridad ? -1 : a.prioridad > b.prioridad ? 1 : 0));
    return { salida, salidas, rems, km, ocupados, correcciones, trabajos };
  };

  /* ---------- Datos ---------- */
  const leer = (q) => q.then(({ data, error }) => { if (error) throw error; return data; });
  const todas = async (hacer) => {
    let out = [];
    for (let desde = 0; ; desde += 1000) {
      const data = await leer(hacer().range(desde, desde + 999));
      out = out.concat(data);
      if (data.length < 1000) return out;
    }
  };
  let pidiendo = null;
  const cargar = () => {
    if (pidiendo) return pidiendo;
    pidiendo = (async () => {
      try {
        let antes;
        do {
          antes = cambio;
          const [vehiculos, clientes, servicios, config, salidas, remisiones, enRuta, asignaciones, correcciones] = await Promise.all([
            todas(() => sb.from('rem_vehiculos').select('*').order('placa')),
            rpc('rem_clientes_lista'), // al conductor le llega sin teléfonos
            todas(() => sb.from('rem_servicios').select('*').order('nombre')),
            leer(sb.from('rem_config').select('*').maybeSingle()),
            leer(sb.from('rem_salidas').select('*').eq('conductor', yo.id).order('salio_en', { ascending: false }).limit(15)),
            leer(sb.from('rem_remisiones').select('*').eq('conductor', yo.id).order('entregado_en', { ascending: false }).limit(60)),
            rpc('rem_en_ruta'),
            leer(sb.from('rem_asignaciones').select('*').in('estado', ['pendiente', 'en_curso']).order('fecha').limit(100)),
            leer(sb.from('rem_solicitudes_correccion').select('*').eq('conductor', yo.id).order('creada_en', { ascending: false }).limit(60)),
          ]);
          if (antes === cambio) D = { vehiculos, clientes, servicios, siguiente: config?.siguiente ?? null, ajustes: config?.ajustes || {}, salidas, remisiones, enRuta: enRuta || [], asignaciones, correcciones };
        } while (antes !== cambio); // se guardó algo mientras se leía: se vuelve a leer
        cargado = true; vencida = false; fallo('');
        try { localStorage.setItem(claveCache(), JSON.stringify(D)); } catch {}
        return true;
      } catch (e) {
        if (sinInstalar(e)) fallo(textoError(e));
        else if (Q.sesionVencida(e)) { vencida = navigator.onLine; }
        else if (navigator.onLine) fallo('No se pudo actualizar. Lo que ve puede estar atrasado.');
        return false;
      } finally { pidiendo = null; estadoRed(); pintar(); }
    })();
    return pidiendo;
  };
  const fallo = (t) => { const f = $('#falla'); f.textContent = t; f.hidden = !t; };
  const estadoRed = () => {
    const b = $('#red'), n = Q.cuantas(cola()), sin = !navigator.onLine;
    b.dataset.estado = sin ? 'sin' : n ? 'pendiente' : 'ok';
    $('span', b).textContent = n ? `${n} por enviar` : sin ? 'Sin señal' : 'En línea';
    b.title = 'Toque para actualizar';
    const s = $('#sesion'); s.hidden = !vencida; // se entra otra vez sin perder lo guardado
  };
  const ponerse = async () => { await enviar(); return cargar(); };
  window.addEventListener('online', () => { if (yo) reintentar(); });
  window.addEventListener('offline', () => { if (yo) estadoRed(); });

  /* ---------- Arranque de la app ---------- */
  const iniciarApp = async () => {
    try { const c = JSON.parse(localStorage.getItem(claveCache())); if (c?.salidas && c?.remisiones) { D = { ...VACIO, ...c }; cargado = true; } } catch {}
    await Q.abrir(yo.id); await ponerProvisional();
    mostrar('app'); armar(); estadoRed(); irA(jefe ? 'vivo' : 'viaje');
    await reintentar();
    setInterval(() => { if (!document.hidden && navigator.onLine) alDia(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) alDia(); });
    abrirDelQr();
  };
  // Cada 30 segundos y al volver a la pestaña: lo propio y, si es jefe, lo de TODOS
  const alDia = () => Promise.all([ponerse(), jefe && cargarVivo(), jefe && vista === 'ventas' && !document.activeElement?.closest('#ventas input') && ven.cargar(), jefe && vista === 'reportes' && !document.activeElement?.closest('#reportes select, #reportes input') && rep.cargar()]);
  // El QR del tiquete abre esa remisión
  const abrirDelQr = async () => {
    const id = new URLSearchParams(location.search).get('v'); if (!/^[0-9a-f-]{36}$/i.test(id || '')) return;
    history.replaceState(null, '', location.pathname);
    try { const r = mio().rems.find((x) => x.id === id) || await leer(sb.from('rem_remisiones').select('*').eq('id', id).maybeSingle()); if (r) verRemision(r); else avisar('Esa remisión no está guardada o no es suya.', 'mal'); }
    catch { avisar('No se pudo buscar la remisión. Revise la señal.', 'mal'); }
  };
  const armar = () => {
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente' : 'Conductor');
    Z.pestanas(jefe ? [['vivo', 'En vivo'], ['asignar', 'Asignar'], ['historial', 'Historial'], ['ventas', 'Ventas'], ['reportes', 'Reportes'], ['ajustes', 'Ajustes']] : [['viaje', 'Mi día'], ['historial', 'Mis remisiones']], ic);
    if (jefe) Z.barraAdmin(yo, 'remisiones');
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { if ((await Promise.all([reintentar(), jefe && cargarVivo()]))[0]) avisar('Lista actualizada.'); else avisar('No se pudo actualizar.', 'mal'); });
    Z.menuCuenta();
    $('#titulo-sub').textContent = Z.hoyLargo();
    eventosViaje(); eventosHistorial(); if (jefe) eventosJefe();
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    if (v === 'historial' && jefe) cargarHistorial();
    if (v === 'reportes') rep.cargar(); if (v === 'ventas') ven.cargar();
    if (jefe) cargarVivo();
    pintar(); window.scrollTo(0, 0);
  };
  const pintar = () => {
    if (!yo) return;
    if (vista === 'viaje') pintarViaje(); else if (vista === 'ajustes') aju.pintar(); else if (vista === 'vivo') vivo.pintar(); else if (vista === 'asignar') asig.pintar(); else if (vista === 'ventas') ven.pintar(); else if (vista === 'historial' && !jefe) pintarRecientes();
  };

  /* =========================================================
     1 · MI DÍA: iniciar, entregar, terminar
     ========================================================= */
  const irPaso = (p, a = null) => { paso = p; trabajo = a; pintarViaje(true); window.scrollTo(0, 0); };
  const htmlTrabada = () => cola().filter((x) => x.error).map((x) => `<div class="alerta alerta--mal"><b>${{ salir: 'El servidor no recibió la salida.', falla: 'La revisión del carro no se ha podido enviar.', evidencia: 'La firma o la foto no se ha podido enviar.', correccion: 'El pedido de corrección no se ha podido enviar.', remision: `La remisión de ${esc(x.d.cliente)} no se ha podido enviar.` }[x.t] || 'Algo no se ha podido enviar.'}</b> ${esc(x.error)}
    ${Q.puedeDescartar(x, cola()) ? '' : 'Sigue guardada en este celular y no se pierde. Avísele a su jefe.'}
    <div class="acc"><button type="button" class="btn btn--claro btn--chico" data-reintentar>Intentar de nuevo</button>${Q.puedeDescartar(x, cola()) ? `<button type="button" class="enlace" data-descartar="${x.k}">Quitar salida vacía</button>` : ''}</div></div>`).join('');
  const resumenItems = (r) => r.items.map((i) => `${num(i.cantidad)} ${i.unidad}`).join(' + ');
  // Lo que ve el conductor: Enviada, Pendiente señal, Corrección pedida o Anulada
  const correccionDe = (r) => mio().correcciones.find((c) => c.remision_id === r.id);
  const etiqueta = (r) => { const c = correccionDe(r); return r.estado === 'anulada' ? ['Anulada', 'mal'] : r.pend ? ['Pendiente señal', 'co'] : c?.estado === 'pendiente' ? ['Corrección pedida', 'tr'] : ['Enviada', 'ok']; };
  const filaMia = (r) => { const [t, c] = etiqueta(r); return `<button type="button" class="fila fila--btn${r.estado === 'anulada' ? ' anulada' : ''}" data-rem="${esc(r.id)}"><span class="fila__d"><b>${esc(r.cliente)}</b><small>${r.numero ? 'No. ' + r.numero : esc(r.codigo_provisional || '')} · ${esc(cuando(r.entregado_en))}</small></span>
    <span class="fila__v"><b>${esc(resumenItems(r))}</b><span class="badge badge--${c}">${t}</span></span></button>`; };
  const filaRem = (r) => `<button type="button" class="fila fila--btn${r.estado === 'anulada' ? ' anulada' : ''}" data-rem="${esc(r.id)}">
    <span class="fila__d"><b>${esc(r.cliente)}</b><small>${r.numero ? 'No. ' + r.numero : `<span class="pendiente">${esc(r.codigo_provisional || '')} · por enviar</span>`}${r.numero && r.codigo_provisional ? ' · ' + esc(r.codigo_provisional) : ''} · ${esc(cuando(r.entregado_en))}</small></span>
    <span class="fila__v"><b>${esc(resumenItems(r))}</b>${r.estado === 'anulada' ? '<span class="badge badge--mal">Anulada</span>' : ''}</span></button>`;

  const pintarViaje = (forzar = false) => {
    const caja = $('#viaje');
    // Mientras se llena un formulario no se vuelve a dibujar, para no borrar lo escrito
    if (!forzar && ['nueva', 'remision', 'volver'].includes(paso) && caja.dataset.paso === paso) return;
    const m = mio();
    if (['remision', 'volver'].includes(paso) && !m.salida) paso = 'inicio';
    if (paso === 'nueva' && m.salida) paso = 'inicio';
    const actual = m.rems.find((r) => r.id === verRem);
    // La remisión lista ya está en pantalla con su número: no hay nada nuevo que dibujar
    const marca = paso === 'lista' && actual?.numero ? `lista-${verRem}-${actual.estado}` : paso;
    if (!forzar && marca !== paso && caja.dataset.paso === marca) return;
    caja.dataset.paso = marca;
    caja.innerHTML = { inicio: htmlInicio, nueva: htmlNueva, remision: htmlRemision, lista: htmlLista, volver: htmlVolver }[paso](m);
    if (paso === 'lista') prepararEnvio(actual, caja);
    if (paso === 'nueva') fotoFalla = E.foto($('#n-rev [data-foto]'));
    if (paso === 'remision') {
      comp = E.montar($('#comp')); const a = trabajo;
      ponerItem(a?.servicio || m.rems.find((r) => r.salida_id === m.salida.id)?.items[0]?.servicio);
      if (a) { // la remisión sale llena con lo que asignó el jefe; el conductor confirma la cantidad
        const c = clientes().find((x) => mismo(x.nombre, a.cliente)); $('#c-sel').value = c ? 'c:' + c.nombre : 'nuevo'; llenarCliente();
        if (!c) $('#c-nom').value = a.cliente; if (a.direccion) $('#c-dir').value = a.direccion; if (a.ciudad) $('#c-ciu').value = a.ciudad;
        if (a.cantidad) $('[data-cant]', caja).value = num(a.cantidad);
      } else llenarCliente();
    }
  };
  const cab = (t) => `<div class="cab-paso"><h2>${t}</h2><button type="button" class="enlace" data-paso="inicio">Cancelar</button></div>`;

  const paraCuando = (f) => { const n = C.entreDias(hoyStr(), f); return n <= 0 ? '' : n === 1 ? 'Mañana' : f.split('-').reverse().join('/'); };
  const htmlTrabajos = (m) => !m.trabajos.length ? '' : `<h2 class="t-sec">Entregas asignadas</h2>${m.trabajos.map((a) => `<article class="tarjeta trabajo"><div class="trabajo__c"><b>${esc(a.cliente)}</b>${a.prioridad === 'alta' ? '<span class="badge badge--mal">Urgente</span>' : ''}${paraCuando(a.fecha) ? `<span class="badge">${paraCuando(a.fecha)}</span>` : ''}</div>
      <p>${esc([a.cantidad ? `${num(a.cantidad)} ${a.unidad}` : '', a.servicio].filter(Boolean).join(' · '))}</p>${a.direccion || a.ciudad ? `<p>${esc([a.direccion, a.ciudad].filter(Boolean).join(', '))}</p>` : ''}${a.nota ? `<p class="nota">${esc(a.nota)}</p>` : ''}
      ${a.telefono ? `<a class="btn btn--claro btn--bloque" href="tel:${esc(a.telefono.replace(/[^0-9+]/g, ''))}">Llamar al cliente: ${esc(a.telefono)}</a>` : ''}${m.salida ? `<button type="button" class="btn btn--pet btn--bloque btn--alto" data-trabajo="${esc(a.id)}">Entregar</button>` : ''}</article>`).join('')}${m.salida ? '' : '<p class="nota nota--0">Inicie el día para entregarlas.</p>'}`;
  const htmlInicio = (m) => {
    if (!cargado) return '<p class="vacio">Cargando…</p>';
    const s = m.salida;
    if (s) {
      const rs = m.rems.filter((r) => r.salida_id === s.id);
      return `${htmlTrabada()}
        <div class="tarjeta ruta"><div><small>Salió ${esc(cuando(s.salio_en))}</small><b>${num(s.km_inicial)} km</b><small>Kilometraje al salir</small></div>${chapa(s.placa)}</div>
        ${htmlTrabajos(m)}
        <h2 class="t-sec">Remisiones de hoy</h2>
        <div class="tarjeta lista">${rs.map(filaMia).join('') || '<p class="vacio">Todavía no hay remisiones.</p>'}</div>
        <div class="acc"><button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="remision">${ic('mas')}<span>Nueva remisión</span></button>
        <button type="button" class="btn btn--claro btn--bloque btn--alto" data-paso="volver">Terminar día</button>
        ${!rs.some((r) => r.estado === 'vigente') && !s.pend ? '<button type="button" class="enlace" data-anular-mia>Me equivoqué de carro: anular</button>' : ''}</div>`;
    }
    const activos = D.vehiculos.filter((v) => v.activo).length;
    const falta = [!activos && 'agregar los vehículos', D.siguiente == null && 'escribir el último número del talonario'].filter(Boolean);
    return `${htmlTrabada()}
      <h2 class="t-grande">Hola, ${esc(yo.nombre.trim().split(' ')[0])}</h2>
      ${falta.length ? `<div class="alerta">${jefe ? 'Antes de empezar falta:' : 'Remisiones todavía no está lista. Al administrador le falta:'}<ul class="pasos-falta">${falta.map((x) => `<li>${x}</li>`).join('')}</ul>${jefe ? '<div class="acc"><button type="button" class="btn btn--pet btn--chico" data-tab="ajustes">Ir a Ajustes</button></div>' : ''}</div>` : ''}
      <div class="tarjeta pila"><div><b>Todavía no ha iniciado</b><p class="nota nota--0">Hágalo antes de salir de la base.</p></div>
        <button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="nueva"${activos ? '' : ' disabled'}>${ic('viaje')}<span>Iniciar día</span></button></div>${htmlTrabajos(m)}`;
  };

  /* --- Cliente: se elige de la lista o se escribe uno nuevo. Sus datos se llenan solos. --- */
  const mismo = (a, b) => sinTildes(a).trim() === sinTildes(b).trim();
  const clientes = () => {
    const l = D.clientes.filter((c) => c.activo), extra = cola().filter((o) => o.t === 'cliente').map((o) => o.d);
    for (const c of extra) if (!D.clientes.some((x) => mismo(x.nombre, c.nombre)) && !l.some((x) => mismo(x.nombre, c.nombre))) l.push(c);
    return l.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  };
  // El teléfono de un cliente conocido no se le muestra al conductor; va en la remisión sin que tenga que verlo
  const cajaCliente = () => `<div class="tarjeta" data-cliente><label for="c-sel">Cliente</label><select id="c-sel" class="campo">
      <option value="">Elija el cliente</option><option value="nuevo">+ Cliente nuevo</option>
      ${clientes().map((c) => `<option value="${esc('c:' + c.nombre)}">${esc(c.nombre)}</option>`).join('')}</select>
    <div data-datos hidden>
      <div data-nombre><label for="c-nom">Nombre del cliente</label><input id="c-nom" class="campo" autocomplete="off" maxlength="80"></div>
      <label for="c-dir">Dirección del cliente</label><input id="c-dir" class="campo" autocomplete="off" maxlength="120">
      <div class="dos dos--txt" data-ciu-tel><div><label for="c-ciu">Ciudad</label><input id="c-ciu" class="campo" autocomplete="off" maxlength="60"></div>
      <div data-tel><label for="c-tel">Teléfono</label><input id="c-tel" class="campo" type="tel" autocomplete="off" maxlength="40"></div></div>
    </div></div>`;
  const llenarCliente = () => {
    const v = $('#c-sel').value, c = v.startsWith('c:') ? clientes().find((x) => x.nombre === v.slice(2)) : null;
    $('[data-datos]').hidden = !v; $('[data-nombre]').hidden = v !== 'nuevo';
    $('[data-tel]').hidden = !jefe && v !== 'nuevo'; $('[data-ciu-tel]').classList.toggle('dos', !$('[data-tel]').hidden);
    $('#c-nom').value = c?.nombre || ''; $('#c-dir').value = c?.direccion || ''; $('#c-ciu').value = c ? c.ciudad : 'Cartagena'; $('#c-tel').value = c?.telefono || '';
    comp.usar(E.politica(D.ajustes, c)); if (v === 'nuevo') $('#c-nom').focus();
  };
  // Lo escrito: null si no se ha elegido; { falta } si está incompleto
  const leerCliente = () => {
    const v = $('#c-sel').value; if (!v) return null;
    const t = (id) => $(id).value.trim(), escrito = t('#c-nom');
    if (escrito.length < 2) return { falta: 'Escriba el nombre del cliente.', campo: $('#c-nom') };
    if (v === 'nuevo' && !t('#c-dir')) return { falta: 'Escriba la dirección del cliente.', campo: $('#c-dir') };
    // Si escriben como nuevo uno que ya está, se usa el de la lista para no repetirlo
    const ya = D.clientes.find((c) => mismo(c.nombre, escrito));
    return { nombre: ya?.nombre || escrito, direccion: t('#c-dir'), ciudad: t('#c-ciu'), telefono: t('#c-tel') };
  };
  // Nuevo, o conocido al que le faltaba algún dato: queda registrado
  const registrarCliente = async (c) => {
    const ya = D.clientes.find((x) => mismo(x.nombre, c.nombre));
    if (!ya || ['direccion', 'ciudad', 'telefono'].some((k) => !ya[k] && c[k])) await guardar('cliente', c);
  };

  /* --- Antes de salir --- */
  const FALLAS = ['Llantas', 'Frenos', 'Aceite', 'Luces', 'Documentos', 'Otro'];
  let fotoFalla = null;
  const opServicios = (sel) => D.servicios.filter((s) => s.activo || s.nombre === sel).map((s) => `<option data-u="${esc(s.unidad)}"${s.nombre === sel ? ' selected' : ''}>${esc(s.nombre)}</option>`).join('');
  const htmlNueva = (m) => {
    // Sin señal el dato puede ser viejo: se avisa, pero no se bloquea el carro
    const carro = (v) => { const oc = m.ocupados.has(v.placa), ta = v.en_mantenimiento; return `<button type="button" data-carro="${esc(v.placa)}" data-km="${m.km[v.placa] ?? v.km}" aria-pressed="false"${(oc || ta) && navigator.onLine ? ' disabled' : ''}>${chapa(v.placa)}${ta ? '<span class="badge badge--mal">En mantenimiento</span>' : oc ? '<span class="badge badge--co">En ruta</span>' : v.descripcion ? `<small>${esc(v.descripcion)}</small>` : ''}</button>`; };
    return `<form data-form="nueva" class="pila" novalidate>${cab('Iniciar día')}
    <div class="tarjeta"><span class="etq">¿Qué carro lleva?</span><div class="carros" role="group" aria-label="Vehículo">${D.vehiculos.filter((v) => v.activo).map(carro).join('')}</div></div>
    <div class="tarjeta"><label for="n-km">¿Cuánto marca el tablero?</label><div class="con-u"><input id="n-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><span>km</span></div>
      <p class="nota" id="n-nota">Elija el carro y aparece el último kilometraje.</p>
      <button type="button" class="btn btn--claro btn--bloque confirma-km" data-confirma-km hidden></button></div>
    <div class="tarjeta" id="n-rev"><span class="etq">¿Cómo está el carro?</span><div class="dos"><button type="button" class="btn btn--claro btn--alto" data-bien="si" aria-pressed="false">Todo bien</button><button type="button" class="btn btn--claro btn--alto" data-bien="no" aria-pressed="false">Reportar falla</button></div>
      <div data-falla hidden><span class="etq">¿Qué tiene?</span><div class="chips">${FALLAS.map((x) => `<button type="button" class="chip" data-f="${x}" aria-pressed="false">${x}</button>`).join('')}</div>
        <label for="n-fnota">Cuente qué pasa</label><input id="n-fnota" class="campo" maxlength="300" autocomplete="off"><div data-foto><button type="button" class="btn btn--claro btn--bloque" data-tomar>Tomar foto (opcional)</button><input type="file" accept="image/*" capture="environment" hidden><img class="miniatura" alt="Foto de la falla" hidden></div>
        <label class="marca"><input type="checkbox" id="n-grave"><span>Es grave: así no se puede salir</span></label></div></div>
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto" data-iniciar>Iniciar día</button><p class="nota nota--0 nota--c">La hora de salida se guarda sola</p></div></form>`;
  };

  /* --- Entrega al cliente --- */
  const htmlRemision = () => `<form data-form="remision" class="pila" novalidate>${cab('Nueva remisión')}
    ${cajaCliente()}
    <div class="tarjeta"><div id="r-items"></div><button type="button" class="enlace" data-otro>+ Agregar otro servicio</button></div>
    <div class="tarjeta"><label for="r-obs">Observaciones</label><textarea id="r-obs" class="campo" maxlength="300" placeholder="8 viajes de 5 m³"></textarea></div>
    ${E.html()}
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Guardar remisión</button><p class="nota nota--0 nota--c">La hora de entrega se guarda sola</p></div></form>`;
  let nItem = 0;
  const ponerItem = (sel) => {
    const caja = $('#r-items'); if (!caja || $$('.item', caja).length >= 5) return;
    const n = ++nItem, d = document.createElement('div'); d.className = 'item';
    d.innerHTML = `<div><label for="i-s${n}">Servicio</label><select id="i-s${n}" class="campo" data-serv>${!sel && D.servicios.filter((x) => x.activo).length > 1 ? '<option value="">Elija el servicio</option>' : ''}${opServicios(sel)}</select></div>
      <div><label for="i-c${n}">Cantidad</label><div class="con-u"><input id="i-c${n}" class="campo campo--num" inputmode="decimal" autocomplete="off" maxlength="10" data-cant><span data-uni></span></div></div>
      ${caja.children.length ? '<button type="button" class="enlace enlace--rojo" data-quitar>Quitar</button>' : ''}`;
    caja.append(d); ponerUnidad(d);
    $('[data-otro]').hidden = caja.children.length >= 5;
  };
  const ponerUnidad = (it) => { $('[data-uni]', it).textContent = $('[data-serv]', it).selectedOptions[0]?.dataset.u || ''; };

  /* --- Remisión lista --- */
  const htmlLista = (m) => {
    const r = m.rems.find((x) => x.id === verRem);
    if (!r) { paso = 'inicio'; return htmlInicio(m); }
    return `<div class="lista-num">${ic('ok')}${r.numero ? `<small>Remisión No.</small><b>${r.numero}</b>${r.codigo_provisional ? `<small>Provisional: ${esc(r.codigo_provisional)}</small>` : ''}` : `<small>Código provisional</small><b>${esc(r.codigo_provisional || '')}</b><small>Guardada en este celular</small>`}</div>
      ${r.numero ? '' : `<div class="alerta">Se envía sola cuando vuelva la señal y ahí sale el número oficial. Con este código también se puede buscar.</div>${htmlTrabada()}`}
      <div class="tarjeta">${detalle(r)}</div>
      ${botonesEnvio(true)}
      <div class="acc"><button type="button" class="btn btn--claro btn--bloque btn--alto" data-paso="inicio">Listo</button></div>`;
  };
  const detalle = (r) => [['Cliente', r.cliente], ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Hora de salida', r.salio_en ? hora(r.salio_en) : ''], ['Hora de entrega', cuando(r.entregado_en)]]
    .map(([a, b]) => `<div class="co-l"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  /* Imprimir y compartir. De la segunda vez en adelante el tiquete dice COPIA. */
  const claveVeces = () => 'rem_veces_' + yo.id;
  const veces = () => { try { return JSON.parse(localStorage.getItem(claveVeces())) || {}; } catch { return {}; } };
  const vecesDe = (r) => Math.max(r.impresiones_count || 0, veces()[r.id] || 0);
  const imprimirRem = async (r) => {
    const n = vecesDe(r), s = [...mio().salidas, mio().salida].find((x) => x?.id === r.salida_id);
    try { await window.RemTiquete.imprimir(r, { ajustes: ajustes(), copia: n > 0, km: s?.km_inicial }); }
    catch (e) { console.warn('[Remisiones] imprimir', e); return avisar('No se pudo imprimir. Use Compartir.', 'mal'); }
    try { localStorage.setItem(claveVeces(), JSON.stringify({ ...Object.fromEntries(Object.entries(veces()).slice(-200)), [r.id]: n + 1 })); } catch {}
    await Q.poner('impresion', { remision: r.id, veces: n + 1 }, true); enviar();
    $$(`[data-imprimir="${r.id}"] span`).forEach((x) => { x.textContent = 'Reimprimir (COPIA)'; });
  };
  const botonesEnvio = (principal = false) => `<div class="acc" data-envio><button type="button" class="btn btn--${principal ? 'rojo' : 'pet'} btn--bloque btn--alto" data-imprimir>${ic('imprimir')}<span>Imprimir tiquete</span></button>
    <button type="button" class="btn btn--claro btn--bloque btn--alto" data-compartir disabled>${ic('wa')}<span>Compartir con el cliente</span></button>
    <a class="enlace" data-ver-pdf target="_blank" rel="noopener" hidden>Ver PDF</a><p class="estado" role="alert"></p></div>`;
  /* El PDF se arma antes de tocar el botón: el celular solo deja compartir justo al tocar */
  let urlPdf = null;
  const prepararEnvio = async (r, donde) => {
    const caja = $('[data-envio]', donde); if (!r || !caja) return;
    const bi = $('[data-imprimir]', caja); bi.dataset.imprimir = r.id; if (vecesDe(r)) $('span', bi).textContent = 'Reimprimir (COPIA)';
    bi.addEventListener('click', () => imprimirRem(r));
    try {
      const o = { ajustes: ajustes(), firma: r.firma || (r.firma_url && navigator.onLine ? await E.comoDatos(sb, r.firma_url).catch(() => null) : null) }, f = await window.RemTiquete.hacer(r, o), img = await window.RemTiquete.imagen(r, o);
      if (!caja.isConnected) return;
      if (urlPdf) URL.revokeObjectURL(urlPdf);
      const url = urlPdf = URL.createObjectURL(f), a = $('[data-ver-pdf]', caja), b = $('[data-compartir]', caja);
      a.href = url; a.hidden = false; b.disabled = false;
      b.addEventListener('click', async () => {
        const va = [f, img].find((x) => navigator.canShare?.({ files: [x] })); // si el celular no comparte PDF, va la imagen
        if (va) { try { await navigator.share({ files: [va], title: va.name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
        // En el computador no se puede adjuntar solo: se descarga y se abre WhatsApp
        const d = document.createElement('a'); d.href = url; d.download = f.name; d.click();
        window.open('https://wa.me/?text=' + encodeURIComponent(`Servisol Group: remisión ${window.RemTiquete.titulo(r)}.`), '_blank', 'noopener');
        avisar('El PDF se descargó. Adjúntelo en WhatsApp.');
      });
    } catch (e) { console.warn('[Remisiones] PDF', e); if (caja.isConnected) $('.estado', caja).textContent = 'No se pudo armar el PDF. Puede imprimir el tiquete.'; }
  };

  /* --- De vuelta en la base --- */
  const htmlVolver = (m) => `<form data-form="volver" class="pila" novalidate>${cab('Terminar día')}
    <div class="tarjeta"><div class="ruta"><div><small>Kilometraje al salir</small><b>${num(m.salida.km_inicial)} km</b></div>${chapa(m.salida.placa)}</div>
      <label for="v-km">Kilometraje al llegar</label><div class="con-u"><input id="v-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><span>km</span></div></div>
    <div class="tarjeta recorrido"><small>Recorrido</small><b id="v-rec">–</b><small>${plural(m.rems.filter((r) => r.salida_id === m.salida.id && r.estado === 'vigente').length, 'remisión hecha', 'remisiones hechas')}</small></div>
    ${m.rems.some((r) => r.salida_id === m.salida.id && r.estado === 'vigente') ? '' : '<div class="tarjeta"><label for="v-nota">¿Por qué no hizo entregas?</label><input id="v-nota" class="campo" maxlength="200" autocomplete="off" placeholder="El cliente canceló"></div>'}
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Terminar día</button></div></form>`;

  const eventosViaje = () => {
    const caja = $('#viaje');
    const notaKm = () => {
      const i = $('#n-km'), v = numeroDe(i), sug = Number(i.dataset.sug || 0);
      $('#n-nota').textContent = !i.dataset.listo ? 'Elija el carro y aparece el último kilometraje.' : !sug ? 'Este carro todavía no tiene kilometraje registrado.' : `Último registrado: ${num(sug)} km.${v == null ? ' Mire el tablero.' : v === sug ? ' Coincide.' : ' Revise que esté bien.'}`;
    };
    const grave = () => $('[data-bien=no]', caja)?.getAttribute('aria-pressed') === 'true' && $('#n-grave').checked;
    const textoIniciar = () => { $('[data-iniciar]', caja).textContent = grave() ? 'Avisar al jefe y no salir' : 'Iniciar día'; };
    caja.addEventListener('click', (e) => {
      if (e.target.closest('[data-bien],[data-carro],[data-f]')) $('.estado', caja).textContent = '';
      const t = (s) => e.target.closest(s);
      let b;
      if ((b = t('[data-paso]')) && b !== caja) return irPaso(b.dataset.paso);
      if ((b = t('[data-trabajo]'))) { const a = mio().trabajos.find((x) => x.id === b.dataset.trabajo); if (!a) return pintarViaje(); if (a.estado === 'pendiente') Q.poner('trabajo', { trabajo: a.id }, true).then(enviar); return irPaso('remision', a); }
      if ((b = t('[data-bien]'))) {
        $$('[data-bien]', caja).forEach((x) => { x.setAttribute('aria-pressed', String(x === b)); x.classList.toggle('btn--pet', x === b); x.classList.toggle('btn--claro', x !== b); }); $('[data-falla]', caja).hidden = b.dataset.bien === 'si'; return textoIniciar();
      }
      if ((b = t('[data-f]'))) { const si = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(si)); if (b.dataset.f === 'Frenos') $('#n-grave').checked = si; return textoIniciar(); }
      if ((b = t('[data-rem]'))) return verRemision(mio().rems.find((r) => r.id === b.dataset.rem));
      if ((b = t('[data-carro]'))) {
        $$('[data-carro]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        const k = Number(b.dataset.km), i = $('#n-km'); i.value = ''; i.dataset.sug = k; i.dataset.listo = '1'; i.classList.remove('falta');
        const c = $('[data-confirma-km]', caja); c.hidden = !k; c.textContent = `Confirmar que marca ${num(k)} km`; notaKm(); return;
      }
      if (t('[data-confirma-km]')) { const i = $('#n-km'); i.value = num(i.dataset.sug); i.classList.remove('falta'); return notaKm(); }
      if (t('[data-otro]')) { ponerItem(); return $('#r-items .item:last-child [data-serv]').focus(); }
      if ((b = t('[data-quitar]'))) { b.closest('.item').remove(); $('[data-otro]').hidden = false; return; }
      if (t('[data-reintentar]')) return reintentar();
      if ((b = t('[data-descartar]'))) return descartar(b.dataset.descartar);
      if (t('[data-anular-mia]')) return pedirMotivo('¿Anular esta salida?', 'Úselo si se equivocó de carro o no va a salir.', 'Anular', async (mot) => {
        await rpc('rem_anular_salida', { p_id: mio().salida.id, p_motivo: mot }); cambio++; await cargar(); avisar('Salida anulada.', 'ok');
      });
    });
    caja.addEventListener('input', (e) => {
      if (e.target.id === 'n-km') notaKm();
      if (e.target.id === 'v-km') { const v = numeroDe(e.target), k = mio().salida?.km_inicial; $('#v-rec').textContent = v != null && v >= k ? num(v - k) + ' km' : '–'; }
      e.target.classList.remove('falta');
    });
    caja.addEventListener('change', (e) => { if (e.target.matches('[data-serv]')) ponerUnidad(e.target.closest('.item')); if (e.target.id === 'c-sel') llenarCliente(); if (e.target.id === 'n-grave') textoIniciar(); });
    caja.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, b = $('button[type=submit]', f), est = $('.estado', f);
      if (b.disabled) return;
      const mal = (txt, campo) => { est.textContent = txt; if (campo) { campo.classList.add('falta'); campo.focus(); } };
      const hora0 = new Date().toISOString(), s = mio().salida;
      let t, d, cli = null, anexos = [];
      // Un número raro casi siempre está mal escrito: se pregunta una vez
      const seguro = (km, texto, campo) => { if (b.dataset.seguro === String(km)) return true; b.dataset.seguro = String(km); mal(texto + ' Si está bien, toque otra vez.', campo); return false; };
      if (f.dataset.form === 'nueva') {
        const placa = $('[data-carro][aria-pressed=true]', f)?.dataset.carro, km = numeroDe($('#n-km'));
        if (!placa) return mal('Elija el carro.');
        if (km == null) return mal(ERRORES.FALTA_KM, $('#n-km'));
        const sug = Number($('#n-km').dataset.sug || 0);
        if (sug && km < sug && !seguro(km, `Marca ${num(sug - km)} km menos que la última vez.`, $('#n-km'))) return;
        if (sug && km - sug > C.topes(D.ajustes, D.vehiculos.find((v) => v.placa === placa)).salto && !seguro(km, `Marca ${num(km - sug)} km más que la última vez.`, $('#n-km'))) return;
        const bien = $('[data-bien][aria-pressed=true]', f)?.dataset.bien, fallas = $$('[data-f][aria-pressed=true]', f).map((x) => x.dataset.f);
        if (!bien) return mal('Diga cómo está el carro: «Todo bien» o «Reportar falla».');
        if (bien === 'no' && !fallas.length) return mal(ERRORES.FALTA_FALLA);
        const rev = { id: crypto.randomUUID(), placa, bien: bien === 'si', fallas: bien === 'si' ? [] : fallas, nota: bien === 'si' ? '' : $('#n-fnota').value.trim(), grave: grave(), hora: hora0, foto: bien === 'si' ? null : await fotoFalla() };
        if (rev.grave) { t = 'falla'; d = rev; } // no sale: solo se avisa
        else { t = 'salir'; d = { id: crypto.randomUUID(), placa, servicio: '', km, hora: hora0 }; anexos = [['falla', { ...rev, salida: d.id }]]; }
      } else if (!s) { return mal(ERRORES.SIN_SALIDA); }
      else if (f.dataset.form === 'volver') {
        const km = numeroDe($('#v-km'));
        if (km == null) return mal(ERRORES.FALTA_KM, $('#v-km'));
        if (km < s.km_inicial) return mal(ERRORES.KM_MENOR, $('#v-km'));
        const nota = $('#v-nota')?.value.trim() || '';
        if ($('#v-nota') && nota.length < 3) return mal('Escriba por qué no hizo entregas.', $('#v-nota'));
        if (km - s.km_inicial > C.topes(D.ajustes, D.vehiculos.find((v) => v.placa === s.placa)).salida && !seguro(km, `¿Recorrió ${num(km - s.km_inicial)} km?`, $('#v-km'))) return;
        t = 'volver'; d = { id: s.id, km, nota, hora: hora0 };
      } else {
        const items = [];
        cli = leerCliente();
        if (!cli) return mal('Elija el cliente.', $('#c-sel'));
        if (cli.falta) return mal(cli.falta, cli.campo);
        for (const it of $$('.item', f)) {
          const cantidad = cantidadDe($('[data-cant]', it).value), serv = $('[data-serv]', it);
          if (!serv.value) return mal(ERRORES.FALTA_SERVICIO, serv);
          if (!cantidad) return mal(ERRORES.FALTA_CANTIDAD, $('[data-cant]', it));
          items.push({ servicio: serv.value, cantidad, unidad: serv.selectedOptions[0].dataset.u });
        }
        // Parecida a una que ya hizo: se pregunta, pero no se bloquea
        const hace = C.repetida({ cliente: cli.nombre, items, salida: s.id }, mio().rems, Date.now(), ajustes().minutos_repetida), que = JSON.stringify([cli.nombre, items]);
        if (hace != null && b.dataset.seguro !== que) { b.dataset.seguro = que; b.textContent = 'Sí, es otro viaje'; return mal(`Ojo: ${hace ? `hace ${hace} min` : "hace un momento"} ya registró esta entrega. ¿Es otro viaje?`); }
        const ev = await comp.leer(); if (ev?.falta) return mal(ev.falta, ev.campo);
        t = 'remision';
        d = { id: crypto.randomUUID(), salida: s.id, cliente: cli.nombre, direccion: cli.direccion, ciudad: cli.ciudad, telefono: cli.telefono,
          transportador: TRANSPORTADOR, items, observaciones: $('#r-obs').value.trim(), hora: hora0, datos: { placa: s.placa, km: s.km_inicial, hora: s.salio_en } };
        if (ev) anexos.push(['evidencia', { remision: d.id, ...ev }]);
        if (trabajo) anexos.push(['trabajo', { trabajo: trabajo.id, remision: d.id }]);
      }
      if (b.disabled) return; // otro toque mientras se leía la foto
      ocupado(b, true); est.textContent = '';
      try {
        if (cli) await registrarCliente(cli);
        const ya = await guardar(t, d, anexos);
        if (t === 'remision') { verRem = d.id; irPaso('lista'); }
        else { irPaso('inicio'); avisar(ya ? ({ salir: 'Buen viaje.', falla: 'Su jefe ya recibió el aviso. Elija otro carro.', volver: 'Día terminado.' }[t]) : 'Guardado en el celular. Se envía cuando haya señal.', 'ok'); }
      } catch (err) { est.textContent = err.texto || textoError(err); }
      finally { ocupado(b, false); }
    });
  };

  /* =========================================================
     2 · HISTORIAL
     ========================================================= */
  let H = { que: 'remisiones', lista: [], listo: false }, pedidoH = 0;
  /* Lo del jefe. V trae lo que no puede quedar escondido por la fecha: salidas abiertas y lo que está por revisar */
  let V = { abiertas: [], ultimas: [], remisiones: [], revisar_remisiones: [], revisar_salidas: [], km: [], fallas: [], correcciones: [], asignaciones: [], conductores: [], documentos: [] }, vistoEn = null, rep = null, vivo = null, aju = null, asig = null, ven = null, docs = null;
  let pidiendoV = null;
  const cargarVivo = () => (pidiendoV = pidiendoV || (async () => {
    try { const [a, b, d] = await Promise.all([rpc('rem_vivo'), rpc('rem_vivo_operacion'), todas(() => sb.from('rem_documentos').select('*').eq('anulado', false).order('id'))]); V = { ...V, ...a, ...b, documentos: d.map((x) => ({ ...x, titulo: window.RemDocumentos.titulo(x) })) }; vistoEn = Date.now(); }
    catch (e) { console.warn('[Remisiones] en vivo', e); if (sinInstalar(e)) fallo(textoError(e)); }
    finally { pidiendoV = null; }
    ponerAlDia(); $('#h-abiertas').innerHTML = abiertasHtml();
    if (vista === 'vivo') vivo.pintar(); if (vista === 'asignar') asig.pintar(); if (vista === 'ajustes') aju.pintar(); if (vista === 'reportes') rep.pintar();
  })());
  const ponerAlDia = () => $$('[data-al-dia]').forEach((x) => { x.textContent = vistoEn ? `Actualizado a las ${hora(vistoEn)}` : 'Sin actualizar todavía'; x.classList.toggle('vieja', !!vistoEn && Date.now() - vistoEn > 90000); });
  // El contexto que comparten las partes del jefe
  const eventosJefe = () => {
    const K = { sb, yo, admin, rpc, abrir, pie, confirmado, pedirMotivo, numeroDe, textoError, chapa, placaTxt, ic, todas, leer, filaRem, abiertasHtml, cantidadDe, co, refrescar, cargar, cargarVivo, ajustes, irA, avisar,
      datos: () => D, vivo: () => V, cargado: () => cargado, alDia: () => ponerAlDia(), abrirRem: verRemision, abrirSal: verSalida, sumarCambio: () => { cambio++; } };
    docs = K.docs = window.RemDocumentos.montar(K); ven = window.RemVentas.montar(K); vivo = window.RemVivo.montar(K); aju = window.RemAjustes.montar(K); rep = R.montar(K); asig = window.RemAsignar.montar(K); K.abrirOtro = verAlerta;
    document.addEventListener('click', async (e) => { const b = e.target.closest('[data-actualizar]'); if (!b) return; ocupado(b, true); await alDia(); ocupado(b, false); });
  };
  const haceDias = (t) => Math.round((Date.parse(hoyStr()) - Date.parse(hoyStr(t))) / 864e5);
  const abiertasHtml = () => !V.abiertas.length ? '' : `<section class="tarjeta sin-cerrar"><h2>Salidas sin cerrar <small>todas las fechas</small></h2><div class="lista">${V.abiertas.map((s) => { const n = haceDias(s.salio_en);
    return `<button type="button" class="fila fila--btn" data-sal="${esc(s.id)}">${chapa(s.placa)}<span class="fila__d"><b>${esc(s.conductor_nombre)}</b><small>Salió ${esc(cuando(s.salio_en))}</small></span><span class="badge badge--${n ? 'mal' : 'co'}">${n ? 'Hace ' + plural(n, 'día', 'días') : 'En ruta'}</span></button>`; }).join('')}</div></section>`;
  // Después de cambiar algo se vuelve a leer lo que está en pantalla
  const refrescar = (t) => { cambio++; cargar(); cargarVivo(); if (vista === 'historial') cargarHistorial(); if (vista === 'reportes') rep.refrescar(); if (vista === 'ventas') ven.cargar(); avisar(t, 'ok'); };
  const pintarRecientes = () => { $('#historial').innerHTML = mio().rems.slice(0, 20).map(filaMia).join('') || '<p class="vacio">Todavía no ha hecho remisiones.</p>'; };
  const cargarHistorial = async () => {
    const n = ++pedidoH, m = /^\d{4}-(0[1-9]|1[0-2])$/.test($('#h-mes').value) ? $('#h-mes').value : hoyStr().slice(0, 7);
    const [a, b] = m.split('-').map(Number), sig = b === 12 ? `${a + 1}-01` : `${a}-${String(b + 1).padStart(2, '0')}`;
    const [tabla, campo] = H.que === 'remisiones' ? ['rem_remisiones', 'entregado_en'] : ['rem_salidas', 'salio_en'];
    H = { ...H, lista: [], listo: false }; pintarHistorial();
    try {
      const lista = await todas(() => sb.from(tabla).select('*').gte(campo, `${m}-01T00:00:00-05:00`).lt(campo, `${sig}-01T00:00:00-05:00`).order(campo, { ascending: false }).order('id'));
      if (n === pedidoH) { H = { ...H, lista, listo: true }; pintarHistorial(); }
    } catch (e) { if (n === pedidoH) $('#historial').innerHTML = `<p class="vacio">${sinInstalar(e) ? textoError(e) : 'No se pudo cargar. Revise la conexión.'}</p>`; }
  };
  const pintarHistorial = () => {
    if (!H.listo) { $('#historial').innerHTML = '<p class="vacio">Cargando…</p>'; $('#h-resumen').textContent = ''; return; }
    const q = sinTildes($('#h-buscar').value.trim()), qp = q.replace(/[^a-z0-9]/g, '');
    const ls = H.lista.filter((x) => !q || [x.cliente, x.numero, x.codigo_provisional, x.conductor_nombre].some((c) => sinTildes(c).includes(q)) || (qp && sinTildes(x.placa).includes(qp)));
    if (H.que === 'remisiones') {
      $('#h-resumen').textContent = plural(ls.filter((r) => r.estado === 'vigente').length, 'remisión', 'remisiones');
      $('#historial').innerHTML = ls.map(filaRem).join('') || `<p class="vacio">${q ? 'Nada coincide con la búsqueda.' : 'No hay remisiones en este mes.'}</p>`;
    } else {
      const km = ls.reduce((t, s) => t + (s.estado === 'cerrada' ? s.km_final - s.km_inicial : 0), 0);
      $('#h-resumen').textContent = `${plural(ls.filter((s) => s.estado !== 'anulada').length, 'salida', 'salidas')} · ${num(km)} km`;
      $('#historial').innerHTML = ls.map((s) => `<button type="button" class="fila fila--btn${s.estado === 'anulada' ? ' anulada' : ''}" data-sal="${esc(s.id)}">${chapa(s.placa)}
        <span class="fila__d"><b>${esc(s.conductor_nombre)}</b><small>${esc(cuando(s.salio_en))}</small></span>
        <span class="fila__v">${s.estado === 'cerrada' ? `<b>${num(s.km_final - s.km_inicial)} km</b>` : s.estado === 'abierta' ? '<span class="badge badge--co">En ruta</span>' : '<span class="badge badge--mal">Anulada</span>'}</span></button>`).join('') || `<p class="vacio">${q ? 'Nada coincide con la búsqueda.' : 'No hay salidas en este mes.'}</p>`;
    }
  };
  const co = (l) => l.filter(([, b]) => b !== '' && b != null).map(([a, b]) => `<div class="co-l"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  const quienAnulo = (x) => `<div class="alerta alerta--mal"><b>Anulada</b>${jefe && x.anulada_por_nombre ? ` por ${esc(x.anulada_por_nombre)} · ${esc(cuando(x.anulada_en))}` : ''}<br>Motivo: ${esc(x.motivo)}</div>`;
  const porRevisar = (x) => jefe && x.revision_jefe ? `<div class="alerta"><b>Por revisar.</b> ${esc(x.revision_nota)}<div class="acc"><button type="button" class="btn btn--claro btn--chico" data-revisada>Ya la revisé</button></div></div>` : '';
  const alRevisar = (f, x) => $('[data-revisada]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Ya la revisó?</h2><p>${esc(x.revision_nota)}</p><label for="x-nota">Nota (opcional)</label><input id="x-nota" class="campo" maxlength="200" autocomplete="off">${pie('Marcar revisada')}`, async (g) => {
    await rpc('rem_revisar', { p_id: x.id, p_nota: $('#x-nota', g).value.trim() || null }); refrescar('Quedó revisada.');
  }, true));
  const comprobante = (r) => {
    const im = (local, ruta, alt) => (local ? `<img class="miniatura" src="${local}" alt="${alt}">` : ruta ? `<img class="miniatura" data-ruta="${esc(ruta)}" alt="${alt}">` : '');
    const mapa = jefe && r.lat != null ? `<a class="enlace" href="https://www.google.com/maps?q=${Number(r.lat)},${Number(r.lng)}" target="_blank" rel="noopener">Ver dónde se entregó${r.ubicacion_precision ? ` (a ${num(r.ubicacion_precision)} m)` : ''}</a>` : '';
    const p = E.politica(D.ajustes, D.clientes.find((c) => c.id === r.cliente_id)), falta = jefe && r.numero && r.estado === 'vigente' ? [p.firma === 'obligatorio' && !r.firma_url && 'la firma', p.foto === 'obligatorio' && !r.foto_entrega_url && 'la foto', p.gps === 'obligatorio' && r.lat == null && 'la ubicación'].filter(Boolean) : [];
    return `${falta.length ? `<div class="alerta">Falta ${falta.join(' y ')}.</div>` : ''}${im(r.firma, r.firma_url, 'Firma de quien recibió')}${im(r.foto, r.foto_entrega_url, 'Foto de la entrega')}${mapa}`;
  };
  /* --- Correcciones: el conductor pide, el jefe decide --- */
  const QUE = { cliente: 'El cliente', direccion: 'La dirección', servicio: 'El servicio', cantidad: 'La cantidad', repetida: 'Está repetida', otro: 'Otra cosa' };
  const avisoCorreccion = (r) => { const c = !jefe && correccionDe(r); return !c ? '' : c.estado === 'pendiente' ? `<div class="alerta"><b>Corrección pedida.</b> ${esc(c.nota)}</div>` : `<div class="alerta alerta--${c.estado === 'rechazada' ? 'mal' : 'ok'}"><b>${c.estado === 'rechazada' ? 'No se corrigió.' : 'Corrección aprobada.'}</b> ${esc(c.respuesta)}</div>`; };
  const pedirCorreccion = (r) => abrir(`<h2 id="dlg-t">Pedir corrección</h2><p>Su jefe la revisa. La remisión no cambia hasta que la apruebe.</p><label for="x-que">¿Qué está mal?</label><select id="x-que" class="campo">${Object.entries(QUE).map(([a, b]) => `<option value="${a}">${b}</option>`).join('')}</select>
    <label for="x-nota">¿Cómo debe quedar?</label><input id="x-nota" class="campo" maxlength="300" autocomplete="off" placeholder="Eran 8 m³, no 80">${pie('Enviar')}`, async (g) => {
    const nota = $('#x-nota', g).value.trim(); if (nota.length < 3) { $('.estado', g).textContent = 'Escriba cómo debe quedar.'; return false; }
    const ya = await guardar('correccion', { id: crypto.randomUUID(), remision: r.id, que: $('#x-que', g).value, nota }); avisar(ya ? 'Su jefe ya recibió el pedido.' : 'Guardado en el celular. Se envía cuando haya señal.', 'ok');
  }, true);
  const corregir = (r, nota = '') => {
    const { f } = abrir(`<h2 id="dlg-t">Corregir la No. ${r.numero}</h2>${nota ? `<div class="alerta"><b>Pidieron:</b> ${esc(nota)}</div>` : ''}
      <label for="o-cli">Cliente</label><select id="o-cli" class="campo">${D.clientes.filter((c) => c.activo || c.id === r.cliente_id).map((c) => `<option${c.id === r.cliente_id ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select>
      <div class="dos dos--txt"><div><label for="o-dir">Dirección</label><input id="o-dir" class="campo" maxlength="120" autocomplete="off" value="${esc(r.direccion)}"></div><div><label for="o-ciu">Ciudad</label><input id="o-ciu" class="campo" maxlength="60" autocomplete="off" value="${esc(r.ciudad)}"></div></div>
      ${r.items.map((i, n) => `<div class="dos dos--txt" data-it><div><label for="o-s${n}">Servicio</label><select id="o-s${n}" class="campo" data-s>${D.servicios.some((s) => s.nombre === i.servicio) ? '' : `<option data-u="${esc(i.unidad)}" selected>${esc(i.servicio)}</option>`}${opServicios(i.servicio)}</select></div><div><label for="o-c${n}">Cantidad</label><input id="o-c${n}" class="campo" inputmode="decimal" autocomplete="off" data-c value="${num(i.cantidad)}"></div></div>`).join('')}
      <label for="o-obs">Observaciones</label><input id="o-obs" class="campo" maxlength="300" autocomplete="off" value="${esc(r.observaciones)}"><label for="o-mot">Motivo</label><input id="o-mot" class="campo" maxlength="200" autocomplete="off" value="${esc(nota.slice(0, 200))}">${pie('Guardar')}`, async (g) => {
      const items = $$('[data-it]', g).map((x) => ({ servicio: $('[data-s]', x).value, unidad: $('[data-s]', x).selectedOptions[0].dataset.u, cantidad: cantidadDe($('[data-c]', x).value) }));
      if (items.some((i) => !i.cantidad)) throw new Error('FALTA_CANTIDAD');
      await rpc('rem_corregir_remision', { p_id: r.id, p_cliente: $('#o-cli', g).value, p_direccion: $('#o-dir', g).value, p_ciudad: $('#o-ciu', g).value, p_items: items, p_observaciones: $('#o-obs', g).value, p_motivo: $('#o-mot', g).value }); refrescar('Remisión corregida.');
    });
    return f;
  };
  const verCorreccion = (c) => {
    const r = c.remision, { f } = abrir(`<h2 id="dlg-t">Corregir la No. ${c.numero}</h2>${co([['Pide', c.conductor_nombre], ['Qué está mal', QUE[c.que]], ['Cómo debe quedar', c.nota], ['Cliente', r.cliente], ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Entrega', cuando(r.entregado_en)]])}
      <div class="dlg-acc2"><button type="button" class="btn btn--pet btn--bloque" data-si>Corregir</button><button type="button" class="btn btn--claro btn--bloque" data-anula>Anular la remisión</button><button type="button" class="enlace enlace--rojo" data-no>Rechazar</button></div><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    $('[data-si]', f).addEventListener('click', () => corregir(r, c.nota)); $('[data-anula]', f).addEventListener('click', () => anularRem(r));
    $('[data-no]', f).addEventListener('click', () => pedirMotivo('¿Rechazar el pedido?', 'El conductor ve el motivo.', 'Rechazar', async (m) => { await rpc('rem_resolver_correccion', { p_id: c.id, p_aprobar: false, p_respuesta: m }); refrescar('Pedido rechazado.'); }));
  };
  const verFalla = (x) => {
    const { f } = abrir(`<h2 id="dlg-t">${x.grave ? 'Falla grave' : 'Falla'} en ${esc(placaTxt(x.placa))}</h2>${co([['Reportó', x.conductor_nombre], ['Cuándo', cuando(x.hecho_en)], ['Qué tiene', x.fallas.join(', ')], ['Nota', x.nota], ['¿Salió así?', x.salida_id ? 'Sí' : 'No']])}${x.foto_url ? `<img class="miniatura" data-ruta="${esc(x.foto_url)}" alt="Foto de la falla">` : ''}
      <div class="dlg-acc2"><button type="button" class="btn btn--rojo btn--bloque" data-taller-ya>Pasar a mantenimiento</button><button type="button" class="btn btn--claro btn--bloque" data-lista>Ya se arregló</button></div><p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    E.mostrar(sb, f);
    const va = (taller) => async (e) => { ocupado(e.currentTarget, true); const b = e.currentTarget; try { await rpc('rem_atender_falla', { p_id: x.id, p_taller: taller }); $('#dlg').close(); refrescar(taller ? 'Quedó en mantenimiento.' : 'Falla atendida.'); } catch (err) { $('.estado', f).textContent = textoError(err); ocupado(b, false); } };
    $('[data-taller-ya]', f).addEventListener('click', va(true)); $('[data-lista]', f).addEventListener('click', va(false));
  };
  const verAlerta = (ir) => { if (ir.falla) verFalla(V.fallas.find((x) => x.id === ir.falla)); else if (ir.correccion) verCorreccion(V.correcciones.find((x) => x.id === ir.correccion)); else if (ir.documento) docs.abrir(ir.documento); };
  const anularRem = (r) => pedirMotivo(`¿Anular la remisión No. ${r.numero}?`, 'El número no se vuelve a usar.', 'Anular', async (m) => { await rpc('rem_anular', { p_id: r.id, p_motivo: m }); refrescar('Remisión anulada.'); });
  const verRemision = (r) => {
    if (!r) return;
    const vig = r.estado === 'vigente';
    const { f } = abrir(`<h2 id="dlg-t">${r.numero ? 'Remisión No. ' + r.numero : esc(r.codigo_provisional || 'Remisión por enviar')}</h2>
      ${vig ? '' : quienAnulo(r)}${porRevisar(r)}
      ${co([['Código provisional', r.numero && r.codigo_provisional], ['Cliente', r.cliente], ['Dirección', r.direccion], ['Ciudad', r.ciudad], ...(jefe ? [['Teléfono', D.clientes.find((c) => c.id === r.cliente_id)?.telefono], ['Transportador', r.transportador], ['Conductor', r.conductor_nombre]] : []), ['Placa', placaTxt(r.placa)],
        ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Salida', r.salio_en && hora(r.salio_en)], ['Entrega', cuando(r.entregado_en)], ['Observaciones', r.observaciones], ['Recibió', [r.recibe_nombre, r.recibe_cedula && 'C.C. ' + r.recibe_cedula].filter(Boolean).join(' · ')], ...(jefe ? [['Veces impreso', r.impresiones_count || '']] : [])])}<div data-fac></div>
      ${comprobante(r)}${r.numero ? '' : '<div class="alerta">El número oficial sale cuando se envíe.</div>'}${avisoCorreccion(r)}${botonesEnvio()}
      ${!jefe && vig && correccionDe(r)?.estado !== 'pendiente' ? '<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-pedir>Pedir corrección</button></div>' : ''}
      ${jefe && r.numero && vig ? '<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-corregir>Corregir datos</button><button type="button" class="btn btn--claro btn--bloque" data-facturar>Cambiar facturación</button><button type="button" class="enlace enlace--rojo" data-anular>Anular remisión</button></div>' : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    prepararEnvio(r, f); alRevisar(f, r); E.mostrar(sb, f);
    $('[data-pedir]', f)?.addEventListener('click', () => pedirCorreccion(r)); $('[data-corregir]', f)?.addEventListener('click', () => corregir(r));
    if (!jefe || !r.numero || !vig) return;
    let fac = { estado_facturacion: 'pendiente' };
    const bf = $('[data-facturar]', f); bf.disabled = true;
    rpc('rem_ver', { p_id: r.id }).then((x) => { fac = x; bf.disabled = false; $('[data-fac]', f).innerHTML = co([['Facturación', R.FACT[x.estado_facturacion]], ['Factura', x.numero_factura && `${x.numero_factura} · ${x.fecha_factura.split('-').reverse().join('/')}`], ['Pagada', x.fecha_pago && x.fecha_pago.split('-').reverse().join('/')], ...(admin ? [['Valor', x.valor == null ? 'Sin precio' : Z.plata(x.valor)]] : [])]); }).catch(() => { $('[data-fac]', f).innerHTML = co([['Facturación', 'No se pudo cargar']]); });
    bf.addEventListener('click', () => {
      const { f: g } = abrir(`<h2 id="dlg-t">Facturación de la No. ${r.numero}</h2><label for="f-est">Estado</label><select id="f-est" class="campo">${Object.entries(R.FACT).map(([a, b]) => `<option value="${a}"${a === fac.estado_facturacion ? ' selected' : ''}>${b}</option>`).join('')}</select>
        <div data-fact><label for="f-num">Número de la factura</label><input id="f-num" class="campo" maxlength="30" autocomplete="off" value="${esc(fac.numero_factura || '')}"><label for="f-fec">Fecha de la factura</label><input id="f-fec" class="campo" type="date" max="${hoyStr()}" value="${fac.fecha_factura || hoyStr()}"></div>${pie('Guardar')}`, async (h) => {
        const est = $('#f-est', h).value, n = $('#f-num', h).value.trim();
        if (est === 'facturada' && !n) throw new Error('FALTA_FACTURA');
        if (!confirmado(h, est === 'facturada' ? `Queda facturada con la ${n}.` : `Queda como «${R.FACT[est].toLowerCase()}»${fac.numero_factura ? ` y se quita la factura ${fac.numero_factura}` : ''}.`)) return false;
        await rpc('rem_facturar_varias', { p_ids: [r.id], p_estado: est, p_numero: est === 'facturada' ? n : null, p_fecha: est === 'facturada' ? $('#f-fec', h).value || null : null }); refrescar('Facturación guardada.');
      }, true);
      const ver = () => { $('[data-fact]', g).hidden = $('#f-est', g).value !== 'facturada'; };
      $('#f-est', g).addEventListener('change', ver); ver();
    });
    $('[data-anular]', f)?.addEventListener('click', () => anularRem(r));
  };
  const verSalida = (s) => {
    if (!s) return;
    const { f } = abrir(`<h2 id="dlg-t">Salida de ${esc(placaTxt(s.placa))}</h2>
      ${s.estado === 'anulada' ? quienAnulo(s) : ''}${porRevisar(s)}
      ${co([['Conductor', s.conductor_nombre], ['Servicio', s.servicio], ['Salió', cuando(s.salio_en)], ['Volvió', s.volvio_en && cuando(s.volvio_en)], ['Km al salir', num(s.km_inicial)],
        ['Diferencia con lo último registrado', s.km_salto ? `${s.km_salto > 0 ? '+' : ''}${num(s.km_salto)} km` : ''], ['Km al llegar', s.km_final != null ? num(s.km_final) : ''], ['Recorrido', s.km_final != null ? num(s.km_final - s.km_inicial) + ' km' : ''],
        ['Kilometraje revisado', s.km_revisado_en && `${s.km_revisado_por_nombre} · ${cuando(s.km_revisado_en)}`], ['Se envió sin señal', s.sin_senal ? 'Sí' : ''], ['Nota', s.nota_cierre], ['La cerró', s.cerrada_por && s.cerrada_por !== s.conductor ? `${s.cerrada_por_nombre} · ${cuando(s.cerrada_en)}` : '']])}
      ${jefe && s.estado !== 'anulada' ? `<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-km-fix>${s.estado === 'abierta' ? 'Cerrar esta salida' : 'Corregir kilometraje'}</button>${C.alertasKm(s, C.topes(D.ajustes, D.vehiculos.find((v) => v.placa === s.placa))).length && !s.km_revisado_en ? '<button type="button" class="btn btn--claro btn--bloque" data-km-ok>Ya revisé el kilometraje</button>' : ''}
        <button type="button" class="btn btn--claro btn--bloque" data-reasignar>Era otro vehículo</button><button type="button" class="enlace enlace--rojo" data-anular>Anular salida</button></div>` : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    alRevisar(f, s);
    $('[data-anular]', f)?.addEventListener('click', () => pedirMotivo('¿Anular esta salida?', 'Sus kilómetros dejan de contar.', 'Anular', async (m) => { await rpc('rem_anular_salida', { p_id: s.id, p_motivo: m }); refrescar('Salida anulada.'); }));
    $('[data-km-ok]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Ya revisó el kilometraje?</h2><p>Deja de salir en las alertas. Queda anotado quién lo revisó.</p><label for="x-nota">Qué pasó (opcional)</label><input id="x-nota" class="campo" maxlength="200" autocomplete="off">${pie('Marcar revisado')}`, async (g) => {
      await rpc('rem_revisar_km', { p_id: s.id, p_nota: $('#x-nota', g).value.trim() || null }); refrescar('Quedó revisado.');
    }, true));
    $('[data-reasignar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Qué vehículo era?</h2><p>La salida y sus remisiones pasan a ese vehículo.</p><label for="x-placa">Vehículo</label><select id="x-placa" class="campo">${D.vehiculos.map((v) => `<option value="${esc(v.placa)}"${v.placa === s.placa ? ' selected' : ''}>${esc(placaTxt(v.placa))}${v.descripcion ? ' · ' + esc(v.descripcion) : ''}</option>`).join('')}</select>
      <label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off">${pie('Guardar')}`, async (g) => {
      const m = $('#x-motivo', g).value.trim(); if (m.length < 3) throw new Error('FALTA_MOTIVO');
      await rpc('rem_reasignar_salida', { p_id: s.id, p_placa: $('#x-placa', g).value, p_motivo: m }); refrescar('Vehículo cambiado.');
    }, true));
    $('[data-km-fix]', f)?.addEventListener('click', () => {
      const ab = s.estado === 'abierta', campo = (id, t, v) => `<label for="${id}">${t}</label><input id="${id}" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles value="${v ?? ''}">`;
      abrir(`<h2 id="dlg-t">${ab ? 'Cerrar salida' : 'Corregir kilometraje'}</h2>${ab ? `<p>Salió con ${num(s.km_inicial)} km. Si el conductor tiene remisiones sin enviar, llegan después y quedan por revisar.</p>` : campo('k-i', 'Kilometraje al salir', num(s.km_inicial))}
        ${campo('k-f', 'Kilometraje al llegar', ab ? '' : num(s.km_final))}<label for="k-m">${ab ? 'Nota (opcional)' : 'Motivo'}</label><input id="k-m" class="campo" maxlength="200" autocomplete="off">${pie('Guardar')}`, async (g) => {
        const fin = numeroDe($('#k-f', g)), m = $('#k-m', g).value.trim();
        if (ab) await rpc('rem_volver', { p_id: s.id, p_km: fin, p_hora: new Date().toISOString(), p_nota: m || null });
        else await rpc('rem_corregir_km', { p_id: s.id, p_inicial: numeroDe($('#k-i', g)), p_final: fin, p_motivo: m });
        refrescar('Guardado.');
      }, true);
    });
  };
  const eventosHistorial = () => {
    $('#h-controles').hidden = !jefe; $('#h-recientes').hidden = jefe;
    const verSal = (id) => verSalida([...H.lista, ...V.abiertas].find((x) => x.id === id));
    $('#h-abiertas').addEventListener('click', (e) => { const b = e.target.closest('[data-sal]'); if (b) verSal(b.dataset.sal); });
    $('#h-mes').value = hoyStr().slice(0, 7); $('#h-mes').max = hoyStr().slice(0, 7);
    $('#h-mes').addEventListener('change', cargarHistorial);
    $('#h-buscar').addEventListener('input', pintarHistorial);
    $('#h-que').addEventListener('click', (e) => {
      const b = e.target.closest('[data-que]'); if (!b) return;
      $$('[data-que]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      H.que = b.dataset.que; $('#h-buscar').placeholder = H.que === 'remisiones' ? 'Buscar número, PROV, cliente o placa' : 'Buscar conductor o placa'; cargarHistorial();
    });
    $('#historial').addEventListener('click', (e) => {
      const b = e.target.closest('[data-rem],[data-sal]'); if (!b) return;
      if (b.dataset.rem) verRemision((jefe ? H.lista : mio().rems).find((x) => x.id === b.dataset.rem)); else verSal(b.dataset.sal);
    });
  };

  /* ---------- Arranque ---------- */
  $('#sesion').addEventListener('click', () => { mostrar('entrar'); $('#en-clave').focus(); });
  Z.sesion({ etiqueta: 'Remisiones', app: 'remisiones', cache: 'rem_', sinSenal: true,
    // Con entregas por enviar no se cierra la sesión: se quedarían en el celular sin que nadie las vea
    antesDeSalir: async () => {
      if (yo && Q.cuantas(cola())) await reintentar();
      const n = yo ? Q.cuantas(cola()) : 0;
      if (n) avisar(`Tiene ${plural(n, 'registro', 'registros')} por enviar. Busque señal y espere a que diga «En línea» antes de cerrar la sesión.`, 'mal');
      return !n;
    },
    alEntrar: async (cliente, p, j) => {
      if (yo) return location.reload(); // entró otra vez porque la sesión se había vencido
      sb = cliente; yo = p; jefe = j; admin = p.rol === 'admin'; await iniciarApp();
    } });
  // Para abrir sin señal. Solo cubre esta página; las demás siguen igual.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', { scope: './remisiones.html' }).catch((e) => console.warn('[Remisiones] sin modo sin señal', e));
})();
