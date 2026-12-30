/* Servisol Group · "Ingresar" y gestión de usuarios.
   - Administradores: entran con su correo; si olvidan la clave reciben un código al correo.
   - Empleados: entran con su cédula (correo interno <cedula>@personal.servisol.com);
     si olvidan la clave, el administrador se la cambia.
   - Clientes: entran con el usuario que les dio Servisol y siguen en clientes.html, con su sesión aparte (js/clientes/app.js).
   - Crear cuentas y cambiar claves lo hace la Edge Function "usuarios" (supabase/functions),
     que comprueba que quien la llama es administrador. Ocultar botones aquí es solo comodidad:
     la seguridad real está en Supabase (RLS + la función). */
(() => {
  const CFG = window.SERVISOL_SUPA;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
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
        <p>Clientes y personal de Servisol.</p>
        <label for="in-usuario">Usuario, cédula o correo</label>
        <input id="in-usuario" autocomplete="username" autocapitalize="off" spellcheck="false" required>
        <label for="in-clave">Contraseña</label>
        <div class="ingreso__clave">
          <input id="in-clave" type="password" autocomplete="current-password" required>
          <button type="button" data-ver="in-clave" aria-label="Mostrar contraseña">Ver</button>
        </div>
        <p class="ingreso__estado" role="alert"></p>
        <button class="btn btn--rojo ingreso__btn" type="submit">Ingresar</button>
        <button class="ingreso__enlace" type="button" data-ir="recuperar">¿Olvidó su contraseña?</button>
        <a class="ingreso__enlace" href="clientes.html">¿Ya entró como cliente? Ver mi cuenta →</a>
      </form>

      <form class="ingreso__vista" data-vista="recuperar" novalidate hidden>
        <h2>Recuperar contraseña</h2>
        <p>Escriba el correo de su cuenta de administrador. Le enviaremos un código de verificación.</p>
        <label for="rc-correo">Correo</label>
        <input id="rc-correo" type="email" autocomplete="email" autocapitalize="off" required>
        <p class="ingreso__estado" role="alert"></p>
        <button class="btn btn--rojo ingreso__btn" type="submit">Enviar código</button>
        <p class="ingreso__nota">¿Es empleado o cliente? Pídale a Servisol que le cambie la contraseña.</p>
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
  </dialog>`);

  const dlg = $('#ingreso');
  CFG.pc.cuidarClave('in-usuario', 'in-clave');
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
    b.textContent = CFG.pc.ver(document.getElementById(b.dataset.ver)) ? 'Ocultar' : 'Ver';
  });

  /* ---------- Perfil ---------- */
  let perfil = null;
  const leerPerfil = async (sb, id) => {
    const { data, error } = await sb.from('perfiles').select('id, nombre, rol, apps, activo').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  };

  /* ---------- Interfaz del administrador: barra superior + Inicio (el tablero está en js/inicio.js) ---------- */
  const IC = {
    inicio: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>',
    llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    remisiones: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    nomina: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/><path d="M8 6V4h8v2"/>',
    servi10: '<path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h14M8 7h4v4H8zM15 9h1.5A1.5 1.5 0 0 1 18 10.5V16a1.5 1.5 0 0 0 3 0V8l-3-3"/>',
    usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    portal: '<circle cx="8" cy="8" r="3.5"/><path d="M2 20a6 6 0 0 1 12 0M14 5h7v9h-4l-2.5 2.5V14"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    ojo: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
  const MODULOS = [
    { id: 'llenadero', nombre: 'Llenadero', titulo: 'Llenadero de agua', txt: 'Despachos, placas, lecturas y cierres de turno.', listo: 'llenadero.html' },
    { id: 'parqueadero', nombre: 'Parqueadero', titulo: 'Parqueadero', txt: 'Entradas, salidas y cobro de vehículos de carga.', listo: 'parqueadero.html' },
    { id: 'remisiones', nombre: 'Servicios', titulo: 'Servicios', txt: 'Salidas de los vehículos, kilometraje y servicios a los clientes.', listo: 'entregas.html' },
    { id: 'nomina', nombre: 'Nómina', titulo: 'Nómina de empleados', txt: 'Datos del personal, pagos y novedades.', listo: 'nomina.html' },
    { id: 'servi10', nombre: 'Servi 10', titulo: 'EDS Servi 10', txt: 'Bomberos, turnos y nómina de la estación de servicio.', listo: 'servi10.html' },
    { id: 'portal', nombre: 'Clientes', titulo: 'Portal de clientes', txt: 'Las cuentas con las que sus clientes entran a la página.', listo: 'portal.html' },
  ];
  let adm = null, hub = null, tablero = null, portal = null;
  const html = document.documentElement;

  const ROLES = { admin: 'Administrador', gerente: 'Gerente', empleado: 'Empleado' };
  // «Mi firma»: la misma ventana de los módulos (js/firma.js). Se carga solo al tocarla
  let piezasFirma = null;
  const abrirFirma = async () => {
    const quien = perfil;
    try {
      await (piezasFirma ||= Promise.all([['link', { rel: 'stylesheet', href: 'css/firma.css' }], ['script', { src: 'js/firma.js' }]].map(([t, p]) => new Promise((ok, mal) => {
        const e = Object.assign(document.createElement(t), p); e.onload = ok; e.onerror = () => { e.remove(); mal(new Error('sin firma')); }; document.head.appendChild(e);
      }))));
      const sb = await obtenerCliente(); if (!quien || perfil !== quien) return;
      await window.Firma.usar(sb, quien); if (perfil === quien) await window.Firma.abrir();
    } catch { piezasFirma = null; avisar('No se pudo abrir «Mi firma». Revise la conexión.'); }
  };
  let piezasBarra = null;
  const cargarBarra = () => piezasBarra || (piezasBarra = Promise.all([['link', { rel: 'stylesheet', href: 'css/barra.css' }], ['script', { src: 'js/barra.js' }]].map(([t, p]) => new Promise((ok, mal) => {
    const e = Object.assign(document.createElement(t), p); e.onload = ok; e.onerror = () => { e.remove(); piezasBarra = null; mal(new Error('sin barra')); }; document.head.appendChild(e);
  }))));
  const construirAdmin = () => {
    if (adm) return;
    // Modo claro/oscuro: solo para la zona de trabajo (la página pública sigue clara)
    if (!window.SERVISOL_TEMA) { const s = document.createElement('script'); s.src = 'js/tema.js'; document.head.appendChild(s); }
    document.body.insertAdjacentHTML('afterbegin', `
    <div class="adm" id="adm" role="navigation" aria-label="Administración">
      <img class="adm__logo" src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
      <div class="adm__tabs">
        <button type="button" class="adm__tab" data-mod="inicio">${ic('inicio')}<span>Inicio</span></button>
        <button type="button" class="adm__tab" data-mod="web">${ic('web')}<span>Página web</span></button>
        ${MODULOS.map((m) => `<button type="button" class="adm__tab" data-mod="${m.id}">${ic(m.id)}<span>${m.nombre}</span></button>`).join('')}
        <button type="button" class="adm__tab" data-mod="usuarios">${ic('usuarios')}<span>Usuarios</span></button>
      </div>
      <div class="adm__der">
        <button type="button" class="adm__ver" data-cliente title="Ver la página como la ven los clientes">${ic('ojo')}<span>Ver como cliente</span></button>
        <button type="button" class="tema-btn" data-tema-btn aria-label="Cambiar modo claro u oscuro"><svg class="luna" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg><svg class="sol" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button>
        <div class="adm__cuenta">
          <button type="button" class="adm__av" data-menu aria-expanded="false" aria-haspopup="true" aria-label="Mi cuenta"></button>
          <div class="adm__menu" hidden>
            <b data-nombre></b><small>${ROLES[perfil.rol]}</small>
            <button type="button" data-firma>Mi firma</button>
            <button type="button" data-salir>Cerrar sesión</button>
          </div>
        </div>
      </div>
    </div>
    <section class="hub" id="hub" hidden aria-labelledby="hub-t">
      <div class="hub__in">
        <h1 id="hub-t"></h1>
        <p class="hub__sub">Todo lo de Servisol en un solo lugar.</p>
        <div id="tablero"></div>
      </div>
    </section>
    <button type="button" class="pag-editar" id="pag-editar" aria-pressed="false">${ic('lapiz')}<span>Editar página</span></button>
    <button type="button" class="adm-volver" id="adm-volver" hidden>${ic('lapiz')}Volver al modo administrador</button>`);
    adm = $('#adm'); hub = $('#hub');

    adm.addEventListener('click', (e) => {
      const t = e.target.closest('[data-mod]'); if (t) return irModulo(t.dataset.mod);
      if (e.target.closest('[data-cliente]')) return verComoCliente(true);
      if (e.target.closest('[data-menu]')) return menuCuenta();
      if (e.target.closest('[data-firma]')) { menuCuenta(false); return abrirFirma(); }
      if (e.target.closest('[data-salir]')) return salir();
    });
    hub.addEventListener('click', (e) => { const t = e.target.closest('[data-mod]'); if (t) irModulo(t.dataset.mod); });
    window.SERVISOL_TEMA?.pausar(false);
    // En celular: nombres debajo de los íconos y «Más». Se carga solo para el administrador
    const mia = adm; cargarBarra().then(() => { if (adm === mia) window.Barra.armar(mia); }).catch(() => {}); // sin eso queda la barra de siempre
    $('#adm-volver').addEventListener('click', () => verComoCliente(false));
    $('#pag-editar').addEventListener('click', () => alternarEdicion());
  };
  // Una sola vez: si se cierra sesión y entra otra persona, no se repiten
  document.addEventListener('click', (e) => { if (adm && !e.target.closest('.adm__cuenta')) menuCuenta(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !adm) return;
    menuCuenta(false);
    if (!hub.hidden && !document.querySelector('dialog[open]') && !e.target.closest?.('input, select')) irModulo('web');
  });

  const menuCuenta = (abrir) => {
    if (!adm) return;
    const m = $('.adm__menu', adm), b = $('[data-menu]', adm);
    if (!m) return;
    const si = abrir ?? m.hidden;
    m.hidden = !si; b.setAttribute('aria-expanded', String(si));
  };
  const marcarTab = (id) => $$('.adm__tab', adm).forEach((b) => (b.dataset.mod === id ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const mostrarInicio = (si) => {
    if (!hub) return;
    hub.hidden = !si; html.toggleAttribute('data-hub', si);
    marcarTab(si ? 'inicio' : 'web');
    if (si) { hub.scrollTop = 0; $('#hub-t').focus(); abrirTablero(); }
  };
  // El tablero se carga aparte: el público, los gerentes y los empleados nunca lo descargan ni piden sus datos
  let guion = null;
  const cargarTablero = () => guion || (guion = new Promise((ok, mal) => {
    const sc = document.createElement('script'); sc.src = 'js/inicio.js';
    sc.onload = () => ok(window.SERVISOL_INICIO); sc.onerror = () => { guion = null; sc.remove(); mal(new Error('sin tablero')); };
    document.head.appendChild(sc);
  }));
  const abrirTablero = async () => {
    const mio = hub, caja = $('#tablero', hub);
    if (!tablero) caja.innerHTML = '<p class="tab__nota">Cargando…</p>';
    try {
      const T = await cargarTablero();
      if (hub !== mio || hub.hidden) return; // cerró sesión o pasó a la página mientras cargaba
      tablero ||= T.montar(caja, { sb: obtenerCliente, ic });
      tablero.abrir();
    } catch { if (hub === mio && !tablero) caja.innerHTML = '<p class="tab__nota">No se pudo cargar el tablero. Revise el internet y vuelva a tocar Inicio.</p>'; }
  };
  const irModulo = (id) => {
    menuCuenta(false);
    if (id === 'inicio') return mostrarInicio(true);
    if (id === 'web') return mostrarInicio(false);
    if (id === 'editar') { mostrarInicio(false); return alternarEdicion(true); }
    if (id === 'usuarios') { location.href = 'usuarios.html'; return; }
    const m = MODULOS.find((x) => x.id === id);
    if (m) location.href = m.listo;
  };

  // "Editar página": el editor se carga solo cuando el administrador lo pide
  let editor = null;
  const cargarEditor = () => editor || (editor = new Promise((ok, mal) => {
    const sc = document.createElement('script'); sc.src = 'js/editor.js';
    sc.onload = () => ok(window.SERVISOL_EDITOR); sc.onerror = () => { editor = null; mal(new Error('sin editor')); };
    document.head.appendChild(sc);
  }));
  const alternarEdicion = async (forzar) => {
    const btn = $('#pag-editar');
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
      const btn = $('#pag-editar'); btn.setAttribute('aria-pressed', 'false'); $('span', btn).textContent = 'Editar página';
    }
    if (si) mostrarInicio(false);
    html.toggleAttribute('data-admin', !si);
    $('#adm-volver').hidden = !si;
    window.SERVISOL_TEMA?.pausar(si); // como cliente, la barra del navegador vuelve al color de la página pública
  };

  /* ---------- Portal de gerentes y empleados: foto de fondo y un cuadro por puesto ----------
     No pide datos del negocio: solo su perfil y, a los del parqueadero, su próximo turno. */
  const puestosDe = (p) => {
    const apps = p.apps || [];
    // Nómina, Servi 10 y el Portal de clientes son solo para gerentes: a un empleado esas páginas no lo dejan entrar
    const l = MODULOS.filter((m) => apps.includes(m.id) && (p.rol === 'gerente' || !['nomina', 'servi10', 'portal'].includes(m.id)));
    return p.rol === 'gerente' ? [...l, { id: 'usuarios', titulo: 'Usuarios / Mi equipo', txt: 'Cree a los empleados de sus puestos, cambie claves y bloquee cuentas.', listo: 'usuarios.html' }] : l;
  };
  const construirPortal = () => {
    const quien = perfil, puestos = puestosDe(quien);
    document.body.insertAdjacentHTML('beforeend', `
    <section class="portal" id="portal" hidden aria-labelledby="portal-t">
      <header class="portal__enc">
        <img src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
        <div><button type="button" class="portal__ver" data-firma>Mi firma</button>
        <button type="button" class="portal__ver" data-ver-pagina>Ver la página</button>
        <button type="button" class="portal__salir" data-salir>Cerrar sesión</button></div>
      </header>
      <div class="portal__in">
        <h1 id="portal-t" tabindex="-1">Hola, ${esc(quien.nombre.trim().split(/\s+/)[0])}</h1>
        <p class="portal__rol">${ROLES[quien.rol] || ''}</p>
        ${puestos.length ? `<div class="portal__grid">${puestos.map((m) => `
          <a class="cuadro" href="${m.listo}">
            <span class="mod__ic">${ic(m.id)}</span>
            <span class="cuadro__t">${m.titulo}</span>
            <span class="cuadro__txt">${m.txt}</span>
            ${m.id === 'parqueadero' ? '<span class="cuadro__turno" data-turno hidden></span>' : ''}
            <span class="cuadro__ir">Entrar →</span>
          </a>`).join('')}</div>` : '<p class="portal__vacio">Todavía no tiene un puesto con página. Hable con su jefe.</p>'}
      </div>
    </section>`);
    portal = $('#portal');
    portal.addEventListener('click', (e) => {
      if (e.target.closest('[data-firma]')) return abrirFirma();
      if (e.target.closest('[data-salir]')) return salir();
      if (e.target.closest('[data-ver-pagina]')) { mostrarPortal(false); scrollTo(0, 0); }
    });
    const turno = $('[data-turno]', portal);
    if (turno) obtenerCliente().then((sb) => { if (perfil === quien) return window.MiTurno.mostrar(turno, sb, quien); }).catch(() => {});
  };
  // Con el portal abierto, la página de atrás no recibe clics ni teclado
  const mostrarPortal = (si) => {
    if (portal) portal.hidden = !si;
    html.toggleAttribute('data-portal', !!(si && portal));
    $$('body > .saltar, body > header, body > main, body > footer').forEach((n) => { n.inert = !!(si && portal); });
    if (si) $('#portal-t')?.focus();
  };

  const pintarSesion = () => {
    const btn = $('[data-ingresar]'), txt = btn && $('span', btn);
    // Se empieza siempre de cero, por si antes había otra persona
    tablero?.cerrar(); adm?.remove(); hub?.remove(); $('#adm-volver')?.remove(); $('#pag-editar')?.remove(); portal?.remove();
    adm = hub = tablero = portal = null;
    ['data-sesion', 'data-admin', 'data-hub'].forEach((a) => html.removeAttribute(a));
    mostrarPortal(false); window.SERVISOL_TEMA?.pausar(true);
    if (!perfil) {
      if (txt) txt.textContent = 'Ingresar';
      btn?.setAttribute('aria-label', 'Ingresar');
      return;
    }
    html.dataset.sesion = perfil.rol;
    if (perfil.rol === 'admin') {
      construirAdmin();
      html.setAttribute('data-admin', '');
      $('[data-menu]', adm).textContent = (perfil.nombre.trim()[0] || 'A').toUpperCase();
      $('[data-nombre]', adm).textContent = perfil.nombre;
      const h = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit' }).slice(0, 2));
      $('#hub-t').textContent = `${h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'}, ${perfil.nombre.split(' ')[0]}`;
      $('#hub-t').tabIndex = -1;
      marcarTab('web');
      return;
    }
    // Gerentes y empleados: su portal. En la página pública, el botón de arriba los devuelve a él
    if (txt) txt.textContent = 'Mis puestos';
    btn?.setAttribute('aria-label', 'Volver a mis puestos');
    construirPortal(); mostrarPortal(true);
  };

  const entrarCon = async (sb, user) => {
    const p = await leerPerfil(sb, user.id).catch(() => null);
    if (!p || !p.activo) {
      await sb.auth.signOut();
      return !p ? 'Su cuenta todavía no tiene acceso. Hable con el administrador.' : 'Su cuenta está bloqueada. Hable con el administrador.';
    }
    CFG.pc.entro(p.rol);
    perfil = p; dlg.close(); pintarSesion();
    if (p.rol === 'admin') mostrarInicio(true);
    avisar(`Bienvenido, ${p.nombre.split(' ')[0]}.`);
    return '';
  };

  const salir = async () => {
    if (html.hasAttribute('data-editando')) {
      const ed = await cargarEditor().catch(() => null);
      if (ed && (await ed.salir()) === false) return;
    }
    try { const sb = await obtenerCliente(); try { await sb.auth.signOut(); } catch {} await CFG.pc.olvidar(sb); } catch {}
    Object.keys(localStorage).filter((k) => k.startsWith('firma_')).forEach((k) => localStorage.removeItem(k)); // la firma no se queda en el aparato
    perfil = null; pintarSesion(); avisar('Sesión cerrada.');
  };

  /* ---------- 1. Entrar ----------
     El mismo formulario sirve para todos: con correo es personal; con letras o guion es un cliente; con solo números puede ser
     la cédula de un empleado o la cédula o el NIT de un cliente: se prueba primero como personal. */
  // La sesión del cliente va aparte (la misma llave de js/clientes/app.js): nunca reemplaza la de un empleado en este equipo
  const DOMINIO_CLIENTES = 'clientes.servisol.com.co';
  let sbCliente = null;
  const entrarCliente = async (usuario, clave) => {
    await obtenerCliente(); // carga la librería
    sbCliente = sbCliente || window.supabase.createClient(CFG.url, CFG.clave, { auth: { storageKey: 'servisol-clientes', detectSessionInUrl: false } });
    const { error } = await sbCliente.auth.signInWithPassword({ email: `${usuario}@${DOMINIO_CLIENTES}`, password: clave });
    if (!error) { location.assign('clientes.html'); return ''; }
    return /invalid/i.test(error.message) ? 'Usuario o contraseña incorrectos.' : /banned/i.test(error.message) ? 'Su acceso está suspendido. Comuníquese con Servisol.'
      : /rate|many/i.test(error.message) ? 'Demasiados intentos. Espere unos minutos.' : 'No se pudo ingresar. Intente de nuevo.';
  };
  vista('entrar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, btn = $('button[type=submit]', f);
    const u = $('#in-usuario').value.trim(), clave = $('#in-clave').value;
    const ced = u.replace(/[\s.]/g, '');
    // "900.123.456-7" y "9001234567" son el mismo usuario de cliente
    const deCliente = /^[\d.\s-]+$/.test(u) ? u.replace(/\D/g, '') : u.toLowerCase(), puedeCliente = /^[a-z0-9][a-z0-9._-]{3,39}$/.test(deCliente);
    let email = '';
    if (esCorreo(u)) email = u.toLowerCase();
    else if (/^\d{5,12}$/.test(ced)) email = `${ced}@${CFG.dominioCuentas}`;
    else if (!puedeCliente) { poner(f, 'Escriba su usuario, su cédula o su correo.'); $('#in-usuario').focus(); return; }
    if (!clave) { poner(f, 'Escriba su contraseña.'); $('#in-clave').focus(); return; }
    ocupado(btn, true); poner(f, '');
    try {
      if (!email) { poner(f, await entrarCliente(deCliente, clave)); return; }
      const sb = await obtenerCliente();
      // Si escribió una cédula, puede ser la de un administrador: entonces entra con su correo real
      if (!esCorreo(u)) { try { const { data: ca } = await sb.rpc('correo_de_cedula_admin', { p_cedula: ced }); if (ca) email = ca; } catch {} }
      const { data, error } = await window.SERVISOL_SUPA.entrar(sb, email, clave);
      if (error) {
        if (/invalid/i.test(error.message) && !esCorreo(u) && puedeCliente) { poner(f, await entrarCliente(deCliente, clave)); return; }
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
    if (perfil) { mostrarPortal(true); return; }
    abrirIngreso();
  });

  // Lo que el editor necesita de la sesión
  window.SERVISOL_SESION = { obtenerCliente, perfil: () => perfil, avisar, ocupado, CFG };

  /* ---------- Recuperar la sesión al volver a la página ---------- */
  if (haySesionGuardada()) {
    // Solo para quien trabaja aquí: sin internet, Inicio muestra un aviso con «Reintentar» (sw-internet.js)
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw-internet.js', { scope: './' }).catch(() => {});
    obtenerCliente().then(async (sb) => {
      if (await CFG.pc.vencida()) return CFG.pc.olvidar(sb); // computador compartido: el empleado ya cerró el navegador
      const { data } = await sb.auth.getSession();
      if (!data.session) return;
      const p = await leerPerfil(sb, data.session.user.id).catch(() => null);
      if (p && p.activo) {
        CFG.pc.entro(p.rol);
        perfil = p; pintarSesion();
        if (p.rol === 'admin' && location.hash === '#inicio') mostrarInicio(true);
        if (p.rol !== 'empleado' && location.hash === '#usuarios') { location.replace('usuarios.html'); return; }
        if (/^#(inicio|usuarios)$/.test(location.hash)) history.replaceState(null, '', location.pathname);
      } else await sb.auth.signOut();
    }).catch(() => {});
  }
})();
