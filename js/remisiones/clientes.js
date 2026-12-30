/* Servisol Group · Servicios: pestaña «Clientes» (gerente y administrador, los dos ven y hacen lo mismo).
   A crédito: cuánto debe, qué está vencido, abonos y estado de cuenta. De contado: si ya pagó cada servicio.
   Lo que debe cada uno lo saca el servidor (supabase/97) de sus servicios y sus pagos; aquí no se calcula. */
(() => {
  'use strict';
  const montar = (K) => {
    const { $, $$, esc, num, plata, cuando, hoyStr, plural, soloNum, sinTildes } = window.Zona, C = window.RemCalculos, caja = $('#clientes');
    const MEDIO = { efectivo: 'Efectivo', transferencia: 'Transferencia', consignacion: 'Consignación', nequi: 'Nequi' };
    const TIPOS = [['credito', 'A crédito'], ['contado', 'De contado'], ['todos', 'Todos']], POD = [['foto', 'Foto'], ['gps', 'Ubicación']], PIDE = [['no', 'No se pide'], ['opcional', 'Opcional'], ['obligatorio', 'Obligatorio']];
    let tipo = 'credito', busca = '', cuentas = null, abierto = null, det = null, aviso = '', pedido = 0;
    const fecha = (f) => f.split('-').reverse().join('/'), vacio = (t) => `<p class="vacio">${t}</p>`, monto = (i) => { const v = soloNum(i.value); return v ? Number(v) : null; };
    const campo = (id, t, v = '', x = '') => `<label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${x}>`;
    const elegir = (id, t, v, ops) => `<label for="${id}">${t}</label><select id="${id}" class="campo">${ops.map(([a, b]) => `<option value="${a}"${a === v ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
    const lista = () => K.datos().clientes.map((c) => ({ ...c, ...(cuentas?.find((x) => x.cliente_id === c.id) || { tipo: 'contado', debe: 0, vencido: 0, favor: 0, sin_valor: 0, sin_pagar: 0, entregas: 0, dias_pago: 30, saldo_inicial: 0, nit: '', nota: '' }) }));
    const uno = (id) => lista().find((c) => c.id === id), que = (r) => r.items.map((i) => `${num(i.cantidad)} ${i.unidad} de ${i.servicio}`).join(' + ');

    const cargar = async () => {
      const n = ++pedido, id = abierto;
      try {
        const [a, b] = await Promise.all([K.rpc('rem_ver_cuentas'), id ? K.rpc('rem_ver_cuenta', { p_cliente: id }) : null]);
        if (n !== pedido) return; cuentas = a; if (id === abierto) det = b; aviso = '';
      } catch (e) { if (n !== pedido) return; aviso = K.textoError(e); }
      pintar();
    };
    const abrirFicha = (id) => { abierto = id; det = null; pintar(); cargar(); window.scrollTo(0, 0); };

    /* ---------- La lista ---------- */
    const filas = () => {
      const t = sinTildes(busca).trim().toLowerCase();
      const l = lista().filter((c) => (tipo === 'todos' || c.tipo === tipo) && (!t || sinTildes(`${c.nombre} ${c.nit}`).toLowerCase().includes(t))).sort((a, b) => b.activo - a.activo || b.vencido - a.vencido || b.debe - a.debe || a.nombre.localeCompare(b.nombre));
      return l.map((c) => { const cred = c.tipo === 'credito', b = !c.activo ? ['mal', 'Inactivo'] : c.vencido > 0 ? ['mal', `Vencido ${plata(c.vencido)}`] : cred && c.cupo && c.debe > c.cupo ? ['co', 'Pasó el cupo'] : c.sin_valor ? ['co', `${num(c.sin_valor)} sin valor`] : c.debe > 0 ? (cred ? ['ok', 'Al día'] : ['co', 'Sin pagar']) : c.favor > 0 ? ['ok', `A favor ${plata(c.favor)}`] : ['ok', 'No debe'];
        return `<button type="button" class="fila fila--btn" data-cli="${esc(c.id)}"><span class="fila__d"><b>${esc(c.nombre)}</b><small>${tipo === 'todos' ? (cred ? 'A crédito · ' : 'De contado · ') : ''}${c.ultima ? `Último servicio: ${fecha(c.ultima)}` : 'Sin servicios'}</small></span><span class="fila__v">${c.debe > 0 ? `<b>${plata(c.debe)}</b>` : ''}<span class="badge badge--${b[0]}">${b[1]}</span></span>${K.ic('flecha')}</button>`; }).join('')
        || vacio(t ? 'Ningún cliente con ese nombre.' : tipo === 'credito' ? 'Todavía no hay clientes a crédito. Toque «Nuevo cliente», o ábralo en De contado y cámbielo a crédito.' : 'Todavía no hay clientes aquí.');
    };
    const htmlLista = () => { const l = lista(), s = (t, k) => l.filter((c) => c.tipo === t).reduce((a, c) => a + Number(c[k]), 0), n = (t) => l.filter((c) => t === 'todos' || c.tipo === t).length, venc = s('credito', 'vencido');
      return `<button type="button" class="btn btn--rojo btn--bloque btn--alto" data-nuevo>${K.ic('mas')}<span>Nuevo cliente</span></button>
        <div class="kpis"><div class="kpi"><small>Deben a crédito</small><b>${plata(s('credito', 'debe'))}</b></div><div class="kpi${venc ? ' kpi--mal' : ''}"><small>Vencido</small><b>${plata(venc)}</b></div><div class="kpi"><small>Contado sin pagar</small><b>${plata(s('contado', 'debe'))}</b></div></div>
        <div class="seg seg--tres" role="group" aria-label="Qué clientes ver">${TIPOS.map(([a, b]) => `<button type="button" data-tipo="${a}" aria-pressed="${a === tipo}">${b.replace(/^(A|De) c/, 'C')} (${n(a)})</button>`).join('')}</div>
        <div class="buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="cl-buscar" placeholder="Buscar nombre o NIT" autocomplete="off" aria-label="Buscar cliente" value="${esc(busca)}"></div>
        <div class="tarjeta lista" id="cl-lista">${filas()}</div>`; };

    /* ---------- La ficha ---------- */
    const estadoDe = (e, c) => (e.valor == null ? ['co', 'Sin valor'] : e.saldo <= 0 ? ['ok', e.medio ? `Pagada · ${MEDIO[e.medio]}` : 'Pagada'] : c.tipo === 'contado' ? ['co', 'Sin pagar'] : e.vence < hoyStr() ? ['mal', `Venció hace ${plural(C.entreDias(e.vence, hoyStr()), 'día', 'días')}`] : ['co', e.vence === hoyStr() ? 'Vence hoy' : `Vence en ${plural(C.entreDias(hoyStr(), e.vence), 'día', 'días')}`]);
    const htmlFicha = () => {
      const c = uno(abierto); if (!c) return vacio('Ese cliente ya no está.');
      const cred = c.tipo === 'credito', libre = c.cupo ? c.cupo - c.debe : null;
      const cab = `<div class="cab-paso"><button type="button" class="btn btn--claro btn--chico" data-volver>${K.ic('atras')}<span>Clientes</span></button></div>
        <section class="tarjeta"><h2 class="t-grande">${esc(c.nombre)}</h2><p class="nota nota--0">${[cred ? `A crédito, paga a ${plural(c.dias_pago, 'día', 'días')}` : 'De contado', c.nit && 'NIT o cédula ' + esc(c.nit), esc(c.telefono || ''), !c.activo && 'Inactivo'].filter(Boolean).join(' · ')}</p>
        <div class="co-l"><span>Debe</span><b>${plata(c.debe)}</b></div>${c.vencido > 0 ? `<div class="co-l"><span>Vencido</span><b style="color:var(--mal)">${plata(c.vencido)}</b></div>` : ''}${c.favor > 0 ? `<div class="co-l"><span>Saldo a favor</span><b>${plata(c.favor)}</b></div>` : ''}${cred && c.cupo ? `<div class="co-l"><span>Cupo</span><b>${plata(c.cupo)}</b></div><div class="co-l"><span>${libre < 0 ? 'Se pasó del cupo en' : 'Le queda de cupo'}</span><b>${plata(Math.abs(libre))}</b></div>` : ''}
        ${c.sin_valor ? `<div class="alerta">${plural(c.sin_valor, 'servicio no tiene valor y no está', 'servicios no tienen valor y no están')} en la deuda. Ponga el precio acordado abajo, o el valor en cada servicio.</div>` : ''}${c.nota ? `<p class="nota">${esc(c.nota)}</p>` : ''}
        <div class="acc">${cred || c.debe > 0 ? '<button type="button" class="btn btn--rojo" data-pago>Registrar pago</button>' : ''}<button type="button" class="btn btn--claro" data-cuenta>Estado de cuenta</button><button type="button" class="btn btn--claro" data-editar>Editar</button></div></section>`;
      if (!det) return cab + (aviso ? '' : vacio('Cargando…'));
      const ent = det.entregas.map((e) => { const [b, t] = estadoDe(e, c); return `<button type="button" class="fila fila--btn" data-entrega="${esc(e.id || 'antes')}"><span class="fila__d"><b>${e.id ? 'No. ' + e.numero : 'Lo que debía antes'}</b><small>${fecha(e.fecha)}${e.rem ? ' · ' + esc(que(e.rem)) : ''}</small></span><span class="fila__v">${e.valor != null ? `<b>${plata(e.valor)}</b>` : ''}${e.saldo > 0 && e.saldo < e.valor ? `<small>Falta ${plata(e.saldo)}</small>` : ''}<span class="badge badge--${b}">${t}</span></span></button>`; }).join('');
      const pag = det.pagos.map((g) => `<button type="button" class="fila fila--btn${g.anulado ? ' anulada' : ''}" data-un-pago="${esc(g.id)}"><span class="fila__d"><b>${MEDIO[g.medio]}</b><small>${fecha(g.fecha)} · ${g.numero ? 'Servicio No. ' + g.numero : 'Abono'}${g.referencia ? ' · ' + esc(g.referencia) : ''}</small></span><span class="fila__v"><b>${plata(g.valor)}</b></span></button>`).join('');
      const pre = det.precios.map((p) => `<button type="button" class="fila fila--btn" data-precio="${esc(p.servicio_id)}"><span class="fila__d"><b>${esc(p.servicio)}</b><small>por ${esc(p.unidad)}${p.precio != null && !p.propio ? ' · el de todos' : ''}</small></span><span class="fila__v"><b>${p.precio == null ? 'Sin precio' : plata(p.precio)}</b></span></button>`).join('');
      return `${cab}<section class="panel"><h2>Servicios<small>${num(c.entregas)}</small></h2><div class="lista">${ent || vacio('Todavía no tiene servicios.')}</div></section>
        <section class="panel"><h2>Pagos</h2><div class="lista">${pag || vacio('Todavía no hay pagos.')}</div></section>
        <section class="panel"><h2>Precio acordado</h2><div class="lista">${pre || vacio('No hay servicios.')}</div></section>`;
    };
    const pintar = () => {
      const foco = document.activeElement?.id === 'cl-buscar' ? document.activeElement.selectionStart : null;
      caja.innerHTML = (aviso ? `<div class="alerta alerta--mal">${esc(aviso)}</div>` : '') + (!cuentas ? (aviso ? '' : vacio('Cargando…')) : abierto ? htmlFicha() : htmlLista());
      if (foco != null && $('#cl-buscar')) { $('#cl-buscar').focus(); $('#cl-buscar').setSelectionRange(foco, foco); }
    };

    /* ---------- Guardar el cliente ---------- */
    const editar = (c) => {
      const id = c?.id || crypto.randomUUID(), porDefecto = c?.tipo || (tipo === 'contado' ? 'contado' : 'credito'), op = (k) => [['', `Igual que todos (${PIDE.find(([x]) => x === K.ajustes()['entrega_' + k])[1].toLowerCase()})`], ...PIDE];
      const { f } = K.abrir(`<h2 id="dlg-t">${c ? 'Editar cliente' : 'Nuevo cliente'}</h2><div class="seg" role="group" aria-label="Cómo paga">${TIPOS.slice(0, 2).map(([a, b]) => `<button type="button" data-paga="${a}" aria-pressed="${a === porDefecto}">${b}</button>`).join('')}</div>
        ${campo('k-nom', 'Nombre o empresa', c?.nombre, 'maxlength="80"')}${campo('k-nit', 'NIT o cédula (opcional)', c?.nit, 'maxlength="20"')}${campo('k-tel', 'Teléfono (opcional)', c?.telefono, 'maxlength="40" type="tel"')}
        <div data-credito>${campo('k-dias', 'Días que tiene para pagar', c?.dias_pago ?? 30, 'inputmode="numeric" maxlength="3"')}${campo('k-cupo', 'Cupo máximo (opcional)', c?.cupo ? num(c.cupo) : '', 'inputmode="numeric" data-plata')}<p class="nota">Si se pasa, le avisa al asignar y usted decide.</p>
          ${campo('k-ini', 'Lo que ya debe de antes (opcional)', c?.saldo_inicial > 0 ? num(c.saldo_inicial) : '', 'inputmode="numeric" data-plata')}<p class="nota">Solo lo que no esté en los servicios de aquí.</p></div>
        ${campo('k-dir', 'Dirección', c?.direccion, 'maxlength="120"')}${campo('k-ciu', 'Ciudad', c ? c.ciudad : 'Cartagena', 'maxlength="60"')}${campo('k-map', 'Enlace de Google Maps (opcional)', c?.mapa, 'maxlength="1200" inputmode="url"')}${campo('k-not', 'Nota (opcional)', c?.nota, 'maxlength="200"')}
        ${c ? POD.map(([k, t]) => elegir('k-' + k, `${t} al entregar`, c['pod_' + k] || '', op(k))).join('') + `<label class="marca"><input type="checkbox" id="k-act"${c.activo ? ' checked' : ''}><span>Activo</span></label>` : ''}${K.pie('Guardar')}`, async (g) => {
        const v = (x) => $(x, g).value.trim(), t = $('[data-paga][aria-pressed=true]', g).dataset.paga, mapa = C.enlaceMapa(v('#k-map')), dias = v('#k-dias');
        if (v('#k-nom').length < 2) throw new Error('FALTA_CLIENTE'); if (mapa == null) throw new Error('MAPA_NO_VALIDO'); if (t === 'credito' && (!/^\d{1,3}$/.test(dias) || Number(dias) > 365)) throw new Error('DIAS_NO_VALIDOS');
        await K.rpc('rem_guardar_cuenta', { p_id: id, p: { tipo: t, nombre: v('#k-nom'), nit: v('#k-nit'), telefono: v('#k-tel'), dias_pago: t === 'credito' ? dias : '', cupo: soloNum(v('#k-cupo')), saldo_inicial: soloNum(v('#k-ini')), direccion: v('#k-dir'), ciudad: v('#k-ciu'), mapa, nota: v('#k-not'),
          pod_foto: $('#k-foto', g)?.value || '', pod_gps: $('#k-gps', g)?.value || '', activo: $('#k-act', g)?.checked ?? true } });
        if (!c) tipo = t; K.sumarCambio(); await K.cargar(); K.refrescar('Cliente guardado.');
      });
      const ver = () => { $('[data-credito]', f).hidden = $('[data-paga=credito]', f).getAttribute('aria-pressed') !== 'true'; }; ver();
      f.addEventListener('click', (e) => { const b = e.target.closest('[data-paga]'); if (!b) return; $$('[data-paga]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); ver(); });
    };

    /* ---------- Pagos, valores y precios ---------- */
    const pagar = (c, e) => { // e: un servicio; sin e, un abono a la cuenta
      const id = crypto.randomUUID(), sin = e && e.valor == null;
      K.abrir(`<h2 id="dlg-t">${e ? `Pago de la No. ${e.numero}` : 'Registrar pago'}</h2><p>${esc(c.nombre)}${sin ? '' : ` · debe ${plata(e ? e.saldo : c.debe)}`}</p>${campo('g-val', sin ? 'Valor del servicio, pagado completo' : 'Cuánto pagó', e && !sin ? num(e.saldo) : '', 'inputmode="numeric" data-plata')}
        ${elegir('g-med', 'Cómo pagó', '', [['', 'Elija'], ...Object.entries(MEDIO)])}${campo('g-fec', 'Fecha', hoyStr(), `type="date" max="${hoyStr()}"`)}${campo('g-ref', 'Referencia (opcional)', '', 'maxlength="60"')}${e ? '' : '<p class="nota">Se le abona a lo más viejo primero.</p>'}${K.pie('Guardar pago')}`, async (f) => {
        const v = monto($('#g-val', f)), m = $('#g-med', f).value; if (!v) throw new Error('PRECIO_NO_VALIDO'); if (!m) throw new Error('FALTA_MEDIO');
        if (!e && v > c.debe && !K.confirmado(f, `Es más de lo que debe: le quedan ${plata(v - c.debe)} a favor.`)) return false;
        await K.rpc('rem_guardar_pago', { p_id: id, p: { cliente: c.id, remision: e?.id || '', valor: String(v), valor_entrega: sin ? String(v) : '', medio: m, fecha: $('#g-fec', f).value, referencia: $('#g-ref', f).value } }); K.refrescar('Pago guardado.');
      }, true);
    };
    const ponerValor = (e) => K.abrir(`<h2 id="dlg-t">Valor de la No. ${e.numero}</h2><p>${esc(que(e.rem))}</p>${campo('g-val', 'Valor total', e.valor != null ? num(e.valor) : '', 'inputmode="numeric" data-plata')}${K.pie('Guardar')}`, async (f) => {
      const v = monto($('#g-val', f)); if (v == null) throw new Error('PRECIO_NO_VALIDO'); await K.rpc('rem_poner_valor', { p_remision: e.id, p_valor: v }); K.refrescar('Valor guardado.');
    }, true);
    const verEntrega = (e) => {
      const c = uno(abierto); if (!e.id) return editar(c);
      const { f } = K.abrir(`<h2 id="dlg-t">Servicio No. ${e.numero}</h2>${K.co([['Cuándo', cuando(e.rem.entregado_en)], ['Qué', que(e.rem)], ['Valor', e.valor == null ? 'Sin valor' : plata(e.valor)], ['Falta por pagar', e.valor == null ? '' : plata(e.saldo)], ['Estado', estadoDe(e, c)[1]]])}
        <div class="dlg-acc2">${e.valor == null || e.saldo > 0 ? '<button type="button" class="btn btn--rojo btn--bloque" data-a="pagar">Marcar pagada</button>' : ''}<button type="button" class="btn btn--claro btn--bloque" data-a="valor">${e.valor == null ? 'Poner el valor' : 'Cambiar el valor'}</button><button type="button" class="btn btn--claro btn--bloque" data-a="ver">Ver el servicio</button></div>
        <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false, true);
      f.addEventListener('click', (x) => { const a = x.target.closest('[data-a]')?.dataset.a; if (a === 'pagar') pagar(c, e); if (a === 'valor') ponerValor(e); if (a === 'ver') K.abrirRem(e.rem); });
    };
    const verPago = (g) => {
      const { f } = K.abrir(`<h2 id="dlg-t">Pago de ${plata(g.valor)}</h2>${K.co([['Fecha', fecha(g.fecha)], ['Cómo pagó', MEDIO[g.medio]], ['De', g.numero ? 'Servicio No. ' + g.numero : 'Abono a la cuenta'], ['Referencia', g.referencia], ['Lo registró', g.creado_por_nombre], ['Anulado', g.anulado ? `${g.anulado_por_nombre || ''}: ${g.anulado_motivo}` : '']])}
        ${g.anulado ? '' : '<button type="button" class="enlace enlace--rojo" data-anular>Anular este pago</button>'}<div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false, true);
      $('[data-anular]', f)?.addEventListener('click', () => K.pedirMotivo('¿Anular este pago?', 'El cliente vuelve a deber ese valor.', 'Anular pago', async (m) => { await K.rpc('rem_anular_pago', { p_id: g.id, p_motivo: m }); K.refrescar('Pago anulado.'); }));
    };
    const ponerPrecio = (p) => K.abrir(`<h2 id="dlg-t">${esc(p.servicio)}</h2><p>Precio para ${esc(uno(abierto).nombre)}</p>${campo('g-val', `Precio por ${esc(p.unidad)}`, p.precio != null ? num(p.precio) : '', 'inputmode="numeric" data-plata')}<p class="nota">Vale desde hoy, y se les pone a sus servicios que no tienen valor. Los que ya tienen no cambian.</p>${K.pie('Guardar')}`, async (f) => {
      const v = monto($('#g-val', f)); if (!v && !p.propio) throw new Error('PRECIO_NO_VALIDO'); if (!v && !K.confirmado(f, 'Se quita su precio y queda con el de todos.')) return false;
      const n = await K.rpc('rem_precio_cliente', { p_cliente: abierto, p_servicio: p.servicio_id, p_precio: v }); K.refrescar(n ? `Precio guardado. ${plural(n, 'servicio quedó', 'servicios quedaron')} con valor.` : 'Precio guardado.');
    }, true);

    /* ---------- Estado de cuenta: sale por WhatsApp y lo envía la persona ---------- */
    const texto = (c) => { const l = det.entregas.filter((e) => e.saldo > 0).reverse();
      return [`*Servisol Group*`, `Estado de cuenta de ${c.nombre}`, fecha(hoyStr()), '', ...l.slice(0, 40).map((e) => `${e.id ? `Servicio No. ${e.numero}` : 'Saldo anterior'} · ${fecha(e.fecha)}${e.rem ? ' · ' + que(e.rem) : ''}: ${plata(e.saldo)}${c.tipo === 'credito' && e.vence < hoyStr() ? ' (vencida)' : ''}`), l.length > 40 ? `Y ${l.length - 40} más.` : '', '', `*Total: ${plata(c.debe)}*`, c.favor > 0 ? `Saldo a favor: ${plata(c.favor)}` : ''].filter((x, i, a) => x || a[i - 1]).join('\n').trim(); };
    const estadoCuenta = () => { const c = uno(abierto), t = texto(c), d = String(c.telefono || '').replace(/\D/g, '');
      K.abrir(`<h2 id="dlg-t">Estado de cuenta</h2><pre class="cl-texto">${esc(t)}</pre><a class="btn btn--rojo btn--bloque" target="_blank" rel="noopener" href="https://wa.me/${d.length === 10 ? '57' + d : d.length > 10 ? d : ''}?text=${encodeURIComponent(t)}">${K.ic('wa')}<span>Enviar por WhatsApp</span></a><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false, true); };

    caja.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if ('nuevo' in d) return editar(null); if (d.tipo) { tipo = d.tipo; return pintar(); } if (d.cli) return abrirFicha(d.cli); if ('volver' in d) { abierto = null; det = null; return pintar(); }
      if ('editar' in d) return editar(uno(abierto)); if (!det) return;
      if ('pago' in d) return pagar(uno(abierto)); if ('cuenta' in d) return estadoCuenta();
      if (d.entrega) return verEntrega(det.entregas.find((x) => (x.id || 'antes') === d.entrega)); if (d.unPago) return verPago(det.pagos.find((x) => x.id === d.unPago)); if (d.precio) ponerPrecio(det.precios.find((x) => x.servicio_id === d.precio));
    });
    caja.addEventListener('input', (e) => { if (e.target.id !== 'cl-buscar') return; busca = e.target.value; $('#cl-lista').innerHTML = filas(); });
    return { pintar, cargar };
  };
  /* Lo que se le dice al gerente al asignar. Vacío: no hay nada que avisar. */
  const avisoCredito = (c, plata) => {
    if (!c || c.tipo !== 'credito') return '';
    const con = Number(c.debe) + Number(c.esta || 0), l = [];
    if (c.vencido > 0) l.push(`Tiene ${plata(c.vencido)} vencidos.`);
    if (c.cupo && con > c.cupo) l.push(c.debe > c.cupo ? `Debe ${plata(c.debe)} y su cupo es ${plata(c.cupo)}.` : `Con este servicio debería ${plata(con)} y su cupo es ${plata(c.cupo)}.`);
    return l.join(' ');
  };
  window.RemClientes = { montar, avisoCredito };
})();
