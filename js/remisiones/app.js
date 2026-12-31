/* Servisol Group · Servicios (salidas de los vehículos, kilometraje y entrega del cliente)
   - Entra con la misma cuenta de la página. Lo usan el administrador y quien tenga el
     puesto "remisiones" en Usuarios.
   - Los datos están en Supabase (tablas web.rem_*). Todo cambio pasa por funciones del servidor
     (supabase/17, 18, 72, 77, 78, 79, 81 y 82), que revisan el permiso. Ocultar botones aquí es solo comodidad.
   - Lo del conductor se guarda primero en el celular (js/remisiones/cola.js) y luego se envía. El número lo pone
     el servidor; mientras tanto se usa un código provisional (PROV-7F3A) sacado de su UUID.
   - El conductor ve un servicio a la vez y termina el día. El carro y los servicios los pone el gerente: él no escoge, ni crea clientes, ni pide correcciones (SQL 96). Nunca ve plata.
   - Lo que está escribiendo queda en un borrador: Atrás, recargar o la cámara no se lo borran.
   - Lo del jefe está aparte: vivo.js, asignar.js, ventas.js, documentos.js, reportes.js y ajustes.js. El comprobante de entrega, en evidencia.js. Las cuentas, en calculos.js. */
(() => {
  'use strict';
  const Z = window.Zona, R = window.RemReportes, C = window.RemCalculos, Q = window.RemCola, E = window.RemEvidencia;
  const TRANSPORTADOR = 'Servisol Group';
  const { $, $$, esc, soloNum, num, TZ, hoyStr, hora, cuando, plural, sinTildes, avisar, ocupado, mostrar, ponerEstado } = Z;
  const placaTxt = (p) => (/^[A-Z]{3}\d{3}$/.test(p) ? p.slice(0, 3) + '-' + p.slice(3) : p);
  const chapa = (p) => `<span class="chapa">${esc(placaTxt(p))}</span>`;
  const cantidadDe = (v, unidad) => C.cantidad(v, unidad).n ?? null; // 40 · 7,5 · 1.200 · 40 m3

  const IC = {
    vivo: '<circle cx="12" cy="12" r="2.5"/><path d="M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16"/>',
    imprimir: '<path d="M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z"/>',
    viaje: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    historial: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
    reportes: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    ajustes: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    asignar: '<path d="M9 4h6v3H9zM9 5H6v16h12V5h-3M9 14l2 2 4-4"/>',
    ventas: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
    clientes: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c0-4 3-6 6.500-6s6.500 2 6.500 6M16 5a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .8 3.500 2.600 3.500 5.500"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
    atras: '<path d="m15 6-6 6 6 6"/>',
    mapa: '<path d="M12 21s7-6.500 7-11.500a7 7 0 0 0-14 0C5 14.500 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>',
    llamar: '<path d="M6 3h4l2 5-2.500 1.500a11 11 0 0 0 5 5L16 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z"/>',
    problema: '<path d="M12 3 2 20h20zM12 10v4M12 17v.5"/>',
    campana: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7z"/><path d="M10 20.500a2.200 2.200 0 0 0 4 0"/>',
    base: '<path d="M3 11 12 4l9 7v9H3zM9 20v-6h6v6"/>',
  };
  const ic = Z.iconos(IC);

  /* ---------- Estado ---------- */
  const VACIO = { vehiculos: [], clientes: [], servicios: [], siguiente: null, ajustes: {}, salidas: [], remisiones: [], enRuta: [], asignaciones: [], correcciones: [] };
  let sb = null, yo = null, jefe = false, admin = false, D = VACIO, vista = 'viaje', cargado = false;
  let paso = 'inicio', verRem = null, trabajo = null, comp = null, elegida = null, luego = null; // luego: el servicio de otro carro que sigue al dejar este. Pasos del conductor: inicio, nueva, remision, lista, volver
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
    FALTA_NUMERO: 'Falta el número con el que empiezan los servicios. El administrador lo escribe en Ajustes.',
    TIENE_REMISIONES: 'Esa salida tiene servicios. Primero hay que anularlos.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    PLACA_NO_VALIDA: 'Esa placa no es válida: use de 3 a 9 letras y números.',
    YA_EXISTE: 'Ya hay uno con ese nombre.',
    NUMERO_NO_VALIDO: 'Escriba un número válido.',
    YA_FACTURADA: 'Ese servicio ya está facturado. Primero cambie su facturación.',
    ESTA_ANULADA: 'Ese servicio está anulado.',
    FALTA_FACTURA: 'Escriba el número de la factura.',
    FECHA_NO_VALIDA: 'La fecha no puede ser de un día que no ha llegado.',
    FALTA_MANTENIMIENTO: 'Escriba cada cuántos km se hace (de 100 a 500.000) y en qué km fue el último.',
    FALTA_QUIEN: 'Elija el conductor.',
    FALTA_CARRO: 'Elija el vehículo.',
    LLENADERO_SOLO_M3: 'El Llenadero mide en m³. Ponga «m³» en «Se mide en».',
    CARGA_SIN_TERMINAR: 'Ese servicio todavía no ha terminado.',
    CARRO_NO_ASIGNADO: 'Ese carro no se lo han asignado para hoy. Hable con su gerente.',
    NO_ASIGNADA: 'Ese servicio no lo tiene asignado. Hable con su gerente.',
    MAPA_NO_VALIDO: 'Ese no es un enlace de Google Maps. En Google Maps toque Compartir → Copiar enlace y péguelo.',
    TRABAJO_CERRADO: 'Ese servicio ya se hizo o la canceló el gerente.',
    FALTA_FALLA: 'Marque qué tiene el carro.',
    CLIENTE_NO_ESTA: 'Ese cliente no está en la lista. Agréguelo en Clientes.',
    FOTO_NO_SUBE: 'El servidor no recibió la foto.',
    VARIOS_CLIENTES: 'Escoja servicios de un solo cliente.',
    FACTURA_DE_OTRO: 'Ese número de factura ya es de otro cliente.',
    FACTURA_COBRADA: 'Esa factura ya está pagada. Primero quite el pago.',
    ESTADO_NO_VALIDO: 'Elija el estado de la facturación.',
    PRECIO_NO_VALIDO: 'Escriba el valor.',
    FALTA_TIPO_CLIENTE: 'Elija si el cliente es a crédito o de contado.',
    DIAS_NO_VALIDOS: 'Escriba en cuántos días paga, de 0 a 365.',
    FALTA_MEDIO: 'Elija cómo pagó.',
    YA_PAGADA: 'Ese servicio ya está pagado.',
    PAGO_DE_MAS: 'Es más de lo que falta por pagar de ese servicio.',
    SERVICIO_EN_USO: 'Hay servicios pendientes con ese servicio. Termínelas o cámbieles el servicio primero.',
    FALTA_CATEGORIA: 'Elija qué fue el gasto.',
    SALIDA_DE_OTRO_CARRO: 'Esa salida es de otro vehículo.',
    FALTA_DUENO: 'Elija de quién es el documento.',
    FALTA_TIPO: 'Elija el documento. Si es otro, escriba cuál.',
    FALTA_VENCIMIENTO: 'Escriba cuándo vence. No puede ser antes de que se expidió.',
    ARCHIVO_GRANDE: 'El archivo pesa más de 5 MB.',
    FOTO_NO_VALIDA: 'Ese archivo no es una foto que se pueda leer.',
    PERIODO_NO_VALIDO: 'Elija un período de máximo 400 días.',
    FALTA_81: 'Falta actualizar Servicios en Supabase (archivo 81). Avísele al administrador.',
    AVISOS_SIN_INSTALAR: 'Falta instalar los avisos en Supabase (archivos 80 y 82, y la función avisos).',
    PERMISO_NEGADO: 'El celular no dio permiso para mostrar avisos. Actívelo en los ajustes del navegador.',
    CELULAR_NO_VALIDO: 'Este navegador no sirve para recibir avisos. Use Chrome en Android o la pantalla de inicio en iPhone.',
    AVISO_NO_SALIO: 'No se pudo enviar el aviso de prueba. Intente otra vez.',
    NUMERO_USADO: 'Ese número es menor que el de un servicio ya hecho.',
  };
  const sinInstalar = Z.sinInstalar;
  const deServidor = Z.errores(ERRORES, { etiqueta: 'Servicios', instalar: 'Falta instalar Servicios en Supabase (archivos 17, 18, 72, 77, 78, 79, 83, 96, 97, 98, 99 y 106).' }), textoError = (e) => e?.texto || deServidor(e);
  const rpc = (nombre, datos) => Z.rpc(sb, nombre, datos, 15000);
  const ventana = Z.ventana(textoError), { dlg, pie } = ventana;
  const abrir = (...a) => { guardia(); return ventana.abrir(...a); };
  /* El botón Atrás del celular cierra la ventana o vuelve al inicio de «Mi día», en vez de salirse de la página.
     Se pone una sola marca en el historial; cuando se gasta, el siguiente Atrás sí sale. */
  const guardia = () => { if (!history.state?.rem) history.pushState({ rem: 1 }, ''); };
  window.addEventListener('popstate', () => {
    if (!yo || history.state?.rem) return;
    if (dlg.open) { if (!$('[aria-busy="true"]', dlg)) dlg.close(); if (vista === 'viaje' && paso !== 'inicio') guardia(); } else if (vista === 'viaje' && paso !== 'inicio') irPaso('inicio'); else if (vista !== primera()) irA(primera());
  });
  const primera = () => (jefe ? 'vivo' : 'viaje');
  // Una pregunta con respuestas claras. Devuelve la que tocó, o null si cerró. La primera es la recomendada.
  const preguntar = (titulo, texto, botones) => new Promise((ok) => {
    let r = null;
    const { f } = abrir(`<h2 id="dlg-t">${titulo}</h2><p>${texto}</p><div class="dlg-acc2">${botones.map(([k, t], i) => `<button type="button" class="btn btn--${i ? 'claro' : 'rojo'} btn--bloque btn--alto" data-r="${k}">${t}</button>`).join('')}</div>`, () => false, true);
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) { r = b.dataset.r; dlg.close(); } });
    dlg.addEventListener('close', () => ok(r), { once: true });
  });
  const pedirMotivo = (titulo, texto, boton, hacer) => abrir(`<h2 id="dlg-t">${titulo}</h2><p>${texto}</p>
    <label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off">${pie(boton)}`, async (f) => {
    const m = $('#x-motivo', f).value.trim();
    if (m.length < 3) throw new Error('FALTA_MOTIVO');
    await hacer(m);
  }, true);
  // Los kilómetros se ven con puntos: 84.210. El decimal del tablero no entra: después de la coma no se escribe más
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-miles]')) return;
    const { n, decimal } = C.kmEscrito(e.target.value), v = n.slice(0, 7);
    e.target.value = v ? num(v) + (decimal ? ',' : '') : '';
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
    if (t === 'salir') return rpc('rem_salir', { p_id: d.id, p_placa: d.placa, p_servicio: d.servicio, p_km: d.km, p_hora: d.hora, p_sin_senal: !!tarde, ...(d.motivo ? { p_motivo: d.motivo } : {}) });
    if (t === 'cliente') return rpc('rem_cliente_nuevo', { p_nombre: d.nombre, p_direccion: d.direccion, p_ciudad: d.ciudad, p_telefono: d.telefono });
    if (t === 'volver') return rpc('rem_volver', { p_id: d.id, p_km: d.km, p_hora: d.hora, p_nota: d.nota || null, p_sin_senal: !!tarde });
    if (t === 'falla') return (async () => { if (d.foto) await E.subir(sb, `fallas/${d.id}/foto.jpg`, E.archivoDe(d.foto));
      return rpc('rem_preoperacional', { p_id: d.id, p_placa: d.placa, p_todo_bien: d.bien, p_fallas: d.fallas, p_nota: d.nota, p_grave: d.grave, p_salida: d.salida || null, p_hora: d.hora }); })();
    if (t === 'problema') return (async () => { if (d.foto) await E.subir(sb, `fallas/${d.id}/foto.jpg`, E.archivoDe(d.foto));
      try { return await rpc('rem_problema', { p_id: d.id, p_salida: d.salida, p_fallas: d.fallas, p_nota: d.nota, p_grave: d.grave, p_hora: d.hora, p_lat: d.gps?.lat ?? null, p_lng: d.gps?.lng ?? null }); }
      catch (e) { if (!sinInstalar(e)) throw e; } // sin el 81 llega como una falla del carro
      return rpc('rem_preoperacional', { p_id: d.id, p_placa: d.placa, p_todo_bien: false, p_fallas: d.fallas, p_nota: d.nota, p_grave: d.grave, p_salida: d.salida, p_hora: d.hora }); })();
    if (t === 'kmsalida') return rpc('rem_corregir_km_salida', { p_id: d.id, p_km: d.km, p_motivo: d.motivo }).catch((e) => { throw sinInstalar(e) ? Object.assign(new Error('FALTA_81'), { code: 'P0001' }) : e; });
    if (t === 'evidencia') return (async () => { for (const k of ['firma', 'foto']) if (d[k]) await E.subir(sb, `entregas/${d.remision}/${k}.jpg`, E.archivoDe(d[k]));
      return rpc('rem_evidencia', { p_id: d.remision, p_recibe: d.recibe, p_cedula: d.cedula, p_lat: d.gps?.lat ?? null, p_lng: d.gps?.lng ?? null, p_precision: d.gps?.precision ?? null, p_ubicacion_en: d.gps?.en ?? null }); })();
    if (t === 'correccion') return rpc('rem_pedir_correccion', { p_id: d.id, p_remision: d.remision, p_que: d.que, p_nota: d.nota });
    if (t === 'trabajo') return rpc('rem_trabajo', { p_id: d.trabajo, p_remision: d.remision || null });
    if (t === 'impresion') return rpc('rem_impresa', { p_id: d.remision, p_veces: d.veces });
    return rpc('rem_crear', { p_id: d.id, p_salida: d.salida, p_cliente: d.cliente, p_direccion: d.direccion, p_ciudad: d.ciudad,
      p_telefono: d.telefono, p_transportador: d.transportador, p_items: d.items, p_observaciones: d.observaciones, p_hora: d.hora, p_codigo: d.prov || null, p_salida_datos: d.datos ? { ...d.datos, tarde: !!tarde } : null });
  };
  const primero = (r, lista) => [r, ...lista.filter((x) => x.id !== r.id)];
  const aplicar = (op, r) => {
    if (op.t === 'cliente') { if (r) D = { ...D, clientes: primero(r, D.clientes) }; }
    else if (op.t === 'remision') D = { ...D, remisiones: primero(r, D.remisiones) };
    else if (op.t === 'impresion') D = { ...D, remisiones: D.remisiones.map((x) => (x.id === op.d.remision ? { ...x, impresiones_count: r } : x)) };
    else if (op.t === 'evidencia') D = { ...D, remisiones: D.remisiones.map((x) => (x.id === r.id ? r : x)) };
    else if (op.t === 'correccion') D = { ...D, correcciones: primero(r, D.correcciones) };
    else if (op.t === 'trabajo') D = { ...D, asignaciones: D.asignaciones.map((x) => (x.id === r.id ? r : x)) };
    else if (['salir', 'volver', 'kmsalida'].includes(op.t)) D = { ...D, salidas: primero(r, D.salidas), vehiculos: op.t === 'volver' ? D.vehiculos.map((v) => (v.placa === r.placa ? { ...v, km: r.km_final } : v)) : D.vehiculos };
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
  // Toda entrega que se quedó en el celular lleva su código provisional
  const ponerProvisional = async () => { for (const x of cola().filter((o) => o.t === 'remision' && !o.d.prov)) await Q.cambiar(x.k, { d: { ...x.d, prov: C.codigoProvisional(x.d.id) } }); };
  const reintentar = async () => { for (const x of cola().filter((o) => o.error)) await Q.cambiar(x.k, { error: null, tarde: true }); return ponerse(); };
  // Solo una salida que quedó vacía. Los servicios no se pueden borrar desde aquí.
  const descartar = (k) => {
    const op = cola().find((x) => x.k === k); if (!op || !Q.puedeDescartar(op, cola())) return;
    abrir(`<h2 id="dlg-t">¿Quitar esta salida?</h2><p>No tiene servicios. Se quita de este celular para que pueda iniciar otra vez.</p>${pie('Quitar')}`, async () => {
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
      if (t === 'kmsalida') { if (salida?.id === d.id) salida = { ...salida, km_inicial: d.km }; }
      else if (t === 'salir') { if (salida?.id !== d.id) salida = { id: d.id, placa: d.placa, servicio: d.servicio, km_inicial: d.km, km_motivo: d.motivo || '', km_sugerido: km[d.placa], salio_en: d.hora, estado: 'abierta', pend: true }; ocupados.delete(d.placa); }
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
    // Cada servicio trae su carro. Con el que ya lleva se entrega de una vez; para otro, primero deja este
    const listo = (a) => !!salida && (!a.placa || a.placa === salida.placa), aqui = trabajos.filter(listo);
    return { salida, salidas, rems, km, ocupados, correcciones, trabajos, aqui, listo };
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
    mostrar('app'); armar(); estadoRed(); irA(primera());
    if (!jefe) celu.apagar().catch(() => {}); // un conductor en un celular que usaba un jefe: aquí ya no llegan los avisos
    navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data === 'ver-vivo' && jefe) { dlg.close(); irA('vivo'); } });
    await reintentar();
    setInterval(() => { if (!document.hidden && navigator.onLine) alDia(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) alDia(); });
    abrirDelQr();
  };
  // Cada 30 segundos y al volver a la pestaña: lo propio y, si es jefe, lo de TODOS
  const alDia = () => Promise.all([ponerse(), jefe && cargarVivo(), jefe && vista === 'ventas' && !document.activeElement?.closest('#ventas input') && ven.cargar(), jefe && vista === 'clientes' && !document.activeElement?.closest('#clientes input') && cli.cargar(), jefe && vista === 'reportes' && !document.activeElement?.closest('#reportes select, #reportes input') && rep.cargar()]);
  // El QR del tiquete abre ese servicio
  const abrirDelQr = async () => {
    const id = new URLSearchParams(location.search).get('v'); if (!/^[0-9a-f-]{36}$/i.test(id || '')) return;
    history.replaceState(null, '', location.pathname);
    try { const r = mio().rems.find((x) => x.id === id) || await leer(sb.from('rem_remisiones').select('*').eq('id', id).maybeSingle()); if (r) verRemision(r); else avisar('Ese servicio no está guardado o no es suyo.', 'mal'); }
    catch { avisar('No se pudo buscar el servicio. Revise la señal.', 'mal'); }
  };
  /* Los avisos al celular (solo jefes): SQL 82 y función "avisos". Usan lo mismo del Parqueadero. */
  const A = window.ParqAvisos, celu = A.celular({ sb: () => sb, rpc, app: 'remisiones', pagina: 'entregas.html', sw: 'sw.js', pre: 'rem_avisos_' });
  const ventanaAvisos = async () => {
    const falla = { candado: 'Los avisos necesitan la dirección que empieza por https.', inicio: 'En iPhone, toque Compartir → Agregar a inicio, abra Servicios desde ese ícono y enciéndalos ahí.',
      navegador: 'Este navegador no recibe avisos. Use Chrome.', bloqueado: 'Los avisos están bloqueados en este navegador. Permítalos en los ajustes del sitio y recargue.' }[A.impide(window)];
    const { f, vigente } = abrir(`<h2 id="dlg-t">Avisos al celular</h2><label class="marca"><input type="checkbox" data-celu disabled><span>Avisarme en este celular</span></label>
      <p class="nota">${falla || `Le llega al momento si se hace un servicio urgente o si un carro pasa ${plural(ajustes().horas_sin_entrega, 'hora', 'horas')} sin entregar.`}</p>
      <p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro btn--bloque" data-cerrar>Cerrar</button></div>`, () => false, true);
    const caja = $('[data-celu]', f), est = $('.estado', f);
    const leerAviso = async () => { const s = await celu.actual(), r = await rpc('rem_avisos_estado', { p_endpoint: s?.endpoint || null }); if (vigente()) { caja.checked = !!s && r.mio; caja.disabled = !!falla; } };
    const intentar = async (hacer) => { try { await hacer(); } catch (e) { if (vigente()) est.textContent = sinInstalar(e) ? ERRORES.AVISOS_SIN_INSTALAR : textoError(e); } };
    caja.addEventListener('change', async () => {
      const si = caja.checked; caja.disabled = true; est.textContent = '';
      await intentar(async () => { await (si ? celu.encender() : celu.apagar()); avisar(si ? 'Avisos encendidos. Le llegó uno de prueba.' : 'Avisos apagados en este celular.', 'ok'); });
      if (vigente()) await leerAviso().catch(() => { caja.checked = !si; caja.disabled = false; });
    });
    await intentar(leerAviso);
  };
  const armar = () => {
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente' : 'Conductor');
    Z.pestanas(jefe ? [['vivo', 'En vivo'], ['asignar', 'Asignar'], ['historial', 'Historial'], ['clientes', 'Clientes'], ['ventas', 'Ventas'], ['reportes', 'Reportes'], ['ajustes', 'Ajustes']].filter(([x]) => !OCULTAS.includes(x)) : [['viaje', 'Mi día'], ['historial', 'Mis servicios']], ic);
    $('#app').classList.toggle('app--conductor', !jefe);
    if (jefe) Z.barraAdmin(yo, 'remisiones');
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; if (b.dataset.tab !== primera()) guardia(); irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { if ((await Promise.all([reintentar(), jefe && cargarVivo()]))[0]) avisar('Lista actualizada.'); else avisar('No se pudo actualizar.', 'mal'); });
    Z.menuCuenta(); window.Firma?.iniciar(sb, yo);
    document.addEventListener('mi-firma', () => { if (envio?.donde.isConnected && $('[data-envio]', envio.donde)) { $('[data-envio]', envio.donde).outerHTML = botonesEnvio(); prepararEnvio(envio.r, envio.donde); } }); // el PDF ya armado se hace de nuevo con la firma
    document.addEventListener('click', (e) => { if (e.target.closest('[data-crear-firma]')) window.Firma.abrir(); });
    $('#titulo-sub').textContent = Z.hoyLargo();
    eventosViaje(); eventosHistorial(); if (jefe) eventosJefe();
  };
  // Secciones guardadas por ahora: no salen en el menú, pero todo lo suyo sigue funcionando. Para mostrarlas, saque su nombre de aquí
  const OCULTAS = ['ventas', 'reportes'];
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    if (v === 'historial' && jefe) cargarHistorial();
    if (v === 'reportes') rep.cargar(); if (v === 'ventas') ven.cargar(); if (v === 'clientes') cli.cargar();
    if (jefe) cargarVivo();
    pintar(); window.scrollTo(0, 0);
  };
  const pintar = () => {
    if (!yo) return;
    if (vista === 'viaje') pintarViaje(); else if (vista === 'ajustes') aju.pintar(); else if (vista === 'vivo') vivo.pintar(); else if (vista === 'asignar') asig.pintar(); else if (vista === 'ventas') ven.pintar(); else if (vista === 'clientes') cli.pintar(); else if (vista === 'historial' && !jefe) pintarRecientes();
  };

  /* =========================================================
     1 · MI DÍA: escoger el servicio, salir con el km del carro, entregar y decir en cuánto lo dejó
     ========================================================= */
  const irPaso = (p, a = null) => { if (p !== 'inicio') guardia(); paso = p; trabajo = a; luego = null; pintarViaje(true); window.scrollTo(0, 0); };
  /* --- Borrador: lo que va escribiendo queda en el celular hasta que se guarda (12 horas). No incluye la firma ni las fotos. --- */
  const claveB = () => 'rem_borrador_' + yo.id, CAMPOS = ['n-km', 'n-mot', 'v-km', 'v-nota', 'r-can', 'r-obs', 'p-nom', 'p-ced'];
  let poniendo = false;
  const borrador = () => { try { const b = JSON.parse(localStorage.getItem(claveB())), m = mio(), s = m.salida; return b && (b.paso !== 'nueva' || (b.placa && m.trabajos.find((a) => a.id === b.trabajo)?.placa === b.placa)) && ['nueva', 'remision', 'volver'].includes(b.paso) && (b.paso !== 'remision' || b.trabajo) && Date.now() - b.en < 432e5 && (b.salida || null) === (s?.id || null) ? b : null; } catch { return null; } };
  const quitarBorrador = () => localStorage.removeItem(claveB());
  const apuntar = () => {
    const f = $('#viaje form'); if (!f || poniendo) return;
    const campos = Object.fromEntries(CAMPOS.map((k) => ['#' + k, $('#' + k, f)]).filter(([, x]) => x).map(([k, x]) => [k, x.type === 'checkbox' ? x.checked : x.value]));
    const b = { en: Date.now(), paso: f.dataset.form, salida: mio().salida?.id || null, trabajo: trabajo?.id || null, cliente: trabajo?.cliente || '', placa: f.dataset.placa || null, campos };
    try { localStorage.setItem(claveB(), JSON.stringify(b)); } catch {}
  };
  const ponerBorrador = (caja) => {
    const b = borrador(); if (!b || b.paso !== paso || (b.trabajo || null) !== (trabajo?.id || null)) return;
    poniendo = true;
    try {
      for (const [k, v] of Object.entries(b.campos)) { const x = $(k, caja); if (!x) continue; if (x.type === 'checkbox') x.checked = v; else x.value = v; x.dispatchEvent(new Event(x.type === 'checkbox' ? 'change' : 'input', { bubbles: true })); }
    } finally { poniendo = false; }
  };
  const QUE_BORRADOR = { nueva: 'Estaba por salir a un servicio.', volver: 'Estaba escribiendo en cuánto dejó el carro.' };
  const htmlBorrador = () => { const b = borrador(); if (!b) return ''; const c = b.cliente;
    return `<div class="alerta borrador"><b>${QUE_BORRADOR[b.paso] || `Tiene un servicio sin guardar${c ? ': ' + esc(c) : '.'}`}</b><div class="acc"><button type="button" class="btn btn--pet btn--bloque btn--alto" data-seguir>Seguir donde iba</button><button type="button" class="enlace" data-olvidar>Borrar lo escrito</button></div></div>`; };
  const htmlTrabada = () => cola().filter((x) => x.error).map((x) => `<div class="alerta alerta--mal"><b>${{ salir: 'El servidor no recibió la salida.', falla: 'La revisión del carro no se ha podido enviar.', problema: 'El aviso del problema no se ha podido enviar.', kmsalida: 'El cambio del kilometraje no se ha podido enviar.', evidencia: 'La firma o la foto no se ha podido enviar.', correccion: 'El pedido de corrección no se ha podido enviar.', remision: `El servicio de ${esc(x.d.cliente)} no se ha podido enviar.` }[x.t] || 'Algo no se ha podido enviar.'}</b> ${esc(x.error)}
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

  const mismo = (a, b) => sinTildes(a).trim() === sinTildes(b).trim();
  const pintarViaje = (forzar = false) => {
    const caja = $('#viaje');
    // Mientras se llena un formulario no se vuelve a dibujar, para no borrar lo escrito
    if (!forzar && ['nueva', 'remision', 'volver'].includes(paso) && caja.dataset.paso === paso) return;
    const m = mio();
    if (['remision', 'volver'].includes(paso) && !m.salida) paso = 'inicio';
    if ((['remision', 'nueva'].includes(paso) && !trabajo) || (paso === 'nueva' && m.salida)) paso = 'inicio';
    const actual = m.rems.find((r) => r.id === verRem);
    // El servicio lista ya está en pantalla con su número: no hay nada nuevo que dibujar
    const marca = paso === 'lista' && actual?.numero ? `lista-${verRem}-${actual.estado}` : paso;
    if (!forzar && marca !== paso && caja.dataset.paso === marca) return;
    caja.dataset.paso = marca;
    caja.innerHTML = { inicio: htmlInicio, nueva: htmlNueva, remision: htmlRemision, lista: htmlLista, volver: htmlVolver }[paso](m);
    if (paso === 'lista') prepararEnvio(actual, caja);
    if (paso === 'remision') { comp = E.montar($('#comp')); comp.usar(E.politica(D.ajustes, D.clientes.find((c) => c.id === trabajo.cliente_id || mismo(c.nombre, trabajo.cliente)))); }
    ponerBorrador(caja);
  };
  const cab = (t) => `<div class="cab-paso"><button type="button" class="atras" data-paso="inicio" aria-label="Volver">${ic('atras')}</button><h2>${t}</h2></div>`;

  const paraCuando = (f) => { const n = C.entreDias(hoyStr(), f); return n <= 0 ? '' : n === 1 ? 'Mañana' : f.split('-').reverse().join('/'); };
  const donde = (a) => [a.direccion, a.ciudad].filter(Boolean).join(', ');
  const queLleva = (a) => [a.cantidad ? `${num(a.cantidad)} ${a.unidad}` : '', a.servicio].filter(Boolean).join(' · ');
  const etqTrabajo = (a) => `${a.prioridad === 'alta' ? '<span class="badge badge--mal">Urgente</span>' : ''}${paraCuando(a.fecha) ? `<span class="badge">${paraCuando(a.fecha)}</span>` : ''}`;
  const deCarro = (placa) => D.vehiculos.find((v) => v.placa === placa)?.descripcion || '';
  // Un servicio a la vez: el que escogió, el que ya empezó, uno del carro que lleva o el primero de la lista
  const htmlProxima = (m) => {
    const l = m.trabajos, a = l.find((x) => x.id === elegida) || m.aqui.find((x) => x.estado === 'en_curso') || m.aqui[0] || l[0]; if (!a) return '';
    const s = m.salida, va = m.listo(a), falta = C.entreDias(hoyStr(), a.fecha) > 0;
    const otras = l.filter((x) => x.id !== a.id), dir = donde(a), mapa = va ? C.enlaceMapa(a.mapa) || (dir ? 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dir) : '') : '';
    const boton = va ? `<button type="button" class="btn btn--rojo btn--bloque btn--alto" data-trabajo="${esc(a.id)}">${ic('ok')}<span>Ya entregué</span></button>`
      : !a.placa ? '<p class="alerta">Este servicio no tiene carro. Hable con su gerente.</p>'
      : falta ? `<p class="nota nota--0">Este servicio es para otro día (${paraCuando(a.fecha).toLowerCase()}).</p>`
      : `${s ? `<p class="nota nota--0">Va en otro carro. Primero se escribe en cuánto dejó el ${esc(placaTxt(s.placa))}.</p>` : ''}<button type="button" class="btn btn--rojo btn--bloque btn--alto" data-servicio="${esc(a.id)}">${ic('viaje')}<span>${s ? `Cambiar al ${esc(placaTxt(a.placa))}` : 'Salir a este servicio'}</span></button>`;
    return `<article class="tarjeta proxima"><small class="proxima__t">${va && a.estado === 'en_curso' ? 'Va para' : 'Próximo servicio'}${l.length > 1 ? ` · faltan ${l.length}` : ''}</small><b class="proxima__c">${esc(a.cliente)}</b>${etqTrabajo(a) ? `<div class="chips">${etqTrabajo(a)}</div>` : ''}
        ${queLleva(a) ? `<p class="proxima__q">${esc(queLleva(a))}</p>` : ''}${dir ? `<p>${esc(dir)}</p>` : ''}${a.nota ? `<p class="alerta">${esc(a.nota)}</p>` : ''}${a.del_llenadero ? '<p class="nota nota--0">El agua se carga en el Llenadero. Pida que la anoten antes de salir.</p>' : ''}
        ${!va && a.placa ? `<div class="ruta"><small>${esc(deCarro(a.placa) || 'Carro')}</small>${chapa(a.placa)}</div>` : ''}
        ${mapa || a.telefono ? `<div class="${mapa && a.telefono ? 'dos' : ''}">${mapa ? `<a class="btn btn--claro btn--bloque btn--alto" href="${esc(mapa)}" target="_blank" rel="noopener" data-voy="${esc(a.id)}">${ic('mapa')}<span>Cómo llegar</span></a>` : ''}
          ${a.telefono ? `<a class="btn btn--claro btn--bloque btn--alto" href="tel:${esc(a.telefono.replace(/[^0-9+]/g, ''))}" aria-label="Llamar al cliente">${ic('llamar')}<span>Llamar</span></a>` : ''}</div>` : ''}
        ${boton}</article>
      ${otras.length ? `<div class="tarjeta"><h2 class="t-sigue">Siguen</h2><div class="lista">${otras.map((x) => `<button type="button" class="fila fila--btn" data-elegir="${esc(x.id)}"><span class="fila__d"><b>${esc(x.cliente)}</b><small>${esc([queLleva(x), donde(x)].filter(Boolean).join(' · '))}</small></span>${etqTrabajo(x)}${x.placa ? chapa(x.placa) : ''}</button>`).join('')}</div><p class="nota">¿Va primero para otro? Tóquelo.</p></div>` : ''}`;
  };
  const htmlInicio = (m) => {
    if (!cargado) return '<p class="vacio">Cargando…</p>';
    const s = m.salida, nombre = esc(yo.nombre.trim().split(' ')[0]);
    if (s) {
      const rs = m.rems.filter((r) => r.salida_id === s.id), hechas = rs.filter((r) => r.estado === 'vigente').length, dias = C.entreDias(hoyStr(s.salio_en), hoyStr());
      return `${htmlTrabada()}
        ${dias > 0 ? `<div class="alerta alerta--mal"><b>Esta salida es de ${dias === 1 ? 'ayer' : `hace ${dias} días`}.</b> Si ya volvió a la base, escriba en cuánto dejó el carro.<div class="acc"><button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="volver">Ya volví a la base</button></div></div>` : ''}${htmlBorrador()}
        <div class="tarjeta ruta"><div><b>${nombre}, va en ruta</b><small>Salió ${esc(cuando(s.salio_en).replace('Hoy', 'hoy'))}</small><small>${num(s.km_inicial)} km al salir</small></div>${chapa(s.placa)}</div>
        ${htmlProxima(m)}
        ${m.trabajos.length ? '' : '<div class="tarjeta"><b class="t-paso">No tiene más servicios</b><p class="nota nota--0">Cuando vuelva a la base, escriba en cuánto dejó el carro.</p></div>'}
        <div class="acc">
          <button type="button" class="btn btn--${m.trabajos.length ? 'claro' : 'rojo'} btn--bloque btn--alto" data-paso="volver">${ic('base')}<span>Ya volví a la base</span></button></div>
        <h2 class="t-sec">${dias > 0 ? 'Servicios de esa salida' : 'Servicios hechos'} <small>${num(hechas)}</small></h2>
        <div class="tarjeta lista">${rs.map(filaMia).join('') || '<p class="vacio">Todavía no ha entregado.</p>'}</div>`;
    }
    const activos = D.vehiculos.filter((v) => v.activo).length;
    const falta = [!activos && 'agregar los vehículos', D.siguiente == null && 'escribir el último número del talonario'].filter(Boolean);
    return `${htmlTrabada()}
      <h2 class="t-grande">Hola, ${nombre}</h2>
      ${falta.length ? `<div class="alerta">${jefe ? 'Antes de empezar falta:' : 'Servicios todavía no está listo. Al administrador le falta:'}<ul class="pasos-falta">${falta.map((x) => `<li>${x}</li>`).join('')}</ul>${jefe ? '<div class="acc"><button type="button" class="btn btn--pet btn--chico" data-tab="ajustes">Ir a Ajustes</button></div>' : ''}</div>` : ''}${htmlBorrador()}
      ${htmlProxima(m) || '<div class="tarjeta"><b class="t-paso">No tiene servicios para hoy</b><p class="nota nota--0">Su gerente le asigna los servicios y el carro. Cuando lo haga, aparecen aquí.</p></div>'}`;
  };

  /* --- Antes de salir --- */
  const opServicios = (sel) => D.servicios.filter((s) => s.activo || s.nombre === sel).map((s) => `<option data-u="${esc(s.unidad)}"${s.nombre === sel ? ' selected' : ''}>${esc(s.nombre)}</option>`).join('');
  // El km ya viene puesto: si el tablero marca eso, solo toca salir. Si lo cambia, dice por qué
  const htmlNueva = (m) => {
    const a = trabajo, v = D.vehiculos.find((x) => x.placa === a.placa), km = m.km[a.placa] ?? 0;
    // Sin señal el dato puede ser viejo: solo se bloquea con señal
    const no = !navigator.onLine ? '' : v?.en_mantenimiento ? 'Ese carro está en mantenimiento.' : m.ocupados.has(a.placa) ? 'Ese carro lo tiene otra persona en ruta.' : '';
    return `<form data-form="nueva" data-placa="${esc(a.placa)}" class="pila" novalidate>${cab('Salir al servicio')}
    <div class="tarjeta proxima"><b class="proxima__c">${esc(a.cliente)}</b>${queLleva(a) ? `<p class="proxima__q">${esc(queLleva(a))}</p>` : ''}${donde(a) ? `<p>${esc(donde(a))}</p>` : ''}
      <div class="ruta"><small>${esc(v?.descripcion || 'Carro')}</small>${chapa(a.placa)}</div></div>
    ${no ? `<div class="alerta alerta--mal"><b>${no}</b> Hable con su gerente.</div>` : ''}
    <div class="tarjeta"><label for="n-km">Kilometraje del carro</label><div class="con-u"><input id="n-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles data-sug="${km}" value="${km ? num(km) : ''}"><span>km</span></div>
      <p class="nota" id="n-nota">${textoKm(km ? num(km) : '', km)}</p>
      <div data-motivo hidden><label for="n-mot">¿Por qué lo cambia?</label><input id="n-mot" class="campo" maxlength="200" autocomplete="off" placeholder="El carro salió y no se anotó"></div></div>
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto" data-iniciar${no ? ' disabled' : ''}>Salir a este servicio</button><p class="nota nota--0 nota--c">La hora de salida se guarda sola</p></div></form>`;
  };
  const textoKm = (escrito, sug) => {
    if (escrito.endsWith(',')) return 'Así está bien: el último numerito del tablero no se escribe.';
    const v = soloNum(escrito);
    return !sug ? 'Este carro todavía no tiene kilometraje registrado. Escriba lo que marca el tablero.' : Number(v) === sug && v !== '' ? 'Así quedó la última vez. Si el tablero marca otra cosa, cámbielo.' : `La última vez quedó en ${num(sug)} km.`;
  };

  /* --- Entrega al cliente --- */
  // El cliente, la dirección y el servicio los puso el gerente: aquí solo se confirma la cantidad
  const htmlRemision = () => { const a = trabajo; return `<form data-form="remision" class="pila" novalidate>${cab('Servicio')}
    <div class="tarjeta proxima"><b class="proxima__c">${esc(a.cliente)}</b>${donde(a) ? `<p>${esc(donde(a))}</p>` : ''}${a.nota ? `<p class="alerta">${esc(a.nota)}</p>` : ''}</div>
    <div class="tarjeta"><label for="r-can">Cantidad de ${esc(a.servicio)}</label><div class="con-u"><input id="r-can" class="campo campo--num" inputmode="decimal" autocomplete="off" maxlength="10" value="${a.cantidad ? num(a.cantidad) : ''}"><span>${esc(a.unidad)}</span></div></div>
    <div class="tarjeta"><label for="r-obs">Observaciones (opcional)</label><textarea id="r-obs" class="campo" maxlength="300" placeholder="8 viajes de 5 m³"></textarea></div>
    ${E.html()}
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Guardar servicio</button><p class="nota nota--0 nota--c">La hora se guarda sola</p></div></form>`; };

  /* --- Entrega lista --- */
  const htmlLista = (m) => {
    const r = m.rems.find((x) => x.id === verRem);
    if (!r) { paso = 'inicio'; return htmlInicio(m); }
    return `<div class="lista-num">${ic('ok')}${r.numero ? `<small>Servicio No.</small><b>${r.numero}</b>${r.codigo_provisional ? `<small>Provisional: ${esc(r.codigo_provisional)}</small>` : ''}` : `<small>Código provisional</small><b>${esc(r.codigo_provisional || '')}</b><small>Guardada en este celular</small>`}</div>
      ${r.numero ? '' : `<div class="alerta">Se envía sola cuando vuelva la señal y ahí sale el número oficial. Con este código también se puede buscar.</div>${htmlTrabada()}`}
      <div class="tarjeta">${detalle(r)}</div>
      <div class="acc"><button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="inicio">${ic('ok')}<span>Listo, seguir</span></button></div>
      ${botonesEnvio()}`;
  };
  const detalle = (r) => [['Cliente', r.cliente], ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Hora de salida', r.salio_en ? hora(r.salio_en) : ''], ['Hora de entrega', cuando(r.entregado_en)]]
    .map(([a, b]) => `<div class="co-l"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  /* Imprimir y compartir. De la segunda vez en adelante el tiquete dice COPIA. */
  const claveVeces = () => 'rem_veces_' + yo.id;
  const veces = () => { try { return JSON.parse(localStorage.getItem(claveVeces())) || {}; } catch { return {}; } };
  const vecesDe = (r) => Math.max(r.impresiones_count || 0, veces()[r.id] || 0);
  const imprimirRem = async (r) => {
    const n = vecesDe(r), s = [...mio().salidas, mio().salida].find((x) => x?.id === r.salida_id);
    try { if (await window.RemTiquete.imprimir(r, { ajustes: ajustes(), copia: n > 0, km: s?.km_inicial }) !== 'puente' && window.ServisolImpresora.hayPuente()) return; } // en la app: canceló, no cuenta como impreso
    catch (e) { console.warn('[Servicios] imprimir', e); return avisar('No se pudo imprimir. Use Compartir.', 'mal'); }
    try { localStorage.setItem(claveVeces(), JSON.stringify({ ...Object.fromEntries(Object.entries(veces()).slice(-200)), [r.id]: n + 1 })); } catch {}
    await Q.poner('impresion', { remision: r.id, veces: n + 1 }, true); enviar();
    $$(`[data-imprimir="${r.id}"] span`).forEach((x) => { x.textContent = 'Reimprimir (COPIA)'; });
  };
  const botonesEnvio = () => `<div class="acc" data-envio><button type="button" class="btn btn--pet btn--bloque btn--alto" data-imprimir>${ic('imprimir')}<span>Imprimir tiquete</span></button>
    <button type="button" class="btn btn--claro btn--bloque btn--alto" data-compartir disabled>${ic('wa')}<span>Compartir con el cliente</span></button>
    <a class="enlace" data-ver-pdf target="_blank" rel="noopener" hidden>Ver PDF</a>${window.Firma?.puede() && !window.Firma.mia() ? '<button type="button" class="enlace" data-crear-firma>Registrar mi firma para que salga en el tiquete</button>' : ''}<p class="estado" role="alert"></p></div>`;
  /* El PDF se arma antes de tocar el botón: el celular solo deja compartir justo al tocar */
  let urlPdf = null, envio = null; // envio: lo que se está mostrando, por si cambia la firma
  const prepararEnvio = async (r, donde) => {
    const caja = $('[data-envio]', donde); if (!r || !caja) return;
    envio = { r, donde };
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
        window.open('https://wa.me/?text=' + encodeURIComponent(`Servisol Group: servicio ${window.RemTiquete.titulo(r)}.`), '_blank', 'noopener');
        avisar('El PDF se descargó. Adjúntelo en WhatsApp.');
      });
    } catch (e) { console.warn('[Servicios] PDF', e); if (caja.isConnected) $('.estado', caja).textContent = 'No se pudo armar el PDF. Puede imprimir el tiquete.'; }
  };

  /* --- De vuelta en la base --- */
  const htmlVolver = (m) => `<form data-form="volver" class="pila" novalidate>${cab('Dejar el carro')}
    <div class="tarjeta"><div class="ruta"><div><small>Kilometraje al salir</small><b id="v-ini">${num(m.salida.km_inicial)} km</b></div>${chapa(m.salida.placa)}</div>
      <label for="v-km">¿En cuánto dejó el carro?</label><div class="con-u"><input id="v-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><span>km</span></div></div>
    <div class="tarjeta recorrido"><small>Recorrido</small><b id="v-rec">–</b><small>${plural(m.rems.filter((r) => r.salida_id === m.salida.id && r.estado === 'vigente').length, 'servicio hecho', 'servicios hechos')}</small></div>
    ${m.rems.some((r) => r.salida_id === m.salida.id && r.estado === 'vigente') ? '' : '<div class="tarjeta"><label for="v-nota">¿Por qué no hizo servicios?</label><input id="v-nota" class="campo" maxlength="200" autocomplete="off" placeholder="El cliente canceló"></div>'}
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Guardar</button></div></form>`;

  const eventosViaje = () => {
    const caja = $('#viaje');
    const notaKm = () => { const i = $('#n-km'), sug = Number(i.dataset.sug || 0), v = numeroDe(i); $('#n-nota').textContent = textoKm(i.value, sug); $('[data-motivo]', caja).hidden = !sug || v == null || v === sug; };
    caja.addEventListener('click', (e) => {
      if (e.target.closest('form')) setTimeout(apuntar, 0);
      const t = (s) => e.target.closest(s);
      let b;
      if ((b = t('[data-paso]')) && b !== caja) return irPaso(b.dataset.paso);
      if ((b = t('[data-trabajo]'))) { const a = mio().trabajos.find((x) => x.id === b.dataset.trabajo); if (!a) return pintarViaje(); return irPaso('remision', a); }
      // «Cómo llegar» abre el mapa y le dice al jefe para dónde va
      if ((b = t('[data-voy]'))) { const a = mio().trabajos.find((x) => x.id === b.dataset.voy); elegida = a?.id; if (a?.estado === 'pendiente') Q.poner('trabajo', { trabajo: a.id }, true).then(enviar); return; }
      if ((b = t('[data-elegir]'))) { elegida = b.dataset.elegir; pintarViaje(true); return window.scrollTo(0, 0); }
      // Sale con el carro de ese servicio. Si lleva otro, primero dice en cuánto lo dejó y después sigue con este
      if ((b = t('[data-servicio]'))) { const m = mio(), a = m.trabajos.find((x) => x.id === b.dataset.servicio); if (!a?.placa) return pintarViaje(true); elegida = a.id; if (!m.salida) return irPaso('nueva', a); irPaso('volver'); luego = a.id; return; }
      if (t('[data-seguir]')) { const x = borrador(), a = x?.trabajo ? mio().trabajos.find((y) => y.id === x.trabajo) : null; if (x?.trabajo && !a) { quitarBorrador(); return pintarViaje(true); } return x && irPaso(x.paso, a); }
      if (t('[data-olvidar]')) { quitarBorrador(); return pintarViaje(true); }
      if ((b = t('[data-rem]'))) return verRemision(mio().rems.find((r) => r.id === b.dataset.rem));
      if (t('[data-reintentar]')) return reintentar();
      if ((b = t('[data-descartar]'))) return descartar(b.dataset.descartar);
    });
    const quitarErrores = () => $$('.error-campo', caja).forEach((x) => x.remove());
    const recorridoYa = () => { const v = numeroDe($('#v-km')), k = mio().salida?.km_inicial; $('#v-ini').textContent = num(k) + ' km'; $('#v-rec').textContent = v != null && v >= k ? num(v - k) + ' km' : '–'; };
    /* El km de la salida quedó mal: se corrige aquí mismo y el conductor puede terminar. El jefe lo ve en la auditoría. */
    const corregirSalida = (s, km, f) => {
      const tope = C.topes(D.ajustes, D.vehiculos.find((v) => v.placa === s.placa)).salida, cabe = (x) => x > 0 && x <= km, tal = [Math.floor(s.km_inicial / 10), s.km_sugerido].find((x) => cabe(x) && km - x <= tope) ?? (cabe(s.km_sugerido) ? s.km_sugerido : null);
      abrir(`<h2 id="dlg-t">¿Cuánto marcaba al salir?</h2><p>Quedó escrito ${num(s.km_inicial)} km. Ahora marca ${num(km)}.</p><label for="k-s">Kilometraje al salir</label><div class="con-u"><input id="k-s" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles value="${tal ? num(tal) : ''}"><span>km</span></div>${pie('Guardar y terminar')}`, async (g) => {
        const v = numeroDe($('#k-s', g)); if (v == null) throw new Error('FALTA_KM');
        if (v > km) { $('.estado', g).textContent = `Tiene que ser menos de ${num(km)}, lo que marca ahora.`; return false; }
        await guardar('kmsalida', { id: s.id, km: v, motivo: `El conductor lo escribió mal al salir: ${num(s.km_inicial)}` });
        recorridoYa(); setTimeout(() => f.requestSubmit(), 0);
      }, true);
    };
    caja.addEventListener('input', (e) => {
      if (e.target.id === 'n-km') notaKm();
      if (e.target.id === 'v-km') recorridoYa();
      e.target.classList.remove('falta'); quitarErrores(); apuntar();
    });
    caja.addEventListener('change', apuntar);
    caja.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, b = $('button[type=submit]', f), est = $('.estado', f);
      if (b.disabled) return;
      // El error sale pegado a lo que falta, no solo junto al botón
      const mal = (txt, campo) => {
        quitarErrores(); est.textContent = txt; if (!campo) return;
        const p = document.createElement('p'); p.className = 'error-campo'; p.textContent = txt; (campo.closest('.con-u') || campo).after(p);
        campo.classList.add('falta'); campo.focus({ preventScroll: true }); campo.scrollIntoView({ block: 'center' });
      };
      const hora0 = new Date().toISOString(), s = mio().salida, sigue = luego;
      let t, d, anexos = [];
      const topesDe = (placa) => C.topes(D.ajustes, D.vehiculos.find((v) => v.placa === placa));
      const otra = (campo) => { campo.classList.add('falta'); campo.focus(); campo.select?.(); };
      if (f.dataset.form === 'nueva') {
        const placa = f.dataset.placa, iKm = $('#n-km'); let km = numeroDe(iKm);
        if (mio().trabajos.find((x) => x.id === trabajo.id)?.placa !== placa) { quitarBorrador(); avisar('Su gerente cambió este servicio. Revíselo.', 'mal'); return irPaso('inicio'); }
        if (km == null) return mal(ERRORES.FALTA_KM, iKm);
        // Un número raro casi siempre está mal escrito: se pregunta en una ventana, con el número grande
        const sug = Number(iKm.dataset.sug || 0), raro = C.kmRaro(km, sug, topesDe(placa).salto);
        if (raro) {
          const r = await preguntar(`¿El tablero marca ${num(km)} km?`, `La última vez marcaba <b>${num(sug)}</b>. Son ${num(Math.abs(raro.dif))} km ${raro.dif < 0 ? 'menos' : 'más'}.`, [...(raro.tal ? [['tal', `No, marca ${num(raro.tal)}`]] : []), ['no', 'Corregir el número'], ['si', `Sí, marca ${num(km)}`]]);
          if (r === 'tal') { km = raro.tal; iKm.value = num(km); notaKm(); apuntar(); } else if (r !== 'si') return otra(iKm);
        }
        const motivo = sug && km !== sug ? $('#n-mot').value.trim() : '';
        if (sug && km !== sug && motivo.length < 3) return mal('Escriba por qué cambia el kilometraje.', $('#n-mot'));
        t = 'salir'; d = { id: crypto.randomUUID(), placa, servicio: '', km, motivo, hora: hora0 };
        anexos.push(['trabajo', { trabajo: trabajo.id }]);
      } else if (!s) { return mal(ERRORES.SIN_SALIDA); }
      else if (f.dataset.form === 'volver') {
        const km = numeroDe($('#v-km'));
        if (km == null) return mal(ERRORES.FALTA_KM, $('#v-km'));
        const iKm = $('#v-km'), hechas = mio().rems.filter((r) => r.salida_id === s.id && r.estado === 'vigente').length, dif = km - s.km_inicial;
        if (dif < 0) {
          const r = await preguntar('Uno de los dos números está mal', `Al salir quedó en <b>${num(s.km_inicial)}</b> y ahora escribió <b>${num(km)}</b>. ¿Cuál está mal?`, [['no', `El de ahora: ${num(km)}`], ['salida', `El de la salida: ${num(s.km_inicial)}`]].sort((a) => (a[0] === 'salida' && C.kmRaro(s.km_inicial, s.km_sugerido, topesDe(s.placa).salto) ? -1 : 0)));
          return r === 'salida' ? corregirSalida(s, km, f) : r === 'no' ? otra(iKm) : null;
        }
        const nota = $('#v-nota')?.value.trim() || '';
        if ($('#v-nota') && nota.length < 3) return mal('Escriba por qué no hizo servicios.', $('#v-nota'));
        if (dif > topesDe(s.placa).salida) {
          const r = await preguntar(`¿Recorrió ${num(dif)} km?`, `Salió con ${num(s.km_inicial)} y ahora marca ${num(km)}.`, [['no', 'Corregir el de ahora'], ['salida', 'El de la salida quedó mal'], ['si', `Sí, recorrí ${num(dif)} km`]]);
          if (r === 'salida') return corregirSalida(s, km, f); if (r !== 'si') return otra(iKm);
        }
        if (!dif && hechas && await preguntar(`¿Volvió con los mismos ${num(km)} km?`, `Hizo ${plural(hechas, 'servicio', 'servicios')}, así que el tablero debió cambiar.`, [['no', 'Mirar el tablero otra vez'], ['si', 'Sí, marca lo mismo']]) !== 'si') return otra(iKm);
        t = 'volver'; d = { id: s.id, km, nota, hora: hora0 };
      } else {
        const a = trabajo, iCant = $('#r-can'), { n: cantidad, falta } = C.cantidad(iCant.value, a.unidad); if (falta) return mal(falta, iCant);
        const normal = C.cantidadNormal(a.servicio, D.servicios.find((x) => x.nombre === a.servicio)?.tope_cantidad, mio().rems, a.cantidad);
        if (normal && cantidad > normal && await preguntar(`¿Entregó ${num(cantidad)} ${esc(a.unidad)}?`, `Es mucho para ${esc(a.servicio)}.${a.cantidad ? ` Su jefe asignó ${num(a.cantidad)}.` : ''}`, [['no', 'Corregir la cantidad'], ['si', `Sí, fueron ${num(cantidad)} ${esc(a.unidad)}`]]) !== 'si') return otra(iCant);
        const items = [{ servicio: a.servicio, cantidad, unidad: a.unidad }];
        // Parecida a una que ya hizo: se pregunta, pero no se bloquea
        const hace = C.repetida({ cliente: a.cliente, items, salida: s.id }, mio().rems, Date.now(), ajustes().minutos_repetida);
        if (hace != null) {
          const r = await preguntar('¿Es otro viaje?', `${hace ? `Hace ${hace} min` : 'Hace un momento'} ya guardó este mismo servicio.`, [['si', 'Sí, es otro viaje'], ['no', 'No, ya estaba guardada']]);
          if (r === 'no') { quitarBorrador(); return irPaso('inicio'); } if (r !== 'si') return;
        }
        const ev = await comp.leer(); if (ev?.falta) return mal(ev.falta, ev.campo);
        t = 'remision';
        d = { id: crypto.randomUUID(), salida: s.id, cliente: a.cliente, direccion: a.direccion, ciudad: a.ciudad, telefono: '',
          transportador: TRANSPORTADOR, items, observaciones: $('#r-obs').value.trim(), hora: hora0, datos: { placa: s.placa, km: s.km_inicial, hora: s.salio_en, trabajo: a.id } };
        if (ev) anexos.push(['evidencia', { remision: d.id, ...ev }]);
        anexos.push(['trabajo', { trabajo: a.id, remision: d.id }]);
      }
      if (b.disabled) return; // otro toque mientras se leía la foto
      ocupado(b, true); est.textContent = '';
      try {
        const ya = await guardar(t, d, anexos); quitarBorrador(); if (t === 'remision') elegida = null;
        if (t === 'remision') { verRem = d.id; irPaso('lista'); }
        else { const a = t === 'volver' && sigue ? mio().trabajos.find((x) => x.id === sigue) : null; irPaso(a?.placa ? 'nueva' : 'inicio', a); avisar(ya ? (t === 'salir' ? 'Buen viaje.' : `El ${placaTxt(s.placa)} quedó en ${num(d.km)} km.`) : 'Guardado en el celular. Se envía cuando haya señal.', 'ok'); }
      } catch (err) { est.textContent = err.texto || textoError(err); }
      finally { ocupado(b, false); }
    });
  };

  /* =========================================================
     2 · HISTORIAL
     ========================================================= */
  let H = { que: 'remisiones', lista: [], listo: false }, pedidoH = 0;
  /* Lo del jefe. V trae lo que no puede quedar escondido por la fecha: salidas abiertas y lo que está por revisar */
  let V = { abiertas: [], ultimas: [], remisiones: [], revisar_remisiones: [], revisar_salidas: [], km: [], fallas: [], problemas: [], correcciones: [], asignaciones: [], conductores: [], documentos: [] }, vistoEn = null, rep = null, vivo = null, aju = null, asig = null, ven = null, cli = null, docs = null, carpeta = null;
  // Los documentos (SOAT y demás) no se usan: V.documentos queda vacío
  let pidiendoV = null;
  const cargarVivo = () => (pidiendoV = pidiendoV || (async () => {
    try { const [a, b] = await Promise.all([rpc('rem_vivo'), rpc('rem_vivo_operacion')]), cargas = await rpc('rem_cargas').catch((e) => { console.warn('[Servicios] cargas', e); return V.cargas || []; }); V = { ...V, ...a, ...b, cargas }; vistoEn = Date.now(); }
    catch (e) { console.warn('[Servicios] en vivo', e); if (sinInstalar(e)) fallo(textoError(e)); }
    finally { pidiendoV = null; }
    ponerAlDia(); $('#h-abiertas').innerHTML = abiertasHtml();
    if (vista === 'vivo') vivo.pintar(); if (vista === 'asignar') asig.pintar(); if (vista === 'ajustes') aju.pintar(); if (vista === 'reportes') rep.pintar();
  })());
  const ponerAlDia = () => $$('[data-al-dia]').forEach((x) => { x.textContent = vistoEn ? `Actualizado a las ${hora(vistoEn)}` : 'Sin actualizar todavía'; x.classList.toggle('vieja', !!vistoEn && Date.now() - vistoEn > 90000); });
  // El contexto que comparten las partes del jefe
  const eventosJefe = () => {
    const K = { sb, yo, admin, rpc, abrir, pie, confirmado, pedirMotivo, numeroDe, textoError, chapa, placaTxt, ic, todas, leer, filaRem, abiertasHtml, cantidadDe, co, refrescar, cargar, cargarVivo, ajustes, irA, avisar,
      datos: () => D, vivo: () => V, cargado: () => cargado, alDia: () => ponerAlDia(), abrirRem: verRemision, abrirSal: verSalida, sumarCambio: () => { cambio++; } };
    docs = K.docs = window.RemDocumentos.montar(K); ven = window.RemVentas.montar(K); cli = window.RemClientes.montar(K); vivo = window.RemVivo.montar(K); aju = window.RemAjustes.montar(K); rep = R.montar(K); asig = window.RemAsignar.montar(K); carpeta = window.RemCarpeta.montar(K); K.abrirOtro = verAlerta; K.verAvisos = ventanaAvisos; K.telefono = telefonoDe;
    document.addEventListener('click', async (e) => { const b = e.target.closest('[data-actualizar]'); if (!b) return; ocupado(b, true); await alDia(); ocupado(b, false); });
  };
  const haceDias = (t) => Math.round((Date.parse(hoyStr()) - Date.parse(hoyStr(t))) / 864e5);
  const abiertasHtml = () => !V.abiertas.length ? '' : `<section class="tarjeta sin-cerrar"><h2>Salidas sin cerrar <small>todas las fechas</small></h2><div class="lista">${V.abiertas.map((s) => { const n = haceDias(s.salio_en);
    return `<button type="button" class="fila fila--btn" data-sal="${esc(s.id)}">${chapa(s.placa)}<span class="fila__d"><b>${esc(s.conductor_nombre)}</b><small>Salió ${esc(cuando(s.salio_en))}</small></span><span class="badge badge--${n ? 'mal' : 'co'}">${n ? 'Hace ' + plural(n, 'día', 'días') : 'En ruta'}</span></button>`; }).join('')}</div></section>`;
  // Después de cambiar algo se vuelve a leer lo que está en pantalla
  const refrescar = (t) => { cambio++; cargar(); cargarVivo(); carpeta?.revisar(); if (vista === 'historial') cargarHistorial(); if (vista === 'reportes') rep.refrescar(); if (vista === 'ventas') ven.cargar(); if (vista === 'clientes') cli.cargar(); avisar(t, 'ok'); };
  const pintarRecientes = () => { $('#historial').innerHTML = mio().rems.slice(0, 20).map(filaMia).join('') || '<p class="vacio">Todavía no ha hecho servicios.</p>'; };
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
      $('#h-resumen').textContent = plural(ls.filter((r) => r.estado === 'vigente').length, 'servicio', 'servicios');
      $('#historial').innerHTML = ls.map(filaRem).join('') || `<p class="vacio">${q ? 'Nada coincide con la búsqueda.' : 'No hay servicios en este mes.'}</p>`;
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
    const p = E.politica(D.ajustes, D.clientes.find((c) => c.id === r.cliente_id)), falta = jefe && r.numero && r.estado === 'vigente' ? [p.foto === 'obligatorio' && !r.foto_entrega_url && !r.foto_archivada_en && 'la foto', p.gps === 'obligatorio' && r.lat == null && 'la ubicación'].filter(Boolean) : [];
    return `${falta.length ? `<div class="alerta">Falta ${falta.join(' y ')}.</div>` : ''}${im(r.firma, r.firma_url, 'Firma de quien recibió')}${im(r.foto, r.foto_entrega_url, 'Foto del servicio')}${jefe && r.foto_archivada_en && !r.foto_entrega_url ? `<p class="nota">La foto ya no está en la página: quedó en ${r.foto_archivada_por ? 'la carpeta del computador' : 'Google Drive'}.</p>` : ''}${mapa}`;
  };
  /* --- Correcciones: el conductor ya no las pide (SQL 96); las que quedaron pendientes las resuelve el jefe --- */
  const QUE = { cliente: 'El cliente', direccion: 'La dirección', servicio: 'El servicio', cantidad: 'La cantidad', repetida: 'Está repetida', otro: 'Otra cosa' };
  const avisoCorreccion = (r) => { const c = !jefe && correccionDe(r); return !c ? '' : c.estado === 'pendiente' ? `<div class="alerta"><b>Corrección pedida.</b> ${esc(c.nota)}</div>` : `<div class="alerta alerta--${c.estado === 'rechazada' ? 'mal' : 'ok'}"><b>${c.estado === 'rechazada' ? 'No se corrigió.' : 'Corrección aprobada.'}</b> ${esc(c.respuesta)}</div>`; };
  const corregir = (r, nota = '', que = '') => {
    // Pidieron cambiar la cantidad: se deja puesta la que escribieron, para que el jefe la revise
    const pide = que === 'cantidad' && r.items.length === 1 ? cantidadDe(nota.match(/\d[\d.,]*/)?.[0].replace(/[.,]$/, '')) : null;
    const { f } = abrir(`<h2 id="dlg-t">Corregir la No. ${r.numero}</h2>${nota ? `<div class="alerta"><b>Pidieron:</b> ${esc(nota)}${pide ? `<br>Ya quedó puesta la cantidad ${num(pide)}. Revísela.` : ''}</div>` : ''}
      <label for="o-cli">Cliente</label><select id="o-cli" class="campo">${D.clientes.filter((c) => c.activo || c.id === r.cliente_id).map((c) => `<option${c.id === r.cliente_id ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select>
      <div class="dos dos--txt"><div><label for="o-dir">Dirección</label><input id="o-dir" class="campo" maxlength="120" autocomplete="off" value="${esc(r.direccion)}"></div><div><label for="o-ciu">Ciudad</label><input id="o-ciu" class="campo" maxlength="60" autocomplete="off" value="${esc(r.ciudad)}"></div></div>
      ${r.items.map((i, n) => `<div class="dos dos--txt" data-it><div><label for="o-s${n}">Servicio</label><select id="o-s${n}" class="campo" data-s>${D.servicios.some((s) => s.nombre === i.servicio) ? '' : `<option data-u="${esc(i.unidad)}" selected>${esc(i.servicio)}</option>`}${opServicios(i.servicio)}</select></div><div><label for="o-c${n}">Cantidad</label><input id="o-c${n}" class="campo" inputmode="decimal" autocomplete="off" data-c value="${num(pide || i.cantidad)}"></div></div>`).join('')}
      <label for="o-obs">Observaciones</label><input id="o-obs" class="campo" maxlength="300" autocomplete="off" value="${esc(r.observaciones)}"><label for="o-mot">Motivo</label><input id="o-mot" class="campo" maxlength="200" autocomplete="off" value="${esc(nota.slice(0, 200))}">${pie('Guardar')}`, async (g) => {
      const items = $$('[data-it]', g).map((x) => ({ servicio: $('[data-s]', x).value, unidad: $('[data-s]', x).selectedOptions[0].dataset.u, cantidad: cantidadDe($('[data-c]', x).value, $('[data-s]', x).selectedOptions[0].dataset.u) }));
      if (items.some((i) => !i.cantidad)) throw new Error('FALTA_CANTIDAD');
      await rpc('rem_corregir_remision', { p_id: r.id, p_cliente: $('#o-cli', g).value, p_direccion: $('#o-dir', g).value, p_ciudad: $('#o-ciu', g).value, p_items: items, p_observaciones: $('#o-obs', g).value, p_motivo: $('#o-mot', g).value }); refrescar('Servicio corregido.');
    });
    return f;
  };
  const verCorreccion = (c) => {
    const r = c.remision, { f } = abrir(`<h2 id="dlg-t">Corregir la No. ${c.numero}</h2>${co([['Pide', c.conductor_nombre], ['Qué está mal', QUE[c.que]], ['Cómo debe quedar', c.nota], ['Cliente', r.cliente], ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Entrega', cuando(r.entregado_en)]])}
      <div class="dlg-acc2"><button type="button" class="btn btn--pet btn--bloque" data-si>Corregir</button><button type="button" class="btn btn--claro btn--bloque" data-anula>Anular el servicio</button><button type="button" class="enlace enlace--rojo" data-no>Rechazar</button></div><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    $('[data-si]', f).addEventListener('click', () => corregir(r, c.nota, c.que)); $('[data-anula]', f).addEventListener('click', () => anularRem(r));
    $('[data-no]', f).addEventListener('click', () => pedirMotivo('¿Rechazar el pedido?', 'El conductor ve el motivo.', 'Rechazar', async (m) => { await rpc('rem_resolver_correccion', { p_id: c.id, p_aprobar: false, p_respuesta: m }); refrescar('Pedido rechazado.'); }));
  };
  const telefonoDe = (id) => String(V.conductores.find((c) => c.id === id)?.telefono || '').replace(/[^0-9+]/g, '');
  const enlaceMapa = (l, t) => `<a class="enlace" href="https://www.google.com/maps?q=${Number(l.lat)},${Number(l.lng)}" target="_blank" rel="noopener">${t}</a>`;
  const verFalla = (x) => {
    if (!x) return avisar('Eso ya se atendió.');
    const tel = telefonoDe(x.conductor), { f } = abrir(`<h2 id="dlg-t">${x.en_ruta ? (x.grave ? 'No puede seguir:' : 'Problema en ruta:') : x.grave ? 'Falla grave en' : 'Falla en'} ${esc(placaTxt(x.placa))}</h2>${co([['Reportó', x.conductor_nombre], ['Cuándo', cuando(x.hecho_en)], ['Qué tiene', x.fallas.join(', ')], ['Nota', x.nota], ['¿Salió así?', x.en_ruta ? '' : x.salida_id ? 'Sí' : 'No']])}${x.lat != null ? enlaceMapa(x, 'Ver dónde está') : ''}${x.foto_url ? `<img class="miniatura" data-ruta="${esc(x.foto_url)}" alt="Foto de la falla">` : ''}
      <div class="dlg-acc2"${x.atendida_en ? ' hidden' : ''}>${tel ? `<a class="btn btn--${x.en_ruta ? 'rojo' : 'claro'} btn--bloque" href="tel:${tel}">${ic('llamar')}<span>Llamar a ${esc(x.conductor_nombre.split(' ')[0])}</span></a>` : ''}<button type="button" class="btn btn--${x.en_ruta ? 'claro' : 'rojo'} btn--bloque" data-taller-ya>Pasar a mantenimiento</button><button type="button" class="btn btn--claro btn--bloque" data-lista>${x.en_ruta ? 'Ya lo atendí' : 'Ya se arregló'}</button></div><p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    E.mostrar(sb, f);
    const va = (taller) => async (e) => { ocupado(e.currentTarget, true); const b = e.currentTarget; try { await rpc('rem_atender_falla', { p_id: x.id, p_taller: taller }); $('#dlg').close(); refrescar(taller ? 'Quedó en mantenimiento.' : 'Falla atendida.'); } catch (err) { $('.estado', f).textContent = textoError(err); ocupado(b, false); } };
    $('[data-taller-ya]', f).addEventListener('click', va(true)); $('[data-lista]', f).addEventListener('click', va(false));
  };
  // El agua que cargó en el Llenadero contra la que entregó (SQL 99)
  const verCarga = (c) => {
    if (!c) return;
    const fin = !['pendiente', 'en_curso'].includes(c.estado), m3 = (n) => (n == null ? 'Sin anotar' : `${num(n)} m³`);
    abrir(`<h2 id="dlg-t">Agua de ${esc(c.cliente)}</h2>${co([['Servicio', c.numero ? `No. ${c.numero}` : { cancelada: 'Cancelada', en_curso: 'En curso' }[c.estado] || 'Pendiente'], ['Conductor', c.conductor], ['Carro', placaTxt(c.placa)], ['Asignado', c.asignado ? m3(c.asignado) : ''],
      ['Cargó en el Llenadero', m3(c.cargado)], ['Entregó', c.entregado == null ? '' : m3(c.entregado)], ['Lo anotó', c.anoto && `${c.anoto} · ${cuando(c.cargado_en)}`]])}
      <p class="nota">${c.cargado == null ? 'Pídale al Llenadero que anote la carga: todavía le sale en «Servicios por cargar».' : 'En el Llenadero queda lo que cargó. Al cliente se le cobra lo que se entregó.'}</p>${fin ? pie('Ya lo revisé', 'Cerrar') : '<div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>'}`, async () => {
      if (!fin) return false; await rpc('rem_carga_revisada', { p_id: c.id }); refrescar('Quedó revisada.');
    }, true);
  };
  const verAlerta = (ir) => { if (ir.carga) verCarga(V.cargas.find((x) => x.id === ir.carga)); else if (ir.falla) verFalla([...V.fallas, ...(V.problemas || [])].find((x) => x.id === ir.falla)); else if (ir.tab) irA(ir.tab); else if (ir.correccion) verCorreccion(V.correcciones.find((x) => x.id === ir.correccion)); else if (ir.documento) docs.abrir(ir.documento); };
  const anularRem = (r) => pedirMotivo(`¿Anular el servicio No. ${r.numero}?`, 'El número no se vuelve a usar.', 'Anular', async (m) => { await rpc('rem_anular', { p_id: r.id, p_motivo: m }); refrescar('Servicio anulado.'); });
  const verRemision = (r) => {
    if (!r) return;
    const vig = r.estado === 'vigente';
    const { f } = abrir(`<h2 id="dlg-t">${r.numero ? 'Servicio No. ' + r.numero : esc(r.codigo_provisional || 'Servicio por enviar')}</h2>
      ${vig ? '' : quienAnulo(r)}${porRevisar(r)}
      ${co([['Código provisional', r.numero && r.codigo_provisional], ['Cliente', r.cliente], ['Dirección', r.direccion], ['Ciudad', r.ciudad], ...(jefe ? [['Teléfono', D.clientes.find((c) => c.id === r.cliente_id)?.telefono], ['Transportador', r.transportador], ['Conductor', r.conductor_nombre]] : []), ['Placa', placaTxt(r.placa)],
        ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Salida', r.salio_en && hora(r.salio_en)], ['Entrega', cuando(r.entregado_en)], ['Observaciones', r.observaciones], ['Recibió', [r.recibe_nombre, r.recibe_cedula && 'C.C. ' + r.recibe_cedula].filter(Boolean).join(' · ')], ...(jefe ? [['Veces impreso', r.impresiones_count || '']] : [])])}<div data-fac></div>
      ${comprobante(r)}${r.numero ? '' : '<div class="alerta">El número oficial sale cuando se envíe.</div>'}${avisoCorreccion(r)}${botonesEnvio()}
      ${jefe && r.numero && vig ? '<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-corregir>Corregir datos</button><button type="button" class="btn btn--claro btn--bloque" data-facturar>Cambiar facturación</button><button type="button" class="enlace enlace--rojo" data-anular>Anular servicio</button></div>' : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    prepararEnvio(r, f); alRevisar(f, r); E.mostrar(sb, f);
    $('[data-corregir]', f)?.addEventListener('click', () => corregir(r));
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
  // Los servicios (y los problemas) de una salida, dentro de su ventana
  const entregasDe = async (s, f) => {
    const caja = $('[data-entregas]', f); if (!caja) return;
    try {
      const ab = jefe && s.estado === 'abierta', l = ab ? V.remisiones.filter((r) => r.salida_id === s.id) : await leer(sb.from('rem_remisiones').select('*').eq('salida_id', s.id).order('entregado_en', { ascending: false }));
      const pro = (V.problemas || []).filter((x) => x.salida_id === s.id); if (!caja.isConnected) return;
      caja.innerHTML = l.map(filaRem).join('') + pro.map((x) => `<button type="button" class="fila fila--btn" data-pro="${esc(x.id)}"><span class="punto punto--mal" aria-hidden="true"></span><span class="fila__d"><b>${esc(x.fallas.join(', '))}</b><small>${esc(cuando(x.hecho_en))}${x.atendida_en ? ' · atendido' : ''}</small></span></button>`).join('') || '<p class="vacio">No hizo servicios.</p>';
      caja.addEventListener('click', (e) => { const b = e.target.closest('[data-rem],[data-pro]'); if (!b) return; if (b.dataset.rem) verRemision(l.find((x) => x.id === b.dataset.rem)); else verFalla(pro.find((x) => x.id === b.dataset.pro)); });
    } catch { if (caja.isConnected) caja.innerHTML = '<p class="vacio">No se pudo cargar.</p>'; }
  };
  const verSalida = (s) => {
    if (!s) return;
    const { f } = abrir(`<h2 id="dlg-t">Salida de ${esc(placaTxt(s.placa))}</h2>
      ${s.estado === 'anulada' ? quienAnulo(s) : ''}${porRevisar(s)}
      ${co([['Conductor', s.conductor_nombre], ['Servicio', s.servicio], ['Salió', cuando(s.salio_en)], ['Volvió', s.volvio_en && cuando(s.volvio_en)], ['Km al salir', num(s.km_inicial)],
        ['Diferencia con lo último registrado', s.km_salto ? `${s.km_salto > 0 ? '+' : ''}${num(s.km_salto)} km` : ''], ['Por qué cambió el km', s.km_motivo], ['Km al llegar', s.km_final != null ? num(s.km_final) : ''], ['Recorrido', s.km_final != null ? num(s.km_final - s.km_inicial) + ' km' : ''],
        ['Kilometraje revisado', s.km_revisado_en && `${s.km_revisado_por_nombre} · ${cuando(s.km_revisado_en)}`], ['Se envió sin señal', s.sin_senal ? 'Sí' : ''], ['Nota', s.nota_cierre], ['La cerró', s.cerrada_por && s.cerrada_por !== s.conductor ? `${s.cerrada_por_nombre} · ${cuando(s.cerrada_en)}` : '']])}
      ${s.estado === 'anulada' ? '' : '<h3 class="t-sec">Servicios</h3><div class="lista" data-entregas><p class="vacio">Cargando…</p></div>'}
      ${jefe && s.estado !== 'anulada' ? `<div class="dlg-acc2">${s.estado === 'abierta' ? '<button type="button" class="btn btn--claro btn--bloque" data-km-sal>Corregir km de salida</button>' : ''}<button type="button" class="btn btn--claro btn--bloque" data-km-fix>${s.estado === 'abierta' ? 'Cerrar esta salida' : 'Corregir kilometraje'}</button>${C.alertasKm(s, C.topes(D.ajustes, D.vehiculos.find((v) => v.placa === s.placa))).length && !s.km_revisado_en ? '<button type="button" class="btn btn--claro btn--bloque" data-km-ok>Ya revisé el kilometraje</button>' : ''}
        <button type="button" class="btn btn--claro btn--bloque" data-reasignar>Era otro vehículo</button><button type="button" class="enlace enlace--rojo" data-anular>Anular salida</button></div>` : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    alRevisar(f, s); entregasDe(s, f);
    $('[data-km-sal]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">Km de salida de ${esc(placaTxt(s.placa))}</h2><p>Quedó en ${num(s.km_inicial)} km.${s.km_sugerido ? ` Antes de salir, el último registrado era ${num(s.km_sugerido)}.` : ''}</p>
      <label for="k-s">Lo que marcaba al salir</label><input id="k-s" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><label for="k-m">Motivo</label><input id="k-m" class="campo" maxlength="200" autocomplete="off" value="Quedó mal escrito">${pie('Guardar')}`, async (g) => {
      await rpc('rem_corregir_km_salida', { p_id: s.id, p_km: numeroDe($('#k-s', g)), p_motivo: $('#k-m', g).value.trim() }).catch((e) => { throw sinInstalar(e) ? new Error('FALTA_81') : e; }); refrescar('Kilometraje corregido.');
    }, true));
    $('[data-anular]', f)?.addEventListener('click', () => pedirMotivo('¿Anular esta salida?', 'Sus kilómetros dejan de contar.', 'Anular', async (m) => { await rpc('rem_anular_salida', { p_id: s.id, p_motivo: m }); refrescar('Salida anulada.'); }));
    $('[data-km-ok]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Ya revisó el kilometraje?</h2><p>Deja de salir en las alertas. Queda anotado quién lo revisó.</p><label for="x-nota">Qué pasó (opcional)</label><input id="x-nota" class="campo" maxlength="200" autocomplete="off">${pie('Marcar revisado')}`, async (g) => {
      await rpc('rem_revisar_km', { p_id: s.id, p_nota: $('#x-nota', g).value.trim() || null }); refrescar('Quedó revisado.');
    }, true));
    $('[data-reasignar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Qué vehículo era?</h2><p>La salida y sus servicios pasan a ese vehículo.</p><label for="x-placa">Vehículo</label><select id="x-placa" class="campo">${D.vehiculos.map((v) => `<option value="${esc(v.placa)}"${v.placa === s.placa ? ' selected' : ''}>${esc(placaTxt(v.placa))}${v.descripcion ? ' · ' + esc(v.descripcion) : ''}</option>`).join('')}</select>
      <label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off">${pie('Guardar')}`, async (g) => {
      const m = $('#x-motivo', g).value.trim(); if (m.length < 3) throw new Error('FALTA_MOTIVO');
      await rpc('rem_reasignar_salida', { p_id: s.id, p_placa: $('#x-placa', g).value, p_motivo: m }); refrescar('Vehículo cambiado.');
    }, true));
    $('[data-km-fix]', f)?.addEventListener('click', () => {
      const ab = s.estado === 'abierta', campo = (id, t, v) => `<label for="${id}">${t}</label><input id="${id}" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles value="${v ?? ''}">`;
      abrir(`<h2 id="dlg-t">${ab ? 'Cerrar salida' : 'Corregir kilometraje'}</h2>${ab ? `<p>Salió con ${num(s.km_inicial)} km. Si el conductor tiene servicios sin enviar, llegan después y quedan por revisar.</p>` : campo('k-i', 'Kilometraje al salir', num(s.km_inicial))}
        ${campo('k-f', 'Kilometraje al llegar', ab ? '' : num(s.km_final))}<label for="k-m">${ab ? 'Nota (opcional)' : 'Motivo'}</label><input id="k-m" class="campo" maxlength="200" autocomplete="off">${pie('Guardar')}`, async (g) => {
        const fin = numeroDe($('#k-f', g)), m = $('#k-m', g).value.trim();
        if (ab && fin != null && fin < s.km_inicial) { $('.estado', g).textContent = `Salió con ${num(s.km_inicial)}. Si ese quedó mal, ciérrela después de tocar «Corregir km de salida».`; return false; }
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
  if (window.ServisolAndroid?.elegir) { const b = $('#elegir-impresora'); b.hidden = false; b.addEventListener('click', () => window.ServisolAndroid.elegir().catch((e) => avisar(e.message, 'mal'))); }
  $('#sesion').addEventListener('click', () => { mostrar('entrar'); $('#en-clave').focus(); });
  Z.sesion({ etiqueta: 'Servicios', app: 'remisiones', cache: 'rem_', sinSenal: true,
    // Con servicios por enviar no se cierra la sesión: se quedarían en el celular sin que nadie las vea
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
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', { scope: './entregas.html' }).catch((e) => console.warn('[Servicios] sin modo sin señal', e));
})();
