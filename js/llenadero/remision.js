/* Servisol Group · Llenadero: ventana "Generar factura" (imprime la REMISIÓN de despacho o la envía por correo).
   - Si falta la empresa o el conductor, esos campos suben y quedan listos para escribir.
   - Lo que se escribe aquí (conductor, observaciones, otro correo) cambia el papel y el mensaje, no la venta: no se guarda nada en Supabase.
   - Papel "Tiquete 80 mm": sale por la impresora térmica con el formato de js/tiquete-termico.js. El correo lleva siempre el PDF.
   - El diseño del documento está en comprobantes.js; aquí solo van los datos y los botones.
   - sacarPapel (imprimir) y compartir (correo) también los usan los papeles de Clientes → Empresas (empresas.js). */
window.LlenRemision = (() => {
  'use strict';
  const { $, $$, plata, num, soloNum, sinTildes } = window.Zona, C = window.LlenComprobantes;
  const dlg = $('#dlg-rem'), form = $('#form-rem'), est = $('.estado', form), faltan = $('#re-faltan'), tira = $('#re-tira');
  const enviado = $('#re-enviado'), abrirGmail = $('#re-gmail'), copiarBtn = $('#re-copiar'), auto = $('#re-auto');
  const TZ = { timeZone: 'America/Bogota' }, CLAVES = ['senor', 'conductor'];
  const CORREO = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
  let despacho = () => null, correoDe = () => '', cargarClientes = async () => true;
  let id = null, d = null, espera = 0, pdf = null, vez = 0;
  let tocado = {};              // lo que la persona escribió a mano: { para, asunto, mensaje }
  const bajados = new Set();    // nombres de PDF ya descargados (Chrome les agrega "(1)")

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
  const papel = () => campo('papel').value;
  // El papel que se usó la última vez en este equipo
  const PAPEL = 'servisol-llenadero-papel';
  const papelGuardado = () => { try { return localStorage.getItem(PAPEL); } catch { return null; } };
  const guardarPapel = () => { try { localStorage.setItem(PAPEL, papel()); } catch {} };
  const tiquete = (r) => window.TiqueteTermico.despacho({ ...r, fecha: fechaVer(r), entrega: C.horaRem(r.entrega), salida: C.horaRem(r.salida) });
  const decir = (t) => { est.textContent = t; };

  /* ---------- Nombre del archivo y mensaje del correo ---------- */
  // {Empresa}-{DD-MM-YYYY}, sin lo que Windows no acepta en un nombre
  const nombreArchivo = (t) => t.replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ').trim().replace(/\s+/g, '-').replace(/-{2,}/g, '-').replace(/^[.-]+|-+$/g, '').slice(0, 90) || 'Sin-empresa';
  const nombreDoc = (r) => `${nombreArchivo(r.senor)}-${r.fecha.split('-').reverse().join('-') || 'sin-fecha'}`;
  const fechaVer = (r) => r.fecha.split('-').reverse().join('/');
  const asuntoDe = (r) => `Remisión ${r.numero ? `No. ${r.numero}` : '(número pendiente)'} - Servisol Group | ${r.senor || 'Sin empresa'} (${fechaVer(r)})`;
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
    $('#re-previa').innerHTML = papel() === 'tiquete' ? window.TiqueteTermico.html(tiquete(r)) : C.remisionSvg(r, papel() === 'doble');
    $('#re-valor').textContent = plata(r.valor);
    if (!tocado.asunto) campo('asunto').value = asuntoDe(r);
    if (!tocado.mensaje) campo('mensaje').value = mensajeDe(r);
    auto.hidden = !(tocado.asunto || tocado.mensaje);
  };
  // Con firma guardada puede ponerla o no; sin firma, se le ofrece crearla
  const verFirma = () => { const F = window.Firma, hay = !!F?.mia(); $('#re-firmar').hidden = !hay; $('#re-crear-firma').hidden = hay || !F?.puede(); };
  const cambio = () => { enviado.hidden = true; decir(''); };
  const marcarFaltan = () => CLAVES.forEach((n) => celda(n).classList.toggle('rem-c--falta', !campo(n).value.trim()));
  // El correo guardado del cliente; si cambian la empresa o la placa del papel, cambia con ella (salvo que lo hayan escrito a mano)
  const ponerCorreo = () => { if (!tocado.para) campo('para').value = correoDe({ empresa: real(campo('senor').value), placa: campo('placa').value, modo: d.modo }); };

  const abrir = (cual) => {
    d = despacho(cual); if (!d) return;
    id = cual; form.reset(); cambio();
    if ([...campo('papel').options].some((o) => o.value === papelGuardado())) campo('papel').value = papelGuardado(); tocado = {}; campo('para').removeAttribute('aria-invalid');
    const senor = real(d.emp), conductor = real(d.ec), mio = ++vez;
    campo('senor').value = senor; campo('conductor').value = sinTildes(conductor) === sinTildes(senor) ? '' : conductor;
    campo('fecha').value = d.fecha; campo('placa').value = d.placa; campo('m3').value = d.m3;
    campo('ciudad').value = 'Cartagena'; campo('descripcion').value = 'Suministro de agua'; campo('observaciones').value = d.vale || '';
    campo('entrega').value = new Date(d.ts).toLocaleTimeString('en-GB', { ...TZ, hour: '2-digit', minute: '2-digit' });
    // Lo que falta va arriba; lo que ya vino de la venta, en la tira. No se mueven mientras se escribe
    const sin = CLAVES.filter((n) => !campo(n).value);
    tira.prepend(...CLAVES.filter((n) => !sin.includes(n)).map(celda));
    faltan.replaceChildren(...sin.map(celda)); faltan.hidden = !sin.length;
    marcarFaltan(); ponerCorreo();
    cargarClientes().then((ok) => { if (ok && mio === vez && dlg.open) ponerCorreo(); }); // solo consulta la primera vez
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

  /* ---------- Imprimir: solo la remisión, en blanco (css/llenadero-remision.css) ---------- */
  // 'mitad': la remisión ocupa la mitad de arriba de una hoja carta normal
  const TAM = { mitad: '8.5in 11in', doble: '8.5in 11in', media: '8.5in 5.5in' };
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
      const p = papel(), r = datos();
      if (p === 'tiquete') return window.TiqueteTermico.imprimir(tiquete(r), { anchoMm: 80 });
      await sacarPapel({ svg: C.remisionSvg(r, p === 'doble'), papel: p, tam: TAM[p], nombre: nombreDoc(r) });
    } catch (e) {
      console.warn('[Llenadero] imprimir:', e);
      decir('No se pudo abrir la impresión. Intente de nuevo.');
    } finally { btn.removeAttribute('aria-busy'); }
  };

  /* ---------- Enviar por correo (el último PDF se recuerda: el segundo toque es inmediato) ---------- */
  const copiar = (t) => { try { return navigator.clipboard.writeText(t).then(() => true, () => false); } catch { return Promise.resolve(false); } };
  const enlaceGmail = (para, asunto, mensaje) => 'https://mail.google.com/mail/?view=cm&fs=1' + (para ? `&to=${encodeURIComponent(para)}` : '') +
    `&su=${encodeURIComponent(asunto)}&body=${encodeURIComponent(mensaje.replace(/\r?\n/g, '\r\n'))}`;
  // Celular: comparte el archivo. Computador: lo descarga y abre Gmail con el mensaje escrito.
  // hacer() → el PDF (o null si ya no hace falta); texto() → { asunto, mensaje }; alMostrar(para, gmail) pinta los botones de apoyo
  const compartir = async ({ para, hacer, texto, decir, alMostrar }) => {
    const archivos = celular() && !!navigator.canShare;
    const copiado = archivos && para ? copiar(para) : Promise.resolve(false); // se copia de una, mientras el toque todavía cuenta
    const f = await hacer(); if (!f) return;
    const { asunto, mensaje } = texto();
    if (archivos && navigator.canShare({ files: [f] })) {
      alMostrar(para, '');
      const listo = await copiado;
      decir(para ? (listo ? `Se copió ${para}: péguelo en "Para" al elegir su app de correo.` : `Destinatario: ${para}. Cópielo para pegarlo en "Para".`) : 'Elija su app de correo y escriba el destinatario.');
      try { await navigator.share({ files: [f], title: asunto, text: mensaje }); return; }
      catch (e) {
        if (e.name === 'AbortError') return;
        if (e.name === 'NotAllowedError') return decir('El PDF ya está listo: toque otra vez el botón del correo.');
      }
    }
    // Computador: Gmail no deja adjuntar desde un enlace, así que el PDF queda en Descargas
    const gmail = enlaceGmail(para, asunto, mensaje), repetido = bajados.has(f.name);
    C.bajar(f); bajados.add(f.name);
    const w = window.open(gmail, '_blank'); if (w) w.opener = null;
    alMostrar(para, gmail);
    decir(`El PDF quedó en Descargas como ${f.name}${repetido ? ' (si ya había uno igual, use el más reciente)' : ''}. ${w ? 'Adjúntelo en la pestaña de Gmail que se abrió.' : 'El navegador bloqueó la pestaña: toque "Abrir Gmail" y adjúntelo.'}${para ? '' : ' Falta escribir el destinatario.'}`);
  };
  const mostrarEnviado = (para, gmail) => {
    copiarBtn.hidden = !para; copiarBtn.dataset.correo = para; $('span', copiarBtn).textContent = 'Copiar correo';
    abrirGmail.hidden = !gmail; if (gmail) abrirGmail.href = gmail;
    enviado.hidden = !(para || gmail);
  };
  const enviar = async () => {
    const btn = $('#re-correo'); if (btn.getAttribute('aria-busy')) return;
    const para = campo('para').value.trim(), malo = !!para && !CORREO.test(para);
    campo('para').toggleAttribute('aria-invalid', malo);
    if (malo) { decir('Revise el correo: escriba uno solo, ej. pagos@empresa.com'); return campo('para').focus(); }
    btn.setAttribute('aria-busy', 'true'); cambio();
    const claveDe = () => JSON.stringify([id, papel(), datos()]);
    try {
      await compartir({ para, decir, alMostrar: mostrarEnviado, texto: () => ({ asunto: campo('asunto').value.trim(), mensaje: campo('mensaje').value }),
        hacer: async () => {
          await esperarNumero(); if (!dlg.open) return null;
          pintar();
          const r = datos(), clave = claveDe(), nombre = nombreDoc(r) + '.pdf';
          const f = pdf?.clave === clave ? pdf.archivo : await C.remision(r, papel() === 'doble', nombre);
          if (!dlg.open || clave !== claveDe()) return null; // se cerró o cambió mientras se hacía
          pdf = { clave, archivo: f };
          return f;
        } });
    } catch (e) { console.warn('[Llenadero] correo:', e); decir('No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'); }
    finally { btn.removeAttribute('aria-busy'); }
  };

  const iniciar = (o) => {
    ({ despacho, correoDe, cargarClientes } = o);
    form.addEventListener('input', (e) => {
      const t = e.target, n = t.name;
      if (n === 'm3') t.value = soloNum(t.value);
      t.removeAttribute('aria-invalid'); cambio();
      if (n === 'papel') guardarPapel();
      if (n === 'para') { tocado.para = true; return; }
      if (n === 'asunto' || n === 'mensaje') { tocado[n] = true; auto.hidden = false; return; }
      if (n === 'senor' || n === 'placa') ponerCorreo();
      marcarFaltan(); clearTimeout(espera); espera = setTimeout(pintar, 150);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); imprimir(); }); // Enter también imprime...
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input') && e.target.closest('.rem-noenter')) e.preventDefault(); }); // ...menos en el correo
    auto.addEventListener('click', () => { tocado.asunto = tocado.mensaje = false; cambio(); pintar(); campo('asunto').focus(); });
    $('#re-correo').addEventListener('click', enviar);
    $('#re-crear-firma').addEventListener('click', () => window.Firma.abrir());
    document.addEventListener('mi-firma', () => { if (dlg.open && d) { verFirma(); cambio(); pintar(); } });
    copiarBtn.addEventListener('click', async () => { $('span', copiarBtn).textContent = await copiar(copiarBtn.dataset.correo) ? 'Copiado' : 'No se pudo copiar'; });
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-cerrar]')) dlg.close(); });
    dlg.addEventListener('close', () => { clearTimeout(espera); pdf = null; vez++; limpiarImpresion(); });
  };
  return { iniciar, abrir, alActualizar, sacarPapel, limpiarImpresion, compartir, copiar, nombreArchivo, CORREO };
})();
