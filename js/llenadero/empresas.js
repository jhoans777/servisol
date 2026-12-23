/* Servisol Group · Llenadero · Clientes → Empresas: deuda, pagos, estado de cuenta y comprobante de pago.
   - Solo administrador y gerente del llenadero. La seguridad real está en Supabase (supabase/55-llenadero-empresas-pagos.sql).
   - El valor de un pago lo suma el servidor con los despachos pendientes; aquí nunca se manda como valor, solo lo que se
     veía en pantalla, para que avise si la deuda cambió mientras tanto.
   - Cuida el tráfico: se consulta al abrir la pestaña, al abrir una empresa y al guardar o anular. Nunca en la lectura de cada 20 s.
   - La lista se pinta dentro de placas.js; los dos papeles se dibujan en cuenta.js. */
window.LlenEmpresas = (() => {
  'use strict';
  const { $, $$, esc, plata, num, plural, hoyStr, ocupado, rpc, errores } = window.Zona, Cap = window.LlenCapacidad, D = window.LlenCuenta, V = window.LlenPagoViajes;
  const cifra = (n) => String(n).padStart(4, '0');
  const chapa = (p) => `<span class="cap-chapa">${esc(Cap.placaDisplay(p))}</span>`;
  const sinPermiso = 'Solo el administrador o el gerente del llenadero pueden ver la deuda y registrar pagos.';
  const mensaje = errores({
    SIN_PERMISO: sinPermiso, SIN_DEUDA: 'Ya no hay nada pendiente por pagar: revise el historial de pagos.',
    VALOR_NO_VALIDO: 'Lo que pagaron no puede ser más de lo que deben los viajes marcados.',
    VALOR_CAMBIO: 'Los viajes cambiaron mientras tanto. Revise el nuevo total y guarde otra vez.',
    FALTA_VIAJE: 'Marque al menos un viaje.', FECHA_NO_VALIDA: 'La fecha de pago no puede ser un día futuro.', FALTA_METODO: 'Elija el método de pago.',
    FALTA_MOTIVO: 'Escriba el motivo de la anulación.', YA_ANULADO: 'Ese pago ya estaba anulado.', NO_EXISTE: 'Ese pago ya no existe.',
  }, { etiqueta: 'Llenadero', instalar: 'Falta ejecutar en Supabase el archivo 68-llenadero-pagar-viajes.sql y recargar.',
    sinRed: 'No se pudo conectar. Revise la señal e intente de nuevo.' });

  let ctx = null;             // lo pasa app.js: { sb, S, avisar, normCliente, mapDesp, botonRem, repintar }
  let filtro = 'deuda', lista = null, error = '', cargando = false;
  let abierta = null, det = null, todos = false; // empresa abierta (clave), su detalle, y si se ven todos los despachos
  let vez = 0;                // solo vale la última respuesta pedida
  const n = (v) => Number(v) || 0;

  /* ---------- Datos ---------- */
  const pedir = async (nombre, datos, guardar) => {
    const mio = ++vez; cargando = true; error = ''; ctx.repintar();
    try { const r = await rpc(ctx.sb(), nombre, datos, 20000); if (mio === vez) guardar(r); return mio === vez; }
    catch (e) { if (mio === vez) error = mensaje(e); return false; }
    finally { if (mio === vez) { cargando = false; ctx.repintar(); } }
  };
  const cargarLista = () => pedir('llen_resumen_empresas', {}, (r) => { lista = r || []; });
  const cargarDetalle = () => { const cual = abierta; return pedir('llen_detalle_empresa', { p_empresa_norm: cual }, (r) => { if (abierta === cual) det = r; }); };
  const refrescar = () => (abierta ? cargarDetalle() : cargarLista());
  const abrir = (norm) => { abierta = norm; det = null; todos = false; cargarDetalle(); window.scrollTo(0, 0); };
  const verLista = () => { abierta = null; det = null; };
  // El correo y el teléfono se guardan en llen_clientes (placas.js): si esa lista ya está en memoria, manda ella
  const dato = (e, k) => { const s = ctx.S(); return (s.clientesListo && s.clientesOk ? s.clientes.find((c) => c.norm === e.empresa_norm)?.[k] : e[k]) || ''; };
  const correo = (e) => dato(e, 'correo'), telefono = (e) => dato(e, 'telefono');
  const despacho = (id) => { const d = det?.despachos.find((x) => x.id === id); return d && ctx.mapDesp(d); };

  /* ---------- Lista ---------- */
  const saldo = (v) => (n(v) > 0 ? `<b class="emp-debe">${plata(v)}</b>` : '<span class="badge badge--ok">Al día</span>');
  const lapiz = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>';
  const celContacto = (e) => {
    if (window.LlenPlacas.esParticular(e.empresa)) return '<span class="cli-no">No aplica</span>';
    const c = correo(e), t = telefono(e), falta = (x) => `<span class="cli-no">${x}</span>`;
    return `<button type="button" class="emp-correo" data-emp-correo="${esc(e.empresa)}" aria-label="Editar correo y teléfono de ${esc(e.empresa)}${c || t ? `: ${esc([c, t].filter(Boolean).join(', '))}` : ''}"><span class="emp-datos">${
      c || t ? `${c ? `<span title="${esc(c)}">${esc(c)}</span>` : falta('Agregar correo')}${t ? `<span>${esc(t)}</span>` : falta('Agregar teléfono')}` : falta('Agregar correo y teléfono')}</span>${lapiz}</button>`;
  };
  const filaEmpresa = (e) => `<tr>
      <td class="emp-nom"><b>${esc(e.empresa)}</b>${e.despachos_pendientes ? `<small>${plural(e.despachos_pendientes, 'despacho', 'despachos')} por pagar</small>` : ''}</td>
      <td data-t="Contacto">${celContacto(e)}</td><td class="n" data-t="Placas">${num(e.cantidad_placas)}</td>
      <td class="n" data-t="Total crédito">${plata(e.total_credito)}</td><td class="n" data-t="Pagado">${plata(e.total_pagado)}</td>
      <td class="n" data-t="Saldo pendiente">${saldo(e.saldo_pendiente)}</td>
      <td class="emp-ver">${n(e.saldo_pendiente) > 0 ? `<button type="button" class="cli-btn emp-pagar" data-emp-pagar-de="${esc(e.empresa_norm)}" aria-label="Registrar pago de ${esc(e.empresa)}">Registrar pago</button>` : ''}<button type="button" class="cli-btn" data-emp-ver="${esc(e.empresa_norm)}" aria-label="Ver la cuenta de ${esc(e.empresa)}">Ver cuenta</button></td></tr>`;
  const htmlLista = (qt, q) => {
    if (!lista) return '';
    const grupos = { deuda: lista.filter((e) => n(e.saldo_pendiente) > 0), aldia: lista.filter((e) => !(n(e.saldo_pendiente) > 0)), todas: lista };
    $$('[data-emp-filtro]').forEach((b) => {
      const f = b.dataset.empFiltro; b.setAttribute('aria-pressed', String(f === filtro));
      b.innerHTML = `${{ deuda: 'Con deuda', aldia: 'Al día', todas: 'Todas' }[f]} <small>${grupos[f].length}</small>`;
    });
    const ls = grupos[filtro].filter((e) => !qt || [e.empresa, correo(e)].some((t) => ctx.normCliente(t).includes(qt)) || window.LlenEmpresaCampo.tieneTelefono(telefono(e), qt) || (q && e.placas.some((p) => p.includes(q))));
    if (!ls.length) return `<p class="vacio">${qt ? 'Ninguna empresa coincide.' : filtro === 'deuda' ? 'Ninguna empresa debe.' : 'No hay empresas en esta lista.'}</p>`;
    return `<table class="emp-tabla"><thead><tr><th scope="col">Empresa</th><th scope="col">Correo y teléfono</th>${['Placas', 'Total crédito', 'Pagado', 'Saldo pendiente'].map((t) => `<th scope="col" class="n">${t}</th>`).join('')}<th></th></tr></thead><tbody>${ls.map(filaEmpresa).join('')}</tbody></table>`;
  };

  /* ---------- Una empresa ---------- */
  const VER = 30;
  const filaPlaca = (p) => `<div class="fila">${chapa(p.placa)}<div class="fila__d"><b>${plural(p.viajes, 'viaje', 'viajes')} · ${num(p.m3)} m³</b><small>${p.capacidad == null ? 'Sin capacidad registrada' : `Capacidad ${Cap.fmtM3(Number(p.capacidad))}`}</small></div>
      <div class="fila__v">${n(p.pendiente) > 0 ? `<b class="emp-debe">${plata(p.pendiente)}</b><small>${plural(p.viajes_pendientes, 'viaje', 'viajes')} por pagar</small>` : '<span class="badge badge--ok">Al día</span>'}</div></div>`;
  const filaDespacho = (d) => `<div class="fila emp-desp">${chapa(d.placa)}<div class="fila__d"><b>${D.fecha(d.fecha)}</b><small>No. ${cifra(d.numero)} · ${num(d.m3)} m³${d.vale ? ' · ' + esc(d.vale) : ''}</small></div>
      <div class="fila__v"><b>${plata(V.debe(d))}</b>${n(d.abonado) > 0 ? `<small>de ${plata(d.valor)} · abonó ${plata(d.abonado)}</small>` : ''}</div><div class="fila__acc">${ctx.botonRem(d)}</div></div>`;
  const filaPago = (p) => {
    const anulado = p.estado === 'anulado';
    return `<div class="fila emp-pago${anulado ? ' emp-pago--anulado' : ''}"><div class="fila__d"><b>No. ${cifra(p.numero)} · ${D.fecha(p.fecha_pago)} <span class="badge ${anulado ? 'badge--mal' : 'badge--ok'}">${anulado ? 'Anulado' : 'Activo'}</span></b>
        <small>${p.tipo === 'abono' ? '<b>Abono</b> · ' : ''}${p.viajes ? `${plural(p.viajes, 'viaje', 'viajes')} ${V.dias(p.desde, p.hasta)} · ` : ''}${p.tipo === 'todo' ? 'Todo lo pendiente' : 'Placas: ' + p.placas.map((x) => esc(Cap.placaDisplay(x))).join(', ')} · ${esc(p.metodo)}${p.referencia ? ' · Ref. ' + esc(p.referencia) : ''}</small>
        ${p.nota ? `<small>${esc(p.nota)}</small>` : ''}${p.registro ? `<small>Registró ${esc(p.registro)}</small>` : ''}${anulado ? `<small class="emp-motivo">Anulado${p.anulo ? ' por ' + esc(p.anulo) : ''}: ${esc(p.motivo_anulacion)}</small>` : ''}</div>
      <div class="fila__v"><b>${plata(p.valor_total)}</b></div>
      <div class="emp-pago__acc"><button type="button" class="cli-btn" data-emp-comp="${p.id}" aria-label="Comprobante No. ${cifra(p.numero)}">Comprobante</button>${anulado ? '' : `<button type="button" class="cli-btn emp-anular" data-emp-anular="${p.id}" aria-label="Anular el pago No. ${cifra(p.numero)}">Anular</button>`}</div></div>`;
  };
  const tarjeta = (t, v, clase = '') => `<div class="kpi ${clase}"><small>${t}</small><b>${v}</b></div>`;
  const htmlDetalle = () => {
    const volver = '<button type="button" class="enlace emp-volver" data-emp-volver>← Empresas</button>';
    if (!det) return volver;
    const debe = n(det.saldo_pendiente) > 0, ds = todos ? det.despachos : det.despachos.slice(0, VER);
    return `${volver}
      <div class="emp-cab"><div><h2>${esc(det.empresa)}</h2>${celContacto(det)}</div>
        <div class="emp-botones">${debe ? '<button type="button" class="btn btn--rojo" data-emp-pagar>Registrar pago</button>' : ''}<button type="button" class="btn btn--claro" data-emp-estado>Estado de cuenta</button></div></div>
      <div class="emp-kpis">${tarjeta('Total crédito', plata(det.total_credito))}${tarjeta('Pagado', plata(det.total_pagado))}${tarjeta('Saldo pendiente', debe ? plata(det.saldo_pendiente) : 'Al día', debe ? 'emp-kpi--debe' : 'emp-kpi--ok')}</div>
      <h3 class="t-sec">Placas de la empresa</h3>
      <div class="tarjeta lista">${det.placas.map(filaPlaca).join('') || '<p class="vacio">Aún no tiene placas a crédito.</p>'}</div>
      <h3 class="t-sec">Despachos pendientes <small>${det.despachos.length}</small></h3>
      <div class="tarjeta lista">${ds.map(filaDespacho).join('') || '<p class="vacio">No hay despachos por pagar.</p>'}${det.despachos.length > ds.length ? `<button type="button" class="enlace" data-emp-todos>Ver los ${det.despachos.length}</button>` : ''}</div>
      <h3 class="t-sec">Historial de pagos</h3>
      <div class="tarjeta lista">${det.pagos.map(filaPago).join('') || '<p class="vacio">Todavía no hay pagos.</p>'}</div>`;
  };

  // Lo llama placas.js cada vez que repinta; si nada cambió no toca la pantalla (no se pierde el foco)
  let ultimo = '';
  const pintar = (cont, qt, q) => {
    const datos = abierta ? htmlDetalle() : htmlLista(ctx.normCliente(qt), q), vacia = abierta ? !det : !lista;
    const h = (error ? `<div class="alerta alerta--mal">${esc(error)}<button type="button" class="enlace" data-emp-reintentar>Intentar de nuevo</button></div>` : '') + datos + (vacia && cargando ? '<p class="vacio">Cargando…</p>' : '');
    if (h === ultimo && cont.firstElementChild?.matches('.emp')) return;
    ultimo = h; cont.innerHTML = `<div class="emp">${h}</div>`;
  };

  /* ---------- Registrar pago ---------- */
  const dlgPago = $('#dlg-pago'), fPago = $('#form-pago'), dlgAn = $('#dlg-anular'), fAn = $('#form-anular');
  const decir = (f, t) => { $('.estado', f).textContent = t; };
  // Se escoge un grupo (por fechas, por placas o todo) y de ahí se quita el viaje que no paguen
  let tipo = 'fechas', dia = 'ayer', desde = '', hasta = '', marcadas = new Set(), quitados = new Set(), parte = false, anulando = null;
  const conDeuda = () => det.placas.filter((p) => n(p.pendiente) > 0);
  const enGrupo = () => V.grupo(det.despachos, { tipo, desde, hasta, placas: marcadas }, Cap.normPlaca);
  const escogidos = () => enGrupo().filter((d) => !quitados.has(d.id));
  const nombreDia = (f) => { const [hoy] = V.rango('hoy', hoyStr()), [ayer] = V.rango('ayer', hoyStr()); return `${f === hoy ? 'Hoy, ' : f === ayer ? 'Ayer, ' : ''}${D.fecha(f)}`; };
  const entregaron = () => Number($('#pg-monto').value.replace(/\D/g, '')) || 0;
  // Total, frase del resultado y botón: se actualiza al marcar, sin repintar la lista. Devuelve lo que deben los viajes marcados
  const totalPago = () => {
    const l = escogidos(), g = enGrupo().length, suma = V.suma(l), monto = parte ? entregaron() : suma, mal = parte && monto > suma, queda = n(det.saldo_pendiente) - monto;
    $('#pg-cuantos').textContent = `Total · ${plural(l.length, 'viaje', 'viajes')}`; $('#pg-total').textContent = plata(suma);
    $$('[data-pg-cuanto]', fPago).forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.pgCuanto === 'parte') === parte)));
    $('#pg-parte').hidden = !parte; $('#pg-monto').toggleAttribute('aria-invalid', mal);
    const saldoQueda = queda > 0 ? `Queda debiendo <b>${plata(queda)}</b>.` : '<b>Queda al día.</b>', caja = $('#pg-queda');
    caja.classList.toggle('pg-queda--mal', mal);
    if (!l.length) caja.textContent = 'Marque al menos un viaje.';
    else if (mal) caja.innerHTML = `Los viajes marcados suman <b>${plata(suma)}</b>. Si pagaron más, marque más viajes.`;
    else if (!parte || monto === suma) caja.innerHTML = `Paga <b>${plata(suma)}</b> de ${plural(l.length, 'viaje', 'viajes')} ${V.diasDe(l)}. ${saldoQueda}`;
    else if (!monto) caja.textContent = 'Escriba cuánto pagaron.';
    else {
      const r = V.repartir(l, monto), de = r.parte && `${esc(Cap.placaDisplay(r.parte.viaje.placa))} (No. ${cifra(r.parte.viaje.numero)})`;
      caja.innerHTML = `Abona <b>${plata(monto)}</b>: ${[r.completos && `${plural(r.completos, 'viaje completo', 'viajes completos')}`, r.parte && `${plata(r.parte.paga)} al viaje de ${de}, que queda debiendo ${plata(r.parte.debe)}`].filter(Boolean).join(' y ')}. ${saldoQueda}`;
    }
    const t = $('#pg-todos'); t.hidden = g < 2; t.textContent = l.length === g ? 'Quitar todos' : 'Marcar todos';
    caja.innerHTML = caja.innerHTML.replace(/\$ (?=\d)/g, '$$&nbsp;'); // que el $ no quede solo al final del renglón
    $('#pg-guardar').disabled = !(monto > 0) || mal || !l.length;
    return suma;
  };
  const pintarPago = () => {
    const l = enGrupo(), lista = $('#pg-placas'), arriba = lista.scrollTop;
    $$('[data-pg-tipo]', fPago).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pgTipo === tipo)));
    $$('[data-pg-dia]', fPago).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pgDia === dia)));
    $('#pg-dias').hidden = tipo !== 'fechas'; $('#pg-rango').hidden = tipo !== 'fechas' || dia !== 'otras'; $('#pg-cuales').hidden = tipo !== 'placas';
    $('#pg-cuales').innerHTML = tipo !== 'placas' ? '' : conDeuda().map((p) => `<button type="button" class="chip" data-pg-placa="${esc(p.placa)}" aria-pressed="${marcadas.has(p.placa)}">${esc(Cap.placaDisplay(p.placa))}<small>${plural(p.viajes_pendientes, 'viaje', 'viajes')}</small></button>`).join('');
    let ultimo = '';
    lista.innerHTML = l.map((d) => {
      const titulo = d.fecha === ultimo ? '' : `<div class="pg-dia">${nombreDia(d.fecha)}</div>`; ultimo = d.fecha;
      return `${titulo}<label class="pg-placa"><input type="checkbox" data-pg-viaje="${esc(d.id)}"${quitados.has(d.id) ? '' : ' checked'}>${chapa(d.placa)}<span>${num(d.m3)} m³ <i>No. ${cifra(d.numero)}</i></span><b>${plata(V.debe(d))}${n(d.abonado) > 0 ? `<small>de ${plata(d.valor)}</small>` : ''}</b></label>`;
    }).join('') || `<p class="vacio">${tipo === 'placas' ? 'Toque las placas que van a pagar.' : dia === 'otras' && !(desde && hasta) ? 'Escoja desde qué día hasta qué día.'
      : `${{ hoy: 'Hoy', ayer: 'Ayer', semana: 'Esta semana', otras: 'En esas fechas' }[dia]} no hay viajes por pagar. Escoja otras fechas.`}</p>`;
    lista.scrollTop = arriba;
    return totalPago();
  };
  const ponerDia = (cual) => {
    dia = cual; quitados.clear();
    if (cual !== 'otras') [desde, hasta] = V.rango(cual, hoyStr());
    $('#pg-desde').value = desde; $('#pg-hasta').value = hasta;
  };
  const abrirPago = () => {
    if (!det || !(n(det.saldo_pendiente) > 0)) return;
    fPago.reset(); tipo = 'fechas'; marcadas = new Set(); parte = false; ponerDia('ayer'); decir(fPago, '');
    $('#pg-t').textContent = `Pago de ${det.empresa}`; $('#pg-debe').textContent = `Debe en total ${plata(det.saldo_pendiente)}`;
    ['#pg-fecha', '#pg-desde', '#pg-hasta'].forEach((x) => { $(x).max = hoyStr(); }); $('#pg-fecha').value = hoyStr();
    pintarPago(); dlgPago.showModal(); dlgPago.scrollTop = 0; $('[data-pg-tipo=fechas]').focus({ preventScroll: true });
  };
  // Desde la lista de empresas: abre la empresa y de una vez la ventana de pago
  const pagarDe = async (norm) => { abierta = norm; det = null; todos = false; window.scrollTo(0, 0); if (await cargarDetalle() && abierta === norm && det) abrirPago(); };
  const guardarPago = async (e) => {
    e.preventDefault();
    const b = $('#pg-guardar'); if (b.disabled || b.getAttribute('aria-busy')) return;
    const f = $('#pg-fecha').value;
    if (!f || f > hoyStr()) { decir(fPago, 'Elija qué día pagaron: hoy o un día anterior.'); return $('#pg-fecha').focus(); }
    const ids = escogidos().map((d) => d.id), esperado = totalPago(), cual = abierta;
    ocupado(b, true); decir(fPago, '');
    try {
      const g = await rpc(ctx.sb(), 'llen_pagar_viajes', { p_empresa_norm: cual, p_ids: ids, p_fecha_pago: f,
        p_metodo: $('#pg-metodo').value, p_referencia: $('#pg-ref').value, p_nota: $('#pg-nota').value, p_esperado: esperado, p_valor: parte ? entregaron() : null }, 25000);
      dlgPago.close(); lista = null;
      abrirDoc(datosPago(g), `Pago No. ${cifra(g.numero)} guardado por ${plata(g.valor_total)}.`);
      if (abierta === cual) cargarDetalle();
    } catch (err) {
      const t = mensaje(err), red = /fetch|network|timeout|abort/i.test(String(err?.message));
      // Puede que sí se haya guardado y solo se perdiera la respuesta: se vuelve a leer la deuda antes de otro intento
      const ok = abierta === cual && await cargarDetalle();
      if (ok && dlgPago.open) { const hay = new Set(conDeuda().map((p) => p.placa)); marcadas.forEach((p) => { if (!hay.has(p)) marcadas.delete(p); }); pintarPago(); }
      decir(fPago, red ? 'No llegó la confirmación del servidor. Cierre y revise el historial de pagos antes de guardar otra vez.' : t);
    } finally { ocupado(b, false); if (det && dlgPago.open) totalPago(); }
  };

  /* ---------- Anular ---------- */
  const abrirAnular = (id) => {
    anulando = det?.pagos.find((p) => p.id === id); if (!anulando) return;
    fAn.reset(); decir(fAn, '');
    $('#an-t').textContent = `Anular pago No. ${cifra(anulando.numero)}`;
    $('#an-txt').textContent = `${plata(anulando.valor_total)} de ${det.empresa}. Sus despachos vuelven a quedar pendientes. El pago sigue en el historial como anulado.`;
    dlgAn.showModal(); $('#an-motivo').focus();
  };
  const guardarAnular = async (e) => {
    e.preventDefault();
    const b = $('[type=submit]', fAn), motivo = $('#an-motivo').value.trim(), p = anulando; if (!p || b.getAttribute('aria-busy')) return;
    if (motivo.length < 3) { decir(fAn, 'Escriba el motivo de la anulación.'); return $('#an-motivo').focus(); }
    ocupado(b, true); decir(fAn, '');
    try {
      await rpc(ctx.sb(), 'llen_anular_pago_credito', { p_pago_id: p.id, p_motivo: motivo }, 25000);
      dlgAn.close(); lista = null; ctx.avisar(`Pago No. ${cifra(p.numero)} anulado. Sus despachos quedaron pendientes.`, 'ok');
      cargarDetalle();
    } catch (err) { decir(fAn, mensaje(err)); } finally { ocupado(b, false); }
  };

  /* ---------- Los dos papeles: ver, imprimir y enviar ---------- */
  const R = window.LlenRemision, dlgDoc = $('#dlg-doc'), fDoc = $('#form-doc'), enviado = $('#do-enviado');
  let doc = null, pdf = null; // pdf: el último archivo hecho; el segundo toque en el celular es inmediato
  const fechaArchivo = (f) => f.split('-').reverse().join('-');
  // Estado de cuenta: toda la deuda, o solo los viajes de un día o de unas fechas (periodo)
  let ecDia = 'todo', ecDesde = '', ecHasta = '', ecAuto = {}; // ecAuto: el asunto y el mensaje que puso la página, para no pisar lo que la persona escriba
  const datosEstado = () => {
    const base = { tipo: 'estado', empresa: det.empresa, correo: correo(det), fecha: hoyStr() };
    const ds = (l) => l.map((d) => ({ ...d, placa: Cap.placaDisplay(d.placa), valor: n(d.valor), abonado: n(d.abonado), debe: V.debe(d) }));
    if (ecDia === 'todo') return { ...base, saldo: n(det.saldo_pendiente), despachos: ds(det.despachos),
      placas: det.placas.filter((p) => p.viajes_pendientes > 0).map((p) => ({ placa: Cap.placaDisplay(p.placa), viajes: p.viajes_pendientes, m3: n(p.m3_pendientes), valor: n(p.pendiente) })) };
    const l = ds(V.grupo(det.despachos, { tipo: 'fechas', desde: ecDesde, hasta: ecHasta }));
    return { ...base, saldo: V.suma(l), despachos: l, placas: V.porPlaca(l), periodo: V.dias(ecDesde, ecHasta), rango: [ecDesde, ecHasta] };
  };
  const ponerEc = (cual) => { ecDia = cual; if (cual === 'hoy' || cual === 'ayer') [ecDesde, ecHasta] = V.rango(cual, hoyStr()); };
  const abrirEstado = () => { ponerEc('ayer'); ecDia = 'todo'; abrirDoc(datosEstado()); };
  // Los botones de fechas y qué queda por fuera (eso solo se dice en pantalla, no en el papel)
  const pintarEc = () => {
    const f = doc.tipo === 'estado', vacio = f && !!doc.periodo && !doc.despachos.length, resto = f ? n(det.saldo_pendiente) - doc.saldo : 0, caja = $('#do-resto');
    $('#do-fechas').hidden = !f || !det.despachos.length;
    $$('[data-ec-dia]', fDoc).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ecDia === ecDia)));
    $('#do-rango').hidden = ecDia !== 'otras'; $('#do-desde').value = ecDesde; $('#do-hasta').value = ecHasta;
    $('#do-desde').max = $('#do-hasta').max = hoyStr();
    caja.hidden = !(f && doc.periodo);
    caja.textContent = !f ? '' : vacio ? `No hay viajes por pagar ${doc.periodo}. Escoja otras fechas.`
      : `${plural(doc.despachos.length, 'viaje', 'viajes')} ${doc.periodo}: ${plata(doc.saldo)}. ${resto > 0 ? `No incluye ${plata(resto)} de otras fechas.` : 'Es todo lo que debe.'}`;
    $('#do-imprimir').disabled = $('#do-correo').disabled = vacio; $('#do-previa').hidden = vacio;
  };
  const ponerTextos = () => {
    const t = textos(doc), nuevo = { asunto: t.asunto, mensaje: t.mensaje.filter((l) => l != null).join('\n') };
    for (const k of ['asunto', 'mensaje']) { const c = fDoc.elements[k]; if (c.value === (ecAuto[k] ?? '')) c.value = nuevo[k]; }
    ecAuto = nuevo;
  };
  const cambiarEc = () => { doc = datosEstado(); pdf = null; enviado.hidden = true; decir(fDoc, ''); ponerTextos(); pintarDoc(); };
  const datosPago = (g) => ({ tipo: 'pago', numero: g.numero, empresa: g.empresa, correo: correo(g), fecha: g.fecha_pago, metodo: g.metodo, referencia: g.referencia || '', nota: g.nota || '',
    todo: g.tipo === 'todo', abono: g.tipo === 'abono', dias: V.diasDe(g.detalle || []), placas: g.placas.map(Cap.placaDisplay), valor: n(g.valor_total), saldo: n(g.saldo_despues), registrado: D.fecha(hoyStr(g.registrado_en)),
    despachos: g.detalle.map((d) => ({ ...d, placa: Cap.placaDisplay(d.placa), valor: n(d.valor), pagado: n(d.pagado ?? d.valor), debe: n(d.debe), debia: n(d.pagado ?? d.valor) + n(d.debe) })), anulado: g.estado === 'anulado' ? { motivo: g.motivo_anulacion } : null });
  const nombreDoc = (r) => `${R.nombreArchivo(r.empresa)}-${r.tipo === 'pago' ? `Pago-${cifra(r.numero)}` : 'EstadoDeCuenta'}-${r.rango ? [...new Set(r.rango)].map(fechaArchivo).join('-al-') : fechaArchivo(r.fecha)}`;
  const textos = (r) => (r.tipo === 'pago' ? {
    asunto: `Comprobante de pago No. ${cifra(r.numero)}${r.anulado ? ' (ANULADO)' : ''} - Servisol Group | ${r.empresa}`,
    mensaje: ['Buen día,', '', r.anulado ? `El pago No. ${cifra(r.numero)} fue anulado. Motivo: ${r.anulado.motivo}` : 'Confirmamos que recibimos su pago:', '',
      `Comprobante: No. ${cifra(r.numero)}`, `Fecha de pago: ${D.fecha(r.fecha)}`, `Método: ${r.metodo}${r.referencia ? ` (ref. ${r.referencia})` : ''}`,
      `Concepto: ${D.concepto(r)}`, `${r.anulado ? 'Valor anulado' : 'VALOR PAGADO'}: ${plata(r.valor)}`,
      r.anulado || r.saldo > 0 ? null : `PAZ Y SALVO ($ 0) al ${r.registrado}`, '', 'Adjunto encontrará el comprobante en PDF.', '', 'Servisol Group'],
  } : {
    asunto: `Estado de cuenta - Servisol Group | ${r.empresa} (${r.periodo ? `viajes ${r.periodo}` : D.fecha(r.fecha)})`,
    mensaje: ['Buen día,', '', 'Compartimos su estado de cuenta de suministro de agua:', '', `Empresa: ${r.empresa}`, r.periodo ? `Viajes incluidos: ${r.periodo}` : `Fecha de corte: ${D.fecha(r.fecha)}`,
      `Despachos pendientes: ${r.despachos.length}`, r.saldo > 0 ? `TOTAL A PAGAR: ${plata(r.saldo)}` : 'Su cuenta está al día.', '', 'Adjunto encontrará el detalle en PDF.', '', 'Servisol Group'],
  });
  const conFirma = () => ({ ...doc, firma: doc.tipo === 'pago' && fDoc.elements.firmar.checked ? window.Firma?.mia() || null : null });
  const pintarDoc = () => { $('#do-firmar').hidden = doc.tipo !== 'pago' || !window.Firma?.mia(); $('#do-previa').innerHTML = D.svg(conFirma()); pintarEc(); };
  const abrirDoc = (r, listo = '') => {
    doc = r; pdf = null; ecAuto = {}; fDoc.reset(); decir(fDoc, ''); enviado.hidden = true;
    const pago = r.tipo === 'pago';
    $('#do-t').textContent = pago ? `Comprobante de pago No. ${cifra(r.numero)}` : `Estado de cuenta de ${r.empresa}`;
    $('#do-listo').textContent = listo; $('#do-listo').hidden = !listo;
    $('#do-imprimir span').textContent = pago ? 'Imprimir comprobante' : 'Imprimir';
    $('#do-correo span').textContent = pago ? 'Enviar comprobante por correo' : 'Enviar por correo';
    fDoc.elements.para.value = r.correo; fDoc.elements.asunto.value = fDoc.elements.mensaje.value = ''; ponerTextos();
    fDoc.elements.para.removeAttribute('aria-invalid');
    window.LlenComprobantes.preparar().catch(() => {}); // deja lista la librería: compartir exige responder rápido al toque
    pintarDoc(); dlgDoc.showModal(); dlgDoc.scrollTop = 0; $('#do-imprimir').focus({ preventScroll: true });
  };
  const comprobante = async (id, b) => {
    if (b.getAttribute('aria-busy')) return;
    ocupado(b, true);
    try {
      const { data, error: e } = await ctx.sb().from('llen_pagos_credito').select('*').eq('id', id).single(); if (e) throw e;
      await asegurar().catch(() => {}); // desde Reportes la lista puede no estar: de ahí sale el correo de la empresa
      abrirDoc(datosPago({ ...data, correo: lista?.find((x) => x.empresa_norm === data.empresa_norm)?.correo }));
    } catch (e) { ctx.avisar(mensaje(e), 'mal'); } finally { ocupado(b, false); }
  };
  const imprimir = async () => {
    const b = $('#do-imprimir'); if (b.getAttribute('aria-busy')) return;
    ocupado(b, true); decir(fDoc, '');
    try { await R.sacarPapel({ svg: D.svg(conFirma()), papel: 'carta', tam: '8.5in 11in', nombre: nombreDoc(doc) }); }
    catch (e) { console.warn('[Llenadero] imprimir:', e); decir(fDoc, 'No se pudo abrir la impresión. Intente de nuevo.'); }
    finally { ocupado(b, false); }
  };
  const enviar = async () => {
    const b = $('#do-correo'), campo = fDoc.elements.para, para = campo.value.trim(), malo = !!para && !R.CORREO.test(para); if (b.getAttribute('aria-busy')) return;
    campo.toggleAttribute('aria-invalid', malo);
    if (malo) { decir(fDoc, 'Revise el correo: escriba uno solo, ej. pagos@empresa.com'); return campo.focus(); }
    ocupado(b, true); decir(fDoc, ''); enviado.hidden = true;
    const mio = doc;
    try {
      await R.compartir({ para, decir: (t) => decir(fDoc, t), texto: () => ({ asunto: fDoc.elements.asunto.value.trim(), mensaje: fDoc.elements.mensaje.value }),
        hacer: async () => {
          const r = conFirma(), clave = JSON.stringify(r);
          const f = pdf?.clave === clave ? pdf.f : await D.pdf(r, nombreDoc(r) + '.pdf');
          if (!dlgDoc.open || doc !== mio) return null;
          pdf = { clave, f }; return f;
        },
        alMostrar: (a, gmail) => {
          const c = $('#do-copiar'), g = $('#do-gmail'); c.hidden = !a; c.dataset.correo = a; $('span', c).textContent = 'Copiar correo';
          g.hidden = !gmail; if (gmail) g.href = gmail; enviado.hidden = !(a || gmail);
        } });
    } catch (e) { console.warn('[Llenadero] correo:', e); decir(fDoc, 'No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'); }
    finally { ocupado(b, false); }
  };

  /* ---------- Eventos (app.js solo lo llama para administrador y gerente) ---------- */
  const iniciar = (c) => {
    ctx = c;
    $('#p-emp-filtro').addEventListener('click', (e) => { const b = e.target.closest('[data-emp-filtro]'); if (b) { filtro = b.dataset.empFiltro; ctx.repintar(); } });
    $('#placas').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.empVer != null) return abrir(d.empVer);
      if (d.empVolver != null) { verLista(); cargarLista(); return window.scrollTo(0, 0); }
      if (d.empReintentar != null) return refrescar();
      if (d.empCorreo != null) return window.LlenPlacas.editarContacto(d.empCorreo);
      if (d.empTodos != null) { todos = true; return ctx.repintar(); }
      if (d.empPagar != null) return abrirPago();
      if (d.empPagarDe != null) return pagarDe(d.empPagarDe);
      if (d.empEstado != null) return abrirEstado();
      if (d.empComp != null) return comprobante(Number(d.empComp), b);
      if (d.empAnular != null) return abrirAnular(Number(d.empAnular));
    });
    [dlgPago, dlgAn, dlgDoc].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-cerrar]')) d.close(); }));
    fPago.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const { pgTipo, pgDia, pgPlaca, pgCuanto } = b.dataset;
      if (pgCuanto) { parte = pgCuanto === 'parte'; decir(fPago, ''); totalPago(); if (parte) $('#pg-monto').focus(); return; }
      if (pgTipo) { tipo = pgTipo; quitados.clear(); } else if (pgDia) ponerDia(pgDia);
      else if (pgPlaca) { if (!marcadas.delete(pgPlaca)) marcadas.add(pgPlaca); }
      else if (b.id === 'pg-todos') { const g = enGrupo(), quitar = escogidos().length === g.length; quitados = new Set(quitar ? g.map((d) => d.id) : []); }
      else return;
      decir(fPago, ''); pintarPago();
      if (pgPlaca) $(`[data-pg-placa="${pgPlaca}"]`, fPago)?.focus();
    });
    fPago.addEventListener('input', (e) => {
      if (e.target.id !== 'pg-monto') return;
      const v = entregaron(); e.target.value = v ? num(v) : ''; decir(fPago, ''); totalPago();
    });
    fPago.addEventListener('change', (e) => {
      const v = e.target.dataset.pgViaje;
      if (v) { if (e.target.checked) quitados.delete(v); else quitados.add(v); return totalPago(); }
      if (e.target.id === 'pg-desde' || e.target.id === 'pg-hasta') { desde = $('#pg-desde').value; hasta = $('#pg-hasta').value; if (desde && hasta && desde > hasta) [desde, hasta] = [hasta, desde]; quitados.clear(); pintarPago(); }
    });
    fPago.addEventListener('submit', guardarPago); fAn.addEventListener('submit', guardarAnular);
    fDoc.addEventListener('submit', (e) => e.preventDefault());
    $('#do-fechas').addEventListener('click', (e) => { const b = e.target.closest('[data-ec-dia]'); if (b) { ponerEc(b.dataset.ecDia); cambiarEc(); } });
    $('#do-fechas').addEventListener('change', (e) => {
      const v = e.target.value; if (!v || !/^do-(desde|hasta)$/.test(e.target.id)) return pintarEc();
      if (e.target.id === 'do-desde') { ecDesde = v; if (ecHasta < v) ecHasta = v; } else { ecHasta = v; if (ecDesde > v) ecDesde = v; }
      cambiarEc();
    });
    fDoc.addEventListener('input', (e) => { e.target.removeAttribute('aria-invalid'); enviado.hidden = true; decir(fDoc, ''); if (e.target.name === 'firmar') pintarDoc(); });
    $('#do-imprimir').addEventListener('click', imprimir); $('#do-correo').addEventListener('click', enviar);
    $('#do-copiar').addEventListener('click', async (e) => { const b = e.currentTarget; $('span', b).textContent = await R.copiar(b.dataset.correo) ? 'Copiado' : 'No se pudo copiar'; });
    document.addEventListener('mi-firma', () => { if (dlgDoc.open) pintarDoc(); });
    dlgDoc.addEventListener('close', () => { doc = pdf = null; R.limpiarImpresion(); });
  };
  // Para "Nuevo cliente": trae los nombres si aún no están, sin mover lo que se ve en pantalla
  const asegurar = async () => { if (!lista) { const r = await rpc(ctx.sb(), 'llen_resumen_empresas', {}, 20000); lista ||= r || []; } };
  const verTodas = () => { filtro = 'todas'; verLista(); }; // una empresa recién creada no tiene deuda: no saldría en "Con deuda"
  return { iniciar, comprobante, pintar, refrescar, verLista, verTodas, asegurar, enDetalle: () => !!abierta, despacho, nombres: () => (lista || []).map((e) => e.empresa) };
})();
