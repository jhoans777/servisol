/* Servisol Group · Portal de clientes: lo que ve el cliente
   - Su sesión se guarda aparte de la del personal: entrar o salir aquí no cierra la de un empleado en el mismo equipo.
   - Quién es y qué módulos tiene lo dice el servidor según su sesión (web.portal_*, supabase/100). Los precios y la deuda no llegan hasta que Servisol
     revisa la cuenta (supabase/102). Desde aquí nunca se manda qué empresa es, y ocultar algo en pantalla no es lo que lo protege. */
(() => {
  'use strict';
  const CFG = window.SERVISOL_SUPA, PC = window.PortalCuenta; // js/portal/cuenta.js
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DOMINIO = 'clientes.servisol.com.co'; // igual en supabase/functions/portal/index.ts
  // "900.123.456-7" y "9001234567" son el mismo usuario
  const normalUsuario = (v) => { const t = String(v || '').trim().toLowerCase(); return /^[\d.\s-]+$/.test(t) ? t.replace(/\D/g, '') : t; };
  const IC = { entregas: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>', llenadero: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>', parqueadero: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>' };
  const sb = window.supabase.createClient(CFG.url, CFG.clave, { db: { schema: 'web' }, auth: { storageKey: 'servisol-clientes', detectSessionInUrl: false } });

  const wa = (window.SERVISOL?.whatsapp || []).find((x) => x.id === 'servicios') || window.SERVISOL?.whatsapp?.[0];
  $$('.cl-wa').forEach((a) => { if (wa) a.href = `https://wa.me/${wa.numero}?text=${encodeURIComponent('Hola, necesito ayuda con mi cuenta de cliente en la página de Servisol.')}`; });

  const ver = (id) => ['cargando', 'entrar', 'clave', 'app'].forEach((x) => { $('#' + x).hidden = x !== id; });
  const estado = (f, t) => { $('.estado', f).textContent = t; };
  const ocupado = (b, si) => { b.disabled = si; si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'); };
  const SIN_RED = 'No hay conexión. Revise su internet e intente de nuevo.';
  const MOTIVOS = { NO_ES_CLIENTE: 'Esta cuenta no es de un cliente. Si trabaja en Servisol, entre desde la página principal.', PORTAL_SUSPENDIDO: 'Su acceso está suspendido. Comuníquese con Servisol.', CLAVE_VENCIDA: 'Su contraseña temporal venció. Pídale una nueva a Servisol.' };
  let usuario = '', temporal = '', datos = null, visto = 0, cual = ''; // temporal: solo en memoria, para no pedirla dos veces

  const aEntrar = async (msg = '') => { datos = null; temporal = ''; cta = {}; total(); if (dlg.open) dlg.close(); dlg.innerHTML = ''; if (dp.open) dp.close(); await sb.auth.signOut({ scope: 'local' }).catch(() => {}); $('#cl-mods').innerHTML = ''; $('#en-clave').value = ''; estado($('#f-entrar'), msg); ver('entrar'); };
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
    if (antes !== JSON.stringify(data) || $('#app').hidden) pintar(); else Object.keys(cta).forEach((m) => { if (cta[m].filas.length <= 30) traer(m); }); // si ya iba más abajo, no se le mueve la lista
    return true;
  };

  /* ---------- Su cuenta: con un solo módulo se abre directo; con dos o más, escoge cuál ver ---------- */
  let cta = {}; // módulo → { ver, filas, d (lo último que dijo el servidor), n (cuál pedido vale) }
  const pintar = () => {
    const ms = datos.modulos; if (!ms.some((m) => m.modulo === cual)) cual = ms[0]?.modulo;
    $('#av').textContent = datos.nombre.trim()[0].toUpperCase(); $('#cu-nombre').textContent = datos.nombre; $('#cu-empresa').textContent = datos.empresa;
    $('#cl-hola').textContent = `Hola, ${datos.nombre.trim().split(/\s+/)[0]}`;
    $('#cl-emp').textContent = datos.empresa + (datos.nit ? ` · NIT ${datos.nit}` : '');
    const seg = $('#cl-seg'); seg.hidden = ms.length < 2;
    seg.innerHTML = ms.length < 2 ? '' : ms.map((m) => `<button type="button" data-cual="${m.modulo}" aria-pressed="${m.modulo === cual}">${esc(m.nombre)}</button>`).join('');
    $('#cl-mods').innerHTML = ms.map((m) => `<article class="cl-mod" data-mod="${m.modulo}"${cual === m.modulo ? '' : ' hidden'}><h2><svg viewBox="0 0 24 24" aria-hidden="true">${IC[m.modulo] || ''}</svg>${esc(m.nombre)}</h2><div data-cta><p class="cl-prox" role="status">Cargando…</p></div></article>`).join('');
    cta = Object.fromEntries(ms.map((m) => [m.modulo, { ver: 'todo', filas: [], pagos: [], d: null, n: 0 }]));
    total(); ver('app'); ms.forEach((m) => traer(m.modulo));
  };
  const caja = (m) => $(`[data-mod="${m}"] [data-cta]`);
  // El total de todo sale solo si las dos cuentas ya están revisadas: a medias sería una cifra falsa
  const total = () => {
    const l = Object.values(cta), si = l.length > 1 && l.every((c) => c.d?.revisada), p = $('#cl-total');
    p.hidden = !si; p.innerHTML = si ? `<span>En total debe</span><b>${PC.plata(l.reduce((t, c) => t + Number(c.d.resumen.debe), 0))}</b>` : '';
  };
  const dibujar = (m) => {
    const c = cta[m], d = c.d;
    caja(m).innerHTML = `<p class="cl-prox">Registrado como ${esc(d.registrado_como)}</p>
      ${d.revisada ? PC.cifras(d.resumen) + (Number(d.resumen.sin_precio) > 0 ? '<div class="alerta">Lo que dice «Precio por confirmar» todavía no suma en lo que debe.</div>' : '') + `<button type="button" class="btn btn--rojo btn--bloque" data-reportar>Reportar un pago</button><div data-pagos>${reportados(c.pagos)}</div>` + PC.pestanas(m, c.ver)
        : '<div class="alerta alerta--info">Estamos revisando su cuenta. Cuando esté lista, aquí verá los precios, lo que debe y sus abonos.</div>'}
      <div data-lista>${PC.lista(m, c.ver, c.filas, d.hay_mas, true)}</div>`;
  };
  // Lo que está en revisión y lo resuelto hace poco
  const reportados = (l) => (l.length ? `<h3 class="cl-h3">Pagos que reportó</h3><div class="cta-l">${l.map((p) => `<div class="cta-f"><span><b>${PC.plata(p.valor_aprobado ?? p.valor)}</b><small>${esc([PC.fecha(p.fecha_aprobada || p.fecha), PC.medio(p.medio), `Ref. ${p.referencia}`].join(' · '))}${p.valor_aprobado && p.valor_aprobado !== p.valor ? `<br>Usted reportó ${PC.plata(p.valor)}` : ''}${p.motivo ? `<br>Motivo: ${esc(p.motivo)}` : ''}</small></span><span class="cta-f__v">${PC.sello(p.estado)}${p.estado === 'revision' ? `<button type="button" class="cl-enlace cl-cancelar" data-cancelar="${esc(p.id)}">Cancelar</button>` : ''}</span></div>`).join('')}</div>` : '');
  const traerPagos = async (m) => {
    const c = cta[m], { data, error } = await sb.rpc('portal_mis_pagos', { p_modulo: m }); if (error || cta[m] !== c) return;
    c.pagos = data; const x = $('[data-pagos]', caja(m)); if (x) x.innerHTML = reportados(data);
  };
  const traer = async (m, mas = false) => {
    const c = cta[m], n = ++c.n, b = mas && $('[data-mas]', caja(m)); if (b) ocupado(b, true);
    const { data, error } = await sb.rpc('portal_cuenta', { p_modulo: m, p_ver: c.ver, p_saltar: mas ? c.filas.length : 0 });
    if (cta[m] !== c || c.n !== n) return; // salió, o ya pidió otra cosa
    if (error) {
      if (/EN_REVISION/.test(error.message)) { c.ver = 'todo'; return traer(m); } // la ocultaron mientras miraba
      if (/MODULO_NO_ACTIVO|PORTAL_SUSPENDIDO|NO_ES_CLIENTE|CLAVE|JWT|PGRST30/.test(`${error.message} ${error.code}`)) return void inicio();
      console.warn('[Clientes]', error.code || error.message);
      if (b) { ocupado(b, false); b.textContent = 'No se pudo cargar. Tocar para intentar de nuevo'; return; }
      caja(m).innerHTML = `<p class="cl-prox" role="alert">${SIN_RED}</p><button type="button" class="btn btn--claro btn--chico" data-otra-vez>Intentar de nuevo</button>`; return;
    }
    const antes = c.filas.length; c.d = data; c.filas = mas ? [...c.filas, ...data.filas] : data.filas;
    dibujar(m); total(); if (!mas && data.revisada) traerPagos(m);
    if (mas) $$('.cta-f', caja(m))[antes]?.focus?.();
  };
  $('#cl-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-cual]'); if (!b) return; cual = b.dataset.cual; $$('[data-cual]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $$('[data-mod]').forEach((x) => { x.hidden = x.dataset.mod !== cual; }); });
  $('#cl-mods').addEventListener('click', (e) => {
    const m = e.target.closest('[data-mod]')?.dataset.mod; let b; if (!m) return;
    if ((b = e.target.closest('[data-ver-cta]'))) { const v = b.dataset.verCta; cta[m].ver = v; $$('[data-ver-cta]', caja(m)).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('[data-lista]', caja(m)).innerHTML = '<p class="vacio" role="status">Cargando…</p>'; return void traer(m).then(() => cta[m] && $(`[data-ver-cta="${v}"]`, caja(m))?.focus()); }
    if (e.target.closest('[data-mas]')) return void traer(m, true);
    if (e.target.closest('[data-otra-vez]')) return void traer(m);
    if (e.target.closest('[data-reportar]')) return abrirPago(m);
    if ((b = e.target.closest('[data-cancelar]'))) return void cancelarPago(m, b);
    if ((b = e.target.closest('[data-servicio]'))) abrirServicio(cta.entregas.filas.find((x) => x.id === b.dataset.servicio));
  });

  /* ---------- Un servicio: detalle, foto y tiquete ---------- */
  const dlg = $('#dlg-serv');
  const enlace = async (ruta) => { const { data, error } = await sb.storage.from('rem-evidencias').createSignedUrl(ruta, 120); if (error) throw error; return data.signedUrl; };
  const pedirTiquete = async (id) => { const { data, error } = await sb.rpc('portal_tiquete', { p_id: id }); if (error) throw error; return data; };
  const abrirServicio = async (x) => {
    const e = PC.estado(x), f = (a, b) => (b ? `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>` : '');
    dlg.dataset.id = x.id;
    dlg.innerHTML = `<div class="dlg__caja"><h2 id="sv-t">${esc(PC.titulo('entregas', x))}</h2>${e ? `<div><span class="badge badge--${e[1]}">${esc(e[0])}</span></div>` : ''}
      <dl class="cl-dl">${f('Fecha', PC.fecha(x.fecha))}${f('Qué recibió', PC.cosas(x))}${f('Ciudad', x.ciudad)}${f('Vehículo', PC.placa(x.placa))}${x.valor != null ? f('Valor', PC.plata(x.valor)) : ''}${Number(x.saldo) > 0 ? f('Falta por pagar', PC.plata(x.saldo)) : ''}${Number(x.saldo) > 0 ? f('Vence', PC.fecha(x.vence)) : ''}</dl>
      ${x.foto ? '<div class="cl-foto" data-foto><p role="status">Cargando la foto…</p></div>' : ''}
      <p class="estado" role="alert"></p>
      <button type="button" class="btn btn--pet btn--bloque" data-tiquete>Descargar tiquete</button>
      <button type="button" class="btn btn--claro btn--bloque" data-cerrar>Cerrar</button></div>`;
    dlg.showModal();
    if (!x.foto) return;
    let img; try { const r = await pedirTiquete(x.id); img = new Image(); img.alt = 'Foto de la entrega'; img.src = await enlace(r.foto_url); await img.decode(); } catch { img = null; }
    const c = dlg.dataset.id === x.id && $('[data-foto]', dlg); if (c) img ? c.replaceChildren(img) : (c.innerHTML = '<p>No se pudo cargar la foto.</p>');
  };
  // Lo del tiquete pesa: se carga solo cuando lo piden
  let piezas = null;
  const cargarTiquete = () => (piezas = piezas || (async () => { for (const s of ['js/empresa.js', 'js/qr.js', 'js/tiquete-termico.js', 'js/remisiones/tiquete.js']) await new Promise((ok, mal) => { const e = document.createElement('script'); e.src = s; e.onload = ok; e.onerror = () => { e.remove(); mal(new Error('network')); }; document.head.append(e); }); })().catch((e) => { piezas = null; throw e; }));
  const comoDatos = async (ruta) => { const b = await (await fetch(await enlace(ruta))).blob(); return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(b); }); };
  dlg.addEventListener('click', async (e) => {
    if (e.target === dlg || e.target.closest('[data-cerrar]')) return dlg.close();
    const b = e.target.closest('[data-tiquete]'); if (!b) return;
    ocupado(b, true); estado(dlg, '');
    try {
      const [r] = await Promise.all([pedirTiquete(dlg.dataset.id), cargarTiquete()]);
      const a = await window.RemTiquete.hacer(r, { ajustes: r.ajustes, firma: r.firma_url ? await comoDatos(r.firma_url).catch(() => null) : null });
      const l = document.createElement('a'); l.href = URL.createObjectURL(a); l.download = a.name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(l.href), 60000);
    } catch (x) { console.warn('[Clientes] tiquete', x?.code || x?.message); estado(dlg, 'No se pudo descargar. Revise su internet e intente de nuevo.'); } finally { ocupado(b, false); }
  });
  /* ---------- Reportar un pago: no baja la deuda hasta que Servisol lo aprueba ---------- */
  const dp = $('#dlg-pago'), AV = $('#aviso'); let tAv = 0, pago = null; // pago: { m, id, foto, subida }
  const avisar = (txt) => { AV.textContent = txt; AV.className = 'aviso aviso--ok'; AV.hidden = false; clearTimeout(tAv); tAv = setTimeout(() => { AV.hidden = true; }, 5000); };
  const PAGO = { PAGO_VALOR: 'Escriba el valor en pesos, sin centavos. Ejemplo: 250.000.', PAGO_FECHA: 'Revise la fecha: no puede ser de mañana en adelante ni de hace más de 6 meses.', PAGO_MEDIO: 'Escoja cómo pagó.', PAGO_REFERENCIA: 'Escriba el número de referencia que sale en el comprobante.', PAGO_FOTO: 'La foto no alcanzó a subir. Intente de nuevo.',
    PAGO_YA_REPORTADO: 'Ese pago ya lo reportó: mírelo en «Pagos que reportó».', PAGO_MUCHOS: 'Ya tiene 10 pagos en revisión. Espere a que Servisol los revise.', EN_REVISION: 'Servisol está revisando su cuenta. Intente más tarde.', PAGO_YA_RESUELTO: 'Servisol ya revisó ese pago.' };
  const textoPago = (e) => PAGO[Object.keys(PAGO).find((k) => (e?.message || '').includes(k))] || (e?.code === 'SUBIDA' ? 'No se pudo subir la foto. Si ya envió muchas hoy, intente mañana.' : SIN_RED);
  const achicar = async (archivo) => {
    const url = URL.createObjectURL(archivo);
    try {
      const im = new Image(); im.src = url; await im.decode();
      const e = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * e)); c.height = Math.max(1, Math.round(im.naturalHeight * e));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      return await new Promise((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error('foto'))), 'image/jpeg', 0.8));
    } finally { URL.revokeObjectURL(url); }
  };
  const abrirPago = (m) => {
    pago = { m, id: crypto.randomUUID(), foto: null, subida: false }; const hoy = PC.hoy();
    dp.innerHTML = `<form class="dlg__caja" novalidate><h2 id="pg-t">Reportar un pago</h2><p>De ${esc(datos.modulos.find((x) => x.modulo === m)?.nombre)}. Su deuda baja cuando Servisol confirme que la plata llegó.</p>
      <label for="pg-valor">Valor que pagó</label><input id="pg-valor" name="valor" class="campo campo--grande" inputmode="numeric" autocomplete="off" maxlength="16" placeholder="$ 0">
      <label for="pg-fecha">Fecha del pago</label><input id="pg-fecha" name="fecha" class="campo campo--grande" type="date" max="${hoy}" value="${hoy}">
      <label for="pg-medio">¿Cómo pagó?</label><select id="pg-medio" name="medio" class="campo campo--grande"><option value="">Escoja…</option><option value="transferencia">Transferencia</option><option value="consignacion">Consignación</option><option value="nequi">Nequi</option></select>
      <label for="pg-ref">Número de referencia</label><input id="pg-ref" name="referencia" class="campo campo--grande" autocomplete="off" maxlength="60">
      <span class="etq">Comprobante</span><input id="pg-foto" type="file" accept="image/*" hidden><img class="cl-mini" id="pg-mini" alt="Su comprobante" hidden><button type="button" class="btn btn--claro btn--bloque" data-foto-pago>Adjuntar foto o captura</button>
      <p class="estado" role="alert"></p>
      <button type="submit" class="btn btn--rojo btn--bloque">Enviar para revisión</button><button type="button" class="btn btn--claro btn--bloque" data-cerrar>Cancelar</button></form>`;
    dp.showModal();
  };
  dp.addEventListener('cancel', (e) => { if ($('[aria-busy="true"]', dp)) e.preventDefault(); });
  dp.addEventListener('close', () => { const i = $('#pg-mini', dp); if (i?.src) URL.revokeObjectURL(i.src); dp.innerHTML = ''; pago = null; });
  dp.addEventListener('click', (e) => { if (e.target.closest('[data-cerrar]')) dp.close(); if (e.target.closest('[data-foto-pago]')) $('#pg-foto').click(); });
  dp.addEventListener('input', (e) => { if (e.target.id === 'pg-valor') { const n = e.target.value.replace(/\D/g, '').slice(0, 10); if (!/[,-]/.test(e.target.value)) e.target.value = n ? PC.plata(n) : ''; } });
  dp.addEventListener('change', async (e) => {
    if (e.target.id !== 'pg-foto' || !e.target.files[0]) return;
    const p = pago, b = $('[data-foto-pago]', dp); ocupado(b, true); estado(dp, '');
    try { const f = await achicar(e.target.files[0]); if (pago !== p) return; Object.assign(p, { foto: f, id: crypto.randomUUID(), subida: false }); const i = $('#pg-mini'); if (i.src) URL.revokeObjectURL(i.src); i.src = URL.createObjectURL(f); i.hidden = false; b.textContent = 'Cambiar foto'; } // otra foto, otro envío
    catch { if (pago === p) estado(dp, 'Esa imagen no se pudo leer. Tome una foto o una captura de pantalla.'); } finally { ocupado(b, false); if (e.target.isConnected) e.target.value = ''; }
  });
  dp.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, b = $('button[type=submit]', f), p = pago, d = Object.fromEntries(new FormData(f)), valor = PC.leerPlata(d.valor), mal = (k, c) => { estado(f, PAGO[k] || k); $(c, f).focus(); };
    if (!valor) return mal('PAGO_VALOR', '#pg-valor'); if (!d.fecha || d.fecha > PC.hoy()) return mal('PAGO_FECHA', '#pg-fecha'); if (!d.medio) return mal('PAGO_MEDIO', '#pg-medio'); if (d.referencia.trim().length < 2) return mal('PAGO_REFERENCIA', '#pg-ref');
    if (!p.foto) return mal('Adjunte la foto o la captura del comprobante.', '[data-foto-pago]');
    ocupado(b, true); estado(f, '');
    try {
      if (!p.subida) {
        const { data: s } = await sb.auth.getSession(); if (!s.session) return void await aEntrar('Su sesión venció. Entre de nuevo.');
        const { error } = await sb.storage.from('portal-comprobantes').upload(`${s.session.user.id}/${p.id}.jpg`, p.foto, { contentType: 'image/jpeg' });
        if (error && !/exists|duplicate/i.test(error.message)) throw Object.assign(new Error(error.message), { code: /policy|security|unauthorized/i.test(error.message) ? 'SUBIDA' : '' });
        p.subida = true;
      }
      const { error } = await sb.rpc('portal_reportar_pago', { p_id: p.id, p_modulo: p.m, p: { valor: String(valor), fecha: d.fecha, medio: d.medio, referencia: d.referencia.trim() } });
      if (error) { if (/PORTAL_SUSPENDIDO|MODULO_NO_ACTIVO/.test(error.message)) { dp.close(); return void inicio(); } throw error; }
      if (pago === p) dp.close(); avisar('Pago enviado. Servisol lo va a revisar.'); if (cta[p.m]) traerPagos(p.m);
    } catch (x) { console.warn('[Clientes] pago', x?.code || x?.message); if (pago === p) estado(f, textoPago(x)); } finally { ocupado(b, false); }
  });
  const cancelarPago = async (m, b) => {
    if (b.dataset.seguro !== '1') { b.dataset.seguro = '1'; b.textContent = 'Tocar otra vez para cancelar'; setTimeout(() => { if (b.isConnected) { b.dataset.seguro = ''; b.textContent = 'Cancelar'; } }, 4000); return; }
    ocupado(b, true); const { error } = await sb.rpc('portal_cancelar_pago', { p_id: b.dataset.cancelar });
    if (error) { ocupado(b, false); avisar(textoPago(error)); AV.className = 'aviso aviso--mal'; } else avisar('Reporte cancelado.');
    if (cta[m]) traer(m);
  };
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
