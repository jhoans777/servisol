/* Servisol Group · Portal de clientes: lo que ve el cliente
   - Su sesión se guarda aparte de la del personal: entrar o salir aquí no cierra la de un empleado en el mismo equipo.
   - Quién es y qué módulos tiene lo dice el servidor según su sesión (web.portal_*, supabase/100). Desde aquí nunca
     se manda qué empresa es, y ocultar algo en pantalla no es lo que lo protege. */
(() => {
  'use strict';
  const CFG = window.SERVISOL_SUPA;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DOMINIO = 'clientes.servisol.com.co'; // igual en supabase/functions/portal/index.ts
  // "900.123.456-7" y "9001234567" son el mismo usuario
  const normalUsuario = (v) => { const t = String(v || '').trim().toLowerCase(); return /^[\d.\s-]+$/.test(t) ? t.replace(/\D/g, '') : t; };
  const IC = { entregas: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>', llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>', parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>' };
  const PRONTO = { entregas: 'Muy pronto verá aquí sus entregas, sus tiquetes y su cuenta.', llenadero: 'Muy pronto verá aquí sus viajes a crédito y su cuenta.' };
  const sb = window.supabase.createClient(CFG.url, CFG.clave, { db: { schema: 'web' }, auth: { storageKey: 'servisol-clientes', detectSessionInUrl: false } });

  const wa = (window.SERVISOL?.whatsapp || []).find((x) => x.id === 'servicios') || window.SERVISOL?.whatsapp?.[0];
  $$('.cl-wa').forEach((a) => { if (wa) a.href = `https://wa.me/${wa.numero}?text=${encodeURIComponent('Hola, necesito ayuda con mi cuenta de cliente en la página de Servisol.')}`; });

  const ver = (id) => ['cargando', 'entrar', 'clave', 'app'].forEach((x) => { $('#' + x).hidden = x !== id; });
  const estado = (f, t) => { $('.estado', f).textContent = t; };
  const ocupado = (b, si) => { b.disabled = si; si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'); };
  const SIN_RED = 'No hay conexión. Revise su internet e intente de nuevo.';
  const MOTIVOS = { NO_ES_CLIENTE: 'Esta cuenta no es de un cliente. Si trabaja en Servisol, entre desde la página principal.', PORTAL_SUSPENDIDO: 'Su acceso está suspendido. Comuníquese con Servisol.', CLAVE_VENCIDA: 'Su contraseña temporal venció. Pídale una nueva a Servisol.' };
  let usuario = '', temporal = '', datos = null, visto = 0, cual = 'todo'; // temporal: solo en memoria, para no pedirla dos veces

  const aEntrar = async (msg = '') => { datos = null; temporal = ''; await sb.auth.signOut({ scope: 'local' }).catch(() => {}); $('#cl-mods').innerHTML = ''; $('#en-clave').value = ''; estado($('#f-entrar'), msg); ver('entrar'); };
  // Pregunta al servidor quién es. Devuelve false si no pudo por la conexión
  const inicio = async () => {
    const { data, error } = await sb.rpc('portal_inicio');
    if (error) {
      const k = Object.keys(MOTIVOS).find((x) => error.message?.includes(x));
      if (k) { await aEntrar(MOTIVOS[k]); return true; }
      if (/JWT|expired|PGRST30/i.test(`${error.message} ${error.code}`)) { await aEntrar('Su sesión venció. Entre de nuevo.'); return true; }
      console.warn('[Clientes]', error.code || error.message); return false;
    }
    visto = Date.now();
    if (data.debe_cambiar) { aClave(true); return true; }
    const antes = JSON.stringify(datos); datos = data;
    if (antes !== JSON.stringify(data) || $('#app').hidden) pintar();
    return true;
  };

  /* ---------- Su cuenta: solo los módulos que tiene ---------- */
  const pintar = () => {
    const ms = datos.modulos; if (!ms.some((m) => m.modulo === cual)) cual = 'todo';
    $('#av').textContent = datos.nombre.trim()[0].toUpperCase(); $('#cu-nombre').textContent = datos.nombre; $('#cu-empresa').textContent = datos.empresa;
    $('#cl-hola').textContent = `Hola, ${datos.nombre.trim().split(/\s+/)[0]}`;
    $('#cl-emp').textContent = datos.empresa + (datos.nit ? ` · NIT ${datos.nit}` : '');
    const seg = $('#cl-seg'); seg.hidden = ms.length < 2;
    seg.innerHTML = ms.length < 2 ? '' : [{ modulo: 'todo', nombre: 'Todo' }, ...ms].map((m) => `<button type="button" data-cual="${m.modulo}" aria-pressed="${m.modulo === cual}">${esc(m.nombre)}</button>`).join('');
    $('#cl-mods').innerHTML = ms.map((m) => `<article class="cl-mod" data-mod="${m.modulo}"${cual === 'todo' || cual === m.modulo ? '' : ' hidden'}><h2><svg viewBox="0 0 24 24" aria-hidden="true">${IC[m.modulo] || ''}</svg>${esc(m.nombre)}</h2><p data-quien>Cargando…</p><p class="cl-prox">${PRONTO[m.modulo] || ''}</p></article>`).join('');
    ver('app');
    ms.forEach(async (m) => {
      const { data, error } = await sb.rpc('portal_modulo', { p_modulo: m.modulo }), p = $(`[data-mod="${m.modulo}"] [data-quien]`); if (!p) return;
      if (error && /MODULO_NO_ACTIVO|PORTAL_SUSPENDIDO/.test(error.message)) return void inicio();
      p.textContent = error ? 'No se pudo cargar. Actualice la página.' : `Registrado como ${data.registrado_como}`;
    });
  };
  $('#cl-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-cual]'); if (!b) return; cual = b.dataset.cual; $$('[data-cual]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $$('[data-mod]').forEach((x) => { x.hidden = cual !== 'todo' && x.dataset.mod !== cual; }); });
  // Al volver a la pestaña: si lo suspendieron o le cambiaron los módulos, se nota sin recargar
  document.addEventListener('visibilitychange', () => { if (!document.hidden && datos && !$('#app').hidden && Date.now() - visto > 60000) inicio(); });

  /* ---------- Entrar ---------- */
  $('#f-entrar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, b = $('button[type=submit]', f), clave = $('#en-clave').value; usuario = normalUsuario($('#en-usuario').value);
    if (!/^[a-z0-9][a-z0-9._-]{3,39}$/.test(usuario)) { estado(f, 'Escriba el usuario que le dio Servisol.'); return $('#en-usuario').focus(); }
    if (!clave) { estado(f, 'Escriba su contraseña.'); return $('#en-clave').focus(); }
    ocupado(b, true); estado(f, '');
    try {
      const { error } = await sb.auth.signInWithPassword({ email: `${usuario}@${DOMINIO}`, password: clave });
      if (error) return estado(f, /invalid/i.test(error.message) ? 'Usuario o contraseña incorrectos.' : /banned/i.test(error.message) ? MOTIVOS.PORTAL_SUSPENDIDO : /rate|many/i.test(error.message) ? 'Demasiados intentos. Espere unos minutos.' : SIN_RED);
      temporal = clave; const ok = await inicio(); if (datos) temporal = '';
      if (ok) $('#en-clave').value = ''; else { await aEntrar(SIN_RED); }
    } catch { estado(f, SIN_RED); } finally { ocupado(b, false); }
  });

  /* ---------- Contraseña ---------- */
  const aClave = (primera) => {
    const f = $('#f-clave'); f.reset(); estado(f, ''); f.dataset.primera = primera ? '1' : '';
    $('#cv-usuario').value = datos?.usuario || usuario;
    $('#cv-t').textContent = primera ? 'Ponga su contraseña' : 'Cambiar contraseña'; $('#cv-sub').textContent = primera ? 'La que le dieron es temporal. Desde ahora entra con la suya.' : 'Se cierra la sesión en los demás equipos.';
    $('#cv-actual-caja').hidden = !!(primera && temporal); $('#cv-actual-t').textContent = primera ? 'Contraseña temporal' : 'Contraseña actual'; $('#cv-volver').textContent = primera ? 'Salir' : '← Volver';
    ver('clave'); $(primera && temporal ? '#cv-nueva' : '#cv-actual').focus();
  };
  $('#cu-clave').addEventListener('click', () => { menu(false); aClave(false); });
  $('#cv-volver').addEventListener('click', () => ($('#f-clave').dataset.primera ? aEntrar() : ver('app')));
  $('#f-clave').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, b = $('button[type=submit]', f), nueva = $('#cv-nueva').value, actual = $('#cv-actual-caja').hidden ? temporal : $('#cv-actual').value;
    if (!actual) { estado(f, `Escriba su contraseña ${f.dataset.primera ? 'temporal' : 'actual'}.`); return $('#cv-actual').focus(); }
    if (nueva.length < 8) { estado(f, 'La contraseña nueva debe tener al menos 8 caracteres.'); return $('#cv-nueva').focus(); }
    if (nueva !== $('#cv-repetir').value) { estado(f, 'Las dos contraseñas no son iguales.'); return $('#cv-repetir').focus(); }
    ocupado(b, true); estado(f, '');
    try {
      const { data: s } = await sb.auth.getUser(); const correo = s?.user?.email;
      const { error } = await sb.functions.invoke('portal', { body: { accion: 'mi_clave', actual, nueva } });
      if (error) {
        let r = {}; try { r = await error.context.json(); } catch {}
        if (error.context?.status === 401) return void await aEntrar('Su sesión venció. Entre de nuevo.');
        if (error.context?.status === 403) return void await aEntrar(r.error);
        if (r.codigo === 'ACTUAL') { temporal = ''; $('#cv-actual-caja').hidden = false; }
        return estado(f, r.error || SIN_RED);
      }
      temporal = '';
      // El cambio cierra todas las sesiones: se entra otra vez con la nueva, sin que la escriba
      const { error: e2 } = await sb.auth.signInWithPassword({ email: correo || `${$('#cv-usuario').value}@${DOMINIO}`, password: nueva });
      f.reset();
      if (e2 || !(await inicio())) return void await aEntrar('Su contraseña quedó guardada. Entre con ella.');
    } catch { estado(f, SIN_RED); } finally { ocupado(b, false); }
  });

  /* ---------- Menú, ver contraseña y salir ---------- */
  const menu = (si) => { $('#cuenta-menu').hidden = !si; $('#av').setAttribute('aria-expanded', String(si)); };
  $('#av').addEventListener('click', (e) => { e.stopPropagation(); menu($('#cuenta-menu').hidden); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu(false); });
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('.cuenta')) menu(false);
    const b = e.target.closest('[data-ver]'); if (b) { const i = document.getElementById(b.dataset.ver), si = i.type === 'password'; i.type = si ? 'text' : 'password'; b.textContent = si ? 'Ocultar' : 'Ver'; }
    if (e.target.closest('[data-salir]')) { menu(false); await aEntrar(); }
  });

  (async () => {
    try {
      const { data } = await sb.auth.getSession();
      if (data.session) { usuario = (data.session.user.email || '').split('@')[0]; if (await inicio()) return; estado($('#f-entrar'), SIN_RED); }
    } catch (e) { console.warn('[Clientes]', e); estado($('#f-entrar'), SIN_RED); }
    ver('entrar');
  })();
})();
