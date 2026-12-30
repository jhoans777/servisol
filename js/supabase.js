/* Servisol Group · conexión con Supabase.
   La clave "publishable" es pública por diseño: lo que protege los datos son las
   reglas RLS del archivo supabase/01-pagina-web.sql. NUNCA poner aquí la clave
   "secret" / service_role. */
window.SERVISOL_SUPA = {
  url: 'https://rzgrzjzkhzyhqsweiofa.supabase.co',
  clave: 'sb_publishable_U7m7PzyddaHfsOWK2pbeaQ_4n88-Qx5',
  dominioCuentas: 'personal.servisol.com', // la cédula se convierte en <cedula>@personal.servisol.com
};

/* Entrar. Las claves cortas de empleados y gerentes se guardan con un final fijo porque Supabase
   no acepta menos de 6 caracteres (igual en supabase/functions/usuarios/index.ts: FINAL_CORTA). */
window.SERVISOL_SUPA.entrar = async (sb, email, clave) => {
  if (clave.length >= 8) return sb.auth.signInWithPassword({ email, password: clave });
  const r = await sb.auth.signInWithPassword({ email, password: clave + '-Servisol#1' });
  // Por si es una clave corta puesta antes directamente en Supabase
  return r.error && /invalid/i.test(r.error.message) && clave.length >= 6 ? sb.auth.signInWithPassword({ email, password: clave }) : r;
};

/* Computador compartido: la sesión de un EMPLEADO dura solo mientras el navegador esté abierto y su contraseña no se ofrece para guardar.
   En el celular, y para gerentes y administradores, la sesión sigue como estaba. Lo usan js/zona.js y js/sesion.js. */
window.SERVISOL_SUPA.pc = (() => {
  const CLAVE = 'pc_empleado', VIVA = 'llen_viva';
  const es = () => !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) && matchMedia('(hover: hover) and (pointer: fine)').matches;
  // Otra pestaña con la sesión en uso contesta: abrir una segunda pestaña no saca a nadie
  const canal = 'BroadcastChannel' in window ? new BroadcastChannel('servisol-sesion') : null;
  let oir = null;
  canal?.addEventListener('message', (e) => { if (e.data === 'hay' && sessionStorage.getItem(VIVA)) canal.postMessage('si'); else if (e.data === 'si') oir?.(true); });
  const entro = (rol) => { sessionStorage.setItem(VIVA, '1'); if (rol === 'empleado' && es()) localStorage.setItem(CLAVE, '1'); else localStorage.removeItem(CLAVE); };
  // true: quedó de un empleado que ya cerró el navegador
  const vencida = async () => {
    if (localStorage.getItem(CLAVE) !== '1' || sessionStorage.getItem(VIVA)) return false;
    const otra = canal && await new Promise((ok) => { oir = ok; canal.postMessage('hay'); setTimeout(() => ok(false), 500); });
    if (otra) sessionStorage.setItem(VIVA, '1');
    return !otra;
  };
  // Borra la sesión de este equipo aunque no haya internet
  const olvidar = (sb) => (sb ? sb.auth.signOut({ scope: 'local' }).catch(() => {}) : Promise.resolve()).then(() => {
    Object.keys(localStorage).filter((k) => /^sb-.*-auth-token/.test(k) || k.startsWith('firma_')).forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(CLAVE); sessionStorage.removeItem(VIVA);
  });
  /* Al escribir una cédula en un computador, el campo de la contraseña se cambia por uno que el navegador no reconoce como contraseña
     (se ven puntos igual) y por eso no ofrece guardarla. Con un correo (administradores) queda el normal. */
  const cuidarClave = (idUsuario, idClave) => {
    const u = document.getElementById(idUsuario), normal = document.getElementById(idClave);
    if (!u || !normal || !es() || !CSS.supports('-webkit-text-security', 'disc')) return;
    const tapado = Object.assign(document.createElement('input'), { type: 'text', id: idClave, className: normal.className, autocomplete: 'off', spellcheck: false, required: true });
    tapado.setAttribute('autocapitalize', 'off'); tapado.setAttribute('autocorrect', 'off'); tapado.dataset.tapado = ''; tapado.style.webkitTextSecurity = 'disc';
    const auto = u.autocomplete;
    const revisar = () => {
      const ced = /^\d[\d.\s]*$/.test(u.value.trim()), va = ced ? tapado : normal, sale = ced ? normal : tapado;
      if (va.isConnected) return;
      va.value = sale.value; sale.value = ''; u.autocomplete = ced ? 'off' : auto; sale.replaceWith(va);
    };
    u.addEventListener('input', revisar); u.addEventListener('change', revisar);
  };
  // «Ver / Ocultar» de los campos de contraseña, también del tapado. Devuelve si quedó a la vista
  const ver = (i) => {
    if ('tapado' in i.dataset) { const si = i.style.webkitTextSecurity !== 'none'; i.style.webkitTextSecurity = si ? 'none' : 'disc'; return si; }
    const si = i.type === 'password'; i.type = si ? 'text' : 'password'; return si;
  };
  return { es, entro, vencida, olvidar, cuidarClave, ver };
})();

/* Convierte una fila de web.servicios al formato que usa la página. */
window.SERVISOL_MAPEAR = (s) => ({
  id: s.id, orden: s.orden, nombre: s.nombre, foto: s.foto, descripcion: s.descripcion,
  etiquetas: s.etiquetas || [], visible: s.visible,
  precioValor: s.precio_valor || '', precioUnidad: s.precio_unidad || '', mostrarPrecio: !!s.mostrar_precio,
  precio: s.mostrar_precio && s.precio_valor ? { valor: s.precio_valor, unidad: s.precio_unidad || '' } : null,
});

/* Carga el contenido de la página desde Supabase (esquema "web").
   Si falla o tarda más de 3 s, se usa lo que hay en js/datos.js.
   Solo corre en la página pública (la que carga js/datos.js); el llenadero no lo necesita. */
window.SERVISOL_CARGA = window.SERVISOL && (async () => {
  const base = { textos: {}, fotos: {}, ...window.SERVISOL };
  const { url, clave } = window.SERVISOL_SUPA;
  const pedir = (ruta) => fetch(`${url}/rest/v1/${ruta}`, {
    headers: { apikey: clave, Authorization: `Bearer ${clave}`, 'Accept-Profile': 'web' },
    signal: AbortSignal.timeout(3000),
  }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try {
    const [servicios, ajustes] = await Promise.all([
      pedir('servicios?select=*&order=orden.asc'),
      pedir('ajustes?select=clave,valor'),
    ]);
    if (!servicios.length) return base;
    const aj = Object.fromEntries(ajustes.map((a) => [a.clave, a.valor]));
    return {
      ...base,
      empresa: aj.empresa || base.empresa,
      whatsapp: aj.whatsapp || base.whatsapp,
      correos: aj.correos || base.correos,
      textos: aj.textos || {},
      fotos: aj.fotos || {},
      servicios: servicios.map(window.SERVISOL_MAPEAR),
      origen: 'supabase',
    };
  } catch {
    return base;
  }
})();
