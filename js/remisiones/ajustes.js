/* Servisol Group · Entregas: pestaña «Ajustes» (gerente y administrador).
   Número de entrega, vehículos, clientes, servicios, topes de las alertas y tiquete. El servidor revisa cada permiso. */
(() => {
  'use strict';
  const Z = window.Zona, C = window.RemCalculos, MANT = window.RemReportes.MANT;
  const { $, $$, esc, num, soloNum, hoyStr } = Z;
  const montar = (K) => {
  const caja = $('#ajustes');
  const campo = (id, t, v, extra = '') => `<label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}>`;
  const elegir = (id, t, v, ops) => `<label for="${id}">${t}</label><select id="${id}" class="campo">${ops.map(([a, b]) => `<option value="${a}"${String(a) === String(v) ? ' selected' : ''}>${b}</option>`).join('')}</select>`;
  const guardado = async (txt) => { K.sumarCambio(); await K.cargar(); pintar(); Z.avisar(txt, 'ok'); };
  const dato = (a, b) => `<div class="co-l"><span>${a}</span><b>${b}</b></div>`;

  /* --- Topes de las alertas y tiquete --- */
  const TOPES = [['km_salto', 'Km sin explicar entre salidas', 'km'], ['km_salida', 'Km en una salida', 'km'], ['horas_sin_entrega', 'Horas en ruta sin entregar', 'h'], ['minutos_repetida', 'Minutos para avisar entrega repetida', 'min'],
    ['dias_inactivo', 'Días para cliente inactivo', 'días'], ['dias_aviso', 'Días de aviso de vencimientos', 'días'], ['dias_critico', 'Días de aviso crítico', 'días']];
  const panelAlertas = (a) => `<section class="panel"><h2>Alertas<button type="button" class="btn btn--claro btn--chico" data-tope>Cambiar</button></h2>${TOPES.map(([k, t, u]) => dato(t, `${num(a[k])} ${u}`)).join('')}</section>`;
  // Qué se le pide al conductor al entregar
  const PIDE = [['no', 'No se pide'], ['opcional', 'Opcional'], ['obligatorio', 'Obligatorio']], POD = [['firma', 'Firma y nombre'], ['foto', 'Foto'], ['gps', 'Ubicación']];
  const panelEntrega = (a) => `<section class="panel"><h2>Comprobante de entrega<button type="button" class="btn btn--claro btn--chico" data-entrega>Cambiar</button></h2>${POD.map(([k, t]) => dato(t, PIDE.find(([x]) => x === a['entrega_' + k])[1])).join('')}<p class="nota">Cada cliente puede tener lo suyo: tóquelo en la lista de clientes.</p></section>`;
  const editarEntrega = () => { const a = K.ajustes(); K.abrir(`<h2 id="dlg-t">Comprobante de entrega</h2>${POD.map(([k, t]) => elegir('e-' + k, t, a['entrega_' + k], PIDE)).join('')}<p class="nota">Si el celular no da la ubicación, la entrega se guarda igual y usted lo ve al abrirla.</p>${K.pie('Guardar')}`, async (f) => {
    await K.rpc('rem_guardar_ajustes', { p: Object.fromEntries(POD.map(([k]) => ['entrega_' + k, $('#e-' + k, f).value])) }); await guardado('Comprobante guardado.');
  }, true); };
  const panelTiquete = (a) => `<section class="panel"><h2>Tiquete impreso<button type="button" class="btn btn--claro btn--chico" data-tiquete>Cambiar</button></h2>${dato('Papel', a.papel_mm + ' mm')}${dato('Letra', a.tiquete_ascii ? 'Sencilla, sin tildes' : 'Con tildes')}${dato('Código QR', a.tiquete_qr ? 'Sí' : 'No')}${dato('Encabezado', a.tiquete_lineas.length ? a.tiquete_lineas.map(esc).join('<br>') : 'El de la empresa')}</section>`;
  const editarAlertas = () => { const a = K.ajustes(); K.abrir(`<h2 id="dlg-t">Alertas</h2>${TOPES.map(([k, t, u]) => campo('t-' + k, `${t} (${u})`, num(a[k]), 'inputmode="numeric" data-miles')).join('')}${K.pie('Guardar')}`, async (f) => {
    const p = Object.fromEntries(TOPES.map(([k]) => [k, K.numeroDe($('#t-' + k, f))])); if (Object.values(p).some((x) => x == null)) throw new Error('AJUSTE_NO_VALIDO');
    await K.rpc('rem_guardar_ajustes', { p }); await guardado('Alertas guardadas.');
  }); };
  const editarTiquete = () => { const a = K.ajustes(); const { f: g } = K.abrir(`<h2 id="dlg-t">Tiquete impreso</h2>${elegir('q-mm', 'Ancho del papel', a.papel_mm, [[58, '58 mm (GOOJPRT PT-210)'], [80, '80 mm (oficina)']])}
    <label class="marca"><input type="checkbox" id="q-ascii"${a.tiquete_ascii ? ' checked' : ''}><span>Letra sencilla: sin tildes, ñ ni m³. Úsela si salen símbolos raros.</span></label><label class="marca"><input type="checkbox" id="q-qr"${a.tiquete_qr ? ' checked' : ''}><span>Código QR para comprobar la entrega</span></label>
    <label for="q-lin" style="margin-top:14px">Encabezado: razón social, NIT y ciudad, uno por renglón (hasta 6)</label><textarea id="q-lin" class="campo" rows="4" placeholder="Vacío: el de la empresa">${esc(a.tiquete_lineas.join('\n'))}</textarea>
    <button type="button" class="enlace" data-prueba>Imprimir una prueba</button>${K.pie('Guardar')}`, async (f) => { await K.rpc('rem_guardar_ajustes', { p: leer(f) }); await guardado('Tiquete guardado.'); });
    const leer = (f) => ({ papel_mm: Number($('#q-mm', f).value), tiquete_ascii: $('#q-ascii', f).checked, tiquete_qr: $('#q-qr', f).checked, tiquete_lineas: $('#q-lin', f).value.split('\n').map((x) => x.trim()).filter(Boolean) });
    $('[data-prueba]', g).addEventListener('click', () => window.RemTiquete.imprimir({ id: '00000000-0000-4000-8000-000000000000', numero: null, codigo_provisional: 'PRUEBA', cliente: 'Cliente de prueba Ñandú', direccion: 'Vía Mamonal', ciudad: 'Cartagena', conductor_nombre: 'Prueba', placa: 'AAA000', entregado_en: new Date().toISOString(), items: [{ servicio: 'Suministro de agua', cantidad: 7.5, unidad: 'm³' }], observaciones: 'Revise tildes, ñ y m³', estado: 'vigente' }, { ajustes: { ...a, ...leer(g) } })); };

  const pintar = () => {
    const D = K.datos(), cargado = K.cargado(), a = K.ajustes();
    const fila = (k, id, izq, a, b, act) => `<button type="button" class="fila fila--btn" data-ed="${k}" data-id="${esc(id)}">${izq}<span class="fila__d"><b>${esc(a)}</b><small>${esc(b)}</small></span>${act ? '' : '<span class="badge badge--mal">Inactivo</span>'}${K.ic('flecha')}</button>`;
    const panel = (k, t, filas, vacio) => `<section class="panel"><h2>${t}<button type="button" class="btn btn--claro btn--chico" data-ed="${k}">Agregar</button></h2><div class="lista">${filas.join('') || `<p class="vacio">${cargado ? vacio : 'Cargando…'}</p>`}</div></section>`;
    caja.innerHTML = `
      <section class="panel"><h2>Número de entrega</h2>${!cargado ? '<p class="vacio">Cargando…</p>' : D.siguiente == null ? '<p class="nota nota--0">Escriba el último número usado del talonario. Servisol sigue desde ahí.</p>' : `<p class="nota nota--0">La próxima entrega será la <b>No. ${D.siguiente}</b>.</p>`}
        ${K.admin ? `<div class="acc"><button type="button" class="btn btn--${D.siguiente == null ? 'rojo' : 'claro'} btn--chico" data-numero>${D.siguiente == null ? 'Escribir el número' : 'Cambiar'}</button></div>` : D.siguiente == null ? '<p class="nota">Lo escribe un administrador.</p>' : ''}</section>
      ${panel('vehiculo', 'Vehículos', D.vehiculos.map((v) => fila('vehiculo', v.placa, K.chapa(v.placa), v.descripcion || 'Sin descripción', `${num(v.km)} km · Mantenimiento: ${MANT[C.mantenimiento(v).estado].toLowerCase()}`, v.activo)), 'Aún no hay vehículos.')}
      ${K.docs.panel()}
      ${panel('cliente', 'Clientes', D.clientes.map((c) => fila('cliente', c.id, '', c.nombre, [c.direccion, c.ciudad].filter(Boolean).join(', '), c.activo)), 'Se guardan solos al hacer entregas.')}
      ${panel('servicio', 'Servicios', D.servicios.map((s) => fila('servicio', s.id, '', s.nombre, 'Se mide en ' + s.unidad + (s.tope_cantidad ? ` · hasta ${num(s.tope_cantidad)} por entrega` : ''), s.activo)), 'Aún no hay servicios.')}
      ${panelEntrega(a)}${panelAlertas(a)}<section class="panel"><h2>Avisos al celular<button type="button" class="btn btn--claro btn--chico" data-avisos>Cambiar</button></h2><p class="nota nota--0">Entregas urgentes hechas y demoras. Se encienden en cada celular.</p></section>${panelTiquete(a)}`;
  };
  caja.addEventListener('click', (e) => {
    const D = K.datos();
    if (e.target.closest('[data-numero]')) {
      return K.abrir(`<h2 id="dlg-t">Último número del talonario</h2><p>Si el último papel del talonario fue el 4351, escriba 4351: Servisol empieza en la 4352.</p>${campo('a-n', 'Último número usado', D.siguiente == null ? '' : D.siguiente - 1, 'inputmode="numeric" maxlength="8"')}${K.pie('Guardar')}`, async (f) => {
        const v = soloNum($('#a-n', f).value); if (!v) throw new Error('NUMERO_NO_VALIDO');
        await K.rpc('rem_poner_ultimo', { p_ultimo: Number(v) }); await guardado('Número guardado.');
      }, true);
    }
    const dc = e.target.closest('[data-doc]'); if (dc) return K.docs.abrir(dc.dataset.doc);
    if (e.target.closest('[data-avisos]')) return K.verAvisos();
    if (e.target.closest('[data-entrega]')) return editarEntrega();
    if (e.target.closest('[data-tope]')) return editarAlertas();
    if (e.target.closest('[data-tiquete]')) return editarTiquete();
    const b = e.target.closest('[data-ed]'); if (b) editar(b.dataset.ed, b.dataset.id);
  });
  const editar = (k, id) => {
    const D = K.datos();
    const x = !id ? null : k === 'vehiculo' ? D.vehiculos.find((v) => v.placa === id) : D[k + 's'].find((c) => c.id === id);
    const activo = x ? `<label class="marca"><input type="checkbox" id="a-act"${x.activo ? ' checked' : ''}><span>Activo</span></label>` : '';
    const conTope = k === 'servicio' && D.servicios.some((s) => 'tope_cantidad' in s); // SQL 81
    const v = (f, s) => $(s, f).value.trim(), act = (f) => $('#a-act', f)?.checked ?? true;
    if (k === 'vehiculo') {
      const { f: fv } = K.abrir(`<h2 id="dlg-t">${x ? 'Vehículo' : 'Nuevo vehículo'}</h2>${campo('a-placa', 'Placa', x?.placa, `maxlength="10" autocapitalize="characters" style="text-transform:uppercase"${x ? ' readonly' : ''}`)}${campo('a-desc', 'Descripción (opcional)', x?.descripcion, 'maxlength="60" placeholder="Carrotanque blanco"')}${x ? `<p class="nota">Va en ${num(x.km)} km.</p>${activo}<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-mant>Mantenimiento</button><button type="button" class="btn btn--claro btn--bloque" data-topes>Alertas de kilometraje</button><button type="button" class="btn btn--claro btn--bloque" data-taller-x>${x.en_mantenimiento ? 'Sacar de mantenimiento' : 'Pasar a mantenimiento'}</button><button type="button" class="enlace" data-km-carro>Corregir kilometraje</button></div>` : campo('a-km', 'Kilometraje actual', '', 'inputmode="numeric" data-miles')}${K.pie('Guardar')}`, async (f) => {
        const p = v(f, '#a-placa').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!x && D.vehiculos.some((y) => y.placa === p)) { $('.estado', f).textContent = 'Esa placa ya está en la lista.'; return false; }
        await K.rpc('rem_guardar_vehiculo', { p_placa: p, p_descripcion: v(f, '#a-desc'), p_km: x ? null : K.numeroDe($('#a-km', f)), p_activo: act(f) }); await guardado('Vehículo guardado.');
      }, true);
      $('[data-km-carro]', fv)?.addEventListener('click', () => K.abrir(`<h2 id="dlg-t">Corregir km de ${esc(K.placaTxt(x.placa))}</h2><p>Ahora dice ${num(x.km)} km. Las salidas ya hechas no cambian.</p>${campo('a-km', 'Lo que marca el tablero', '', 'inputmode="numeric" data-miles')}${campo('a-mot', 'Motivo', '', 'maxlength="200"')}${K.pie('Guardar')}`, async (f) => {
        const km = K.numeroDe($('#a-km', f)), mot = v(f, '#a-mot');
        if (km == null) throw new Error('FALTA_KM'); if (mot.length < 3) throw new Error('FALTA_MOTIVO');
        if (!K.confirmado(f, `Pasa de ${num(x.km)} a ${num(km)} km.`)) return false;
        await K.rpc('rem_corregir_km_vehiculo', { p_placa: x.placa, p_km: km, p_motivo: mot }); await guardado('Kilometraje corregido.');
      }, true));
      $('[data-taller-x]', fv)?.addEventListener('click', () => K.taller(x.placa, !x.en_mantenimiento));
      $('[data-topes]', fv)?.addEventListener('click', () => K.abrir(`<h2 id="dlg-t">Alertas de km de ${esc(K.placaTxt(x.placa))}</h2><p>Para carros con rutas largas. Vacío: usa lo de todos (${num(K.ajustes().km_salto)} y ${num(K.ajustes().km_salida)} km).</p>
        ${campo('t-salto', 'Km sin explicar entre salidas', x.tope_salto_km != null ? num(x.tope_salto_km) : '', 'inputmode="numeric" data-miles')}${campo('t-salida', 'Km en una salida', x.tope_salida_km != null ? num(x.tope_salida_km) : '', 'inputmode="numeric" data-miles')}${K.pie('Guardar')}`, async (f) => {
        await K.rpc('rem_topes_vehiculo', { p_placa: x.placa, p_salto: K.numeroDe($('#t-salto', f)), p_salida: K.numeroDe($('#t-salida', f)) }); await guardado('Alertas guardadas.');
      }, true));
      $('[data-mant]', fv)?.addEventListener('click', () => K.abrir(`<h2 id="dlg-t">Mantenimiento de ${esc(K.placaTxt(x.placa))}</h2><p>Va en ${num(x.km)} km. Si deja vacío «cada cuántos km», no se avisa.</p>
        ${campo('m-cada', 'Cada cuántos km', x.mant_cada_km ? num(x.mant_cada_km) : '', 'inputmode="numeric" data-miles placeholder="5.000"')}${campo('m-km', 'Km del último', x.mant_ultimo_km != null ? num(x.mant_ultimo_km) : '', 'inputmode="numeric" data-miles')}
        ${campo('m-fec', 'Fecha del último', x.mant_ultima_fecha, `type="date" max="${hoyStr()}"`)}${campo('m-nota', 'Nota (opcional)', x.mant_nota, 'maxlength="200" placeholder="Cambio de aceite y filtros"')}${K.pie('Guardar')}`, async (f) => {
        const cada = K.numeroDe($('#m-cada', f)), ult = K.numeroDe($('#m-km', f));
        if (cada != null && (cada < 100 || cada > 500000 || ult == null)) throw new Error('FALTA_MANTENIMIENTO');
        if (!K.confirmado(f, cada == null ? 'No se avisará del mantenimiento.' : `El próximo toca a los ${num(ult + cada)} km.`)) return false;
        await K.rpc('rem_guardar_mantenimiento', { p_placa: x.placa, p_cada: cada, p_ultimo_km: ult, p_ultima_fecha: $('#m-fec', f).value || null, p_nota: v(f, '#m-nota') }); await guardado('Mantenimiento guardado.');
      }, true));
    }
    else if (k === 'cliente') K.abrir(`<h2 id="dlg-t">${x ? 'Cliente' : 'Nuevo cliente'}</h2>${campo('a-nom', 'Nombre', x?.nombre, 'maxlength="80"')}${campo('a-dir', 'Dirección', x?.direccion, 'maxlength="120"')}${campo('a-ciu', 'Ciudad', x ? x.ciudad : 'Cartagena', 'maxlength="60"')}${campo('a-tel', 'Teléfono', x?.telefono, 'maxlength="40" type="tel"')}${campo('a-map', 'Enlace de Google Maps (opcional)', x?.mapa, 'maxlength="1200" inputmode="url"')}${x ? `<details><summary class="enlace">Qué se le pide al entregar</summary>${POD.map(([k, t]) => elegir('e-' + k, t, x['pod_' + k] || '', [['', 'Lo de Ajustes'], ...PIDE])).join('')}</details>` : ''}${activo}${K.pie('Guardar')}`, async (f) => {
      const mapa = C.enlaceMapa(v(f, '#a-map')); if (mapa == null) throw new Error('MAPA_NO_VALIDO');
      const cli = await K.rpc('rem_guardar_cliente', { p_id: x?.id ?? null, p_nombre: v(f, '#a-nom'), p_direccion: v(f, '#a-dir'), p_ciudad: v(f, '#a-ciu'), p_telefono: v(f, '#a-tel'), p_activo: act(f) });
      if (mapa !== (x?.mapa || '')) await K.rpc('rem_mapa_cliente', { p_id: x?.id ?? cli.id, p_mapa: mapa });
      if (x && POD.some(([k]) => (x['pod_' + k] || '') !== $('#e-' + k, f).value)) await K.rpc('rem_pod_cliente', { p_id: x.id, ...Object.fromEntries(POD.map(([k]) => ['p_' + k, $('#e-' + k, f).value || null])) });
      await guardado('Cliente guardado.');
    }, true);
    else K.abrir(`<h2 id="dlg-t">${x ? 'Servicio' : 'Nuevo servicio'}</h2>${campo('a-nom', 'Nombre', x?.nombre, 'maxlength="80"')}${campo('a-uni', 'Se mide en', x?.unidad, 'maxlength="12" placeholder="m³, galones, viajes"')}${conTope ? campo('a-tope', 'Cantidad normal por entrega, máximo (opcional)', x?.tope_cantidad ? num(x.tope_cantidad) : '', 'inputmode="decimal" maxlength="10"') + '<p class="nota">Si el conductor escribe más, se le pregunta si está seguro.</p>' : ''}${activo}${K.pie('Guardar')}`, async (f) => {
      const tope = conTope && v(f, '#a-tope') ? K.cantidadDe(v(f, '#a-tope'), v(f, '#a-uni')) : null; if (conTope && v(f, '#a-tope') && !tope) throw new Error('AJUSTE_NO_VALIDO');
      const s = await K.rpc('rem_guardar_servicio', { p_id: x?.id ?? null, p_nombre: v(f, '#a-nom'), p_unidad: v(f, '#a-uni'), p_activo: act(f) }); if (conTope && Number(x?.tope_cantidad || 0) !== Number(tope || 0)) await K.rpc('rem_tope_servicio', { p_id: s.id, p_tope: tope }); await guardado('Servicio guardado.');
    }, true);
  };

  K.abrirVehiculo = (placa) => editar('vehiculo', placa);
  return { pintar };
  };
  window.RemAjustes = { montar };
})();
