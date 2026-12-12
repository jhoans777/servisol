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
  const CFG = window.SERVISOL_SUPA, M = window.SCMeter, R = window.SCReports;
  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
  const LIB_XLSX = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = document.documentElement;
  const soloNum = (v) => String(v ?? '').replace(/\D/g, '');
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
    inicio: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    remisiones: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    nomina: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    hoja: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>',
    candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    alerta: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    mal: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16h.01"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

  /* ---------- Estado ---------- */
  let sb = null, yo = null, esAdmin = false;
  let filas = { placas: [], turnos: [], despachos: [], gastos: [], config: {} };
  let cola = [], rechazados = [];
  let S = null;              // estado en el formato de la app anterior (lo usan medidor.js y reportes.js)
  let vista = 'despacho';
  const ui = { modo: null, medio: localStorage.getItem('llen_medio') === 'Transferencia' ? 'Transferencia' : 'Efectivo',
    editId: null, iniManual: false, valorOtro: false, empTocado: false, filtroPlacas: 'todas', repModo: 'turno', repTipo: 'dia' };
  const clave = (n) => `llen_${n}_${yo?.id || ''}`;

  /* ---------- Avisos y preguntas ---------- */
  let tAviso = 0;
  const avisar = (txt, tipo = '') => {
    const a = $('#aviso'); a.hidden = false; a.className = 'aviso' + (tipo ? ' aviso--' + tipo : ''); a.textContent = txt;
    a.style.animation = 'none'; void a.offsetWidth; a.style.animation = '';
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, tipo === 'mal' ? 6000 : 3200);
  };
  const preguntar = (titulo, texto, si = 'Sí') => new Promise((ok) => {
    const d = $('#dlg-preg'); $('#pr-t').textContent = titulo; $('#pr-txt').textContent = texto; $('#pr-si').textContent = si;
    d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => ok(d.returnValue === 'si'), { once: true });
  });
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
  const cargarScript = (src, glob) => new Promise((ok, mal) => {
    if (window[glob]) return ok(window[glob]);
    const s = document.createElement('script'); s.src = src;
    s.onload = () => ok(window[glob]); s.onerror = () => mal(new Error('sin conexión'));
    document.head.appendChild(s);
  });
  const mostrar = (id) => ['cargando', 'entrar', 'sinpermiso', 'app'].forEach((x) => { $('#' + x).hidden = x !== id; });

  /* ---------- Entrar ---------- */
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
    const u = $('#en-usuario').value.trim(), pass = $('#en-clave').value;
    const ced = u.replace(/[\s.]/g, '');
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
      localStorage.setItem('llen_recordar', $('#en-recordar').checked ? '1' : '0');
      sessionStorage.setItem('llen_viva', '1');
      $('#en-clave').value = '';
      await conSesion(data.user);
    } catch { ponerEstado(formEntrar, 'No hay conexión con el servidor. Revise su internet e intente de nuevo.'); }
    finally { ocupado(btn, false); }
  });

  const obtenerCliente = async () => {
    const lib = await cargarScript(LIB, 'supabase');
    return lib.createClient(CFG.url, CFG.clave, { db: { schema: 'web' } });
  };

  const conSesion = async (user) => {
    let p = null;
    try {
      const { data, error } = await sb.from('perfiles').select('id, nombre, rol, apps, activo').eq('id', user.id).maybeSingle();
      if (error) throw error;
      p = data;
      if (p) localStorage.setItem('llen_perfil_' + user.id, JSON.stringify(p));
    } catch {
      try { p = JSON.parse(localStorage.getItem('llen_perfil_' + user.id)); } catch { p = null; } // sin señal: el último perfil conocido
    }
    if (!p || !p.activo) {
      await sb.auth.signOut().catch(() => {});
      mostrar('entrar');
      ponerEstado(formEntrar, !p ? 'Su cuenta todavía no tiene acceso. Hable con el administrador.' : 'Su cuenta está bloqueada. Hable con el administrador.');
      return;
    }
    yo = p; esAdmin = p.rol === 'admin' || (p.rol === 'gerente' && (p.apps || []).includes('llenadero')); // jefe del puesto
    if (!esAdmin && !(p.apps || []).includes('llenadero')) { mostrar('sinpermiso'); return; }
    await iniciarApp();
  };

  const salir = async () => {
    if (cola.length && !(await preguntar('Hay cambios sin subir', `Este celular tiene ${cola.length} cambio(s) que todavía no llegan al servidor. Si cierra la sesión se pierden.`, 'Cerrar de todos modos'))) return;
    try { await sb?.auth.signOut(); } catch {}
    [clave('cola'), clave('cache'), clave('rechazados')].forEach((k) => localStorage.removeItem(k));
    location.reload();
  };
  document.addEventListener('click', (e) => { if (e.target.closest('[data-salir]')) salir(); });

  /* ---------- Datos ---------- */
  const leerCola = () => {
    try { cola = JSON.parse(localStorage.getItem(clave('cola'))) || []; } catch { cola = []; }
    try { rechazados = JSON.parse(localStorage.getItem(clave('rechazados'))) || []; } catch { rechazados = []; }
  };
  const guardarCola = () => {
    localStorage.setItem(clave('cola'), JSON.stringify(cola));
    localStorage.setItem(clave('rechazados'), JSON.stringify(rechazados));
  };

  const traerTodo = async (tabla, orden) => {
    let out = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await sb.from(tabla).select('*').order(orden, { ascending: true }).range(desde, desde + 999);
      if (error) throw error;
      out = out.concat(data);
      if (data.length < 1000) return out;
    }
  };
  let cargando = null;
  const cargar = () => cargando || (cargando = (async () => {
    try {
      const [placas, turnos, despachos, gastos, config] = await Promise.all([
        traerTodo('llen_placas', 'placa'), traerTodo('llen_turnos', 'abierto_en'),
        traerTodo('llen_despachos', 'creado_en'), traerTodo('llen_gastos', 'creado_en'),
        sb.from('llen_config').select('clave, valor').then(({ data, error }) => { if (error) throw error; return data; }),
      ]);
      filas = { placas, turnos, despachos, gastos, config: Object.fromEntries(config.map((c) => [c.clave, c.valor])) };
      try { localStorage.setItem(clave('cache'), JSON.stringify(filas)); } catch {}
      return true;
    } catch (e) {
      if (!esRed(e)) console.warn('[Llenadero] No se pudieron leer los datos:', e);
      return false;
    } finally { cargando = null; }
  })());

  const mapDesp = (r) => ({
    id: r.id, numero: r.numero ?? null, ts: Date.parse(r.creado_en), fecha: r.fecha, turnoId: r.turno_id, placa: r.placa,
    emp: r.empresa || 'Particular', ec: r.conductor || r.empresa || 'Particular', vale: r.vale || '', auth: !!r.autorizada,
    ini: Number(r.ini), fin: Number(r.fin), m3: Number(r.m3), modo: r.modo,
    medio: r.modo === 'Crédito' ? 'N/A - Crédito abierto' : (r.medio || 'Efectivo'),
    valor: Number(r.valor) || 0, operador: r.operador || 'Sin registrar', editadoPor: r.editado_por || null,
  });
  const mapGasto = (r) => ({ id: r.id, ts: Date.parse(r.creado_en), fecha: r.fecha, turnoId: r.turno_id, desc: r.concepto, valor: Number(r.valor) || 0, operador: r.operador });
  const mapPlaca = (r) => ({ placa: r.placa, empresa: r.empresa || 'Particular', color: r.color || '', vol: Number(r.vol) || 0,
    modo: r.modo === 'contado' ? 'contado' : 'credito', sugerido: r.sugerido == null ? null : Number(r.sugerido) });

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
      else if (op.t === 'placa') placas.set(op.d.placa, { ...mapPlaca(op.d), pend: true });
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
    try { const c = JSON.parse(localStorage.getItem(clave('cache'))); if (c) filas = c; } catch {}
    construir();
    mostrar('app');
    armarInterfaz();
    vista = esAdmin ? 'resumen' : 'despacho';
    irA(vista);
    window.MiTurno.mostrar($('#mi-turno'), sb, yo);
    if (await cargar()) construir();
    pintar(); estadoRed(); vaciar();
    setInterval(() => { if (!document.hidden && !vaciando && !cola.length && navigator.onLine) cargar().then((ok) => { if (ok) { construir(); pintarSinTocarFormulario(); } }); }, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) vaciar(); });
  };

  const TABS = () => [...(esAdmin ? [['resumen', 'Resumen']] : []), ['despacho', 'Despacho'], ['turno', 'Turno'], ['placas', 'Placas'], ['reportes', 'Reportes']];
  const armarInterfaz = () => {
    $('#av').textContent = (yo.nombre.trim()[0] || '?').toUpperCase();
    $('#cuenta-nombre').textContent = yo.nombre;
    $('#cuenta-rol').textContent = yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente del llenadero' : 'Operador del llenadero';
    const botones = TABS().map(([id, n]) => `<button type="button" data-tab="${id}">${ic(id)}<span>${n}</span></button>`).join('');
    $('#tabs').innerHTML = botones; $('#pestanas-arriba').innerHTML = botones;
    if (esAdmin) {
      html.setAttribute('data-admin', '');
      const adm = $('#adm'); adm.hidden = false;
      adm.innerHTML = `
        <img class="adm__logo" src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
        <div class="adm__tabs">
          <a class="adm__tab" href="index.html#inicio">${ic('inicio')}<span>Inicio</span></a>
          ${yo.rol === 'admin' ? `<a class="adm__tab" href="index.html">${ic('web')}<span>Página web</span></a>` : ''}
          <a class="adm__tab" href="llenadero.html" aria-current="page">${ic('despacho')}<span>Llenadero</span></a>
          ${yo.rol === 'admin' || (yo.apps || []).includes('parqueadero') ? `<a class="adm__tab" href="parqueadero.html">${ic('parqueadero')}<span>Parqueadero</span></a>` : ''}
          ${yo.rol === 'admin' || (yo.apps || []).includes('remisiones') ? `<a class="adm__tab" href="remisiones.html">${ic('remisiones')}<span>Remisiones</span></a>` : ''}
          ${yo.rol === 'admin' ? `<span class="adm__tab" aria-disabled="true">${ic('nomina')}<span>Nómina</span><small>Pronto</small></span>` : ''}
          <a class="adm__tab" href="usuarios.html">${ic('usuarios')}<span>Usuarios</span></a>
        </div>`;
    }
    $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#pestanas-arriba').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', () => { vaciar(); cargar().then((ok) => { if (ok) { construir(); pintar(); avisar('Datos actualizados.'); } }); });
    const menu = $('#cuenta-menu'), av = $('#av');
    av.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; av.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.cuenta')) { menu.hidden = true; av.setAttribute('aria-expanded', 'false'); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { menu.hidden = true; av.setAttribute('aria-expanded', 'false'); } });
    eventosDespacho(); eventosTurno(); eventosPlacas(); eventosReportes();
  };

  const TITULOS = { resumen: 'Llenadero', despacho: 'Llenadero', turno: 'Turno de hoy', placas: 'Placas', reportes: 'Reportes' };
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
    pintarTitulo(); pintarMedidor();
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
    if (error) return avisar(error.code === '23505' ? 'Otro operador ya abrió el turno. Actualizando…' : 'No se pudo abrir el turno.', 'mal'), cargar().then(() => { construir(); pintar(); });
    await cargar(); construir(); pintar(); avisar('Turno abierto.', 'ok');
  });

  /* =========================================================
     1 · NUEVO DESPACHO
     ========================================================= */
  const placaDe = (v) => S.plates.find((p) => p.placa === v) || null;
  const listaTurno = () => S.turno ? M.currentTurnDispatches(S, S.turno.id) : [];
  // Precio por m³ acordado con una empresa; null = se cobra con la tarifa general
  const normEmp = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const precioDe = (empresa) => { const k = normEmp(empresa); return (k && k !== 'particular' && Number(S.precios[k]?.precio)) || null; };
  const valorCalculado = (m3, empresa) => { const x = precioDe(empresa); return x ? m3 * x : M.tarifa(m3); };
  const calc = () => {
    const i = $('#ini').value, f = $('#fin').value, m = M.calcularM3(i, f), p = placaDe($('#placa').value), auto = m ? valorCalculado(m, p?.empresa) : 0;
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
    $('#guardar').disabled = !(ok && c.m > 0);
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

  // Tras guardar: el comprobante del último despacho, a la mano
  const ultimoHtml = () => {
    const d = !ui.editId && ui.ultimo && S.disp.find((x) => x.id === ui.ultimo);
    return d ? `<div class="alerta alerta--info ultimo"><span>Guardado: <b>${esc(d.placa)}</b> · ${d.m3} m³ · ${plata(d.valor)}</span><button type="button" class="btn btn--pet btn--chico" data-comp="${esc(d.id)}">Comprobante</button></div>` : '';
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
  };

  const editarDespacho = (id) => {
    const d = S.disp.find((x) => x.id === id); if (!d) return;
    if (d.turnoId !== S.turno?.id) return avisar('Ese despacho es de un turno cerrado: ya no se puede cambiar.', 'mal');
    ui.editId = id; ui.iniManual = true; ui.m3 = null; ui.empTocado = true; ui.modo = d.modo;
    if (d.modo === 'Contado') ui.medio = d.medio === 'Transferencia' ? 'Transferencia' : 'Efectivo';
    $('#placa').value = d.placa; $('#ini').value = d.ini; $('#fin').value = d.fin; $('#emp').value = d.ec; $('#vale').value = d.vale || '';
    const auto = valorCalculado(d.m3, placaDe(d.placa)?.empresa); ui.valorOtro = d.valor !== auto; $('#valor').value = ui.valorOtro ? d.valor : '';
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
  const filaDespacho = (d, acciones) => `
    <div class="fila"><span class="chapa">${esc(d.placa)}</span>
      <div class="fila__d"><b>${esc(d.ec || d.emp)}</b><small>${hora(d.ts)} · ${esc(d.operador)}${d.vale ? ' · ' + esc(d.vale) : ''}${d.pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div>
      <div class="fila__v"><b>${d.m3} m³</b>${badgePago(d)}</div>
      ${acciones ? `<div class="fila__acc"><button type="button" data-comp="${esc(d.id)}" aria-label="Comprobante de ${esc(d.placa)}">${ic('hoja')}</button><button type="button" data-editar="${esc(d.id)}" aria-label="Corregir">${ic('lapiz')}</button><button type="button" class="borrar" data-borrar="${esc(d.id)}" aria-label="Eliminar">${ic('basura')}</button></div>` : ''}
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
    await cargar(); ui.ultimo = null; construir(); pintar();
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
     3 · PLACAS
     ========================================================= */
  const mesActual = () => M.todayStr().slice(0, 7);
  const pintarPlacas = () => {
    const q = sinGuion($('#p-buscar').value.toUpperCase()), f = ui.filtroPlacas;
    const m3Mes = {};
    if (esAdmin) S.disp.forEach((d) => { if (String(d.fecha).startsWith(mesActual())) m3Mes[d.placa] = (m3Mes[d.placa] || 0) + d.m3; });
    const ls = S.plates.filter((p) => (f === 'todas' || p.modo === f) && (!q || sinGuion(p.placa).includes(q) || p.empresa.toUpperCase().includes($('#p-buscar').value.trim().toUpperCase())));
    $$('[data-filtro]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.filtro === f));
      if (b.dataset.filtro === 'todas') b.textContent = `Todas · ${S.plates.length}`;
    });
    $('#placas').innerHTML = ls.length ? ls.map((p) => `
      <button type="button" class="pl" data-placa="${esc(p.placa)}"><span class="chapa">${esc(p.placa)}</span>
        <span class="pl__d"><b>${esc(p.empresa)}</b><span class="badge ${p.modo === 'credito' ? 'badge--cr' : 'badge--co'}">${p.modo === 'credito' ? 'Crédito' : 'Solo contado'}</span>${p.pend ? ' <span class="pendiente">por subir</span>' : ''}</span>
        <span class="pl__m">${esAdmin ? `<b>${M.num(m3Mes[p.placa] || 0)} m³</b><small>este mes</small>` : p.vol ? `<b>${p.vol} m³</b><small>lleva normalmente</small>` : ''}</span>
      </button>`).join('') : `<p class="vacio">${S.plates.length ? 'Ninguna placa coincide.' : 'Aún no hay placas registradas.'}</p>`;
  };

  let placaEditando = null, fpModo = 'credito';
  const dlgPlaca = $('#dlg-placa'), formPlaca = $('#form-placa');
  const abrirPlaca = (placa, sugerida = '') => {
    const p = placa ? placaDe(placa) : null;
    placaEditando = p ? p.placa : null;
    $('#dp-t').textContent = p ? 'Editar vehículo' : 'Registrar vehículo';
    $('#fp-placa').value = p ? p.placa : M.normPlate(sugerida || ''); $('#fp-placa').readOnly = !!p;
    $('#fp-empresa').value = p ? (p.empresa === 'Particular' ? '' : p.empresa) : '';
    $('#fp-color').value = p?.color || ''; $('#fp-vol').value = p?.vol || '';
    fpModo = p ? p.modo : 'credito';
    $$('[data-fp-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fpModo === fpModo)));
    $('#fp-borrar').hidden = !(p && esAdmin);
    ponerEstado(formPlaca, '');
    dlgPlaca.showModal();
    (p ? $('#fp-empresa') : $('#fp-placa')).focus();
  };
  const eventosPlacas = () => {
    $('#p-buscar').addEventListener('input', pintarPlacas);
    $('#p-filtro').addEventListener('click', (e) => { const b = e.target.closest('[data-filtro]'); if (b) { ui.filtroPlacas = b.dataset.filtro; pintarPlacas(); } });
    $('#placas').addEventListener('click', (e) => { const b = e.target.closest('[data-placa]'); if (b) abrirPlaca(b.dataset.placa); });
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
      encolar({ t: 'placa', d: { placa, empresa: $('#fp-empresa').value.trim() || 'Particular', color: $('#fp-color').value.trim(), vol: vol ? Number(vol) : null, modo: fpModo } });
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
        <div class="fila__acc"><button type="button" data-fac="${esc(g.clave)}" aria-label="Factura de ${esc(g.nombre)}">${ic('hoja')}</button></div></div>`).join('') : '<p class="vacio">No hay ventas ese día.</p>'}</div></div>`;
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
      h += `<div class="tarjeta"><h2 style="font-size:17px">Reportes en Excel</h2>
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
  const filtroAdmin = () => ui.repTipo === 'dia' ? { type: 'dia', day: $('#r-dia')?.value }
    : ui.repTipo === 'mes' ? { type: 'mes', month: $('#r-mes')?.value }
    : { type: 'rango', from: $('#r-desde')?.value, to: $('#r-hasta')?.value, empresa: $('#r-emp')?.value || '' };
  const eventosReportes = () => {
    const cont = $('#reportes');
    cont.addEventListener('change', (e) => { if (e.target.id === 'fac-dia') { ui.facDia = e.target.value || null; pintarReportes(); } });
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
      if (b('[data-rep-admin]')) return descargarExcel(R.resolve(S, filtroAdmin()), b('[data-rep-admin]'));
      if (b('[data-rep-admin-wa]')) return enviarWhatsApp(R.whatsapp(R.resolve(S, filtroAdmin())));
    });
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

  /* ---------- Comprobantes en PDF ---------- */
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
  const compVenta = (id) => {
    const d = S.disp.find((x) => x.id === id); if (!d || porSubir([d])) return;
    abrirComprobante(`Comprobante ${LlenComprobantes.numero(d)}`.trim(), [['Cliente', d.emp], ['Placa', d.placa], ['Cantidad', `${M.num(d.m3)} m³`], [d.modo === 'Crédito' ? 'Total por pagar' : 'Total pagado', plata(d.valor)]],
      () => LlenComprobantes.venta(d), `Servisol Group: comprobante de ${d.m3} m³ de agua, placa ${d.placa}, ${plata(d.valor)}.`);
  };
  const compDia = (k) => {
    const fd = ui.facDia || M.todayStr(), g = LlenComprobantes.agrupar(S.disp, fd, normEmp).find((x) => x.clave === k);
    if (!g || porSubir(g.lista)) return;
    abrirComprobante(g.nombre, [['Día', M.dateLabel(fd)], ['Viajes', String(g.lista.length)], ['Cantidad', `${M.num(g.m3)} m³`], ['Total', plata(g.total)], ...(g.credito ? [['Por pagar', plata(g.credito)]] : [])],
      () => LlenComprobantes.dia(g), `Servisol Group: ventas del ${M.dateLabel(fd)} para ${g.nombre}, ${M.num(g.m3)} m³, ${plata(g.total)}.`);
  };
  const bajarPdf = () => {
    const a = document.createElement('a'), u = URL.createObjectURL(pdf.f);
    a.href = u; a.download = pdf.f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  };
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
    const b = e.target.closest('[data-comp],[data-fac],[data-precio]'); if (!b) return;
    if (b.dataset.comp) compVenta(b.dataset.comp); else if (b.dataset.fac) compDia(b.dataset.fac); else if (esAdmin) abrirPrecio(b.dataset.precio);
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
            ${hoyLista.length ? `<div class="tabla-env"><table class="tabla"><thead><tr><th>Hora</th><th>Placa</th><th>Empresa / conductor</th><th>Pago</th><th>Operador</th><th class="n">m³</th><th class="n">Valor</th></tr></thead><tbody>
              ${hoyLista.map((d) => `<tr><td>${hora(d.ts)}</td><td><span class="chapa">${esc(d.placa)}</span></td><td>${esc(d.ec || d.emp)}</td><td>${badgePago(d)}</td><td>${esc(d.operador)}</td><td class="n">${d.m3}</td><td class="n">${plata(d.valor)}</td></tr>`).join('')}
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
  (async () => {
    try {
      // Sin "mantener la sesión": la sesión dura solo mientras el navegador esté abierto
      sb = await obtenerCliente();
      if (localStorage.getItem('llen_recordar') === '0' && !sessionStorage.getItem('llen_viva')) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      const { data } = await sb.auth.getSession();
      if (data.session) { sessionStorage.setItem('llen_viva', '1'); return await conSesion(data.session.user); }
    } catch (e) { console.warn('[Llenadero] Sin conexión al iniciar:', e); }
    mostrar('entrar');
    $('#en-usuario').focus();
  })();
})();
