/* Servisol Group · Llenadero: foto de las ventas por transferencia y lista de las que faltan (supabase/108).
   - En Despacho, al escoger «Transferencia», se puede tomar o elegir la foto. Si no la ponen, la venta se guarda igual y queda «Falta la foto».
   - La foto sube después de la venta. Sin señal espera en la memoria de esta página: si la cierran, se pone después desde la lista.
   - boton(d) deja el sitio en cualquier lista de ventas y pide el estado al servidor una sola vez para todas.
   - Lo que falta: el gerente y el administrador lo ven en Reportes; el empleado ve lo suyo en Turno. */
window.LlenFotos = (() => {
  'use strict';
  const { $, $$, esc, plata, plural, rpc } = window.Zona, F = window.LlenSoporte, FRESCO = 60000;
  let ctx = null, campo = null; // ctx: { sb, avisar, jefe, enCola, turno }
  const sabidas = new Map(), pedir = new Set(), espera = new Map(); // espera: id de la venta → foto por subir
  let turnoPedir = 0, faltan = null, drive = null, subiendo = false, listaEn = 0, abierta = false;
  const esTransf = (d) => d.modo === 'Contado' && d.medio === 'Transferencia' && !d.entrega;

  /* ---------- El campo en Despacho ---------- */
  const montar = () => {
    const c = $('#venta-foto'), t = { id: null, foto: null }; campo = t;
    c.innerHTML = F.campo('Foto del comprobante', 'Si no la tiene ahora, guarde la venta y póngala después.');
    // Si guardan mientras se prepara la foto, igual va con esa venta y no con la siguiente
    F.activar(c.firstElementChild, (b) => { if (t.id) poner(t.id, b); else t.foto = b; });
  };
  const mostrar = (si) => { $('#venta-foto').hidden = !si; };
  // Al guardar la venta. Devuelve true si iba con foto
  const tomar = (d) => {
    const t = campo, va = esTransf(d); montar();
    if (!va) return false;
    if (t.foto) { espera.set(d.id, t.foto); return true; }
    t.id = d.id; return false;
  };
  const poner = (id, b) => { espera.set(id, b); refrescar(id); subir(); };
  const subir = async () => {
    if (subiendo || !navigator.onLine || !espera.size) return;
    subiendo = true;
    try {
      for (const [id, b] of [...espera]) {
        if (ctx.enCola(id)) continue; // primero la venta
        try { await F.poner('venta', id, b); if (espera.get(id) === b) { espera.delete(id); refrescar(id); } }
        catch (e) {
          if (e.message === 'network' || !/^[A-Z_]+$/.test(e.message)) break; // sin señal: se intenta otra vez
          espera.delete(id); refrescar(id); ctx.avisar(`La venta quedó guardada, pero la foto no. ${F.mensaje(e)}`, 'mal');
        }
      }
    } finally { subiendo = false; }
  };

  /* ---------- El botón de cada venta ---------- */
  const dentro = (id) => {
    if (espera.has(id)) return '<span class="foto-b foto-b--solo" role="status">Foto por subir</span>';
    const x = sabidas.get(id); if (!x || !x.id) return '';
    if (!x.soporte) return x.puede && x.cuenta ? F.boton('venta', id, '') : x.cuenta ? '<span class="foto-b foto-b--falta foto-b--solo">Falta la foto</span>' : x.puede ? F.boton('venta', id, '', true) : '';
    return x.ver || /^drive:/.test(x.soporte) ? F.boton('venta', id, x.soporte) : '<span class="foto-b foto-b--solo">Tiene foto</span>';
  };
  const refrescar = (id) => $$('[data-foto-venta]').forEach((s) => { if (s.dataset.fotoVenta === id) s.innerHTML = dentro(id); });
  const traer = async () => {
    turnoPedir = 0; const ids = [...pedir]; pedir.clear(); if (!ids.length || !navigator.onLine) return;
    for (let i = 0; i < ids.length; i += 500) {
      const parte = ids.slice(i, i + 500), en = Date.now(); let r = null;
      try { r = await rpc(ctx.sb(), 'llen_fotos_ventas', { p_ids: parte }, 20000); } catch (e) { console.warn('[Llenadero] fotos:', e?.message); }
      for (const id of parte) {
        if (sabidas.get(id)?.en > en) continue; // la foto se puso mientras el servidor contestaba
        const x = r?.find((y) => y.id === id); sabidas.set(id, x ? { ...x, en } : { ...sabidas.get(id), en }); refrescar(id); }
    }
  };
  const boton = (d) => {
    if (!esTransf(d)) return '';
    const x = sabidas.get(d.id);
    if (!d.pend && (!x || Date.now() - x.en > FRESCO)) { pedir.add(d.id); turnoPedir = turnoPedir || setTimeout(traer, 60); }
    return `<span data-foto-venta="${esc(d.id)}">${dentro(d.id)}</span>`;
  };

  /* ---------- Lo que falta ---------- */
  const claves = () => new Set((faltan || []).map((x) => `${x.tipo}:${x.id}`));
  const pintar = () => {
    const c = $(ctx.jefe() ? '#rep-fotos' : '#t-fotos'); if (!c) return;
    // El empleado ya ve lo del turno abierto en la lista de despachos
    const l = (faltan || []).filter((x) => ctx.jefe() || x.turno !== ctx.turno()), mal = ctx.jefe() && window.ServisolDrive.problema(drive);
    const fila = (x) => `<div class="fila"><div class="fila__d"><b>${esc(x.empresa)}${x.placa ? ` · ${esc(x.placa)}` : ''}</b><small>${esc(window.LlenCuenta.fecha(x.fecha))} · ${esc(x.quien)}</small></div><div class="fila__v"><b>${plata(x.valor)}</b></div><div class="fila__acc">${F.boton(x.tipo, x.id, '')}</div></div>`;
    const h = `${mal ? `<div class="alerta" role="status">${esc(mal)}${ctx.admin() ? ' <a class="enlace" href="drive.html">Revisar</a>' : ' Avísele al administrador.'}</div>` : ''}${l.length ? `<details class="tarjeta fotos-f"${abierta ? ' open' : ''}><summary>${l.length === 1 ? 'Falta 1 foto de comprobante' : `Faltan ${l.length === 300 ? 'más de 300' : l.length} fotos de comprobantes`}</summary><div class="lista">${l.map(fila).join('')}</div></details>` : ''}`;
    if (c.dataset.h !== h) { c.innerHTML = h; c.dataset.h = h; }
  };
  const cargar = async (ya = false) => {
    if (!navigator.onLine || (!ya && Date.now() - listaEn < 20000)) return pintar();
    listaEn = Date.now();
    try {
      const [r, d] = await Promise.all([rpc(ctx.sb(), 'llen_fotos_faltan', {}, 20000), ctx.jefe() ? window.ServisolDrive.mirar(ctx.sb()) : null]);
      faltan = r; drive = d; F.faltantes(claves()); pintar();
    } catch (e) { console.warn('[Llenadero] fotos que faltan:', e?.message); }
  };

  const iniciar = (c) => {
    ctx = c; montar();
    document.addEventListener('toggle', (e) => { if (e.target.matches?.('.fotos-f')) abierta = e.target.open; }, true);
    document.addEventListener('soporte-puesto', (e) => {
      const { tipo, id, ruta } = e.detail;
      if (tipo === 'venta') { sabidas.set(id, { puede: true, cuenta: true, ...sabidas.get(id), id, soporte: ruta, ver: true, en: Date.now() }); refrescar(id); }
      if (faltan) { faltan = faltan.filter((x) => x.tipo !== tipo || String(x.id) !== id); F.faltantes(claves()); pintar(); }
    });
    window.addEventListener('online', subir); setInterval(subir, 30000);
    window.addEventListener('beforeunload', (e) => { if (espera.size) e.preventDefault(); });
    if (ctx.jefe()) cargar(true);
  };
  return { iniciar, mostrar, tomar, subir, boton, cargar, pendientes: () => espera.size };
})();
