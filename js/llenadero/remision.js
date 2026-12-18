/* Servisol Group · Llenadero: ventana "Generar factura" (imprime la REMISIÓN de despacho o la envía por correo).
   - Si falta la empresa o el conductor, esos campos suben y quedan listos para escribir.
   - Lo que se escribe aquí (otros gastos, otro correo) cambia el papel y el mensaje, no la venta: no se guarda nada en Supabase.
   - El diseño del documento está en comprobantes.js; aquí solo van los datos y los botones. */
window.LlenRemision = (() => {
  'use strict';
  const { $, $$, plata, num, soloNum, sinTildes } = window.Zona, C = window.LlenComprobantes;
  const dlg = $('#dlg-rem'), form = $('#form-rem'), est = $('.estado', form), faltan = $('#re-faltan'), tira = $('#re-tira');
  const cajaGastos = $('#re-gastos'), enviado = $('#re-enviado'), abrirGmail = $('#re-gmail'), copiarBtn = $('#re-copiar'), auto = $('#re-auto');
  const TZ = { timeZone: 'America/Bogota' }, CLAVES = ['senor', 'conductor'], MAX_GASTOS = 5;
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
  const filasGasto = () => $$('.rem-gasto', cajaGastos).map((f) => {
    const concepto = $('[data-g=concepto]', f), valor = $('[data-g=valor]', f);
    return { concepto, valor, c: concepto.value.trim(), v: Number(soloNum(valor.value)) || 0, escrito: !!valor.value };
  });
  const datos = () => {
    const v = (n) => campo(n).value.trim();
    const gastos = filasGasto().filter((g) => g.c && g.v > 0).map((g) => ({ concepto: g.c, valor: g.v }));
    return { numero: C.numRem(d), fecha: v('fecha'), placa: v('placa'), m3: Number(soloNum(v('m3'))) || 0, despacho: real(d.operador),
      senor: v('senor'), ciudad: v('ciudad'), conductor: v('conductor'),
      entrega: v('entrega'), salida: v('salida'), descripcion: v('descripcion'), observaciones: v('observaciones'),
      valor: d.valor, gastos, total: d.valor + gastos.reduce((a, g) => a + g.valor, 0),
      firma: (campo('firmar').checked && window.Firma?.mia()) || null };
  };
  const papel = () => campo('papel').value;
  const decir = (t) => { est.textContent = t; };

  /* ---------- Nombre del archivo y mensaje del correo ---------- */
  // {Empresa}-{DD-MM-YYYY}, sin lo que Windows no acepta en un nombre
  const nombreDoc = (r) => {
    const e = r.senor.replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ').trim().replace(/\s+/g, '-').replace(/-{2,}/g, '-').replace(/^[.-]+|-+$/g, '').slice(0, 90);
    return `${e || 'Sin-empresa'}-${r.fecha.split('-').reverse().join('-') || 'sin-fecha'}`;
  };
  const fechaVer = (r) => r.fecha.split('-').reverse().join('/');
  const asuntoDe = (r) => `Remisión ${r.numero ? `No. ${r.numero}` : '(número pendiente)'} - Servisol Group | ${r.senor || 'Sin empresa'} (${fechaVer(r)})`;
  const mensajeDe = (r) => [
    'Buen día,', '', 'Compartimos la remisión de despacho de Servisol Group:', '',
    `Remisión: ${r.numero ? `No. ${r.numero}` : 'número pendiente'}`, `Fecha: ${fechaVer(r)}`, r.senor ? `Empresa: ${r.senor}` : null, r.placa ? `Placa: ${r.placa}` : null,
    `Cantidad: ${num(r.m3)} m³`, r.conductor ? `Conductor: ${r.conductor}` : null, '',
    `${r.descripcion || 'Suministro de agua'}: ${plata(r.valor)}`, ...r.gastos.map((g) => `${g.concepto}: ${plata(g.valor)}`), `TOTAL: ${plata(r.total)}`, '',
    'Adjunto encontrará el PDF de la remisión.', '', 'Servisol Group',
  ].filter((l) => l != null).join('\n');

  const pintar = () => {
    clearTimeout(espera);
    const r = datos();
    $('#re-t').textContent = `Remisión ${r.numero ? 'No. ' + r.numero : '(número pendiente)'}`;
    $('#re-previa').innerHTML = C.remisionSvg(r, papel() === 'doble');
    $('#re-valor').textContent = plata(r.valor); $('#re-total').textContent = plata(r.total);
    if (!tocado.asunto) campo('asunto').value = asuntoDe(r);
    if (!tocado.mensaje) campo('mensaje').value = mensajeDe(r);
    auto.hidden = !(tocado.asunto || tocado.mensaje);
  };
  // Gerente o administrador: con firma guardada puede ponerla o no; sin firma, se le ofrece crearla
  const verFirma = () => { const F = window.Firma, hay = !!F?.mia(); $('#re-firmar').hidden = !hay; $('#re-crear-firma').hidden = hay || !F?.puede(); };
  const cambio = () => { enviado.hidden = true; decir(''); };
  const marcarFaltan = () => CLAVES.forEach((n) => celda(n).classList.toggle('rem-c--falta', !campo(n).value.trim()));
  // El correo guardado del cliente; si cambian la empresa o la placa del papel, cambia con ella (salvo que lo hayan escrito a mano)
  const ponerCorreo = () => { if (!tocado.para) campo('para').value = correoDe({ empresa: real(campo('senor').value), placa: campo('placa').value, modo: d.modo }); };

  /* ---------- Otros gastos (solo en el documento) ---------- */
  const agregarGasto = () => {
    const f = $('#re-gasto-t').content.firstElementChild.cloneNode(true);
    cajaGastos.append(f); topeGastos(); $('[data-g=concepto]', f).focus();
  };
  const topeGastos = () => { $('#re-mas').hidden = cajaGastos.children.length >= MAX_GASTOS; };
  // Valor sin sustentación, o sustentación sin valor: no deja sacar el documento
  const gastosCompletos = () => {
    let malo = null;
    for (const g of filasGasto()) {
      const faltaC = g.escrito && !g.c, faltaV = !!(g.c || g.escrito) && !(g.v > 0);
      g.concepto.toggleAttribute('aria-invalid', faltaC); g.valor.toggleAttribute('aria-invalid', faltaV);
      if (!malo && (faltaC || faltaV)) malo = { el: faltaC ? g.concepto : g.valor, t: faltaC ? 'Escriba la sustentación del gasto, o quite esa fila.' : `Escriba el valor de "${g.c}", o quite esa fila.` };
    }
    if (malo) { decir(malo.t); malo.el.focus(); }
    return !malo;
  };

  const abrir = (cual) => {
    d = despacho(cual); if (!d) return;
    id = cual; form.reset(); cambio(); tocado = {}; cajaGastos.replaceChildren(); topeGastos(); campo('para').removeAttribute('aria-invalid');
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
  const imprimir = async () => {
    const btn = $('#re-imprimir'); if (btn.getAttribute('aria-busy') || !gastosCompletos()) return;
    btn.setAttribute('aria-busy', 'true'); decir('');
    try {
      await esperarNumero(); if (!dlg.open) return;
      const p = papel(), r = datos(), svg = C.remisionSvg(r, p === 'doble');
      limpiarImpresion();
      const hoja = document.createElement('div'); hoja.id = 'rem-papel'; hoja.dataset.papel = p; hoja.innerHTML = svg;
      const pagina = document.createElement('style'); pagina.id = 'rem-pagina'; pagina.textContent = `@page{size:${TAM[p]};margin:0}`;
      // El logo va dentro del dibujo como datos: no se imprime hasta que el navegador lo tenga listo
      await Promise.all([...hoja.querySelectorAll('image')].map(async (i) => {
        const m = new Image(); m.src = i.getAttribute('href'); await m.decode();
        if (!m.naturalWidth) throw new Error('logo vacío');
      }));
      document.head.append(pagina); document.body.append(hoja); document.documentElement.classList.add('rem-imprime');
      await new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); setTimeout(ok, 250); });
      window.addEventListener('afterprint', trasImprimir, { once: true });
      titulo = document.title; document.title = nombreDoc(r); // nombre que sugiere Chrome en "Guardar como PDF"
      window.print();
    } catch (e) {
      console.warn('[Llenadero] imprimir:', e); limpiarImpresion();
      decir('No se pudo abrir la impresión. Intente de nuevo.');
    } finally { btn.removeAttribute('aria-busy'); }
  };

  /* ---------- Enviar por correo (el último PDF se recuerda: el segundo toque es inmediato) ---------- */
  const copiar = (t) => { try { return navigator.clipboard.writeText(t).then(() => true, () => false); } catch { return Promise.resolve(false); } };
  const enlaceGmail = (para) => 'https://mail.google.com/mail/?view=cm&fs=1' + (para ? `&to=${encodeURIComponent(para)}` : '') +
    `&su=${encodeURIComponent(campo('asunto').value.trim())}&body=${encodeURIComponent(campo('mensaje').value.replace(/\r?\n/g, '\r\n'))}`;
  const mostrarEnviado = (para, gmail) => {
    copiarBtn.hidden = !para; copiarBtn.dataset.correo = para; $('span', copiarBtn).textContent = 'Copiar correo';
    abrirGmail.hidden = !gmail; if (gmail) abrirGmail.href = gmail;
    enviado.hidden = !(para || gmail);
  };
  const enviar = async () => {
    const btn = $('#re-correo'); if (btn.getAttribute('aria-busy') || !gastosCompletos()) return;
    const para = campo('para').value.trim(), malo = !!para && !CORREO.test(para);
    campo('para').toggleAttribute('aria-invalid', malo);
    if (malo) { decir('Revise el correo: escriba uno solo, ej. pagos@empresa.com'); return campo('para').focus(); }
    const archivos = celular() && !!navigator.canShare;
    const copiado = archivos && para ? copiar(para) : Promise.resolve(false); // se copia de una, mientras el toque todavía cuenta
    btn.setAttribute('aria-busy', 'true'); cambio();
    const claveDe = () => JSON.stringify([id, papel(), datos()]);
    try {
      await esperarNumero(); if (!dlg.open) return;
      pintar();
      const r = datos(), clave = claveDe(), nombre = nombreDoc(r) + '.pdf';
      const f = pdf?.clave === clave ? pdf.archivo : await C.remision(r, papel() === 'doble', nombre);
      if (!dlg.open || clave !== claveDe()) return; // se cerró o cambió mientras se hacía
      pdf = { clave, archivo: f };

      if (archivos && navigator.canShare({ files: [f] })) {
        mostrarEnviado(para, '');
        const listo = await copiado;
        decir(para ? (listo ? `Se copió ${para}: péguelo en "Para" al elegir su app de correo.` : `Destinatario: ${para}. Cópielo para pegarlo en "Para".`) : 'Elija su app de correo y escriba el destinatario.');
        try { await navigator.share({ files: [f], title: campo('asunto').value.trim(), text: campo('mensaje').value }); return; }
        catch (e) {
          if (e.name === 'AbortError') return;
          if (e.name === 'NotAllowedError') return decir('El PDF ya está listo: toque otra vez "Enviar por correo".');
        }
      }
      // Computador: Gmail no deja adjuntar desde un enlace, así que el PDF queda en Descargas
      const gmail = enlaceGmail(para), repetido = bajados.has(f.name);
      C.bajar(f); bajados.add(f.name);
      const w = window.open(gmail, '_blank'); if (w) w.opener = null;
      mostrarEnviado(para, gmail);
      decir(`El PDF quedó en Descargas como ${f.name}${repetido ? ' (si ya había uno igual, use el más reciente)' : ''}. ${w ? 'Adjúntalo en la pestaña de Gmail que se abrió.' : 'El navegador bloqueó la pestaña: toque "Abrir Gmail" y adjúntelo.'}${para ? '' : ' Falta escribir el destinatario.'}`);
    } catch (e) { console.warn('[Llenadero] correo:', e); decir('No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'); }
    finally { btn.removeAttribute('aria-busy'); }
  };

  const iniciar = (o) => {
    ({ despacho, correoDe, cargarClientes } = o);
    form.addEventListener('input', (e) => {
      const t = e.target, n = t.name;
      if (n === 'm3' || t.dataset.g === 'valor') t.value = soloNum(t.value);
      t.removeAttribute('aria-invalid'); cambio();
      if (n === 'para') { tocado.para = true; return; }
      if (n === 'asunto' || n === 'mensaje') { tocado[n] = true; auto.hidden = false; return; }
      if (n === 'senor' || n === 'placa') ponerCorreo();
      marcarFaltan(); clearTimeout(espera); espera = setTimeout(pintar, 150);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); imprimir(); }); // Enter también imprime...
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input') && e.target.closest('.rem-noenter')) e.preventDefault(); }); // ...menos en gastos y correo
    $('#re-mas').addEventListener('click', () => { cambio(); agregarGasto(); });
    cajaGastos.addEventListener('click', (e) => { const b = e.target.closest('[data-quitar]'); if (!b) return; b.closest('.rem-gasto').remove(); topeGastos(); cambio(); pintar(); $('#re-mas').focus(); });
    auto.addEventListener('click', () => { tocado.asunto = tocado.mensaje = false; cambio(); pintar(); campo('asunto').focus(); });
    $('#re-correo').addEventListener('click', enviar);
    $('#re-crear-firma').addEventListener('click', () => window.Firma.abrir());
    document.addEventListener('mi-firma', () => { if (dlg.open && d) { verFirma(); cambio(); pintar(); } });
    copiarBtn.addEventListener('click', async () => { $('span', copiarBtn).textContent = await copiar(copiarBtn.dataset.correo) ? 'Copiado' : 'No se pudo copiar'; });
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-cerrar]')) dlg.close(); });
    dlg.addEventListener('close', () => { clearTimeout(espera); pdf = null; vez++; limpiarImpresion(); });
  };
  return { iniciar, abrir, alActualizar };
})();
