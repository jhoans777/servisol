/* Servisol Group · Portal de clientes: perfiles (administración y gerencia)
   - Un cliente tiene uno o varios módulos (Servicios, Llenadero), cada uno conectado a la ficha que ya existe allá.
   - Lo que abre o cierra cuentas (crear, contraseña, suspender) lo hace la Edge Function "portal"; lo demás, las
     funciones web.portal_* (supabase/100). Las dos vuelven a revisar el permiso: ocultar botones aquí es comodidad.
   - La contraseña temporal se muestra una sola vez y no se guarda en ninguna parte. */
(() => {
  'use strict';
  const Z = window.Zona, PC = window.PortalCuenta; // js/portal/cuenta.js
  const { $, $$, esc, mostrar, ponerEstado, ocupado, sinTildes } = Z;
  const PAGINA = 'https://servisol.com.co/clientes.html';
  const esCorreo = (t) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t);
  // "900.123.456-7" y "9001234567" son el mismo usuario (igual en functions/portal y js/clientes/app.js)
  const normalUsuario = (v) => { const t = String(v || '').trim().toLowerCase(); return /^[\d.\s-]+$/.test(t) ? t.replace(/\D/g, '') : t; };
  const ic = Z.iconos({
    cerrar: '<path d="M6 6l12 12M18 6 6 18"/>', flecha: '<path d="m9 6 6 6-6 6"/>', llave: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
    candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', abierto: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
    datos: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>', reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    entregas: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  });
  const TEXTOS = {
    SIN_PERMISO: 'No tiene permiso para esto.', PAGO_YA_RESUELTO: 'Ese pago ya lo resolvieron o el cliente lo canceló.', FICHA_CAMBIO: 'A ese cliente le cambiaron la ficha o le quitaron el módulo después de reportar. Rechácelo y pídale que lo reporte otra vez.', PAGO_VALOR: 'Escriba el valor en pesos, sin centavos.', PAGO_FECHA: 'Revise la fecha: no puede ser futura.', FALTA_MOTIVO: 'Escriba el motivo: el cliente lo va a leer.', MES_CERRADO: 'Ese mes ya está cerrado en el Llenadero. Use la fecha de hoy o reabra el mes.', EMPRESA_NO_VALIDA: 'Esa empresa ya no existe en el Llenadero.', CUENTA_CAMBIO: 'La cuenta cambió mientras la miraba. Revísela otra vez.', MODULO_NO_ACTIVO: 'Ese módulo ya no está activo para este cliente.', MODULO_AJENO: 'Ese cliente tiene un módulo que usted no maneja. Pídaselo al administrador.', MODULO_MINIMO: 'Debe quedar al menos un módulo. Si ya no es cliente, suspéndalo.',
    MODULO_NO_DISPONIBLE: 'Ese módulo todavía no está disponible.', FALTA_FICHA: 'Elija con qué ficha se conecta.', FICHA_NOMBRE: 'Ese nombre no sirve para la ficha.', FICHA_NO_EXISTE: 'Esa ficha ya no existe. Búsquela de nuevo.',
    FICHA_OCUPADA: 'Esa ficha ya está conectada a otro cliente del portal.', portal_vinculos_: 'Esa ficha ya está conectada a otro cliente del portal.', NIT_FALTA: 'Escriba el NIT: es obligatorio para Servicios.', NIT_NO_VALIDO: 'El NIT no es válido. Ejemplo: 900123456-7.',
    NIT_REPETIDO: 'Ya hay un cliente del portal con ese NIT.', portal_clientes_nit: 'Ya hay un cliente del portal con ese NIT.', FALTA_RAZON: 'Escriba el nombre o razón social.', FALTA_NOMBRE: 'Escriba el nombre completo.', NO_EXISTE: 'No se encontró. Actualice la lista.',
  };
  const textoError = (e) => (e?.propio ? e.message : Z.errores(TEXTOS, { etiqueta: 'Portal', instalar: 'Falta instalar el portal en Supabase (archivo 100).' })(e));

  let sb = null, yo = null, modulos = [], clientes = [], sel = null; // sel: id abierto, 'nuevo' o null
  const filtro = { ver: 'todos', texto: '' };
  const mio = (m) => !!modulos.find((x) => x.modulo === m)?.mio;
  const nombreMod = (m) => modulos.find((x) => x.modulo === m)?.nombre || m;
  const vinculo = (c, m) => c?.modulos.find((v) => v.modulo === m);
  const activos = (c) => c.modulos.filter((v) => v.activo);

  /* ---------- Avisos y preguntas (dentro de la ventana abierta, para que se vean) ---------- */
  const AVISO = $('#aviso'), ficha = $('#ficha');
  let tAviso = 0;
  const avisar = (txt, tipo = '') => {
    (ficha.open ? ficha : document.body).appendChild(AVISO);
    AVISO.hidden = false; AVISO.className = 'aviso' + (tipo ? ' aviso--' + tipo : ''); AVISO.textContent = txt;
    clearTimeout(tAviso); tAviso = setTimeout(() => { AVISO.hidden = true; }, tipo === 'mal' ? 7000 : 3500);
  };
  const preguntar = (titulo, texto, si, motivo = false) => new Promise((ok) => {
    const d = $('#dlg-preg'); $('#pr-t').textContent = titulo; $('#pr-txt').textContent = texto; $('#pr-si').textContent = si; $('#pr-extra').hidden = !motivo; $('#pr-motivo').value = '';
    d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => ok(d.returnValue === 'si' && { motivo: $('#pr-motivo').value.trim() }), { once: true });
  });

  /* ---------- Servidor ---------- */
  const propio = (m) => Object.assign(new Error(m), { propio: true });
  const llamar = async (cuerpo) => {
    const { data, error } = await sb.functions.invoke('portal', { body: cuerpo });
    if (!error) return data;
    let msg = '';
    try { msg = (await error.context.json()).error || ''; } catch {}
    if (error.context?.status === 401) {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      cerrarFicha(); mostrar('entrar'); ponerEstado($('#form-entrar'), 'Su sesión venció. Ingrese de nuevo.');
      throw propio('Su sesión venció. Ingrese de nuevo.');
    }
    throw propio(msg || (error.context?.status === 404 ? 'Falta instalar la función «portal» en Supabase.' : 'No se pudo completar. Revise la conexión.'));
  };
  const rpc = (n, d) => Z.rpc(sb, n, d);

  /* ---------- Lista ---------- */
  const cargar = async () => {
    if (!clientes.length) $('#po-lista').innerHTML = '<p class="us-vacio">Cargando clientes…</p>';
    try { const r = await rpc('portal_lista'); modulos = r.modulos || []; clientes = r.clientes; }
    catch (e) { $('#po-lista').innerHTML = `<p class="us-vacio">${esc(textoError(e))}</p>`; return; }
    pintar();
    if (ficha.open && sel && sel !== 'nuevo') abrir(sel, false);
  };
  const pasa = (c, ver = filtro.ver) => (ver === 'todos' || (ver === 'suspendidos' ? !c.activo : c.activo && !!vinculo(c, ver)?.activo));
  const chips = (c) => activos(c).map((v) => `<span class="us-pchip">${ic(v.modulo)}${esc(nombreMod(v.modulo))}</span>`).join('') + (c.nit ? '' : '<span class="us-pchip us-pchip--sin">NIT pendiente</span>');
  const estado = (si, no = 'Suspendido') => `<span class="us-estado us-estado--${si ? 'si' : 'no'}">${si ? 'Activo' : no}</span>`;
  const pintar = () => {
    $('#po-filtros').innerHTML = [['todos', 'Todos'], ...modulos.map((m) => [m.modulo, m.nombre]), ['suspendidos', 'Suspendidos']]
      .map(([k, t]) => `<button type="button" data-filtro="${k}" aria-pressed="${k === filtro.ver}">${esc(t)}<small>${clientes.filter((c) => pasa(c, k)).length}</small></button>`).join('');
    const t = sinTildes(filtro.texto).trim(), d = t.replace(/\D/g, '');
    const l = clientes.filter((c) => pasa(c) && (!t || sinTildes([c.razon_social, ...(c.usuarios || []).flatMap((u) => [u.nombre, u.usuario])].join(' ')).includes(t) || (d.length > 3 && (c.nit || '').replace(/\D/g, '').includes(d))));
    if (!l.length) {
      $('#po-lista').innerHTML = clientes.length ? '<p class="us-vacio">Ningún cliente coincide.</p>'
        : `<div class="us-vacio us-vacio--grande">${ic('portal')}<b>Todavía no hay clientes con acceso</b><span>Toque <strong>Nuevo cliente</strong> para crear el primero.</span></div>`;
      return;
    }
    $('#po-lista').innerHTML = `<div class="us-tabla">
      <div class="us-fila us-fila--cab" aria-hidden="true"><span>Cliente</span><span>NIT</span><span>Módulos</span><span>Estado</span><span></span></div>
      ${l.map((c) => `<button type="button" class="us-fila${c.activo ? '' : ' us-fila--bloq'}" data-id="${c.id}">
        <span class="us-fila__n"><span class="us-av" aria-hidden="true">${esc(c.razon_social[0].toUpperCase())}</span><span><b>${esc(c.razon_social)}</b><small class="us-sin">${Z.plural(Number(c.n_usuarios), 'persona', 'personas')}</small></span></span>
        <span class="us-fila__i">${esc(c.nit || 'Sin NIT')}</span><span class="us-fila__p">${chips(c)}</span>
        <span class="us-fila__e">${estado(c.activo)}</span><span class="us-fila__f">${ic('flecha')}</span></button>`).join('')}</div>`;
  };

  /* ---------- Escoger la ficha de un módulo ----------
     Primero se busca la que ya existe; crear una nueva es la última opción, para no repetir clientes. */
  const elegidas = {}; // modulo → { ref } o { nuevo }, con nombre
  const cajaFicha = (m, oculta) => `<div class="po-ficha" data-ficha="${m}"${oculta ? ' hidden' : ''}></div>`;
  const pintarFicha = (caja) => {
    const m = caja.dataset.ficha, e = elegidas[m];
    caja.innerHTML = e ? `<div class="po-ficha__sel"><span>${esc(e.nombre)}<small>${e.ref ? `Ficha de ${esc(nombreMod(m))}` : 'Se creará esta ficha'}</small></span><button type="button" class="btn btn--claro btn--chico" data-otra>Cambiar</button></div>`
      : `<div class="buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input data-busca placeholder="¿Quién es en ${esc(nombreMod(m))}?" aria-label="Buscar en ${esc(nombreMod(m))}" autocomplete="off" maxlength="80"></div><div class="po-ficha__res" aria-live="polite"></div>`;
  };
  let tBusca = 0, nBusca = 0;
  const buscar = async (caja) => {
    const m = caja.dataset.ficha, t = $('[data-busca]', caja).value.trim(), n = ++nBusca, res = $('.po-ficha__res', caja);
    let l; try { l = await rpc('portal_buscar', { p_modulo: m, p_texto: t }); } catch (e) { if (n === nBusca) res.innerHTML = `<p>${esc(textoError(e))}</p>`; return; }
    if (n !== nBusca || !res.isConnected) return;
    const norma = (x) => sinTildes(x).replace(/\s+/g, ' ').trim(), igual = l.some((x) => norma(x.nombre) === norma(t));
    caja._l = l;
    res.innerHTML = l.map((x, i) => { const otro = x.ocupada_id && x.ocupada_id !== sel; return `<button type="button" data-i="${i}"${otro ? ' disabled' : ''}>${esc(x.nombre)}${otro ? `<small>Ya es de ${esc(x.ocupada)}</small>` : x.nit || x.telefono ? `<small>${esc([x.nit && 'NIT ' + x.nit, x.telefono].filter(Boolean).join(' · '))}</small>` : ''}</button>`; }).join('')
      + (t.length > 1 && !igual ? `<button type="button" class="po-ficha__nueva" data-crear="${esc(t)}">Crear «${esc(t)}» en ${esc(nombreMod(m))}</button>` : '') || '<p>Escriba el nombre para buscar o crear.</p>';
  };
  const elegir = (caja, e) => {
    elegidas[caja.dataset.ficha] = e; pintarFicha(caja);
    const f = $('#f-nuevo', ficha); if (!f) return;
    // Lo que ya se sabe de esa ficha no se vuelve a escribir
    if (!f.razon_social.value.trim()) f.razon_social.value = e.nombre;
    if (e.nit && !f.nit.value.trim() && /^[\d.\s]{5,16}(-\d)?$/.test(e.nit)) f.nit.value = e.nit;
  };
  const datosFicha = (m) => { const e = elegidas[m]; return e ? (e.ref ? { ref: e.ref } : { nuevo: e.nombre }) : null; };

  /* ---------- Ventana ---------- */
  const cab = (t, sub) => `<div class="ficha__cab"><div><h2>${t}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button type="button" class="ficha__x" data-cerrar-ficha aria-label="Cerrar">${ic('cerrar')}</button></div>`;
  const poner = (html, mover = true) => {
    ficha.innerHTML = `<div class="ficha__in">${html}</div>`; if (!AVISO.isConnected) ficha.appendChild(AVISO);
    $$('[data-ficha]', ficha).forEach(pintarFicha);
    if (!ficha.open) ficha.showModal(); if (mover) ficha.scrollTop = 0;
  };
  function cerrarFicha() { if (ficha.open) ficha.close(); }
  ficha.addEventListener('close', () => {
    // El segundo Escape o el «atrás» del celular cierran aunque se frene el aviso: se vuelve a abrir
    if ($('.po-clave', ficha)) return void ficha.showModal();
    document.body.appendChild(AVISO); sel = null; rv = null; pg = null; ficha.innerHTML = ''; });
  // Con la contraseña temporal en pantalla, Escape o un toque afuera no la pierden: hay que tocar «Listo»
  ficha.addEventListener('cancel', (e) => { if (e.target === ficha && ($('.po-clave', ficha) || $('[aria-busy="true"]', ficha))) e.preventDefault(); });

  const camposPersona = (nit) => `
      <label for="n-nombre">Nombre de la persona</label>
      <input id="n-nombre" name="nombre" class="campo" autocomplete="off" maxlength="80">
      <label for="n-usuario">Usuario para entrar</label>
      <div class="po-usuario"><input id="n-usuario" name="usuario" class="campo" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" placeholder="Su cédula"><button type="button" class="btn btn--claro" data-usar-nit="${esc(nit || '')}">Usar el NIT</button></div>
      <small class="nota">Es de cada persona. Use la cédula si van a entrar varias (dueño y contador); el NIT, si va a entrar una sola.</small>
      <label for="n-telefono">Celular <small class="opc">(opcional)</small></label>
      <input id="n-telefono" name="telefono" class="campo" type="tel" inputmode="tel" autocomplete="off" maxlength="20">`;
  const fichaNuevo = () => `${cab('Nuevo cliente', 'Al terminar le damos la contraseña temporal para entregársela.')}
    <form class="ficha__form" id="f-nuevo" novalidate>
      <span class="etq">¿A qué servicio pertenece?</span>
      <div class="po-modulos">${modulos.map((m) => `<div class="po-modulo${m.mio ? '' : ' po-modulo--ajeno'}"><label class="us-casilla"><input type="checkbox" name="modulo" value="${m.modulo}"${m.mio ? '' : ' disabled'}>${ic(m.modulo)}<span>${esc(m.nombre)}</span></label>
        ${m.mio ? cajaFicha(m.modulo, true) : '<small class="nota">Lo activa quien maneja ese módulo, o el administrador.</small>'}</div>`).join('')}</div>
      <label for="n-razon">Nombre o razón social</label>
      <input id="n-razon" name="razon_social" class="campo" autocomplete="off" maxlength="120">
      <label for="n-nit">NIT <small class="opc" data-nit-opc hidden>(si no lo tiene, queda pendiente)</small></label>
      <input id="n-nit" name="nit" class="campo" autocomplete="off" maxlength="20" placeholder="900123456-7">
      <label for="n-nota">Nota interna <small class="opc">(opcional; el cliente no la ve)</small></label>
      <input id="n-nota" name="nota" class="campo" autocomplete="off" maxlength="300">
      ${camposPersona('')}
      <p class="estado" role="alert"></p>
      <button type="submit" class="btn btn--rojo btn--bloque">Crear cliente</button>
    </form>`;

  const cuando = (t) => (t ? Z.cuando(t) : '');
  const estadoClave = (u) => (!u.temporal ? (u.ultimo_ingreso ? `Entró: ${cuando(u.ultimo_ingreso)}` : 'Ya puso su contraseña') : new Date(u.vence) < new Date() ? 'La contraseña temporal venció' : `Falta que entre y ponga su contraseña (vence ${cuando(u.vence)})`);
  const persona = (u, c) => `<div class="po-persona" data-persona="${u.id}">
      <div class="po-persona__c"><div><b>${esc(u.nombre)}</b><small>Usuario: ${esc(u.usuario)}${u.telefono ? ` · ${esc(u.telefono)}` : ''}<br>${esc(estadoClave(u))}</small></div>${estado(u.activo, 'Suspendida')}</div>
      ${c.activo ? `<div class="po-linea">${u.activo ? `<button type="button" class="btn btn--claro btn--chico" data-restablecer>${ic('llave')}Restablecer contraseña</button>` : ''}<button type="button" class="btn btn--claro btn--chico${u.activo ? ' us-btn-bloq' : ''}" data-persona-activa="${!u.activo}">${u.activo ? 'Suspender' : 'Reactivar'}</button></div>` : ''}
      <details><summary>Editar nombre y contacto</summary><form data-f="persona" novalidate><input name="nombre" class="campo" maxlength="80" value="${esc(u.nombre)}" aria-label="Nombre"><input name="telefono" class="campo" type="tel" maxlength="20" value="${esc(u.telefono)}" placeholder="Celular" aria-label="Celular"><input name="correo" class="campo" type="email" maxlength="120" value="${esc(u.correo)}" placeholder="Correo" aria-label="Correo"><button type="submit" class="btn btn--pet btn--chico">Guardar</button></form></details></div>`;
  const filaModulo = (c, m) => {
    const v = vinculo(c, m.modulo), si = !!v?.activo;
    if (!m.mio) return `<div class="po-modulo po-modulo--ajeno"><label class="us-casilla"><input type="checkbox" disabled${si ? ' checked' : ''}>${ic(m.modulo)}<span>${esc(m.nombre)}</span></label><small class="nota">Lo cambia quien maneja ese módulo, o el administrador.</small></div>`;
    return `<div class="po-modulo" data-modulo="${m.modulo}"><label class="us-casilla"><input type="checkbox" data-casilla${si ? ' checked' : ''}>${ic(m.modulo)}<span>${esc(m.nombre)}</span></label>
      ${si ? `<div class="po-ficha__sel" data-actual><span>${esc(v.ficha)}<small>Conectado por ${esc(v.confirmado_por)} · ${cuando(v.confirmado_en)}</small></span><button type="button" class="btn btn--claro btn--chico" data-cambiar>Cambiar</button></div>${'revisada' in v ? `<div class="po-ficha__sel"><span>${v.revisada ? 'El cliente ve sus precios y su deuda' : 'Cuenta sin revisar'}<small>${v.revisada ? 'Se actualiza sola con lo que se anota.' : 'Todavía no ve precios ni deuda.'}</small></span><button type="button" class="btn ${v.revisada ? 'btn--claro' : 'btn--pet'} btn--chico" data-revisar>${v.revisada ? 'Ver cuenta' : 'Revisar cuenta'}</button></div>` : ''}` : ''}
      <form data-f="modulo" class="po-ficha" novalidate hidden>${cajaFicha(m.modulo)}${m.modulo === 'entregas' && !c.nit ? '<input name="nit" class="campo" maxlength="20" placeholder="NIT (obligatorio para Servicios)" aria-label="NIT">' : ''}
        <div class="po-linea"><button type="submit" class="btn btn--pet btn--chico">Conectar</button><button type="button" class="btn btn--claro btn--chico" data-no>Cancelar</button></div></form></div>`;
  };
  const fichaCliente = (c) => `${cab(esc(c.razon_social), `${c.nit ? 'NIT ' + esc(c.nit) : 'NIT pendiente'} · ${estado(c.activo)}`)}
    ${c.activo ? '' : `<div class="alerta alerta--mal">Suspendido por ${esc(c.suspendido_por)} · ${cuando(c.suspendido_en)}${c.suspendido_motivo ? `<br>${esc(c.suspendido_motivo)}` : ''}</div>`}
    ${c.puede ? '' : '<div class="alerta alerta--info">Este cliente también tiene un módulo que usted no maneja. Usted puede activar o quitar los suyos; los datos, las personas y la suspensión los maneja el administrador.</div>'}
    <div class="ficha__bloque"><h3>${ic('portal')}Módulos</h3><div class="po-modulos">${modulos.map((m) => filaModulo(c, m)).join('')}</div></div>
    ${c.puede ? `
    <div class="ficha__bloque"><h3>${ic('usuarios')}Personas que entran</h3><div class="po-personas">${c.usuarios.map((u) => persona(u, c)).join('')}</div>
      ${c.activo ? `<details><summary class="enlace">Agregar otra persona</summary><form class="ficha__form" id="f-persona" novalidate>${camposPersona(c.nit)}<p class="estado" role="alert"></p><button type="submit" class="btn btn--rojo btn--bloque">Crear acceso</button></form></details>` : ''}</div>
    <form class="ficha__bloque ficha__form" id="f-datos" novalidate><h3>${ic('datos')}Datos</h3>
      <label for="d-razon">Nombre o razón social</label><input id="d-razon" name="razon_social" class="campo" maxlength="120" value="${esc(c.razon_social)}">
      <label for="d-nit">NIT${vinculo(c, 'entregas')?.activo ? '' : ' <small class="opc">(puede quedar pendiente)</small>'}</label><input id="d-nit" name="nit" class="campo" maxlength="20" value="${esc(c.nit || '')}" placeholder="900123456-7">
      <label for="d-tel">Teléfono</label><input id="d-tel" name="telefono" class="campo" type="tel" maxlength="20" value="${esc(c.telefono)}">
      <label for="d-correo">Correo</label><input id="d-correo" name="correo" class="campo" type="email" maxlength="120" value="${esc(c.correo)}">
      <label for="d-nota">Nota interna <small class="opc">(el cliente no la ve)</small></label><input id="d-nota" name="nota" class="campo" maxlength="300" value="${esc(c.nota)}">
      <p class="estado" role="alert"></p><button type="submit" class="btn btn--pet btn--chico">Guardar datos</button></form>
    <div class="ficha__bloque"><h3>${ic(c.activo ? 'candado' : 'abierto')}Acceso de la empresa</h3>
      <p class="nota">${c.activo ? 'Al suspender, ninguna persona de esta empresa puede entrar y se cierran las sesiones abiertas. No se borra nada.' : 'Al reactivar vuelven a entrar con su misma contraseña, menos las personas suspendidas aparte.'}</p>
      <button type="button" class="btn ${c.activo ? 'btn--claro us-btn-bloq' : 'btn--pet'} btn--chico" data-cliente-activo="${!c.activo}">${c.activo ? 'Suspender cliente' : 'Reactivar cliente'}</button></div>
    <details class="ficha__bloque" data-historial><summary class="enlace">Ver historial</summary><ul class="po-hist"><li>Cargando…</li></ul></details>` : ''}`;
  const abrir = (id, mover = true) => {
    const c = clientes.find((x) => x.id === id); if (id !== 'nuevo' && !c) return cerrarFicha();
    sel = id; rv = null; pg = null; Object.keys(elegidas).forEach((k) => delete elegidas[k]);
    poner(id === 'nuevo' ? fichaNuevo() : fichaCliente(c), mover);
    if (id === 'nuevo') { const uno = modulos.filter((m) => m.mio); if (uno.length === 1) { const x = $(`[name=modulo][value=${uno[0].modulo}]`, ficha); x.checked = true; x.dispatchEvent(new Event('change', { bubbles: true })); } }
  };

  /* ---------- Revisar la cuenta: se ve igual que la verá el cliente ---------- */
  let rv = null; // { c, m, ver, filas, d }
  const pintarRevision = (mover) => {
    const { c, m, ver, filas, d } = rv, r = d.resumen, sin = Number(r.sin_precio), ser = m === 'entregas';
    poner(`${cab(`Cuenta de ${esc(nombreMod(m))}`, `${esc(c.razon_social)} · registrado como ${esc(d.registrado_como)}`)}
      ${d.revisada ? `<div class="alerta alerta--ok">El cliente ve esta cuenta. La aprobó ${esc(d.revisada_por)} · ${cuando(d.revisada_en)}</div>` : '<div class="alerta alerta--info">Así la vería el cliente. Todavía no ve precios ni deuda.</div>'}
      ${PC.cifras(r)}
      ${sin ? `<div class="alerta">${Z.plural(sin, ser ? 'servicio' : 'viaje', ser ? 'servicios' : 'viajes')} sin precio: ${sin === 1 ? 'no suma' : 'no suman'} en lo que debe. El cliente verá «Precio por confirmar».</div>` : ''}
      ${Number(r.debe) > 0 ? `<div class="alerta">${d.ultimo_abono ? `Último ${ser ? 'abono' : 'pago'} anotado: ${PC.fecha(d.ultimo_abono)}.` : `No hay ningún ${ser ? 'abono' : 'pago'} anotado.`}${d.revisada ? '' : ` Si ya pagó algo más, anótelo en ${esc(nombreMod(m))} antes de mostrar la cuenta.`}</div>` : ''}
      <div class="po-cta">${PC.pestanas(m, ver)}<div data-lista>${PC.lista(m, ver, filas, d.hay_mas, false)}</div></div>
      <div class="po-cta__pie"><button type="button" class="btn ${d.revisada ? 'btn--claro us-btn-bloq' : 'btn--rojo'} btn--bloque" data-mostrar-cta="${!d.revisada}">${d.revisada ? 'Ocultar precios y deuda' : 'Mostrar precios y deuda al cliente'}</button>
      <button type="button" class="btn btn--claro btn--bloque" data-volver-ficha>Volver al cliente</button></div>`, mover);
  };
  const revisar = async (c, m, ver = 'debe', mas = false) => {
    const d = await rpc('portal_revisar', { p_cliente: c.id, p_modulo: m, p_ver: ver, p_saltar: mas ? rv.filas.length : 0 });
    if (sel !== c.id || !ficha.open) return; // cerró mientras cargaba
    const primera = !rv; rv = { c, m, ver, filas: mas ? [...rv.filas, ...d.filas] : d.filas, d }; pintarRevision(primera);
  };

  /* ---------- Pagos que reportan los clientes ----------
     Aprobar es lo que de verdad anota el pago en Servicios o en el Llenadero (supabase/103) */
  let pagos = [], resueltos = null, pg = null; // pg: el que está abierto
  const PO = $('#po-pagos');
  const pintarPagos = () => {
    PO.hidden = false;
    PO.innerHTML = `<h2>Pagos por revisar${pagos.length ? ` <span class="badge badge--co">${pagos.length}</span>` : ''}</h2>
      ${pagos.length ? `<div class="cta-l">${pagos.map((p) => `<button type="button" class="cta-f" data-pago="${p.id}"><span><b>${esc(p.cliente)}</b><small>${esc([nombreMod(p.modulo), PC.medio(p.medio), PC.fecha(p.fecha)].join(' · '))}</small></span><span class="cta-f__v"><b>${PC.plata(p.valor)}</b><span class="cta-f__ver">Revisar</span></span></button>`).join('')}</div>` : '<p class="nota">No hay pagos pendientes.</p>'}
      <button type="button" class="enlace" data-resueltos aria-expanded="${!!resueltos}">${resueltos ? 'Ocultar los resueltos' : 'Ver los resueltos'}</button>
      ${resueltos ? (resueltos.length ? `<div class="cta-l">${resueltos.map((p) => `<div class="cta-f"><span><b>${esc(p.cliente)}</b><small>${esc([nombreMod(p.modulo), PC.medio(p.medio), PC.fecha(p.fecha_aprobada || p.fecha), `Ref. ${p.referencia}`].join(' · '))}<br>${esc(p.resuelto_por)} · ${cuando(p.resuelto_en)}${p.motivo ? ` · ${esc(p.motivo)}` : ''}</small></span><span class="cta-f__v"><b>${PC.plata(p.valor_aprobado ?? p.valor)}</b>${PC.sello(p.estado)}</span></div>`).join('')}</div>` : '<p class="nota">Todavía no hay pagos resueltos.</p>') : ''}`;
  };
  const cargarPagos = async () => {
    try { pagos = await rpc('portal_pagos_lista', { p_resueltos: false }); if (resueltos) resueltos = await rpc('portal_pagos_lista', { p_resueltos: true }); pintarPagos(); }
    catch (e) { console.warn('[Portal] pagos', e?.message); if (!pagos.length) PO.hidden = true; }
  };
  PO.addEventListener('click', async (e) => {
    let b; if ((b = e.target.closest('[data-pago]'))) return abrirPago(pagos.find((p) => p.id === b.dataset.pago));
    if ((b = e.target.closest('[data-resueltos]'))) { if (resueltos) resueltos = null; else await conBoton(b, async () => { resueltos = await rpc('portal_pagos_lista', { p_resueltos: true }); }); pintarPagos(); }
  });
  const abrirPago = async (p) => {
    sel = null; rv = null; pg = p; const nom = esc(nombreMod(p.modulo));
    poner(`${cab(PC.plata(p.valor), `${esc(p.cliente)} · ${nom}`)}
      ${p.repetidos.length ? `<div class="alerta alerta--mal"><b>Mire si es un pago repetido:</b>${p.repetidos.map((x) => `<br>${esc(x.donde)}: ${PC.plata(x.valor)} del ${PC.fecha(x.fecha)}${x.misma_referencia ? ', con la misma referencia' : ''}`).join('')}</div>` : ''}
      <dl class="po-dl"><div><dt>Cómo pagó</dt><dd>${esc(PC.medio(p.medio))}</dd></div><div><dt>Referencia</dt><dd>${esc(p.referencia)}</dd></div><div><dt>Fecha del pago</dt><dd>${PC.fecha(p.fecha)}</dd></div><div><dt>Lo reportó</dt><dd>${esc(p.reporto)} · ${cuando(p.creado_en)}</dd></div><div><dt>Registrado como</dt><dd>${esc(p.ficha)}</dd></div><div><dt>Debe hoy</dt><dd>${PC.plata(p.debe)}</dd></div></dl>
      <div class="po-compr" data-compr><p class="nota" role="status">Cargando el comprobante…</p></div>
      <form class="ficha__form" id="f-aprobar" novalidate><p class="nota">Apruebe solo si la plata ya llegó al banco. Si el comprobante dice otra cosa, corrija aquí.</p>
        <label for="a-valor">Valor que llegó</label><input id="a-valor" name="valor" class="campo" inputmode="numeric" autocomplete="off" maxlength="16" value="${PC.plata(p.valor)}">
        <label for="a-fecha">Fecha del pago</label><input id="a-fecha" name="fecha" class="campo" type="date" max="${PC.hoy()}" value="${esc(p.fecha)}">
        <p class="estado" role="alert"></p><button type="submit" class="btn btn--rojo btn--bloque">Aprobar y anotar en ${nom}</button></form>
      <details class="po-rech"><summary class="enlace">Rechazar este pago</summary><form class="ficha__form" id="f-rechazar" novalidate><label for="r-motivo">Motivo <small class="opc">(el cliente lo lee)</small></label><input id="r-motivo" name="motivo" class="campo" autocomplete="off" maxlength="200" placeholder="La plata no ha llegado al banco"><p class="estado" role="alert"></p><button type="submit" class="btn btn--claro us-btn-bloq btn--bloque">Rechazar</button></form></details>`);
    let im = null; try { const { data, error } = await sb.storage.from('portal-comprobantes').createSignedUrl(p.foto, 300); if (error) throw error; im = new Image(); im.alt = 'Comprobante'; im.src = data.signedUrl; await im.decode(); } catch { im = null; }
    const c = pg === p && $('[data-compr]', ficha); if (!c) return;
    if (im) { const a = document.createElement('a'); a.href = im.src; a.target = '_blank'; a.rel = 'noopener'; a.append(im); c.replaceChildren(a); } else c.innerHTML = '<p class="alerta alerta--mal">No se pudo cargar el comprobante. Cierre y vuelva a abrir el pago.</p>';
  };
  const resolver = async (f, fd) => {
    const p = pg, si = f.id === 'f-aprobar', nom = nombreMod(p.modulo); let cuerpo;
    if (si) {
      const v = PC.leerPlata(fd.get('valor')), fe = fd.get('fecha'); if (!v) throw propio(TEXTOS.PAGO_VALOR); if (!fe || fe > PC.hoy()) throw propio(TEXTOS.PAGO_FECHA);
      const sobra = v - Number(p.debe);
      if (!(await preguntar(`¿Aprobar ${PC.plata(v)}?`, `Queda anotado a ${p.ficha} en ${nom}. ${sobra > 0 ? `Debe ${PC.plata(p.debe)}: los ${PC.plata(sobra)} que sobran quedan a su favor.` : `Pasa a deber ${PC.plata(-sobra)}.`}`, 'Aprobar'))) return;
      cuerpo = ['portal_aprobar_pago', { p_id: p.id, p_valor: v, p_fecha: fe }];
    } else {
      const m = String(fd.get('motivo')).trim(); if (m.length < 3) throw propio(TEXTOS.FALTA_MOTIVO); cuerpo = ['portal_rechazar_pago', { p_id: p.id, p_motivo: m }];
    }
    try { await rpc(...cuerpo); } catch (e) { if (/PAGO_YA_RESUELTO/.test(e.message)) cargarPagos(); throw e; }
    cerrarFicha(); avisar(si ? `Pago aprobado y anotado en ${nom}.` : 'Pago rechazado. El cliente ve el motivo.', 'ok'); await cargarPagos();
  };

  // La contraseña temporal: solo aquí y solo una vez
  const mostrarClave = (r, titulo) => {
    poner(`${cab(titulo, 'Entréguesela ahora: no se vuelve a mostrar.').replace('data-cerrar-ficha', 'data-cerrar-ficha hidden')}
      <div class="po-clave"><dl><div><dt>Usuario</dt><dd>${esc(r.usuario)}</dd></div><div><dt>Contraseña temporal</dt><dd>${esc(r.clave)}</dd></div></dl><button type="button" class="btn btn--pet" data-copiar>Copiar para WhatsApp</button></div>
      <p class="nota" style="margin:14px 0">Vence en 72 horas. Al entrar, ${esc(r.nombre)} tiene que poner su propia contraseña.</p>
      <button type="button" class="btn btn--claro btn--bloque" data-listo>Listo, ya la entregué</button>`);
    $('[data-copiar]', ficha).addEventListener('click', async (e) => {
      const t = `Hola, ${r.nombre.split(' ')[0]}. Ya puede entrar a su cuenta de cliente de Servisol:\n${PAGINA}\n\nUsuario: ${r.usuario}\nContraseña temporal: ${r.clave}\n\nVence en 72 horas. Al entrar le pedirá poner su propia contraseña. No la comparta.`;
      try { await navigator.clipboard.writeText(t); e.target.textContent = 'Copiado: péguelo en WhatsApp'; } catch { avisar('No se pudo copiar. Mantenga presionada la contraseña y cópiela.', 'mal'); }
    });
    $('[data-listo]', ficha).addEventListener('click', () => { const id = r.id || sel; clientes.some((c) => c.id === id) ? abrir(id) : (ficha.innerHTML = '', cerrarFicha()); });
  };

  /* ---------- Acciones ---------- */
  const conBoton = async (b, f) => { if (b.disabled) return; ocupado(b, true); try { await f(); } catch (e) { const g = b.closest('form'); if (g && $('.estado', g)) ponerEstado(g, textoError(e)); else avisar(textoError(e), 'mal'); } finally { ocupado(b, false); } };
  const leerPersona = (fd) => {
    const p = { nombre: String(fd.get('nombre')).trim(), usuario: normalUsuario(fd.get('usuario')), telefono: String(fd.get('telefono')).trim() };
    if (p.nombre.length < 3) throw propio('Escriba el nombre completo de la persona.');
    if (!/^[a-z0-9][a-z0-9._-]{3,39}$/.test(p.usuario)) throw propio('El usuario debe tener de 4 a 40 letras o números, sin espacios ni tildes.');
    return p;
  };
  const revisarNit = (v, obligatorio) => { const t = String(v || '').replace(/[\s.]/g, ''); if (!t && obligatorio) throw propio('Escriba el NIT: es obligatorio para Servicios.'); if (t && !/^\d{5,12}(-\d)?$/.test(t)) throw propio('El NIT no es válido. Ejemplo: 900123456-7.'); return t; };

  ficha.addEventListener('change', async (e) => {
    if (e.target.name === 'modulo') {
      const c = $(`[data-ficha="${e.target.value}"]`, ficha); c.hidden = !e.target.checked; if (e.target.checked && !elegidas[e.target.value]) buscar(c);
      const conEntregas = $('[name=modulo][value=entregas]', ficha)?.checked; $('[data-nit-opc]', ficha).hidden = conEntregas || !$$('[name=modulo]:checked', ficha).length;
      return;
    }
    if (!e.target.matches('[data-casilla]')) return;
    const caja = e.target.closest('[data-modulo]'), m = caja.dataset.modulo, c = clientes.find((x) => x.id === sel), v = vinculo(c, m);
    if (e.target.checked) { // se confirma la ficha antes de activar; si ya la tuvo, viene puesta
      if (v?.ref) elegidas[m] = { ref: v.ref, nombre: v.ficha };
      const f = $('form', caja); f.hidden = false; pintarFicha($('[data-ficha]', f)); if (!elegidas[m]) buscar($('[data-ficha]', f)); return;
    }
    if (!v?.activo) { $('form', caja).hidden = true; return; }
    if (activos(c).length < 2) { e.target.checked = true; return avisar(TEXTOS.MODULO_MINIMO, 'mal'); }
    if (!(await preguntar(`¿Quitar ${nombreMod(m)}?`, `${c.razon_social} deja de ver ${nombreMod(m)}. Sus personas y lo demás siguen igual, y lo puede volver a activar.`, 'Quitar'))) { e.target.checked = true; return; }
    try { await rpc('portal_guardar_modulo', { p_cliente: c.id, p_modulo: m, p_activo: false, p: {} }); avisar(`${nombreMod(m)} quitado.`, 'ok'); await cargar(); } catch (err) { e.target.checked = true; avisar(textoError(err), 'mal'); }
  });
  ficha.addEventListener('input', (e) => { if (e.target.matches('[data-busca]')) { clearTimeout(tBusca); const c = e.target.closest('.po-ficha'); tBusca = setTimeout(() => { if (e.target.isConnected) buscar(c); }, 250); } });
  ficha.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-busca]')) e.preventDefault(); });
  ficha.addEventListener('toggle', async (e) => {
    if (!e.target.matches?.('[data-historial]') || !e.target.open) return;
    const ul = $('ul', e.target);
    try { const h = await rpc('portal_historial', { p_cliente: sel }); ul.innerHTML = h.map((x) => `<li>${esc(x.accion[0].toUpperCase() + x.accion.slice(1))}${x.modulo ? `: ${esc(nombreMod(x.modulo))}` : ''}${x.persona ? ` · ${esc(x.persona)}` : ''}<small>${esc(x.quien)} · ${cuando(x.en)}${x.motivo ? ` · ${esc(x.motivo)}` : ''}</small></li>`).join(''); }
    catch (err) { ul.innerHTML = `<li>${esc(textoError(err))}</li>`; }
  }, true);

  ficha.addEventListener('click', async (e) => {
    const t = (s) => e.target.closest(s); let b;
    if (t('[data-cerrar-ficha]')) return cerrarFicha();
    if ((b = t('.po-ficha__res button'))) { const caja = b.closest('.po-ficha'), x = caja._l?.[b.dataset.i]; return elegir(caja, b.dataset.crear ? { nombre: b.dataset.crear } : { ref: x.ref, nombre: x.nombre, nit: x.nit }); }
    if ((b = t('[data-otra]'))) { const caja = b.closest('[data-ficha]'); delete elegidas[caja.dataset.ficha]; pintarFicha(caja); $('[data-busca]', caja).focus(); return buscar(caja); }
    if ((b = t('[data-cambiar]'))) { const f = $('form', b.closest('[data-modulo]')), caja = $('[data-ficha]', f); f.hidden = false; $('[data-busca]', caja)?.focus(); return buscar(caja); }
    if ((b = t('[data-no]'))) return abrir(sel, false);
    if ((b = t('[data-usar-nit]'))) { const nit = b.dataset.usarNit || $('#n-nit', ficha)?.value || ''; if (!nit.trim()) return avisar('Primero escriba el NIT.', 'mal'); $('#n-usuario', ficha).value = normalUsuario(nit); return; }
    const c = clientes.find((x) => x.id === sel), u = c?.usuarios?.find((x) => x.id === t('[data-persona]')?.dataset.persona);
    if ((b = t('[data-revisar]'))) return conBoton(b, () => revisar(c, b.closest('[data-modulo]').dataset.modulo));
    if (rv) {
      const { m, ver, d } = rv, cual = nombreMod(m);
      if (t('[data-volver-ficha]')) return abrir(sel);
      if ((b = t('[data-ver-cta]'))) return conBoton(b, () => revisar(c, m, b.dataset.verCta));
      if ((b = t('[data-mas]'))) return conBoton(b, () => revisar(c, m, ver, true));
      if ((b = t('[data-mostrar-cta]'))) {
        const si = b.dataset.mostrarCta === 'true';
        if (!(await (si ? preguntar('¿Mostrar esta cuenta al cliente?', `${c.razon_social} verá en ${cual} sus precios y abonos, y que debe ${PC.plata(d.resumen.debe)}. Lo nuevo que se anote también lo verá.`, 'Mostrar')
          : preguntar('¿Ocultar esta cuenta?', `${c.razon_social} deja de ver precios, deuda y abonos de ${cual}. Sigue viendo ${m === 'entregas' ? 'sus servicios' : 'sus viajes'}.`, 'Ocultar')))) return;
        return conBoton(b, async () => {
          try { await rpc('portal_mostrar_cuenta', { p_cliente: c.id, p_modulo: m, p_si: si, p_debe: d.resumen.debe }); }
          catch (err) { if (/CUENTA_CAMBIO/.test(err.message)) await revisar(c, m, ver).catch(() => {}); throw err; }
          avisar(si ? 'El cliente ya ve su cuenta.' : 'Cuenta oculta.', 'ok'); await cargar();
        });
      }
    }
    if ((b = t('[data-restablecer]'))) {
      if (!(await preguntar('¿Restablecer la contraseña?', `La contraseña de ${u.nombre} deja de servir y se cierra su sesión. Le daremos una temporal para entregarle.`, 'Restablecer'))) return;
      return conBoton(b, async () => { const r = await llamar({ accion: 'restablecer', usuario: u.id }); const id = sel; mostrarClave({ ...r, id }, 'Contraseña restablecida'); sel = null; await cargar(); sel = id; });
    }
    const cambiar = async (cuerpo, activo, hecho) => { const r = await llamar({ accion: 'estado', activo, ...cuerpo }); avisar(r.fallaron ? 'Quedó suspendido y sin acceso a los datos, pero faltó bloquear la cuenta. Reactive y vuelva a suspender para completarlo.' : hecho, r.fallaron ? 'mal' : 'ok'); await cargar(); };
    if ((b = t('[data-persona-activa]'))) {
      const si = b.dataset.personaActiva === 'true', r = si ? {} : await preguntar('¿Suspender a esta persona?', `${u.nombre} no podrá entrar y se cierra su sesión. Las demás personas de ${c.razon_social} siguen igual.`, 'Suspender', true);
      return r && conBoton(b, () => cambiar({ usuario: u.id, motivo: r.motivo }, si, si ? 'Persona reactivada.' : 'Persona suspendida.'));
    }
    if ((b = t('[data-cliente-activo]'))) {
      const si = b.dataset.clienteActivo === 'true', r = si ? {} : await preguntar('¿Suspender a este cliente?', `Nadie de ${c.razon_social} podrá entrar. No se borra nada y lo puede reactivar cuando quiera.`, 'Suspender', true);
      return r && conBoton(b, () => cambiar({ cliente: c.id, motivo: r.motivo }, si, si ? 'Cliente reactivado.' : 'Cliente suspendido.'));
    }
  });
  ficha.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, fd = new FormData(f), b = $('button[type=submit]', f); if ($('.estado', f)) ponerEstado(f, '');
    conBoton(b, async () => {
      if (pg && (f.id === 'f-aprobar' || f.id === 'f-rechazar')) return resolver(f, fd);
      if (f.id === 'f-nuevo') {
        const ms = fd.getAll('modulo'), mods = {};
        if (!ms.length) throw propio('Marque al menos un servicio: Servicios, Llenadero o los dos.');
        for (const m of ms) { mods[m] = datosFicha(m); if (!mods[m]) throw propio(`Busque y elija quién es en ${nombreMod(m)}.`); }
        const razon = String(fd.get('razon_social')).trim(); if (razon.length < 2) throw propio('Escriba el nombre o razón social.');
        const d = { accion: 'crear', razon_social: razon, nit: revisarNit(fd.get('nit'), ms.includes('entregas')), nota: fd.get('nota'), modulos: mods, persona: leerPersona(fd) };
        const r = await llamar(d); mostrarClave(r, `${esc(razon)} ya tiene acceso`); sel = null; await cargar(); return;
      }
      if (f.id === 'f-persona') { const id = sel, r = await llamar({ accion: 'crear_usuario', cliente: id, persona: leerPersona(fd) }); mostrarClave({ ...r, id }, 'Acceso creado'); sel = null; await cargar(); return; }
      if (f.id === 'f-datos') {
        const d = Object.fromEntries(fd), c = clientes.find((x) => x.id === sel); d.nit = revisarNit(d.nit, !!vinculo(c, 'entregas')?.activo); if (d.correo.trim() && !esCorreo(d.correo.trim())) throw propio('El correo no es válido.');
        await rpc('portal_guardar_cliente', { p_id: sel, p: d }); avisar('Datos guardados.', 'ok'); await cargar(); return;
      }
      if (f.dataset.f === 'persona') { const d = Object.fromEntries(fd); if (d.nombre.trim().length < 3) throw propio('Escriba el nombre completo.'); if (d.correo.trim() && !esCorreo(d.correo.trim())) throw propio('El correo no es válido.'); await rpc('portal_guardar_usuario', { p_id: f.closest('[data-persona]').dataset.persona, p: d }); avisar('Guardado.', 'ok'); await cargar(); return; }
      if (f.dataset.f === 'modulo') {
        const m = f.closest('[data-modulo]').dataset.modulo, d = datosFicha(m); if (!d) throw propio('Busque y elija la ficha primero.');
        if (f.nit) d.nit = revisarNit(f.nit.value, true);
        await rpc('portal_guardar_modulo', { p_cliente: sel, p_modulo: m, p_activo: true, p: d }); avisar(`${nombreMod(m)} conectado.`, 'ok'); await cargar();
      }
    });
  });

  $('#po-lista').addEventListener('click', (e) => { const f = e.target.closest('[data-id]'); if (f) abrir(f.dataset.id); });
  $('[data-nuevo]').addEventListener('click', () => { if (modulos.some((m) => m.mio)) abrir('nuevo'); else avisar('Todavía no maneja ningún módulo del portal. El administrador se lo asigna en Usuarios.', 'mal'); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && yo && !ficha.open && !$('#app').hidden) cargarPagos(); });
  $('#po-buscar').addEventListener('input', (e) => { filtro.texto = e.target.value; pintar(); });
  $('#po-filtros').addEventListener('click', (e) => { const b = e.target.closest('[data-filtro]'); if (b) { filtro.ver = b.dataset.filtro; pintar(); } });

  Z.sesion({ etiqueta: 'Portal', app: 'portal', salirA: 'index.html', puede: (p, jefe) => jefe,
    alEntrar: async (cliente, p) => {
      sb = cliente; yo = p;
      Z.barraAdmin(yo, 'portal', `<div class="adm__der">${window.SERVISOL_TEMA ? SERVISOL_TEMA.boton('tema-btn--barra') : ''}
        <button type="button" class="adm__av" id="av" aria-haspopup="true" aria-expanded="false" aria-label="Mi cuenta">${esc((yo.nombre.trim()[0] || '?').toUpperCase())}</button>
        <div class="adm__menu" id="cuenta-menu" hidden><b>${esc(yo.nombre)}</b><small>${yo.rol === 'admin' ? 'Administrador' : 'Gerente'}</small><button type="button" data-salir class="rojo">Cerrar sesión</button></div></div>`);
      Z.menuCuenta('.adm__der'); window.Firma?.iniciar(sb, yo); window.SERVISOL_TEMA?.aplicar(); mostrar('app'); await cargar(); await cargarPagos();
    } });
})();
