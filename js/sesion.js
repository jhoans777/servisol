/* Servisol Group · "Ingresar" y gestión de usuarios.
   - Administradores: entran con su correo; si olvidan la clave reciben un código al correo.
   - Empleados: entran con su cédula (correo interno <cedula>@personal.servisol.com);
     si olvidan la clave, el administrador se la cambia.
   - Crear cuentas y cambiar claves lo hace la Edge Function "usuarios" (supabase/functions),
     que comprueba que quien la llama es administrador. Ocultar botones aquí es solo comodidad:
     la seguridad real está en Supabase (RLS + la función). */
(() => {
  const CFG = window.SERVISOL_SUPA;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
  const APPS = { llenadero: 'Llenadero de agua', parqueadero: 'Parqueadero', remisiones: 'Remisiones' };
  const esCorreo = (t) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t);
  const avisar = (t) => (window.SERVISOL_AVISAR ? window.SERVISOL_AVISAR(t) : alert(t));
  const ocupado = (btn, si) => (si ? btn.setAttribute('aria-busy', 'true') : btn.removeAttribute('aria-busy'));

  /* ---------- Cliente de Supabase (se carga solo cuando hace falta) ---------- */
  let cliente = null;
  const obtenerCliente = () => cliente || (cliente = new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = LIB; s.onload = () => ok(window.supabase.createClient(CFG.url, CFG.clave, { db: { schema: 'web' } }));
    s.onerror = () => { cliente = null; mal(new Error('sin conexión')); };
    document.head.appendChild(s);
  }));
  const haySesionGuardada = () => Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));

  /* ---------- Ventanas ---------- */
  document.body.insertAdjacentHTML('beforeend', `
  <dialog class="ingreso" id="ingreso" aria-labelledby="ingreso-t">
    <div class="ingreso__caja">
      <button class="ingreso__cerrar" type="button" data-cerrar aria-label="Cerrar">×</button>
      <img src="img/logo-servisol-nav.png" alt="" width="1120" height="450" class="ingreso__logo">

      <form class="ingreso__vista" data-vista="entrar" novalidate>
        <h2 id="ingreso-t">Ingresar</h2>
        <p>Administradores con su correo. Personal con su número de cédula.</p>
        <label for="in-usuario">Correo o cédula</label>
        <input id="in-usuario" autocomplete="username" autocapitalize="off" spellcheck="false" required>
        <label for="in-clave">Contraseña</label>
        <div class="ingreso__clave">
          <input id="in-clave" type="password" autocomplete="current-password" required>
          <button type="button" data-ver="in-clave" aria-label="Mostrar contraseña">Ver</button>
        </div>
        <p class="ingreso__estado" role="alert"></p>
        <button class="btn btn--rojo ingreso__btn" type="submit">Ingresar</button>
        <button class="ingreso__enlace" type="button" data-ir="recuperar">¿Olvidó su contraseña?</button>
      </form>

      <form class="ingreso__vista" data-vista="recuperar" novalidate hidden>
        <h2>Recuperar contraseña</h2>
        <p>Escriba el correo de su cuenta de administrador. Le enviaremos un código de verificación.</p>
        <label for="rc-correo">Correo</label>
        <input id="rc-correo" type="email" autocomplete="email" autocapitalize="off" required>
        <p class="ingreso__estado" role="alert"></p>
        <button class="btn btn--rojo ingreso__btn" type="submit">Enviar código</button>
        <p class="ingreso__nota">¿Entra con cédula? Pídale al administrador que le cambie la contraseña.</p>
        <button class="ingreso__enlace" type="button" data-ir="entrar">← Volver</button>
      </form>

      <form class="ingreso__vista" data-vista="codigo" novalidate hidden>
        <h2>Escriba el código</h2>
        <p>Si el correo <b data-correo></b> tiene cuenta, le llegó un código. Revise también la carpeta de spam.</p>
        <label for="rc-codigo">Código de verificación</label>
        <input id="rc-codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required>
        <label for="rc-nueva">Nueva contraseña</label>
        <div class="ingreso__clave">
          <input id="rc-nueva" type="password" autocomplete="new-password" minlength="8" required>
          <button type="button" data-ver="rc-nueva" aria-label="Mostrar contraseña">Ver</button>
        </div>
        <label for="rc-repetir">Repita la nueva contraseña</label>
        <input id="rc-repetir" type="password" autocomplete="new-password" required>
        <p class="ingreso__estado" role="alert"></p>
        <button class="btn btn--rojo ingreso__btn" type="submit">Cambiar contraseña</button>
        <button class="ingreso__enlace" type="button" data-ir="recuperar">Enviar otro código</button>
      </form>
    </div>
  </dialog>


  <div class="barra-sesion" id="barra-sesion" hidden role="region" aria-label="Sesión iniciada"></div>`);

  const dlg = $('#ingreso'), barra = $('#barra-sesion');
  const vista = (n) => $(`[data-vista="${n}"]`, dlg);
  const poner = (form, txt, ok = false) => { const e = $('.ingreso__estado', form); e.textContent = txt; e.classList.toggle('ok', ok); };

  const irA = (n) => {
    $$('.ingreso__vista', dlg).forEach((f) => { f.hidden = f.dataset.vista !== n; poner(f, ''); });
    if (n === 'recuperar') { const u = $('#in-usuario').value.trim(); if (esCorreo(u)) $('#rc-correo').value = u; }
    $('input', vista(n))?.focus();
  };
  const abrirIngreso = () => { irA('entrar'); dlg.showModal(); $('#in-usuario').focus(); };

  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-cerrar]')) dlg.close(); });
  dlg.addEventListener('click', (e) => {
    const ir = e.target.closest('[data-ir]'); if (ir) irA(ir.dataset.ir);
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ver]'); if (!b) return;
    const inp = document.getElementById(b.dataset.ver), ver = inp.type === 'password';
    inp.type = ver ? 'text' : 'password'; b.textContent = ver ? 'Ocultar' : 'Ver';
  });

  /* ---------- Perfil y barra de sesión ---------- */
  let perfil = null;
  const leerPerfil = async (sb, id) => {
    const { data, error } = await sb.from('perfiles').select('id, nombre, rol, apps, activo').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  };

  /* ---------- Interfaz del administrador: barra superior + Inicio ---------- */
  const IC = {
    inicio: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>',
    llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    remisiones: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    nomina: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/><path d="M8 6V4h8v2"/>',
    servi10: '<path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h14M8 7h4v4H8zM15 9h1.5A1.5 1.5 0 0 1 18 10.5V16a1.5 1.5 0 0 0 3 0V8l-3-3"/>',
    usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    ojo: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
  const MODULOS = [
    { id: 'llenadero', nombre: 'Llenadero', titulo: 'Llenadero de agua', txt: 'Despachos, placas, lecturas y cierres de turno.', listo: 'llenadero.html', dato: 'despachos hoy' },
    { id: 'parqueadero', nombre: 'Parqueadero', titulo: 'Parqueadero', txt: 'Entradas, salidas y cobro de vehículos de carga.', listo: 'parqueadero.html', dato: 'carros adentro' },
    { id: 'remisiones', nombre: 'Remisiones', titulo: 'Remisiones', txt: 'Salidas de los vehículos, kilometraje y remisiones de los clientes.', listo: 'remisiones.html', dato: 'remisiones hoy' },
    { id: 'nomina', nombre: 'Nómina', titulo: 'Nómina de empleados', txt: 'Datos del personal, pagos y novedades.', listo: 'nomina.html', dato: 'empleados activos' },
    { id: 'servi10', nombre: 'Servi 10', titulo: 'EDS Servi 10', txt: 'Bomberos, turnos y nómina de la estación de servicio.', listo: 'servi10.html', dato: 'bomberos activos' },
  ];
  let adm = null, hub = null;
  const html = document.documentElement;

  const esJefe = (p) => p && (p.rol === 'admin' || p.rol === 'gerente');
  const ROLES = { admin: 'Administrador', gerente: 'Gerente', empleado: 'Empleado' };
  const construirAdmin = () => {
    if (adm) return;
    const ger = perfil.rol === 'gerente';
    const mods = ger ? MODULOS.filter((m) => perfil.apps.includes(m.id)) : MODULOS;
    // Modo claro/oscuro: solo para la zona de trabajo (la página pública sigue clara)
    if (!window.SERVISOL_TEMA) { const s = document.createElement('script'); s.src = 'js/tema.js'; document.head.appendChild(s); }
    document.body.insertAdjacentHTML('afterbegin', `
    <div class="adm" id="adm" role="navigation" aria-label="Administración">
      <img class="adm__logo" src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
      <div class="adm__tabs">
        <button type="button" class="adm__tab" data-mod="inicio">${ic('inicio')}<span>Inicio</span></button>
        ${ger ? '' : `<button type="button" class="adm__tab" data-mod="web">${ic('web')}<span>Página web</span></button>`}
        ${mods.map((m) => `<button type="button" class="adm__tab" data-mod="${m.id}">${ic(m.id)}<span>${m.nombre}</span>${m.listo ? '' : '<small>Pronto</small>'}</button>`).join('')}
        <button type="button" class="adm__tab" data-mod="usuarios">${ic('usuarios')}<span>Usuarios</span></button>
      </div>
      <div class="adm__der">
        ${ger ? '' : `<button type="button" class="adm__edit" data-editar aria-pressed="false">${ic('lapiz')}<span>Editar página</span></button>
        <button type="button" class="adm__ver" data-cliente title="Ver la página como la ven los clientes">${ic('ojo')}<span>Ver como cliente</span></button>`}
        <button type="button" class="tema-btn" data-tema-btn aria-label="Cambiar modo claro u oscuro"><svg class="luna" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg><svg class="sol" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button>
        <div class="adm__cuenta">
          <button type="button" class="adm__av" data-menu aria-expanded="false" aria-haspopup="true" aria-label="Mi cuenta"></button>
          <div class="adm__menu" hidden>
            <b data-nombre></b><small>${ROLES[perfil.rol]}</small>
            <button type="button" data-salir>Cerrar sesión</button>
          </div>
        </div>
      </div>
    </div>
    <section class="hub" id="hub" hidden aria-labelledby="hub-t">
      <div class="hub__in">
        <h1 id="hub-t"></h1>
        <p class="hub__sub">${ger ? 'Sus puestos de trabajo y su equipo.' : 'Todo lo de Servisol en un solo lugar.'}</p>
        <div class="hub__grid">
          ${ger ? '' : `<button type="button" class="mod mod--grande" data-mod="editar">
            <span class="mod__ic">${ic('web')}</span><b>Página web</b>
            <span class="mod__txt">Edite textos, fotos, servicios, precios y contacto directamente sobre la página. Los clientes ven los cambios cuando usted los publica.</span>
            <span class="mod__datos"><span><strong data-cuenta="servicios">–</strong><small>servicios</small></span><span><strong data-cuenta="lineas">–</strong><small>líneas de contacto</small></span></span>
            <span class="mod__ir">Editar página →</span>
          </button>`}
          <button type="button" class="mod" data-mod="usuarios">
            <span class="mod__ic">${ic('usuarios')}</span><b>Usuarios</b>
            <span class="mod__txt">${ger ? 'Cree a los empleados de sus puestos, cambie claves y bloquee cuentas.' : 'Cree administradores, gerentes y empleados, cambie claves y bloquee cuentas.'}</span>
            <span class="mod__datos mod__datos--claro"><span><strong data-cuenta="usuarios">–</strong><small>${ger ? 'personas a cargo' : 'cuentas'}</small></span></span>
            <span class="mod__ir">Abrir →</span>
          </button>
          ${mods.map((m) => m.listo ? `
          <a class="mod" href="${m.listo}">
            <span class="mod__ic">${ic(m.id)}</span><b>${m.titulo}</b>
            <span class="mod__txt">${m.txt}</span>
            <span class="mod__datos mod__datos--claro"><span><strong data-cuenta="${m.id}">–</strong><small>${m.dato}</small></span></span>
            <span class="mod__ir">Abrir →</span>
          </a>` : `
          <div class="mod mod--pronto">
            <span class="mod__marca">Próximamente</span>
            <span class="mod__ic">${ic(m.id)}</span><b>${m.titulo}</b>
            <span class="mod__txt">${m.txt}</span>
            <span class="mod__ir">En construcción</span>
          </div>`).join('')}
        </div>
      </div>
    </section>
    <button type="button" class="adm-volver" id="adm-volver" hidden>${ic('lapiz')}Volver al modo administrador</button>`);
    adm = $('#adm'); hub = $('#hub');

    adm.addEventListener('click', (e) => {
      const t = e.target.closest('[data-mod]'); if (t) return irModulo(t.dataset.mod);
      if (e.target.closest('[data-editar]')) return alternarEdicion();
      if (e.target.closest('[data-cliente]')) return verComoCliente(true);
      if (e.target.closest('[data-menu]')) return menuCuenta();
      if (e.target.closest('[data-salir]')) return salir();
    });
    hub.addEventListener('click', (e) => { const t = e.target.closest('[data-mod]'); if (t) irModulo(t.dataset.mod); });
    $('#adm-volver').addEventListener('click', () => verComoCliente(false));
    document.addEventListener('click', (e) => { if (!e.target.closest('.adm__cuenta')) menuCuenta(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !adm) return;
      menuCuenta(false);
      if (!hub.hidden && !document.querySelector('dialog[open]') && perfil?.rol === 'admin') irModulo('web');
    });
  };

  const menuCuenta = (abrir) => {
    if (!adm) return;
    const m = $('.adm__menu', adm), b = $('[data-menu]', adm);
    if (!m) return;
    const si = abrir ?? m.hidden;
    m.hidden = !si; b.setAttribute('aria-expanded', String(si));
  };
  const marcarTab = (id) => $$('.adm__tab', adm).forEach((b) => b.toggleAttribute('aria-current', b.dataset.mod === id));
  const mostrarInicio = (si) => {
    if (perfil?.rol === 'gerente') si = true; // el gerente no edita la página: siempre en Inicio
    hub.hidden = !si; html.toggleAttribute('data-hub', si);
    marcarTab(si ? 'inicio' : 'web');
    if (si) { hub.scrollTop = 0; contarInicio(); $('#hub-t').focus?.(); }
  };
  const contarInicio = async () => {
    const D = window.SERVISOL_PAGINA?.D;
    if (D && $('[data-cuenta="servicios"]', hub)) { $('[data-cuenta="servicios"]', hub).textContent = D.servicios.length; $('[data-cuenta="lineas"]', hub).textContent = D.correos.length; }
    try {
      const sb = await obtenerCliente();
      const { count } = await sb.from('perfiles').select('id', { count: 'exact', head: true });
      if (typeof count === 'number') $('[data-cuenta="usuarios"]', hub).textContent = perfil?.rol === 'gerente' ? Math.max(0, count - 1) : count;
      const d = new Date(), hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = await sb.from('llen_despachos').select('id', { count: 'exact', head: true }).eq('fecha', hoy);
      const poner = (mod, n) => { const el = $(`[data-cuenta="${mod}"]`, hub); if (el && typeof n === 'number') el.textContent = n; };
      poner('llenadero', r.count);
      const q = await sb.from('parq_estadias').select('id', { count: 'exact', head: true }).eq('estado', 'abierta');
      poner('parqueadero', q.error ? null : q.count);
      const m = await sb.from('rem_remisiones').select('id', { count: 'exact', head: true }).eq('estado', 'vigente').gte('entregado_en', new Date(hoy + 'T00:00:00-05:00').toISOString());
      poner('remisiones', m.error ? null : m.count);
      const n = await sb.from('nom_empleados').select('id', { count: 'exact', head: true }).eq('activo', true);
      poner('nomina', n.error ? null : n.count);
      const s = await sb.from('s10_bomberos').select('id', { count: 'exact', head: true }).eq('activo', true);
      poner('servi10', s.error ? null : s.count);
    } catch {}
  };
  const irModulo = (id) => {
    menuCuenta(false);
    if (id === 'inicio') return mostrarInicio(true);
    if (id === 'web') return mostrarInicio(false);
    if (id === 'editar') { mostrarInicio(false); return alternarEdicion(true); }
    if (id === 'usuarios') { location.href = 'usuarios.html'; return; }
    const m = MODULOS.find((x) => x.id === id);
    if (m?.listo) { location.href = m.listo; return; }
    if (m) avisar(`${m.titulo}: en construcción. Pronto podrá usarlo desde aquí.`);
  };

  // "Editar página": el editor se carga solo cuando el administrador lo pide
  let editor = null;
  const cargarEditor = () => editor || (editor = new Promise((ok, mal) => {
    const sc = document.createElement('script'); sc.src = 'js/editor.js';
    sc.onload = () => ok(window.SERVISOL_EDITOR); sc.onerror = () => { editor = null; mal(new Error('sin editor')); };
    document.head.appendChild(sc);
  }));
  const alternarEdicion = async (forzar) => {
    const btn = $('[data-editar]', adm);
    const activar = forzar ?? !html.hasAttribute('data-editando');
    try {
      ocupado(btn, true);
      const ed = await cargarEditor();
      const ok = activar ? await ed.entrar() : await ed.salir();
      if (ok === false) return;
      const on = html.hasAttribute('data-editando');
      btn.setAttribute('aria-pressed', String(on));
      $('span', btn).textContent = on ? 'Editando página' : 'Editar página';
      if (on) mostrarInicio(false);
    } catch { avisar('No se pudo abrir el editor. Revise la conexión.'); }
    finally { ocupado(btn, false); }
  };
  const verComoCliente = async (si) => {
    if (si && html.hasAttribute('data-editando')) {
      const ed = await cargarEditor(); if ((await ed.salir()) === false) return;
      const btn = $('[data-editar]', adm); btn.setAttribute('aria-pressed', 'false'); $('span', btn).textContent = 'Editar página';
    }
    if (si) mostrarInicio(false);
    html.toggleAttribute('data-admin', !si);
    $('#adm-volver').hidden = !si;
  };

  const pintarSesion = () => {
    const btn = $('[data-ingresar]'), txt = btn && $('span', btn);
    if (!perfil) {
      barra.hidden = true; html.removeAttribute('data-sesion'); html.removeAttribute('data-admin'); html.removeAttribute('data-hub');
      adm?.remove(); hub?.remove(); $('#adm-volver')?.remove(); adm = hub = null;
      if (txt) txt.textContent = 'Ingresar';
      btn?.setAttribute('aria-label', 'Ingresar');
      return;
    }
    html.dataset.sesion = perfil.rol;
    if (esJefe(perfil)) {
      // Administrador y gerente tienen su propia interfaz: barra superior fija e Inicio con los módulos
      barra.hidden = true;
      construirAdmin();
      html.setAttribute('data-admin', '');
      $('[data-menu]', adm).textContent = (perfil.nombre.trim()[0] || 'A').toUpperCase();
      $('[data-nombre]', adm).textContent = perfil.nombre;
      const h = new Date().getHours();
      $('#hub-t').textContent = `${h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'}, ${perfil.nombre.split(' ')[0]}`;
      $('#hub-t').tabIndex = -1;
      marcarTab(perfil.rol === 'admin' ? 'web' : 'inicio');
      if (perfil.rol === 'gerente') mostrarInicio(true);
      return;
    }
    if (txt) txt.textContent = perfil.nombre.split(' ')[0];
    btn?.setAttribute('aria-label', `Sesión de ${perfil.nombre}`);
    const LISTAS = { llenadero: 'llenadero.html', parqueadero: 'parqueadero.html', remisiones: 'remisiones.html' };
    const apps = perfil.apps.filter((a) => APPS[a])
      .map((a) => LISTAS[a] ? `<a class="barra-sesion__app" href="${LISTAS[a]}">${APPS[a]}<small>Abrir</small></a>`
        : `<span class="barra-sesion__app" title="Disponible pronto">${APPS[a]}<small>Próximamente</small></span>`).join('');
    barra.innerHTML = `
      <span class="barra-sesion__rol">Personal</span>
      <b>${esc(perfil.nombre)}</b>
      <span class="barra-sesion__turno" hidden></span>
      ${apps}
      <button type="button" class="barra-sesion__salir" id="btn-salir">Cerrar sesión</button>`;
    barra.hidden = false;
    $('#btn-salir').addEventListener('click', salir);
    const quien = perfil;
    obtenerCliente().then((sb) => { if (perfil === quien) return window.MiTurno.mostrar($('.barra-sesion__turno', barra), sb, quien); }).catch(() => {});
  };

  const entrarCon = async (sb, user) => {
    const p = await leerPerfil(sb, user.id).catch(() => null);
    if (!p || !p.activo) {
      await sb.auth.signOut();
      return !p ? 'Su cuenta todavía no tiene acceso. Hable con el administrador.' : 'Su cuenta está bloqueada. Hable con el administrador.';
    }
    perfil = p; dlg.close(); pintarSesion();
    if (esJefe(p)) mostrarInicio(true);
    avisar(`Bienvenido, ${p.nombre.split(' ')[0]}.`);
    return '';
  };

  const salir = async () => {
    if (html.hasAttribute('data-editando')) {
      const ed = await cargarEditor().catch(() => null);
      if (ed && (await ed.salir()) === false) return;
    }
    try { await (await obtenerCliente()).auth.signOut(); } catch {}
    perfil = null; pintarSesion(); avisar('Sesión cerrada.');
  };

  /* ---------- 1. Entrar ---------- */
  vista('entrar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, btn = $('button[type=submit]', f);
    const u = $('#in-usuario').value.trim(), clave = $('#in-clave').value;
    const ced = u.replace(/[\s.]/g, '');
    let email;
    if (esCorreo(u)) email = u.toLowerCase();
    else if (/^\d{5,12}$/.test(ced)) email = `${ced}@${CFG.dominioCuentas}`;
    else { poner(f, 'Escriba su correo o su número de cédula.'); $('#in-usuario').focus(); return; }
    if (!clave) { poner(f, 'Escriba su contraseña.'); $('#in-clave').focus(); return; }
    ocupado(btn, true); poner(f, '');
    try {
      const sb = await obtenerCliente();
      // Si escribió una cédula, puede ser la de un administrador: entonces entra con su correo real
      if (!esCorreo(u)) { try { const { data: ca } = await sb.rpc('correo_de_cedula_admin', { p_cedula: ced }); if (ca) email = ca; } catch {} }
      const { data, error } = await window.SERVISOL_SUPA.entrar(sb, email, clave);
      if (error) {
        poner(f, /invalid/i.test(error.message) ? 'Usuario o contraseña incorrectos.'
          : /banned/i.test(error.message) ? 'Su cuenta está bloqueada. Hable con el administrador.'
          : 'No se pudo ingresar. Intente de nuevo.');
        return;
      }
      $('#in-clave').value = '';
      poner(f, await entrarCon(sb, data.user));
    } catch {
      poner(f, 'No hay conexión con el servidor. Revise su internet e intente de nuevo.');
    } finally { ocupado(btn, false); }
  });

  /* ---------- 2. Olvidé mi contraseña: enviar código ---------- */
  let correoRecuperar = '';
  vista('recuperar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, btn = $('button[type=submit]', f);
    const correo = $('#rc-correo').value.trim().toLowerCase();
    if (!esCorreo(correo)) { poner(f, 'Escriba un correo válido.'); return; }
    if (correo.endsWith('@' + CFG.dominioCuentas)) { poner(f, 'Las cuentas con cédula las restablece el administrador.'); return; }
    ocupado(btn, true);
    try {
      const sb = await obtenerCliente();
      const { error } = await sb.auth.resetPasswordForEmail(correo);
      if (error && /rate|seconds/i.test(error.message)) { poner(f, 'Ya se envió un código hace poco. Espere un minuto e intente de nuevo.'); return; }
      // Por seguridad no se dice si el correo existe o no.
      correoRecuperar = correo;
      $('[data-correo]', vista('codigo')).textContent = correo;
      irA('codigo');
    } catch {
      poner(f, 'No hay conexión con el servidor. Intente de nuevo.');
    } finally { ocupado(btn, false); }
  });

  /* ---------- 3. Código + nueva contraseña ---------- */
  $('#rc-codigo').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, ''); });
  vista('codigo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, btn = $('button[type=submit]', f);
    const codigo = $('#rc-codigo').value.trim(), nueva = $('#rc-nueva').value, rep = $('#rc-repetir').value;
    if (!/^\d{6,10}$/.test(codigo)) { poner(f, 'Escriba el código que le llegó al correo.'); return; }
    if (nueva.length < 8) { poner(f, 'La nueva contraseña debe tener al menos 8 caracteres.'); return; }
    if (nueva !== rep) { poner(f, 'Las dos contraseñas no coinciden.'); return; }
    ocupado(btn, true);
    try {
      const sb = await obtenerCliente();
      const { data, error } = await sb.auth.verifyOtp({ email: correoRecuperar, token: codigo, type: 'recovery' });
      if (error || !data.user) { poner(f, 'El código no es válido o ya venció. Pida otro.'); return; }
      const { error: errClave } = await sb.auth.updateUser({ password: nueva });
      if (errClave) { poner(f, /different|same/i.test(errClave.message) ? 'Use una contraseña distinta a la anterior.' : 'No se pudo cambiar la contraseña.'); return; }
      $$('input', f).forEach((i) => (i.value = ''));
      const msg = await entrarCon(sb, data.user);
      if (msg) poner(f, msg); else avisar('Contraseña cambiada. Ya inició sesión.');
    } catch {
      poner(f, 'No hay conexión con el servidor. Intente de nuevo.');
    } finally { ocupado(btn, false); }
  });

  /* ---------- Botón "Ingresar" del encabezado ---------- */
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-ingresar]')) return;
    if (perfil) { barra.hidden = !barra.hidden; return; }
    abrirIngreso();
  });

  // Lo que el editor necesita de la sesión
  window.SERVISOL_SESION = { obtenerCliente, perfil: () => perfil, avisar, ocupado, CFG };

  /* ---------- Recuperar la sesión al volver a la página ---------- */
  if (haySesionGuardada()) {
    obtenerCliente().then(async (sb) => {
      const { data } = await sb.auth.getSession();
      if (!data.session) return;
      const p = await leerPerfil(sb, data.session.user.id).catch(() => null);
      if (p && p.activo) {
        perfil = p; pintarSesion();
        if (esJefe(p) && location.hash === '#inicio') mostrarInicio(true);
        if (esJefe(p) && location.hash === '#usuarios') { location.replace('usuarios.html'); return; }
        if (/^#(inicio|usuarios)$/.test(location.hash)) history.replaceState(null, '', location.pathname);
      } else await sb.auth.signOut();
    }).catch(() => {});
  }
})();
