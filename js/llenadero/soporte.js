/* Servisol Group · Llenadero: la foto del comprobante de una consignación, de un pago de empresa, de un saldo a favor (supabase/76)
   o de una venta por transferencia (supabase/108, con js/llenadero/fotos.js).
   - La ruta puede empezar por «portal:» (la mandó el cliente) o por «drive:» (ya quedó solo en Google Drive).
   - La foto se achica en el celular antes de subirla y queda en la carpeta privada llen-comprobantes de Supabase.
   - Primero se guarda la consignación o el pago y después la foto: si la señal falla, queda «Falta la foto» y se sube luego.
   - boton() pone «Ver foto» o «Falta la foto»; el toque lo atiende este archivo en cualquier pantalla y, al guardar, avisa con el
     evento 'soporte-puesto' { tipo, id, ruta }. */
window.LlenSoporte = (() => {
  'use strict';
  const { $, $$, esc, ocupado, rpc } = window.Zona, BALDE = 'llen-comprobantes';
  const CAM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  const IMG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 8"/></svg>';
  let ctx = null; // { sb, avisar }
  const ERR = { FOTO_NO_LEIDA: 'No se pudo leer esa imagen. Tome la foto otra vez o elija otra.', FOTO_NO_VALIDA: 'No se pudo usar esa foto. Tómela otra vez.',
    FOTO_YA_ESTA: 'Esa foto ya fue revisada: solo un administrador la cambia.', SIN_PERMISO: 'No tiene permiso para poner esta foto.', NO_EXISTE: 'Ese registro ya no existe.',
    FOTO_EN_DRIVE: 'Esa foto ya está guardada en Google Drive y no se cambia.', NO_ES_TRANSFERENCIA: 'Esa venta ya no es por transferencia.' };
  const mensaje = window.Zona.errores(ERR, { etiqueta: 'Llenadero', instalar: 'Falta instalar en Supabase el archivo 108.', sinRed: 'No hay señal: la foto no subió. Intente de nuevo.' });

  // Lado mayor 1400 px, en JPG (igual que en el Parqueadero)
  const reducir = async (file) => {
    if (file.type && !/^image\//.test(file.type)) throw new Error('FOTO_NO_LEIDA');
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      img = await new Promise((ok, mal) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); mal(new Error('FOTO_NO_LEIDA')); }; i.src = u; });
    }
    const w = img.width, h = img.height; if (!w || !h) throw new Error('FOTO_NO_LEIDA');
    const k = Math.min(1, 1400 / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    img.close?.();
    const sacar = (tipo, q) => new Promise((ok) => c.toBlob(ok, tipo, q));
    for (const q of [0.78, 0.6, 0.45]) {
      const b = await sacar('image/jpeg', q);
      if (b && b.size <= 2.8 * 1024 * 1024) return b;
    }
    throw new Error('FOTO_NO_LEIDA');
  };

  /* ---------- El campo para tomar o elegir la foto ---------- */
  const campo = (titulo, ayuda = '') => `<div class="foto-c" data-foto-c><span class="etq">${titulo}</span>${ayuda ? `<small class="cap-pista">${ayuda}</small>` : ''}<img data-foto-ver alt="Vista previa del comprobante" hidden><p class="foto-c__m" data-foto-m role="status" hidden></p>
      <div class="foto-c__b"><label class="btn btn--claro btn--chico foto-c__cam">${CAM}<span data-foto-l1>Tomar foto</span><input type="file" accept="image/*" capture="environment" data-foto-in></label>
      <label class="btn btn--claro btn--chico">${IMG}<span>Elegir imagen</span><input type="file" accept="image/*" data-foto-in></label></div></div>`;
  // cont: donde está el campo. al(blob): la foto ya achicada
  const activar = (cont, al) => {
    let url = null;
    cont.addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-foto-in]'); if (!inp?.files?.[0]) return;
      const file = inp.files[0], msg = $('[data-foto-m]', cont);
      inp.value = ''; msg.hidden = false; msg.textContent = 'Preparando la foto…';
      try {
        const b = await reducir(file);
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(b);
        const im = $('[data-foto-ver]', cont); im.src = url; im.hidden = false; msg.textContent = 'Foto lista.'; $('[data-foto-l1]', cont).textContent = 'Tomar otra';
        al(b);
      } catch (err) { msg.textContent = mensaje(err); }
    });
    cont.closest('dialog')?.addEventListener('close', () => { if (url) URL.revokeObjectURL(url); }, { once: true });
  };

  /* ---------- Subir y dejarla puesta. tipo: 'consignacion' | 'pago' | 'anticipo' | 'venta' ---------- */
  const poner = async (tipo, id, blob) => {
    if (!navigator.onLine) throw new Error('network');
    const ruta = `${{ consignacion: 'consignaciones', venta: 'ventas' }[tipo] || 'pagos'}/${id}-${Date.now().toString(36)}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const { error } = await ctx.sb().storage.from(BALDE).upload(ruta, blob, { contentType: blob.type, upsert: false });
    if (error) { const t = `${error.message || ''} ${error.statusCode || ''}`; throw new Error(/row-level|unauthorized|403/i.test(t) ? 'SIN_PERMISO' : /bucket/i.test(t) ? 'FOTO_NO_VALIDA' : 'network'); }
    await rpc(ctx.sb(), 'llen_poner_soporte', { p_tipo: tipo, p_id: String(id), p_ruta: ruta }, 25000);
    document.dispatchEvent(new CustomEvent('soporte-puesto', { detail: { tipo, id: String(id), ruta } }));
    return ruta;
  };
  const donde = (ruta) => { const p = /^portal:/.test(ruta), b = ctx.sb().storage.from(p ? 'portal-comprobantes' : BALDE); return [b, p ? ruta.slice(7) : ruta]; };
  const bajar = async (ruta) => {
    const [b, r] = donde(ruta), { data, error } = await b.download(r);
    if (error) throw error;
    return data;
  };

  // opcional: no se marca como faltante, salvo que el servidor la cuente (faltantes: 'pago:5')
  let faltan = new Set();
  const boton = (tipo, id, ruta, opc = false) => {
    if (/^drive:/.test(ruta || '')) return `<span class="foto-b foto-b--solo" title="${esc(ruta.slice(6))}">${IMG}<span>En Drive</span></span>`;
    const opcional = opc && !faltan.has(`${tipo}:${id}`);
    return `<button type="button" class="foto-b${ruta ? '' : opcional ? ' foto-b--opc' : ' foto-b--falta'}" data-soporte="${tipo}" data-id="${esc(id)}" data-ruta="${esc(ruta || '')}"${opc ? ' data-opcional' : ''}>${ruta ? IMG : CAM}<span>${ruta ? 'Ver foto' : opcional ? 'Poner foto' : 'Falta la foto'}</span></button>`;
  };
  const faltantes = (s) => { faltan = s; $$('[data-soporte][data-opcional]').forEach((b) => { if (!b.dataset.ruta) b.outerHTML = boton(b.dataset.soporte, b.dataset.id, '', true); }); };

  /* ---------- Ventana: ver la foto y ponerla o cambiarla ---------- */
  const abrir = async ({ soporte: tipo, id, ruta }) => {
    let d = $('#dlg-foto');
    if (!d) { d = document.createElement('dialog'); d.id = 'dlg-foto'; d.className = 'dlg dlg--chico'; d.setAttribute('aria-labelledby', 'df-t'); document.body.append(d); d.addEventListener('cancel', (e) => { if ($('[aria-busy="true"]', d)) e.preventDefault(); }); }
    let nueva = null;
    d.innerHTML = `<form class="dlg__caja" novalidate><h2 id="df-t">${ruta ? 'Comprobante' : 'Poner la foto'}</h2>${ruta ? '<div class="foto-g" data-foto-g><p class="vacio">Cargando la foto…</p></div>' : ''}
      ${/^portal:/.test(ruta) ? '<p class="nota nota--0">La mandó el cliente por el portal.</p>' : ruta ? `<details class="foto-cambiar"><summary>Cambiar la foto</summary>${campo('Foto nueva')}</details>` : campo('Foto del comprobante')}
      <p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="submit" class="btn btn--rojo" hidden>Guardar foto</button></div></form>`;
    const f = $('form', d), b = $('[type=submit]', f), est = $('.estado', f);
    $('[data-cerrar]', f).addEventListener('click', () => d.close());
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (!nueva || b.disabled) return;
      ocupado(b, true); est.textContent = '';
      try { await poner(tipo, id, nueva); d.close(); ctx.avisar('Foto guardada.', 'ok'); } catch (err) { est.textContent = mensaje(err); } finally { ocupado(b, false); }
    });
    d.showModal(); activar(f, (x) => { nueva = x; b.hidden = false; });
    if (!ruta) return;
    const g = $('[data-foto-g]', f);
    try {
      const { data, error } = await donde(ruta)[0].createSignedUrl(donde(ruta)[1], 600);
      if (error) throw error;
      g.innerHTML = `<a href="${esc(data.signedUrl)}" target="_blank" rel="noopener"><img src="${esc(data.signedUrl)}" alt="Foto del comprobante"></a>`;
    } catch { g.innerHTML = '<p class="vacio">No se pudo cargar la foto. Revise la señal.</p>'; }
  };

  const iniciar = (c) => {
    ctx = c;
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-soporte]'); if (b) abrir({ ...b.dataset }); });
    // Los botones que ya están en pantalla cambian solos
    document.addEventListener('soporte-puesto', (e) => $$(`[data-soporte="${e.detail.tipo}"]`).forEach((b) => { if (b.dataset.id === e.detail.id) b.outerHTML = boton(e.detail.tipo, e.detail.id, e.detail.ruta, 'opcional' in b.dataset); }));
  };
  return { iniciar, campo, activar, poner, bajar, boton, faltantes, mensaje };
})();
