/* Servisol Group · Zona de trabajo: lo que comparten Llenadero, Parqueadero, Remisiones, Nómina, Servi 10 y Usuarios.
   - Entrar (cédula o correo), mantener la sesión, revisar el permiso y cerrar sesión.
   - Barra del administrador, menú de la cuenta, pestañas, avisos, ventana de formularios.
   - Utilidades: escapar texto, números y plata, fechas en hora de Colombia, íconos.
   Va después de js/supabase.js y antes de la app de cada página. */
window.Zona = (() => {
  'use strict';
  const CFG = window.SERVISOL_SUPA;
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
  const hoyLargo = () => { const h = new Date().toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' }); return h.charAt(0).toUpperCase() + h.slice(1); };

  /* ---------- Íconos: los de la barra; cada app agrega los suyos con iconos({...}) ---------- */
  const IC = {
    inicio: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    remisiones: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    nomina: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    servi10: '<path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h14M8 7h4v4H8zM15 9h1.5A1.5 1.5 0 0 1 18 10.5V16a1.5 1.5 0 0 0 3 0V8l-3-3"/>',
    usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    portal: '<circle cx="8" cy="8" r="3.5"/><path d="M2 20a6 6 0 0 1 12 0M14 5h7v9h-4l-2.5 2.5V14"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  };
  const iconos = (propios = {}) => { const T = { ...IC, ...propios }; return (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${T[n] || ''}</svg>`; };
  const ic = iconos();

  /* ---------- Avisos y pantallas ---------- */
  let tAviso = 0;
  const avisar = (txt, tipo = '') => {
    const a = $('#aviso'); a.hidden = false; a.className = 'aviso' + (tipo ? ' aviso--' + tipo : ''); a.textContent = txt;
    a.style.animation = 'none'; void a.offsetWidth; a.style.animation = '';
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, tipo === 'mal' ? 6000 : 3200);
  };
  const ocupado = (b, si) => { if (si) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); b.disabled = si; };
  const mostrar = (id) => ['cargando', 'entrar', 'sinpermiso', 'app'].forEach((x) => { $('#' + x).hidden = x !== id; });
  const ponerEstado = (f, t, ok = false) => { const e = $('.estado', f); e.textContent = t; e.classList.toggle('ok', ok); };
  // "Ver / Ocultar" en los campos de contraseña
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ver]'); if (!b) return;
    b.textContent = CFG.pc.ver(document.getElementById(b.dataset.ver)) ? 'Ocultar' : 'Ver';
  });

  /* ---------- Conexión ---------- */
  const cargarScript = (src, glob) => new Promise((ok, mal) => {
    if (window[glob]) return ok(window[glob]);
    const s = document.createElement('script'); s.src = src;
    s.onload = () => ok(window[glob]); s.onerror = () => mal(new Error('sin conexión'));
    document.head.appendChild(s);
  });
  const cliente = async () => (await cargarScript(LIB, 'supabase')).createClient(CFG.url, CFG.clave, { db: { schema: 'web' } });
  const sinInstalar = (e) => ['PGRST202', 'PGRST205', '42P01'].includes(e?.code);
  // Llama una función del servidor. Con `espera` (ms) se rinde si el servidor no contesta.
  const rpc = async (sb, nombre, datos, espera = 0) => {
    if (!navigator.onLine) throw new Error('network');
    const pide = sb.rpc(nombre, datos);
    const { data, error } = await (espera ? Promise.race([pide, new Promise((_, mal) => setTimeout(() => mal(new Error('timeout')), espera))]) : pide);
    if (error) throw error;
    return data;
  };
  // Convierte el error del servidor en un mensaje para el empleado (lista: CODIGO → texto)
  const errores = (lista, { etiqueta, instalar, sinRed = 'No hay conexión. Intente de nuevo cuando vuelva la señal.' }) => (e) => {
    const m = String(e?.message || e || '');
    const k = Object.keys(lista).find((x) => m.includes(x));
    if (k) return lista[k];
    if (!navigator.onLine || /fetch|network|load failed|timeout|abort/i.test(m)) return sinRed;
    if (sinInstalar(e)) return instalar;
    console.warn(`[${etiqueta}]`, e);
    return 'No se pudo guardar. Intente de nuevo.';
  };

  /* ---------- Entrar y salir ----------
     o.etiqueta   nombre para los mensajes de la consola
     o.app        puesto que da acceso ('parqueadero', …)
     o.puede      (perfil, jefe, tiene) → ¿entra? Por defecto: jefe o tiene el puesto
     o.cache      prefijo en este equipo ('parq_'): guarda el perfil para entrar sin señal y se borra al salir
     o.alEntrar   (sb, perfil, jefe) → arranca la app
     o.sinSenal   true: sin internet entra con la última cuenta de este equipo aunque la sesión se haya vencido (pide o.cache)
     o.antesDeSalir  → false para no cerrar la sesión
     o.alSalir    se llama después de cerrar la sesión (borrar lo guardado)
     o.salirA     página a la que va al salir (si no, recarga) */
  const sesion = (o) => {
    let sb = null;
    const form = $('#form-entrar');
    const borrar = () => { if (o.cache) Object.keys(localStorage).filter((k) => k.startsWith(o.cache)).forEach((k) => localStorage.removeItem(k)); Object.keys(localStorage).filter((k) => k.startsWith('firma_')).forEach((k) => localStorage.removeItem(k)); }; // la firma (js/firma.js) no se queda en el aparato
    const conSesion = async (user) => {
      let p = null;
      const k = (o.cache || 'zona_') + 'perfil_' + user.id;
      try {
        const { data, error } = await sb.from('perfiles').select('id, nombre, rol, apps, activo').eq('id', user.id).maybeSingle();
        if (error) throw error;
        p = data;
        if (p) localStorage.setItem(k, JSON.stringify(p));
      } catch { try { p = JSON.parse(localStorage.getItem(k)); } catch { p = null; } } // sin señal: el último perfil conocido
      if (!p || !p.activo) {
        await sb.auth.signOut().catch(() => {});
        borrar(); mostrar('entrar');
        ponerEstado(form, !p ? 'Su cuenta todavía no tiene acceso. Hable con el administrador.' : 'Su cuenta está bloqueada. Hable con el administrador.');
        return;
      }
      const tiene = (p.apps || []).includes(o.app), jefe = p.rol === 'admin' || (p.rol === 'gerente' && tiene);
      if (!(o.puede ? o.puede(p, jefe, tiene) : jefe || tiene)) { mostrar('sinpermiso'); return; }
      CFG.pc.entro(p.rol);
      await o.alEntrar(sb, p, jefe);
    };
    // Solo con o.sinSenal. No da ningún permiso en el servidor: deja ver y guardar en el celular lo de la última cuenta.
    const entrarSinSenal = async () => {
      try {
        if (localStorage.getItem('llen_recordar') === '0' && !sessionStorage.getItem('llen_viva')) return false;
        const s = JSON.parse(localStorage.getItem(`sb-${new URL(CFG.url).hostname.split('.')[0]}-auth-token`));
        const p = s?.user?.id && JSON.parse(localStorage.getItem(o.cache + 'perfil_' + s.user.id));
        const tiene = !!p && (p.apps || []).includes(o.app), jefe = !!p && (p.rol === 'admin' || (p.rol === 'gerente' && tiene));
        if (!p?.activo || !(jefe || tiene)) return false;
        await o.alEntrar(sb, p, jefe); return true;
      } catch (e) { console.warn(`[${o.etiqueta}] Sin señal:`, e); return false; }
    };
    $('#en-usuario').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#en-clave').focus(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', form);
      const u = $('#en-usuario').value.trim(), pass = $('#en-clave').value, ced = u.replace(/[\s.]/g, '');
      const correo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u);
      let email = correo ? u.toLowerCase() : /^\d{5,12}$/.test(ced) ? `${ced}@${CFG.dominioCuentas}` : '';
      if (!email) { ponerEstado(form, 'Escriba su número de cédula (solo números).'); $('#en-usuario').focus(); return; }
      if (!pass) { ponerEstado(form, 'Escriba su contraseña.'); $('#en-clave').focus(); return; }
      ocupado(btn, true); ponerEstado(form, '');
      try {
        sb = sb || await cliente();
        // Si escribió una cédula, puede ser la de un administrador: entonces entra con su correo real
        if (!correo) { try { const { data: ca } = await sb.rpc('correo_de_cedula_admin', { p_cedula: ced }); if (ca) email = ca; } catch {} }
        const { data, error } = await CFG.entrar(sb, email, pass);
        if (error) {
          ponerEstado(form, /invalid/i.test(error.message) ? (correo ? 'Correo o contraseña incorrectos.' : 'Cédula o contraseña incorrectas.')
            : /banned/i.test(error.message) ? 'Su cuenta está bloqueada. Hable con el administrador.' : 'No se pudo ingresar. Intente de nuevo.');
          return;
        }
        // La misma sesión en todas las apps: "mantener la sesión" vale para todas
        const rec = $('#en-recordar'); if (rec) localStorage.setItem('llen_recordar', rec.checked ? '1' : '0');
        sessionStorage.setItem('llen_viva', '1');
        $('#en-clave').value = '';
        await conSesion(data.user);
      } catch { ponerEstado(form, 'No hay conexión con el servidor. Revise su internet e intente de nuevo.'); }
      finally { ocupado(btn, false); }
    });
    document.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-salir]')) return;
      if (o.antesDeSalir && !(await o.antesDeSalir())) return;
      try { await sb?.auth.signOut(); } catch {}
      await CFG.pc.olvidar(sb); // también si no hubo internet: en este equipo no queda abierta
      borrar(); o.alSalir?.();
      if (o.salirA) location.href = o.salirA; else location.reload();
    });
    CFG.pc.cuidarClave('en-usuario', 'en-clave');
    const marca = $('#en-recordar')?.closest('label')?.querySelector('span');
    if (marca && CFG.pc.es()) marca.textContent = 'Mantener la sesión en este computador (a los empleados no se les guarda)';
    // Arranque: si ya había sesión, entra derecho
    (async () => {
      try {
        sb = await cliente();
        if (await CFG.pc.vencida()) { await CFG.pc.olvidar(sb); borrar(); mostrar('entrar'); $('#en-usuario').focus(); return; }
        // Sin "mantener la sesión": dura solo mientras el navegador esté abierto
        if (localStorage.getItem('llen_recordar') === '0' && !sessionStorage.getItem('llen_viva')) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
        if (o.sinSenal && !navigator.onLine && await entrarSinSenal()) return;
        const pide = sb.auth.getSession();
        const { data } = await (o.sinSenal ? Promise.race([pide, new Promise((ok) => setTimeout(() => ok({ data: {}, lento: true }), 8000))]) : pide);
        // Hay barras de señal pero no internet: la sesión no se pudo renovar, y sigue guardada en el equipo
        if (o.sinSenal && !data.session && await entrarSinSenal()) return;
        if (data.session) { sessionStorage.setItem('llen_viva', '1'); return await conSesion(data.session.user); }
      } catch (err) { console.warn(`[${o.etiqueta}] Sin conexión al iniciar:`, err); }
      mostrar('entrar');
      $('#en-usuario').focus();
    })();
  };

  /* ---------- Barra superior ---------- */
  const APPS = [['llenadero', 'Llenadero'], ['parqueadero', 'Parqueadero'], ['remisiones', 'Servicios'], ['nomina', 'Nómina'], ['servi10', 'Servi 10'], ['portal', 'Clientes']];
  // Barra oscura del administrador y los gerentes. `actual`: la app de esta página. `der`: lo que va a la derecha.
  const barraAdmin = (yo, actual, der = '') => {
    const admin = yo.rol === 'admin', tiene = (a) => admin || a === actual || (yo.apps || []).includes(a);
    const tab = (href, i, t, a) => `<a class="adm__tab" href="${href}"${a === actual ? ' aria-current="page"' : ''}>${ic(i)}<span>${t}</span></a>`;
    document.documentElement.setAttribute('data-admin', '');
    const adm = $('#adm'); adm.hidden = false; window.Barra?.soltar();
    adm.innerHTML = `
      <img class="adm__logo" src="img/logo-servisol-nav.png" alt="Servisol" width="1120" height="450">
      <div class="adm__tabs">
        ${tab('index.html#inicio', 'inicio', admin ? 'Inicio' : 'Mis puestos')}
        ${admin ? tab('index.html', 'web', 'Página web') : ''}
        ${APPS.filter(([a]) => tiene(a)).map(([a, t]) => tab(a + '.html', a, t, a)).join('')}
        ${tab('usuarios.html', 'usuarios', 'Usuarios', 'usuarios')}
      </div>${der}`;
    window.Barra?.armar(adm); // en celular: nombres debajo de los íconos y «Más» (js/barra.js)
  };
  // Inicial, nombre y nivel en el botón de la cuenta
  const cuenta = (yo, rol) => {
    $('#av').textContent = (yo.nombre.trim()[0] || '?').toUpperCase();
    $('#cuenta-nombre').textContent = yo.nombre;
    $('#cuenta-rol').textContent = rol;
  };
  // Abre y cierra el menú de la cuenta. `dentro`: lo que no lo cierra al tocarlo.
  const menuCuenta = (dentro = '.cuenta') => {
    const menu = $('#cuenta-menu'), av = $('#av');
    const cerrar = () => { menu.hidden = true; av.setAttribute('aria-expanded', 'false'); };
    av.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; av.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', (e) => { if (!e.target.closest(dentro)) cerrar(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrar(); });
    return cerrar;
  };
  // Pestañas de abajo (celular) y de arriba (computador)
  const pestanas = (lista, icono = ic) => {
    const b = lista.map(([id, n]) => `<button type="button" data-tab="${id}">${icono(id)}<span>${n}</span></button>`).join('');
    $('#tabs').innerHTML = b; $('#pestanas-arriba').innerHTML = b;
  };

  /* ---------- Ventana de formularios (#dlg) ----------
     abrir(html, enviar, chica): `enviar` guarda; si falla, la ventana sigue abierta con lo escrito.
     Si devuelve false, tampoco se cierra. */
  const ventana = (textoError) => {
    const dlg = $('#dlg');
    let turno = 0;
    dlg.addEventListener('cancel', (e) => { if ($('[aria-busy="true"]', dlg)) e.preventDefault(); }); // no cerrar a mitad de guardar
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-cerrar]')) return dlg.close();
      const b = e.target.closest('[data-medio]');
      if (b) $$('[data-medio]', dlg).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
    const abrir = (htmlCaja, enviar, chica = false) => {
      dlg.className = 'dlg' + (chica ? ' dlg--chico' : '');
      dlg.innerHTML = `<form class="dlg__caja" novalidate>${htmlCaja}</form>`;
      const f = $('form', dlg), mio = ++turno;
      if (!dlg.open) dlg.showModal();
      const vigente = () => dlg.open && mio === turno;
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const b = $('button[type=submit]', f), est = $('.estado', f), cancelar = $('[data-cerrar]', f);
        if (!b || b.disabled) return;
        ocupado(b, true); if (cancelar) cancelar.disabled = true; est.textContent = '';
        try {
          const r = await enviar(f);
          if (r !== false && vigente()) dlg.close();
        } catch (err) {
          if (vigente()) est.textContent = textoError(err); else avisar(textoError(err), 'mal');
        } finally { ocupado(b, false); if (cancelar) cancelar.disabled = false; }
      });
      return { f, vigente };
    };
    const pie = (si, no = 'Cancelar') => `<p class="estado" role="alert"></p>
    <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>${no}</button><button type="submit" class="btn btn--rojo">${si}</button></div>`;
    return { dlg, abrir, pie };
  };

  // Inicio, Servi 10, Nómina, Usuarios y Clientes no trabajan sin señal: si alguien los abre así, sale un aviso con «Reintentar» (sw-internet.js)
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw-internet.js', { scope: './' }).catch(() => {});

  return { $, $$, esc, soloNum, num, plata, TZ, hoyStr, hora, cuando, plural, sinTildes, hoyLargo,
    iconos, ic, avisar, ocupado, mostrar, ponerEstado, cargarScript, cliente, sinInstalar, rpc, errores,
    sesion, barraAdmin, cuenta, menuCuenta, pestanas, ventana };
})();
