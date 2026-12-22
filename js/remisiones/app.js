/* Servisol Group · Remisiones (salidas de los vehículos, kilometraje y remisión del cliente)
   - Entra con la misma cuenta de la página. Lo usan el administrador y quien tenga el
     puesto "remisiones" en Usuarios.
   - Los datos están en Supabase (tablas web.rem_*). Todo cambio pasa por funciones del servidor
     (supabase/17-remisiones.sql y 72-remisiones-reportes.sql), que revisan el permiso. Ocultar botones aquí es solo comodidad.
   - Lo del conductor (salir, remisión y volver) se guarda primero en el celular y luego se envía:
     si se va la señal con la app abierta, no se pierde. El número lo pone el servidor al recibirla;
     mientras tanto se usa un código provisional (PROV-7F3A) sacado de su UUID.
   - El conductor solo ve tres pasos (iniciar día, remisión, terminar día) y sus remisiones recientes.
   - Reportes está en js/remisiones/reportes.js. */
(() => {
  'use strict';
  const Z = window.Zona, R = window.RemReportes;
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
    viaje: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    historial: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
    reportes: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    ajustes: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
  };
  const ic = Z.iconos(IC);

  /* ---------- Estado ---------- */
  const VACIO = { vehiculos: [], clientes: [], servicios: [], siguiente: null, salidas: [], remisiones: [], enRuta: [] };
  let sb = null, yo = null, jefe = false, D = VACIO, vista = 'viaje', cargado = false;
  let paso = 'inicio', verRem = null; // pasos del conductor: inicio, nueva, remision, lista, volver
  const claveCache = () => 'rem_cache_' + yo.id;

  /* ---------- Avisos, errores y ventanas ---------- */
  const ERRORES = {
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    REPETIDO: 'Ese registro ya existía. Intente de nuevo.',
    SIN_VEHICULO: 'Ese vehículo ya no está disponible. Elija otro.',
    FALTA_KM: 'Escriba el kilometraje.',
    KM_MENOR: 'El kilometraje al llegar no puede ser menor que al salir.',
    YA_TIENE_SALIDA: 'Usted ya tiene una salida abierta. Ciérrela primero.',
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
    NUMERO_USADO: 'Ese número es menor que el de una remisión ya hecha.',
  };
  const sinInstalar = Z.sinInstalar;
  const textoError = Z.errores(ERRORES, { etiqueta: 'Remisiones', instalar: 'Falta instalar Remisiones en Supabase (archivos 17, 18 y 72).' });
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

  /* ---------- Lo que falta por enviar (cada cosa en su propia casilla del celular) ---------- */
  const preCola = () => 'remcola_' + yo.id + '_';
  let trabada = null; // { k, texto }: el servidor no aceptó la primera de la lista
  const cola = () => Object.keys(localStorage).filter((k) => k.startsWith(preCola())).sort()
    .map((k) => { try { return { ...JSON.parse(localStorage.getItem(k)), k }; } catch { return null; } }).filter(Boolean);
  const quitar = (op) => localStorage.removeItem(op.k);
  const rechazo = (e) => e?.code === 'P0001' || /^2[23]/.test(e?.code || '');
  const mandar = (op) => {
    const d = op.d;
    if (op.t === 'salir') return rpc('rem_salir', { p_id: d.id, p_placa: d.placa, p_servicio: d.servicio, p_km: d.km, p_hora: d.hora });
    if (op.t === 'cliente') return rpc('rem_cliente_nuevo', { p_nombre: d.nombre, p_direccion: d.direccion, p_ciudad: d.ciudad, p_telefono: d.telefono })
      .catch((e) => { if (e?.code === 'PGRST202') return null; throw e; }); // sin el archivo 18, queda guardado al hacer la remisión
    if (op.t === 'volver') return rpc('rem_volver', { p_id: d.id, p_km: d.km, p_hora: d.hora, p_nota: d.nota || null });
    return rpc('rem_crear', { p_id: d.id, p_salida: d.salida, p_cliente: d.cliente, p_direccion: d.direccion, p_ciudad: d.ciudad,
      p_telefono: d.telefono, p_transportador: d.transportador, p_items: d.items, p_observaciones: d.observaciones, p_hora: d.hora, p_codigo: d.prov || null });
  };
  const primero = (r, lista) => [r, ...lista.filter((x) => x.id !== r.id)];
  const aplicar = (op, r) => {
    if (op.t === 'cliente') { if (r) D = { ...D, clientes: primero(r, D.clientes) }; }
    else if (op.t === 'remision') D = { ...D, remisiones: primero(r, D.remisiones) };
    else D = { ...D, salidas: primero(r, D.salidas), vehiculos: op.t === 'volver' ? D.vehiculos.map((v) => (v.placa === r.placa ? { ...v, km: r.km_final } : v)) : D.vehiculos };
    cambio++;
  };
  let enviando = null, cambio = 0;
  const enviar = () => {
    if (enviando) return enviando;
    enviando = (async () => {
      let op = null, mando = false;
      try {
        while ((op = cola()[0])) {
          const r = await mandar(op);
          // Si mientras se enviaba ya se mostró el código provisional, se manda otra vez con él (no se duplica)
          const ahora = cola().find((x) => x.k === op.k); if (ahora?.d.prov && !op.d.prov) continue;
          aplicar(op, r); quitar(op); mando = true;
        }
        trabada = null;
      } catch (e) { trabada = rechazo(e) ? { k: op.k, texto: textoError(e) } : null; }
      estadoRed();
      if (mando) { pintar(); cargar(); }
    })().finally(() => { enviando = null; }); // aparte: si no hay nada que enviar, lo de arriba termina de inmediato
    return enviando;
  };
  /* Guarda en el celular y trata de enviar. Si el servidor lo rechaza en el momento, se avisa en el formulario. */
  const guardar = async (t, d) => {
    if (t === 'remision' && !navigator.onLine) d.prov = R.codigoProvisional(d.id);
    const k = preCola() + String(Date.now()).padStart(15, '0') + '_' + t;
    localStorage.setItem(k, JSON.stringify({ t, d }));
    await enviar();
    if (localStorage.getItem(k) && navigator.onLine && !trabada) await enviar(); // por si otro envío ya iba terminando
    if (trabada?.k === k) { const x = trabada.texto; localStorage.removeItem(k); trabada = null; estadoRed(); throw Object.assign(new Error('RECHAZO'), { texto: x }); }
    ponerProvisional(); pintar(); estadoRed();
    return !localStorage.getItem(k); // true: ya quedó en el servidor
  };
  // Toda remisión que se quedó en el celular lleva su código provisional
  const ponerProvisional = () => cola().filter((x) => x.t === 'remision' && !x.d.prov)
    .forEach(({ k, t, d }) => localStorage.setItem(k, JSON.stringify({ t, d: { ...d, prov: R.codigoProvisional(d.id) } })));
  const descartar = () => {
    const op = cola().find((x) => x.k === trabada?.k); if (!op) return;
    abrir(`<h2 id="dlg-t">¿Descartar lo que no se pudo enviar?</h2><p>${op.t === 'salir' ? 'Se borra esa salida y todas sus remisiones sin enviar.' : 'Se borra de este celular.'} No se puede recuperar.</p>${pie('Descartar')}`, async () => {
      cola().filter((x) => x.k === op.k || (op.t === 'salir' && (x.d.salida === op.d.id || x.d.id === op.d.id))).forEach(quitar);
      trabada = null; await enviar(); pintar(); estadoRed();
    }, true);
  };

  /* Lo del servidor más lo que todavía no se envía */
  const mio = () => {
    let salida = D.salidas.find((s) => s.estado === 'abierta') || null;
    let salidas = D.salidas.filter((s) => s.estado !== 'abierta'), rems = [...D.remisiones];
    const km = Object.fromEntries(D.vehiculos.map((v) => [v.placa, v.km])), ocupados = new Set(D.enRuta);
    for (const { t, d } of cola()) {
      if (t === 'salir') { if (salida?.id !== d.id) salida = { id: d.id, placa: d.placa, servicio: d.servicio, km_inicial: d.km, salio_en: d.hora, estado: 'abierta', pend: true }; }
      else if (t === 'volver') {
        if (salida?.id === d.id) { salidas = [{ ...salida, km_final: d.km, volvio_en: d.hora, estado: 'cerrada', pend: true }, ...salidas]; km[salida.placa] = d.km; ocupados.delete(salida.placa); salida = null; }
      } else if (t === 'remision' && !rems.some((r) => r.id === d.id)) {
        const s = [salida, ...salidas].find((x) => x?.id === d.salida);
        rems = [{ ...d, salida_id: d.salida, entregado_en: d.hora, salio_en: s?.salio_en, placa: s?.placa || '', conductor_nombre: yo.nombre, codigo_provisional: d.prov, estado: 'vigente', pend: true }, ...rems];
      }
    }
    return { salida, salidas, rems, km, ocupados };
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
          const [vehiculos, clientes, servicios, config, salidas, remisiones, enRuta] = await Promise.all([
            todas(() => sb.from('rem_vehiculos').select('*').order('placa')),
            todas(() => sb.from('rem_clientes').select('*').order('nombre').order('id')),
            todas(() => sb.from('rem_servicios').select('*').order('nombre')),
            leer(sb.from('rem_config').select('siguiente').maybeSingle()),
            leer(sb.from('rem_salidas').select('*').eq('conductor', yo.id).order('salio_en', { ascending: false }).limit(15)),
            leer(sb.from('rem_remisiones').select('*').eq('conductor', yo.id).order('entregado_en', { ascending: false }).limit(60)),
            rpc('rem_en_ruta'),
          ]);
          if (antes === cambio) D = { vehiculos, clientes, servicios, siguiente: config?.siguiente ?? null, salidas, remisiones, enRuta: enRuta || [] };
        } while (antes !== cambio); // se guardó algo mientras se leía: se vuelve a leer
        cargado = true; fallo('');
        try { localStorage.setItem(claveCache(), JSON.stringify(D)); } catch {}
        return true;
      } catch (e) {
        if (sinInstalar(e)) fallo(textoError(e));
        else if (navigator.onLine) fallo('No se pudo actualizar. Lo que ve puede estar atrasado.');
        return false;
      } finally { pidiendo = null; estadoRed(); pintar(); }
    })();
    return pidiendo;
  };
  const fallo = (t) => { const f = $('#falla'); f.textContent = t; f.hidden = !t; };
  const estadoRed = () => {
    const b = $('#red'), n = cola().length, sin = !navigator.onLine;
    b.dataset.estado = sin ? 'sin' : n ? 'pendiente' : 'ok';
    $('span', b).textContent = n ? `${n} por enviar` : sin ? 'Sin señal' : 'En línea';
    b.title = 'Toque para actualizar';
  };
  const ponerse = async () => { await enviar(); return cargar(); };
  window.addEventListener('online', () => { if (yo) ponerse(); });
  window.addEventListener('offline', () => { if (yo) estadoRed(); });

  /* ---------- Arranque de la app ---------- */
  const iniciarApp = async () => {
    try { const c = JSON.parse(localStorage.getItem(claveCache())); if (c?.salidas && c?.remisiones) { D = { ...VACIO, ...c }; cargado = true; } } catch {}
    ponerProvisional(); mostrar('app'); armar(); estadoRed(); irA('viaje');
    await ponerse();
    setInterval(() => { if (!document.hidden && navigator.onLine) ponerse(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ponerse(); });
  };
  const armar = () => {
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente' : 'Conductor');
    Z.pestanas([['viaje', 'Mi día'], ['historial', jefe ? 'Historial' : 'Mis remisiones'], ...(jefe ? [['reportes', 'Reportes'], ['ajustes', 'Ajustes']] : [])], ic);
    if (jefe) Z.barraAdmin(yo, 'remisiones');
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { if (await ponerse()) avisar('Lista actualizada.'); else avisar('No se pudo actualizar.', 'mal'); });
    Z.menuCuenta();
    $('#titulo-sub').textContent = Z.hoyLargo();
    eventosViaje(); eventosHistorial(); eventosAjustes();
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    if (v === 'historial' && jefe) cargarHistorial();
    if (v === 'reportes') rep.cargar();
    if (jefe) cargarPend();
    pintar(); window.scrollTo(0, 0);
  };
  const pintar = () => {
    if (!yo) return;
    if (vista === 'viaje') pintarViaje(); else if (vista === 'ajustes') pintarAjustes(); else if (vista === 'historial' && !jefe) pintarRecientes();
  };

  /* =========================================================
     1 · MI DÍA: iniciar, entregar, terminar
     ========================================================= */
  const irPaso = (p) => { paso = p; pintarViaje(true); window.scrollTo(0, 0); };
  const htmlTrabada = () => trabada ? `<div class="alerta alerta--mal"><b>No se pudo enviar.</b> ${esc(trabada.texto)}
    <div class="acc"><button type="button" class="btn btn--claro btn--chico" data-reintentar>Intentar de nuevo</button><button type="button" class="enlace" data-descartar>Descartar</button></div></div>` : '';
  const resumenItems = (r) => r.items.map((i) => `${num(i.cantidad)} ${i.unidad}`).join(' + ');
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
    if (paso === 'lista') prepararPdf(actual, caja);
    if (paso === 'remision') { ponerItem(m.rems.find((r) => r.salida_id === m.salida.id)?.items[0]?.servicio); llenarCliente(); }
  };
  const cab = (t) => `<div class="cab-paso"><h2>${t}</h2><button type="button" class="enlace" data-paso="inicio">Cancelar</button></div>`;

  const htmlInicio = (m) => {
    if (!cargado) return '<p class="vacio">Cargando…</p>';
    const s = m.salida;
    if (s) {
      const rs = m.rems.filter((r) => r.salida_id === s.id);
      return `${htmlTrabada()}
        <div class="tarjeta ruta"><div><small>Salió ${esc(cuando(s.salio_en))}</small><b>${num(s.km_inicial)} km</b><small>Kilometraje al salir</small></div>${chapa(s.placa)}</div>
        <h2 class="t-sec">Remisiones de hoy</h2>
        <div class="tarjeta lista">${rs.map(filaRem).join('') || '<p class="vacio">Todavía no hay remisiones.</p>'}</div>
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
        <button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="nueva"${activos ? '' : ' disabled'}>${ic('viaje')}<span>Iniciar día</span></button></div>`;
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
    if (v === 'nuevo') $('#c-nom').focus();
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
  const opServicios = (sel) => D.servicios.filter((s) => s.activo || s.nombre === sel).map((s) => `<option data-u="${esc(s.unidad)}"${s.nombre === sel ? ' selected' : ''}>${esc(s.nombre)}</option>`).join('');
  const htmlNueva = (m) => {
    // Sin señal el dato puede ser viejo: se avisa, pero no se bloquea el carro
    const carro = (v) => { const oc = m.ocupados.has(v.placa); return `<button type="button" data-carro="${esc(v.placa)}" data-km="${m.km[v.placa] ?? v.km}" aria-pressed="false"${oc && navigator.onLine ? ' disabled' : ''}>${chapa(v.placa)}${oc ? '<span class="badge badge--co">En ruta</span>' : v.descripcion ? `<small>${esc(v.descripcion)}</small>` : ''}</button>`; };
    return `<form data-form="nueva" class="pila" novalidate>${cab('Iniciar día')}
    <div class="tarjeta"><span class="etq">¿Qué carro lleva?</span><div class="carros" role="group" aria-label="Vehículo">${D.vehiculos.filter((v) => v.activo).map(carro).join('')}</div></div>
    <div class="tarjeta"><label for="n-km">¿Cuánto marca el tablero?</label><div class="con-u"><input id="n-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><span>km</span></div>
      <p class="nota" id="n-nota">Elija el carro y aparece el último kilometraje.</p>
      <button type="button" class="btn btn--claro btn--bloque confirma-km" data-confirma-km hidden></button></div>
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Iniciar día</button><p class="nota nota--0 nota--c">La hora de salida se guarda sola</p></div></form>`;
  };

  /* --- Entrega al cliente --- */
  const htmlRemision = () => `<form data-form="remision" class="pila" novalidate>${cab('Nueva remisión')}
    ${cajaCliente()}
    <div class="tarjeta"><div id="r-items"></div><button type="button" class="enlace" data-otro>+ Agregar otro servicio</button></div>
    <div class="tarjeta"><label for="r-obs">Observaciones</label><textarea id="r-obs" class="campo" maxlength="300" placeholder="8 viajes de 5 m³"></textarea></div>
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
      ${r.numero ? '' : `<div class="alerta">Se envía sola cuando vuelva la señal. Ahí sale el número oficial y la puede mandar al cliente. Con este código también se puede buscar. No borre los datos del navegador.</div>${htmlTrabada()}`}
      <div class="tarjeta">${detalle(r)}</div>
      ${r.numero ? botonesPdf() : ''}
      <div class="acc"><button type="button" class="btn btn--claro btn--bloque btn--alto" data-paso="inicio">Listo</button></div>`;
  };
  const detalle = (r) => [['Cliente', r.cliente], ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Hora de salida', r.salio_en ? hora(r.salio_en) : ''], ['Hora de entrega', cuando(r.entregado_en)]]
    .map(([a, b]) => `<div class="co-l"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  const botonesPdf = () => `<div class="acc" data-pdf><button type="button" class="btn btn--pet btn--bloque btn--alto" data-wa disabled>${ic('wa')}<span>Enviar por WhatsApp</span></button>
    <a class="btn btn--claro btn--bloque btn--alto" data-ver-pdf target="_blank" rel="noopener" hidden style="text-decoration:none">Ver o imprimir PDF</a><p class="estado" role="alert"></p></div>`;
  /* El PDF se arma antes de tocar el botón: el celular solo deja compartir justo al tocar */
  let urlPdf = null;
  const prepararPdf = async (r, donde) => {
    const caja = $('[data-pdf]', donde); if (!r?.numero || !caja) return;
    try {
      const f = await window.RemTiquete.hacer(r);
      if (!caja.isConnected) return;
      if (urlPdf) URL.revokeObjectURL(urlPdf);
      const url = urlPdf = URL.createObjectURL(f);
      const a = $('[data-ver-pdf]', caja), b = $('[data-wa]', caja);
      a.href = url; a.hidden = false; b.disabled = false;
      b.addEventListener('click', async () => {
        if (navigator.canShare?.({ files: [f] })) {
          try { await navigator.share({ files: [f], title: f.name }); return; } catch (e) { if (e.name === 'AbortError') return; }
        }
        // En el computador no se puede adjuntar solo: se descarga y se abre WhatsApp
        const d = document.createElement('a'); d.href = url; d.download = f.name; d.click();
        window.open('https://wa.me/?text=' + encodeURIComponent(`Servisol Group: remisión No. ${r.numero}.`), '_blank', 'noopener');
        avisar('El PDF se descargó. Adjúntelo en WhatsApp.');
      });
    } catch (e) { console.warn('[Remisiones] PDF', e); if (caja.isConnected) $('.estado', caja).textContent = 'No se pudo armar el PDF. Revise la señal e intente de nuevo.'; }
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
    caja.addEventListener('click', (e) => {
      const t = (s) => e.target.closest(s);
      let b;
      if ((b = t('[data-paso]')) && b !== caja) return irPaso(b.dataset.paso);
      if ((b = t('[data-rem]'))) return verRemision(mio().rems.find((r) => r.id === b.dataset.rem));
      if ((b = t('[data-carro]'))) {
        $$('[data-carro]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        const k = Number(b.dataset.km), i = $('#n-km'); i.value = ''; i.dataset.sug = k; i.dataset.listo = '1'; i.classList.remove('falta');
        const c = $('[data-confirma-km]', caja); c.hidden = !k; c.textContent = `Confirmar que marca ${num(k)} km`; notaKm(); return;
      }
      if (t('[data-confirma-km]')) { const i = $('#n-km'); i.value = num(i.dataset.sug); i.classList.remove('falta'); return notaKm(); }
      if (t('[data-otro]')) { ponerItem(); return $('#r-items .item:last-child [data-serv]').focus(); }
      if ((b = t('[data-quitar]'))) { b.closest('.item').remove(); $('[data-otro]').hidden = false; return; }
      if (t('[data-reintentar]')) return ponerse();
      if (t('[data-descartar]')) return descartar();
      if (t('[data-anular-mia]')) return pedirMotivo('¿Anular esta salida?', 'Úselo si se equivocó de carro o no va a salir.', 'Anular', async (mot) => {
        await rpc('rem_anular_salida', { p_id: mio().salida.id, p_motivo: mot }); cambio++; await cargar(); avisar('Salida anulada.', 'ok');
      });
    });
    caja.addEventListener('input', (e) => {
      if (e.target.id === 'n-km') notaKm();
      if (e.target.id === 'v-km') { const v = numeroDe(e.target), k = mio().salida?.km_inicial; $('#v-rec').textContent = v != null && v >= k ? num(v - k) + ' km' : '–'; }
      e.target.classList.remove('falta');
    });
    caja.addEventListener('change', (e) => { if (e.target.matches('[data-serv]')) ponerUnidad(e.target.closest('.item')); if (e.target.id === 'c-sel') llenarCliente(); });
    caja.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, b = $('button[type=submit]', f), est = $('.estado', f);
      if (b.disabled) return;
      const mal = (txt, campo) => { est.textContent = txt; if (campo) { campo.classList.add('falta'); campo.focus(); } };
      const hora0 = new Date().toISOString(), s = mio().salida;
      let t, d, cli = null;
      // Un número raro casi siempre está mal escrito: se pregunta una vez
      const seguro = (km, texto, campo) => { if (b.dataset.seguro === String(km)) return true; b.dataset.seguro = String(km); mal(texto + ' Si está bien, toque otra vez.', campo); return false; };
      if (f.dataset.form === 'nueva') {
        const placa = $('[data-carro][aria-pressed=true]', f)?.dataset.carro, km = numeroDe($('#n-km'));
        if (!placa) return mal('Elija el carro.');
        if (km == null) return mal(ERRORES.FALTA_KM, $('#n-km'));
        const sug = Number($('#n-km').dataset.sug || 0);
        if (sug && km < sug && !seguro(km, `Marca ${num(sug - km)} km menos que la última vez.`, $('#n-km'))) return;
        if (sug && km - sug > R.KM_RARO && !seguro(km, `Marca ${num(km - sug)} km más que la última vez.`, $('#n-km'))) return;
        t = 'salir'; d = { id: crypto.randomUUID(), placa, servicio: '', km, hora: hora0 };
      } else if (!s) { return mal(ERRORES.SIN_SALIDA); }
      else if (f.dataset.form === 'volver') {
        const km = numeroDe($('#v-km'));
        if (km == null) return mal(ERRORES.FALTA_KM, $('#v-km'));
        if (km < s.km_inicial) return mal(ERRORES.KM_MENOR, $('#v-km'));
        const nota = $('#v-nota')?.value.trim() || '';
        if ($('#v-nota') && nota.length < 3) return mal('Escriba por qué no hizo entregas.', $('#v-nota'));
        if (km - s.km_inicial > R.KM_RARO && !seguro(km, `¿Recorrió ${num(km - s.km_inicial)} km?`, $('#v-km'))) return;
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
        t = 'remision';
        d = { id: crypto.randomUUID(), salida: s.id, cliente: cli.nombre, direccion: cli.direccion, ciudad: cli.ciudad, telefono: cli.telefono,
          transportador: TRANSPORTADOR, items, observaciones: $('#r-obs').value.trim(), hora: hora0 };
      }
      ocupado(b, true); est.textContent = '';
      try {
        if (cli) await registrarCliente(cli);
        const ya = await guardar(t, d);
        if (t === 'remision') { verRem = d.id; irPaso('lista'); }
        else { irPaso('inicio'); avisar(ya ? (t === 'salir' ? 'Buen viaje.' : 'Día terminado.') : 'Guardado en el celular. Se envía cuando haya señal.', 'ok'); }
      } catch (err) { est.textContent = err.texto || textoError(err); }
      finally { ocupado(b, false); }
    });
  };

  /* =========================================================
     2 · HISTORIAL
     ========================================================= */
  let H = { que: 'remisiones', lista: [], listo: false }, pedidoH = 0;
  /* Lo que no puede quedar escondido por la fecha: salidas abiertas y lo que está por revisar */
  let P = { abiertas: [], revisarRem: [], revisarSal: [] }, rep = null;
  const cargarPend = async () => {
    try {
      const [abiertas, revisarRem, revisarSal] = await Promise.all([
        todas(() => sb.from('rem_salidas').select('*').eq('estado', 'abierta').order('salio_en').order('id')),
        todas(() => sb.from('rem_remisiones').select('*').eq('revision_jefe', true).order('entregado_en', { ascending: false }).order('id')),
        todas(() => sb.from('rem_salidas').select('*').eq('revision_jefe', true).order('salio_en', { ascending: false }).order('id')),
      ]);
      P = { abiertas, revisarRem, revisarSal };
      $('#h-abiertas').innerHTML = abiertasHtml(); if (vista === 'reportes') rep.pintar();
    } catch (e) { console.warn('[Remisiones] pendientes', e); }
  };
  const haceDias = (t) => Math.round((Date.parse(hoyStr()) - Date.parse(hoyStr(t))) / 864e5);
  const abiertasHtml = () => !P.abiertas.length ? '' : `<section class="tarjeta sin-cerrar"><h2>Salidas sin cerrar <small>todas las fechas</small></h2><div class="lista">${P.abiertas.map((s) => { const n = haceDias(s.salio_en);
    return `<button type="button" class="fila fila--btn" data-sal="${esc(s.id)}">${chapa(s.placa)}<span class="fila__d"><b>${esc(s.conductor_nombre)}</b><small>Salió ${esc(cuando(s.salio_en))}</small></span><span class="badge badge--${n ? 'mal' : 'co'}">${n ? 'Hace ' + plural(n, 'día', 'días') : 'En ruta'}</span></button>`; }).join('')}</div></section>`;
  // Después de cambiar algo se vuelve a leer lo que está en pantalla
  const refrescar = (t) => { cambio++; cargar(); cargarPend(); if (vista === 'historial') cargarHistorial(); if (vista === 'reportes') rep.refrescar(); avisar(t, 'ok'); };
  const pintarRecientes = () => { $('#historial').innerHTML = mio().rems.slice(0, 20).map(filaRem).join('') || '<p class="vacio">Todavía no ha hecho remisiones.</p>'; };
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
  const verRemision = (r) => {
    if (!r) return;
    const vig = r.estado === 'vigente', fact = R.FACT[r.estado_facturacion || 'pendiente'];
    const { f } = abrir(`<h2 id="dlg-t">${r.numero ? 'Remisión No. ' + r.numero : esc(r.codigo_provisional || 'Remisión por enviar')}</h2>
      ${vig ? '' : quienAnulo(r)}${porRevisar(r)}
      ${co([['Código provisional', r.numero && r.codigo_provisional], ['Cliente', r.cliente], ['Dirección', r.direccion], ['Ciudad', r.ciudad], ...(jefe ? [['Teléfono', r.telefono], ['Transportador', r.transportador], ['Conductor', r.conductor_nombre]] : []), ['Placa', placaTxt(r.placa)],
        ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Salida', r.salio_en && hora(r.salio_en)], ['Entrega', cuando(r.entregado_en)], ['Observaciones', r.observaciones],
        ...(jefe && r.numero && vig ? [['Facturación', fact], ['Factura', r.numero_factura && `${r.numero_factura} · ${r.fecha_factura.split('-').reverse().join('/')}`]] : [])])}
      ${r.numero ? botonesPdf() : '<div class="alerta">El número oficial sale cuando se envíe.</div>'}
      ${jefe && r.numero && vig ? '<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-facturar>Cambiar facturación</button><button type="button" class="enlace enlace--rojo" data-anular>Anular remisión</button></div>' : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    prepararPdf(r, f); alRevisar(f, r);
    $('[data-facturar]', f)?.addEventListener('click', () => {
      const { f: g } = abrir(`<h2 id="dlg-t">Facturación de la No. ${r.numero}</h2><label for="f-est">Estado</label><select id="f-est" class="campo">${Object.entries(R.FACT).map(([a, b]) => `<option value="${a}"${a === (r.estado_facturacion || 'pendiente') ? ' selected' : ''}>${b}</option>`).join('')}</select>
        <div data-fact><label for="f-num">Número de la factura</label><input id="f-num" class="campo" maxlength="30" autocomplete="off" value="${esc(r.numero_factura || '')}"><label for="f-fec">Fecha de la factura</label><input id="f-fec" class="campo" type="date" max="${hoyStr()}" value="${r.fecha_factura || hoyStr()}"></div>${pie('Guardar')}`, async (h) => {
        const est = $('#f-est', h).value, n = $('#f-num', h).value.trim();
        if (est === 'facturada' && !n) throw new Error('FALTA_FACTURA');
        if (!confirmado(h, est === 'facturada' ? `Queda facturada con la ${n}.` : `Queda como «${R.FACT[est].toLowerCase()}»${r.numero_factura ? ` y se quita la factura ${r.numero_factura}` : ''}.`)) return false;
        await rpc('rem_facturar', { p_id: r.id, p_estado: est, p_numero: n || null, p_fecha: $('#f-fec', h).value || null }); refrescar('Facturación guardada.');
      }, true);
      const ver = () => { $('[data-fact]', g).hidden = $('#f-est', g).value !== 'facturada'; };
      $('#f-est', g).addEventListener('change', ver); ver();
    });
    $('[data-anular]', f)?.addEventListener('click', () => pedirMotivo(`¿Anular la remisión No. ${r.numero}?`, 'El número no se vuelve a usar.', 'Anular', async (m) => {
      await rpc('rem_anular', { p_id: r.id, p_motivo: m }); refrescar('Remisión anulada.');
    }));
  };
  const verSalida = (s) => {
    if (!s) return;
    const { f } = abrir(`<h2 id="dlg-t">Salida de ${esc(placaTxt(s.placa))}</h2>
      ${s.estado === 'anulada' ? quienAnulo(s) : ''}${porRevisar(s)}
      ${co([['Conductor', s.conductor_nombre], ['Servicio', s.servicio], ['Salió', cuando(s.salio_en)], ['Volvió', s.volvio_en && cuando(s.volvio_en)], ['Km al salir', num(s.km_inicial)],
        ['Diferencia con lo último registrado', s.km_salto ? `${s.km_salto > 0 ? '+' : ''}${num(s.km_salto)} km` : ''], ['Km al llegar', s.km_final != null ? num(s.km_final) : ''], ['Recorrido', s.km_final != null ? num(s.km_final - s.km_inicial) + ' km' : ''],
        ['Nota', s.nota_cierre], ['La cerró', s.cerrada_por && s.cerrada_por !== s.conductor ? `${s.cerrada_por_nombre} · ${cuando(s.cerrada_en)}` : '']])}
      ${jefe && s.estado !== 'anulada' ? `<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-km-fix>${s.estado === 'abierta' ? 'Cerrar esta salida' : 'Corregir kilometraje'}</button><button type="button" class="enlace enlace--rojo" data-anular>Anular salida</button></div>` : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    alRevisar(f, s);
    $('[data-anular]', f)?.addEventListener('click', () => pedirMotivo('¿Anular esta salida?', 'Sus kilómetros dejan de contar.', 'Anular', async (m) => { await rpc('rem_anular_salida', { p_id: s.id, p_motivo: m }); refrescar('Salida anulada.'); }));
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
    const verSal = (id) => verSalida([...H.lista, ...P.abiertas].find((x) => x.id === id));
    $('#h-abiertas').addEventListener('click', (e) => { const b = e.target.closest('[data-sal]'); if (b) verSal(b.dataset.sal); });
    if (jefe) rep = R.montar({ sb, datos: () => D, pend: () => P, todas, leer, abiertasHtml, filaRem, chapa, placaTxt, textoError, abrirRem: verRemision, abrirSal: verSalida });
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

  /* =========================================================
     3 · AJUSTES (gerente y administrador)
     ========================================================= */
  const pintarAjustes = () => {
    if (!jefe) return;
    const fila = (k, id, izq, a, b, act) => `<button type="button" class="fila fila--btn" data-ed="${k}" data-id="${esc(id)}">${izq}<span class="fila__d"><b>${esc(a)}</b><small>${esc(b)}</small></span>${act ? '' : '<span class="badge badge--mal">Inactivo</span>'}${ic('flecha')}</button>`;
    const panel = (k, t, filas, vacio) => `<section class="panel"><h2>${t}<button type="button" class="btn btn--claro btn--chico" data-ed="${k}">Agregar</button></h2><div class="lista">${filas.join('') || `<p class="vacio">${cargado ? vacio : 'Cargando…'}</p>`}</div></section>`;
    $('#ajustes').innerHTML = `
      <section class="panel"><h2>Número de remisión</h2>${!cargado ? '<p class="vacio">Cargando…</p>' : D.siguiente == null ? '<p class="nota nota--0">Escriba el último número usado del talonario. Servisol sigue desde ahí.</p>' : `<p class="nota nota--0">La próxima remisión será la <b>No. ${D.siguiente}</b>.</p>`}
        ${yo.rol === 'admin' ? `<div class="acc"><button type="button" class="btn btn--${D.siguiente == null ? 'rojo' : 'claro'} btn--chico" data-numero>${D.siguiente == null ? 'Escribir el número' : 'Cambiar'}</button></div>` : D.siguiente == null ? '<p class="nota">Lo escribe un administrador.</p>' : ''}</section>
      ${panel('vehiculo', 'Vehículos', D.vehiculos.map((v) => fila('vehiculo', v.placa, chapa(v.placa), v.descripcion || 'Sin descripción', `${num(v.km)} km · Mantenimiento: ${R.MANT[R.mantenimiento(v).estado].toLowerCase()}`, v.activo)), 'Aún no hay vehículos.')}
      ${panel('cliente', 'Clientes', D.clientes.map((c) => fila('cliente', c.id, '', c.nombre, [c.direccion, c.ciudad].filter(Boolean).join(', '), c.activo)), 'Se guardan solos al hacer remisiones.')}
      ${panel('servicio', 'Servicios', D.servicios.map((s) => fila('servicio', s.id, '', s.nombre, 'Se mide en ' + s.unidad, s.activo)), 'Aún no hay servicios.')}`;
  };
  const eventosAjustes = () => $('#ajustes').addEventListener('click', (e) => {
    const campo = (id, t, v, extra = '') => `<label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}>`;
    const guardado = async (txt) => { cambio++; await cargar(); avisar(txt, 'ok'); };
    if (e.target.closest('[data-numero]')) {
      return abrir(`<h2 id="dlg-t">Último número del talonario</h2><p>Si la última remisión de papel fue la 4351, escriba 4351: Servisol empieza en la 4352.</p>${campo('a-n', 'Último número usado', D.siguiente == null ? '' : D.siguiente - 1, 'inputmode="numeric" maxlength="8"')}${pie('Guardar')}`, async (f) => {
        const v = soloNum($('#a-n', f).value); if (!v) throw new Error('NUMERO_NO_VALIDO');
        await rpc('rem_poner_ultimo', { p_ultimo: Number(v) }); await guardado('Número guardado.');
      }, true);
    }
    const b = e.target.closest('[data-ed]'); if (!b) return;
    const k = b.dataset.ed, id = b.dataset.id;
    const x = !id ? null : k === 'vehiculo' ? D.vehiculos.find((v) => v.placa === id) : D[k + 's'].find((c) => c.id === id);
    const activo = x ? `<label class="marca"><input type="checkbox" id="a-act"${x.activo ? ' checked' : ''}><span>Activo</span></label>` : '';
    const v = (f, s) => $(s, f).value.trim(), act = (f) => $('#a-act', f)?.checked ?? true;
    if (k === 'vehiculo') {
      const { f: fv } = abrir(`<h2 id="dlg-t">${x ? 'Vehículo' : 'Nuevo vehículo'}</h2>${campo('a-placa', 'Placa', x?.placa, `maxlength="10" autocapitalize="characters" style="text-transform:uppercase"${x ? ' readonly' : ''}`)}${campo('a-desc', 'Descripción (opcional)', x?.descripcion, 'maxlength="60" placeholder="Carrotanque blanco"')}${x ? `<p class="nota">Va en ${num(x.km)} km.</p>${activo}<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-mant>Mantenimiento</button><button type="button" class="enlace" data-km-carro>Corregir kilometraje</button></div>` : campo('a-km', 'Kilometraje actual', '', 'inputmode="numeric" data-miles')}${pie('Guardar')}`, async (f) => {
        const p = v(f, '#a-placa').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!x && D.vehiculos.some((y) => y.placa === p)) { $('.estado', f).textContent = 'Esa placa ya está en la lista.'; return false; }
        await rpc('rem_guardar_vehiculo', { p_placa: p, p_descripcion: v(f, '#a-desc'), p_km: x ? null : numeroDe($('#a-km', f)), p_activo: act(f) }); await guardado('Vehículo guardado.');
      }, true);
      $('[data-km-carro]', fv)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">Corregir km de ${esc(placaTxt(x.placa))}</h2><p>Ahora dice ${num(x.km)} km. Las salidas ya hechas no cambian.</p>${campo('a-km', 'Lo que marca el tablero', '', 'inputmode="numeric" data-miles')}${campo('a-mot', 'Motivo', '', 'maxlength="200"')}${pie('Guardar')}`, async (f) => {
        const km = numeroDe($('#a-km', f)), mot = v(f, '#a-mot');
        if (km == null) throw new Error('FALTA_KM'); if (mot.length < 3) throw new Error('FALTA_MOTIVO');
        if (!confirmado(f, `Pasa de ${num(x.km)} a ${num(km)} km.`)) return false;
        await rpc('rem_corregir_km_vehiculo', { p_placa: x.placa, p_km: km, p_motivo: mot }); await guardado('Kilometraje corregido.');
      }, true));
      $('[data-mant]', fv)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">Mantenimiento de ${esc(placaTxt(x.placa))}</h2><p>Va en ${num(x.km)} km. Si deja vacío «cada cuántos km», no se avisa.</p>
        ${campo('m-cada', 'Cada cuántos km', x.mant_cada_km ? num(x.mant_cada_km) : '', 'inputmode="numeric" data-miles placeholder="5.000"')}${campo('m-km', 'Km del último', x.mant_ultimo_km != null ? num(x.mant_ultimo_km) : '', 'inputmode="numeric" data-miles')}
        ${campo('m-fec', 'Fecha del último', x.mant_ultima_fecha, `type="date" max="${hoyStr()}"`)}${campo('m-nota', 'Nota (opcional)', x.mant_nota, 'maxlength="200" placeholder="Cambio de aceite y filtros"')}${pie('Guardar')}`, async (f) => {
        const cada = numeroDe($('#m-cada', f)), ult = numeroDe($('#m-km', f));
        if (cada != null && (cada < 100 || cada > 500000 || ult == null)) throw new Error('FALTA_MANTENIMIENTO');
        if (!confirmado(f, cada == null ? 'No se avisará del mantenimiento.' : `El próximo toca a los ${num(ult + cada)} km.`)) return false;
        await rpc('rem_guardar_mantenimiento', { p_placa: x.placa, p_cada: cada, p_ultimo_km: ult, p_ultima_fecha: $('#m-fec', f).value || null, p_nota: v(f, '#m-nota') }); await guardado('Mantenimiento guardado.');
      }, true));
    }
    else if (k === 'cliente') abrir(`<h2 id="dlg-t">${x ? 'Cliente' : 'Nuevo cliente'}</h2>${campo('a-nom', 'Nombre', x?.nombre, 'maxlength="80"')}${campo('a-dir', 'Dirección', x?.direccion, 'maxlength="120"')}${campo('a-ciu', 'Ciudad', x ? x.ciudad : 'Cartagena', 'maxlength="60"')}${campo('a-tel', 'Teléfono', x?.telefono, 'maxlength="40" type="tel"')}${activo}${pie('Guardar')}`, async (f) => {
      await rpc('rem_guardar_cliente', { p_id: x?.id ?? null, p_nombre: v(f, '#a-nom'), p_direccion: v(f, '#a-dir'), p_ciudad: v(f, '#a-ciu'), p_telefono: v(f, '#a-tel'), p_activo: act(f) }); await guardado('Cliente guardado.');
    }, true);
    else abrir(`<h2 id="dlg-t">${x ? 'Servicio' : 'Nuevo servicio'}</h2>${campo('a-nom', 'Nombre', x?.nombre, 'maxlength="80"')}${campo('a-uni', 'Se mide en', x?.unidad, 'maxlength="12" placeholder="m³, galones, viajes"')}${activo}${pie('Guardar')}`, async (f) => {
      await rpc('rem_guardar_servicio', { p_id: x?.id ?? null, p_nombre: v(f, '#a-nom'), p_unidad: v(f, '#a-uni'), p_activo: act(f) }); await guardado('Servicio guardado.');
    }, true);
  });

  /* ---------- Arranque ---------- */
  Z.sesion({ etiqueta: 'Remisiones', app: 'remisiones', cache: 'rem_',
    alEntrar: async (cliente, p, j) => { sb = cliente; yo = p; jefe = j; await iniciarApp(); } });
})();
