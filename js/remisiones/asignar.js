/* Servisol Group · Remisiones: pestaña «Asignar» (gerente y administrador).
   El jefe deja lista la entrega para un conductor o para un carro. El conductor la ve arriba en «Mi día» y la remisión le sale llena. */
(() => {
  'use strict';
  const montar = (K) => {
    const { $, esc, num, hoyStr } = window.Zona, C = window.RemCalculos, caja = $('#asignar');
    const ESTADO = { pendiente: ['Pendiente', 'co'], en_curso: ['En curso', 'tr'], entregada: ['Entregada', 'ok'], cancelada: ['Cancelada', 'mal'] };
    const dia = (f) => { const n = C.entreDias(hoyStr(), f); return n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : n === -1 ? 'Ayer' : f.split('-').reverse().join('/'); };
    const fila = (a) => `<button type="button" class="fila fila--btn" data-trabajo="${esc(a.id)}"><span class="fila__d"><b>${esc(a.cliente)}</b><small>${esc([dia(a.fecha), a.cantidad ? `${num(a.cantidad)} ${a.unidad}` : '', a.servicio, a.conductor_nombre || 'Quien lleve el carro'].filter(Boolean).join(' · '))}</small></span>
      <span class="fila__v">${a.placa ? K.chapa(a.placa) : ''}${a.prioridad === 'alta' ? '<span class="badge badge--mal">Urgente</span>' : ''}</span></button>`;
    const pintar = () => {
      const l = K.vivo().asignaciones, g = (e, t) => { const x = l.filter((a) => a.estado === e); return x.length || e === 'pendiente' ? `<section class="panel"><h2>${t}<small>${num(x.length)}</small></h2><div class="lista">${x.map(fila).join('') || '<p class="vacio">No hay entregas pendientes.</p>'}</div></section>` : ''; };
      caja.innerHTML = `<div class="cab-paso"><h2 class="t-grande">Asignaciones</h2></div><button type="button" class="btn btn--rojo btn--bloque btn--alto" data-nuevo>${K.ic('mas')}<span>Asignar entrega</span></button>
        ${g('pendiente', 'Pendientes')}${g('en_curso', 'En curso')}${g('entregada', 'Entregadas hoy')}${g('cancelada', 'Canceladas hoy')}`;
    };
    const op = (v, t, sel, x = '') => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}${x}>${esc(t)}</option>`;
    const editar = (a) => {
      const D = K.datos(), V = K.vivo(), id = a?.id || crypto.randomUUID();
      const { f } = K.abrir(`<h2 id="dlg-t">${a ? 'Cambiar entrega' : 'Asignar entrega'}</h2>
        <label for="t-cli">Cliente</label><select id="t-cli" class="campo"><option value="">Elija el cliente</option>${D.clientes.filter((c) => c.activo || c.nombre === a?.cliente).map((c) => op(c.nombre, c.nombre, a?.cliente)).join('')}</select>
        <label for="t-dir">Obra o dirección</label><input id="t-dir" class="campo" maxlength="120" autocomplete="off" value="${esc(a?.direccion || '')}">
        <div class="dos dos--txt"><div><label for="t-ser">Servicio</label><select id="t-ser" class="campo">${D.servicios.filter((s) => s.activo || s.nombre === a?.servicio).map((s) => op(s.nombre, `${s.nombre} (${s.unidad})`, a?.servicio, ` data-u="${esc(s.unidad)}"`)).join('')}</select></div>
        <div><label for="t-can">Cantidad</label><input id="t-can" class="campo" inputmode="decimal" maxlength="10" autocomplete="off" value="${a?.cantidad ? num(a.cantidad) : ''}"></div></div>
        <div class="dos dos--txt"><div><label for="t-con">Conductor</label><select id="t-con" class="campo"><option value="">Quien lleve el carro</option>${V.conductores.map((c) => op(c.id, c.nombre, a?.conductor)).join('')}</select></div>
        <div><label for="t-pla">Vehículo</label><select id="t-pla" class="campo"><option value="">Cualquiera</option>${D.vehiculos.filter((v) => v.activo || v.placa === a?.placa).map((v) => op(v.placa, K.placaTxt(v.placa) + (v.en_mantenimiento ? ' (en mantenimiento)' : ''), a?.placa)).join('')}</select></div></div>
        <label for="t-fec">Para el día</label><input id="t-fec" class="campo" type="date" value="${esc(a?.fecha || hoyStr())}">
        <label for="t-not">Nota para el conductor (opcional)</label><input id="t-not" class="campo" maxlength="300" autocomplete="off" value="${esc(a?.nota || '')}">
        <label class="marca"><input type="checkbox" id="t-urg"${a?.prioridad === 'alta' ? ' checked' : ''}><span>Es urgente</span></label>
        <label class="marca"><input type="checkbox" id="t-tel"${a?.mostrar_telefono ? ' checked' : ''}><span>Mostrarle el teléfono del cliente</span></label>
        ${a ? '<button type="button" class="enlace enlace--rojo" data-cancelar>Cancelar esta entrega</button>' : ''}${K.pie(a ? 'Guardar' : 'Asignar', 'Cerrar')}`, async (g) => {
        const cant = K.cantidadDe($('#t-can', g).value, $('#t-ser', g).selectedOptions[0]?.dataset.u);
        if (!$('#t-cli', g).value) throw new Error('FALTA_CLIENTE'); if ($('#t-can', g).value.trim() && !cant) throw new Error('FALTA_CANTIDAD');
        await K.rpc('rem_guardar_asignacion', { p_id: id, p: { cliente: $('#t-cli', g).value, direccion: $('#t-dir', g).value, ciudad: D.clientes.find((c) => c.nombre === $('#t-cli', g).value)?.ciudad || '', servicio: $('#t-ser', g).value,
          unidad: $('#t-ser', g).selectedOptions[0]?.dataset.u || '', cantidad: cant ? String(cant) : '', conductor: $('#t-con', g).value, placa: $('#t-pla', g).value, fecha: $('#t-fec', g).value, nota: $('#t-not', g).value,
          prioridad: $('#t-urg', g).checked ? 'alta' : 'normal', mostrar_telefono: $('#t-tel', g).checked } });
        K.refrescar(a ? 'Entrega guardada.' : 'Entrega asignada.');
      });
      $('#t-cli', f).addEventListener('change', (e) => { $('#t-dir', f).value = D.clientes.find((c) => c.nombre === e.target.value)?.direccion || ''; });
      $('[data-cancelar]', f)?.addEventListener('click', () => K.pedirMotivo('¿Cancelar esta entrega?', 'Deja de salirle al conductor.', 'Cancelar entrega', async (m) => { await K.rpc('rem_cancelar_asignacion', { p_id: a.id, p_motivo: m }); K.refrescar('Entrega cancelada.'); }));
    };
    const ver = (a) => {
      if (['pendiente', 'en_curso'].includes(a.estado)) return editar(a);
      const r = K.vivo().remisiones.find((x) => x.id === a.remision_id); if (r) return K.abrirRem(r);
      K.abrir(`<h2 id="dlg-t">${esc(a.cliente)}</h2><p>${ESTADO[a.estado][0]}${a.motivo ? ': ' + esc(a.motivo) : ''}</p><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false, true);
    };
    caja.addEventListener('click', (e) => { const b = e.target.closest('[data-nuevo],[data-trabajo]'); if (!b) return; if (b.dataset.trabajo) ver(K.vivo().asignaciones.find((a) => a.id === b.dataset.trabajo)); else editar(null); });
    return { pintar };
  };
  window.RemAsignar = { montar };
})();
