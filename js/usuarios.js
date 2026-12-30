/* Servisol Group · Usuarios (sección propia)
   - La ven administradores y gerentes. El administrador ve y maneja a todos; el gerente
     solo a los empleados de sus puestos (lo filtra Supabase con RLS: supabase/06-gerentes.sql).
   - Crear cuentas, cambiar claves, bloquear y cambiar puestos lo hace la Edge Function
     "usuarios", que vuelve a comprobar el nivel en cada llamada. Ocultar botones aquí es comodidad.
   - La cédula se muestra enmascarada (dato personal). */
(() => {
  'use strict';
  const Z = window.Zona;
  const { $, $$, esc, mostrar, ponerEstado } = Z;
  const esCorreo = (t) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t);
  const ocultarCedula = (c) => (c ? `CC ••••${String(c).slice(-4)}` : '');
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

  const PUESTOS = { llenadero: 'Llenadero de agua', parqueadero: 'Parqueadero', remisiones: 'Servicios (conductor)', nomina: 'Nómina (solo gerentes)', servi10: 'EDS Servi 10 (solo gerentes)', portal: 'Portal de clientes (solo gerentes)', celador: '👮 Celador' };
  const SOLO_ADMIN = ['nomina', 'servi10', 'portal']; // los da y los quita solo el administrador, y solo a gerentes
  const soloCelador = (apps) => apps?.length === 1 && apps[0] === 'celador'; // no entra a la app
  // Modalidad de pago: vive en la ficha de Nómina. Se guarda con usuario_guardar_pago (supabase/62), que revisa el permiso
  const MODALIDADES = { fijo: 'Fijo mensual', diario: 'Trabajador diario', proyecto: 'Temporal (por días, con fechas)', por_turno: 'Por turno' };
  const VALOR_TURNO = 80000; // solo para precargar la casilla; el valor de cada persona está en la base
  const deTurnos = (apps) => (apps || []).some((a) => a === 'parqueadero' || a === 'celador');
  const minClave = (rol) => (rol === 'admin' ? 8 : 4);
  const NIVELES = { admin: 'Administrador', gerente: 'Gerente', empleado: 'Empleado' };
  const PLURAL = { admin: 'Administradores', gerente: 'Gerentes', empleado: 'Empleados' };
  const IC = {
    celador: '<path d="M12 3 4 6v6c0 5 3.500 8 8 9 4.500-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
    llave: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
    candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    abierto: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
    puestos: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
    correo: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 7 8.5-7"/>',
    telefono: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.500h2"/>',
    basura: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  };
  const ic = Z.iconos(IC);

  let sb = null, yo = null, usuarios = [], sel = null; // sel: id del usuario abierto, 'nuevo' o null
  const filtro = { nivel: 'todos', puesto: '', texto: '' };
  const esAdm = () => yo?.rol === 'admin';
  const misPuestos = () => (esAdm() ? Object.keys(PUESTOS) : [...(yo?.apps || []).filter((a) => PUESTOS[a] && !SOLO_ADMIN.includes(a)), ...(yo?.apps?.includes('parqueadero') ? ['celador'] : [])]);

  /* ---------- Utilidades de interfaz ---------- */
  let tAviso = 0;
  const AVISO = $('#aviso'); // se guarda: a veces vive dentro de la ventana abierta
  const avisar = (txt, tipo = '') => {
    const a = AVISO, f = $('#ficha');
    (f?.open ? f : document.body).appendChild(a); // dentro de la ventana abierta, para que se vea encima
    a.hidden = false; a.className = 'aviso' + (tipo ? ' aviso--' + tipo : ''); a.textContent = txt;
    a.style.animation = 'none'; void a.offsetWidth; a.style.animation = '';
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, tipo === 'mal' ? 6000 : 3500);
  };
  const preguntar = (titulo, texto, si = 'Sí') => new Promise((ok) => {
    const d = $('#dlg-preg'); $('#pr-t').textContent = titulo; $('#pr-txt').textContent = texto; $('#pr-si').textContent = si;
    d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => ok(d.returnValue === 'si'), { once: true });
  });
  // Quién puede ver y cambiar la modalidad: administrador, gerente de Nómina, y el del parqueadero con los suyos
  const pagoDeTodos = () => esAdm() || !!yo?.apps?.includes('nomina');
  const puedePago = (apps) => pagoDeTodos() || (!!yo?.apps?.includes('parqueadero') && deTurnos(apps));
  const miles = (v) => String(v ?? '').replace(/\D/g, '').slice(0, 8).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const camposPago = (modalidad, valor) => `<label for="p-modalidad">Modalidad de pago</label>
      <select id="p-modalidad" name="modalidad" class="campo">${Object.entries(MODALIDADES).map(([k, t]) => `<option value="${k}"${k === modalidad ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <div data-por-turno><label for="p-valor">Valor del turno ($)</label><input id="p-valor" name="valor_turno" class="campo" inputmode="numeric" autocomplete="off" value="${miles(valor)}">
        <small class="nota">Solo se paga el valor del turno reportado desde Parqueadero (sin auxilio, recargos, deducciones ni provisiones de ley).</small></div>
      <small class="nota" data-otra-modalidad>El sueldo o el valor del día se pone en Nómina.</small>`;
  // "Por turno" es para Parqueadero y Celador: son los que tienen turnos en Horarios
  const ajustarPago = (f, apps) => {
    const s = $('[name=modalidad]', f); if (!s) return;
    const op = $('option[value=por_turno]', s); op.disabled = !deTurnos(apps) && s.dataset.antes !== 'por_turno';
    if (op.disabled && s.value === 'por_turno') s.value = 'fijo';
    $('[data-por-turno]', f).hidden = s.value !== 'por_turno'; $('[data-otra-modalidad]', f).hidden = s.value === 'por_turno';
  };
  const leerPago = (fd) => ({ modalidad: String(fd.get('modalidad') || 'fijo'), valor: Number(String(fd.get('valor_turno') || '').replace(/\D/g, '')) || 0 });
  const guardarPago = async (persona, d) => {
    const { data, error } = await sb.rpc('usuario_guardar_pago', { p_persona: persona, p_modalidad: d.modalidad, p_valor: d.modalidad === 'por_turno' ? d.valor : null });
    if (!error) return data;
    console.warn('[Usuarios] modalidad', error);
    throw new Error(/SIN_PERMISO/.test(error.message) ? 'No tiene permiso para cambiar la modalidad de esa persona.' : /SIN_FICHA/.test(error.message) ? 'Esa persona todavía no tiene ficha en Nómina.'
      : error.code === 'PGRST202' ? 'Falta instalar la modalidad en Supabase (archivo 62).' : 'No se pudo guardar la modalidad. Revise la conexión.');
  };
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
  const generarClave = () => {
    const letras = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    return Array.from(crypto.getRandomValues(new Uint32Array(10)), (n) => letras[n % letras.length]).join('');
  };

  /* ---------- Conexión y sesión ---------- */
  const llamar = async (cuerpo) => {
    const { data, error } = await sb.functions.invoke('usuarios', { body: cuerpo });
    if (error) {
      let msg = 'No se pudo completar la acción. Revise la conexión.';
      try { msg = (await error.context.json()).error || msg; } catch {}
      if (error.context?.status === 401) { // la sesión venció: pedir que entre de nuevo
        await sb.auth.signOut({ scope: 'local' }).catch(() => {});
        if ($('#ficha').open) $('#ficha').close();
        mostrar('entrar'); ponerEstado($('#form-entrar'), 'Su sesión venció. Ingrese de nuevo.');
        msg = 'Su sesión venció. Ingrese de nuevo.';
      }
      throw new Error(msg);
    }
    return data;
  };

  /* ---------- Barra superior ---------- */
  const armar = () => {
    Z.barraAdmin(yo, 'usuarios', `
      <div class="adm__der">
        ${window.SERVISOL_TEMA ? SERVISOL_TEMA.boton('tema-btn--barra') : ''}
        <button type="button" class="adm__av" id="av" aria-haspopup="true" aria-expanded="false" aria-label="Mi cuenta">${esc((yo.nombre.trim()[0] || '?').toUpperCase())}</button>
        <div class="adm__menu" id="cuenta-menu" hidden>
          <b>${esc(yo.nombre)}</b><small>${NIVELES[yo.rol]}${yo.rol === 'gerente' ? ' · ' + misPuestos().filter((a) => a !== 'celador').map((a) => PUESTOS[a]).join(', ') : ''}</small>
          <button type="button" data-mio>Cambiar mi contraseña</button>
          <button type="button" data-salir class="rojo">Cerrar sesión</button>
        </div>
      </div>`);
    Z.menuCuenta('.adm__der'); window.Firma?.iniciar(sb, yo);
    $('[data-mio]').addEventListener('click', () => { $('#cuenta-menu').hidden = true; abrir(yo.id); });
    $('#us-sub').textContent = esAdm()
      ? 'Administradores, gerentes y empleados con acceso. Cree cuentas, asigne puestos, cambie claves y bloquee.'
      : `Las personas que trabajan en ${misPuestos().map((a) => PUESTOS[a]).join(' y ')}.`;
    // Filtros
    const niveles = [['todos', 'Todos'], ['gerente', 'Gerentes'], ['empleado', 'Empleados'], ...(esAdm() ? [['admin', 'Administradores']] : []), ['bloqueados', 'Bloqueados']];
    $('#us-filtros').innerHTML = niveles.map(([k, v]) => `<button type="button" data-nivel="${k}" aria-pressed="${k === 'todos'}">${v}<small data-cuenta-nivel="${k}"></small></button>`).join('');
    $('#us-puestos').innerHTML = misPuestos().length > 1 || esAdm()
      ? `<button type="button" data-puesto="" aria-pressed="true">Todos los puestos</button>` + misPuestos().map((k) => `<button type="button" data-puesto="${k}" aria-pressed="false">${ic(k)}${PUESTOS[k]}</button>`).join('')
      : '';
  };

  /* ---------- Datos ---------- */
  const cargar = async () => {
    $('#us-lista').innerHTML = '<p class="us-vacio">Cargando usuarios…</p>';
    const COLS = 'id, nombre, cedula, correo, rol, apps, activo, creado_en';
    let { data, error } = await sb.from('perfiles').select(COLS + ', telefono');
    if (error?.code === '42703') ({ data, error } = await sb.from('perfiles').select(COLS)); // falta ejecutar 13-usuarios-telefono-celadores.sql
    if (error) { $('#us-lista').innerHTML = '<p class="us-vacio">No se pudo cargar la lista. Revise la conexión.</p>'; return; }
    usuarios = data;
    pintar();
    if (ficha.open && sel && sel !== 'nuevo') abrir(sel, false); // refrescar la ficha abierta
  };

  /* ---------- Resumen y lista ---------- */
  const pasa = (u) => {
    if (filtro.nivel === 'bloqueados' ? u.activo : filtro.nivel !== 'todos' && u.rol !== filtro.nivel) return false;
    if (filtro.puesto && !(u.rol === 'admin' || (u.apps || []).includes(filtro.puesto))) return false;
    const t = filtro.texto;
    if (t && !(`${u.nombre} ${u.correo || ''} ${u.cedula || ''} ${u.telefono || ''}`.toLowerCase().includes(t))) return false;
    return true;
  };
  const avatar = (u, grande = false) => `<span class="us-av us-av--${u.rol}${grande ? ' us-av--grande' : ''}" aria-hidden="true">${esc((u.nombre.trim()[0] || '?').toUpperCase())}</span>`;
  const insignia = (u) => `<span class="us-nivel us-nivel--${u.rol}">${NIVELES[u.rol]}</span>`;
  const chipsPuestos = (u) => u.rol === 'admin' ? '<span class="us-pchip us-pchip--todos">Todos los puestos</span>'
    : (u.apps || []).filter((a) => PUESTOS[a]).map((a) => `<span class="us-pchip">${ic(a)}${PUESTOS[a]}</span>`).join('') || '<span class="us-pchip us-pchip--sin">Sin puesto</span>';

  const pintar = () => {
    const otros = usuarios.filter((u) => esAdm() || u.id !== yo.id);
    const n = (f) => otros.filter(f).length;
    const kp = [
      ['Gerentes', n((u) => u.rol === 'gerente' && u.activo), 'activos'],
      ['Empleados', n((u) => u.rol === 'empleado' && u.activo), 'activos'],
      ...misPuestos().map((p) => [PUESTOS[p], n((u) => u.activo && u.rol !== 'admin' && (u.apps || []).includes(p)), 'personas']),
      ['Bloqueados', n((u) => !u.activo), 'sin acceso'],
    ];
    if (!esAdm()) kp.shift();
    $('#us-kpis').innerHTML = kp.map(([t, v, s], i) => `<div class="kpi${i === 0 ? ' kpi--os' : ''}"><small>${t}</small><b>${v}</b><em>${s}</em></div>`).join('');
    $$('[data-cuenta-nivel]').forEach((s) => {
      const k = s.dataset.cuentaNivel;
      s.textContent = k === 'todos' ? otros.length : k === 'bloqueados' ? n((u) => !u.activo) : n((u) => u.rol === k);
    });

    const lista = otros.filter(pasa);
    const orden = esAdm() ? ['gerente', 'empleado', 'admin'] : ['empleado'];
    const grupos = orden.map((r) => [r, lista.filter((u) => u.rol === r).sort((a, b) => (b.activo - a.activo) || a.nombre.localeCompare(b.nombre))]).filter(([, l]) => l.length);
    if (!lista.length) {
      $('#us-lista').innerHTML = otros.length
        ? '<p class="us-vacio">Nadie coincide con la búsqueda.</p>'
        : `<div class="us-vacio us-vacio--grande">${ic('usuarios')}<b>Todavía no hay ${esAdm() ? 'gerentes ni empleados' : 'empleados'}</b><span>Toque <strong>Nuevo usuario</strong> para crear el primero.</span></div>`;
      return;
    }
    $('#us-lista').innerHTML = grupos.map(([r, l]) => `
      <section class="us-grupo" aria-label="${PLURAL[r]}">
        <h2 class="us-grupo__t">${PLURAL[r]} <small>${l.length}</small></h2>
        <div class="us-tabla">
          <div class="us-fila us-fila--cab" aria-hidden="true"><span>Nombre</span><span>Ingresa con</span><span>Puestos</span><span>Estado</span><span></span></div>
          ${l.map((u) => `
          <button type="button" class="us-fila${u.activo ? '' : ' us-fila--bloq'}" data-id="${u.id}"${sel === u.id ? ' aria-current="true"' : ''}>
            <span class="us-fila__n">${avatar(u)}<span><b>${esc(u.nombre)}${u.id === yo.id ? ' <small>(usted)</small>' : ''}</b><small class="us-movil">${insignia(u)}</small></span></span>
            <span class="us-fila__i">${esc(u.rol === 'admin' ? u.correo : ocultarCedula(u.cedula))}</span>
            <span class="us-fila__p">${chipsPuestos(u)}</span>
            <span class="us-fila__e"><span class="us-estado us-estado--${u.activo ? 'si' : 'no'}">${u.activo ? 'Activo' : 'Bloqueado'}</span></span>
            <span class="us-fila__f">${ic('flecha')}</span>
          </button>`).join('')}
        </div>
      </section>`).join('');
  };

  /* ---------- Panel: nuevo usuario o detalle ---------- */
  const ficha = $('#ficha');
  // Ventana sobre la pantalla (dialog): "Nuevo usuario" o la ficha de una persona
  const abrir = (id, mover = true) => {
    sel = id;
    $$('.us-fila[data-id]').forEach((f) => f.toggleAttribute('aria-current', f.dataset.id === id));
    ficha.innerHTML = `<div class="ficha__in">${id === 'nuevo' ? fichaNuevo() : fichaUsuario(usuarios.find((u) => u.id === id))}</div>`;
    $$('#f-nuevo, #f-puestos', ficha).forEach(ajustarCelador);
    if ($('#f-pago', ficha)) cargarPago(usuarios.find((u) => u.id === id));
    if (!AVISO.isConnected) ficha.appendChild(AVISO); // no perder el aviso al redibujar
    if (!ficha.open) ficha.showModal();
    if (mover) { ficha.scrollTop = 0; $('input:not([type=checkbox]):not([type=radio]), button:not(.ficha__x)', ficha)?.focus({ preventScroll: true }); }
  };
  // La modalidad se pide al abrir la ficha. Sin ficha en Nómina (o sin el archivo 62) no se muestra
  const cargarPago = async (u) => {
    const f = $('#f-pago', ficha), { data, error } = await sb.rpc('usuario_pago', { p_persona: u.id });
    if (error) return console.warn('[Usuarios] modalidad', error);
    if (!data || !f.isConnected) return;
    f.innerHTML = `<h3>${ic('puestos')}Pago</h3>${camposPago(data.modalidad, data.valor_turno || VALOR_TURNO)}<button type="submit" class="btn btn--pet btn--chico">Guardar pago</button>`;
    $('[name=modalidad]', f).dataset.antes = data.modalidad; ajustarPago(f, u.apps); f.hidden = false;
  };
  const cerrarFicha = () => { if (ficha.open) ficha.close(); };
  ficha.addEventListener('close', () => {
    document.body.appendChild(AVISO);
    sel = null; ficha.innerHTML = '';
    $$('.us-fila[aria-current]').forEach((f) => f.removeAttribute('aria-current'));
  });
  // Tocar fuera de la ventana la cierra
  ficha.addEventListener('mousedown', (e) => { if (e.target === ficha) cerrarFicha(); });
  // Resaltar en la lista a la persona recién creada
  const resaltar = (id) => {
    const f = $(`.us-fila[data-id="${id}"]`); if (!f) return;
    f.classList.add('us-fila--nueva'); f.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => f.classList.remove('us-fila--nueva'), 4000);
  };
  const cabFicha = (t, sub) => `<div class="ficha__cab"><div><h2>${t}</h2>${sub ? `<p>${sub}</p>` : ''}</div>
    <button type="button" class="ficha__x" data-cerrar-ficha aria-label="Cerrar">${ic('cerrar')}</button></div>`;
  const casillasPuestos = (marcados, nombre = 'apps') => `<div class="us-casillas">${misPuestos().map((k) =>
    `<label class="us-casilla"><input type="checkbox" name="${nombre}" value="${k}"${marcados.includes(k) ? ' checked' : ''}>${ic(k)}<span>${PUESTOS[k]}</span></label>`).join('')}</div>`;

  const fichaNuevo = () => `${cabFicha('Nuevo usuario', esAdm() ? 'Elija el nivel y los puestos.' : 'Quedará como empleado de sus puestos.')}
    <form class="ficha__form" id="f-nuevo" novalidate>
      ${esAdm() ? `<span class="etq">Nivel</span>
      <div class="us-niveles" role="radiogroup" aria-label="Nivel">
        ${['empleado', 'gerente', 'admin'].map((r) => `<label class="us-op"><input type="radio" name="rol" value="${r}"${r === 'empleado' ? ' checked' : ''}>
          <b>${NIVELES[r]}</b><small>${{ empleado: 'Trabaja en sus puestos · cédula', gerente: 'Maneja sus puestos y su gente · cédula', admin: 'Todo · entra con correo' }[r]}</small></label>`).join('')}
      </div>` : '<input type="hidden" name="rol" value="empleado">'}
      <label for="n-nombre">Nombre completo</label>
      <input id="n-nombre" name="nombre" class="campo" autocomplete="off" maxlength="80" required>
      <div data-solo="empleado gerente admin"><label for="n-cedula">Cédula <small class="opc" data-cedula-opc hidden>(opcional; también podrá entrar con ella)</small></label>
        <input id="n-cedula" name="cedula" class="campo" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="Solo números"></div>
      <label for="n-telefono">Número de celular <small class="opc">(opcional)</small></label>
      <input id="n-telefono" name="telefono" class="campo" type="tel" inputmode="numeric" autocomplete="off" maxlength="15" placeholder="Ej. 3001234567">
      <label for="n-correo" data-etq-correo>Correo <small class="opc">(opcional)</small></label>
      <input id="n-correo" name="correo" class="campo" type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="nombre@correo.com">
      <small class="nota" data-nota-correo>Para nómina y avisos. La persona sigue entrando con su cédula.</small>
      <div data-con-clave><label for="n-clave">Contraseña inicial</label>
      <div class="clave"><input id="n-clave" name="clave" class="campo" autocomplete="new-password" minlength="4">
        <button type="button" class="clave__ver" data-generar="n-clave">Generar</button></div>
      <small class="nota"><span data-min-clave>Mínimo 4 caracteres.</span> Entréguesela a la persona; puede cambiarse después.</small></div>
      <small class="nota" data-sin-clave hidden>El celador no entra a la app: no necesita contraseña. Su horario se arma en Parqueadero → Horarios.</small>
      <div data-solo="empleado gerente"><span class="etq" data-etq-puestos>Puestos donde trabaja</span>${casillasPuestos(misPuestos().filter((a) => a !== 'celador').length === 1 ? misPuestos().filter((a) => a !== 'celador') : [])}</div>
      ${pagoDeTodos() || yo?.apps?.includes('parqueadero') ? `<div data-pago>${camposPago('fijo', VALOR_TURNO)}</div>` : ''}
      <p class="estado" role="alert"></p>
      <button type="submit" class="btn btn--rojo btn--bloque">Crear usuario</button>
    </form>`;

  const fichaUsuario = (u) => {
    if (!u) return fichaNuevo();
    const propio = u.id === yo.id;
    const puedePuestos = !propio && u.rol !== 'admin';
    return `${cabFicha(esc(u.nombre), '')}
    <div class="ficha__perfil">
      ${avatar(u, true)}
      <div>${insignia(u)} <span class="us-estado us-estado--${u.activo ? 'si' : 'no'}">${u.activo ? 'Activo' : 'Bloqueado'}</span>
        <dl class="ficha__datos">
          <div><dt>Ingresa con</dt><dd>${soloCelador(u.apps) ? 'No entra a la app' : u.rol === 'admin' ? esc(u.correo) + (u.cedula ? ` o ${ocultarCedula(u.cedula)}` : '') : esc(ocultarCedula(u.cedula))}</dd></div>
          ${u.rol !== 'admin' ? `<div><dt>Correo</dt><dd>${u.correo ? esc(u.correo) : '<span class="us-sin">Sin correo</span>'}</dd></div>` : ''}
          <div><dt>Celular</dt><dd>${u.telefono ? `<a href="tel:${esc(u.telefono)}">${esc(u.telefono)}</a>` : '<span class="us-sin">Sin número</span>'}</dd></div>
          <div><dt>Creado</dt><dd>${fecha(u.creado_en)}</dd></div>
          <div><dt>Puestos</dt><dd class="us-fila__p">${chipsPuestos(u)}</dd></div>
        </dl>
      </div>
    </div>

    ${puedePuestos ? `<form class="ficha__bloque" id="f-puestos" novalidate>
      <h3>${ic('puestos')}Puestos${esAdm() ? ' y nivel' : ''}</h3>
      ${esAdm() ? `<div class="seg" role="radiogroup" aria-label="Nivel">
        ${['empleado', 'gerente'].map((r) => `<label class="seg__op"><input type="radio" name="rol" value="${r}"${u.rol === r ? ' checked' : ''}><span>${NIVELES[r]}</span></label>`).join('')}
      </div>` : ''}
      ${casillasPuestos(u.apps || [])}
      ${!esAdm() && (u.apps || []).some((a) => !misPuestos().includes(a)) ? '<small class="nota">También trabaja en otros puestos que usted no maneja; esos se conservan.</small>' : ''}
      <button type="submit" class="btn btn--pet btn--chico">Guardar puestos</button>
    </form>` : ''}

    ${u.rol === 'empleado' && puedePago(u.apps) ? `<form class="ficha__bloque" id="f-pago" novalidate hidden></form>` : ''}

    ${puedePuestos ? `<form class="ficha__bloque" id="f-correo" novalidate>
      <h3>${ic('correo')}Correo</h3>
      <input name="correo" class="campo" type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(u.correo || '')}" placeholder="nombre@correo.com" aria-label="Correo">
      <small class="nota">Para nómina y avisos. Déjelo vacío para quitarlo. No cambia cómo entra (sigue con la cédula).</small>
      <button type="submit" class="btn btn--pet btn--chico">Guardar correo</button>
    </form>` : ''}

    ${propio || puedePuestos ? `<form class="ficha__bloque" id="f-telefono" novalidate>
      <h3>${ic('telefono')}Celular</h3>
      <input name="telefono" class="campo" type="tel" inputmode="numeric" autocomplete="off" maxlength="15" value="${esc(u.telefono || '')}" placeholder="Ej. 3001234567" aria-label="Número de celular">
      <button type="submit" class="btn btn--pet btn--chico">Guardar celular</button>
    </form>` : ''}

    ${esAdm() ? `<form class="ficha__bloque" id="f-cedula" novalidate>
      <h3>Cédula</h3>
      <input name="cedula" class="campo" inputmode="numeric" autocomplete="off" maxlength="12" value="${esc(u.cedula || '')}" placeholder="Solo números" aria-label="Cédula">
      <small class="nota">${u.rol === 'admin' ? 'Con ella también puede entrar, igual que con su correo.' : 'Así entra a la aplicación.'}</small>
      <button type="submit" class="btn btn--pet btn--chico">Guardar cédula</button>
    </form>` : ''}

    <form class="ficha__bloque" id="f-clave" novalidate>
      <h3>${ic('llave')}${propio ? 'Mi contraseña' : 'Cambiar contraseña'}</h3>
      <div class="clave"><input name="clave" id="c-clave" class="campo" autocomplete="new-password" minlength="${minClave(u.rol)}" placeholder="Nueva contraseña (mín. ${minClave(u.rol)})" aria-label="Nueva contraseña">
        <button type="button" class="clave__ver" data-generar="c-clave">Generar</button></div>
      <button type="submit" class="btn btn--pet btn--chico">Guardar contraseña</button>
    </form>

    ${!propio ? `<div class="ficha__bloque">
      <h3>${ic(u.activo ? 'candado' : 'abierto')}Acceso</h3>
      <p class="nota">${u.activo ? 'Si la bloquea, esta persona no podrá ingresar hasta que la desbloquee. Sus registros se conservan.' : 'Esta cuenta está bloqueada y no puede ingresar.'}</p>
      <button type="button" class="btn ${u.activo ? 'btn--claro us-btn-bloq' : 'btn--pet'} btn--chico" data-estado="${!u.activo}">${u.activo ? 'Bloquear cuenta' : 'Desbloquear cuenta'}</button>
    </div>` : ''}

    ${!propio && esAdm() ? `<div class="ficha__bloque">
      <h3>${ic('basura')}Eliminar cuenta</h3>
      <p class="nota">Borra la cuenta para siempre; no se puede deshacer. Los turnos y registros que hizo se conservan. Si solo quiere quitarle el acceso, bloquéela.</p>
      <button type="button" class="btn btn--claro us-btn-bloq btn--chico" data-eliminar>Eliminar cuenta</button>
    </div>` : ''}`;
  };

  // Mostrar campos según el nivel elegido
  const tipoNuevo = (rol) => {
    $$('#f-nuevo [data-solo]').forEach((d) => (d.hidden = !d.dataset.solo.split(' ').includes(rol)));
    const e = $('#f-nuevo [data-etq-puestos]'); if (e) e.textContent = rol === 'gerente' ? 'Puestos que maneja' : 'Puestos donde trabaja';
    const adm = rol === 'admin';
    $('#f-nuevo [data-min-clave]').textContent = `Mínimo ${minClave(rol)} caracteres.`;
    $('#f-nuevo [data-etq-correo]').innerHTML = adm ? 'Correo <small class="opc">(con este entra)</small>' : 'Correo <small class="opc">(opcional)</small>';
    $('#f-nuevo [data-nota-correo]').textContent = adm ? 'El administrador entra con este correo y aquí recupera su clave.' : 'Para nómina y avisos. La persona sigue entrando con su cédula.';
    $('#f-nuevo [data-cedula-opc]').hidden = !adm;
  };
  // El gerente no puede ser celador; el empleado no puede tener Nómina; quien solo es celador no necesita contraseña
  const ajustarCelador = (f) => {
    const fd = new FormData(f), rol = fd.get('rol'), c = $('input[name="apps"][value="celador"]', f);
    if (c) { c.closest('label').hidden = rol === 'gerente'; if (rol === 'gerente') c.checked = false; }
    // Nómina tiene salarios: solo un gerente puede tenerla (y solo el administrador la asigna)
    // Igual Servi 10 (salarios de los bomberos) y el Portal (cuentas de los clientes)
    SOLO_ADMIN.forEach((k) => {
      const n = $(`input[name="apps"][value="${k}"]`, f);
      if (n) { n.closest('label').hidden = rol === 'empleado'; if (rol === 'empleado') n.checked = false; }
    });
    if (f.id !== 'f-nuevo') return;
    const sin = rol === 'empleado' && soloCelador(new FormData(f).getAll('apps'));
    $('[data-con-clave]', f).hidden = sin; $('[data-sin-clave]', f).hidden = !sin;
    const apps = new FormData(f).getAll('apps'), pago = $('[data-pago]', f);
    if (pago) { pago.hidden = rol !== 'empleado' || !puedePago(apps); ajustarPago(f, apps); }
  };
  ficha.addEventListener('change', (e) => {
    if (e.target.name === 'rol' && e.target.closest('#f-nuevo')) tipoNuevo(e.target.value);
    const f = e.target.closest('#f-nuevo, #f-puestos');
    if (f && (e.target.name === 'rol' || e.target.name === 'apps')) ajustarCelador(f);
    if (e.target.name === 'modalidad') { const g = e.target.closest('form'); ajustarPago(g, g.id === 'f-nuevo' ? new FormData(g).getAll('apps') : usuarios.find((u) => u.id === sel)?.apps); }
  });
  ficha.addEventListener('input', (e) => { if (e.target.name === 'valor_turno') e.target.value = miles(e.target.value); else if (e.target.id === 'n-cedula' || e.target.name === 'telefono') e.target.value = e.target.value.replace(/\D/g, ''); });
  // Enter en un campo: pasa al siguiente campo visible del mismo formulario, hasta el botón de guardar
  ficha.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const el = e.target;
    if (!el.matches('input:not([type=checkbox]):not([type=radio])')) return;
    const f = el.closest('form'); if (!f) return;
    e.preventDefault();
    const campos = $$('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([disabled]), select:not([disabled])', f).filter((x) => x.offsetParent !== null);
    const i = campos.indexOf(el);
    if (i > -1 && i < campos.length - 1) campos[i + 1].focus();
    else $('button[type=submit]', f)?.focus();
  });
  ficha.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cerrar-ficha]')) return cerrarFicha();
    const g = e.target.closest('[data-generar]');
    if (g) { const i = document.getElementById(g.dataset.generar); i.value = generarClave(); i.type = 'text'; return; }
    const x = e.target.closest('[data-eliminar]');
    if (x) {
      const u = usuarios.find((v) => v.id === sel);
      if (!(await preguntar('¿Eliminar la cuenta?', `Se borrará la cuenta de ${u.nombre} para siempre. Esto no se puede deshacer.`, 'Eliminar'))) return;
      ocupado(x, true);
      try {
        await llamar({ accion: 'eliminar', id: sel });
        avisar(`Cuenta de ${u.nombre} eliminada.`, 'ok');
        cerrarFicha();
        await cargar();
      } catch (err) { avisar(err.message, 'mal'); } finally { ocupado(x, false); }
      return;
    }
    const b = e.target.closest('[data-estado]');
    if (b) {
      const u = usuarios.find((x) => x.id === sel), activo = b.dataset.estado === 'true';
      if (!activo && !(await preguntar('¿Bloquear la cuenta?', `${u.nombre} no podrá ingresar hasta que la desbloquee.`, 'Bloquear'))) return;
      ocupado(b, true);
      try { await llamar({ accion: 'estado', id: sel, activo }); u.activo = activo; avisar(activo ? 'Cuenta desbloqueada.' : 'Cuenta bloqueada.', 'ok'); pintar(); abrir(sel, false); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(b, false); }
    }
  });
  ficha.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, btn = $('button[type=submit]', f), fd = new FormData(f);
    if (f.id === 'f-nuevo') {
      const rol = fd.get('rol');
      const d = { accion: 'crear', rol, nombre: String(fd.get('nombre') || '').trim(), clave: String(fd.get('clave') || ''),
        cedula: String(fd.get('cedula') || ''), telefono: String(fd.get('telefono') || ''), correo: String(fd.get('correo') || '').trim(), apps: rol === 'admin' ? [] : fd.getAll('apps') };
      const pago = rol === 'empleado' && $('[data-pago]', f) && !$('[data-pago]', f).hidden ? leerPago(fd) : null;
      const mal = d.nombre.length < 3 ? 'Escriba el nombre completo.'
        : rol === 'admin' && !esCorreo(d.correo) ? 'Escriba el correo del administrador.'
        : rol !== 'admin' && d.correo && !esCorreo(d.correo) ? 'El correo no es válido (ej. nombre@correo.com).'
        : rol !== 'admin' && !/^\d{5,12}$/.test(d.cedula) ? 'Escriba la cédula (solo números, 5 a 12 dígitos).'
        : rol === 'admin' && d.cedula && !/^\d{5,12}$/.test(d.cedula) ? 'La cédula no es válida (solo números, 5 a 12 dígitos).'
        : !(rol === 'empleado' && soloCelador(d.apps)) && d.clave.length < minClave(rol) ? `La contraseña debe tener al menos ${minClave(rol)} caracteres.`
        : d.telefono && !/^\d{7,15}$/.test(d.telefono) ? 'Escriba el celular completo (solo números).'
        : pago?.modalidad === 'por_turno' && !pago.valor ? 'Escriba el valor del turno.'
        : rol !== 'admin' && !d.apps.length ? (rol === 'gerente' ? 'Elija los puestos que maneja.' : 'Elija al menos un puesto.') : '';
      if (mal) return ponerEstado(f, mal);
      ocupado(btn, true); ponerEstado(f, '');
      try {
        const r = await llamar(d);
        // La ficha de Nómina nace como fijo: solo hay que guardar las demás. Si falla, la cuenta ya quedó creada
        let sinPago = '';
        if (pago && pago.modalidad !== 'fijo' && r?.id) { try { await guardarPago(r.id, pago); } catch (err) { sinPago = err.message; } }
        if (sinPago) avisar(`La cuenta de ${d.nombre} quedó creada, pero la modalidad de pago no. ${sinPago} Póngala en su ficha.`, 'mal');
        else avisar(rol === 'empleado' && soloCelador(d.apps) ? `${d.nombre} ya se puede agendar como celador.` : `${d.nombre} ya puede ingresar con ${rol === 'admin' ? 'su correo' : 'su cédula'}.`, 'ok');
        cerrarFicha();
        await cargar(); if (r?.id) resaltar(r.id);
      } catch (err) { ponerEstado(f, err.message); } finally { ocupado(btn, false); }
      return;
    }
    if (f.id === 'f-puestos') {
      const d = { accion: 'apps', id: sel, apps: fd.getAll('apps') };
      if (fd.get('rol')) d.rol = fd.get('rol');
      if (d.rol === 'gerente' && !d.apps.length) return avisar('Un gerente debe tener al menos un puesto.', 'mal');
      ocupado(btn, true);
      const antes = usuarios.find((x) => x.id === sel);
      try { await llamar(d); avisar(soloCelador(antes?.apps) && !soloCelador(d.apps) ? 'Puestos guardados. Póngale una contraseña para que pueda entrar.' : 'Puestos guardados.', 'ok'); await cargar(); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(btn, false); }
      return;
    }
    if (f.id === 'f-pago') {
      const d = leerPago(fd); if (d.modalidad === 'por_turno' && !d.valor) return avisar('Escriba el valor del turno.', 'mal');
      ocupado(btn, true);
      try { await guardarPago(sel, d); $('[name=modalidad]', f).dataset.antes = d.modalidad; avisar('Modalidad de pago guardada.', 'ok'); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(btn, false); }
      return;
    }
    if (f.id === 'f-correo') {
      const correo = String(fd.get('correo') || '').trim().toLowerCase();
      if (correo && !esCorreo(correo)) return avisar('El correo no es válido (ej. nombre@correo.com).', 'mal');
      ocupado(btn, true);
      try { await llamar({ accion: 'correo', id: sel, correo }); avisar(correo ? 'Correo guardado.' : 'Correo quitado.', 'ok'); await cargar(); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(btn, false); }
      return;
    }
    if (f.id === 'f-cedula') {
      const cedula = String(fd.get('cedula') || '').trim();
      if (cedula && !/^\d{5,12}$/.test(cedula)) return avisar('La cédula no es válida (solo números, 5 a 12 dígitos).', 'mal');
      ocupado(btn, true);
      try { await llamar({ accion: 'cedula', id: sel, cedula }); avisar(cedula ? 'Cédula guardada.' : 'Cédula quitada.', 'ok'); await cargar(); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(btn, false); }
      return;
    }
    if (f.id === 'f-telefono') {
      const telefono = String(fd.get('telefono') || '').trim();
      if (telefono && !/^\d{7,15}$/.test(telefono)) return avisar('Escriba el celular completo (solo números).', 'mal');
      ocupado(btn, true);
      try { await llamar({ accion: 'telefono', id: sel, telefono }); avisar(telefono ? 'Celular guardado.' : 'Celular quitado.', 'ok'); await cargar(); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(btn, false); }
      return;
    }
    if (f.id === 'f-clave') {
      const clave = String(fd.get('clave') || '');
      const min = minClave(usuarios.find((x) => x.id === sel)?.rol);
      if (clave.length < min) return avisar(`La contraseña debe tener al menos ${min} caracteres.`, 'mal');
      ocupado(btn, true);
      try { await llamar({ accion: 'clave', id: sel, clave }); avisar(sel === yo.id ? 'Su contraseña quedó cambiada.' : 'Contraseña cambiada. Entréguesela a la persona.', 'ok'); f.reset(); }
      catch (err) { avisar(err.message, 'mal'); } finally { ocupado(btn, false); }
    }
  });

  /* ---------- Eventos de la lista ---------- */
  $('#us-lista').addEventListener('click', (e) => { const f = e.target.closest('.us-fila[data-id]'); if (f) abrir(f.dataset.id); });
  $('[data-nuevo]').addEventListener('click', () => abrir('nuevo'));
  $('#us-buscar').addEventListener('input', (e) => { filtro.texto = e.target.value.trim().toLowerCase(); pintar(); });
  $('#us-filtros').addEventListener('click', (e) => {
    const b = e.target.closest('[data-nivel]'); if (!b) return;
    filtro.nivel = b.dataset.nivel; $$('[data-nivel]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); pintar();
  });
  $('#us-puestos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-puesto]'); if (!b) return;
    filtro.puesto = b.dataset.puesto; $$('[data-puesto]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); pintar();
  });

  /* ---------- Arranque ---------- */
  Z.sesion({ etiqueta: 'Usuarios', salirA: 'index.html', puede: (p) => p.rol === 'admin' || p.rol === 'gerente',
    alEntrar: async (cliente, p) => { sb = cliente; yo = p; armar(); window.SERVISOL_TEMA?.aplicar(); mostrar('app'); await cargar(); } });
})();
