/* Servisol Group · Servi 10: pagos persona por persona, préstamos y comprobante (supabase/110-servi10-pagos.sql)
   - La liquidación la hace js/servi10/app.js (liquidar). Aquí se le descuenta el préstamo, se marca pagada y se envía.
   - Un pago hecho guarda la liquidación tal como quedó: no se vuelve a calcular.
   - Las fechas, los estados, el mensaje, el PDF y la carpeta "Comprobantes" son los mismos de la Nómina general
     (js/nomina/calculo.js y js/nomina/certificado.js). Las cuentas de arriba se prueban con node --test pruebas/ */
(() => {
  'use strict';
  const enNode = typeof module !== 'undefined' && module.exports;
  const N = enNode ? require('../nomina/calculo.js') : window.NomCalculo;
  const PRIMERA = { anio: 2027, mes: 1, quincena: 1 };
  const dos = (n) => String(n).padStart(2, '0');
  const limites = (q) => { const m = `${q.anio}-${dos(q.mes)}-`; return q.quincena === 1 ? [m + '01', m + '15'] : [m + '16', m + N.finDeMes(q.anio, q.mes)]; };
  const mismaQ = (a, b) => a.anio === b.anio && a.mes === b.mes && a.quincena === b.quincena;

  // El bombero gana siempre el mínimo de Parámetros; el gerente, lo de su ficha
  const sueldoMes = (b, v) => Number(b?.tipo === 'gerente' ? b.salario : v?.smmlv) || 0;

  // Cuotas que le tocan en una quincena: préstamos activos hasta esa fecha
  const cuotas = (prestamos, id, q) => prestamos.filter((p) => p.bombero_id === id && p.activo && Number(p.saldo) > 0 && p.fecha <= limites(q)[1])
    .map((p) => ({ id: p.id, concepto: p.concepto, valor: Math.min(Number(p.cuota), Number(p.saldo)), saldo: Number(p.saldo) - Math.min(Number(p.cuota), Number(p.saldo)) }));

  // La liquidación con esas cuotas descontadas (las que ya tuviera se reemplazan)
  const conPrestamos = (r, lista) => {
    const prestamos = lista.filter((x) => x.valor > 0), prestamo = prestamos.reduce((t, x) => t + x.valor, 0);
    const total_desc = r.salud + r.pension + r.otros_desc + prestamo;
    return { ...r, prestamos, prestamo, total_desc, neto: r.total_pagos - total_desc };
  };

  // Quincenas sin pagar cuya fecha de pago ya llegó, desde la primera de Servi 10
  const debe = (b, pagos, hoy) => {
    if (!b || (!b.activo && !b.retiro)) return [];
    const entro = b.fecha_ingreso || String(b.creado_en || '').slice(0, 10), out = [];
    for (let q = PRIMERA; N.fechaPago(q) <= hoy; q = N.mover(q, 1)) {
      const [desde, hasta] = limites(q);
      if (entro > hasta || (b.retiro && b.retiro < desde)) continue;
      if (pagos.some((p) => p.bombero_id === b.id && mismaQ(p, q))) continue;
      out.push({ ...q, pago: N.fechaPago(q), vence: N.fechaPago(N.mover(q, 1)), neto: 0 });
    }
    return out;
  };

  // Dónde queda el comprobante dentro de la carpeta escogida: Servi 10 / 2027-01 / Nombre del empleado
  const ruta = (nombre, q, extra = '', carpeta = '') => {
    const limpio = String(nombre || '').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Empleado';
    const r = [N.carpetaMes(q), limpio + (extra ? ' ' + extra : '')];
    return carpeta.toLowerCase().replace(/[^a-z0-9]/g, '') === 'servi10' ? r : ['Servi 10', ...r]; // si ya escogió una que se llama así, no se repite
  };

  const api = { PRIMERA, limites, sueldoMes, cuotas, conPrestamos, debe, ruta };
  if (enNode) { module.exports = api; return; }

  /* =========================================================
     PANTALLA. ctx (lo da app.js): { rpc, abrir, pie, campo, q(), filas(), recargar(), lineas(r), yo, pintar() }
     ========================================================= */
  const { $, $$, esc, soloNum, num, plata, avisar, hoyStr } = window.Zona, C = window.NomCertificado;
  const METODOS = ['Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo'];
  const MOVIL = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const BADGE = { pagado: 'ok', aldia: 'ok', pendiente: 'co', debe: 'mal' };
  let ctx = null, pagos = [], prestamos = [];

  const quincena = () => { const q = ctx.q(); return { anio: q.anio, mes: q.mes, quincena: q.n }; };
  const poner = (p, pr) => { pagos = p.map((x) => ({ ...x, neto: Number(x.neto) })); prestamos = pr; };
  const pagoDe = (id, q = quincena()) => pagos.find((p) => p.bombero_id === id && mismaQ(p, q)) || null;
  const deFecha = (id, f) => pagoDe(id, N.deFecha(f));
  const hayPagos = () => pagos.some((p) => mismaQ(p, quincena()));

  /* ---------- Estado ---------- */
  // La forma que esperan las funciones de la Nómina general
  const comoN = (r, b) => ({ pagado: !!r.pago, fecha_pago: r.pago?.fecha_pago, metodo_pago: r.pago?.metodo_pago, nombre: r.nombre, tipo: 'servi10', debe: debe(b, pagos, hoyStr()) });
  const estado = (r, b) => {
    const f = comoN(r, b), pago = N.fechaPago(quincena()), e = N.estado(f, pago, hoyStr());
    return { e, html: `<span class="badge badge--${BADGE[e]}">${esc(N.textoEstado(f, pago, hoyStr()))}</span>`, plazo: N.plazo(f, pago, hoyStr()), antes: N.deudas(f, pago).filter((x) => x.pago < pago) };
  };
  const renglones = (r) => { const { pagos: p, desc } = ctx.lineas(r), t = ([a, d]) => (d ? `${a} (${d})` : a); return [...p.map((x) => [t(x), x[2], false]), ...desc.map((x) => [t(x), x[2], true])]; };
  const resumen = (rs, neto, titulo) => `<table class="q-resumen"><tbody>${rs.map(([t, v, menos]) => `<tr><td>${esc(t)}</td><td>${menos ? '- ' : ''}${plata(v)}</td></tr>`).join('')}</tbody><tfoot><tr><td>${titulo}</td><td>${plata(neto)}</td></tr></tfoot></table>`;

  /* ---------- Captura del pago (Nequi, Bancolombia…) ----------
     Se achica y se le baja la calidad. Queda guardada con el pago (supabase/111), en la carpeta al lado del comprobante,
     y el trabajador la ve en su enlace. */
  const fotos = new Map(); // por pago: la captura, o null si se sabe que no tiene
  const traerCaptura = async (p) => {
    if (fotos.has(p.id) || p.metodo_pago === 'Efectivo') return fotos.get(p.id) || null;
    try { const d = await ctx.captura(p.id), f = d ? await C.medir(d) : null; if (!fotos.has(p.id)) fotos.set(p.id, f); }
    catch (e) { console.warn('[Servi 10] captura', e); }
    return fotos.get(p.id) || null;
  };
  const pintarCaja = (caja, x) => {
    const i = $('.q-mini', caja); i.hidden = !x; if (x) i.src = x.datos;
    $('[data-x="sincaptura"]', caja).hidden = !x; $('label', caja).textContent = x ? 'Cambiar captura' : 'Anexar captura del pago';
  };
  const achicar = (archivo) => C.leerFoto(archivo, 1300, 0.5);
  const NO_ES_FOTO = 'No se pudo leer esa captura. Use una imagen JPG o PNG.';
  const cajaCaptura = (foto) => `<div class="q-foto" data-captura><label class="btn btn--claro btn--chico" for="c-foto">${foto ? 'Cambiar captura' : 'Anexar captura del pago'}</label>
    <input type="file" id="c-foto" class="oculto" accept="image/*"><button type="button" class="enlace" data-x="sincaptura"${foto ? '' : ' hidden'}>Quitar</button>
    <img alt="Captura del pago" class="q-mini"${foto ? ` src="${foto.datos}"` : ' hidden'}>
    <small>${MOVIL ? '' : 'También puede pegarla con Ctrl + V.'}</small></div>`;
  // alCambiar(foto o null)
  const oirCaptura = (g, alCambiar) => {
    const caja = $('[data-captura]', g); if (!caja) return;
    const leer = async (a) => {
      try { alCambiar(await achicar(a)); } catch (e) { console.warn('[Servi 10] captura', e); avisar(NO_ES_FOTO, 'mal'); }
    };
    $('#c-foto', g).addEventListener('change', (ev) => { const a = ev.target.files[0]; ev.target.value = ''; if (a) leer(a); });
    $('[data-x="sincaptura"]', g).addEventListener('click', (ev) => { ev.stopPropagation(); alCambiar(null); });
    g.addEventListener('paste', (ev) => {
      const a = [...(ev.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
      if (a && !caja.hidden) { ev.preventDefault(); leer(a); }
    });
  };

  /* ---------- Marcar pagado ---------- */
  const pagar = (r) => {
    const q = quincena(), hoy = hoyStr(), [, hasta] = limites(q), { antes } = estado(r, ctx.bombero(r.bombero_id));
    let fila = r, foto = null;
    const { f: g } = ctx.abrir(`<h2 id="dlg-t">Pagar a ${esc(r.nombre)}</h2>
      <p>Quincena del ${N.periodo(q)}</p>
      ${antes.length ? `<div class="alerta">Todavía falta pagarle la del ${antes.map((x) => N.fechaCorta(x.pago)).join(' y la del ')}. Aquí va a pagar la del ${N.fechaCorta(N.fechaPago(q))}.</div>` : ''}
      ${hoy < hasta ? `<div class="alerta">La quincena termina el ${N.fechaCorta(hasta)}. Si paga ahora, sus turnos quedan fijos como están en el cuadro.</div>` : ''}
      ${r.vacias ? `<div class="alerta">Tiene ${r.vacias === 1 ? '1 casilla vacía' : `${r.vacias} casillas vacías`} en el cuadro: esos días no suman horas.</div>` : ''}
      <div data-resumen></div>
      <div class="g2">
        ${ctx.campo('p-fecha', 'Fecha en que se pagó', hoy, `type="date" max="${hoy}"`)}
        <div><label for="p-metodo">Método de pago</label><select id="p-metodo" class="campo">${METODOS.map((m) => `<option${m === (r.medio_pago || 'Efectivo') ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
      </div>
      ${(r.prestamos || []).map((p, i) => ctx.campo(`p-pr${i}`, `${esc(p.concepto)}: cuota a descontar <small>(debe ${plata(p.valor + p.saldo)})</small>`, num(p.valor), `inputmode="numeric" data-plata data-prestamo="${i}"`)).join('')}
      ${cajaCaptura(null)}
      <p>Márquelo cuando el dinero ya esté entregado: después estos valores y sus turnos de esta quincena quedan fijos.</p>
      ${ctx.pie('Marcar pagado')}`, async (d) => {
      if (fila.neto < 0) throw new Error('NETO_NO_VALIDO');
      const permiso = C.carpeta.estado() === 'autorizar' ? C.carpeta.autorizar() : null; // el navegador lo exige pegado al toque
      if (permiso) await permiso;
      // Se vuelve a leer todo: si alguien cambió el cuadro o un descuento, no se paga con lo viejo
      if (!(await ctx.recargar())) throw new Error('SIN_RED');
      const ahora = mismaQ(q, quincena()) && ctx.filas().find((x) => x.bombero_id === r.bombero_id);
      if (!ahora) throw new Error('VALORES_CAMBIARON');
      if (ahora.pago) throw new Error('YA_PAGADO');
      if (conPrestamos(ahora, []).neto !== conPrestamos(r, []).neto || JSON.stringify(ahora.prestamos) !== JSON.stringify(r.prestamos)) throw new Error('VALORES_CAMBIARON');
      const liquidada = { ...fila }; delete liquidada.pago;
      await ctx.rpc('s10_marcar_pagado', { p: { bombero_id: r.bombero_id, ...q, fecha_pago: $('#p-fecha', d).value, metodo_pago: $('#p-metodo', d).value, snapshot: { ...liquidada, renglones: renglones(fila) } } });
      avisar('Pago guardado.', 'ok');
      await ctx.recargar();
      const hecho = pagoDe(r.bombero_id, q);
      if (!hecho) return true; // quedó pagado; al recargar se ve
      const captura = hecho.metodo_pago === 'Efectivo' ? null : foto;
      fotos.set(hecho.id, captura);
      if (captura) try { await subirCaptura(hecho, captura); } catch (e) { console.warn('[Servi 10] captura', e); avisar('El pago quedó guardado, pero la captura no. Anéxela otra vez aquí.', 'mal'); fotos.set(hecho.id, null); }
      certificado(hecho, true);
      return false; // la ventana sigue abierta, ahora con el comprobante
    });
    const caja = $('[data-captura]', g), metodo = () => { caja.hidden = $('#p-metodo', g).value === 'Efectivo'; };
    $('#p-metodo', g).addEventListener('change', metodo); metodo();
    oirCaptura(g, (x) => { foto = x; pintarCaja(caja, x); });
    const ver = () => { $('[data-resumen]', g).innerHTML = resumen(renglones(fila), fila.neto, 'Neto a pagar'); };
    g.addEventListener('input', (ev) => {
      if (!ev.target.closest('[data-prestamo]')) return;
      fila = conPrestamos(r, r.prestamos.map((p, i) => {
        const debia = p.valor + p.saldo, v = Math.min(Number(soloNum($(`#p-pr${i}`, g).value)) || 0, debia);
        return { ...p, valor: v, saldo: debia - v };
      }));
      ver();
    });
    ver();
  };

  const anular = (p) => ctx.abrir(`<h2 id="dlg-t">¿Anular el pago de ${esc(p.snapshot.nombre)}?</h2>
    <p>Quincena del ${N.periodo(p)} · ${plata(p.neto)}. Vuelve a quedar pendiente, se abren sus turnos en el cuadro${p.snapshot.prestamos?.length ? ', se devuelve la cuota al préstamo' : ''} y el enlace que se le haya enviado deja de servir.</p>
    ${ctx.campo('an-motivo', 'Motivo', '', 'maxlength="200"')}${ctx.pie('Anular pago')}`, async (g) => {
    await ctx.rpc('s10_anular_pago', { p_id: p.id, p_motivo: $('#an-motivo', g).value.trim() });
    await ctx.recargar(); avisar('Pago anulado.', 'ok');
  }, true);

  /* ---------- Comprobante en PDF ---------- */
  const pdfs = new Map(), guardados = new WeakMap();
  const subirCaptura = async (p, foto) => {
    await ctx.rpc('s10_guardar_captura', { p_pago: p.id, p_datos: foto?.datos || '' });
    fotos.set(p.id, foto); pdfs.delete(p.id);
  };
  const SIN_SUBIR = 'No se pudo guardar la captura. Revise la conexión e intente de nuevo.';
  const cert = (p) => ({ pagado: true, fecha_pago: p.fecha_pago, metodo_pago: p.metodo_pago, nombre: p.snapshot.nombre, tipo: 'servi10', debe: [],
    snapshot: { ...p.snapshot, puestos: ['servi10'], descuentos: p.snapshot.total_desc, nota: '' } });
  // La cédula solo si hay otro empleado con el mismo nombre
  const extra = (p) => { const igual = (t) => N.archivo(t, p).toLowerCase(); return ctx.bomberos().some((b) => b.id !== p.bombero_id && igual(b.nombre) === igual(p.snapshot.nombre)) ? p.snapshot.cedula : ''; };
  const pdfDe = (p) => {
    if (!pdfs.has(p.id)) {
      const t = traerCaptura(p).then((foto) => C.pdf(cert(p), p, N.archivo(p.snapshot.nombre, p, extra(p)), foto, window.Firma?.mia()));
      pdfs.set(p.id, t); t.catch(() => { if (pdfs.get(p.id) === t) pdfs.delete(p.id); });
    }
    return pdfs.get(p.id);
  };
  // En la carpeta queda una foto JPG liviana; el PDF es para imprimir, compartir y el enlace del trabajador
  const guardarFoto = async (file, p, otra = false) => {
    if (C.carpeta.estado() === 'autorizar') await C.carpeta.autorizar();
    if (!otra && guardados.has(file)) return guardados.get(file);
    const sitio = ruta(p.snapshot.nombre, p, extra(p), C.carpeta.nombre()), nombre = file.name.replace(/\.pdf$/, '.jpg'), captura = fotos.get(p.id);
    const r = await C.guardar(await C.jpg(cert(p), p, nombre, null, window.Firma?.mia()), sitio);
    // La captura va en su propio archivo: así, guardar otra vez el comprobante otro día no la borra
    if (captura) await C.guardar(new File([await (await fetch(captura.datos)).blob()], nombre.replace(/^Comprobante/, 'Captura'), { type: 'image/jpeg' }), sitio);
    const texto = r.texto + (captura ? ' · con la captura del pago' : '');
    guardados.set(file, texto); pintarCarpeta();
    return texto;
  };
  const sinCarpeta = () => C.carpeta.disponible && !MOVIL && C.carpeta.estado() === 'ninguna';
  const SIN_PDF = 'No se pudo preparar el PDF. Revise la conexión y vuelva a abrir esta ventana.';
  const certificado = (p, recien = false) => {
    let file = null;
    const { f: g, vigente } = ctx.abrir(`<h2 id="dlg-t">Comprobante de pago</h2>
      <p>${esc(p.snapshot.nombre)} · ${N.periodo(p)}\nPagado el ${N.fechaCorta(p.fecha_pago)} · ${esc(p.metodo_pago)}${p.pagado_por_nombre ? ` · lo marcó ${esc(p.pagado_por_nombre)}` : ''}</p>
      ${resumen(p.snapshot.renglones, p.neto, 'NETO PAGADO')}
      ${p.metodo_pago === 'Efectivo' ? '' : cajaCaptura(fotos.get(p.id))}
      <p class="alerta alerta--info" role="status" data-est>Preparando el comprobante…</p>
      <div class="q-opc">
        <button type="button" class="btn btn--rojo" data-x="guardar" disabled>${!sinCarpeta() ? (C.carpeta.estado() === 'ninguna' ? 'Descargar' : 'Guardar') : 'Escoger carpeta y guardar'}</button>
        <button type="button" class="btn btn--claro" data-x="imprimir" disabled>Imprimir</button>
        <button type="button" class="btn btn--claro" data-x="correo">Enviar por correo</button>
        <button type="button" class="btn btn--claro" data-x="whatsapp">Enviar por WhatsApp</button>
      </div>
      ${sinCarpeta() ? '<div class="q-cortos"><button type="button" class="enlace" data-x="bajar" disabled>Solo descargar</button></div>' : ''}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>
      ${ctx.yo.rol === 'admin' ? '<button type="button" class="enlace enlace--rojo borrar" data-x="anular">Anular este pago</button>' : ''}`);
    const est = (t) => { if (vigente()) $('[data-est]', g).textContent = t; else avisar(t); };
    oirCaptura(g, async (x) => {
      est('Guardando la captura…');
      try { await subirCaptura(p, x); } catch (e) { console.warn('[Servi 10] captura', e); return est(SIN_SUBIR); }
      if (!x) avisar('Captura quitada. Si ya estaba en su carpeta, ese archivo sigue ahí.');
      if (vigente()) certificado(p, !!x); // se abre de nuevo con la captura y, si hay carpeta, la guarda
    });
    traerCaptura(p).then((x) => { const caja = $('[data-captura]', g); if (caja && x && vigente()) pintarCaja(caja, x); });
    pdfDe(p).then(async (x) => {
      file = x; $$('[data-x]', g).forEach((b) => { b.disabled = false; });
      if (recien && C.carpeta.estado() === 'lista') est(await guardarFoto(x, p));
      else if (vigente()) est(guardados.get(x) || 'Comprobante listo.');
    }).catch((e) => { console.warn('[Servi 10] PDF', e); if (vigente()) est(SIN_PDF); });
    g.addEventListener('click', async (ev) => {
      const x = ev.target.closest('[data-x]')?.dataset.x; if (!x) return;
      if (x === 'correo' || x === 'whatsapp') return enviar(p, x);
      if (x === 'anular') return anular(p);
      if (x === 'imprimir') return C.imprimir(file);
      if (x === 'guardar' && sinCarpeta()) { // la primera vez se escoge; queda recordada en este computador
        try { await C.carpeta.elegir(); } catch (e) { if (e?.name !== 'AbortError') { console.warn('[Servi 10] carpeta', e); est('No se pudo usar esa carpeta. Escoja otra.'); } return; }
        pintarCarpeta(); if (vigente()) { $('[data-x="guardar"]', g).textContent = 'Guardar'; $('[data-x="bajar"]', g).hidden = true; }
      }
      try { est(await guardarFoto(file, p, true)); } catch (e) { console.warn('[Servi 10]', e); est('No se pudo guardar el comprobante. Intente de nuevo.'); }
    });
  };

  /* ---------- Correo y WhatsApp: el comprobante va como enlace, que se abre con la cédula ---------- */
  const enlaceDe = async (p) => {
    const t = await ctx.rpc('s10_enlace_certificado', { p_pago: p.id });
    return new URL(`comprobante.html?servi10#${t}`, location.href.replace(/^http:(?=\/\/(www\.)?servisol\.)/, 'https:')).href;
  };
  const enviar = (p, via) => {
    const correo = via === 'correo', app = correo ? (MOVIL ? 'el correo' : 'Gmail') : 'WhatsApp', f = cert(p), b = ctx.bombero(p.bombero_id) || {};
    let file = null, conEnlace = false, turno = 0;
    const { f: g, vigente } = ctx.abrir(`<h2 id="dlg-t">Enviar comprobante por ${correo ? 'correo' : 'WhatsApp'}</h2>
      <p>${esc(p.snapshot.nombre)}</p>
      ${correo ? ctx.campo('m-para', 'Correo', b.correo, 'type="email" inputmode="email" maxlength="120" placeholder="nombre@correo.com"')
        : ctx.campo('m-para', 'Celular', b.telefono, 'type="tel" inputmode="tel" maxlength="20" placeholder="300 000 0000"')}
      <label for="m-texto">Mensaje</label><textarea id="m-texto" class="campo" rows="10">${esc(N.mensaje(f, f.snapshot, p, hoyStr()))}</textarea>
      ${p.metodo_pago !== 'Efectivo' ? `<div class="q-foto"><label class="btn btn--claro btn--chico" for="m-foto">Anexar captura del pago</label>
        <input type="file" id="m-foto" class="oculto" accept="image/*"><button type="button" class="enlace" data-x="sinfoto" hidden>Quitar captura</button></div>` : ''}
      <p class="alerta alerta--info" role="status" data-est>Preparando el comprobante…</p>
      <button type="button" class="btn btn--rojo btn--bloque" data-x="enviar" disabled>Abrir ${app}</button>
      <div class="q-cortos">${MOVIL ? '' : '<button type="button" class="enlace" data-x="compartir" hidden>Compartir el PDF</button>'}<a class="enlace" data-x="abrir" target="_blank" rel="noopener" href="#">Abrir ${app}</a></div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`);
    const para = $('#m-para', g), texto = $('#m-texto', g), principal = $('[data-x="enviar"]', g);
    const est = (t) => { if (vigente()) $('[data-est]', g).textContent = t; else avisar(t); };
    const url = () => {
      const e = encodeURIComponent, t = e(texto.value), a = e(N.asunto(f, p)), d = para.value.trim();
      if (!correo) return `https://wa.me/${N.telefono(d)}?text=${t}`;
      return MOVIL ? `mailto:${e(d)}?subject=${a}&body=${t}` : `https://mail.google.com/mail/?view=cm&fs=1&to=${e(d)}&su=${a}&body=${t}`;
    };
    const valido = () => {
      const d = para.value.trim(), ok = correo ? N.correoValido(d) : N.telefono(d).length >= 11;
      if (!ok) { est(correo ? 'Escriba un correo válido.' : 'Escriba un celular de 10 números.'); para.focus(); }
      return ok;
    };
    const puede = () => !!file && !!navigator.canShare?.({ files: [file] }), comparte = () => MOVIL && puede();
    const compartir = async () => {
      if (correo && para.value.trim()) navigator.clipboard?.writeText(para.value.trim()).catch(() => {});
      try { await navigator.share({ files: [file], title: N.asunto(f, p), text: texto.value }); }
      catch (e) { if (e?.name !== 'AbortError') est('No se pudo compartir. Descargue el comprobante y adjúntelo.'); }
    };
    const enlace = enlaceDe(p).then((u) => {
      conEnlace = true;
      if (texto.value.includes(N.ADJUNTO)) texto.value = texto.value.replace(N.ADJUNTO, () => N.textoEnlace(u));
      else texto.value = `${texto.value.trimEnd()}\n\n${N.textoEnlace(u)}`;
    }).catch((e) => console.warn('[Servi 10] enlace', e));
    const queda = () => (!conEnlace ? (p.snapshot.cedula ? 'No se pudo crear el enlace' : 'Sin cédula en la ficha no hay enlace') + `: adjunte en ${app} los archivos que se guardan de este pago.`
      : `${fotos.get(p.id) ? 'El comprobante y la captura ya van' : 'El comprobante ya va'} en el enlace del mensaje: no tiene que adjuntar nada.`);
    const alistar = () => {
      const mio = ++turno;
      file = null; principal.disabled = true;
      Promise.all([pdfDe(p), enlace]).then(([x]) => {
        if (mio !== turno) return;
        const foto = !!fotos.get(p.id);
        if ($('#m-foto', g)) { $('[data-x="sinfoto"]', g).hidden = !foto; $('[for="m-foto"]', g).textContent = foto ? 'Cambiar captura' : 'Anexar captura del pago'; }
        file = x; principal.disabled = false;
        if (!vigente()) return;
        if (comparte()) principal.textContent = 'Compartir el PDF';
        if ($('[data-x="compartir"]', g)) $('[data-x="compartir"]', g).hidden = !puede();
        est((foto && comparte() ? 'La captura va en la segunda hoja del PDF. ' : '') + (comparte() ? (correo ? 'El correo queda copiado: elija su app de correo y péguelo en "Para".' : 'Elija WhatsApp y el contacto.') : queda()));
      }).catch((e) => { console.warn('[Servi 10] PDF', e); if (mio === turno && vigente()) est(SIN_PDF); });
    };
    const ponerFoto = async (foto) => {
      try { await subirCaptura(p, foto); } catch (e) { console.warn('[Servi 10] captura', e); principal.disabled = !file; return est(SIN_SUBIR); }
      alistar();
    };
    alistar();
    $('#m-foto', g)?.addEventListener('change', async (ev) => {
      const i = ev.target, archivo = i.files[0]; if (!archivo) return;
      est('Preparando la captura…'); principal.disabled = true;
      try { await ponerFoto(await achicar(archivo)); }
      catch (e) { console.warn('[Servi 10] foto', e); principal.disabled = !file; est(NO_ES_FOTO); }
      i.value = '';
    });
    g.addEventListener('click', async (ev) => {
      const bt = ev.target.closest('[data-x]'); if (!bt) return;
      const x = bt.dataset.x;
      if (x === 'sinfoto') return ponerFoto(null);
      if (x === 'abrir') { if (valido()) bt.href = url(); else ev.preventDefault(); return; }
      if (x === 'compartir' || comparte()) return compartir();
      if (!valido()) return;
      const w = window.open(url(), '_blank'); // antes de guardar: si no, el navegador la bloquea
      if (w) try { w.opener = null; } catch {}
      const bloqueada = w || MOVIL ? '' : ` El navegador bloqueó la ventana: toque "Abrir ${app}".`;
      try { est(`${queda()} ${await guardarFoto(file, p)}.${bloqueada}`); } catch (e) { console.warn('[Servi 10]', e); est('No se pudo guardar el comprobante. Intente de nuevo.'); }
    });
  };

  /* ---------- Carpeta de comprobantes de Servi 10: la que escoja la persona, aparte de la de la Nómina general ---------- */
  const pintarCarpeta = () => {
    const b = $('#n-carpeta'), e = C.carpeta.estado();
    b.hidden = MOVIL; b.dataset.e = e;
    $('span', b).textContent = e === 'ninguna' ? 'Escoger carpeta' : `Carpeta: ${C.carpeta.nombre()}`;
    b.title = e === 'lista' ? `Vinculada: ${C.carpeta.nombre()}` : e === 'autorizar' ? 'Tóquela para escoger la carpeta o seguir con la de antes' : 'Elegir en qué carpeta se guardan los comprobantes';
  };
  const elegirCarpeta = async () => {
    try { await C.carpeta.elegir(); avisar(`Los comprobantes se guardarán en: ${C.carpeta.nombre()}`, 'ok'); $('#dlg').close(); }
    catch (e) { if (e?.name !== 'AbortError') { console.warn('[Servi 10] carpeta', e); avisar('No se pudo vincular esa carpeta. Elija otra.', 'mal'); } }
    pintarCarpeta();
  };
  const tocarCarpeta = () => {
    const e = C.carpeta.estado();
    if (!C.carpeta.disponible) return avisar('Este navegador no deja escoger carpeta: los comprobantes quedan en Descargas. Abra la página en Chrome o Edge.', 'mal');
    if (e === 'ninguna') return elegirCarpeta();
    const { f: g } = ctx.abrir(`<h2 id="dlg-t">Carpeta de comprobantes</h2>
      <p>${e === 'lista' ? 'Vinculada' : 'Guardada de antes, sin autorizar'}: <b>${esc(C.carpeta.nombre())}</b>\nSe guardan en JPG, por mes y empleado: ${esc([C.carpeta.nombre(), ...ruta('Nombre del empleado', quincena(), '', C.carpeta.nombre())].join('/'))}/</p>
      <div class="q-opc"><button type="button" class="btn btn--rojo" data-x="otra">Escoger otra carpeta</button>${e === 'autorizar' ? `<button type="button" class="btn btn--claro" data-x="usar">Seguir usando ${esc(C.carpeta.nombre())}</button>` : ''}<button type="button" class="btn btn--claro" data-x="quitar">Desvincular</button></div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, null, true);
    g.addEventListener('click', async (ev) => {
      const x = ev.target.closest('[data-x]')?.dataset.x;
      if (x === 'otra') elegirCarpeta();
      if (x === 'usar') { const ok = await C.carpeta.autorizar(); pintarCarpeta(); $('#dlg').close(); avisar(ok ? 'Carpeta autorizada.' : 'No se dio el permiso. Escoja otra carpeta.', ok ? 'ok' : 'mal'); }
      if (x === 'quitar') { await C.carpeta.quitar(); pintarCarpeta(); $('#dlg').close(); avisar('Carpeta desvinculada. Sus archivos siguen ahí.'); }
    });
  };

  /* ---------- Préstamos ---------- */
  const listaPrestamos = () => {
    const act = prestamos.filter((p) => p.activo), nombre = (id) => ctx.bombero(id)?.nombre || '—';
    const { f: g } = ctx.abrir(`<h2 id="dlg-t">Préstamos y anticipos</h2>
      <p>La cuota se descuenta sola al marcar cada pago, hasta terminar el saldo.</p>
      ${act.length ? `<ul class="n-nov">${act.map((p) => `<li><span><b>${esc(nombre(p.bombero_id))}</b><br>${esc(p.concepto)} · debe ${plata(p.saldo)} de ${plata(p.valor)} · cuota ${plata(Math.min(p.cuota, p.saldo))}</span><button type="button" class="enlace" data-pr="${esc(p.id)}">Cambiar</button></li>`).join('')}</ul>` : '<p class="vacio">Nadie debe préstamos.</p>'}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="button" class="btn btn--rojo" data-nuevo-pr>Nuevo préstamo</button></div>`);
    g.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-nuevo-pr]')) return nuevoPrestamo();
      const b = ev.target.closest('[data-pr]'); if (b) editarPrestamo(prestamos.find((p) => p.id === b.dataset.pr));
    });
  };
  const nuevoPrestamo = () => {
    const { f: g } = ctx.abrir(`<h2 id="dlg-t">Nuevo préstamo</h2>
      <div class="g2"><div><label for="pr-emp">Empleado</label><select id="pr-emp" class="campo">${ctx.bomberos().filter((b) => b.activo).map((b) => `<option value="${esc(b.id)}">${esc(b.nombre)}</option>`).join('')}</select></div>
        ${ctx.campo('pr-concepto', 'Concepto', 'Préstamo', 'maxlength="80"')}</div>
      <div class="g2">${ctx.campo('pr-valor', 'Valor total', '', 'inputmode="numeric" data-plata placeholder="$"')}
        ${ctx.campo('pr-cuota', 'Cuota por quincena', '', 'inputmode="numeric" data-plata placeholder="$"')}</div>
      ${ctx.campo('pr-fecha', 'Fecha del préstamo <small>(se descuenta desde esa quincena)</small>', hoyStr(), 'type="date"')}
      <p class="ayuda" data-cuantas></p>
      ${ctx.pie('Guardar préstamo')}`, async (d) => {
      const v = (id) => $(id, d).value.trim();
      await ctx.rpc('s10_guardar_prestamo', { p: { bombero_id: v('#pr-emp'), concepto: v('#pr-concepto'), valor: soloNum(v('#pr-valor')), cuota: soloNum(v('#pr-cuota')), fecha: v('#pr-fecha') } });
      await ctx.recargar(); avisar('Préstamo guardado.', 'ok'); listaPrestamos();
      return false;
    });
    g.addEventListener('input', () => {
      const t = Number(soloNum($('#pr-valor', g).value)), c = Number(soloNum($('#pr-cuota', g).value)), n = c ? Math.ceil(t / c) : 0;
      $('[data-cuantas]', g).textContent = t && c && c <= t ? `Se termina en ${n} ${n === 1 ? 'quincena' : 'quincenas'}${t % c ? `; la última de ${plata(t % c)}` : ''}.` : '';
    });
  };
  const editarPrestamo = (p) => {
    const { f: g } = ctx.abrir(`<h2 id="dlg-t">${esc(p.concepto)} de ${esc(ctx.bombero(p.bombero_id)?.nombre || '')}</h2>
      <p>Debe ${plata(p.saldo)} de ${plata(p.valor)}.</p>
      ${ctx.campo('pr-cuota', 'Cuota por quincena', num(Math.min(p.cuota, p.saldo)), 'inputmode="numeric" data-plata')}
      ${ctx.pie('Guardar cuota')}
      <button type="button" class="enlace enlace--rojo borrar" data-terminar>Dejar de descontarlo</button>`, async (d) => {
      await ctx.rpc('s10_guardar_prestamo', { p: { id: p.id, cuota: soloNum($('#pr-cuota', d).value) } });
      await ctx.recargar(); avisar('Cuota cambiada.', 'ok'); listaPrestamos();
      return false;
    }, true);
    $('[data-terminar]', g).addEventListener('click', () => ctx.abrir(`<h2 id="dlg-t">¿Dejar de descontar este préstamo?</h2>
      <p>${esc(p.concepto)} · todavía debe ${plata(p.saldo)}. Úselo si lo pagó por fuera, se le perdonó o se registró por error.</p>
      ${ctx.campo('pr-motivo', 'Motivo', '', 'maxlength="200"')}${ctx.pie('Dejar de descontar')}`, async (d) => {
      await ctx.rpc('s10_terminar_prestamo', { p_id: p.id, p_motivo: $('#pr-motivo', d).value.trim() });
      await ctx.recargar(); avisar('Préstamo terminado.', 'ok'); listaPrestamos();
      return false;
    }, true));
  };

  const iniciar = (c) => {
    ctx = c;
    $('#n-prestamos').addEventListener('click', listaPrestamos);
    $('#n-carpeta').addEventListener('click', tocarCarpeta);
    C.carpeta.iniciar('servi10').then(pintarCarpeta);
    document.addEventListener('mi-firma', () => pdfs.clear()); // los comprobantes se arman de nuevo con la firma actual
  };
  window.S10Pagos = { ...api, iniciar, poner, pagoDe, deFecha, hayPagos, estado, cuotasDe: (id, q) => cuotas(prestamos, id, q), quincena, pagosDeQ: () => pagos.filter((p) => mismaQ(p, quincena())), pagar, certificado, enviar };
})();
