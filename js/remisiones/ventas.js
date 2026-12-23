/* Servisol Group · Remisiones: pestaña «Ventas».
   Gerente: lo que falta por facturar y las facturas, sin valores. Administrador: además, gastos y precios.
   El servidor (supabase/79) es el que no manda la plata a quien no debe; aquí solo no se dibuja. */
(() => {
  'use strict';
  const montar = (K) => {
    const { $, $$, esc, num, plata, cuando, hoyStr, plural, soloNum, ocupado } = window.Zona, C = window.RemCalculos, E = window.RemEvidencia, caja = $('#ventas');
    const CATEGORIA = { combustible: 'Combustible', peajes: 'Peajes', viaticos: 'Viáticos', mantenimiento: 'Mantenimiento', lavado: 'Lavado', otros: 'Otros' };
    const PARTES = [['facturar', 'Por facturar'], ['facturas', 'Facturas'], ...(K.admin ? [['gastos', 'Gastos'], ['precios', 'Precios']] : [])];
    let parte = 'facturar', D = null, aviso = '', mes = hoyStr().slice(0, 7), pedido = 0; const sel = new Set(), abiertos = new Set();
    caja.innerHTML = `<div class="seg ${K.admin ? 'seg--cuatro' : ''}" role="group" aria-label="Qué ver">${PARTES.map(([a, b]) => `<button type="button" data-parte="${a}" aria-pressed="${a === parte}">${b}</button>`).join('')}</div><div id="ven-cuerpo" class="pila" aria-live="polite"></div>`;
    const cuerpo = $('#ven-cuerpo'), vacio = (t) => `<p class="vacio">${t}</p>`, fecha = (f) => f.split('-').reverse().join('/');
    const leer = (q) => K.leer(q), monto = (i) => { const v = soloNum(i.value); return v ? Number(v) : null; };
    const campo = (id, t, v = '', x = '') => `<label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${x}>`;
    document.addEventListener('input', (e) => { if (!e.target.matches('[data-plata]')) return; const v = soloNum(e.target.value).slice(0, 10); e.target.value = v ? num(v) : ''; }, true);

    const cargar = async () => {
      const n = ++pedido, sig = C.masDias(mes + '-28', 5).slice(0, 7) + '-01';
      try {
        const [f, tarifas, gastos] = await Promise.all([K.rpc('rem_por_facturar'), K.admin ? K.todas(() => K.sb.from('rem_tarifas').select('*').order('vigente_desde', { ascending: false }).order('id')) : [],
          K.admin ? K.todas(() => K.sb.from('rem_gastos').select('*').gte('fecha', mes + '-01').lt('fecha', sig).order('fecha', { ascending: false }).order('id')) : []]);
        if (n !== pedido) return; D = { ...f, tarifas, gastos }; aviso = '';
        const hay = new Set(D.pendientes.map((r) => r.id)); for (const id of sel) if (!hay.has(id)) sel.delete(id);
      } catch (e) { if (n !== pedido) return; aviso = K.textoError(e); }
      pintar();
    };
    const pintar = () => { cuerpo.innerHTML = (aviso ? `<div class="alerta alerta--mal">${esc(aviso)}</div>` : '') + (!D ? (aviso ? '' : vacio('Cargando…')) : { facturar: htmlFacturar, facturas: htmlFacturas, gastos: htmlGastos, precios: htmlPrecios }[parte]()); };

    /* ---------- Por facturar ---------- */
    const htmlFacturar = () => {
      const l = C.cartera(D.pendientes, hoyStr()), tramos = C.EDADES.map(([t], i) => [t, l.reduce((s, x) => s + x.tramos[i], 0)]), valor = C.suma(l, (x) => x.valor), sin = l.reduce((s, x) => s + x.sinPrecio, 0);
      return `<div class="kpis">${tramos.map(([t, n], i) => `<div class="kpi${i === 3 && n ? ' kpi--mal' : ''}"><small>${t}</small><b>${num(n)}</b><em>${n === 1 ? 'remisión' : 'remisiones'}</em></div>`).join('')}</div>
        ${K.admin && D.pendientes.length ? `<div class="tarjeta"><div class="co-l"><span>Valor por facturar</span><b>${plata(valor)}</b></div>${sin ? `<p class="nota">${plural(sin, 'remisión no tiene', 'remisiones no tienen')} precio y no están en esa suma.</p>` : ''}</div>` : ''}
        ${l.map((c) => { const suyas = c.remisiones.filter((r) => sel.has(r.id)), n = suyas.length; return `<details class="panel grupo" data-cli="${esc(c.clave)}"${abiertos.has(c.clave) || n ? ' open' : ''}><summary><span class="fila__d"><b>${esc(c.cliente)}</b><small>${c.unidades.map((u) => `${num(u.total)} ${esc(u.unidad)}`).join(' · ')}</small></span><span class="fila__v"><b>${K.admin && c.valor ? plata(c.valor) : num(c.remisiones.length)}</b><span class="badge${c.dias > 60 ? ' badge--mal' : c.dias > 30 ? ' badge--co' : ''}">${c.dias ? `hace ${plural(c.dias, 'día', 'días')}` : 'hoy'}</span></span></summary>
          <label class="marca"><input type="checkbox" data-todas="${esc(c.clave)}"${n === c.remisiones.length ? ' checked' : ''}><span>Todas (${num(c.remisiones.length)})</span></label>
          <div class="lista">${c.remisiones.map((r) => `<div class="fila"><input type="checkbox" class="escoge" data-una="${esc(r.id)}" aria-label="Escoger la No. ${r.numero}"${sel.has(r.id) ? ' checked' : ''}><button type="button" class="fila__d fila__b" data-rem="${esc(r.id)}"><b>No. ${r.numero}</b><small>${esc(cuando(r.entregado_en))} · ${r.items.map((i) => `${num(i.cantidad)} ${esc(i.unidad)}`).join(' + ')}${K.admin ? ` · ${r.valor == null ? 'sin precio' : plata(r.valor)}` : ''}</small></button><span class="badge${r.dias > 60 ? ' badge--mal' : r.dias > 30 ? ' badge--co' : ''}">${num(r.dias)} d</span></div>`).join('')}</div>
          <div class="acc"><button type="button" class="btn btn--rojo btn--bloque" data-facturar="${esc(c.clave)}"${n ? '' : ' disabled'}>${n > 1 ? `Facturar juntas (${n})` : 'Facturar'}</button><button type="button" class="enlace" data-nofact="${esc(c.clave)}"${n ? '' : ' hidden'}>No se factura</button></div></details>`; }).join('') || '<div class="cuadre cuadre--ok"><div><b>Todo facturado</b><p>No hay remisiones pendientes.</p></div></div>'}`;
    };
    const escogidas = (clave) => C.cartera(D.pendientes, hoyStr()).find((c) => c.clave === clave).remisiones.filter((r) => sel.has(r.id));
    const facturar = (rs) => {
      const v = C.suma(rs, (r) => r.valor);
      K.abrir(`<h2 id="dlg-t">Facturar a ${esc(rs[0].cliente)}</h2><p>${plural(rs.length, 'remisión', 'remisiones')}: ${rs.map((r) => r.numero).sort((a, b) => a - b).join(', ')}${K.admin && v ? ` · ${plata(v)}` : ''}</p>${campo('f-num', 'Número de la factura', '', 'maxlength="30"')}${campo('f-fec', 'Fecha de la factura', hoyStr(), `type="date" max="${hoyStr()}"`)}${campo('f-obs', 'Observación (opcional)', '', 'maxlength="200"')}${K.pie('Facturar')}`, async (f) => {
        const n = $('#f-num', f).value.trim(); if (!n) throw new Error('FALTA_FACTURA');
        await K.rpc('rem_facturar_varias', { p_ids: rs.map((r) => r.id), p_estado: 'facturada', p_numero: n, p_fecha: $('#f-fec', f).value || null, p_observacion: $('#f-obs', f).value.trim() || null }); rs.forEach((r) => sel.delete(r.id)); K.refrescar(`Quedaron en la factura ${n}.`);
      }, true);
    };
    const noFacturar = (rs) => K.pedirMotivo(`¿No facturar ${plural(rs.length, 'remisión', 'remisiones')}?`, 'Salen de la lista. Se puede cambiar después desde la remisión.', 'No se facturan', async (m) => { await K.rpc('rem_facturar_varias', { p_ids: rs.map((r) => r.id), p_estado: 'no_facturable', p_observacion: m }); rs.forEach((r) => sel.delete(r.id)); K.refrescar('Guardado.'); });

    /* ---------- Facturas ---------- */
    const htmlFacturas = () => {
      const fila = (f) => `<button type="button" class="fila fila--btn" data-factura="${esc(f.id)}"><span class="fila__d"><b>${esc(f.numero)} · ${esc(f.cliente)}</b><small>${fecha(f.fecha)} · ${plural(f.remisiones, 'remisión', 'remisiones')}${f.fecha_pago ? ` · pagada el ${fecha(f.fecha_pago)}` : ''}</small></span><span class="fila__v">${K.admin && f.valor != null ? `<b>${plata(f.valor)}</b>` : ''}${f.fecha_pago ? '<span class="badge badge--ok">Pagada</span>' : `<span class="badge badge--co">${plural(C.entreDias(f.fecha, hoyStr()), 'día', 'días')}</span>`}</span></button>`;
      const p = (t, sub, l, v) => `<section class="panel"><h2>${t}<small>${sub}</small></h2><div class="lista">${l.map(fila).join('') || vacio(v)}</div></section>`, debe = D.facturas.filter((f) => !f.fecha_pago).reverse(), pagas = D.facturas.filter((f) => f.fecha_pago);
      return p('Por cobrar', K.admin ? plata(C.suma(debe, (f) => f.valor)) : num(debe.length), debe, 'No hay facturas por cobrar.') + p('Pagadas', 'últimos 90 días', pagas, 'Ninguna todavía.');
    };
    const verFactura = (x) => {
      const { f } = K.abrir(`<h2 id="dlg-t">Factura ${esc(x.numero)}</h2>${K.co([['Cliente', x.cliente], ['Fecha', fecha(x.fecha)], ['Valor', K.admin && x.valor != null ? plata(x.valor) : ''], ['Observación', x.observacion], ['Pagada', x.fecha_pago && fecha(x.fecha_pago)]])}<div class="lista" data-rems>${vacio('Cargando…')}</div>
        ${x.fecha_pago ? '<button type="button" class="enlace enlace--rojo" data-nopago>No la han pagado</button><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>' : campo('f-pago', 'Fecha en que la pagaron', hoyStr(), `type="date" min="${x.fecha}" max="${hoyStr()}"`) + K.pie('Marcar pagada', 'Cerrar')}`, async (g) => {
        await K.rpc('rem_cobrar_factura', { p_id: x.id, p_fecha: $('#f-pago', g).value }); K.refrescar('Factura pagada.');
      });
      $('[data-nopago]', f)?.addEventListener('click', async (e) => { ocupado(e.currentTarget, true); try { await K.rpc('rem_cobrar_factura', { p_id: x.id, p_fecha: null }); $('#dlg').close(); K.refrescar('Quedó por cobrar.'); } catch (err) { K.avisar(K.textoError(err), 'mal'); } });
      K.rpc('rem_buscar', { p_texto: x.numero }).then((l) => { const rs = l.filter((r) => r.factura_id === x.id), c = $('[data-rems]', f); c.innerHTML = rs.map(K.filaRem).join(''); c.addEventListener('click', (e) => { const b = e.target.closest('[data-rem]'); if (b) K.abrirRem(rs.find((r) => r.id === b.dataset.rem)); }); }).catch(() => { $('[data-rems]', f).innerHTML = vacio('No se pudieron cargar las remisiones.'); });
    };

    /* ---------- Gastos (administrador) ---------- */
    const htmlGastos = () => {
      const g = D.gastos.filter((x) => !x.anulado), por = [...C.grupo(g, (x) => x.categoria)].map(([k, l]) => [CATEGORIA[k], C.suma(l, (x) => x.monto)]).sort((a, b) => b[1] - a[1]);
      return `<button type="button" class="btn btn--rojo btn--bloque btn--alto" data-gasto="">${K.ic('mas')}<span>Registrar gasto</span></button><div class="tarjeta">${campo('g-mes', 'Mes', mes, `type="month" max="${hoyStr().slice(0, 7)}"`)}${por.map(([t, v]) => `<div class="co-l"><span>${t}</span><b>${plata(v)}</b></div>`).join('')}<div class="co-l"><span>Total del mes</span><b>${plata(C.suma(g, (x) => x.monto))}</b></div></div>
        <section class="panel"><h2>Gastos</h2><div class="lista">${D.gastos.map((x) => `<button type="button" class="fila fila--btn${x.anulado ? ' anulada' : ''}" data-gasto="${esc(x.id)}">${K.chapa(x.placa)}<span class="fila__d"><b>${CATEGORIA[x.categoria]}</b><small>${fecha(x.fecha)}${x.galones ? ` · ${num(x.galones)} gal` : ''}${x.nota ? ' · ' + esc(x.nota) : ''}</small></span><span class="fila__v"><b>${plata(x.monto)}</b></span></button>`).join('') || vacio('Sin gastos en este mes.')}</div></section>`;
    };
    const editarGasto = async (x) => {
      if (x?.anulado) return K.abrir(`<h2 id="dlg-t">Gasto anulado</h2>${K.co([['Motivo', x.anulado_motivo], ['Valor', plata(x.monto)]])}<div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false, true);
      const id = x?.id || crypto.randomUUID(), D0 = K.datos();
      const { f } = K.abrir(`<h2 id="dlg-t">${x ? 'Gasto' : 'Registrar gasto'}</h2><div class="dos dos--txt"><div><label for="g-pla">Vehículo</label><select id="g-pla" class="campo"><option value="">Elija</option>${D0.vehiculos.map((v) => `<option value="${esc(v.placa)}"${v.placa === x?.placa ? ' selected' : ''}>${esc(K.placaTxt(v.placa))}</option>`).join('')}</select></div>
        <div>${campo('g-fec', 'Fecha', x?.fecha || hoyStr(), `type="date" max="${hoyStr()}"`)}</div></div><label for="g-cat">Qué fue</label><select id="g-cat" class="campo">${Object.entries(CATEGORIA).map(([a, b]) => `<option value="${a}"${a === x?.categoria ? ' selected' : ''}>${b}</option>`).join('')}</select>
        <div class="dos dos--txt"><div>${campo('g-mon', 'Valor', x ? num(x.monto) : '', 'inputmode="numeric" data-plata')}</div><div data-gal>${campo('g-gal', 'Galones', x?.galones ? num(x.galones) : '', 'inputmode="decimal" maxlength="9"')}</div></div>
        <label for="g-sal">Salida (opcional)</label><select id="g-sal" class="campo"><option value="">No es de una salida</option></select><p class="nota">Si la escoge, el gasto cuenta en la ganancia de los clientes de ese viaje.</p>${campo('g-com', 'Número del recibo (opcional)', x?.comprobante_num, 'maxlength="40"')}${campo('g-not', 'Nota (opcional)', x?.nota, 'maxlength="200"')}
        ${x?.foto_url ? `<img class="miniatura" data-ruta="${esc(x.foto_url)}" alt="Foto del recibo">` : '<div data-foto><button type="button" class="btn btn--claro btn--bloque" data-tomar>Foto del recibo (opcional)</button><input type="file" accept="image/*" hidden><img class="miniatura" alt="Foto del recibo" hidden></div>'}
        ${x ? '<button type="button" class="enlace enlace--rojo" data-anular>Anular gasto</button>' : ''}${K.pie('Guardar')}`, async (g) => {
        const m = monto($('#g-mon', g)), gal = $('#g-gal', g).value.trim() ? K.cantidadDe($('#g-gal', g).value) : null, cat = $('#g-cat', g).value;
        if (!$('#g-pla', g).value) throw new Error('SIN_VEHICULO'); if (!m) throw new Error('PRECIO_NO_VALIDO'); if (cat === 'combustible' && $('#g-gal', g).value.trim() && !gal) throw new Error('FALTA_CANTIDAD');
        const im = laFoto && await laFoto(); if (im) await E.subir(K.sb, `gastos/${id}.jpg`, E.archivoDe(im));
        await K.rpc('rem_guardar_gasto', { p_id: id, p: { placa: $('#g-pla', g).value, fecha: $('#g-fec', g).value, categoria: cat, monto: String(m), galones: gal ? String(gal) : '', salida: $('#g-sal', g).value, comprobante: $('#g-com', g).value, nota: $('#g-not', g).value } }); K.refrescar('Gasto guardado.');
      });
      const caja2 = $('[data-foto]', f), laFoto = caja2 && E.foto(caja2); E.mostrar(K.sb, f);
      const gal = () => { $('[data-gal]', f).hidden = $('#g-cat', f).value !== 'combustible'; }; gal(); $('#g-cat', f).addEventListener('change', gal);
      const salidas = async () => { const s = $('#g-sal', f), p = $('#g-pla', f).value; if (!p) return; const l = await leer(K.sb.from('rem_salidas').select('*').eq('placa', p).neq('estado', 'anulada').order('salio_en', { ascending: false }).limit(30)).catch(() => []);
        if (p !== $('#g-pla', f).value) return; if (x?.salida_id && x.placa === p && !l.some((y) => y.id === x.salida_id)) l.push({ id: x.salida_id, salio_en: x.fecha + 'T17:00:00Z', conductor_nombre: 'la que tenía' });
        s.innerHTML = '<option value="">No es de una salida</option>' + l.map((y) => `<option value="${esc(y.id)}"${y.id === x?.salida_id ? ' selected' : ''}>${esc(cuando(y.salio_en))} · ${esc(y.conductor_nombre)}</option>`).join(''); };
      $('#g-pla', f).addEventListener('change', salidas); salidas();
      $('[data-anular]', f)?.addEventListener('click', () => K.pedirMotivo('¿Anular este gasto?', 'Deja de contar en los reportes.', 'Anular', async (m) => { await K.rpc('rem_anular_gasto', { p_id: x.id, p_motivo: m }); K.refrescar('Gasto anulado.'); }));
    };

    /* ---------- Precios (administrador) ---------- */
    const htmlPrecios = () => {
      const D0 = K.datos(), hoy = hoyStr(), nombre = (id) => D0.clientes.find((c) => c.id === id)?.nombre || 'Cliente', vig = (s, c) => D.tarifas.find((t) => t.servicio_id === s && t.cliente_id === c && t.vigente_desde <= hoy), futura = (s, c) => D.tarifas.filter((t) => t.servicio_id === s && t.cliente_id === c && t.vigente_desde > hoy).at(-1);
      const txt = (t, f) => (t?.precio != null ? plata(t.precio) : 'Sin precio') + (f ? `<small>desde ${fecha(f.vigente_desde)}: ${f.precio == null ? 'el de todos' : plata(f.precio)}</small>` : '');
      return `<p class="nota nota--0">Cada remisión guarda el precio del día en que se entregó. Cambiar un precio no cambia lo ya hecho.</p>${D0.servicios.filter((s) => s.activo).map((s) => { const esp = [...new Set(D.tarifas.filter((t) => t.servicio_id === s.id && t.cliente_id).map((t) => t.cliente_id))].map((c) => [c, vig(s.id, c), futura(s.id, c)]).filter(([, a, b]) => a?.precio != null || b);
        return `<section class="panel"><h2>${esc(s.nombre)}<small>por ${esc(s.unidad)}</small></h2><div class="lista"><button type="button" class="fila fila--btn" data-precio="${esc(s.id)}"><span class="fila__d"><b>Para todos</b></span><span class="fila__v"><b>${txt(vig(s.id, null), futura(s.id, null))}</b></span></button>
          ${esp.map(([c, a, b]) => `<button type="button" class="fila fila--btn" data-precio="${esc(s.id)}" data-cliente="${esc(c)}"><span class="fila__d"><b>${esc(nombre(c))}</b></span><span class="fila__v"><b>${txt(a?.precio == null ? null : a, b)}</b></span></button>`).join('')}</div><button type="button" class="enlace" data-precio="${esc(s.id)}" data-cliente="nuevo">+ Precio especial para un cliente</button></section>`; }).join('') || vacio('Agregue los servicios en Ajustes.')}
        <button type="button" class="btn btn--claro btn--bloque" data-recalcular>Poner precio a remisiones ya hechas</button>`;
    };
    const editarPrecio = (serv, cli) => {
      const D0 = K.datos(), s = D0.servicios.find((x) => x.id === serv), hist = D.tarifas.filter((t) => t.servicio_id === serv && t.cliente_id === (cli || null)), esNuevo = cli === 'nuevo';
      K.abrir(`<h2 id="dlg-t">${esc(s.nombre)}</h2>${esNuevo ? `<label for="p-cli">Cliente</label><select id="p-cli" class="campo"><option value="">Elija el cliente</option>${D0.clientes.filter((c) => c.activo).map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}</option>`).join('')}</select>` : `<p>${cli ? 'Precio para ' + esc(D0.clientes.find((c) => c.id === cli)?.nombre) : 'Precio para todos'}</p>`}
        ${campo('p-pre', `Precio por ${esc(s.unidad)}`, '', 'inputmode="numeric" data-plata')}${cli && !esNuevo ? '<p class="nota">Vacío: vuelve al precio de todos.</p>' : ''}${campo('p-des', 'Desde qué día', hoyStr(), 'type="date"')}${hist.length && !esNuevo ? `<div class="lista" style="margin-top:14px">${hist.slice(0, 8).map((t) => `<div class="co-l"><span>Desde ${fecha(t.vigente_desde)}</span><b>${t.precio == null ? 'El de todos' : plata(t.precio)}</b></div>`).join('')}</div>` : ''}${K.pie('Guardar')}`, async (f) => {
        const c = esNuevo ? $('#p-cli', f).value : cli || null, p = monto($('#p-pre', f)); if (esNuevo && !c) throw new Error('FALTA_CLIENTE'); if (p == null && (!c || esNuevo)) throw new Error('PRECIO_NO_VALIDO');
        await K.rpc('rem_guardar_tarifa', { p_servicio: serv, p_cliente: c, p_precio: p, p_desde: $('#p-des', f).value || null }); K.refrescar('Precio guardado.');
      }, true);
    };
    const recalcular = () => K.abrir(`<h2 id="dlg-t">Poner precio a remisiones ya hechas</h2><p>Usa el precio que estaba vigente el día de cada entrega.</p><div class="dos dos--txt"><div>${campo('q-a', 'Desde', hoyStr().slice(0, 8) + '01', 'type="date"')}</div><div>${campo('q-b', 'Hasta', hoyStr(), 'type="date"')}</div></div>
      <label class="marca"><input type="checkbox" id="q-todas"><span>Cambiar también las que ya tienen precio</span></label>${campo('q-mot', 'Motivo', '', 'maxlength="200"')}${K.pie('Recalcular')}`, async (f) => {
      const todas = $('#q-todas', f).checked, m = $('#q-mot', f).value.trim(); if (m.length < 3) throw new Error('FALTA_MOTIVO'); if (todas && !K.confirmado(f, 'Cambia el valor de remisiones que ya tenían precio, incluso facturadas.')) return false;
      const n = await K.rpc('rem_recalcular', { p_desde: $('#q-a', f).value || null, p_hasta: $('#q-b', f).value || null, p_todas: todas, p_motivo: m }); K.refrescar(n ? `Se revisaron ${plural(n, 'remisión', 'remisiones')}.` : 'No había remisiones sin precio.');
    }, true);

    caja.addEventListener('click', (e) => {
      const b = e.target.closest('[data-parte],[data-rem],[data-facturar],[data-nofact],[data-factura],[data-gasto],[data-precio],[data-recalcular]'); if (!b) return; const d = b.dataset;
      if (d.parte) { parte = d.parte; $$('[data-parte]', caja).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); return pintar(); }
      if (d.rem) return K.abrirRem(D.pendientes.find((r) => r.id === d.rem)); if (d.facturar) return facturar(escogidas(d.facturar)); if (d.nofact) return noFacturar(escogidas(d.nofact));
      if (d.factura) return verFactura(D.facturas.find((x) => x.id === d.factura)); if (d.gasto !== undefined) return editarGasto(D.gastos.find((x) => x.id === d.gasto)); if (d.precio) return editarPrecio(d.precio, d.cliente); recalcular();
    });
    caja.addEventListener('change', (e) => {
      const t = e.target; if (t.id === 'g-mes' && t.value) { mes = t.value; return cargar(); }
      if (t.dataset.una) { if (t.checked) sel.add(t.dataset.una); else sel.delete(t.dataset.una); }
      else if (t.dataset.todas) { for (const r of C.cartera(D.pendientes, hoyStr()).find((c) => c.clave === t.dataset.todas).remisiones) if (t.checked) sel.add(r.id); else sel.delete(r.id); } else return;
      const g = t.closest('details'); abiertos.add(g.dataset.cli); const foco = t.dataset.una ? `[data-una="${t.dataset.una}"]` : `[data-todas="${CSS.escape(t.dataset.todas)}"]`; pintar(); $(foco, caja)?.focus();
    });
    caja.addEventListener('toggle', (e) => { const c = e.target.dataset?.cli; if (c) { if (e.target.open) abiertos.add(c); else abiertos.delete(c); } }, true);
    return { pintar, cargar };
  };
  window.RemVentas = { montar };
})();
