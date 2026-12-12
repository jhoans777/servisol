/* Servisol Group · Remisiones (salidas de los vehículos, kilometraje y remisión del cliente)
   - Entra con la misma cuenta de la página. Lo usan el administrador y quien tenga el
     puesto "remisiones" en Usuarios.
   - Los datos están en Supabase (tablas web.rem_*). Todo cambio pasa por funciones del servidor
     (supabase/17-remisiones.sql), que revisan el permiso. Ocultar botones aquí es solo comodidad.
   - Lo del conductor (salir, remisión y volver) se guarda primero en el celular y luego se envía:
     si se va la señal con la app abierta, no se pierde. El número lo pone el servidor al recibirla. */
(() => {
  'use strict';
  const CFG = window.SERVISOL_SUPA;
  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
  const TRANSPORTADOR = 'Servisol Group';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const soloNum = (v) => String(v ?? '').replace(/\D/g, '');
  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const TZ = { timeZone: 'America/Bogota' };
  const hoyStr = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', TZ);
  const hora = (t) => new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' });
  const cuando = (t) => (hoyStr(t) === hoyStr() ? 'Hoy' : new Date(t).toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short' })) + ' · ' + hora(t);
  const plural = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;
  const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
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
    ajustes: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    inicio: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    nomina: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

  /* ---------- Estado ---------- */
  const VACIO = { vehiculos: [], clientes: [], servicios: [], siguiente: null, salidas: [], remisiones: [] };
  let sb = null, yo = null, jefe = false, D = VACIO, vista = 'viaje', cargado = false;
  let paso = 'inicio', verRem = null; // pasos del conductor: inicio, nueva, remision, lista, volver
  const claveCache = () => 'rem_cache_' + yo.id;

  /* ---------- Avisos, errores y ventanas ---------- */
  let tAviso = 0;
  const avisar = (txt, tipo = '') => {
    const a = $('#aviso'); a.hidden = false; a.className = 'aviso' + (tipo ? ' aviso--' + tipo : ''); a.textContent = txt;
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, tipo === 'mal' ? 6000 : 3200);
  };
  const ocupado = (b, si) => { if (si) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); b.disabled = si; };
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
    NUMERO_USADO: 'Ese número es menor que el de una remisión ya hecha.',
  };
  const sinInstalar = (e) => ['PGRST202', 'PGRST205', '42P01'].includes(e?.code);
  const textoError = (e) => {
    const m = String(e?.message || e || '');
    const k = Object.keys(ERRORES).find((x) => m.includes(x));
    if (k) return ERRORES[k];
    if (!navigator.onLine || /fetch|network|load failed|timeout|abort/i.test(m)) return 'No hay conexión. Intente de nuevo cuando vuelva la señal.';
    if (sinInstalar(e)) return 'Falta instalar Remisiones en Supabase (archivo 17).';
    console.warn('[Remisiones]', e);
    return 'No se pudo guardar. Intente de nuevo.';
  };
  const rpc = async (nombre, datos) => {
    if (!navigator.onLine) throw new Error('network');
    const { data, error } = await Promise.race([sb.rpc(nombre, datos), new Promise((_, mal) => setTimeout(() => mal(new Error('timeout')), 15000))]);
    if (error) throw error;
    return data;
  };

  const dlg = $('#dlg');
  let dlgTurno = 0;
  dlg.addEventListener('cancel', (e) => { if ($('[aria-busy="true"]', dlg)) e.preventDefault(); });
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-cerrar]')) dlg.close(); });
  /* Muestra un formulario en la ventana. Si guardar falla, sigue abierta con lo escrito. */
  const abrir = (htmlCaja, enviarForm, chica = false) => {
    dlg.className = 'dlg' + (chica ? ' dlg--chico' : '');
    dlg.innerHTML = `<form class="dlg__caja" novalidate>${htmlCaja}</form>`;
    const f = $('form', dlg), turno = ++dlgTurno;
    if (!dlg.open) dlg.showModal();
    const vigente = () => dlg.open && turno === dlgTurno;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = $('button[type=submit]', f);
      if (!b || b.disabled) return;
      ocupado(b, true); $('.estado', f).textContent = '';
      try { if ((await enviarForm(f)) !== false && vigente()) dlg.close(); }
      catch (err) { if (vigente()) $('.estado', f).textContent = textoError(err); else avisar(textoError(err), 'mal'); }
      finally { ocupado(b, false); }
    });
    return f;
  };
  const pie = (si, no = 'Cancelar') => `<p class="estado" role="alert"></p>
    <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>${no}</button><button type="submit" class="btn btn--rojo">${si}</button></div>`;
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
  const numeroDe = (inp) => { const v = soloNum(inp.value); return v === '' ? null : Number(v); };

  /* ---------- Entrar ---------- */
  const cargarScript = (src, glob) => new Promise((ok, mal) => {
    if (window[glob]) return ok(window[glob]);
    const s = document.createElement('script'); s.src = src;
    s.onload = () => ok(window[glob]); s.onerror = () => mal(new Error('sin conexión'));
    document.head.appendChild(s);
  });
  const obtenerCliente = async () => (await cargarScript(LIB, 'supabase')).createClient(CFG.url, CFG.clave, { db: { schema: 'web' } });
  const mostrar = (id) => ['cargando', 'entrar', 'sinpermiso', 'app'].forEach((x) => { $('#' + x).hidden = x !== id; });
  const formEntrar = $('#form-entrar');
  const ponerEstado = (f, t, ok = false) => { const e = $('.estado', f); e.textContent = t; e.classList.toggle('ok', ok); };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ver]'); if (!b) return;
    const inp = document.getElementById(b.dataset.ver), ver = inp.type === 'password';
    inp.type = ver ? 'text' : 'password'; b.textContent = ver ? 'Ocultar' : 'Ver';
  });
  formEntrar.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', formEntrar);
    const u = $('#en-usuario').value.trim(), pass = $('#en-clave').value, ced = u.replace(/[\s.]/g, '');
    let email;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u)) email = u.toLowerCase();
    else if (/^\d{5,12}$/.test(ced)) email = `${ced}@${CFG.dominioCuentas}`;
    else { ponerEstado(formEntrar, 'Escriba su número de cédula (solo números).'); $('#en-usuario').focus(); return; }
    if (!pass) { ponerEstado(formEntrar, 'Escriba su contraseña.'); $('#en-clave').focus(); return; }
    ocupado(btn, true); ponerEstado(formEntrar, '');
    try {
      sb = sb || await obtenerCliente();
      const { data, error } = await window.SERVISOL_SUPA.entrar(sb, email, pass);
      if (error) {
        ponerEstado(formEntrar, /invalid/i.test(error.message) ? 'Cédula o contraseña incorrectas.'
          : /banned/i.test(error.message) ? 'Su cuenta está bloqueada. Hable con el administrador.' : 'No se pudo ingresar. Intente de nuevo.');
        return;
      }
      // Las mismas marcas del llenadero: es la misma sesión
      localStorage.setItem('llen_recordar', $('#en-recordar').checked ? '1' : '0');
      sessionStorage.setItem('llen_viva', '1');
      $('#en-clave').value = '';
      await conSesion(data.user);
    } catch { ponerEstado(formEntrar, 'No hay conexión con el servidor. Revise su internet e intente de nuevo.'); }
    finally { ocupado(btn, false); }
  });

  const borrarCache = () => Object.keys(localStorage).filter((k) => k.startsWith('rem_')).forEach((k) => localStorage.removeItem(k));
  const conSesion = async (user) => {
    let p = null;
    const k = 'rem_perfil_' + user.id;
    try {
      const { data, error } = await sb.from('perfiles').select('id, nombre, rol, apps, activo').eq('id', user.id).maybeSingle();
      if (error) throw error;
      p = data;
      if (p) localStorage.setItem(k, JSON.stringify(p));
    } catch { try { p = JSON.parse(localStorage.getItem(k)); } catch { p = null; } } // sin señal: el último perfil conocido
    if (!p || !p.activo) {
      await sb.auth.signOut().catch(() => {});
      borrarCache(); mostrar('entrar');
      ponerEstado(formEntrar, !p ? 'Su cuenta todavía no tiene acceso. Hable con el administrador.' : 'Su cuenta está bloqueada. Hable con el administrador.');
      return;
    }
    const tiene = (p.apps || []).includes('remisiones');
    yo = p; jefe = p.rol === 'admin' || (p.rol === 'gerente' && tiene);
    if (!jefe && !tiene) { yo = null; mostrar('sinpermiso'); return; }
    await iniciarApp();
  };
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-salir]')) return;
    try { await sb?.auth.signOut(); } catch {}
    borrarCache(); location.reload();
  });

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
    if (op.t === 'volver') return rpc('rem_volver', { p_id: d.id, p_km: d.km, p_hora: d.hora });
    return rpc('rem_crear', { p_id: d.id, p_salida: d.salida, p_cliente: d.cliente, p_direccion: d.direccion, p_ciudad: d.ciudad,
      p_telefono: d.telefono, p_transportador: d.transportador, p_items: d.items, p_observaciones: d.observaciones, p_hora: d.hora });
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
        while ((op = cola()[0])) { aplicar(op, await mandar(op)); quitar(op); mando = true; }
        trabada = null;
      } catch (e) { trabada = rechazo(e) ? { k: op.k, texto: textoError(e) } : null; }
      estadoRed();
      if (mando) { pintar(); cargar(); }
    })().finally(() => { enviando = null; }); // aparte: si no hay nada que enviar, lo de arriba termina de inmediato
    return enviando;
  };
  /* Guarda en el celular y trata de enviar. Si el servidor lo rechaza en el momento, se avisa en el formulario. */
  const guardar = async (t, d) => {
    const k = preCola() + String(Date.now()).padStart(15, '0') + '_' + t;
    localStorage.setItem(k, JSON.stringify({ t, d }));
    await enviar();
    if (localStorage.getItem(k) && navigator.onLine && !trabada) await enviar(); // por si otro envío ya iba terminando
    if (trabada?.k === k) { const x = trabada.texto; localStorage.removeItem(k); trabada = null; estadoRed(); throw Object.assign(new Error('RECHAZO'), { texto: x }); }
    pintar(); estadoRed();
    return !localStorage.getItem(k); // true: ya quedó en el servidor
  };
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
    const km = Object.fromEntries(D.vehiculos.map((v) => [v.placa, v.km]));
    for (const { t, d } of cola()) {
      if (t === 'salir') { if (salida?.id !== d.id) salida = { id: d.id, placa: d.placa, servicio: d.servicio, km_inicial: d.km, salio_en: d.hora, estado: 'abierta', pend: true }; }
      else if (t === 'volver') {
        if (salida?.id === d.id) { salidas = [{ ...salida, km_final: d.km, volvio_en: d.hora, estado: 'cerrada', pend: true }, ...salidas]; km[salida.placa] = d.km; salida = null; }
      } else if (t === 'remision' && !rems.some((r) => r.id === d.id)) {
        const s = [salida, ...salidas].find((x) => x?.id === d.salida);
        rems = [{ ...d, salida_id: d.salida, entregado_en: d.hora, salio_en: s?.salio_en, placa: s?.placa || '', conductor_nombre: yo.nombre, estado: 'vigente', pend: true }, ...rems];
      }
    }
    return { salida, salidas, rems, km };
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
          const [vehiculos, clientes, servicios, config, salidas, remisiones] = await Promise.all([
            todas(() => sb.from('rem_vehiculos').select('*').order('placa')),
            todas(() => sb.from('rem_clientes').select('*').order('nombre').order('id')),
            todas(() => sb.from('rem_servicios').select('*').order('nombre')),
            leer(sb.from('rem_config').select('siguiente').maybeSingle()),
            leer(sb.from('rem_salidas').select('*').eq('conductor', yo.id).order('salio_en', { ascending: false }).limit(15)),
            leer(sb.from('rem_remisiones').select('*').eq('conductor', yo.id).order('entregado_en', { ascending: false }).limit(60)),
          ]);
          if (antes === cambio) D = { vehiculos, clientes, servicios, siguiente: config?.siguiente ?? null, salidas, remisiones };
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
    mostrar('app'); armar(); estadoRed(); irA('viaje');
    await ponerse();
    setInterval(() => { if (!document.hidden && navigator.onLine) ponerse(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ponerse(); });
  };
  const armar = () => {
    $('#av').textContent = (yo.nombre.trim()[0] || '?').toUpperCase();
    $('#cuenta-nombre').textContent = yo.nombre;
    $('#cuenta-rol').textContent = yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente' : 'Conductor';
    const botones = [['viaje', 'Mi salida'], ['historial', 'Historial'], ...(jefe ? [['ajustes', 'Ajustes']] : [])]
      .map(([id, n]) => `<button type="button" data-tab="${id}">${ic(id)}<span>${n}</span></button>`).join('');
    $('#tabs').innerHTML = botones; $('#pestanas-arriba').innerHTML = botones;
    if (jefe) {
      document.documentElement.setAttribute('data-admin', '');
      const admin = yo.rol === 'admin', tiene = (a) => admin || (yo.apps || []).includes(a);
      $('#adm').hidden = false;
      $('#adm').innerHTML = `
        <img class="adm__logo" src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
        <div class="adm__tabs">
          <a class="adm__tab" href="index.html#inicio">${ic('inicio')}<span>Inicio</span></a>
          ${admin ? `<a class="adm__tab" href="index.html">${ic('web')}<span>Página web</span></a>` : ''}
          ${tiene('llenadero') ? `<a class="adm__tab" href="llenadero.html">${ic('llenadero')}<span>Llenadero</span></a>` : ''}
          ${tiene('parqueadero') ? `<a class="adm__tab" href="parqueadero.html">${ic('parqueadero')}<span>Parqueadero</span></a>` : ''}
          <a class="adm__tab" href="remisiones.html" aria-current="page">${ic('viaje')}<span>Remisiones</span></a>
          ${admin ? `<span class="adm__tab" aria-disabled="true">${ic('nomina')}<span>Nómina</span><small>Pronto</small></span>` : ''}
          <a class="adm__tab" href="usuarios.html">${ic('usuarios')}<span>Usuarios</span></a>
        </div>`;
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { if (await ponerse()) avisar('Lista actualizada.'); else avisar('No se pudo actualizar.', 'mal'); });
    const menu = $('#cuenta-menu'), av = $('#av');
    const cerrarMenu = () => { menu.hidden = true; av.setAttribute('aria-expanded', 'false'); };
    av.addEventListener('click', () => { menu.hidden = !menu.hidden; av.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.cuenta')) cerrarMenu(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarMenu(); });
    const hoy = new Date().toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' });
    $('#titulo-sub').textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1);
    eventosViaje(); eventosHistorial(); eventosAjustes();
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    if (v === 'historial') cargarHistorial();
    pintar(); window.scrollTo(0, 0);
  };
  const pintar = () => {
    if (!yo) return;
    if (vista === 'viaje') pintarViaje(); else if (vista === 'ajustes') pintarAjustes();
  };

  /* =========================================================
     1 · MI SALIDA
     ========================================================= */
  const irPaso = (p) => { paso = p; pintarViaje(true); window.scrollTo(0, 0); };
  const htmlTrabada = () => trabada ? `<div class="alerta alerta--mal"><b>No se pudo enviar.</b> ${esc(trabada.texto)}
    <div class="acc"><button type="button" class="btn btn--claro btn--chico" data-reintentar>Intentar de nuevo</button><button type="button" class="enlace" data-descartar>Descartar</button></div></div>` : '';
  const resumenItems = (r) => r.items.map((i) => `${num(i.cantidad)} ${i.unidad}`).join(' + ');
  const filaRem = (r) => `<button type="button" class="fila fila--btn${r.estado === 'anulada' ? ' anulada' : ''}" data-rem="${esc(r.id)}">
    <span class="fila__d"><b>${esc(r.cliente)}</b><small>${r.numero ? 'No. ' + r.numero : '<span class="pendiente">Por enviar</span>'} · ${esc(cuando(r.entregado_en))}</small></span>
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
    if (paso === 'remision') { ponerItem(m.salida.servicio); llenarCliente(); }
  };
  const cab = (t) => `<div class="cab-paso"><h2>${t}</h2><button type="button" class="enlace" data-paso="inicio">Cancelar</button></div>`;

  const htmlInicio = (m) => {
    if (!cargado) return '<p class="vacio">Cargando…</p>';
    const s = m.salida;
    if (s) {
      const rs = m.rems.filter((r) => r.salida_id === s.id);
      return `${htmlTrabada()}
        <div class="tarjeta ruta"><div><small>Salió ${esc(cuando(s.salio_en))}</small><b>${num(s.km_inicial)} km</b><small>${esc([s.servicio, clienteDeSalida(s.id)?.nombre].filter(Boolean).join(' · '))}</small></div>${chapa(s.placa)}</div>
        <h2 class="t-sec">Remisiones de esta salida</h2>
        <div class="tarjeta lista">${rs.map(filaRem).join('') || '<p class="vacio">Todavía no hay remisiones.</p>'}</div>
        <div class="acc"><button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="remision">${ic('mas')}<span>Nueva remisión</span></button>
        ${rs.some((r) => r.estado === 'vigente') ? '<button type="button" class="btn btn--claro btn--bloque btn--alto" data-paso="volver">Ya volví a la base</button>' : ''}
        ${!rs.some((r) => r.estado === 'vigente') && !s.pend ? '<button type="button" class="enlace" data-anular-mia>Me equivoqué: anular esta salida</button>' : ''}</div>`;
    }
    const activos = D.vehiculos.filter((v) => v.activo).length;
    const falta = [!activos && 'agregar los vehículos', D.siguiente == null && 'escribir el último número del talonario'].filter(Boolean);
    const ult = m.salidas.slice(0, 5);
    return `${htmlTrabada()}
      <h2 class="t-grande">Hola, ${esc(yo.nombre.trim().split(' ')[0])}</h2>
      ${falta.length ? `<div class="alerta">${jefe ? 'Antes de empezar falta:' : 'Remisiones todavía no está lista. Al administrador le falta:'}<ul class="pasos-falta">${falta.map((x) => `<li>${x}</li>`).join('')}</ul>${jefe ? '<div class="acc"><button type="button" class="btn btn--pet btn--chico" data-tab="ajustes">Ir a Ajustes</button></div>' : ''}</div>` : ''}
      <div class="tarjeta pila"><div><b>No tiene una salida abierta</b><p class="nota nota--0">Empiece antes de salir de la base.</p></div>
        <button type="button" class="btn btn--rojo btn--bloque btn--alto" data-paso="nueva"${activos ? '' : ' disabled'}>${ic('viaje')}<span>Nueva salida</span></button></div>
      ${ult.length ? `<h2 class="t-sec">Mis últimas salidas</h2><div class="tarjeta lista">${ult.map((x) => `<div class="fila"><span class="fila__d"><b>${esc(cuando(x.salio_en))}</b><small>${x.estado === 'anulada' ? 'Anulada' : `${plural(m.rems.filter((r) => r.salida_id === x.id && r.estado === 'vigente').length, 'remisión', 'remisiones')}, ${num(x.km_final - x.km_inicial)} km`}${x.pend ? ' · <span class="pendiente">Por enviar</span>' : ''}</small></span>${chapa(x.placa)}</div>`).join('')}</div>` : ''}`;
  };

  /* --- Cliente: se elige de la lista o se escribe uno nuevo. Sus datos se llenan solos. --- */
  const claveCli = (id) => 'rem_cliente_' + yo.id + '_' + id; // el cliente elegido al arrancar esa salida
  const clienteDeSalida = (id) => { try { return JSON.parse(localStorage.getItem(claveCli(id))); } catch { return null; } };
  const mismo = (a, b) => sinTildes(a).trim() === sinTildes(b).trim();
  const clientes = () => {
    const l = D.clientes.filter((c) => c.activo), m = mio().salida, extra = [m && clienteDeSalida(m.id), ...cola().filter((o) => o.t === 'cliente').map((o) => o.d)];
    for (const c of extra) if (c && !D.clientes.some((x) => mismo(x.nombre, c.nombre)) && !l.some((x) => mismo(x.nombre, c.nombre))) l.push(c);
    return l.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  };
  const cajaCliente = (vacio, sel) => `<div class="tarjeta" data-cliente><label for="c-sel">Cliente</label><select id="c-sel" class="campo">
      <option value="">${vacio}</option><option value="nuevo">+ Cliente nuevo</option>
      ${clientes().map((c) => `<option value="${esc('c:' + c.nombre)}"${sel && mismo(sel, c.nombre) ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select>
    <div data-datos hidden>
      <div data-nombre><label for="c-nom">Nombre del cliente</label><input id="c-nom" class="campo" autocomplete="off" maxlength="80"></div>
      <label for="c-dir">Dirección del cliente</label><input id="c-dir" class="campo" autocomplete="off" maxlength="120">
      <div class="dos dos--txt"><div><label for="c-ciu">Ciudad</label><input id="c-ciu" class="campo" autocomplete="off" maxlength="60"></div>
      <div><label for="c-tel">Teléfono</label><input id="c-tel" class="campo" type="tel" autocomplete="off" maxlength="40"></div></div>
    </div></div>`;
  const llenarCliente = () => {
    const v = $('#c-sel').value, c = v.startsWith('c:') ? clientes().find((x) => x.nombre === v.slice(2)) : null;
    $('[data-datos]').hidden = !v; $('[data-nombre]').hidden = v !== 'nuevo';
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
  const htmlNueva = (m) => `<form data-form="nueva" class="pila" novalidate>${cab('Nueva salida')}
    <div class="tarjeta"><span class="etq">¿Qué carro lleva?</span><div class="carros" role="group" aria-label="Vehículo">
      ${D.vehiculos.filter((v) => v.activo).map((v) => `<button type="button" data-carro="${esc(v.placa)}" data-km="${m.km[v.placa] ?? v.km}" aria-pressed="false">${chapa(v.placa)}${v.descripcion ? `<small>${esc(v.descripcion)}</small>` : ''}</button>`).join('')}</div></div>
    ${cajaCliente('Lo elijo al entregar')}
    <div class="tarjeta"><label for="n-serv">Servicio</label><select id="n-serv" class="campo">${opServicios()}</select>
      <label for="n-km">Kilometraje del carro</label><div class="con-u"><input id="n-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><span>km</span></div>
      <p class="nota" id="n-nota">Elija el carro y aparece el último kilometraje.</p></div>
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Salir de la base</button><p class="nota nota--0 nota--c">La hora de salida se guarda sola</p></div></form>`;

  /* --- Entrega al cliente --- */
  const htmlRemision = (m) => {
    // El cliente que se eligió al arrancar, si todavía no tiene su remisión
    const c = clienteDeSalida(m.salida.id);
    const sel = c && !m.rems.some((r) => r.salida_id === m.salida.id && r.estado === 'vigente' && mismo(r.cliente, c.nombre)) ? c.nombre : '';
    return `<form data-form="remision" class="pila" novalidate>${cab('Nueva remisión')}
    ${cajaCliente('Elija el cliente', sel)}
    <div class="tarjeta"><div id="r-items"></div><button type="button" class="enlace" data-otro>+ Agregar otro servicio</button></div>
    <div class="tarjeta"><label for="r-obs">Observaciones</label><textarea id="r-obs" class="campo" maxlength="300" placeholder="8 viajes de 5 m³"></textarea></div>
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Crear remisión</button><p class="nota nota--0 nota--c">La hora de entrega se guarda sola</p></div></form>`;
  };
  let nItem = 0;
  const ponerItem = (sel) => {
    const caja = $('#r-items'); if (!caja || $$('.item', caja).length >= 5) return;
    const n = ++nItem, d = document.createElement('div'); d.className = 'item';
    d.innerHTML = `<div><label for="i-s${n}">Servicio</label><select id="i-s${n}" class="campo" data-serv>${opServicios(sel)}</select></div>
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
    return `<div class="lista-num">${ic('ok')}${r.numero ? `<small>Remisión No.</small><b>${r.numero}</b>` : '<h2>Guardada en este celular</h2>'}</div>
      ${r.numero ? '' : `<div class="alerta">Se envía sola cuando vuelva la señal. Ahí sale el número y la puede mandar al cliente. No borre los datos del navegador.</div>${htmlTrabada()}`}
      <div class="tarjeta">${detalle(r)}</div>
      ${r.numero ? botonesPdf() : ''}
      <div class="acc"><button type="button" class="btn btn--claro btn--bloque btn--alto" data-paso="inicio">Seguir en ruta</button></div>`;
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
  const htmlVolver = (m) => `<form data-form="volver" class="pila" novalidate>${cab('Terminar salida')}
    <div class="tarjeta"><div class="ruta"><div><small>Kilometraje al salir</small><b>${num(m.salida.km_inicial)} km</b></div>${chapa(m.salida.placa)}</div>
      <label for="v-km">Kilometraje al llegar</label><div class="con-u"><input id="v-km" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles><span>km</span></div></div>
    <div class="tarjeta recorrido"><small>Recorrido</small><b id="v-rec">–</b><small>${plural(m.rems.filter((r) => r.salida_id === m.salida.id && r.estado === 'vigente').length, 'remisión hecha', 'remisiones hechas')}</small></div>
    <p class="estado" role="alert"></p>
    <div class="acc"><button type="submit" class="btn btn--rojo btn--bloque btn--alto">Terminar salida</button></div></form>`;

  const eventosViaje = () => {
    const caja = $('#viaje');
    const notaKm = () => {
      const i = $('#n-km'), v = numeroDe(i), sug = Number(i.dataset.sug || 0);
      $('#n-nota').textContent = !i.dataset.sug ? 'Elija el carro y aparece el último kilometraje.' : v != null && sug && v !== sug ? `El último registrado es ${num(sug)} km. Revise que esté bien.` : 'Es el último registrado. Corríjalo si no coincide con el tablero.';
    };
    caja.addEventListener('click', (e) => {
      const t = (s) => e.target.closest(s);
      let b;
      if ((b = t('[data-paso]')) && b !== caja) return irPaso(b.dataset.paso);
      if ((b = t('[data-rem]'))) return verRemision(mio().rems.find((r) => r.id === b.dataset.rem));
      if ((b = t('[data-carro]'))) {
        $$('[data-carro]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        const k = Number(b.dataset.km); $('#n-km').value = k ? num(k) : ''; $('#n-km').dataset.sug = k; notaKm(); return;
      }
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
      if (f.dataset.form === 'nueva') {
        const placa = $('[data-carro][aria-pressed=true]', f)?.dataset.carro, km = numeroDe($('#n-km'));
        if (!placa) return mal('Elija el carro.');
        if (km == null) return mal(ERRORES.FALTA_KM, $('#n-km'));
        cli = leerCliente(); if (cli?.falta) return mal(cli.falta, cli.campo);
        t = 'salir'; d = { id: crypto.randomUUID(), placa, servicio: $('#n-serv').value, km, hora: hora0 };
      } else if (!s) { return mal(ERRORES.SIN_SALIDA); }
      else if (f.dataset.form === 'volver') {
        const km = numeroDe($('#v-km'));
        if (km == null) return mal(ERRORES.FALTA_KM, $('#v-km'));
        if (km < s.km_inicial) return mal(ERRORES.KM_MENOR, $('#v-km'));
        // Un recorrido muy largo casi siempre es un número mal escrito: se pregunta una vez
        if (km - s.km_inicial > 1500 && b.dataset.seguro !== String(km)) { b.dataset.seguro = String(km); return mal(`¿Recorrió ${num(km - s.km_inicial)} km? Si está bien, toque otra vez.`, $('#v-km')); }
        t = 'volver'; d = { id: s.id, km, hora: hora0 };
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
        if (cli && t === 'salir') localStorage.setItem(claveCli(d.id), JSON.stringify(cli));
        const ya = await guardar(t, d);
        if (t === 'volver') localStorage.removeItem(claveCli(d.id));
        if (t === 'remision') { verRem = d.id; irPaso('lista'); }
        else { irPaso('inicio'); avisar(ya ? (t === 'salir' ? 'Buen viaje.' : 'Salida terminada.') : 'Guardado en el celular. Se envía cuando haya señal.', 'ok'); }
      } catch (err) { est.textContent = err.texto || textoError(err); }
      finally { ocupado(b, false); }
    });
  };

  /* =========================================================
     2 · HISTORIAL
     ========================================================= */
  let H = { que: 'remisiones', lista: [], listo: false }, pedidoH = 0;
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
    const ls = H.lista.filter((x) => !q || [x.cliente, x.numero, x.conductor_nombre].some((c) => sinTildes(c).includes(q)) || (qp && sinTildes(x.placa).includes(qp)));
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
  const verRemision = (r) => {
    if (!r) return;
    const f = abrir(`<h2 id="dlg-t">${r.numero ? 'Remisión No. ' + r.numero : 'Remisión por enviar'}</h2>
      ${r.estado === 'anulada' ? `<div class="alerta alerta--mal">Anulada: ${esc(r.motivo)}</div>` : ''}
      ${co([['Cliente', r.cliente], ['Dirección', r.direccion], ['Ciudad', r.ciudad], ['Teléfono', r.telefono], ['Transportador', r.transportador], ['Conductor', r.conductor_nombre], ['Placa', placaTxt(r.placa)],
        ...r.items.map((i) => [i.servicio, `${num(i.cantidad)} ${i.unidad}`]), ['Salida', r.salio_en && hora(r.salio_en)], ['Entrega', cuando(r.entregado_en)], ['Observaciones', r.observaciones]])}
      ${r.numero ? botonesPdf() : '<div class="alerta">El número sale cuando se envíe.</div>'}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button>${jefe && r.numero && r.estado === 'vigente' ? '<button type="button" class="btn btn--claro" data-anular>Anular</button>' : ''}</div>`, () => false);
    prepararPdf(r, f);
    $('[data-anular]', f)?.addEventListener('click', () => pedirMotivo(`¿Anular la remisión No. ${r.numero}?`, 'El número no se vuelve a usar.', 'Anular', async (m) => {
      await rpc('rem_anular', { p_id: r.id, p_motivo: m }); cambio++; cargar(); if (vista === 'historial') cargarHistorial(); avisar('Remisión anulada.', 'ok');
    }));
  };
  const verSalida = (s) => {
    if (!s) return;
    const listo = (t) => { cambio++; cargar(); cargarHistorial(); avisar(t, 'ok'); };
    const f = abrir(`<h2 id="dlg-t">Salida de ${esc(placaTxt(s.placa))}</h2>
      ${s.estado === 'anulada' ? `<div class="alerta alerta--mal">Anulada: ${esc(s.motivo)}</div>` : ''}
      ${co([['Conductor', s.conductor_nombre], ['Servicio', s.servicio], ['Salió', cuando(s.salio_en)], ['Volvió', s.volvio_en && cuando(s.volvio_en)], ['Km al salir', num(s.km_inicial)],
        ['El sistema decía', s.km_sugerido && s.km_sugerido !== s.km_inicial ? num(s.km_sugerido) + ' km' : ''], ['Km al llegar', s.km_final != null ? num(s.km_final) : ''], ['Recorrido', s.km_final != null ? num(s.km_final - s.km_inicial) + ' km' : '']])}
      ${jefe && s.estado !== 'anulada' ? `<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-km-fix>${s.estado === 'abierta' ? 'Cerrar esta salida' : 'Corregir kilometraje'}</button><button type="button" class="enlace enlace--rojo" data-anular>Anular salida</button></div>` : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false);
    $('[data-anular]', f)?.addEventListener('click', () => pedirMotivo('¿Anular esta salida?', 'Sus kilómetros dejan de contar.', 'Anular', async (m) => { await rpc('rem_anular_salida', { p_id: s.id, p_motivo: m }); listo('Salida anulada.'); }));
    $('[data-km-fix]', f)?.addEventListener('click', () => {
      const ab = s.estado === 'abierta', campo = (id, t, v) => `<label for="${id}">${t}</label><input id="${id}" class="campo campo--num" inputmode="numeric" autocomplete="off" data-miles value="${v ?? ''}">`;
      abrir(`<h2 id="dlg-t">${ab ? 'Cerrar salida' : 'Corregir kilometraje'}</h2>${ab ? `<p>Salió con ${num(s.km_inicial)} km.</p>` : campo('k-i', 'Kilometraje al salir', num(s.km_inicial))}
        ${campo('k-f', 'Kilometraje al llegar', ab ? '' : num(s.km_final))}${ab ? '' : '<label for="k-m">Motivo</label><input id="k-m" class="campo" maxlength="200" autocomplete="off">'}${pie('Guardar')}`, async (g) => {
        const fin = numeroDe($('#k-f', g));
        if (ab) await rpc('rem_volver', { p_id: s.id, p_km: fin, p_hora: new Date().toISOString() });
        else await rpc('rem_corregir_km', { p_id: s.id, p_inicial: numeroDe($('#k-i', g)), p_final: fin, p_motivo: $('#k-m', g).value });
        listo('Guardado.');
      }, true);
    });
  };
  const eventosHistorial = () => {
    $('#h-mes').value = hoyStr().slice(0, 7); $('#h-mes').max = hoyStr().slice(0, 7);
    $('#h-mes').addEventListener('change', cargarHistorial);
    $('#h-buscar').addEventListener('input', pintarHistorial);
    $('#h-que').addEventListener('click', (e) => {
      const b = e.target.closest('[data-que]'); if (!b) return;
      $$('[data-que]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      H.que = b.dataset.que; $('#h-buscar').placeholder = H.que === 'remisiones' ? 'Buscar número, cliente o placa' : 'Buscar conductor o placa'; cargarHistorial();
    });
    $('#historial').addEventListener('click', (e) => {
      const b = e.target.closest('[data-rem],[data-sal]'); if (!b) return;
      if (b.dataset.rem) verRemision(H.lista.find((x) => x.id === b.dataset.rem)); else verSalida(H.lista.find((x) => x.id === b.dataset.sal));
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
      ${panel('vehiculo', 'Vehículos', D.vehiculos.map((v) => fila('vehiculo', v.placa, chapa(v.placa), v.descripcion || 'Sin descripción', num(v.km) + ' km', v.activo)), 'Aún no hay vehículos.')}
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
    if (k === 'vehiculo') abrir(`<h2 id="dlg-t">${x ? 'Vehículo' : 'Nuevo vehículo'}</h2>${campo('a-placa', 'Placa', x?.placa, `maxlength="10" autocapitalize="characters" style="text-transform:uppercase"${x ? ' readonly' : ''}`)}${campo('a-desc', 'Descripción (opcional)', x?.descripcion, 'maxlength="60" placeholder="Carrotanque blanco"')}${campo('a-km', 'Kilometraje actual', x ? num(x.km) : '', 'inputmode="numeric" data-miles')}${activo}${pie('Guardar')}`, async (f) => {
      const p = v(f, '#a-placa').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!x && D.vehiculos.some((y) => y.placa === p)) { $('.estado', f).textContent = 'Esa placa ya está en la lista.'; return false; }
      await rpc('rem_guardar_vehiculo', { p_placa: p, p_descripcion: v(f, '#a-desc'), p_km: numeroDe($('#a-km', f)), p_activo: act(f) }); await guardado('Vehículo guardado.');
    }, true);
    else if (k === 'cliente') abrir(`<h2 id="dlg-t">${x ? 'Cliente' : 'Nuevo cliente'}</h2>${campo('a-nom', 'Nombre', x?.nombre, 'maxlength="80"')}${campo('a-dir', 'Dirección', x?.direccion, 'maxlength="120"')}${campo('a-ciu', 'Ciudad', x ? x.ciudad : 'Cartagena', 'maxlength="60"')}${campo('a-tel', 'Teléfono', x?.telefono, 'maxlength="40" type="tel"')}${activo}${pie('Guardar')}`, async (f) => {
      await rpc('rem_guardar_cliente', { p_id: x?.id ?? null, p_nombre: v(f, '#a-nom'), p_direccion: v(f, '#a-dir'), p_ciudad: v(f, '#a-ciu'), p_telefono: v(f, '#a-tel'), p_activo: act(f) }); await guardado('Cliente guardado.');
    }, true);
    else abrir(`<h2 id="dlg-t">${x ? 'Servicio' : 'Nuevo servicio'}</h2>${campo('a-nom', 'Nombre', x?.nombre, 'maxlength="80"')}${campo('a-uni', 'Se mide en', x?.unidad, 'maxlength="12" placeholder="m³, galones, viajes"')}${activo}${pie('Guardar')}`, async (f) => {
      await rpc('rem_guardar_servicio', { p_id: x?.id ?? null, p_nombre: v(f, '#a-nom'), p_unidad: v(f, '#a-uni'), p_activo: act(f) }); await guardado('Servicio guardado.');
    }, true);
  });

  /* ---------- Arranque ---------- */
  (async () => {
    try {
      sb = await obtenerCliente();
      // Sin "mantener la sesión": dura solo mientras el navegador esté abierto
      if (localStorage.getItem('llen_recordar') === '0' && !sessionStorage.getItem('llen_viva')) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      const { data } = await sb.auth.getSession();
      if (data.session) { sessionStorage.setItem('llen_viva', '1'); return await conSesion(data.session.user); }
    } catch (e) { console.warn('[Remisiones] Sin conexión al iniciar:', e); }
    mostrar('entrar');
    $('#en-usuario').focus();
  })();
})();
