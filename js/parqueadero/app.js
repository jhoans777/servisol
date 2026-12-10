/* Servisol Group · Parqueadero (entradas, salidas, cobro, mensualizados y turnos)
   - Entra con la misma cuenta de la página. Lo usan el administrador y quien tenga el
     puesto "parqueadero" en Usuarios.
   - Los datos están en Supabase (tablas web.parq_*). Aquí solo se leen; todo cambio pasa
     por funciones del servidor (supabase/08 a 11-parqueadero*.sql), que revisan el permiso y
     ponen la hora y el cobro. Ocultar botones aquí es solo comodidad.
   - Para guardar se necesita conexión. Sin señal se ve la última lista de este equipo. */
(() => {
  'use strict';
  const CFG = window.SERVISOL_SUPA, C = window.ParqCobro;
  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const soloNum = (v) => String(v ?? '').replace(/\D/g, '');
  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const plata = (n) => '$ ' + num(n);
  const TZ = { timeZone: 'America/Bogota' };
  const hoyStr = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', TZ);
  const hora = (t) => new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' });
  const cuando = (t) => (hoyStr(t) === hoyStr() ? 'Hoy' : new Date(t).toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short' })) + ' · ' + hora(t);
  const plural = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;
  const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const chapa = (p) => `<span class="chapa">${esc(C.mostrar(p))}</span>`;
  const badge = (t) => t === 'mensual' ? '<span class="badge badge--ok">Mensual</span>' : '<span class="badge badge--co">Diario</span>';

  const IC = {
    placa: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h10"/>',
    adentro: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    turno: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    mensual: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    horario: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 8.500-6.200"/><circle cx="17" cy="16" r="5"/><path d="M17 13.500V16l1.600 1.200"/>',
    tarifas: '<circle cx="12" cy="12" r="9"/><path d="M15 9c-1-2-6-2-6 .5s6 2.500 6 5-5 2.500-6 .5M12 6v12"/>',
    inicio: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    nomina: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M12 13v3l2 1"/>',
    basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    alerta: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

  /* ---------- Estado ---------- */
  const VACIO = { turno: null, estadias: [], mensuales: [], config: { valor_dia: 20000, valor_hora: null } };
  let sb = null, yo = null, jefe = false, D = VACIO, vista = 'placa', cargado = false;
  let filtro = 'todos', intento = null; // intento: { placa, id } para no registrar dos veces si se repite el envío
  const claveCache = () => 'parq_cache_' + yo.id;
  const abiertas = () => D.estadias.filter((e) => e.estado === 'abierta');
  const mensualDe = (p) => D.mensuales.find((m) => m.placa === p);
  const adentroDe = (p) => abiertas().find((e) => e.placa === p);
  const ms = (t) => Date.parse(t);
  const cuentaDe = (e) => C.calcular(ms(e.entrada_en), Date.now(), Number(D.config.valor_dia), D.config.valor_hora == null ? null : Number(D.config.valor_hora));

  /* ---------- Avisos, errores y ventanas ---------- */
  let tAviso = 0;
  const avisar = (txt, tipo = '') => {
    const a = $('#aviso'); a.hidden = false; a.className = 'aviso' + (tipo ? ' aviso--' + tipo : ''); a.textContent = txt;
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, tipo === 'mal' ? 6000 : 3200);
  };
  const ocupado = (b, si) => { if (si) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); b.disabled = si; };
  const ERRORES = {
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    PLACA_NO_VALIDA: 'Esa placa no es válida: use de 3 a 9 letras y números.',
    YA_ESTA_ADENTRO: 'Ese carro ya está adentro.',
    YA_ES_MENSUAL: 'Esa placa ya está en la lista.',
    REPETIDO: 'Esa entrada ya se había registrado. Intente de nuevo.',
    YA_SALIO: 'Ese carro ya salió.',
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    FALTA_MEDIO: 'Elija efectivo o transferencia.',
    FALTA_TARIFA: 'Falta el valor de la hora. Pídale al gerente que lo escriba en Tarifas.',
    VALOR_CAMBIO: 'El valor cambió porque pasó el tiempo. Revise el nuevo total.',
    VALOR_NO_VALIDO: 'Escriba un valor válido.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    FALTA_EMPRESA: 'Escriba la empresa o el dueño.',
    SIN_TURNO: 'No hay turno abierto. Ábralo en la pestaña Turno.',
    TURNO_DE_OTRO: 'El turno abierto es de otra persona.',
    TURNO_ABIERTO: 'Ya hay un turno abierto.',
    TURNO_CERRADO: 'Ese turno ya se cerró.',
    FALTA_HORA: 'Escriba el día y la hora en que entró.',
    HORA_FUTURA: 'Esa hora todavía no ha llegado.',
    FECHAS_AL_REVES: 'La salida debe ser después de la entrada.',
    FECHAS_CRUZADAS: 'Ese carro ya tiene otro registro a esa hora. Revise las fechas.',
    SIN_CAJA_ESE_DIA: 'Ese día no hubo turno, así que no hay caja donde sumar la plata.',
    ES_MENSUAL: 'Esa placa es mensual: no se cobra.',
    HORA_CRUZADA: 'Ese carro ya tuvo una salida después de esa hora. Revise el día y la hora.',
    HORARIO_NO_VALIDO: 'Escriba el nombre y las dos horas del turno.',
    PERSONA_NO_VALIDA: 'Esa persona ya no tiene ese puesto. Revíselo en Usuarios.',
    FALTA_HORARIO: 'Elija qué poner.',
    CELADOR_NOCHE: 'El celador solo trabaja de noche, de 6 p. m. a 6 a. m.',
    DOS_TURNOS: 'Hay alguien puesto dos veces el mismo día. Cámbielo antes de guardar.',
    FALTA_PERSONA: 'Elija la persona.',
    RANGO_NO_VALIDO: 'Revise las fechas. Se pueden agendar hasta 62 días a la vez.',
    FALTA_CONTADO: 'Escriba cuánto efectivo contó. Si no hay, escriba 0.',
    FALTA_CONCEPTO: 'Escriba en qué se gastó.',
  };
  const sinInstalar = (e) => ['PGRST202', 'PGRST205', '42P01'].includes(e?.code);
  const textoError = (e) => {
    const m = String(e?.message || e || '');
    const k = Object.keys(ERRORES).find((x) => m.includes(x));
    if (k) return ERRORES[k];
    if (!navigator.onLine || /fetch|network|load failed|timeout|abort/i.test(m)) return 'No hay conexión: no se guardó. Intente de nuevo cuando vuelva la señal.';
    if (sinInstalar(e)) return 'Falta instalar el parqueadero en Supabase (archivos 08, 09, 10, 11, 13, 14 y 15).';
    console.warn('[Parqueadero]', e);
    return 'No se pudo guardar. Intente de nuevo.';
  };
  const textoLectura = (e) => sinInstalar(e) ? textoError(e) : 'No se pudo cargar. Revise la conexión.';
  const rpc = async (nombre, datos) => {
    if (!navigator.onLine) throw new Error('network');
    const { data, error } = await sb.rpc(nombre, datos);
    if (error) throw error;
    return data;
  };

  const dlg = $('#dlg');
  let dlgTurno = 0;
  dlg.addEventListener('cancel', (e) => { if ($('[aria-busy="true"]', dlg)) e.preventDefault(); }); // no cerrar a mitad de un cobro
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-cerrar]')) return dlg.close();
    const b = e.target.closest('[data-medio]');
    if (b) $$('[data-medio]', dlg).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });

  /* Muestra un formulario en la ventana. `enviar` guarda; si falla, la ventana sigue abierta con lo escrito.
     Si devuelve false, tampoco se cierra. */
  const abrir = (htmlCaja, enviar, chica = false) => {
    dlg.className = 'dlg' + (chica ? ' dlg--chico' : '');
    dlg.innerHTML = `<form class="dlg__caja" novalidate>${htmlCaja}</form>`;
    const f = $('form', dlg), turno = ++dlgTurno;
    if (!dlg.open) dlg.showModal();
    const vigente = () => dlg.open && turno === dlgTurno;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = $('button[type=submit]', f), est = $('.estado', f), cancelar = $('[data-cerrar]', f);
      if (!b || b.disabled) return;
      ocupado(b, true); cancelar.disabled = true; est.textContent = '';
      try {
        const r = await enviar(f);
        if (r !== false && vigente()) dlg.close();
      } catch (err) {
        if (vigente()) est.textContent = textoError(err); else avisar(textoError(err), 'mal');
      } finally { ocupado(b, false); cancelar.disabled = false; }
    });
    return { f, vigente };
  };
  const pie = (si, no = 'Cancelar') => `<p class="estado" role="alert"></p>
    <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>${no}</button><button type="submit" class="btn btn--rojo">${si}</button></div>`;
  const segMedio = (m) => `<div class="seg" role="group" aria-label="Medio de pago">${['Efectivo', 'Transferencia'].map((x) => `<button type="button" data-medio="${x}" aria-pressed="${x === m}">${x}</button>`).join('')}</div>`;
  const medioDe = (f) => $('[data-medio][aria-pressed="true"]', f)?.dataset.medio || null;
  // Los campos de plata se ven con puntos: 20.000
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-plata]')) return;
    const v = soloNum(e.target.value).slice(0, 9);
    e.target.value = v ? num(v) : '';
  }, true);
  const valorDe = (inp) => { const v = soloNum(inp.value); return v === '' ? null : Number(v); };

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

  const borrarCache = () => Object.keys(localStorage).filter((k) => k.startsWith('parq_')).forEach((k) => localStorage.removeItem(k));
  const conSesion = async (user) => {
    let p = null;
    const k = 'parq_perfil_' + user.id;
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
    const tiene = (p.apps || []).includes('parqueadero');
    yo = p; jefe = p.rol === 'admin' || (p.rol === 'gerente' && tiene);
    if (!jefe && !tiene) { yo = null; mostrar('sinpermiso'); return; }
    await iniciarApp();
  };
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-salir]')) return;
    try { await sb?.auth.signOut(); } catch {}
    borrarCache(); location.reload();
  });

  /* ---------- Datos ---------- */
  const todas = async (hacer) => {
    let out = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await hacer().range(desde, desde + 999);
      if (error) throw error;
      out = out.concat(data);
      if (data.length < 1000) return out;
    }
  };
  let pidiendo = null, otraVez = false;
  const pedir = async () => {
    const inicioDia = new Date(hoyStr() + 'T00:00:00-05:00').toISOString();
    const [dentro, salidas, mensuales, config, turno] = await Promise.all([
      todas(() => sb.from('parq_estadias').select('*').eq('estado', 'abierta').order('id')),
      todas(() => sb.from('parq_estadias').select('*').eq('estado', 'cerrada').gte('salida_en', inicioDia).order('id')),
      todas(() => sb.from('parq_mensuales').select('placa, empresa').order('placa')),
      sb.from('parq_config').select('valor_dia, valor_hora').maybeSingle().then(({ data, error }) => { if (error) throw error; return data; }),
      rpc('parq_turno'),
    ]);
    if (otraVez) return; // se guardó algo mientras se leía: se vuelve a leer
    const fuera = new Set(salidas.map((e) => e.id));
    D = { turno: turno || null, estadias: [...dentro.filter((e) => !fuera.has(e.id)), ...salidas], mensuales, config: config || VACIO.config };
    cargado = true;
    try { localStorage.setItem(claveCache(), JSON.stringify(D)); } catch {}
  };
  const fallo = (t) => { const f = $('#falla'); f.textContent = t; f.hidden = !t; };
  const cargar = () => {
    if (pidiendo) { otraVez = true; return pidiendo; }
    pidiendo = (async () => {
      try {
        do { otraVez = false; await pedir(); } while (otraVez);
        fallo('');
        if (vista === 'turno') cargarSub(); else if (vista === 'horario') cargarSemana();
        return true;
      } catch (e) {
        if (sinInstalar(e)) fallo(textoError(e));
        else if (navigator.onLine) fallo('No se pudo actualizar la lista. Lo que ve puede estar atrasado.');
        return false;
      } finally { pidiendo = null; estadoRed(); pintar(); }
    })();
    return pidiendo;
  };
  const ponerEstadia = (e) => { // mostrar enseguida lo que respondió el servidor
    D = { ...D, estadias: [e, ...D.estadias.filter((x) => x.id !== e.id)].filter((x) => x.estado !== 'anulada') };
    pintar(); cargar();
  };
  const estadoRed = () => {
    const b = $('#red'), sin = !navigator.onLine;
    b.dataset.estado = sin ? 'sin' : 'ok';
    $('span', b).textContent = sin ? 'Sin señal' : 'En línea';
    b.title = sin ? 'Se ve la última lista guardada. Para registrar necesita señal.' : 'Toque para actualizar';
  };
  window.addEventListener('online', () => { if (yo) cargar(); });
  window.addEventListener('offline', () => { if (yo) estadoRed(); });

  /* ---------- Arranque de la app ---------- */
  const iniciarApp = async () => {
    try { const c = JSON.parse(localStorage.getItem(claveCache())); if (c?.estadias && c?.mensuales && c?.config) { D = { ...VACIO, ...c }; cargado = true; } } catch {}
    mostrar('app');
    armar(); irA('placa'); estadoRed();
    window.MiTurno.mostrar($('#mi-turno'), sb, yo);
    await cargar();
    setInterval(() => { if (document.hidden) return; if (navigator.onLine) cargar(); else pintar(); }, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) cargar(); });
  };

  const TABS = () => [['placa', 'Placa'], ['adentro', 'Adentro'], ['turno', 'Turno'], ['mensual', 'Mensuales'], ...(jefe ? [['horario', 'Horarios'], ['tarifas', 'Tarifas']] : [])];
  const armar = () => {
    $('#av').textContent = (yo.nombre.trim()[0] || '?').toUpperCase();
    $('#cuenta-nombre').textContent = yo.nombre;
    $('#cuenta-rol').textContent = yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente del parqueadero' : 'Empleado del parqueadero';
    const botones = TABS().map(([id, n]) => `<button type="button" data-tab="${id}">${ic(id)}<span>${n}</span></button>`).join('');
    $('#tabs').innerHTML = botones; $('#pestanas-arriba').innerHTML = botones;
    $('#m-agregar').hidden = !jefe;
    if (jefe) {
      // El horario tiene su propio apartado para quien lo arma
      $('[data-vista=horario]').append($('#turno-horario')); $('#turno-horario').hidden = false;
      $('[data-sub=horario]').remove(); $('#t-sub').classList.remove('seg--tres');
      document.documentElement.setAttribute('data-admin', '');
      const admin = yo.rol === 'admin', tiene = (a) => admin || (yo.apps || []).includes(a);
      $('#adm').hidden = false;
      $('#adm').innerHTML = `
        <img class="adm__logo" src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
        <div class="adm__tabs">
          <a class="adm__tab" href="index.html#inicio">${ic('inicio')}<span>Inicio</span></a>
          ${admin ? `<a class="adm__tab" href="index.html">${ic('web')}<span>Página web</span></a>` : ''}
          ${tiene('llenadero') ? `<a class="adm__tab" href="llenadero.html">${ic('llenadero')}<span>Llenadero</span></a>` : ''}
          <a class="adm__tab" href="parqueadero.html" aria-current="page">${ic('parqueadero')}<span>Parqueadero</span></a>
          ${admin ? `<span class="adm__tab" aria-disabled="true">${ic('nomina')}<span>Nómina</span><small>Pronto</small></span>` : ''}
          <a class="adm__tab" href="usuarios.html">${ic('usuarios')}<span>Usuarios</span></a>
        </div>`;
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { if (await cargar()) avisar('Lista actualizada.'); else avisar('No se pudo actualizar.', 'mal'); });
    const menu = $('#cuenta-menu'), av = $('#av');
    const cerrarMenu = () => { menu.hidden = true; av.setAttribute('aria-expanded', 'false'); };
    av.addEventListener('click', () => { menu.hidden = !menu.hidden; av.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.cuenta')) cerrarMenu(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarMenu(); });
    eventosPlaca(); eventosAdentro(); eventosTurno(); eventosHorario(); eventosMensuales(); eventosTarifas();
  };

  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    $('#franja').hidden = ['turno', 'mensual', 'horario', 'tarifas'].includes(v);
    pintar(); if (v === 'turno') cargarSub(); else if (v === 'horario') cargarSemana(); window.scrollTo(0, 0);
    if (v === 'placa' && matchMedia('(min-width:1024px)').matches) $('#placa').focus();
  };
  const pintar = () => {
    if (!yo) return;
    const hoy = new Date().toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' });
    $('#titulo-sub').textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1);
    const a = abiertas(), d = a.filter((e) => e.tipo === 'diario').length, n = (x) => cargado ? num(x) : '–';
    $('#franja').innerHTML = `<div><small>Adentro</small><b>${n(a.length)}</b></div><div><small>Diarios</small><b>${n(d)}</b></div><div><small>Mensuales</small><b>${n(a.length - d)}</b></div>`;
    ({ placa: pintarPlaca, adentro: pintarAdentro, turno: pintarTurno, mensual: pintarMensuales, horario: pintarSemana, tarifas: llenarTarifas })[vista]();
  };

  /* =========================================================
     1 · PLACA: registrar la entrada
     ========================================================= */
  const placaEscrita = () => C.normalizar($('#placa').value);
  let guardando = false;
  const pintarPlaca = () => {
    // Sin turno no se registra: así todo carro queda a nombre de alguien
    const falta = cargado && !puedeCaja();
    $('#form-entrada').hidden = falta; $('#placa-turno').hidden = !falta;
    if (falta) {
      const x = D.turno
        ? `<div class="tarjeta turno-cab"><div><b>El turno abierto es de ${esc(D.turno.nombre)}</b><small>Debe cerrarlo para que usted abra el suyo y registre carros. Si ya se fue, pídale al gerente que lo cierre.</small></div></div>`
        : `<div class="tarjeta turno-cab"><div><b>Primero abra el turno</b><small>Los carros que entren quedan a su nombre.</small></div></div>
           <button type="button" class="btn btn--rojo btn--bloque btn--alto" data-abrir-turno>Abrir turno</button>`;
      if ($('#placa-turno').dataset.x !== x) { $('#placa-turno').innerHTML = x; $('#placa-turno').dataset.x = x; }
      return;
    }
    const p = placaEscrita(), ok = C.valida(p), m = mensualDe(p), e = adentroDe(p);
    $('#placa-limpiar').hidden = !$('#placa').value;
    $('#registrar').disabled = guardando || !ok || !!e || !cargado;
    $('#quien').hidden = !ok || !!e || !!m || !cargado;

    let est = '', info = '';
    if (!cargado) est = p ? 'Cargando la lista…' : '';
    else if (e) {
      est = `<b>Ya está adentro</b>${badge(e.tipo)}`;
      info = `<div class="cuadre cuadre--amb">${ic('alerta')}<div><b>Entró: ${esc(cuando(e.entrada_en))}</b><p>Lleva ${C.tiempo(Date.now() - ms(e.entrada_en))}.</p>
        <button type="button" class="btn btn--pet btn--bloque" data-salida="${esc(e.id)}">Dar salida</button></div></div>`;
    } else if (m) {
      est = `<b>${esc(m.empresa)}</b>${badge('mensual')}`;
      info = `<div class="cuadre cuadre--ok">${ic('ok')}<div><b>Mensualizado</b><p>No se cobra ni al entrar ni al salir.</p></div></div>`;
    } else if (ok) {
      est = `<b>No es mensual</b>${badge('diario')}`;
      info = C.comun(p) ? `<div class="alerta alerta--info">Paga al salir: ${plata(D.config.valor_dia)} el día, o por horas si está menos de 10.</div>`
        : '<div class="alerta">Esta placa no tiene la forma de siempre. Revise que esté bien escrita.</div>';
    }
    $('#placa-estado').innerHTML = est;
    $('#placa-info').innerHTML = info;

    // Sugerencias: carros adentro y mensualizados que contienen lo escrito
    const sug = new Map();
    if (p.length >= 3 && !m && !e) {
      abiertas().forEach((x) => { if (x.placa.includes(p)) sug.set(x.placa, 'adentro'); });
      D.mensuales.forEach((x) => { if (x.placa.includes(p) && !sug.has(x.placa)) sug.set(x.placa, x.empresa); });
    }
    $('#sugerencias').innerHTML = [...sug].slice(0, 6).map(([x, t]) => `<button type="button" class="chip" data-elegir="${esc(x)}">${esc(C.mostrar(x))}<small>${esc(t)}</small></button>`).join('');
  };
  const limpiarPlaca = () => { $('#form-entrada').reset(); intento = null; pintarPlaca(); $('#placa').focus(); };
  const registrar = async (placa) => {
    if (guardando || !puedeCaja()) return;
    guardando = true;
    const btn = $('#registrar'), campo = $('#placa');
    btn.setAttribute('aria-busy', 'true'); campo.readOnly = true; pintarPlaca();
    if (intento?.placa !== placa) intento = { placa, id: crypto.randomUUID() };
    try {
      const datos = { p_id: intento.id, p_placa: placa, p_nombre: $('#q-nombre').value, p_telefono: $('#q-tel').value };
      const r = await rpc('parq_entrada', datos);
      ponerEstadia(r); limpiarPlaca();
      avisar(`Entró ${C.mostrar(r.placa)}${r.tipo === 'mensual' ? ' · mensual' : ''}.`, 'ok');
    } catch (err) {
      avisar(textoError(err), 'mal');
      if (/YA_ESTA_ADENTRO|REPETIDO|YA_SALIO|TURNO/.test(err?.message)) { intento = null; cargar(); }
    } finally { guardando = false; btn.removeAttribute('aria-busy'); campo.readOnly = false; pintarPlaca(); }
  };
  const eventosPlaca = () => {
    $('#placa').addEventListener('input', pintarPlaca);
    $('#placa-limpiar').addEventListener('click', limpiarPlaca);
    $('#sugerencias').addEventListener('click', (e) => {
      const b = e.target.closest('[data-elegir]'); if (!b) return;
      $('#placa').value = C.mostrar(b.dataset.elegir); pintarPlaca();
    });
    const pedirEntrada = () => {
      const p = placaEscrita();
      if (!cargado || guardando || adentroDe(p)) return;
      if (!C.valida(p)) return avisar('Escriba la placa completa.', 'mal');
      if (C.comun(p) || mensualDe(p)) return registrar(p);
      abrir(`<h2 id="dlg-t">¿La placa está bien?</h2><div class="dlg__placa">${chapa(p)}</div><p>No tiene la forma de siempre (ABC-123 o R-40457).</p>${pie('Sí, registrar', 'Corregir')}`,
        () => { registrar(p); }, true);
    };
    $('#form-entrada').addEventListener('submit', (e) => { e.preventDefault(); pedirEntrada(); });
  };

  /* =========================================================
     2 · ADENTRO: lista y salidas
     ========================================================= */
  const deQuien = (e) => e.tipo === 'mensual' ? e.empresa : [e.nombre, e.telefono].filter(Boolean).join(' · ');
  const accionesCobro = (e) => {
    const pl = esc(C.mostrar(e.placa)), id = esc(e.id);
    return `<div class="fila__acc"><button type="button" data-fechas="${id}" aria-label="Cambiar las fechas de ${pl}">${ic('calendario')}</button><button type="button" data-corregir="${id}" aria-label="Corregir el cobro de ${pl}">${ic('lapiz')}</button>${e.cobro_anulado ? '' : `<button type="button" class="borrar" data-anular-cobro="${id}" aria-label="Anular el cobro de ${pl}">${ic('basura')}</button>`}</div>`;
  };
  const estadia = (id) => D.estadias.find((x) => x.id === id) || cierres?.carros?.find((x) => x.id === id);
  let carroAbierto = null; // id del carro que se tocó en la lista
  const fichaCarro = (e, c) => {
    const turno = e.entrada_turno_nombre || '';
    const f = [['Lo registró', esc(e.entrada_por_nombre)], turno && turno !== e.entrada_por_nombre && ['Estaba de turno', esc(turno)],
      ['Entró', esc(cuando(e.entrada_en))], ['Lleva adentro', C.tiempo(Date.now() - ms(e.entrada_en))],
      e.tipo === 'mensual' ? ['Empresa', esc(e.empresa)] : ['Quién lo dejó', esc(e.nombre) || 'Sin nombre'],
      e.telefono && ['Teléfono', `<a href="tel:${esc(e.telefono.replace(/[^\d+]/g, ''))}">${esc(e.telefono)}</a>`],
      e.tipo === 'mensual' ? ['Cobro', 'Es mensual: no se cobra'] : c?.total != null && ['Debe hasta ahora', plata(c.total)],
      e.entrada_motivo && ['Hora cambiada por', `${esc(e.entrada_editada_por)}: ${esc(e.entrada_motivo)}`]].filter(Boolean);
    return `<dl class="pl__mas" id="carro-${esc(e.id)}">${f.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
  };
  const pintarAdentro = () => {
    const q = sinTildes($('#a-buscar').value.trim()), qp = C.normalizar(q), todosA = abiertas();
    const pasa = (e) => (filtro === 'todos' || e.tipo === filtro)
      && (!q || (qp && e.placa.includes(qp)) || sinTildes(`${e.nombre} ${e.telefono} ${e.empresa}`).includes(q));
    const cuenta = { todos: todosA.length, diario: todosA.filter((e) => e.tipo === 'diario').length };
    cuenta.mensual = cuenta.todos - cuenta.diario;
    $$('#a-filtro button').forEach((b) => {
      const f = b.dataset.filtro; b.setAttribute('aria-pressed', String(f === filtro));
      b.textContent = `${{ todos: 'Todos', diario: 'Diarios', mensual: 'Mensuales' }[f]} ${num(cuenta[f])}`;
    });
    const l = todosA.filter(pasa).sort((a, b) => ms(b.entrada_en) - ms(a.entrada_en));
    $('#adentro').innerHTML = l.length ? l.map((e) => {
      const c = e.tipo === 'diario' ? cuentaDe(e) : null;
      const ver = e.id === carroAbierto;
      return `<div class="pl${ver ? ' pl--ver' : ''}"><button type="button" class="pl__toca" data-carro="${esc(e.id)}" aria-expanded="${ver}"${ver ? ` aria-controls="carro-${esc(e.id)}"` : ''}>${chapa(e.placa)}<span class="pl__d"><b>${esc(deQuien(e) || 'Sin nombre')}</b><small>hace ${C.tiempo(Date.now() - ms(e.entrada_en))}</small><br>${badge(e.tipo)}${c?.total != null ? ` <span class="pl__v">${plata(c.total)}</span>` : ''}</span></button>
        <div class="pl__acc"><button type="button" class="btn btn--claro btn--chico" data-salida="${esc(e.id)}" aria-label="Dar salida a ${esc(C.mostrar(e.placa))}">Salida</button><div class="pl__en"><button type="button" class="enlace" data-hora="${esc(e.id)}" aria-label="Cambiar la hora de entrada de ${esc(C.mostrar(e.placa))}">Hora</button>${jefe ? `<button type="button" class="enlace" data-anular-entrada="${esc(e.id)}" aria-label="Anular la entrada de ${esc(C.mostrar(e.placa))}">Anular</button>` : ''}</div></div>${ver ? fichaCarro(e, c) : ''}</div>`;
    }).join('') : `<p class="vacio">${!cargado ? 'Cargando…' : todosA.length ? 'Ningún carro coincide.' : 'No hay carros adentro.'}</p>`;

    const sal = D.estadias.filter((e) => e.estado === 'cerrada' && hoyStr(e.salida_en) === hoyStr()).sort((a, b) => ms(b.salida_en) - ms(a.salida_en));
    const total = sal.reduce((s, e) => s + Number(e.cobrado || 0), 0);
    $('#salieron-sub').textContent = sal.length ? `${jefe ? '' : 'de usted o de su turno · '}${plural(sal.length, 'carro', 'carros')} · ${plata(total)}` : '';
    $('#salieron').innerHTML = sal.length ? sal.map((e) => {
      const men = e.tipo === 'mensual', est = e.cobro_anulado ? ' · cobro anulado' : e.corregido ? ' · corregido' : '';
      return `<div class="fila">${chapa(e.placa)}<div class="fila__d"><b>${men ? 'Mensual' : esc(e.medio)}</b><small>${hora(e.salida_en)} · ${esc(e.salida_por_nombre)}${est}</small></div>
        ${men ? '' : `<div class="fila__v"><b>${plata(e.cobrado)}</b></div>`}
        ${jefe && !men ? accionesCobro(e) : ''}</div>`;
    }).join('') : `<p class="vacio">${jefe ? 'Todavía no ha salido ningún carro hoy.' : 'Usted no ha registrado salidas hoy.'}</p>`;
  };

  /* ---------- Hora de entrada puesta a mano ---------- */
  const tsDe = (dia, hr) => { const t = dia && hr ? Date.parse(`${dia}T${hr}:00-05:00`) : NaN; return Number.isNaN(t) ? null : t; };
  const horaCampo = (t) => new Date(t).toLocaleTimeString('en-GB', { ...TZ, hour: '2-digit', minute: '2-digit' });
  const revisarHora = (t, motivoTxt) => {
    if (!t) throw new Error('FALTA_HORA');
    if (t > Date.now()) throw new Error('HORA_FUTURA');
    if (motivoTxt.trim().length < 3) throw new Error('FALTA_MOTIVO');
  };
  const cuantoVa = (t, mensual) => {
    if (!t) return '';
    if (t > Date.now()) return `<div class="alerta alerta--mal">${ERRORES.HORA_FUTURA}</div>`;
    const c = C.calcular(t, Date.now(), Number(D.config.valor_dia), D.config.valor_hora == null ? null : Number(D.config.valor_hora));
    return `<div class="alerta">Lleva ${C.tiempo(Date.now() - t)}.${mensual || c.total == null ? '' : ` Hasta ahora debe ${plata(c.total)}.`}</div>`;
  };
  const ventanaHora = (id, luego) => {
    const e = D.estadias.find((x) => x.id === id);
    if (!e || e.estado !== 'abierta') return avisar(ERRORES.YA_SALIO, 'mal');
    const { f } = abrir(`<h2 id="dlg-t">¿Cuándo entró?</h2><div class="dlg__placa">${chapa(e.placa)}</div>
      <div class="dos"><div><label for="z-dia">Día</label><input id="z-dia" class="campo" type="date" max="${hoyStr()}" value="${hoyStr(e.entrada_en)}"></div><div><label for="z-hora">Hora</label><input id="z-hora" class="campo" type="time" value="${horaCampo(e.entrada_en)}"></div></div>
      <label for="z-motivo">Motivo</label><input id="z-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="Se fue la luz, quedó mal…">
      <div id="z-aviso" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const t = tsDe($('#z-dia').value, $('#z-hora').value), m = $('#z-motivo').value;
      revisarHora(t, m);
      ponerEstadia(await rpc('parq_cambiar_entrada', { p_id: id, p_entrada: new Date(t).toISOString(), p_motivo: m }));
      avisar('Hora de entrada cambiada.', 'ok');
      if (luego) { luego(); return false; }
    });
    const ver = () => { $('#z-aviso').innerHTML = cuantoVa(tsDe($('#z-dia').value, $('#z-hora').value), e.tipo === 'mensual'); };
    f.addEventListener('input', ver); ver();
  };

  /* ---------- Salidas de días anteriores (solo gerente y administrador) ---------- */
  const camposFecha = (pre, txt, t) => `<div class="dos"><div><label for="${pre}-dia">${txt}</label><input id="${pre}-dia" class="campo" type="date" max="${hoyStr()}" value="${t ? hoyStr(t) : ''}"></div><div><label for="${pre}-hora">Hora</label><input id="${pre}-hora" class="campo" type="time" value="${t ? horaCampo(t) : ''}"></div></div>`;
  const fechaDe = (pre) => tsDe($(`#${pre}-dia`).value, $(`#${pre}-hora`).value);
  const revisarFechas = (en, sa) => {
    if (!en || !sa) throw new Error('FALTA_HORA');
    if (sa > Date.now()) throw new Error('HORA_FUTURA');
    if (sa <= en) throw new Error('FECHAS_AL_REVES');
  };
  // Dice a qué caja va la plata; se pregunta al servidor al cambiar la salida
  const vigilarCaja = (vigente) => {
    let ultima = null, reloj = 0;
    return (sa) => {
      if (sa === ultima) return;
      ultima = sa; clearTimeout(reloj); $('#f-caja').innerHTML = '';
      if (!sa || sa > Date.now()) return;
      reloj = setTimeout(async () => {
        let html;
        try {
          const t = await rpc('parq_turno_para', { p_salida: new Date(sa).toISOString() });
          html = t ? `<div class="alerta alerta--info">La plata entra al turno de ${esc(t.nombre)} (${esc(cuando(t.abierto_en))}${t.cerrado_en ? ', ya cerrado' : ', abierto'}).</div>`
            : `<div class="alerta alerta--mal">${ERRORES.SIN_CAJA_ESE_DIA}</div>`;
        } catch (e) { html = `<div class="alerta alerta--mal">${esc(sinInstalar(e) ? textoError(e) : 'No se pudo revisar el turno de ese día.')}</div>`; }
        if (vigente() && sa === ultima) $('#f-caja').innerHTML = html;
      }, 350);
    };
  };
  const despuesDeFechas = (r, txt) => { cierres = null; ponerEstadia(r); if (vista === 'turno' && sub === 'dia') cargarDia(); avisar(txt, 'ok'); };
  const cuentaEntre = (en, sa, vd, vh) => C.calcular(en, sa, Number(vd), vh == null ? null : Number(vh));

  // e: carro que sigue adentro (se cierra ese registro); sin e: uno que nunca se anotó
  const ventanaSalioAntes = (e = null, diaInicial = null) => {
    const id = e?.id || crypto.randomUUID(); let tocado = false;
    const { f, vigente } = abrir(`<h2 id="dlg-t">Salida de otro día</h2>
      ${e ? `<div class="dlg__placa">${chapa(e.placa)}<b>${esc(deQuien(e) || 'Sin nombre')}</b></div>` : `<div class="dos"><div><label for="f-placa">Placa</label><input id="f-placa" class="campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12" placeholder="ABC-123"></div><div><label for="f-nombre">Nombre (opcional)</label><input id="f-nombre" class="campo" autocomplete="off" maxlength="60"></div></div><div id="f-dentro" aria-live="polite"></div>`}
      ${camposFecha('f-en', 'Entró', e ? e.entrada_en : null)}${camposFecha('f-sa', 'Salió', null)}
      <label for="f-valor">Cuánto pagó</label><input id="f-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata>
      <div id="f-cuenta" class="nota" aria-live="polite"></div>
      ${segMedio(null)}
      <label for="f-motivo">Motivo</label><input id="f-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="No se anotó, se fue la luz…">
      <div id="f-caja" aria-live="polite"></div>${pie('Guardar salida')}`, async (fm) => {
      const placa = e ? e.placa : C.normalizar($('#f-placa').value), en = fechaDe('f-en'), sa = fechaDe('f-sa'), v = valorDe($('#f-valor')), medio = medioDe(fm), mot = $('#f-motivo').value.trim();
      if (!C.valida(placa)) throw new Error('PLACA_NO_VALIDA');
      revisarFechas(en, sa);
      if (v == null) throw new Error('VALOR_NO_VALIDO');
      if (!medio) throw new Error('FALTA_MEDIO');
      if (mot.length < 3) throw new Error('FALTA_MOTIVO');
      const r = await rpc('parq_salida_antes', { p_id: id, p_placa: placa, p_nombre: e ? '' : $('#f-nombre').value, p_entrada: new Date(en).toISOString(), p_salida: new Date(sa).toISOString(), p_valor: v, p_medio: medio, p_motivo: mot });
      despuesDeFechas(r, `Guardada la salida de ${C.mostrar(r.placa)} · ${plata(r.cobrado)}.`);
    });
    if (!e && diaInicial) $('#f-en-dia').value = diaInicial;
    if (diaInicial) $('#f-sa-dia').value = diaInicial;
    const caja = vigilarCaja(vigente);
    const ver = () => {
      const en = fechaDe('f-en'), sa = fechaDe('f-sa'), bien = en && sa && sa > en && sa <= Date.now();
      const c = bien ? cuentaEntre(en, sa, D.config.valor_dia, D.config.valor_hora) : null;
      $('#f-cuenta').textContent = c ? `Estuvo ${C.tiempo(sa - en)}.${c.total == null ? '' : ` Según la tarifa: ${plata(c.total)}.`}` : en && sa ? (sa <= en ? ERRORES.FECHAS_AL_REVES : ERRORES.HORA_FUTURA) : '';
      if (!tocado) $('#f-valor').value = c?.total == null ? '' : num(c.total);
      caja(sa);
      if (e) return;
      const p = C.normalizar($('#f-placa').value), x = adentroDe(p);
      $('#f-dentro').innerHTML = x && x.tipo === 'diario' ? `<div class="alerta">Ese carro sigue adentro (entró: ${esc(cuando(x.entrada_en))}). <button type="button" class="enlace" data-usar="${esc(x.id)}">Sacar ese</button></div>`
        : mensualDe(p) ? `<div class="alerta alerta--mal">${ERRORES.ES_MENSUAL}</div>` : '';
    };
    f.addEventListener('input', (ev) => { if (ev.target.id === 'f-valor') tocado = ev.target.value !== ''; ver(); });
    f.addEventListener('click', (ev) => { const b = ev.target.closest('[data-usar]'); if (b) ventanaSalioAntes(estadia(b.dataset.usar), $('#f-sa-dia').value || null); });
    ver();
  };

  const ventanaFechas = (id) => {
    const e = estadia(id); if (!e) return;
    const { f, vigente } = abrir(`<h2 id="dlg-t">Cambiar fechas</h2><div class="dlg__placa">${chapa(e.placa)}<b>${plata(e.cobrado)}</b></div>
      ${camposFecha('f-en', 'Entró', e.entrada_en)}${camposFecha('f-sa', 'Salió', e.salida_en)}
      <div id="f-cuenta" class="nota" aria-live="polite"></div>
      <label for="f-motivo">Motivo</label><input id="f-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="Quedó mal anotado…">
      <div id="f-caja" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const [en, sa] = leer(), mot = $('#f-motivo').value.trim();
      revisarFechas(en, sa);
      if (mot.length < 3) throw new Error('FALTA_MOTIVO');
      despuesDeFechas(await rpc('parq_cambiar_fechas', { p_id: id, p_entrada: new Date(en).toISOString(), p_salida: new Date(sa).toISOString(), p_motivo: mot }), 'Fechas cambiadas.');
    });
    const caja = vigilarCaja(vigente);
    // El campo no muestra los segundos: si no lo tocan, se deja la hora exacta que tenía
    const inicial = [fechaDe('f-en'), fechaDe('f-sa')];
    const leer = () => [['f-en', e.entrada_en], ['f-sa', e.salida_en]].map(([k, o], i) => { const t = fechaDe(k); return t === inicial[i] ? ms(o) : t; });
    const ver = () => {
      const [en, sa] = leer(), bien = en && sa && sa > en;
      const c = bien ? cuentaEntre(en, sa, e.valor_dia ?? D.config.valor_dia, e.valor_hora) : null;
      $('#f-cuenta').textContent = c ? `Estuvo ${C.tiempo(sa - en)}.${c.total == null ? '' : ` Según la tarifa: ${plata(c.total)}.`} Lo cobrado sigue en ${plata(e.cobrado)}.` : en && sa ? ERRORES.FECHAS_AL_REVES : '';
      caja(sa === ms(e.salida_en) ? null : sa);
    };
    f.addEventListener('input', ver); ver();
  };

  const linea = (a, b) => `<div class="cuenta-l"><span>${a}</span><b>${b}</b></div>`;
  const ventanaSalida = async (id, aviso = '', medioPrevio = null) => {
    const e = D.estadias.find((x) => x.id === id);
    if (!e || e.estado !== 'abierta') { if (dlg.open) dlg.close(); return avisar(ERRORES.YA_SALIO, 'mal'); }
    const cab = `<div class="dlg__placa">${chapa(e.placa)}<b>${esc(deQuien(e) || 'Sin nombre')}</b></div>`;
    const alSalir = (r) => {
      ponerEstadia(r);
      avisar(r.tipo === 'mensual' ? `Salió ${C.mostrar(r.placa)}, sin cobro.` : `Salió ${C.mostrar(r.placa)} · ${plata(r.cobrado)}.`, 'ok');
      if (vista === 'placa' && placaEscrita() === r.placa) limpiarPlaca();
    };
    if (e.tipo === 'mensual') {
      abrir(`<h2 id="dlg-t">Dar salida</h2>${cab}${linea('Entró', cuando(e.entrada_en))}<p>Es mensualizado: no se cobra.</p>${pie('Dar salida')}`,
        async () => { alSalir(await rpc('parq_salida', { p_id: id })); }, true);
      return;
    }
    if (!turnoListo(id, e)) return;
    // La cuenta la hace el servidor, con su propia hora
    const espera = abrir(`<h2 id="dlg-t">Salida y cobro</h2>${cab}<p>Calculando…</p>${pie('Cobrar y salir')}`, () => false);
    $('button[type=submit]', espera.f).disabled = true;
    let c;
    try { c = await rpc('parq_cotizar', { p_id: id }); }
    catch (err) {
      if (espera.vigente()) { dlg.close(); avisar(textoError(err), 'mal'); }
      if (/YA_SALIO/.test(err?.message)) cargar();
      return;
    }
    if (!espera.vigente()) return;
    if (c.tipo === 'mensual') { e.tipo = 'mensual'; cargar(); return ventanaSalida(id); } // lo acaban de pasar a mensual
    const sinTarifa = c.total == null, vh = Math.min(c.horas * c.valor_hora, c.valor_dia);
    const horasTxt = plural(c.horas, 'hora', 'horas');
    const { f } = abrir(`<h2 id="dlg-t">Salida y cobro</h2>${cab}
      ${linea('Entró <button type="button" class="enlace" data-cambiar-hora>Cambiar</button>', cuando(e.entrada_en))}${linea('Sale', cuando(c.ahora))}
      ${c.dias ? linea(`${plural(c.dias, 'día', 'días')} × ${plata(c.valor_dia)}`, plata(c.dias * c.valor_dia)) : ''}
      ${c.horas && !sinTarifa ? linea(c.horas * c.valor_hora > c.valor_dia ? `${horasTxt} (tope de un día)` : `${horasTxt} × ${plata(c.valor_hora)}`, plata(vh)) : ''}
      ${e.entrada_motivo ? `<div class="alerta alerta--info">Hora puesta a mano por ${esc(e.entrada_editada_por)}: ${esc(e.entrada_motivo)}</div>` : ''}
      <div class="resultado"><div><small>Total a cobrar</small><b>${sinTarifa ? 'Sin definir' : plata(c.total)}</b></div><button type="button" class="enlace" data-otro>Otro valor</button></div>
      ${sinTarifa ? `<div class="alerta">${jefe ? 'Falta el valor de la hora: escríbalo en Tarifas, o use "Otro valor".' : 'Falta el valor de la hora. Avísele al gerente, o use "Otro valor".'}</div>` : ''}
      <div data-caja-otro hidden><label for="s-valor">Valor que se cobra</label><input id="s-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata>
        <label for="s-motivo">Motivo</label><input id="s-motivo" class="campo" autocomplete="off" maxlength="200"></div>
      ${segMedio(medioPrevio)}${jefe ? '<button type="button" class="enlace" data-salio-antes>Ya salió otro día</button>' : ''}${pie('Cobrar y salir')}`, async (fm) => {
      const medio = medioDe(fm), datos = { p_id: id, p_esperado: c.total, p_medio: medio };
      if (!medio) throw new Error('FALTA_MEDIO');
      if (!$('[data-caja-otro]', fm).hidden) {
        datos.p_valor = valorDe($('#s-valor')); datos.p_motivo = $('#s-motivo').value.trim();
        if (datos.p_valor == null) throw new Error('VALOR_NO_VALIDO');
        if (datos.p_motivo.length < 3) throw new Error('FALTA_MOTIVO');
      }
      try { alSalir(await rpc('parq_salida', datos)); }
      catch (err) {
        if (/YA_SALIO|TURNO/.test(err?.message)) cargar();
        if (!/VALOR_CAMBIO/.test(err?.message)) throw err;
        ventanaSalida(id, ERRORES.VALOR_CAMBIO, medio);
        return false;
      }
    });
    if (aviso) $('.estado', f).textContent = aviso;
    const bCobrar = $('button[type=submit]', f);
    bCobrar.disabled = sinTarifa;
    $('[data-salio-antes]', f)?.addEventListener('click', () => ventanaSalioAntes(e));
    $('[data-cambiar-hora]', f).addEventListener('click', () => ventanaHora(id, () => ventanaSalida(id)));
    $('[data-otro]', f)?.addEventListener('click', (ev) => {
      const caja = $('[data-caja-otro]', f); caja.hidden = !caja.hidden;
      ev.currentTarget.textContent = caja.hidden ? 'Otro valor' : 'Usar el calculado';
      bCobrar.disabled = sinTarifa && caja.hidden;
      if (!caja.hidden) $('#s-valor').focus();
    });
  };

  const campoMotivo = '<label for="c-motivo">Motivo</label><input id="c-motivo" class="campo" autocomplete="off" maxlength="200">';
  const motivo = () => { const t = $('#c-motivo').value.trim(); if (t.length < 3) throw new Error('FALTA_MOTIVO'); return t; };
  const eventosAdentro = () => {
    $('#a-buscar').addEventListener('input', pintarAdentro);
    $('#adentro').addEventListener('click', (e) => {
      const b = e.target.closest('[data-carro]'); if (!b) return;
      const id = b.dataset.carro; carroAbierto = carroAbierto === id ? null : id;
      pintarAdentro(); $(`[data-carro="${id}"]`)?.focus({ preventScroll: true });
    });
    $('#a-filtro').addEventListener('click', (e) => { const b = e.target.closest('[data-filtro]'); if (b) { filtro = b.dataset.filtro; pintarAdentro(); } });
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-salida],[data-hora],[data-fechas],[data-agregar-salida],[data-corregir],[data-anular-cobro],[data-anular-entrada]'); if (!b) return;
      const ds = b.dataset, id = ds.salida || ds.corregir || ds.anularCobro || ds.anularEntrada;
      if (ds.salida) return ventanaSalida(id);
      if (ds.hora) return ventanaHora(ds.hora);
      if (ds.fechas) return ventanaFechas(ds.fechas);
      if ('agregarSalida' in ds) return ventanaSalioAntes(null, elDia());
      const e = estadia(id); if (!e) return;
      const cab = `<div class="dlg__placa">${chapa(e.placa)}</div>`;
      if (ds.corregir) abrir(`<h2 id="dlg-t">Corregir cobro</h2>${cab}<label for="c-valor">Valor cobrado</label><input id="c-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata value="${num(e.cobrado)}">${segMedio(e.medio)}${campoMotivo}${pie('Guardar')}`, async (f) => {
        const v = valorDe($('#c-valor')); if (v == null) throw new Error('VALOR_NO_VALIDO');
        ponerEstadia(await rpc('parq_corregir_cobro', { p_id: id, p_valor: v, p_medio: medioDe(f), p_motivo: motivo() })); avisar('Cobro corregido.', 'ok');
      });
      else if (ds.anularCobro) abrir(`<h2 id="dlg-t">Anular cobro</h2>${cab}<p>El cobro de ${plata(e.cobrado)} queda en $ 0. El carro sigue afuera.</p>${campoMotivo}${pie('Anular cobro')}`, async () => {
        ponerEstadia(await rpc('parq_anular_cobro', { p_id: id, p_motivo: motivo() })); avisar('Cobro anulado.', 'ok');
      });
      else abrir(`<h2 id="dlg-t">Anular entrada</h2>${cab}<p>Úselo si la placa se registró por error. El carro sale de la lista sin cobro.</p>${campoMotivo}${pie('Anular entrada')}`, async () => {
        ponerEstadia(await rpc('parq_anular_entrada', { p_id: id, p_motivo: motivo() })); avisar('Entrada anulada.', 'ok');
      });
    });
  };

  /* =========================================================
     3 · TURNO: abrir, gastos, cerrar y cierre del día
     ========================================================= */
  const esMiTurno = () => D.turno?.abierto_por === yo.id;
  const puedeCaja = () => !!D.turno && (jefe || esMiTurno());
  const kpi = (a, b, c, os) => `<div class="kpi${os ? ' kpi--os' : ''}"><small>${a}</small><b>${b}</b><em>${c}</em></div>`;
  const carros = (n) => plural(n, 'carro', 'carros');
  const menos = (n) => (n < 0 ? '− ' : '') + plata(Math.abs(n));
  const descuadre = (d) => d === 0 ? '<span class="badge badge--ok">Cuadra</span>'
    : `<span class="badge ${d < 0 ? 'badge--mal' : 'badge--co'}">${d < 0 ? 'Falta' : 'Sobra'} ${plata(Math.abs(d))}</span>`;
  const filaGasto = (g, quitar) => `<div class="fila"><div class="fila__d"><b>${esc(g.concepto)}</b><small>${hora(g.creado_en)} · ${esc(g.nombre)}</small></div><div class="fila__v"><b>${plata(g.valor)}</b></div>
    ${quitar ? `<div class="fila__acc"><button type="button" class="borrar" data-quitar-gasto="${esc(g.id)}" aria-label="Quitar el gasto ${esc(g.concepto)}">${ic('basura')}</button></div>` : ''}</div>`;
  const ponerTurno = (t) => { D = { ...D, turno: t }; pintar(); cargar(); };

  let sub = 'turno'; // turno | dia | horario
  const cargarSub = () => { if (sub === 'dia') cargarDia(); else if (sub === 'horario') cargarSemana(); };
  const pintarTurno = () => {
    const t = D.turno, enTurno = sub === 'turno', ve = puedeCaja() && enTurno;
    $$('#t-sub button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sub === sub)));
    $('#turno-caja').hidden = !enTurno;
    $('#turno-caja').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>' : !t
      ? `<div class="tarjeta turno-cab"><div><b>No hay turno abierto</b><small>Para registrar carros y cobrar hay que abrirlo. La caja empieza en $ 0.</small></div></div>
         <button type="button" class="btn btn--rojo btn--bloque btn--alto" data-abrir-turno>Abrir turno</button>`
      : `<div class="tarjeta turno-cab"><div><b>Turno de ${esc(t.nombre)}</b><small>Abierto: ${esc(cuando(t.abierto_en))}</small></div><span class="badge badge--ok">Abierto</span></div>`
        + (ve ? `<div class="kpis">${kpi('Efectivo que debe tener', menos(t.debe), 'Cobros menos gastos', true)}${kpi('Transferencias', plata(t.transferencias), carros(t.carros_tr))}${kpi('Cobrado en el turno', plata(t.efectivo + t.transferencias), carros(t.carros_ef + t.carros_tr))}${kpi('Gastos', plata(t.gastos), plural(t.lista.length, 'gasto', 'gastos'))}</div>`
          : '<div class="alerta alerta--info">Para abrir el suyo, esta persona debe cerrar primero. Si ya se fue, pídale al gerente que lo cierre.</div>');
    $('#turno-gastos').hidden = !ve;
    $('#turno-cerrar').hidden = !ve;
    if (ve) $('#gastos').innerHTML = t.lista.length ? t.lista.map((g) => filaGasto(g, true)).join('') : '<p class="vacio">Sin gastos en este turno.</p>';
    $('#turno-dia').hidden = sub !== 'dia';
    if (!jefe) $('#turno-horario').hidden = sub !== 'horario';
    if (sub === 'dia') pintarDia();
    if (sub === 'horario') pintarSemana();
  };

  /* ---------- Cierre del día ---------- */
  let dia = null, cierres = null; // dia null = hoy; cierres: { dia, lista }
  const elDia = () => dia || hoyStr();
  const moverDia = (n) => { const x = hoyStr(Date.parse(elDia() + 'T12:00:00-05:00') + n * 864e5); dia = x >= hoyStr() ? null : x; cierres = null; pintarDia(); cargarDia(); };
  const cargarDia = async () => {
    const d = elDia();
    let r;
    try {
      r = { dia: d, lista: await rpc('parq_cierres', { p_dia: d }) };
      const ids = r.lista.map((t) => t.id);
      if (jefe && ids.length) r.carros = await todas(() => sb.from('parq_estadias').select('*').eq('estado', 'cerrada').in('turno_id', ids).order('id'));
    }
    catch (e) { r = cierres?.dia === d ? cierres : { dia: d, error: textoLectura(e) }; }
    if (d !== elDia()) return; // ya se pasó a otro día
    cierres = r; if (vista === 'turno' && sub === 'dia') pintarDia();
  };
  // Lo que cambió un jefe después de cerrado el turno
  const corregido = (t) => t.cerrado_en && (t.cuentas.debe !== t.esperado || t.cuentas.transferencias !== t.transferencias);
  const horario = (t) => `${hora(t.abierto_en)} a ${t.cerrado_en ? (hoyStr(t.cerrado_en) === hoyStr(t.abierto_en) ? hora(t.cerrado_en) : cuando(t.cerrado_en)) : 'ahora'}`;
  const pintarDia = () => {
    const d = elDia(), f = new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' });
    $('#dia-t').textContent = d === hoyStr() ? 'Hoy · ' + f : f.charAt(0).toUpperCase() + f.slice(1);
    $('#dia-sig').disabled = d === hoyStr();
    const c = cierres?.dia === d ? cierres : null, l = c?.lista;
    $('#dia-agregar').hidden = !jefe;
    if (!l) { $('#dia-kpis').innerHTML = ''; $('#dia-especiales').innerHTML = ''; $('#dia-carros').innerHTML = ''; $('#dia-turnos').innerHTML = `<p class="vacio">${c?.error ? esc(c.error) : 'Cargando…'}</p>`; return; }
    const suma = (k) => l.reduce((s, t) => s + t.cuentas[k], 0), nG = l.reduce((s, t) => s + t.cuentas.lista.length, 0);
    $('#dia-kpis').innerHTML = !l.length ? '' : kpi('Cobrado', plata(suma('efectivo') + suma('transferencias')), carros(suma('carros_ef') + suma('carros_tr')), true)
      + kpi('Efectivo a entregar', menos(suma('debe')), 'Ya sin gastos') + kpi('Transferencias', plata(suma('transferencias')), carros(suma('carros_tr'))) + kpi('Gastos', plata(suma('gastos')), plural(nG, 'gasto', 'gastos'));
    $('#dia-turnos').innerHTML = !l.length ? '<p class="vacio">No hubo turnos ese día.</p>' : l.map((t) => `<button type="button" class="fila fila--btn" data-ver-turno="${esc(t.id)}">
      <span class="fila__d"><b>${esc(t.abierto_por_nombre)}</b><small>${horario(t)}${corregido(t) ? ' · corregido después' : ''}</small></span>
      <span class="fila__v"><b>${plata(t.cuentas.efectivo + t.cuentas.transferencias)}</b>${t.cerrado_en ? descuadre(t.contado - t.esperado) : '<span class="badge">Abierto</span>'}</span></button>`).join('');
    const car = [...(c.carros || [])].sort((a, b) => ms(b.salida_en) - ms(a.salida_en));
    $('#dia-carros').innerHTML = !car.length ? '' : `<h2 class="t-sec">Carros cobrados <small>${num(car.length)}</small></h2><div class="tarjeta lista">${car.map((e) => `<div class="fila">${chapa(e.placa)}<div class="fila__d"><b>${esc(e.medio)}</b><small>${hoyStr(e.salida_en) === d ? hora(e.salida_en) : esc(cuando(e.salida_en))} · ${esc(e.salida_por_nombre)}${e.cobro_anulado ? ' · cobro anulado' : e.agregada ? ' · agregado después' : e.fechas_motivo ? ' · fechas cambiadas' : e.corregido ? ' · corregido' : ''}</small></div><div class="fila__v"><b>${plata(e.cobrado)}</b></div>${accionesCobro(e)}</div>`).join('')}</div>`;
    const esp = l.flatMap((t) => (t.especiales || []).map((x) => ({ ...x, de: t.abierto_por_nombre })));
    $('#dia-especiales').innerHTML = !esp.length ? '' : `<h2 class="t-sec">Para revisar <small>cobros cambiados y fechas puestas a mano</small></h2><div class="tarjeta lista">${esp.map((x) => `<div class="fila">${chapa(x.placa)}<div class="fila__d">
      ${x.anulado ? '<b>Cobro anulado</b>' : x.corregido ? `<b>${plata(x.cobrado)}${x.calculado == null ? '' : ` en vez de ${plata(x.calculado)}`}</b>` : `<b>${plata(x.cobrado)}</b>`}
      ${x.motivo ? `<small>${esc(x.motivo)}</small>` : ''}${x.hora_motivo ? `<small>Hora puesta por ${esc(x.hora_por)}: ${esc(x.hora_motivo)}</small>` : ''}${x.fechas_motivo ? `<small>${x.agregada ? 'Agregado después por' : 'Fechas cambiadas por'} ${esc(x.fechas_por)}: ${esc(x.fechas_motivo)}</small>` : ''}<small>Turno de ${esc(x.de)}</small></div></div>`).join('')}</div>`;
  };
  const verTurno = (t) => {
    const c = t.cuentas;
    abrir(`<h2 id="dlg-t">Turno de ${esc(t.abierto_por_nombre)}</h2><p>${esc(cuando(t.abierto_en))}${t.cerrado_en ? ` a ${hoyStr(t.cerrado_en) === hoyStr(t.abierto_en) ? hora(t.cerrado_en) : esc(cuando(t.cerrado_en))}` : ' · sigue abierto'}</p>
      ${linea('Efectivo · ' + carros(c.carros_ef), plata(c.efectivo))}${linea('Gastos', plata(c.gastos))}${linea('Transferencias · ' + carros(c.carros_tr), plata(c.transferencias))}
      ${t.cerrado_en ? linea('Debía tener al cerrar', menos(t.esperado)) + linea('Contó', plata(t.contado)) + linea('Resultado', descuadre(t.contado - t.esperado)) : linea('Debe tener', menos(c.debe))}
      ${t.motivo ? `<div class="alerta">Motivo: ${esc(t.motivo)}</div>` : ''}
      ${t.cerrado_por && t.cerrado_por !== t.abierto_por ? `<div class="alerta alerta--info">Lo cerró ${esc(t.cerrado_por_nombre)}.</div>` : ''}
      ${corregido(t) ? `<div class="alerta">Después de cerrar se corrigieron o agregaron cobros. Ahora el efectivo daría ${menos(c.debe)} y las transferencias ${plata(c.transferencias)}.</div>` : ''}
      ${c.lista.length ? `<h3 class="t-sec">Gastos</h3><div class="lista">${c.lista.map((g) => filaGasto(g)).join('')}</div>` : ''}
      <div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--claro" data-cerrar>Volver</button></div>`);
  };

  /* ---------- Horario de la semana: lo arma el jefe en su apartado; los demás lo ven en Turno ---------- */
  let semDia = null, semana = null; // semDia null = esta semana; semana: respuesta de parq_semana (+ antes: el domingo anterior)
  let pincel = null; // lo que se pone al tocar una casilla: id de turno, tipo, '' (borrar) o null (abrir la casilla)
  let cola = Promise.resolve(), enCola = 0, pedSem = 0; // lo agendado se guarda en orden; una respuesta vieja no pisa lo nuevo
  const masDias = (d, n) => hoyStr(Date.parse(d + 'T12:00:00-05:00') + n * 864e5);
  const lunesDe = (d) => masDias(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const elLunes = () => lunesDe(semDia || hoyStr());
  // Al armar el horario solo se ofrece Descanso; permisos y vacaciones van por su botón. Incapacidad: solo para lo ya guardado
  const TIPOS = { libre: 'Descanso', permiso: 'Permiso', vacaciones: 'Vacaciones', incapacidad: 'Incapacidad' };
  const doce = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
  const duracion = (s) => { const m = Math.round(s / 60); return `${num(Math.floor(m / 60))} h${m % 60 ? ` ${m % 60} min` : ''}`; };
  const fechaLarga = (d) => { const t = new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const ponerSemana = (r) => {
    if (r.lunes !== elLunes()) return;
    semana = { ...r, antes: r.antes || (semana?.lunes === r.lunes ? semana.antes : []) || [] };
    pintarSemana();
  };
  const cargarSemana = async () => {
    const l = elLunes(), n = ++pedSem;
    const vale = () => n === pedSem && !enCola && l === elLunes();
    try {
      const [r, ant] = await Promise.all([rpc('parq_semana', { p_dia: l }), jefe ? rpc('parq_semana', { p_dia: masDias(l, -7) }) : null]);
      if (vale()) ponerSemana({ ...r, antes: (ant?.agenda || []).filter((a) => a.dia === masDias(l, -1)) });
    } catch (e) { if (vale() && semana?.lunes !== l) { semana = { lunes: l, error: textoLectura(e) }; pintarSemana(); } }
  };
  // Guarda un día de una persona. q: id de turno, tipo (libre, vacaciones…) o '' para dejarlo sin asignar
  const agendar = (persona, dia, q, como, nota = '', falto = false) => {
    const tipo = !q ? null : TIPOS[q] ? q : 'turno';
    enCola++; pedSem++;
    const r = cola.then(() => rpc('parq_agendar', { p_persona: persona, p_dia: dia, p_tipo: tipo, p_horario: tipo === 'turno' ? q : null, p_como: como, p_nota: nota, p_falto: falto }));
    cola = r.then(() => {}, () => {}).then(() => { enCola--; });
    return r;
  };
  const agendado = (persona, dia) => semana?.agenda?.find((x) => x.persona === persona && x.dia === dia);
  // Celador: con emoji para distinguirlo. La noche es obligatoria; de día se puede poner si se quiere.
  const R = window.ParqReparto;
  const esCel = (p) => !!p?.celador && !p.empleado;
  const conEmoji = (p) => (esCel(p) ? '👮 ' : '') + p.nombre;
  const turnosDe = (como) => como === 'celador' ? semana.horarios : R.turnosDe(semana.horarios, como);
  const NO_VIENE = { libre: 'de descanso', permiso: 'de permiso', vacaciones: 'de vacaciones', incapacidad: 'con incapacidad' };
  const ausente = (persona, dia, agenda = semana.agenda) => NO_VIENE[agenda.find((a) => a.persona === persona && a.dia === dia)?.tipo] || '';
  // Quién más del mismo puesto ya está a esas horas (un empleado y un celador sí van juntos)
  const choque = (persona, dia, h, como, agenda = semana.agenda) => !h ? [] : agenda.filter((a) => a.dia === dia && a.persona !== persona && a.tipo === 'turno' && !a.falto && a.como === como
    && semana.personas.find((p) => p.id === a.persona)?.activa !== false && R.cruza(R.rango(a, dia), R.rango(h, dia)))
    .map((a) => semana.personas.find((p) => p.id === a.persona)?.nombre || a.persona_nombre || 'Otra persona');
  // Lo que hay que avisar antes de poner a trabajar a alguien
  const avisosDe = (p, dia, q, como, agenda = semana.agenda) => {
    const h = semana.horarios.find((x) => x.id === q); if (!h) return [];
    const fuera = ausente(p.id, dia, agenda), otros = choque(p.id, dia, h, como, agenda);
    return [...(fuera ? [`${p.nombre} está ${fuera} ese día.`] : []), ...(otros.length ? [`${otros.join(' y ')} ya ${otros.length > 1 ? 'están' : 'está'} en ${h.nombre} ese día: quedarían ${otros.length + 1} ${como === 'celador' ? 'celadores' : 'empleados'} en el mismo horario.`] : [])];
  };
  const cajaAvisos = (l) => l.length ? `<div class="alerta">${l.map((x) => `<p>⚠️ ${esc(x)}</p>`).join('')}</div>` : '';
  const queDe = (a) => !a ? '' : a.tipo === 'turno' ? a.horario_id : a.tipo;
  const entrada = (persona, dia, q, como) => {
    if (!q) return null;
    const h = semana.horarios.find((x) => x.id === q), v = agendado(persona, dia);
    if (!TIPOS[q] && !h) return v || null; // turno ya quitado
    return { persona, dia, como, tipo: TIPOS[q] ? q : 'turno', horario_id: h?.id || null, horario: h?.nombre || '', inicia: h?.inicia, termina: h?.termina, falto: false, nota: '' };
  };
  // Un toque con el pincel: se ve de una vez y se guarda detrás; si falla, esa casilla vuelve como estaba
  const pintarCasilla = (p, dia, seguro = false) => {
    const antes = agendado(p.id, dia), como = antes?.como || (p.empleado ? 'empleado' : 'celador'), l = semana.lunes;
    const q = queDe(antes) === pincel ? '' : pincel;
    if (!q && !antes) return;
    const av = seguro ? [] : avisosDe(p, dia, q, como);
    if (av.length) return void abrir(`<h2 id="dlg-t">¿Ponerlo de todos modos?</h2><p>${fechaLarga(dia)}</p>${cajaAvisos(av)}${pie('Sí, ponerlo')}`, async () => { pintarCasilla(p, dia, true); }, true);
    const poner = (a) => { if (semana?.lunes === l && semana.agenda) { semana.agenda = [...semana.agenda.filter((x) => !(x.persona === p.id && x.dia === dia)), ...(a ? [a] : [])]; pintarSemana(); } };
    poner(entrada(p.id, dia, q, como));
    $(`[data-celda="${p.id}|${dia}"]`)?.focus({ preventScroll: true });
    agendar(p.id, dia, q, como).catch((e) => { poner(antes); avisar(textoError(e), 'mal'); }).then(() => cola).then(() => { if (!enCola) cargarSemana(); });
  };
  /* Cubrimiento: los empleados, las 24 horas; los celadores, la noche de 6 p. m. a 6 a. m. (siempre debe haber uno).
     Devuelve los ratos sin nadie, en minutos desde las 0 horas del día. */
  const enMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const sinCubrir = (dia, como, agenda = [...semana.antes, ...semana.agenda]) => {
    const [desde, fin] = como === 'celador' ? [1080, 1800] : [0, 1440];
    const t = [], vispera = masDias(dia, -1), hoy = hoyStr();
    for (const a of agenda) {
      if (a.tipo !== 'turno' || a.falto || a.como !== como) continue;
      if (a.dia >= hoy && semana.personas.find((p) => p.id === a.persona)?.activa === false) continue;
      const i = enMin(a.inicia), f = enMin(a.termina);
      if (a.dia === dia) t.push([i, f > i ? f : f + 1440]);
      else if (a.dia === vispera && f <= i) t.push([0, f]);
    }
    t.sort((x, y) => x[0] - y[0]);
    const huecos = []; let hasta = desde;
    for (const [i, f] of t) { if (i > hasta && hasta < fin) huecos.push([hasta, Math.min(i, fin)]); hasta = Math.max(hasta, f); }
    if (hasta < fin) huecos.push([hasta, fin]);
    return huecos;
  };
  const enHora = (m) => doce(`${Math.floor(m / 60) % 24}:${m % 60}`);
  const textoHuecos = (hs) => hs.map(([i, f]) => f - i === 1440 ? 'todo el día' : `de ${enHora(i)} a ${enHora(f)}`).join(' y ');
  const moverSemana = (n) => { const x = masDias(elLunes(), n * 7); semDia = x === lunesDe(hoyStr()) ? null : x; semana = null; pintarSemana(); cargarSemana(); };
  const colorDe = (a) => a.falto ? 'f' : a.tipo !== 'turno' ? 'd' : 'h' + (Math.max(0, semana.horarios.findIndex((h) => h.id === a.horario_id)) % 4);
  const pintarSemana = () => {
    const l = elLunes(), dom = masDias(l, 6), s = semana?.lunes === l ? semana : null;
    const corto = (d, mes) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, day: 'numeric', ...(mes ? { month: 'short' } : {}) });
    $('#sem-t').textContent = `${corto(l, l.slice(5, 7) !== dom.slice(5, 7))} al ${corto(dom, true)}`;
    $('#sem-acc').hidden = !jefe || !s?.horarios;
    if (!s || s.error) { $('#sem-horas').innerHTML = $('#sem-hoy').innerHTML = $('#sem-pincel').innerHTML = ''; $('#sem-cuadro').innerHTML = `<p class="vacio">${s ? esc(s.error) : 'Cargando…'}</p>`; return; }
    const dias = [...Array(7)].map((_, i) => masDias(l, i)), LET = ['L', 'M', 'M', 'J', 'V', 'S', 'D'], hoy = hoyStr();
    const fila = (p) => `<tr${p.id === yo.id ? ' class="yo"' : ''}><th scope="row" title="${esc(p.nombre)}">${jefe && p.activa ? `<button type="button" data-persona="${esc(p.id)}" aria-label="Agendar varios días a ${esc(p.nombre)}">${esc(conEmoji(p))}</button>` : esc(conEmoji(p))}</th>${dias.map((d) => {
      const a = agendado(p.id, d);
      const t = !a ? '' : a.falto ? 'Faltó' : a.tipo === 'turno' ? a.horario : TIPOS[a.tipo];
      const dice = `${p.nombre}, ${fechaLarga(d)}: ${!a ? 'sin turno' : a.tipo === 'turno' ? `${a.horario}, ${doce(a.inicia)} a ${doce(a.termina)}${a.falto ? ', faltó' : ''}` : TIPOS[a.tipo]}`;
      const guardia = a?.como === 'celador' && p.empleado && a.tipo === 'turno' ? '👮 ' : ''; // ese día trabaja como celador
      const celda = `${guardia}<span class="cor">${esc(a?.falto ? t : t.slice(0, 3))}</span><span class="lar">${esc(t)}</span>`;
      return `<td class="${a ? colorDe(a) : ''}">${jefe && (p.activa || a) ? `<button type="button" data-celda="${esc(p.id)}|${d}" aria-label="${esc(dice)}">${celda}</button>` : `<div title="${esc(dice)}">${celda}</div>`}</td>`;
    }).join('')}</tr>`;
    const pieCubre = (como) => !jefe || !s.horarios.length ? '' : `<tfoot><tr><th scope="row">Sin cubrir</th>${dias.map((d) => {
      const hs = sinCubrir(d, como), m = hs.reduce((x, [i, f]) => x + f - i, 0);
      return `<td class="${m ? 'f' : 'bien'}"><button type="button" data-dia="${d}|${como}" aria-label="${esc(`${fechaLarga(d)}: ${m ? 'sin cubrir ' + textoHuecos(hs) : como === 'celador' ? 'hay celador toda la noche' : 'cubierto las 24 horas'}`)}">${m ? `${Math.ceil(m / 60)} h` : '✓'}</button></td>`;
    }).join('')}</tr></tfoot>`;
    const cuadro = (titulo, l2, como) => l2.length || (como === 'celador' && jefe && s.horarios.length) ? `<h2 class="t-sec">${titulo}</h2><div class="tarjeta hs-caja"><table class="hs"><thead><tr><td></td>${dias.map((d, i) => `<th scope="col"${d === hoy ? ' class="hoy"' : ''}>${LET[i]}<br>${Number(d.slice(8))}</th>`).join('')}</tr></thead><tbody>${l2.map(fila).join('')}</tbody>${pieCubre(como)}</table></div>` : '';
    const emp = s.personas.filter((p) => p.empleado), cel = s.personas.filter((p) => p.celador && !p.empleado);
    const hayMixto = emp.some((p) => p.celador);
    // Quién está disponible hoy
    const gente = jefe && dias.includes(hoy) ? s.personas.filter((p) => p.activa) : [];
    $('#sem-hoy').innerHTML = gente.length ? `<h2 class="t-sec">Disponibles hoy</h2><div class="disp">${gente.map((p) => {
      const a = agendado(p.id, hoy), fuera = a && (a.tipo !== 'turno' || a.falto);
      return `<button type="button" class="${fuera ? 'fuera' : ''}" data-persona="${esc(p.id)}"><b>${esc(conEmoji(p))}</b><small>${esc(!a ? 'Disponible' : a.falto ? 'No vino' : a.tipo === 'turno' ? a.horario : TIPOS[a.tipo])}</small></button>`;
    }).join('')}</div>` : '';
    // Pincel: se elige qué poner y se tocan las casillas
    const chip = (v, t, c) => `<button type="button" data-pincel="${esc(v)}" aria-pressed="${pincel === v}"><i class="${c}"></i>${esc(t)}</button>`;
    if (pincel && !TIPOS[pincel] && !s.horarios.some((h) => h.id === pincel)) pincel = null;
    const dePincel = pincel === '' ? 'borrarlas' : 'poner ' + (TIPOS[pincel] || s.horarios.find((h) => h.id === pincel)?.nombre);
    $('#sem-pincel').innerHTML = !jefe || !s.personas.length || !s.horarios.length ? '' : `<div class="tarjeta pincel"><div class="paso"><b>1. Elija qué poner</b></div><div class="pincel__l" role="group" aria-label="Qué poner">${s.horarios.map((h, i) => chip(h.id, h.nombre, 'h' + i % 4)).join('')}${chip('libre', TIPOS.libre, 'd')}${chip('', 'Borrar', 'v')}</div>
      <p class="nota">${pincel === null ? '<b>2. Toque las casillas.</b> Si toca una sin elegir nada, la abre. Toque un nombre para agendar varios días.' : `<b>2. Toque las casillas</b> para ${esc(dePincel)}. ${pincel ? 'Si la toca otra vez, se quita.' : ''}`}</p></div>`;
    $('#sem-cuadro').innerHTML = (jefe && !s.horarios.length ? `<div class="tarjeta"><div class="paso"><b>Primero, los turnos de las 24 horas</b></div><p class="nota nota--0">Elija cómo se reparte el día. Después puede cambiar las horas en Editar turnos.</p><div class="sem-acc sem-acc--2"><button type="button" class="btn btn--pet" data-preparar="3">3 turnos de 8 horas</button><button type="button" class="btn btn--claro" data-preparar="2">2 turnos de 12 horas</button></div></div>` : '')
      + cuadro('Empleados' + (hayMixto ? ' <small>algunos también son celadores</small>' : ''), emp, 'empleado') + cuadro('👮 Celadores' + (jefe ? ' <small>obligatorio todas las noches, de 6 p. m. a 6 a. m.</small>' : ''), cel, 'celador')
      + (jefe && s.horarios.length && !s.horarios.some((h) => h.inicia === '18:00' && h.termina === '06:00') ? '<div class="tarjeta"><p class="nota nota--0">No hay un turno de 6 p. m. a 6 a. m. para el celador.</p><button type="button" class="btn btn--pet btn--bloque" data-noche-celador>Crear el turno</button></div>' : '')
      + (jefe && !s.personas.some((p) => p.celador) ? '<p class="nota nota--0">Para agendar celadores, créelos en <a href="usuarios.html">Usuarios</a> con el puesto Celador.</p>' : '')
      + (s.personas.length ? '' : '<p class="vacio">No hay empleados ni celadores para agendar.</p>')
      + (s.horarios.length ? `<div class="ley">${s.horarios.map((h, i) => `<span><i class="h${i % 4}"></i>${esc(h.nombre)} · ${doce(h.inicia)} a ${doce(h.termina)}</span>`).join('')}<span><i class="d"></i>No trabaja</span></div>` : '');
    const ve = s.personas.filter((p) => jefe ? p.activa || s.horas.some((h) => h.persona === p.id) : p.id === yo.id);
    $('#sem-horas').innerHTML = ve.length ? `<h2 class="t-sec">Horas trabajadas <small>esta semana · los empleados por turno abierto, los celadores por horario</small></h2><div class="tarjeta lista">${ve.map((p) => {
      const h = s.horas.find((x) => x.persona === p.id), otros = s.agenda.filter((x) => x.persona === p.id && x.tipo !== 'turno' && x.tipo !== 'libre');
      const nota = [plural(h?.turnos || 0, 'turno', 'turnos'), ...new Set(otros.map((x) => `${TIPOS[x.tipo]}${x.nota ? ': ' + x.nota : ''}`))].join(' · ');
      return `<div class="fila"><div class="fila__d"><b>${esc(conEmoji(p))}</b><small>${esc(nota)}</small></div><div class="fila__v"><b>${duracion(h?.segundos || 0)}</b></div></div>`;
    }).join('')}</div>` : '';
  };

  const ventanaCelda = (id, d) => {
    const p = semana?.personas?.find((x) => x.id === id), a = semana?.agenda?.find((x) => x.persona === id && x.dia === d);
    if (!p) return;
    const op = (v, t, sub) => `<label class="op"><input type="radio" name="que" value="${esc(v)}"${(a ? (a.tipo === 'turno' ? a.horario_id : a.tipo) : '') === v ? ' checked' : ''}><span><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
    const viejo = a?.tipo === 'turno' && !semana.horarios.some((h) => h.id === a.horario_id);
    const { f } = abrir(`<h2 id="dlg-t">${esc(conEmoji(p))}</h2><p>${fechaLarga(d)}</p>
      ${p.empleado && p.celador ? `<div class="seg" role="group" aria-label="Trabaja como"><button type="button" data-como="empleado" aria-pressed="${a?.como !== 'celador'}">Empleado</button><button type="button" data-como="celador" aria-pressed="${a?.como === 'celador'}">👮 Celador</button></div>` : ''}
      <div class="ops">${semana.horarios.map((h) => op(h.id, h.nombre, `${doce(h.inicia)} a ${doce(h.termina)}`)).join('')}${viejo ? op(a.horario_id, a.horario, 'Turno ya quitado') : ''}${op('libre', TIPOS.libre)}${a && TIPOS[a.tipo] && a.tipo !== 'libre' ? op(a.tipo, TIPOS[a.tipo]) : ''}</div>
      <div id="a-aviso" aria-live="polite"></div>
      ${a ? '<button type="button" class="enlace" data-quitar-dia>Quitar lo que tiene este día</button>' : ''}
      <label class="op op--x" data-falto hidden><input type="checkbox" name="falto"${a?.falto ? ' checked' : ''}><span><b>No vino</b><small>No se le cuentan las horas</small></span></label>
      <label for="a-nota">Nota <small class="opc">(opcional)</small></label><input id="a-nota" class="campo" autocomplete="off" maxlength="80" value="${esc(a?.nota)}">
      ${pie('Guardar')}`, async (fm) => {
      const que = new FormData(fm).get('que'), como = comoDe();
      if (!que) throw new Error('FALTA_HORARIO');
      try { await agendar(id, d, que, como, $('#a-nota').value, !$('[data-falto]', fm).hidden && $('[name=falto]', fm).checked); }
      finally { await cola; await cargarSemana(); }
    });
    const comoDe = () => $('[data-como][aria-pressed="true"]', f)?.dataset.como || (p.empleado ? 'empleado' : 'celador');
    const ver = () => {
      // El empleado no ve los turnos propios del celador
      const como = comoDe(), si = new Set(turnosDe(como).map((h) => h.id));
      $$('[name=que]', f).forEach((x) => {
        const no = semana.horarios.some((h) => h.id === x.value) && !si.has(x.value) && !(a?.horario_id === x.value && a.como === como);
        x.closest('label').hidden = no; if (no) x.checked = false;
      });
      const q = new FormData(f).get('que');
      $('[data-falto]', f).hidden = !q || !!TIPOS[q] || d > hoyStr();
      const av = q && q !== queDe(a) ? avisosDe(p, d, q, como) : [];
      $('#a-aviso').innerHTML = cajaAvisos(av);
      $('button[type=submit]', f).textContent = av.length ? 'Guardar igual' : 'Guardar';
    };
    f.addEventListener('change', ver); ver();
    f.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-como]'); if (b) { $$('[data-como]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); return ver(); }
      const x = e.target.closest('[data-quitar-dia]'); if (!x || x.disabled) return;
      ocupado(x, true); x.disabled = true;
      try { await agendar(id, d, '', comoDe()); dlg.close(); } catch (err) { $('.estado', f).textContent = textoError(err); x.disabled = false; ocupado(x, false); }
      await cola; await cargarSemana();
    });
  };

  /* Varios días de una vez: turno, descanso, permiso o vacaciones */
  const ventanaRango = (id = '') => {
    const gente = semana?.personas?.filter((p) => p.activa) || [];
    if (!gente.length) return avisar('No hay empleados ni celadores para agendar.', 'mal');
    const l = elLunes(), hoy = hoyStr(), LET = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    const desde = id ? l : hoy;
    const { f } = abrir(`<h2 id="dlg-t">${id ? 'Agendar varios días' : 'Vacaciones o permisos'}</h2>
      <label for="v-quien">Persona</label><select id="v-quien" class="campo">${id ? '' : '<option value="">Elija…</option>'}${gente.map((p) => `<option value="${esc(p.id)}"${p.id === id ? ' selected' : ''}>${esc(conEmoji(p))}</option>`).join('')}</select>
      <label for="v-que">Qué poner</label><select id="v-que" class="campo">${id ? '<option value="-">Elija…</option>' : ''}<option value="vacaciones">Vacaciones</option><option value="permiso">Permiso</option><option value="libre">Descanso</option>${semana.horarios.map((h) => `<option value="${esc(h.id)}">${esc(h.nombre)} · ${doce(h.inicia)} a ${doce(h.termina)}</option>`).join('')}<option value="">Quitar lo que tenga</option></select>
      <div class="dos"><div><label for="v-desde">Desde</label><input id="v-desde" class="campo" type="date" value="${desde}"></div><div><label for="v-hasta">Hasta</label><input id="v-hasta" class="campo" type="date" value="${id ? masDias(l, 6) : desde}"></div></div>
      <div class="dias7" role="group" aria-label="Días de la semana"${id ? '' : ' hidden'}>${LET.map((t, i) => `<button type="button" data-d7="${i}" aria-pressed="true">${t}</button>`).join('')}</div>
      <label for="v-nota">Nota <small class="opc">(opcional)</small></label><input id="v-nota" class="campo" autocomplete="off" maxlength="80">
      <div id="v-aviso" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const p = gente.find((x) => x.id === $('#v-quien').value), q = $('#v-que').value, ds = lista();
      if (!p) throw new Error('FALTA_PERSONA');
      if (q === '-') throw new Error('FALTA_HORARIO');
      if (!ds.length || ds.length > 62) throw new Error('RANGO_NO_VALIDO');
      const nota = $('#v-nota').value, como = p.empleado ? 'empleado' : 'celador';
      const h = semana.horarios.find((x) => x.id === q);
      if (h && !visto) { // puede abarcar semanas que no están en pantalla
        const sems = await Promise.all([...new Set(ds.map(lunesDe))].map((x) => rpc('parq_semana', { p_dia: x })));
        const ag = sems.flatMap((s) => s.agenda), av = ds.map((d) => [d, avisosDe(p, d, q, como, ag)]).filter(([, l2]) => l2.length);
        if (av.length) {
          visto = true;
          $('#v-aviso').innerHTML = cajaAvisos([...av.slice(0, 4).map(([d, l2]) => `${fechaLarga(d)}: ${l2.join(' ')}`), ...(av.length > 4 ? [`Y en ${plural(av.length - 4, 'día más', 'días más')}.`] : [])]);
          $('button[type=submit]', f).textContent = 'Guardar igual';
          return false;
        }
      }
      try { for (const d of ds) await agendar(p.id, d, q, como, nota); }
      finally { await cola; await cargarSemana(); }
      avisar(`${p.nombre}: ${plural(ds.length, 'día guardado', 'días guardados')}.`, 'ok');
    });
    const lista = () => {
      const a = $('#v-desde').value, b = $('#v-hasta').value, r = [];
      const si = $$('[data-d7]', f).map((x) => x.getAttribute('aria-pressed') === 'true');
      if (!a || !b) return r;
      for (let d = a, i = 0; d <= b && i < 400; d = masDias(d, 1), i++) if (si[(new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7]) r.push(d);
      return r;
    };
    let visto = false; // ya se le mostró la advertencia
    const ver = () => { visto = false; $('button[type=submit]', f).textContent = 'Guardar'; const n = lista().length; $('#v-aviso').innerHTML = n > 62 ? `<div class="alerta alerta--mal">${ERRORES.RANGO_NO_VALIDO}</div>` : n ? `<div class="alerta alerta--info">${plural(n, 'día', 'días')}. Reemplaza lo que ya tenga agendado en esas fechas.</div>` : ''; };
    f.addEventListener('input', ver);
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-d7]'); if (b) { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); ver(); } });
    ver();
  };

  /* Un día completo: quién está disponible y quién cubre cada hora */
  const ventanaDia = (dia, como) => {
    const gente = semana.personas.filter((p) => p.activa && (como === 'empleado' ? p.empleado : esCel(p) || agendado(p.id, dia)?.como === 'celador'));
    if (!gente.length) return avisar(como === 'celador' ? 'No hay celadores. Créelos en Usuarios con el puesto Celador.' : 'No hay nadie activo para agendar ese día.', 'mal');
    const op = (v, t, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`;
    const fila = (p) => {
      const a = agendado(p.id, dia), v = queDe(a), viejo = a?.tipo === 'turno' && !turnosDe(como).some((h) => h.id === v);
      return `<div class="fila"><div class="fila__d"><b>${esc(conEmoji(p))}</b>${a?.nota ? `<small>${esc(a.nota)}</small>` : ''}</div><select class="campo" data-quien="${esc(p.id)}" aria-label="Turno de ${esc(p.nombre)}">${op('', 'Elija…', v)}${turnosDe(como).map((h) => op(h.id, h.nombre, v)).join('')}${viejo ? op(v, a.horario, v) : ''}${op('libre', TIPOS.libre, v)}${TIPOS[v] && v !== 'libre' ? op(v, TIPOS[v], v) : ''}</select></div>`;
    };
    const fuera = (p) => { const a = agendado(p.id, dia); return !!a && (a.tipo !== 'turno' || a.falto); };
    const grupo = (t, l2) => l2.length ? `<h3 class="t-sec">${t}</h3><div class="lista">${l2.map(fila).join('')}</div>` : '';
    const { f } = abrir(`<h2 id="dlg-t">${fechaLarga(dia)}</h2><div id="y-aviso" aria-live="polite"></div>${grupo('Disponibles', gente.filter((p) => !fuera(p)))}${grupo('No disponibles', gente.filter(fuera))}${pie('Guardar')}`, async () => {
      const cambios = $$('[data-quien]', f).filter((x) => x.value !== x.dataset.antes);
      try { for (const x of cambios) { await agendar(x.dataset.quien, dia, x.value, agendado(x.dataset.quien, dia)?.como || como); x.dataset.antes = x.value; } }
      finally { await cola; await cargarSemana(); }
    });
    $$('[data-quien]', f).forEach((x) => { x.dataset.antes = x.value; });
    const ver = () => {
      const sel = $$('[data-quien]', f), ids = sel.map((x) => x.dataset.quien);
      const hs = sinCubrir(dia, como, [...semana.antes, ...semana.agenda.filter((a) => a.dia !== dia || !ids.includes(a.persona)),
        ...sel.map((x) => x.value === x.dataset.antes ? agendado(x.dataset.quien, dia) : entrada(x.dataset.quien, dia, x.value, como)).filter(Boolean)]);
      const fin = [...semana.agenda.filter((a) => a.dia === dia && !ids.includes(a.persona)), ...sel.map((x) => entrada(x.dataset.quien, dia, x.value, como)).filter(Boolean)];
      const av = [...new Set(sel.filter((x) => x.value && x.value !== x.dataset.antes).flatMap((x) => {
        const p = gente.find((y) => y.id === x.dataset.quien), fuera = ausente(p.id, dia), h = semana.horarios.find((y) => y.id === x.value);
        return h ? [...(fuera ? [`${p.nombre} está ${fuera} ese día.`] : []), ...avisosDe(p, dia, x.value, como, fin)] : [];
      }))];
      $('#y-aviso').innerHTML = (hs.length ? `<div class="alerta">Sin cubrir: ${textoHuecos(hs)}</div>` : `<div class="alerta alerta--ok">${como === 'celador' ? 'Hay celador toda la noche.' : 'Las 24 horas están cubiertas.'}</div>`) + cajaAvisos(av);
      $('button[type=submit]', f).textContent = av.length ? 'Guardar igual' : 'Guardar';
    };
    f.addEventListener('change', ver); ver();
  };

  /* Asignación automática: propone la semana, el jefe la revisa o la cambia, y solo entonces se guarda */
  const ahoraMin = () => Math.floor((Date.now() - 5 * 36e5) / 6e4); // minutos seguidos, hora de Colombia
  const ventanaAuto = async (b) => {
    if (b.disabled) return;
    if (!semana?.horarios.length) return avisar('Primero cree los turnos en Editar turnos.', 'mal');
    ocupado(b, true); b.disabled = true;
    const l = elLunes(); let sems;
    try { await cola; sems = await Promise.all([-21, -14, -7, 0, 7].map((n) => rpc('parq_semana', { p_dia: masDias(l, n) }))); }
    catch (e) { return avisar(textoError(e), 'mal'); } finally { ocupado(b, false); b.disabled = false; }
    const s = sems[3], agenda = sems.flatMap((x) => x.agenda), dias = [...Array(7)].map((_, i) => masDias(l, i));
    if (l !== elLunes()) return;
    const datos = (libres) => R.proponer({ dias, horarios: s.horarios, personas: s.personas, agenda, ahora: ahoraMin(), libres });
    let libres = Number(localStorage.getItem('parq_libres') ?? 1); if (!(libres >= 1 && libres <= 3)) libres = 1;
    let plan = datos(libres);
    const hora = (h) => `${doce(h.inicia)} a ${doce(h.termina)}`;
    const { f } = abrir(`<h2 id="dlg-t">Asignación automática</h2><p>Llena lo que está sin cubrir y pone los descansos. <b>Nada se guarda hasta que usted lo confirme.</b></p>
      <label for="u-libres">Días de descanso obligatorio por persona</label><select id="u-libres" class="campo">${[1, 2, 3].map((n) => `<option value="${n}"${n === libres ? ' selected' : ''}>${n}</option>`).join('')}</select>
      <div id="u-aviso" aria-live="polite"></div><div id="u-plan"></div><div id="u-suma"></div>${pie('Guardar horario')}`, async () => {
      const van = plan.filter((e) => e.persona), des = faltaDescanso();
      if (!van.length && !des.length) throw new Error('FALTA_HORARIO');
      if (repetidos().length) { $('#u-aviso').scrollIntoView({ block: 'center' }); throw new Error('DOS_TURNOS'); }
      try { for (const e of van) await agendar(e.persona, e.dia, e.horario.id, e.como); for (const e of des) await agendar(e.persona, e.dia, 'libre', e.como); }
      finally { await cola; await cargarSemana(); }
      avisar(`${plural(van.length, 'turno asignado', 'turnos asignados')} y ${plural(des.length, 'descanso', 'descansos')}.`, 'ok');
    });
    const faltaDescanso = () => R.descansos({ dias, personas: s.personas, agenda, plan, hoy: hoyStr(), libres });
    const nom = (id) => s.personas.find((p) => p.id === id);
    // Alguien puesto dos veces el mismo día: no se puede guardar
    const repetidos = () => [...new Set(plan.filter((e) => e.persona && plan.some((x) => x !== e && x.dia === e.dia && x.persona === e.persona)).map((e) => `${nom(e.persona).nombre} está dos veces el ${fechaLarga(e.dia).toLowerCase()}.`))];
    const pintarSuma = () => {
      const des = faltaDescanso(), faltan = plan.filter((e) => !e.persona).length, rep = repetidos(), todos = (id) => [...agenda.filter((a) => a.persona === id && a.tipo === 'turno' && !a.falto).map((a) => ({ dia: a.dia, r: R.rango(a, a.dia), noche: R.deNoche(a) })), ...plan.filter((e) => e.persona === id)];
      const gente = s.personas.filter((p) => p.activa), cansados = [], de = {};
      for (const p of gente) {
        const t = todos(p.id), sem = t.filter((x) => dias.includes(x.dia)); de[p.id] = [sem.length, sem.filter((x) => x.noche).length];
        const mios = plan.filter((e) => e.persona === p.id);
        if (mios.some((e) => t.some((x) => x !== e && x.dia !== e.dia && R.cruza([x.r[0] - R.DESCANSO, x.r[1] + R.DESCANSO], e.r)))) cansados.push(`${p.nombre} tiene dos turnos con menos de 12 horas de descanso.`);
        if (mios.length && sem.length > 7 - libres) cansados.push(`${p.nombre} queda con ${sem.length} turnos: ${plural(7 - sem.length, 'día de descanso', 'días de descanso')}.`);
      }
      $('#u-aviso').innerHTML = (!plan.length && !des.length ? '<div class="alerta alerta--ok">Esta semana ya está cubierta. No hay nada que asignar.</div>'
        : faltan ? `<div class="alerta">No alcanza la gente: ${plural(faltan, 'turno queda', 'turnos quedan')} sin cubrir. Puede bajar los días de descanso o elegir a alguien.</div>` : '<div class="alerta alerta--ok">Todo queda cubierto.</div>')
        + (rep.length ? `<div class="alerta alerta--mal">${rep.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : '') + cajaAvisos(cansados);
      const corto = (d) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long' });
      const suDescanso = (id) => dias.filter((d) => des.some((x) => x.persona === id && x.dia === d) || s.agenda.some((x) => x.persona === id && x.dia === d && x.tipo === 'libre')).map(corto).join(' y ');
      $('#u-suma').innerHTML = plan.length || des.length ? `<h3 class="t-sec">Cómo queda repartida la semana</h3><div class="lista">${gente.map((p) => `<div class="fila"><div class="fila__d"><b>${esc(conEmoji(p))}</b><small>${suDescanso(p.id) ? 'Descansa: ' + suDescanso(p.id) : 'Sin descanso puesto'}</small></div><div class="fila__v"><b>${plural(de[p.id][0], 'turno', 'turnos')}</b><small>${plural(de[p.id][1], 'noche', 'noches')}</small></div></div>`).join('')}</div>` : '';
      $('button[type=submit]', f).hidden = !plan.length && !des.length;
    };
    const pintarPlan = () => {
      $('#u-plan').innerHTML = dias.map((d) => {
        const es = plan.map((e, i) => [e, i]).filter(([e]) => e.dia === d);
        return es.length ? `<h3 class="t-sec">${fechaLarga(d)}</h3><div class="lista">${es.map(([e, i]) => `<div class="fila"><div class="fila__d"><b>${e.como === 'celador' ? '👮 Celador' : esc(e.horario.nombre)}</b><small>${hora(e.horario)}</small></div>
          <select class="campo${e.persona ? '' : ' falta'}" data-plan="${i}" aria-label="${esc(`${e.como === 'celador' ? 'Celador' : e.horario.nombre}, ${fechaLarga(d)}`)}"><option value="">Nadie</option>${s.personas.filter((p) => p.activa && (e.como === 'celador' ? p.celador : p.empleado)).map((p) => {
            const a = s.agenda.find((x) => x.persona === p.id && x.dia === d);
            return `<option value="${esc(p.id)}"${p.id === e.persona ? ' selected' : ''}${a ? ' disabled' : ''}>${esc(p.nombre)}${a ? ` (${esc(a.tipo === 'turno' ? a.horario : TIPOS[a.tipo])})` : ''}</option>`;
          }).join('')}</select></div>`).join('')}</div>` : '';
      }).join('');
      pintarSuma();
    };
    f.addEventListener('change', (e) => {
      if (e.target.id === 'u-libres') { libres = Number(e.target.value); localStorage.setItem('parq_libres', libres); plan = datos(libres); return pintarPlan(); }
      const i = e.target.dataset.plan; if (i === undefined) return;
      plan[i].persona = e.target.value || null; e.target.classList.toggle('falta', !e.target.value); pintarSuma();
    });
    pintarPlan();
  };

  // Turnos de arranque para cubrir las 24 horas
  const prepararTurnos = async (n, b) => {
    if (b.disabled) return;
    ocupado(b, true);
    try {
      for (const [nombre, i, t] of n === '3' ? [['Mañana', '06:00', '14:00'], ['Tarde', '14:00', '22:00'], ['Noche', '22:00', '06:00']] : [['Día', '06:00', '18:00'], ['Noche', '18:00', '06:00']])
        if (!semana.horarios.some((h) => h.nombre === nombre)) await rpc('parq_guardar_horario', { p_id: crypto.randomUUID(), p_nombre: nombre, p_inicia: i, p_termina: t });
      avisar('Turnos creados.', 'ok');
    } catch (e) { avisar(textoError(e), 'mal'); } finally { ocupado(b, false); await cargarSemana(); }
  };

  const ventanaHorarios = (editar = null) => {
    const idH = editar?.id || crypto.randomUUID();
    const { f } = abrir(`<h2 id="dlg-t">${editar ? 'Cambiar turno' : 'Turnos'}</h2>
      ${editar ? '<p>Lo agendado desde hoy toma las horas nuevas.</p>' : `<div class="lista">${(semana?.horarios || []).map((h) => `<div class="fila"><div class="fila__d"><b>${esc(h.nombre)}</b><small>${doce(h.inicia)} a ${doce(h.termina)}</small></div><div class="fila__acc"><button type="button" data-h-editar="${esc(h.id)}" aria-label="Cambiar ${esc(h.nombre)}">${ic('lapiz')}</button><button type="button" class="borrar" data-h-quitar="${esc(h.id)}" aria-label="Quitar ${esc(h.nombre)}">${ic('basura')}</button></div></div>`).join('') || '<p class="vacio">Todavía no hay turnos.</p>'}</div><h3 class="t-sec">Turno nuevo</h3>`}
      <label for="h-nombre">Nombre</label><input id="h-nombre" class="campo" autocomplete="off" maxlength="20" placeholder="Mañana, Tarde, Noche…" value="${esc(editar?.nombre)}">
      <div class="dos"><div><label for="h-ini">Empieza</label><input id="h-ini" class="campo" type="time" value="${editar?.inicia || ''}"></div><div><label for="h-fin">Termina</label><input id="h-fin" class="campo" type="time" value="${editar?.termina || ''}"></div></div>
      ${pie(editar ? 'Guardar' : 'Agregar', editar ? 'Cancelar' : 'Cerrar')}`, async () => {
      const n = $('#h-nombre').value.trim(), i = $('#h-ini').value, t = $('#h-fin').value;
      if (!n || !i || !t) throw new Error('HORARIO_NO_VALIDO');
      await rpc('parq_guardar_horario', { p_id: idH, p_nombre: n, p_inicia: i, p_termina: t });
      await cargarSemana(); avisar('Turno guardado.', 'ok'); ventanaHorarios(); return false;
    });
    f.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-h-editar]'), q = e.target.closest('[data-h-quitar]');
      const h = semana?.horarios.find((x) => x.id === (ed?.dataset.hEditar || q?.dataset.hQuitar));
      if (!h) return;
      if (ed) return ventanaHorarios(h);
      abrir(`<h2 id="dlg-t">¿Quitar el turno ${esc(h.nombre)}?</h2><p>Lo que ya está agendado se conserva.</p>${pie('Quitar')}`, async () => { await rpc('parq_quitar_horario', { p_id: h.id }); await cargarSemana(); }, true);
    });
  };
  /* Borrar lo armado en la semana que se ve, para volver a hacerlo */
  const ventanaBorrar = () => {
    const l = elLunes(), hoy = hoyStr(), ahora = ahoraMin();
    const van = (semana?.agenda || []).filter((a) => a.dia >= hoy && (a.tipo === 'libre' || (a.tipo === 'turno' && R.rango(a, a.dia)[0] > ahora)));
    const t = van.filter((a) => a.tipo === 'turno').length;
    if (!van.length) return avisar(masDias(l, 6) < hoy ? 'Esa semana ya pasó: no se puede borrar.' : 'Esta semana no hay nada que borrar.', 'mal');
    abrir(`<h2 id="dlg-t">¿Borrar el horario?</h2><p>Semana del ${esc($('#sem-t').textContent)}. Se quitan <b>${plural(t, 'turno', 'turnos')} y ${plural(van.length - t, 'descanso', 'descansos')}</b> para volver a hacerla.</p><p>Se conservan ${l <= hoy ? 'las vacaciones, los permisos y los turnos que ya empezaron' : 'las vacaciones y los permisos'}.</p>${pie('Borrar horario')}`, async () => {
      await cola; const r = await rpc('parq_borrar_semana', { p_dia: l });
      pedSem++; ponerSemana(r); await cargarSemana(); avisar('Horario borrado. Ya puede volver a hacerlo.', 'ok');
    }, true);
  };
  const eventosHorario = () => {
    document.addEventListener('click', (e) => {
      const x = e.target.closest('[data-celda],[data-persona],[data-dia],[data-pincel],[data-rango],[data-auto],[data-noche-celador],[data-preparar],[data-copiar-semana],[data-borrar-semana],[data-editar-horarios],#sem-ant,#sem-sig'); if (!x) return;
      if (x.id === 'sem-ant') return moverSemana(-1);
      if (x.id === 'sem-sig') return moverSemana(1);
      if (!jefe) return;
      if (x.dataset.celda) {
        const [id, d] = x.dataset.celda.split('|'), p = semana?.personas?.find((y) => y.id === id);
        if (pincel === null || !p?.activa) return ventanaCelda(id, d);
        return pintarCasilla(p, d);
      }
      if (x.dataset.persona) return ventanaRango(x.dataset.persona);
      if (x.dataset.dia) return ventanaDia(...x.dataset.dia.split('|'));
      if ('pincel' in x.dataset) { pincel = pincel === x.dataset.pincel ? null : x.dataset.pincel; pintarSemana(); $(`[data-pincel="${x.dataset.pincel}"]`)?.focus({ preventScroll: true }); return; }
      if ('rango' in x.dataset) return ventanaRango();
      if ('auto' in x.dataset) return ventanaAuto(x);
      if ('nocheCelador' in x.dataset) {
        if (x.disabled) return; ocupado(x, true); x.disabled = true;
        const libre = !semana.horarios.some((h) => h.nombre === 'Celador');
        return rpc('parq_guardar_horario', { p_id: crypto.randomUUID(), p_nombre: libre ? 'Celador' : 'Celador noche', p_inicia: '18:00', p_termina: '06:00' }).then(cargarSemana)
          .catch((err) => { avisar(textoError(err), 'mal'); ocupado(x, false); x.disabled = false; });
      }
      if (x.dataset.preparar) return prepararTurnos(x.dataset.preparar, x);
      if ('editarHorarios' in x.dataset) return ventanaHorarios();
      if ('borrarSemana' in x.dataset) return ventanaBorrar();
      abrir(`<h2 id="dlg-t">¿Copiar la semana anterior?</h2><p>Llena solo los días vacíos. No copia permisos ni vacaciones.</p>${pie('Copiar')}`, async () => { await cola; await rpc('parq_copiar_semana', { p_dia: elLunes() }); await cargarSemana(); avisar('Semana copiada.', 'ok'); }, true);
    });
  };

  /* ---------- Abrir y cerrar ---------- */
  let idTurno = null; // el mismo si se repite el envío
  const abrirTurno = async () => {
    idTurno = idTurno || crypto.randomUUID();
    try { const t = await rpc('parq_abrir_turno', { p_id: idTurno }); idTurno = null; ponerTurno(t); avisar('Turno abierto.', 'ok'); }
    catch (e) { if (/TURNO_ABIERTO/.test(e?.message)) { idTurno = null; cargar(); } throw e; }
  };
  // Antes de cobrar: ¿hay turno y es de quien cobra? Si no, se explica qué hacer.
  const turnoListo = (id, e) => {
    if (puedeCaja()) return true;
    if (D.turno) abrir(`<h2 id="dlg-t">No puede cobrar todavía</h2><p>El turno abierto es de <b>${esc(D.turno.nombre)}</b>. Debe cerrarlo para que usted abra el suyo.</p>
      <div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--claro" data-cerrar>Entendido</button></div>`, null, true);
    else {
      const { f } = abrir(`<h2 id="dlg-t">Primero abra el turno</h2><p>Así el cobro queda en su caja, que empieza en $ 0.</p>${jefe ? '<button type="button" class="enlace" data-salio-antes>Ya salió otro día</button>' : ''}${pie('Abrir y cobrar')}`, async () => { await abrirTurno(); ventanaSalida(id); return false; }, true);
      $('[data-salio-antes]', f)?.addEventListener('click', () => ventanaSalioAntes(e));
    }
    return false;
  };
  const ventanaCierre = async (aviso = '', previo = null) => {
    let t;
    try { t = await rpc('parq_turno'); } catch (e) { return avisar(textoError(e), 'mal'); }
    if (!t || t.debe == null) { if (dlg.open) dlg.close(); cargar(); return avisar(ERRORES.TURNO_CERRADO, 'mal'); }
    const { f } = abrir(`<h2 id="dlg-t">Cerrar turno${t.abierto_por === yo.id ? '' : ' de ' + esc(t.nombre)}</h2>
      ${linea('Cobrado en efectivo · ' + carros(t.carros_ef), plata(t.efectivo))}${linea('Gastos', menos(-t.gastos))}${linea('Transferencias · ' + carros(t.carros_tr), plata(t.transferencias))}
      <div class="resultado"><div><small>Efectivo que debe tener</small><b>${menos(t.debe)}</b></div></div>
      <label for="k-contado">¿Cuánto efectivo contó?</label><input id="k-contado" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata>
      <div id="k-dif" aria-live="polite"></div>
      <div id="k-caja-motivo" hidden><label for="k-motivo">Motivo</label><input id="k-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="¿Por qué no cuadra?"></div>
      ${pie('Cerrar turno')}`, async () => {
      const contado = valorDe($('#k-contado')), motivo = $('#k-motivo').value.trim();
      if (contado == null) throw new Error('FALTA_CONTADO');
      if (contado !== t.debe && motivo.length < 3) throw new Error('FALTA_MOTIVO');
      let r;
      try { r = await rpc('parq_cerrar_turno', { p_id: t.id, p_esperado: t.debe, p_contado: contado, p_motivo: motivo }); }
      catch (err) {
        if (/TURNO_CERRADO|SIN_TURNO/.test(err?.message)) cargar();
        if (!/VALOR_CAMBIO/.test(err?.message)) throw err;
        await ventanaCierre('Entraron cobros o gastos nuevos. Revise el total.', { contado, motivo });
        return false;
      }
      cierres = null; ponerTurno(null);
      abrir(`<h2 id="dlg-t">Turno cerrado</h2><div class="resultado"><div><small>Efectivo que se guarda</small><b>${plata(r.contado)}</b></div>${descuadre(r.contado - r.esperado)}</div>
        ${linea('Transferencias', plata(r.transferencias))}${linea('Gastos', plata(r.gastos))}
        <div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--pet" data-cerrar>Listo</button></div>`, null, true);
      return false;
    });
    const ver = () => {
      const v = valorDe($('#k-contado')), x = v == null ? null : v - t.debe;
      $('#k-caja-motivo').hidden = !x;
      $('#k-dif').innerHTML = x == null ? '' : x === 0 ? `<div class="cuadre cuadre--ok">${ic('ok')}<div><b>Cuadra</b></div></div>`
        : `<div class="cuadre cuadre--${x < 0 ? 'mal' : 'amb'}">${ic('alerta')}<div><b>${x < 0 ? 'Faltan' : 'Sobran'} ${plata(Math.abs(x))}</b><p>Escriba por qué antes de cerrar.</p></div></div>`;
    };
    if (previo) { $('#k-contado').value = num(previo.contado); $('#k-motivo').value = previo.motivo; }
    if (aviso) $('.estado', f).textContent = aviso;
    f.addEventListener('input', ver); ver();
  };

  const eventosTurno = () => {
    $('#t-sub').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) { sub = b.dataset.sub; pintarTurno(); cargarSub(); window.scrollTo(0, 0); } });
    const f = $('#form-gasto'), b = $('button[type=submit]', f);
    let idGasto = null;
    f.addEventListener('input', () => { idGasto = null; }); // cambió lo escrito: es otro gasto
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const concepto = $('#g-concepto').value.trim(), valor = valorDe($('#g-valor'));
      if (b.disabled) return;
      if (!concepto) return avisar(ERRORES.FALTA_CONCEPTO, 'mal');
      if (!valor) return avisar('Escriba el valor del gasto.', 'mal');
      idGasto = idGasto || crypto.randomUUID();
      ocupado(b, true);
      try { const t = await rpc('parq_agregar_gasto', { p_id: idGasto, p_concepto: concepto, p_valor: valor }); f.reset(); idGasto = null; ponerTurno(t); avisar('Gasto agregado.', 'ok'); }
      catch (err) { avisar(textoError(err), 'mal'); if (/TURNO/.test(err?.message)) cargar(); }
      finally { ocupado(b, false); }
    });
    document.addEventListener('click', async (e) => {
      const x = e.target.closest('[data-abrir-turno],[data-cerrar-turno],[data-quitar-gasto],[data-ver-turno],#dia-ant,#dia-sig'); if (!x) return;
      if (x.id === 'dia-ant') return moverDia(-1);
      if (x.id === 'dia-sig') return moverDia(1);
      if ('verTurno' in x.dataset) { const t = cierres?.lista?.find((y) => y.id === x.dataset.verTurno); if (t) verTurno(t); return; }
      if ('quitarGasto' in x.dataset) {
        const g = D.turno?.lista?.find((y) => y.id === x.dataset.quitarGasto); if (!g) return;
        return abrir(`<h2 id="dlg-t">¿Quitar este gasto?</h2><p>${esc(g.concepto)} · ${plata(g.valor)}</p>${pie('Quitar')}`, async () => { ponerTurno(await rpc('parq_quitar_gasto', { p_id: g.id })); avisar('Gasto quitado.', 'ok'); }, true);
      }
      if (x.disabled) return;
      ocupado(x, true);
      try { if ('abrirTurno' in x.dataset) await abrirTurno(); else await ventanaCierre(); }
      catch (err) { avisar(textoError(err), 'mal'); }
      finally { ocupado(x, false); }
    });
  };

  /* =========================================================
     4 · MENSUALES
     ========================================================= */
  const pintarMensuales = () => {
    const q = sinTildes($('#m-buscar').value.trim()), qp = C.normalizar(q);
    const l = D.mensuales.filter((m) => !q || (qp && m.placa.includes(qp)) || sinTildes(m.empresa).includes(q));
    const et = jefe ? 'button' : 'div';
    $('#mensuales').innerHTML = l.length ? l.map((m) => `<${et} class="pl"${jefe ? ` type="button" data-mensual="${esc(m.placa)}"` : ''}>${chapa(m.placa)}<span class="pl__d"><b>${esc(m.empresa)}</b></span>${adentroDe(m.placa) ? '<span class="badge badge--ok">Adentro</span>' : ''}</${et}>`).join('')
      : `<p class="vacio">${!cargado ? 'Cargando…' : D.mensuales.length ? 'Ninguna placa coincide.' : 'Todavía no hay placas mensualizadas.'}</p>`;
  };
  const ventanaMensual = (m) => {
    const { f } = abrir(`<h2 id="dlg-t">${m ? 'Placa mensual' : 'Agregar placa mensual'}</h2>
      ${m ? `<div class="dlg__placa">${chapa(m.placa)}</div>` : '<label for="m-placa">Placa o tráiler</label><input id="m-placa" class="campo chapa-campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12">'}
      <label for="m-empresa">Empresa o dueño</label><input id="m-empresa" class="campo" autocomplete="off" maxlength="80" value="${esc(m?.empresa)}">
      <div class="alerta" data-pregunta hidden><b>Este carro está adentro como diario.</b> ¿Esta vez paga?
        <div class="seg" role="group" aria-label="¿Esta vez paga?"><button type="button" data-conv="no" aria-pressed="false">Sí paga</button><button type="button" data-conv="si" aria-pressed="false">No paga</button></div></div>
      ${pie('Guardar')}${m ? '<button type="button" class="enlace enlace--rojo" data-quitar>Quitar de mensualizados</button>' : ''}`, async (fm) => {
      const placa = m ? m.placa : C.normalizar($('#m-placa').value), empresa = $('#m-empresa').value.trim();
      if (!C.valida(placa)) throw new Error('PLACA_NO_VALIDA');
      if (!empresa) throw new Error('FALTA_EMPRESA');
      if (!m && mensualDe(placa)) throw new Error('YA_ES_MENSUAL');
      const conv = $('[data-conv][aria-pressed="true"]', fm)?.dataset.conv;
      try {
        const r = await rpc('parq_guardar_mensual', { p_placa: placa, p_empresa: empresa, p_convertir: conv ? conv === 'si' : null });
        D = { ...D, mensuales: [...D.mensuales.filter((x) => x.placa !== r.placa), { placa: r.placa, empresa: r.empresa }].sort((a, b) => a.placa.localeCompare(b.placa)) };
        pintar(); cargar(); avisar('Placa guardada.', 'ok');
      } catch (err) {
        if (!/ESTA_ADENTRO/.test(err?.message)) throw err;
        $('[data-pregunta]', fm).hidden = false;
        return false;
      }
    });
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-conv]'); if (b) $$('[data-conv]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
    $('#m-placa')?.addEventListener('input', () => { // otra placa: la pregunta anterior ya no vale
      $('[data-pregunta]', f).hidden = true; $$('[data-conv]', f).forEach((x) => x.setAttribute('aria-pressed', 'false'));
    });
    $('[data-quitar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Quitar esta placa?</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div><p>Desde la próxima entrada pagará como diario.</p>${pie('Quitar')}`, async () => {
      await rpc('parq_quitar_mensual', { p_placa: m.placa });
      D = { ...D, mensuales: D.mensuales.filter((x) => x.placa !== m.placa) };
      pintar(); cargar(); avisar('Placa quitada.', 'ok');
    }, true));
  };
  const eventosMensuales = () => {
    $('#m-buscar').addEventListener('input', pintarMensuales);
    document.addEventListener('click', (e) => {
      if (!jefe) return;
      if (e.target.closest('[data-mensual-nuevo]')) return ventanaMensual(null);
      const b = e.target.closest('[data-mensual]'), m = b && mensualDe(b.dataset.mensual);
      if (m) ventanaMensual(m);
    });
  };

  /* =========================================================
     5 · TARIFAS
     ========================================================= */
  let tarifasTocadas = false;
  const ejemplo = () => {
    const d = valorDe($('#t-dia')), h = valorDe($('#t-hora')), t = (horas) => plata(C.calcular(0, horas * 3600e3, d, h).total);
    $('#t-ejemplo').innerHTML = d && h ? `<div><small>3 horas</small><b>${t(3)}</b></div><div><small>10 horas</small><b>${t(10)}</b></div><div><small>1 día y 5 horas</small><b>${t(29)}</b></div>` : '<small>Escriba los dos valores para ver un ejemplo.</small>';
  };
  const llenarTarifas = () => {
    if (tarifasTocadas) return;
    $('#t-dia').value = num(D.config.valor_dia);
    $('#t-hora').value = D.config.valor_hora == null ? '' : num(D.config.valor_hora);
    ejemplo();
  };
  const eventosTarifas = () => {
    const f = $('#form-tarifas'), b = $('button[type=submit]', f);
    f.addEventListener('input', () => { tarifasTocadas = true; ponerEstado(f, ''); ejemplo(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dia = valorDe($('#t-dia')), h = valorDe($('#t-hora'));
      if (!dia || !h) return ponerEstado(f, 'Escriba el valor del día y el de la hora.');
      if (b.disabled) return;
      ocupado(b, true);
      try {
        const r = await rpc('parq_guardar_tarifas', { p_dia: dia, p_hora: h });
        D = { ...D, config: { valor_dia: r.valor_dia, valor_hora: r.valor_hora } };
        tarifasTocadas = false; ponerEstado(f, 'Tarifas guardadas.', true); cargar();
      } catch (err) { ponerEstado(f, textoError(err)); }
      finally { ocupado(b, false); }
    });
  };

  /* ---------- Arranque ---------- */
  (async () => {
    try {
      sb = await obtenerCliente();
      // Sin "mantener la sesión": dura solo mientras el navegador esté abierto
      if (localStorage.getItem('llen_recordar') === '0' && !sessionStorage.getItem('llen_viva')) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      const { data } = await sb.auth.getSession();
      if (data.session) { sessionStorage.setItem('llen_viva', '1'); return await conSesion(data.session.user); }
    } catch (e) { console.warn('[Parqueadero] Sin conexión al iniciar:', e); }
    mostrar('entrar');
    $('#en-usuario').focus();
  })();
})();
