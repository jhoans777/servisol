/* Servisol Group · Servicios: pestaña «Asignar» (gerente y administrador).
   El jefe pone el conductor y el carro: el conductor no escoge ninguno de los dos y solo hace lo asignado (SQL 96). El conductor la ve arriba en «Mi día» y el servicio le sale llena. */
(() => {
  'use strict';
  const montar = (K) => {
    const { $, esc, num, plata, hoyStr, sinTildes } = window.Zona, C = window.RemCalculos, caja = $('#asignar');
    const ESTADO = { pendiente: ['Pendiente', 'co'], en_curso: ['En curso', 'tr'], entregada: ['Entregada', 'ok'], cancelada: ['Cancelada', 'mal'] };
    const dia = (f) => { const n = C.entreDias(hoyStr(), f); return n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : n === -1 ? 'Ayer' : f.split('-').reverse().join('/'); };
    // El agua que se carga en el Llenadero (SQL 99): si ya cargó, cuánto
    const carga = (a) => { if (!a.del_llenadero || !['pendiente', 'en_curso'].includes(a.estado)) return ''; const c = (K.vivo().cargas || []).find((x) => x.id === a.id); return c?.cargado != null ? `<span class="badge badge--ok">Cargó ${num(c.cargado)} m³</span>` : '<span class="badge badge--co">Falta cargar</span>'; };
    const fila = (a) => `<button type="button" class="fila fila--btn" data-trabajo="${esc(a.id)}"><span class="fila__d"><b>${esc(a.cliente)}</b><small>${esc([dia(a.fecha), a.cantidad ? `${num(a.cantidad)} ${a.unidad}` : '', a.servicio, a.conductor_nombre].filter(Boolean).join(' · '))}</small>${carga(a)}</span>
      <span class="fila__v">${a.placa ? K.chapa(a.placa) : ''}${['pendiente', 'en_curso'].includes(a.estado) && !(a.conductor && a.placa) ? `<span class="badge badge--mal">Falta ${a.placa ? 'conductor' : 'carro'}</span>` : ''}${a.prioridad === 'alta' ? '<span class="badge badge--mal">Urgente</span>' : ''}</span></button>`;
    const pintar = () => {
      const l = K.vivo().asignaciones, g = (e, t) => { const x = l.filter((a) => a.estado === e); return x.length || e === 'pendiente' ? `<section class="panel"><h2>${t}<small>${num(x.length)}</small></h2><div class="lista">${x.map(fila).join('') || '<p class="vacio">No hay servicios pendientes.</p>'}</div></section>` : ''; };
      caja.innerHTML = `<div class="cab-paso"><h2 class="t-grande">Asignaciones</h2></div><button type="button" class="btn btn--rojo btn--bloque btn--alto" data-nuevo>${K.ic('mas')}<span>Asignar servicio</span></button>
        ${g('pendiente', 'Pendientes')}${g('en_curso', 'En curso')}${g('entregada', 'Entregadas hoy')}${g('cancelada', 'Canceladas hoy')}`;
    };
    const op = (v, t, sel, x = '') => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}${x}>${esc(t)}</option>`;
    const editar = (a) => {
      const D = K.datos(), V = K.vivo(), id = a?.id || crypto.randomUUID(), clientes = D.clientes.filter((c) => c.activo || c.nombre === a?.cliente);
      const gente = V.conductores.filter((c) => !c.rol || c.rol === 'empleado' || c.id === a?.conductor); // ni gerentes ni administradores
      const mismo = (x, y) => sinTildes(x).trim() === sinTildes(y).trim(), elegido = (g) => { const v = $('#t-cli', g).value; return v.startsWith('c:') ? D.clientes.find((c) => c.nombre === v.slice(2)) : null; };
      // Si el cliente a crédito tiene algo vencido o se pasa del cupo, se dice antes de asignar. Si no se puede averiguar, se asigna igual
      let ultimo = 0;
      const credito = async (g) => {
        const c = elegido(g), n = ++ultimo, s = $('#t-ser', g).selectedOptions[0]; let t = '';
        if (c) try { t = window.RemClientes.avisoCredito(await K.rpc('rem_aviso_credito', { p_cliente: c.id, p_servicio: s?.value || '', p_cantidad: K.cantidadDe($('#t-can', g).value, s?.dataset.u) || 0 }), plata); } catch (e) { console.warn('[Servicios] crédito', e); }
        if (n === ultimo) { const x = $('[data-aviso-credito]', g); x.textContent = t; x.hidden = !t; }
        return t;
      };
      const { f } = K.abrir(`<h2 id="dlg-t">${a ? 'Cambiar servicio' : 'Asignar servicio'}</h2>
        <label for="t-cli">Cliente</label><select id="t-cli" class="campo"><option value="">Elija el cliente</option>${op('nuevo', '+ Cliente nuevo', clientes.length ? '' : 'nuevo')}${clientes.map((c) => op('c:' + c.nombre, c.nombre, 'c:' + a?.cliente)).join('')}</select>
        <div data-cli-nuevo hidden><label for="t-nom">Nombre del cliente</label><input id="t-nom" class="campo" maxlength="80" autocomplete="off">
          <div class="dos dos--txt"><div><label for="t-tfn">Teléfono (opcional)</label><input id="t-tfn" class="campo" type="tel" maxlength="40" autocomplete="off"></div><div><label for="t-ciu">Ciudad</label><input id="t-ciu" class="campo" maxlength="60" autocomplete="off" value="Cartagena"></div></div>
          <p class="nota">Queda guardado en Clientes como de contado. Si es a crédito, cámbielo allá.</p></div>
        <label for="t-dir">Obra o dirección</label><input id="t-dir" class="campo" maxlength="120" autocomplete="off" value="${esc(a?.direccion || '')}">
        <label for="t-map">Enlace de Google Maps (opcional)</label><input id="t-map" class="campo" maxlength="1200" inputmode="url" autocomplete="off" placeholder="Pegue aquí el enlace" value="${esc(a?.mapa || '')}"><p class="nota">En Google Maps: Compartir → Copiar enlace. Es lo que abre «Cómo llegar».</p>
        <div class="dos dos--txt"><div><label for="t-ser">Servicio</label><select id="t-ser" class="campo">${D.servicios.filter((s) => s.activo || s.nombre === a?.servicio).map((s) => op(s.nombre, `${s.nombre} (${s.unidad})`, a?.servicio, ` data-u="${esc(s.unidad)}"`)).join('')}</select></div>
        <div><label for="t-can">Cantidad</label><input id="t-can" class="campo" inputmode="decimal" maxlength="10" autocomplete="off" value="${a?.cantidad ? num(a.cantidad) : ''}"></div></div>
        <div><div><label for="t-con">Conductor</label><select id="t-con" class="campo"><option value="">Elija el conductor</option>${gente.map((c) => op(c.id, c.nombre, a?.conductor)).join('')}</select></div>
        <div><label for="t-pla">Vehículo</label><select id="t-pla" class="campo"><option value="">Elija el carro</option>${D.vehiculos.filter((v) => v.activo || v.placa === a?.placa).map((v) => op(v.placa, K.placaTxt(v.placa) + (v.descripcion ? ' · ' + v.descripcion : '') + (v.en_mantenimiento ? ' (en mantenimiento)' : ''), a?.placa)).join('')}</select></div></div>
        ${gente.length ? '' : '<p class="nota">Todavía no hay conductores. Se crean en Usuarios, con el puesto Servicios.</p>'}
        <label for="t-fec">Para el día</label><input id="t-fec" class="campo" type="date" value="${esc(a?.fecha || hoyStr())}">
        <label for="t-not">Nota para el conductor (opcional)</label><input id="t-not" class="campo" maxlength="300" autocomplete="off" value="${esc(a?.nota || '')}">
        <label class="marca"><input type="checkbox" id="t-urg"${a?.prioridad === 'alta' ? ' checked' : ''}><span>Es urgente</span></label>
        <label class="marca"><input type="checkbox" id="t-tel"${a?.mostrar_telefono ? ' checked' : ''}><span>Mostrarle el teléfono del cliente</span></label>
        <div class="alerta" data-aviso-credito role="status" hidden></div>
        ${a ? '<button type="button" class="enlace enlace--rojo" data-cancelar>Cancelar este servicio</button>' : ''}${K.pie(a ? 'Guardar' : 'Asignar', 'Cerrar')}`, async (g) => {
        const cant = K.cantidadDe($('#t-can', g).value, $('#t-ser', g).selectedOptions[0]?.dataset.u);
        const nuevo = $('#t-cli', g).value === 'nuevo', escrito = $('#t-nom', g).value.trim(), mapa = C.enlaceMapa($('#t-map', g).value);
        // Si escriben como nuevo uno que ya está, se usa el de la lista para no repetirlo
        const c = nuevo ? D.clientes.find((x) => mismo(x.nombre, escrito)) : elegido(g), cliente = c?.nombre || (nuevo ? escrito : '');
        if (mapa == null) throw new Error('MAPA_NO_VALIDO'); if (cliente.length < 2) throw new Error('FALTA_CLIENTE'); if ($('#t-can', g).value.trim() && !cant) throw new Error('FALTA_CANTIDAD');
        if (!$('#t-con', g).value) throw new Error('FALTA_QUIEN'); if (!$('#t-pla', g).value) throw new Error('FALTA_CARRO');
        const cobro = !nuevo && await credito(g); if (cobro && !K.confirmado(g, cobro)) return false; // avisa, no bloquea
        await K.rpc('rem_guardar_asignacion', { p_id: id, p: { cliente, cliente_nuevo: nuevo, telefono: nuevo ? $('#t-tfn', g).value : '', mapa, direccion: $('#t-dir', g).value, ciudad: nuevo ? $('#t-ciu', g).value : c.ciudad || '', servicio: $('#t-ser', g).value,
          unidad: $('#t-ser', g).selectedOptions[0]?.dataset.u || '', cantidad: cant ? String(cant) : '', conductor: $('#t-con', g).value, placa: $('#t-pla', g).value, fecha: $('#t-fec', g).value, nota: $('#t-not', g).value,
          prioridad: $('#t-urg', g).checked ? 'alta' : 'normal', mostrar_telefono: $('#t-tel', g).checked } });
        K.refrescar(a ? 'Servicio guardado.' : 'Servicio asignado.');
      });
      $('#t-cli', f).addEventListener('change', () => credito(f)); $('#t-ser', f).addEventListener('change', () => credito(f)); let espera; $('#t-can', f).addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => credito(f), 400); }); credito(f);
      const verNuevo = () => { $('[data-cli-nuevo]', f).hidden = $('#t-cli', f).value !== 'nuevo'; };
      $('#t-cli', f).addEventListener('change', () => { const c = elegido(f); $('#t-dir', f).value = c?.direccion || ''; $('#t-map', f).value = c?.mapa || ''; verNuevo(); if (!$('[data-cli-nuevo]', f).hidden) $('#t-nom', f).focus(); });
      verNuevo();
      $('[data-cancelar]', f)?.addEventListener('click', () => K.pedirMotivo('¿Cancelar este servicio?', 'Deja de salirle al conductor.', 'Cancelar servicio', async (m) => { await K.rpc('rem_cancelar_asignacion', { p_id: a.id, p_motivo: m }); K.refrescar('Servicio cancelado.'); }));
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
