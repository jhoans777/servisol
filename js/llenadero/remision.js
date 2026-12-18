/* Servisol Group · Llenadero: ventana "Generar factura" (imprime la REMISIÓN de despacho, la comparte o la descarga).
   - Si falta la empresa o el conductor, esos campos suben y quedan listos para escribir. Nada bloquea la impresión.
   - Lo que se escribe aquí cambia el papel, no la venta: no se guarda nada en Supabase.
   - El diseño del documento está en comprobantes.js; aquí solo van los datos y los botones. */
window.LlenRemision = (() => {
  'use strict';
  const { $, plata, num, soloNum, sinTildes } = window.Zona, C = window.LlenComprobantes;
  const dlg = $('#dlg-rem'), form = $('#form-rem'), est = $('.estado', form), abrirWa = $('#re-abrir-wa'), faltan = $('#re-faltan'), tira = $('#re-tira');
  const TZ = { timeZone: 'America/Bogota' }, CLAVES = ['senor', 'conductor'];
  let despacho = () => null, id = null, d = null, espera = 0, pdf = null;

  const campo = (n) => form.elements[n];
  const celda = (n) => $(`[data-campo="${n}"]`, form);
  const celular = () => matchMedia('(pointer:coarse)').matches;
  // "Particular" y "Sin registrar" los pone la app cuando no se escribió un nombre
  const real = (t) => (['', 'particular', 'sin registrar'].includes(sinTildes(t).trim()) ? '' : String(t).trim());
  const datos = () => {
    const v = (n) => campo(n).value.trim();
    const valor = campo('valor').checked ? `${d.modo}: ${plata(d.valor)}` : '';
    return { numero: C.numRem(d), fecha: v('fecha'), placa: v('placa'), m3: Number(soloNum(v('m3'))) || 0, despacho: real(d.operador),
      senor: v('senor'), ciudad: v('ciudad'), conductor: v('conductor'),
      entrega: v('entrega'), salida: v('salida'), descripcion: v('descripcion'), observaciones: [v('observaciones'), valor].filter(Boolean).join(' · ') };
  };
  const papel = () => campo('papel').value;
  const decir = (t) => { est.textContent = t; };

  const pintar = () => {
    clearTimeout(espera);
    const r = datos();
    $('#re-t').textContent = `Remisión ${r.numero ? 'No. ' + r.numero : '(número pendiente)'}`;
    $('#re-previa').innerHTML = C.remisionSvg(r, papel() === 'doble');
  };
  const cambio = () => { pdf = null; abrirWa.hidden = true; decir(''); };
  const marcarFaltan = () => CLAVES.forEach((n) => celda(n).classList.toggle('rem-c--falta', !campo(n).value.trim()));

  const abrir = (cual) => {
    d = despacho(cual); if (!d) return;
    id = cual; form.reset(); cambio();
    const senor = real(d.emp), conductor = real(d.ec);
    campo('senor').value = senor; campo('conductor').value = sinTildes(conductor) === sinTildes(senor) ? '' : conductor;
    campo('fecha').value = d.fecha; campo('placa').value = d.placa; campo('m3').value = d.m3;
    campo('ciudad').value = 'Cartagena'; campo('descripcion').value = 'Suministro de agua'; campo('observaciones').value = d.vale || '';
    campo('entrega').value = new Date(d.ts).toLocaleTimeString('en-GB', { ...TZ, hour: '2-digit', minute: '2-digit' });
    // Lo que falta va arriba; lo que ya vino de la venta, en la tira. No se mueven mientras se escribe
    const sin = CLAVES.filter((n) => !campo(n).value);
    tira.prepend(...CLAVES.filter((n) => !sin.includes(n)).map(celda));
    faltan.replaceChildren(...sin.map(celda)); faltan.hidden = !sin.length;
    marcarFaltan();
    C.preparar().catch(() => {}); // deja lista la librería: compartir exige responder rápido al toque
    pintar();
    dlg.showModal(); dlg.scrollTop = 0;
    (sin.length ? campo(sin[0]) : $('#re-imprimir')).focus({ preventScroll: true });
  };
  // El número lo pone el servidor: cuando el despacho termina de subir, aparece solo
  const alActualizar = () => {
    if (!dlg.open) return;
    const n = despacho(id); if (!n || JSON.stringify(n) === JSON.stringify(d)) return;
    d = n; cambio(); pintar();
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
  let tLimpiar = 0;
  const limpiarImpresion = () => {
    clearTimeout(tLimpiar); window.removeEventListener('afterprint', trasImprimir);
    $('#rem-papel')?.remove(); $('#rem-pagina')?.remove(); document.documentElement.classList.remove('rem-imprime');
  };
  // En el celular "afterprint" puede llegar con la vista previa todavía abierta: se espera para no dejarla en blanco
  function trasImprimir() { if (celular()) tLimpiar = setTimeout(limpiarImpresion, 60000); else limpiarImpresion(); }
  const imprimir = async () => {
    const btn = $('#re-imprimir'); if (btn.getAttribute('aria-busy')) return;
    btn.setAttribute('aria-busy', 'true'); decir('');
    try {
      await esperarNumero(); if (!dlg.open) return;
      const p = papel(), svg = C.remisionSvg(datos(), p === 'doble');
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
      window.print();
    } catch (e) {
      console.warn('[Llenadero] imprimir:', e); limpiarImpresion();
      decir('No se pudo abrir la impresión. Intente de nuevo o use "Descargar PDF".');
    } finally { btn.removeAttribute('aria-busy'); }
  };

  /* ---------- PDF (se recuerda el último, para que el segundo toque comparta al instante) ---------- */
  const conPdf = async (btn, hacer) => {
    if (btn.getAttribute('aria-busy')) return;
    btn.setAttribute('aria-busy', 'true'); decir(''); abrirWa.hidden = true;
    const claveDe = () => JSON.stringify([id, papel(), datos()]);
    try {
      await esperarNumero(); if (!dlg.open) return;
      const r = datos(), clave = claveDe();
      const archivo = pdf?.clave === clave ? pdf.archivo : await C.remision(r, papel() === 'doble');
      if (!dlg.open || clave !== claveDe()) return; // se cerró o cambió mientras se hacía
      pdf = { clave, archivo };
      await hacer(archivo, r);
    } catch (e) { console.warn('[Llenadero] remisión:', e); decir('No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'); }
    finally { btn.removeAttribute('aria-busy'); }
  };
  const enlaceWa = (r) => {
    const txt = `Servisol Group: remisión${r.numero ? ' No. ' + r.numero : ''}, placa ${r.placa}, ${num(r.m3)} m³ de agua, ${r.fecha.split('-').reverse().join('/')}. Adjunto el PDF.`;
    return `https://wa.me/?text=${encodeURIComponent(txt)}`;
  };
  const enviar = async (f, r) => {
    // En el celular se comparte el archivo; en el computador se descarga y se abre el chat
    if (celular() && navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f], title: f.name }); return; }
      catch (e) {
        if (e.name === 'AbortError') return;
        if (e.name === 'NotAllowedError') return decir('El PDF ya está listo: toque otra vez "Enviar por WhatsApp (PDF)".');
      }
    }
    C.bajar(f); abrirWa.href = enlaceWa(r); abrirWa.hidden = false;
    decir('El PDF quedó en Descargas. Abra WhatsApp y adjúntelo en el chat.');
  };

  const iniciar = (o) => {
    despacho = o.despacho;
    form.addEventListener('input', (e) => {
      if (e.target.name === 'm3') e.target.value = soloNum(e.target.value);
      cambio(); marcarFaltan(); clearTimeout(espera); espera = setTimeout(pintar, 150);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); imprimir(); }); // Enter también imprime
    $('#re-wa').addEventListener('click', (e) => conPdf(e.currentTarget, enviar));
    $('#re-bajar').addEventListener('click', (e) => conPdf(e.currentTarget, (f) => C.bajar(f)));
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-cerrar]')) dlg.close(); });
    dlg.addEventListener('close', () => { clearTimeout(espera); pdf = null; limpiarImpresion(); });
  };
  return { iniciar, abrir, alActualizar };
})();
