/* Servisol Group · Llenadero · Clientes → Empresas: deuda, pagos, estado de cuenta y comprobante de pago.
   - Solo administrador y gerente del llenadero. La seguridad real está en Supabase (supabase/55, 68 y 76).
   - El valor de un pago lo suma el servidor con los despachos pendientes; aquí nunca se manda como valor, solo lo que se
     veía en pantalla, para que avise si la deuda cambió mientras tanto.
   - Cuida el tráfico: se consulta al abrir la pestaña, al abrir una empresa y al guardar o anular. Nunca en la lectura de cada 20 s.
   - Los créditos no se pagan en efectivo. Si pagan de más, lo que sobra queda como saldo a favor (supabase/76).
   - La lista se pinta dentro de placas.js; los papeles se dibujan en cuenta.js. */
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
    FALTA_MOTIVO: 'Escriba el motivo.', AJUSTE_MAL: 'Escriba un valor que no pase de lo que debe.', YA_ANULADO: 'Ese pago ya estaba anulado.', NO_EXISTE: 'Ese pago ya no existe.',
    SIN_EFECTIVO: 'Los créditos no se pagan en efectivo: escoja transferencia, consignación o Nequi.', EMPRESA_NO_VALIDA: 'Esa empresa ya no existe.',
    ANTICIPO_USADO: 'El saldo a favor que dejó ese pago ya se usó. Anule primero el pago hecho con saldo a favor.', SIN_FAVOR: 'Esta empresa ya no tiene saldo a favor.',
    MES_CERRADO: 'Ese mes ya está cerrado. Para corregir una deuda haga una nota de ajuste.',
  }, { etiqueta: 'Llenadero', instalar: 'Falta ejecutar en Supabase el archivo 76-llenadero-control.sql y recargar.',
    sinRed: 'No se pudo conectar. Revise la señal e intente de nuevo.' });

  let ctx = null;             // lo pasa app.js: { sb, S, avisar, normCliente, mapDesp, botonRem, repintar }
  let filtro = 'deuda', lista = null, cartera = [], error = '', cargando = false;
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
  const cargarLista = async () => {
    const otra = rpc(ctx.sb(), 'llen_cartera', {}, 20000).catch((e) => { console.warn('[Llenadero] cartera:', e); return null; }); // quién debe lo de ayer
    return pedir('llen_resumen_empresas', {}, (r) => { lista = r || []; otra.then((c) => { if (c) { cartera = c; ctx.repintar(); } }); });
  };
  const cargarDetalle = () => { const cual = abierta; return pedir('llen_ficha_empresa', { p_empresa_norm: cual }, (r) => { if (abierta === cual) det = r; }); };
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
      <td class="emp-ver">${n(deCartera(e.empresa_norm)?.favor) ? `<span class="badge badge--ok emp-favor">${plata(deCartera(e.empresa_norm).favor)} a favor</span>` : ''}${n(e.saldo_pendiente) > 0 ? `<button type="button" class="cli-btn emp-pagar" data-emp-pagar-de="${esc(e.empresa_norm)}" aria-label="Registrar pago de ${esc(e.empresa)}">Registrar pago</button>` : ''}<button type="button" class="cli-btn" data-emp-ver="${esc(e.empresa_norm)}" aria-label="Ver la cuenta de ${esc(e.empresa)}">Ver cuenta</button></td></tr>`;
  /* ---------- Cobros de hoy: quien debe viajes de ayer o de antes ---------- */
  const deCartera = (norm) => cartera.find((c) => c.empresa_norm === norm);
  // El celular de Colombia va con 57 adelante; si no hay teléfono, WhatsApp deja escoger el contacto
  const enlaceWa = (tel, texto) => { const t = String(tel || '').replace(/\D/g, ''); return `https://wa.me/${t.length === 10 ? '57' + t : t.length > 10 ? t : ''}?text=${encodeURIComponent(texto)}`; };
  const textoCobro = (c) => { const ayer = V.rango('ayer', hoyStr())[0], total = n(c.ayer) + n(c.antes);
    return ['Buen día. Le compartimos su cuenta de agua con Servisol Group:', '', `Empresa: ${c.empresa}`, n(c.ayer) ? `Ayer ${D.fecha(ayer)}: ${plural(c.viajes_ayer, 'viaje', 'viajes')}, ${plata(c.ayer)}` : null,
      n(c.antes) ? `${n(c.ayer) ? 'De días anteriores' : `Desde el ${D.fecha(c.desde)}`}: ${plata(c.antes)}` : null, n(c.favor) ? `Saldo a su favor: ${plata(c.favor)}` : null, `TOTAL POR PAGAR: ${plata(Math.max(0, total - n(c.favor)))}`, '', 'Gracias.'].filter((l) => l != null).join('\n'); };
  const filaCobro = (c) => { const e = lista.find((x) => x.empresa_norm === c.empresa_norm) || c, viejo = n(c.d30) ? 'm-mal' : n(c.d15) ? 'm-ojo' : '';
    return `<tr><td class="emp-nom"><b>${esc(c.empresa)}</b><small>${c.ultimo_pago ? `Último pago ${D.fecha(c.ultimo_pago)}` : 'Sin pagos todavía'}${n(c.favor) ? ` · ${plata(c.favor)} a favor` : ''}</small></td>
      <td class="n" data-t="De ayer">${n(c.ayer) ? `<span><b>${plata(c.ayer)}</b> <small>${plural(c.viajes_ayer, 'viaje', 'viajes')}</small></span>` : '—'}</td><td class="n ${viejo}" data-t="De antes">${n(c.antes) ? `<span>${plata(c.antes)} <small>desde ${D.fecha(c.desde)}</small></span>` : '—'}</td>
      <td class="n" data-t="Por cobrar"><b class="emp-debe">${plata(n(c.ayer) + n(c.antes))}</b></td>
      <td class="emp-ver"><a class="cli-btn emp-wa" target="_blank" rel="noopener" href="${esc(enlaceWa(telefono(e), textoCobro(c)))}" aria-label="Enviar la cuenta por WhatsApp a ${esc(c.empresa)}">WhatsApp</a><button type="button" class="cli-btn emp-pagar" data-emp-pagar-de="${esc(c.empresa_norm)}" aria-label="Registrar pago de ${esc(c.empresa)}">Registrar pago</button><button type="button" class="cli-btn" data-emp-ver="${esc(c.empresa_norm)}" aria-label="Ver la cuenta de ${esc(c.empresa)}">Ver cuenta</button></td></tr>`; };
  const htmlCobros = (l) => (!l.length ? '<p class="vacio">Nadie debe viajes de ayer ni de antes.</p>' : `<div class="kpis emp-cobros">${tarjeta('De ayer', plata(l.reduce((a, c) => a + n(c.ayer), 0)))}${tarjeta('Por cobrar en total', plata(l.reduce((a, c) => a + n(c.ayer) + n(c.antes), 0)), 'emp-kpi--debe')}</div>
    <table class="emp-tabla"><thead><tr><th scope="col">Empresa</th>${['De ayer', 'De antes', 'Por cobrar'].map((t) => `<th scope="col" class="n">${t}</th>`).join('')}<th></th></tr></thead><tbody>${l.map(filaCobro).join('')}</tbody></table>`);
  const htmlLista = (qt, q) => {
    if (!lista) return '';
    const cobros = cartera.filter((c) => n(c.ayer) + n(c.antes) > 0);
    const grupos = { cobros, deuda: lista.filter((e) => n(e.saldo_pendiente) > 0), aldia: lista.filter((e) => !(n(e.saldo_pendiente) > 0)), todas: lista };
    $$('[data-emp-filtro]').forEach((b) => {
      const f = b.dataset.empFiltro; b.setAttribute('aria-pressed', String(f === filtro));
      b.innerHTML = `${{ cobros: 'Cobros de hoy', deuda: 'Con deuda', aldia: 'Al día', todas: 'Todas' }[f]} <small>${grupos[f].length}</small>`;
    });
    if (filtro === 'cobros') return htmlCobros(cobros.filter((c) => !qt || ctx.normCliente(c.empresa).includes(qt)));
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
      <div class="emp-pago__acc">${anulado || /^(Saldo a favor|Nota de ajuste)$/.test(p.metodo) ? '' : window.LlenSoporte.boton('pago', p.id, det.soportes?.[p.id], true)}<button type="button" class="cli-btn" data-emp-comp="${p.id}" aria-label="Comprobante No. ${cifra(p.numero)}">Comprobante</button>${anulado ? '' : `<button type="button" class="cli-btn emp-anular" data-emp-anular="${p.id}" aria-label="Anular el pago No. ${cifra(p.numero)}">Anular</button>`}</div></div>`;
  };
  const filaAnticipo = (a) => {
    const anulado = a.estado === 'anulado', queda = n(a.valor) - n(a.usado);
    return `<div class="fila emp-pago${anulado ? ' emp-pago--anulado' : ''}"><div class="fila__d"><b>${D.fecha(a.fecha_pago)} <span class="badge ${anulado ? 'badge--mal' : queda ? 'badge--ok' : 'badge--co'}">${anulado ? 'Anulado' : queda ? `Quedan ${plata(queda)}` : 'Ya se usó'}</span></b>
        <small>${esc(a.metodo)}${a.referencia ? ' · Ref. ' + esc(a.referencia) : ''}${a.pago_id ? ' · Sobró de un pago' : ' · Pago por adelantado'}${a.registro ? ' · Registró ' + esc(a.registro) : ''}</small>${a.nota ? `<small>${esc(a.nota)}</small>` : ''}${anulado ? `<small class="emp-motivo">Anulado: ${esc(a.motivo_anulacion)}</small>` : ''}</div>
      <div class="fila__v"><b>${plata(a.valor)}</b></div>
      <div class="emp-pago__acc">${anulado ? '' : window.LlenSoporte.boton('anticipo', a.id, a.soporte, true)}${a.pago_id ? '' : `<button type="button" class="cli-btn" data-emp-comp="${esc(a.id)}">Comprobante</button>`}${anulado || n(a.usado) || a.pago_id ? '' : `<button type="button" class="cli-btn emp-anular" data-emp-anular-ant="${esc(a.id)}">Anular</button>`}</div></div>`;
  };
  const tarjeta = (t, v, clase = '') => `<div class="kpi ${clase}"><small>${t}</small><b>${v}</b></div>`;
  const htmlDetalle = () => {
    const volver = '<button type="button" class="enlace emp-volver" data-emp-volver>← Empresas</button>';
    if (!det) return volver;
    const debe = n(det.saldo_pendiente) > 0, favor = n(det.favor), ants = det.anticipos || [], ds = todos ? det.despachos : det.despachos.slice(0, VER);
    return `${volver}
      <div class="emp-cab"><div><h2>${esc(det.empresa)}</h2>${celContacto(det)}</div>
        <div class="emp-botones"><button type="button" class="btn ${debe ? 'btn--rojo' : 'btn--claro'}" data-emp-pagar>${debe ? 'Registrar pago' : 'Pago por adelantado'}</button><button type="button" class="btn btn--claro" data-emp-estado>Estado de cuenta</button></div></div>
      <div class="emp-kpis">${tarjeta('Total crédito', plata(det.total_credito))}${tarjeta('Pagado', plata(det.total_pagado))}${tarjeta('Saldo pendiente', debe ? plata(det.saldo_pendiente) : 'Al día', debe ? 'emp-kpi--debe' : 'emp-kpi--ok')}</div>
      ${favor ? `<div class="alerta alerta--ok emp-afavor"><span>Tiene <b>${plata(favor)}</b> a favor.</span>${debe ? '<button type="button" class="btn btn--pet btn--chico" data-emp-usar>Usarlo para pagar</button>' : ''}</div>` : ''}
      <h3 class="t-sec">Placas de la empresa</h3>
      <div class="tarjeta lista">${det.placas.map(filaPlaca).join('') || '<p class="vacio">Aún no tiene placas a crédito.</p>'}</div>
      <h3 class="t-sec">Despachos pendientes <small>${det.despachos.length}</small></h3>
      <div class="tarjeta lista">${ds.map(filaDespacho).join('') || '<p class="vacio">No hay despachos por pagar.</p>'}${det.despachos.length > ds.length ? `<button type="button" class="enlace" data-emp-todos>Ver los ${det.despachos.length}</button>` : ''}${debe ? '<button type="button" class="enlace emp-nota" data-emp-nota>Corregir la deuda con una nota de ajuste</button>' : ''}</div>
      <h3 class="t-sec">Historial de pagos</h3>
      <div class="tarjeta lista">${det.pagos.map(filaPago).join('') || '<p class="vacio">Todavía no hay pagos.</p>'}</div>
      ${ants.length ? `<h3 class="t-sec">Saldo a favor</h3><div class="tarjeta lista">${ants.map(filaAnticipo).join('')}</div>` : ''}`;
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
  let fotoPago = null, idPago = null; // idPago: el mismo si se repite el envío, para no guardar dos veces
  const conDeuda = () => det.placas.filter((p) => n(p.pendiente) > 0);
  const enGrupo = () => V.grupo(det.despachos, { tipo, desde, hasta, placas: marcadas }, Cap.normPlaca);
  const escogidos = () => enGrupo().filter((d) => !quitados.has(d.id));
  const nombreDia = (f) => { const [hoy] = V.rango('hoy', hoyStr()), [ayer] = V.rango('ayer', hoyStr()); return `${f === hoy ? 'Hoy, ' : f === ayer ? 'Ayer, ' : ''}${D.fecha(f)}`; };
  const entregaron = () => Number($('#pg-monto').value.replace(/\D/g, '')) || 0;
  // Total, frase del resultado y botón: se actualiza al marcar, sin repintar la lista. Devuelve lo que deben los viajes marcados
  const totalPago = () => {
    if (soloFavor()) { const m = entregaron(); $('#pg-queda').classList.remove('pg-queda--mal'); $('#pg-queda').innerHTML = m ? `Quedan <b>${plata(m)}</b> a favor de la empresa, para sus próximos viajes.` : 'No debe nada. Escriba cuánto pagaron por adelantado.'; $('#pg-guardar').disabled = !m; return 0; }
    // Solo si marcaron todo lo que debe puede sobrar plata: queda a favor
    const l = escogidos(), g = enGrupo().length, suma = V.suma(l), monto = parte ? entregaron() : suma, todo = l.length === det.despachos.length, sobra = parte && todo && monto > suma, mal = parte && !todo && monto > suma, queda = n(det.saldo_pendiente) - monto;
    $('#pg-cuantos').textContent = `Total · ${plural(l.length, 'viaje', 'viajes')}`; $('#pg-total').textContent = plata(suma);
    $$('[data-pg-cuanto]', fPago).forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.pgCuanto === 'parte') === parte)));
    $('#pg-parte').hidden = !parte; $('#pg-monto').toggleAttribute('aria-invalid', mal);
    const saldoQueda = queda > 0 ? `Queda debiendo <b>${plata(queda)}</b>.` : '<b>Queda al día.</b>', caja = $('#pg-queda');
    caja.classList.toggle('pg-queda--mal', mal);
    if (!l.length) caja.textContent = 'Marque al menos un viaje.';
    else if (mal) caja.innerHTML = `Los viajes marcados suman <b>${plata(suma)}</b>. Si pagaron más, marque más viajes.`;
    else if (sobra) caja.innerHTML = `Paga <b>${plata(suma)}</b> y quedan <b>${plata(monto - suma)}</b> a favor de la empresa. <b>Queda al día.</b>`;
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
  const soloFavor = () => !(n(det.saldo_pendiente) > 0); // no debe: lo que pague es por adelantado
  const abrirPago = () => {
    if (!det) return;
    const F = window.LlenSoporte, c = $('#pg-foto'); fotoPago = null; idPago = null;
    c.innerHTML = F.campo('Foto del comprobante <small>(opcional)</small>'); F.activar(c.firstElementChild, (b) => { fotoPago = b; });
    fPago.reset(); tipo = 'fechas'; marcadas = new Set(); parte = false; ponerDia('ayer'); decir(fPago, '');
    $('#pg-t').textContent = `Pago de ${det.empresa}`; $('#pg-debe').textContent = soloFavor() ? 'Está al día. Este pago queda como saldo a favor.' : `Debe en total ${plata(det.saldo_pendiente)}${n(det.favor) ? ` y tiene ${plata(det.favor)} a favor` : ''}`; $('#pg-viajes').hidden = soloFavor(); if (soloFavor()) parte = true;
    ['#pg-fecha', '#pg-desde', '#pg-hasta'].forEach((x) => { $(x).max = hoyStr(); }); $('#pg-fecha').value = hoyStr();
    pintarPago(); $('#pg-parte').hidden = !parte; dlgPago.showModal(); dlgPago.scrollTop = 0; $(soloFavor() ? '#pg-monto' : '[data-pg-tipo=fechas]').focus({ preventScroll: true });
  };
  // Desde la lista de empresas: abre la empresa y de una vez la ventana de pago
  const pagarDe = async (norm) => { abierta = norm; det = null; todos = false; window.scrollTo(0, 0); if (await cargarDetalle() && abierta === norm && det) abrirPago(); };
  const guardarPago = async (e) => {
    e.preventDefault();
    const b = $('#pg-guardar'); if (b.disabled || b.getAttribute('aria-busy')) return;
    const f = $('#pg-fecha').value;
    if (!f || f > hoyStr()) { decir(fPago, 'Elija qué día pagaron: hoy o un día anterior.'); return $('#pg-fecha').focus(); }
    const ids = soloFavor() ? [] : escogidos().map((d) => d.id), esperado = totalPago(), cual = abierta, foto = fotoPago; idPago = idPago || crypto.randomUUID();
    ocupado(b, true); decir(fPago, '');
    try {
      const { pago: g, anticipo: a } = await rpc(ctx.sb(), 'llen_registrar_pago', { p_id: idPago, p_empresa_norm: cual, p_ids: ids, p_fecha_pago: f,
        p_metodo: $('#pg-metodo').value, p_referencia: $('#pg-ref').value, p_nota: $('#pg-nota').value, p_esperado: esperado, p_valor: parte ? entregaron() : null }, 25000);
      dlgPago.close(); lista = null;
      const texto = g ? `Pago No. ${cifra(g.numero)} guardado por ${plata(g.valor_total)}.${a ? ` Quedan ${plata(a.valor)} a favor.` : ''}` : `Pago guardado: ${plata(a.valor)} a favor.`;
      abrirDoc(g ? datosPago(g, a) : datosAnticipo(a), foto ? `${texto} Subiendo la foto…` : texto);
      if (foto) { const mio = doc, listo = (t) => { if (doc === mio) $('#do-listo').textContent = `${texto} ${t}`; };
        window.LlenSoporte.poner(g ? 'pago' : 'anticipo', g ? g.id : a.id, foto).then(() => listo('Foto guardada.'), (e) => { listo('La foto no subió: póngala desde el historial.'); ctx.avisar(`El pago sí quedó guardado. ${window.LlenSoporte.mensaje(e)}`, 'mal'); }); }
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
  const abrirAnular = (id, anticipo = false) => {
    anulando = anticipo ? { ...det?.anticipos.find((a) => a.id === id), anticipo } : det?.pagos.find((p) => p.id === id); if (!anulando?.id) return;
    fAn.reset(); decir(fAn, '');
    if (anticipo) { $('#an-t').textContent = 'Anular saldo a favor'; $('#an-txt').textContent = `${plata(anulando.valor)} de ${det.empresa}. Sigue en la lista como anulado.`; dlgAn.showModal(); return $('#an-motivo').focus(); }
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
      if (p.anticipo) await rpc(ctx.sb(), 'llen_anular_anticipo', { p_id: p.id, p_motivo: motivo }, 25000); else await rpc(ctx.sb(), 'llen_anular_pago_credito', { p_pago_id: p.id, p_motivo: motivo }, 25000);
      dlgAn.close(); lista = null; ctx.avisar(p.anticipo ? 'Saldo a favor anulado.' : `Pago No. ${cifra(p.numero)} anulado. Sus despachos quedaron pendientes.`, 'ok');
      cargarDetalle();
    } catch (err) { decir(fAn, mensaje(err)); } finally { ocupado(b, false); }
  };

  /* ---------- Usar el saldo a favor y corregir la deuda ---------- */
  const { abrir: ventana, pie } = window.Zona.ventana(mensaje);
  const usarFavor = () => {
    const usa = Math.min(n(det.favor), n(det.saldo_pendiente)), norm = abierta;
    ventana(`<h2 id="dlg-t">Usar el saldo a favor</h2><p>Se pagan ${plata(usa)} de los viajes más viejos de ${esc(det.empresa)}. ${usa < n(det.saldo_pendiente) ? `Queda debiendo ${plata(n(det.saldo_pendiente) - usa)}.` : `Queda al día${usa < n(det.favor) ? ` y con ${plata(n(det.favor) - usa)} a favor` : ''}.`}</p>${pie('Usar saldo')}`, async () => {
      const g = await rpc(ctx.sb(), 'llen_usar_favor', { p_empresa_norm: norm }, 25000); lista = null; ctx.avisar(`Pago No. ${cifra(g.numero)} con saldo a favor: ${plata(g.valor_total)}.`, 'ok'); if (abierta === norm) cargarDetalle();
    }, true);
  };
  const notaAjuste = () => {
    const norm = abierta, saldoAhora = n(det.saldo_pendiente), ids = det.despachos.map((d) => d.id);
    const { f } = ventana(`<h2 id="dlg-t">Nota de ajuste</h2><p>Baja la deuda de ${esc(det.empresa)} sin que haya entrado plata: por ejemplo, un viaje mal cobrado de un mes cerrado. Se descuenta de los viajes más viejos. Hoy debe ${plata(saldoAhora)}.</p>
      <label for="na-v">¿Cuánto se le descuenta?</label><input id="na-v" class="campo campo--num" inputmode="numeric" autocomplete="off"><label for="na-m">Motivo</label><input id="na-m" class="campo" autocomplete="off" maxlength="200">${pie('Guardar nota')}`, async () => {
      const v = Number($('#na-v').value.replace(/\D/g, '')), m = $('#na-m').value.trim();
      if (!v || v > saldoAhora) throw new Error('AJUSTE_MAL'); if (m.length < 3) throw new Error('FALTA_MOTIVO');
      const g = await rpc(ctx.sb(), 'llen_nota_ajuste', { p_empresa_norm: norm, p_ids: ids, p_esperado: saldoAhora, p_valor: v, p_motivo: m }, 25000);
      lista = null; ctx.avisar(`Nota de ajuste No. ${cifra(g.numero)} por ${plata(v)}.`, 'ok'); if (abierta === norm) cargarDetalle();
    }, true);
    f.addEventListener('input', (e) => { if (e.target.id === 'na-v') { const v = e.target.value.replace(/\D/g, '').slice(0, 10); e.target.value = v ? num(v) : ''; } });
  };

  /* ---------- Los papeles: ver, imprimir y enviar ---------- */
  const R = window.LlenRemision, dlgDoc = $('#dlg-doc'), fDoc = $('#form-doc'), enviado = $('#do-enviado');
  let doc = null, pdf = null; // pdf: el último archivo hecho; el segundo toque en el celular es inmediato
  const fechaArchivo = (f) => f.split('-').reverse().join('-');
  // Estado de cuenta: toda la deuda, o solo los viajes de un día o de unas fechas (periodo)
  let ecDia = 'todo', ecDesde = '', ecHasta = '', ecAuto = {}; // ecAuto: el asunto y el mensaje que puso la página, para no pisar lo que la persona escriba
  // Compras y pagos: lo calcula el servidor para unas fechas, aunque ya esté todo pagado
  let ecModo = 'debe', exDesde = '', exHasta = '', vezEx = 0;
  const pedirExtracto = async () => {
    const mio = ++vezEx, actual = doc; decir(fDoc, 'Trayendo compras y pagos…'); $('#do-previa').setAttribute('aria-busy', 'true');
    try {
      const x = await rpc(ctx.sb(), 'llen_extracto', { p_empresa_norm: abierta, p_desde: exDesde, p_hasta: exHasta }, 25000);
      if (mio !== vezEx || !dlgDoc.open || doc !== actual) return;
      doc = { tipo: 'extracto', empresa: det.empresa, correo: correo(det), fecha: hoyStr(), desde: x.desde, hasta: x.hasta, rango: [x.desde, x.hasta], anterior: n(x.anterior), compras: n(x.compras), pagos: n(x.pagos), final: n(x.final),
        movimientos: x.movimientos.map((y) => ({ ...y, compra: n(y.compra), pago: n(y.pago), placas: (y.placas || []).map(Cap.placaDisplay) })) };
      pdf = null; enviado.hidden = true; decir(fDoc, ''); ponerTextos(); pintarDoc();
    } catch (e) { if (mio === vezEx && dlgDoc.open) { decir(fDoc, mensaje(e)); if (doc.tipo !== 'extracto') ecModo = 'debe'; pintarEc(); } }
    finally { if (mio === vezEx) $('#do-previa').removeAttribute('aria-busy'); }
  };
  const datosEstado = () => {
    const base = { tipo: 'estado', empresa: det.empresa, correo: correo(det), fecha: hoyStr() };
    const ds = (l) => l.map((d) => ({ ...d, placa: Cap.placaDisplay(d.placa), valor: n(d.valor), abonado: n(d.abonado), debe: V.debe(d) }));
    if (ecDia === 'todo') return { ...base, saldo: n(det.saldo_pendiente), despachos: ds(det.despachos),
      placas: det.placas.filter((p) => p.viajes_pendientes > 0).map((p) => ({ placa: Cap.placaDisplay(p.placa), viajes: p.viajes_pendientes, m3: n(p.m3_pendientes), valor: n(p.pendiente) })) };
    const l = ds(V.grupo(det.despachos, { tipo: 'fechas', desde: ecDesde, hasta: ecHasta }));
    return { ...base, saldo: V.suma(l), despachos: l, placas: V.porPlaca(l), periodo: V.dias(ecDesde, ecHasta), rango: [ecDesde, ecHasta] };
  };
  const ponerEc = (cual) => { ecDia = cual; if (cual === 'hoy' || cual === 'ayer') [ecDesde, ecHasta] = V.rango(cual, hoyStr()); };
  const abrirEstado = () => { ecModo = 'debe'; exDesde = hoyStr().slice(0, 8) + '01'; exHasta = hoyStr(); ponerEc('ayer'); ecDia = 'todo'; abrirDoc(datosEstado()); };
  // Los botones de fechas y qué queda por fuera (eso solo se dice en pantalla, no en el papel)
  const pintarEc = () => {
    const ex = ecModo === 'extracto', papel = doc.tipo !== 'pago', f = doc.tipo === 'estado', vacio = f && !!doc.periodo && !doc.despachos.length, resto = f ? n(det.saldo_pendiente) - doc.saldo : 0, caja = $('#do-resto');
    $('#do-fechas').hidden = !papel; $('#do-chips').hidden = ex || !det?.despachos.length;
    $$('[data-ec-modo]', fDoc).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ecModo === ecModo)));
    $$('[data-ec-dia]', fDoc).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ecDia === ecDia)));
    $('#do-rango').hidden = !ex && ecDia !== 'otras'; $('#do-desde').value = ex ? exDesde : ecDesde; $('#do-hasta').value = ex ? exHasta : ecHasta;
    $('#do-desde').max = $('#do-hasta').max = hoyStr();
    caja.hidden = !(f && doc.periodo);
    caja.textContent = !f ? '' : vacio ? `No hay viajes por pagar ${doc.periodo}. Escoja otras fechas.`
      : `${plural(doc.despachos.length, 'viaje', 'viajes')} ${doc.periodo}: ${plata(doc.saldo)}. ${resto > 0 ? `No incluye ${plata(resto)} de otras fechas.` : 'Es todo lo que debe.'}`;
    $('#do-imprimir').disabled = $('#do-correo').disabled = $('#do-wa').disabled = vacio; $('#do-previa').hidden = vacio;
  };
  const ponerTextos = () => {
    const t = textos(doc), nuevo = { asunto: t.asunto, mensaje: t.mensaje.filter((l) => l != null).join('\n') };
    for (const k of ['asunto', 'mensaje']) { const c = fDoc.elements[k]; if (c.value === (ecAuto[k] ?? '')) c.value = nuevo[k]; }
    ecAuto = nuevo;
  };
  const cambiarEc = () => { vezEx++; $('#do-previa').removeAttribute('aria-busy'); doc = datosEstado(); pdf = null; enviado.hidden = true; decir(fDoc, ''); ponerTextos(); pintarDoc(); };
  const datosAnticipo = (a) => ({ tipo: 'pago', anticipo: true, numero: null, empresa: a.empresa, correo: correo(a), fecha: a.fecha_pago, metodo: a.metodo, referencia: a.referencia || '', nota: a.nota || '', placas: [], despachos: [], valor: n(a.valor), saldo: 0, favor: n(a.valor),
    registrado: D.fecha(hoyStr(a.registrado_en)), anulado: a.estado === 'anulado' ? { motivo: a.motivo_anulacion } : null });
  // a: lo que sobró de este pago y quedó a favor
  const datosPago = (g, a = null) => ({ favor: a?.estado === 'activo' ? n(a.valor) : 0, ajuste: g.metodo === 'Nota de ajuste', tipo: 'pago', numero: g.numero, empresa: g.empresa, correo: correo(g), fecha: g.fecha_pago, metodo: g.metodo, referencia: g.referencia || '', nota: g.nota || '',
    todo: g.tipo === 'todo', abono: g.tipo === 'abono', dias: V.diasDe(g.detalle || []), placas: g.placas.map(Cap.placaDisplay), valor: n(g.valor_total), saldo: n(g.saldo_despues), registrado: D.fecha(hoyStr(g.registrado_en)),
    despachos: g.detalle.map((d) => ({ ...d, placa: Cap.placaDisplay(d.placa), valor: n(d.valor), pagado: n(d.pagado ?? d.valor), debe: n(d.debe), debia: n(d.pagado ?? d.valor) + n(d.debe) })), anulado: g.estado === 'anulado' ? { motivo: g.motivo_anulacion } : null });
  const nombreDoc = (r) => `${R.nombreArchivo(r.empresa)}-${r.tipo === 'pago' ? (r.anticipo ? 'Pago-adelantado' : `Pago-${cifra(r.numero)}`) : r.tipo === 'extracto' ? 'ComprasYPagos' : 'EstadoDeCuenta'}-${r.rango ? [...new Set(r.rango)].map(fechaArchivo).join('-al-') : fechaArchivo(r.fecha)}`;
  const conSigno = (v) => (v < 0 ? `${plata(-v)} a su favor` : plata(v));
  const textos = (r) => (r.tipo === 'extracto' ? {
    asunto: `Compras y pagos ${V.dias(r.desde, r.hasta)} - Servisol Group | ${r.empresa}`,
    mensaje: ['Buen día,', '', `Compartimos sus compras y pagos de agua ${V.dias(r.desde, r.hasta)}:`, '', `Empresa: ${r.empresa}`, `Saldo anterior: ${conSigno(r.anterior)}`, `Compras: ${plata(r.compras)}`, `Pagos: ${plata(r.pagos)}`,
      r.final > 0 ? `SALDO POR PAGAR: ${plata(r.final)}` : r.final < 0 ? `SALDO A SU FAVOR: ${plata(-r.final)}` : 'Su cuenta está al día.', '', 'Adjunto encontrará el detalle en PDF.', '', 'Servisol Group'],
  } : r.tipo === 'pago' ? {
    asunto: `${r.anticipo ? 'Recibo de pago por adelantado' : `${r.ajuste ? 'Nota de ajuste' : 'Comprobante de pago'} No. ${cifra(r.numero)}`}${r.anulado ? ' (ANULADO)' : ''} - Servisol Group | ${r.empresa}`,
    mensaje: ['Buen día,', '', r.anulado ? `El pago${r.anticipo ? '' : ` No. ${cifra(r.numero)}`} fue anulado. Motivo: ${r.anulado.motivo}` : r.ajuste ? 'Le hicimos este ajuste a su cuenta:' : 'Confirmamos que recibimos su pago:', '',
      r.anticipo ? null : `${r.ajuste ? 'Nota' : 'Comprobante'}: No. ${cifra(r.numero)}`, `Fecha${r.ajuste ? '' : ' de pago'}: ${D.fecha(r.fecha)}`, `Método: ${r.metodo}${r.referencia ? ` (ref. ${r.referencia})` : ''}`,
      `Concepto: ${D.concepto(r)}`, `${r.anulado ? 'Valor anulado' : r.ajuste ? 'VALOR AJUSTADO' : 'VALOR PAGADO'}: ${plata(r.valor)}`,
      r.favor > 0 && !r.anulado ? `SALDO A SU FAVOR: ${plata(r.favor)}` : null,
      r.anulado || r.anticipo || r.saldo > 0 ? null : `PAZ Y SALVO ($ 0) al ${r.registrado}`, '', 'Adjunto encontrará el comprobante en PDF.', '', 'Servisol Group'],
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
    $('#do-t').textContent = r.anticipo ? `Pago por adelantado de ${r.empresa}` : pago ? `${r.ajuste ? 'Nota de ajuste' : 'Comprobante de pago'} No. ${cifra(r.numero)}` : `Estado de cuenta de ${r.empresa}`;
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
      const anticipo = !/^\d+$/.test(id), leer = (t, k) => ctx.sb().from(t).select('*').eq(k, id);
      const { data, error: e } = await leer(anticipo ? 'llen_anticipos' : 'llen_pagos_credito', 'id').single(); if (e) throw e;
      const { data: sobro } = anticipo ? {} : await leer('llen_anticipos', 'pago_id').limit(1);
      await asegurar().catch(() => {}); // desde Reportes la lista puede no estar: de ahí sale el correo de la empresa
      const g = { ...data, correo: lista?.find((x) => x.empresa_norm === data.empresa_norm)?.correo };
      abrirDoc(anticipo ? datosAnticipo(g) : datosPago(g, sobro?.[0]));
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

  // WhatsApp: en el celular se comparte el PDF; en el computador se descarga y se abre el chat del cliente con el mensaje escrito
  const porWa = async () => {
    const b = $('#do-wa'), mio = doc; if (b.getAttribute('aria-busy')) return;
    ocupado(b, true); decir(fDoc, '');
    try {
      const r = conFirma(), clave = JSON.stringify(r), f = pdf?.clave === clave ? pdf.f : await D.pdf(r, nombreDoc(r) + '.pdf');
      if (!dlgDoc.open || doc !== mio) return;
      pdf = { clave, f };
      const texto = fDoc.elements.mensaje.value;
      if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) {
        try { return await navigator.share({ files: [f], text: texto }); }
        catch (e) { if (e.name === 'AbortError') return; if (e.name === 'NotAllowedError') return decir(fDoc, 'El PDF ya está listo: toque WhatsApp otra vez.'); }
      }
      window.LlenComprobantes.bajar(f);
      const e = lista?.find((x) => x.empresa === doc.empresa) || (det?.empresa === doc.empresa ? det : null), w = window.open(enlaceWa(e && telefono(e), texto), '_blank'); if (w) w.opener = null;
      decir(fDoc, `El PDF quedó en Descargas como ${f.name}. ${w ? 'Adjúntelo en el chat de WhatsApp que se abrió.' : 'El navegador bloqueó la pestaña de WhatsApp: permítala y toque otra vez.'}`);
    } catch (e) { console.warn('[Llenadero] WhatsApp:', e); decir(fDoc, 'No se pudo hacer el PDF. Revise la conexión e intente de nuevo.'); }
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
      if (d.empComp != null) return comprobante(d.empComp, b);
      if (d.empUsar != null) return usarFavor();
      if (d.empNota != null) return notaAjuste();
      if (d.empAnularAnt != null) return abrirAnular(d.empAnularAnt, true);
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
    $('#do-modo').addEventListener('click', (e) => { const b = e.target.closest('[data-ec-modo]'); if (!b || b.dataset.ecModo === ecModo) return; ecModo = b.dataset.ecModo; if (ecModo === 'extracto') { pintarEc(); pedirExtracto(); } else cambiarEc(); });
    $('#do-fechas').addEventListener('click', (e) => { const b = e.target.closest('[data-ec-dia]'); if (b) { ponerEc(b.dataset.ecDia); cambiarEc(); } });
    $('#do-fechas').addEventListener('change', (e) => {
      const v = e.target.value; if (!v || !/^do-(desde|hasta)$/.test(e.target.id)) return pintarEc();
      if (ecModo === 'extracto') { if (e.target.id === 'do-desde') { exDesde = v; if (exHasta < v) exHasta = v; } else { exHasta = v; if (exDesde > v) exDesde = v; } return pedirExtracto(); }
      if (e.target.id === 'do-desde') { ecDesde = v; if (ecHasta < v) ecHasta = v; } else { ecHasta = v; if (ecDesde > v) ecDesde = v; }
      cambiarEc();
    });
    fDoc.addEventListener('input', (e) => { e.target.removeAttribute('aria-invalid'); enviado.hidden = true; decir(fDoc, ''); if (e.target.name === 'firmar') pintarDoc(); });
    $('#do-imprimir').addEventListener('click', imprimir); $('#do-correo').addEventListener('click', enviar); $('#do-wa').addEventListener('click', porWa);
    $('#do-copiar').addEventListener('click', async (e) => { const b = e.currentTarget; $('span', b).textContent = await R.copiar(b.dataset.correo) ? 'Copiado' : 'No se pudo copiar'; });
    document.addEventListener('soporte-puesto', (e) => {
      const { tipo: t, id, ruta } = e.detail; if (!det || t === 'consignacion') return;
      if (t === 'pago') { det.soportes = { ...det.soportes, [id]: ruta }; det.anticipos?.forEach((a) => { if (String(a.pago_id) === id) a.soporte ||= ruta; }); } else { const a = det.anticipos?.find((x) => x.id === id); if (a) a.soporte = ruta; }
      ctx.repintar();
    });
    document.addEventListener('mi-firma', () => { if (dlgDoc.open) pintarDoc(); });
    dlgDoc.addEventListener('close', () => { doc = pdf = null; R.limpiarImpresion(); });
  };
  // Para "Nuevo cliente": trae los nombres si aún no están, sin mover lo que se ve en pantalla
  const asegurar = async () => { if (!lista) { const r = await rpc(ctx.sb(), 'llen_resumen_empresas', {}, 20000); lista ||= r || []; } };
  const verTodas = () => { filtro = 'todas'; verLista(); }; // una empresa recién creada no tiene deuda: no saldría en "Con deuda"
  return { iniciar, comprobante, pintar, refrescar, verLista, verTodas, asegurar, enDetalle: () => !!abierta, despacho, nombres: () => (lista || []).map((e) => e.empresa) };
})();
