/* Servisol Group · Remisiones: el comprobante de entrega (quién recibe, firma, foto y ubicación).
   Lo que se pide sale de Ajustes o, si el cliente tiene lo suyo, del cliente: no · opcional · obligatorio.
   La ubicación nunca frena una entrega: si el celular no la da, se sigue sin ella.
   Las fotos se achican aquí (máximo 1200 px) para que salgan rápido con mala señal. */
(() => {
  'use strict';
  const C = window.RemCalculos, { $, $$ } = window.Zona;
  const html = () => `<div class="tarjeta comprobante" id="comp"><details><summary><b>Quién recibe</b><small data-que></small></summary>
    <div class="dos dos--txt"><div><label for="p-nom">Nombre</label><input id="p-nom" class="campo" maxlength="80" autocomplete="off"></div><div><label for="p-ced">Cédula</label><input id="p-ced" class="campo" inputmode="numeric" maxlength="20" autocomplete="off"></div></div>
    <div data-firma><div class="etq firma__t"><span>Firma</span><button type="button" class="enlace" data-borrar-firma hidden>Borrar</button></div><canvas id="p-firma" class="firma" aria-label="Espacio para firmar con el dedo"></canvas></div>
    <div data-foto><button type="button" class="btn btn--claro btn--bloque btn--alto" data-tomar>Tomar foto</button><input type="file" id="p-foto" accept="image/*" capture="environment" hidden><img class="miniatura" alt="Foto de la entrega" hidden></div>
    </details></div>`;

  const aDatos = (c, calidad = 0.72) => c.toDataURL('image/jpeg', calidad);
  // Foto de la cámara → JPEG de máximo 1200 px
  const achicar = async (archivo, max = 1200) => {
    const url = URL.createObjectURL(archivo);
    try {
      const im = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error('FOTO_NO_VALIDA')); i.src = url; });
      const e = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * e)); c.height = Math.max(1, Math.round(im.naturalHeight * e));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      return aDatos(c);
    } finally { URL.revokeObjectURL(url); }
  };
  // Botón de foto con miniatura. Lo usan la entrega, las fallas, los gastos y los documentos.
  const foto = (caja) => {
    const inp = $('input[type=file]', caja), b = $('[data-tomar]', caja), im = $('.miniatura', caja), titulo = b.textContent; let datos = null, leyendo = null;
    b.addEventListener('click', () => inp.click());
    inp.addEventListener('change', () => {
      const f = inp.files[0]; if (!f) return;
      leyendo = achicar(f).then((d) => { datos = d; im.src = d; im.hidden = false; b.textContent = 'Cambiar foto'; }).catch(() => { datos = null; im.hidden = true; b.textContent = titulo; window.Zona.avisar('Ese archivo no es una foto que se pueda leer.', 'mal'); });
    });
    return async () => { await leyendo; return datos; };
  };
  const pizarra = (caja) => {
    const c = $('canvas', caja), g = c.getContext('2d'), borrar = $('[data-borrar-firma]', caja); let ultimo = null, trazo = 0;
    const limpiar = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); trazo = 0; borrar.hidden = true; };
    c.width = 600; c.height = 240; limpiar();
    const punto = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
    c.addEventListener('pointerdown', (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); ultimo = punto(e); });
    c.addEventListener('pointermove', (e) => {
      if (!ultimo) return; const p = punto(e);
      g.strokeStyle = '#0b1c22'; g.lineWidth = 4; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(...ultimo); g.lineTo(...p); g.stroke();
      trazo += Math.hypot(p[0] - ultimo[0], p[1] - ultimo[1]); ultimo = p; borrar.hidden = false; caja.classList.remove('falta');
    });
    for (const x of ['pointerup', 'pointercancel']) c.addEventListener(x, () => { ultimo = null; });
    borrar.addEventListener('click', limpiar);
    return () => (trazo > 40 ? aDatos(c, 0.8) : null); // un toque suelto no es una firma
  };

  /* Se pide al abrir el formulario, para que ya esté lista al guardar */
  const ubicacion = () => {
    let dato = null;
    const listo = new Promise((ok) => {
      if (!navigator.geolocation) return ok(null);
      navigator.geolocation.getCurrentPosition((p) => { dato = { lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy), en: new Date(p.timestamp).toISOString() }; ok(dato); },
        () => ok(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
    });
    return () => dato || Promise.race([listo, new Promise((ok) => setTimeout(() => ok(null), 2500))]);
  };

  const montar = (caja) => {
    const firma = pizarra($('[data-firma]', caja)), laFoto = foto($('[data-foto]', caja)); let pol = null, gps = null;
    const usar = (p) => {
      pol = p; $('[data-firma]', caja).hidden = p.firma === 'no'; $('[data-foto]', caja).hidden = p.foto === 'no';
      const pide = [p.firma === 'obligatorio' && 'firma', p.foto === 'obligatorio' && 'foto'].filter(Boolean);
      $('[data-que]', caja).textContent = pide.length ? `Este cliente pide ${pide.join(' y ')}` : 'Opcional';
      if (pide.length) $('details', caja).open = true;
      if (p.gps !== 'no' && !gps) gps = ubicacion();
    };
    // { falta } si no está lo obligatorio; null si no hay nada que guardar
    const leer = async () => {
      const d = { recibe: $('#p-nom').value.trim(), cedula: $('#p-ced').value.trim(), firma: pol.firma === 'no' ? null : firma(), foto: pol.foto === 'no' ? null : await laFoto() };
      if (pol.firma === 'obligatorio' && !d.recibe) return { falta: 'Escriba quién recibe.', campo: $('#p-nom') };
      if (pol.firma === 'obligatorio' && !d.firma) return { falta: 'Falta la firma de quien recibe.', campo: $('#p-firma') };
      if (pol.foto === 'obligatorio' && !d.foto) return { falta: 'Falta la foto de la entrega.', campo: $('[data-tomar]', caja) };
      d.gps = pol.gps === 'no' ? null : await gps();
      return d.recibe || d.cedula || d.firma || d.foto || d.gps ? d : null;
    };
    return { usar, leer };
  };
  const politica = (aj, cliente) => { const a = C.conAjustes(aj); return { firma: cliente?.pod_firma || a.entrega_firma, foto: cliente?.pod_foto || a.entrega_foto, gps: cliente?.pod_gps || a.entrega_gps }; };

  /* ---------- Subir y ver (carpeta privada rem-evidencias) ---------- */
  const CARPETA = 'rem-evidencias';
  const archivoDe = (datos) => { const [cab, b] = datos.split(','), t = atob(b), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return new Blob([u], { type: cab.match(/:(.*?);/)[1] }); };
  const conLimite = (p, ms) => Promise.race([p, new Promise((_, mal) => setTimeout(() => mal(new Error('timeout')), ms))]);
  const subir = async (sb, ruta, archivo) => {
    const { error: e } = await conLimite(sb.storage.from(CARPETA).upload(ruta, archivo, { contentType: archivo.type, cacheControl: '31536000' }), 60000);
    if (!e) return ruta;
    const cod = String(e.statusCode || e.status || '');
    if (cod === '409' || /already exists|duplicate/i.test(e.message)) return ruta; // ya había subido y se perdió la respuesta
    if (cod === '401' || /jwt|exp"? claim/i.test(e.message)) throw Object.assign(new Error('jwt expired'), { code: 'PGRST303' });
    if (/^4\d\d$/.test(cod) && !['408', '429'].includes(cod)) throw Object.assign(new Error('FOTO_NO_SUBE'), { code: 'P0001' });
    throw new Error('network');
  };
  const enlace = async (sb, ruta) => { const { data, error } = await sb.storage.from(CARPETA).createSignedUrl(ruta, 600); if (error) throw error; return data.signedUrl; };
  // Para poner la firma en el PDF
  const comoDatos = async (sb, ruta) => {
    const b = await (await conLimite(fetch(await enlace(sb, ruta)), 8000)).blob();
    return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(b); });
  };
  // Las imágenes con data-ruta se cargan solas al abrir una ventana
  const mostrar = (sb, caja) => $$('[data-ruta]', caja).forEach(async (x) => { try { const u = await enlace(sb, x.dataset.ruta); if (x.tagName === 'IMG') x.src = u; else x.href = u; } catch { x.replaceWith('No se pudo cargar la foto.'); } });

  window.RemEvidencia = { html, montar, politica, foto, ubicacion, achicar, archivoDe, subir, enlace, comoDatos, mostrar };
})();
