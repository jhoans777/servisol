/* Servisol Group · Llenadero: ventana "Generar factura" (imprime la REMISIÓN de despacho o la envía por WhatsApp).
   - Si falta la empresa o el conductor, esos campos suben y quedan listos para escribir.
   - Lo que se escribe aquí (conductor, observaciones, otro WhatsApp) cambia el papel y el mensaje, no la venta: no se guarda nada en Supabase.
   - Se imprime solo en tiquete de 80 mm, con el formato de js/tiquete-termico.js. Por WhatsApp va el PDF, con el diseño de comprobantes.js; aquí solo van los datos y los botones.
   - sacarPapel (imprimir) y compartir (WhatsApp) también los usan los papeles de Clientes → Empresas (empresas.js). */
window.LlenRemision = (() => {
  'use strict';
  const { $, $$, plata, num, soloNum, sinTildes } = window.Zona, C = window.LlenComprobantes;
  const dlg = $('#dlg-rem'), form = $('#form-rem'), est = $('.estado', form), faltan = $('#re-faltan'), tira = $('#re-tira');
  const enviado = $('#re-enviado'), abrirWa = $('#re-abrir-wa'), auto = $('#re-auto');
  const TZ = { timeZone: 'America/Bogota' }, CLAVES = ['senor', 'conductor'];
  let despacho = () => null, telefonoDe = () => '', cargarClientes = async () => true;
  let id = null, d = null, espera = 0, pdf = null, vez = 0;
  let tocado = {};              // lo que la persona escribió a mano: { tel, mensaje }

  const campo = (n) => form.elements[n];
  const celda = (n) => $(`[data-campo="${n}"]`, form);
  const celular = () => matchMedia('(pointer:coarse)').matches;
  // "Particular" y "Sin registrar" los pone la app cuando no se escribió un nombre
  const real = (t) => (['', 'particular', 'sin registrar'].includes(sinTildes(t).trim()) ? '' : String(t).trim());
  const datos = () => {
    const v = (n) => campo(n).value.trim();
    return { numero: C.numRem(d), fecha: v('fecha'), placa: v('placa'), m3: Number(soloNum(v('m3'))) || 0, despacho: real(d.operador),
      senor: v('senor'), ciudad: v('ciudad'), conductor: v('conductor'),
      entrega: v('entrega'), salida: v('salida'), descripcion: v('descripcion'), observaciones: v('observaciones'),
      valor: d.valor,
      firma: (campo('firmar').checked && window.Firma?.mia()) || null };
  };
  const tiquete = (r) => window.TiqueteTermico.despacho({ ...r, fecha: fechaVer(r), entrega: C.horaRem(r.entrega), salida: C.horaRem(r.salida) });
  const decir = (t) => { est.textContent = t; };

  /* ---------- Nombre del archivo y mensaje ---------- */
  // {Empresa}-{DD-MM-YYYY}, sin lo que Windows no acepta en un nombre
  const nombreArchivo = (t) => t.replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ').trim().replace(/\s+/g, '-').replace(/-{2,}/g, '-').replace(/^[.-]+|-+$/g, '').slice(0, 90) || 'Sin-empresa';
  const nombreDoc = (r) => `${nombreArchivo(r.senor)}-${r.fecha.split('-').reverse().join('-') || 'sin-fecha'}`;
  const fechaVer = (r) => r.fecha.split('-').reverse().join('/');
  const mensajeDe = (r) => [
    'Buen día,', '', 'Compartimos la remisión de despacho de Servisol Group:', '',
    `Remisión: ${r.numero ? `No. ${r.numero}` : 'número pendiente'}`, `Fecha: ${fechaVer(r)}`, r.senor ? `Empresa: ${r.senor}` : null, r.placa ? `Placa: ${r.placa}` : null,
    `Cantidad: ${num(r.m3)} m³`, r.conductor ? `Conductor: ${r.conductor}` : null, '',
    r.descripcion || 'Suministro de agua', `TOTAL: ${plata(r.valor)}`, '',
    'Adjunto encontrará el PDF de la remisión.', '', 'Servisol Group',
  ].filter((l) => l != null).join('\n');

  const pintar = () => {
    clearTimeout(espera);
    const r = datos();
    $('#re-t').textContent = `Remisión ${r.numero ? 'No. ' + r.numero : '(número pendiente)'}`;
    $('#re-previa').innerHTML = window.TiqueteTermico.html(tiquete(r));
    $('#re-valor').textContent = plata(r.valor);
    if (!tocado.mensaje) campo('mensaje').value = mensajeDe(r);
    auto.hidden = !tocado.mensaje;
  };
  // Con firma guardada puede ponerla o no; sin firma, se le ofrece crearla
  const verFirma = () => { const F = window.Firma, hay = !!F?.mia(); $('#re-firmar').hidden = !hay; $('#re-crear-firma').hidden = hay || !F?.puede(); };
  const cambio = () => { enviado.hidden = true; decir(''); };
  const marcarFaltan = () => CLAVES.forEach((n) => celda(n).classList.toggle('rem-c--falta', !campo(n).value.trim()));
  // El celular guardado de la empresa; si cambian la empresa del papel, cambia con ella (salvo que lo hayan escrito a mano)
  const ponerTel = () => { if (!tocado.tel) { const t = telefonoDe(real(campo('senor').value)); campo('tel').value = numeroWa(t) ? t : ''; } };

  const abrir = (cual) => {
    d = despacho(cual); if (!d) return;
    id = cual; form.reset(); cambio(); tocado = {}; campo('tel').removeAttribute('aria-invalid');
    const senor = real(d.emp), conductor = real(d.ec), mio = ++vez;
    campo('senor').value = senor; campo('conductor').value = sinTildes(conductor) === sinTildes(senor) ? '' : conductor;
    campo('fecha').value = d.fecha; campo('placa').value = d.placa; campo('m3').value = d.m3;
    campo('ciudad').value = 'Cartagena'; campo('descripcion').value = 'Suministro de agua'; campo('observaciones').value = d.vale || '';
    campo('entrega').value = new Date(d.ts).toLocaleTimeString('en-GB', { ...TZ, hour: '2-digit', minute: '2-digit' });
    // Lo que falta va arriba; lo que ya vino de la venta, en la tira. No se mueven mientras se escribe
    const sin = CLAVES.filter((n) => !campo(n).value);
    tira.prepend(...CLAVES.filter((n) => !sin.includes(n)).map(celda));
    faltan.replaceChildren(...sin.map(celda)); faltan.hidden = !sin.length;
    marcarFaltan(); ponerTel();
    cargarClientes().then((ok) => { if (ok && mio === vez && dlg.open) ponerTel(); }); // solo consulta la primera vez
    C.preparar().catch(() => {}); // deja lista la librería: compartir exige responder rápido al toque
    verFirma(); pintar();
    dlg.showModal(); dlg.scrollTop = 0;
    (sin.length ? campo(sin[0]) : $('#re-imprimir')).focus({ preventScroll: true });
  };
  // El número lo pone el servidor: cuando el despacho termina de subir, aparece solo
  const alActualizar = () => {
    if (!dlg.open) return;
    const n = despacho(id); if (!n || JSON.stringify(n) === JSON.stringify(d)) return;
    d = n; pintar();
  };

  // Recién guardada la venta, el número tarda un momento: se espera hasta 8 s para que salga en el papel.
  // Sin señal no se espera: sale "No. pendiente".
  const esperarNumero = async () => {
    if (d.numero != null || !d.pend || !navigator.onLine) return;
    decir('Guardando la venta para poner el número…');
    for (let i = 0; i < 80 && dlg.open && d.numero == null; i++) await new Promise((ok) => setTimeout(ok, 100));
    decir('');
  };

  /* ---------- Imprimir. sacarPapel es para las hojas carta de Clientes → Empresas (css/llenadero-remision.css) ---------- */
  let tLimpiar = 0, titulo = null;
  const limpiarImpresion = () => {
    clearTimeout(tLimpiar); window.removeEventListener('afterprint', trasImprimir);
    if (titulo != null) { document.title = titulo; titulo = null; }
    $('#rem-papel')?.remove(); $('#rem-pagina')?.remove(); document.documentElement.classList.remove('rem-imprime');
  };
  // En el celular "afterprint" puede llegar con la vista previa todavía abierta: se espera para no dejarla en blanco
  function trasImprimir() { if (celular()) tLimpiar = setTimeout(limpiarImpresion, 60000); else limpiarImpresion(); }
  // Imprime un dibujo ya hecho (una o varias hojas). `nombre`: el que sugiere Chrome en "Guardar como PDF"
  const sacarPapel = async ({ svg, papel: p, tam, nombre }) => {
    limpiarImpresion();
    try {
      const hoja = document.createElement('div'); hoja.id = 'rem-papel'; hoja.dataset.papel = p; hoja.innerHTML = svg;
      const pagina = document.createElement('style'); pagina.id = 'rem-pagina'; pagina.textContent = `@page{size:${tam};margin:0}`;
      // El logo va dentro del dibujo como datos: no se imprime hasta que el navegador lo tenga listo
      await Promise.all([...hoja.querySelectorAll('image')].map(async (i) => {
        const m = new Image(); m.src = i.getAttribute('href'); await m.decode();
        if (!m.naturalWidth) throw new Error('logo vacío');
      }));
      document.head.append(pagina); document.body.append(hoja); document.documentElement.classList.add('rem-imprime');
      await new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); setTimeout(ok, 250); });
      window.addEventListener('afterprint', trasImprimir, { once: true });
      titulo = document.title; document.title = nombre;
      window.print();
    } catch (e) { limpiarImpresion(); throw e; }
  };
  const imprimir = async () => {
    const btn = $('#re-imprimir'); if (btn.getAttribute('aria-busy')) return;
    btn.setAttribute('aria-busy', 'true'); decir('');
    try {
      await esperarNumero(); if (!dlg.open) return;
      // En la app de Android sale directo a la impresora (sin tildes ni eñes); en el navegador, por su ventana de imprimir
      const l = tiquete(datos()), I = window.ServisolImpresora;
      if (I?.hayPuente()) await I.imprimir(window.TiqueteTermico.sencillo(l), { anchoMm: 80 }); else window.TiqueteTermico.imprimir(l, { anchoMm: 80 });
    } catch (e) {
      console.warn('[Llenadero] imprimir:', e);
      decir('No se pudo abrir la impresión. Intente de nuevo.');
    } finally { btn.removeAttribute('aria-busy'); }
  };

  /* ---------- Enviar por WhatsApp (el último PDF se recuerda: el segundo toque es inmediato) ---------- */
  // El número como lo pide wa.me. Un fijo no tiene WhatsApp: queda vacío y WhatsApp deja escoger el contacto
  const numeroWa = (t) => { const x = String(t || '').trim(), n = x.replace(/\D/g, ''); return /^3\d{9}$/.test(n) ? `57${n}` : /^573\d{9}$/.test(n) || (x[0] === '+' && !n.startsWith('57') && n.length >= 8 && n.length <= 15) ? n : ''; };
  // Una página no puede adjuntar sola en un chat. Celular: comparte el PDF y se escoge WhatsApp. Computador: lo descarga y abre el chat con el mensaje escrito.
  // hacer() → el PDF (o null si ya no hace falta); texto() → el mensaje; alMostrar(enlace) pinta el botón de apoyo
  const compartir = async ({ tel, hacer, texto, decir, alMostrar = () => {} }) => {
    const f = await hacer(); if (!f) return;
    const mensaje = texto();
    if (celular() && navigator.canShare?.({ files: [f] })) {
      decir('Escoja WhatsApp y después el contacto.');
      try { await navigator.share({ files: [f], text: mensaje }); return decir(''); }
      catch (e) {
        if (e.name === 'AbortError') return decir('');
        if (e.name === 'NotAllowedError') return decir('El PDF ya está listo: toque WhatsApp otra vez.');
      }
    }
    C.bajar(f);
    const enlace = `https://wa.me/${numeroWa(tel)}?text=${encodeURIComponent(mensaje)}`, w = window.open(enlace, '_blank'); if (w) w.opener = null;
    alMostrar(enlace);
    decir(`El PDF quedó en Descargas como ${f.name}. ${w ? 'Adjúntelo en el chat de WhatsApp que se abrió.' : 'El navegador bloqueó la pestaña de WhatsApp: permítala y toque otra vez.'}`);
  };
  const enviar = async () => {
    const btn = $('#re-wa'); if (btn.getAttribute('aria-busy')) return;
    const tel = campo('tel').value.trim(), malo = !!tel && !numeroWa(tel);
    campo('tel').toggleAttribute('aria-invalid', malo);
    if (malo) { decir('Revise el WhatsApp: un celular de 10 números que empiece por 3.'); return campo('tel').focus(); }
    btn.setAttribute('aria-busy', 'true'); cambio();
    const claveDe = () => JSON.stringify([id, datos()]);
    try {
      await compartir({ tel, decir, texto: () => campo('mensaje').value, alMostrar: (u) => { abrirWa.href = u; enviado.hidden = false; },
        hacer: async () => {
          await esperarNumero(); if (!dlg.open) return null;
          pintar();
          const r = datos(), clave = claveDe(), nombre = nombreDoc(r) + '.pdf';
          const f = pdf?.clave === clave ? pdf.archivo : await C.remision(r, false, nombre);
          if (!dlg.open || clave !== claveDe()) return null; // se cerró o cambió mientras se hacía
          pdf = { clave, archivo: f };
          return f;
        } });
    } catch (e) { console.warn('[Llenadero] WhatsApp:', e); decir('No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'); }
    finally { btn.removeAttribute('aria-busy'); }
  };

  const iniciar = (o) => {
    ({ despacho, telefonoDe, cargarClientes } = o);
    form.addEventListener('input', (e) => {
      const t = e.target, n = t.name;
      if (n === 'm3') t.value = soloNum(t.value);
      t.removeAttribute('aria-invalid'); cambio();
      if (n === 'tel') { tocado.tel = true; return; }
      if (n === 'mensaje') { tocado.mensaje = true; auto.hidden = false; return; }
      if (n === 'senor') ponerTel();
      marcarFaltan(); clearTimeout(espera); espera = setTimeout(pintar, 150);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); imprimir(); }); // Enter también imprime...
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input') && e.target.closest('.rem-noenter')) e.preventDefault(); }); // ...menos en lo de WhatsApp
    auto.addEventListener('click', () => { tocado.mensaje = false; cambio(); pintar(); campo('mensaje').focus(); });
    $('#re-wa').addEventListener('click', enviar);
    $('#re-crear-firma').addEventListener('click', () => window.Firma.abrir());
    document.addEventListener('mi-firma', () => { if (dlg.open && d) { verFirma(); cambio(); pintar(); } });
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-cerrar]')) dlg.close(); });
    dlg.addEventListener('close', () => { clearTimeout(espera); pdf = null; vez++; limpiarImpresion(); });
  };
  return { iniciar, abrir, alActualizar, sacarPapel, limpiarImpresion, compartir, nombreArchivo };
})();
