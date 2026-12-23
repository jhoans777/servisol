/* Servisol Group · Remisiones: SOAT, tecnomecánica, pólizas, licencias y cursos, con su vencimiento (gerente y administrador).
   Se ven en Ajustes; lo que está por vencer sale en «En vivo» y en Reportes. Al renovar se agrega el nuevo: el viejo queda en el historial. */
(() => {
  'use strict';
  const TIPO = { soat: 'SOAT', tecnomecanica: 'Tecnomecánica', poliza: 'Póliza', operacion: 'Tarjeta de operación o permiso', licencia: 'Licencia', curso: 'Curso o examen', otro: 'Otro' };
  const CARRO = ['soat', 'tecnomecanica', 'poliza', 'operacion', 'otro'], GENTE = ['licencia', 'curso', 'otro'], TONO = { vencido: 'mal', critico: 'mal', proximo: 'co', al_dia: 'ok' };
  const titulo = (d) => [d.tipo === 'otro' ? d.nombre : TIPO[d.tipo], d.tipo !== 'otro' && d.nombre, d.categoria].filter(Boolean).join(' ');
  const montar = (K) => {
    const { $, esc, hoyStr, plural } = window.Zona, C = window.RemCalculos, E = window.RemEvidencia, fecha = (f) => f.split('-').reverse().join('/');
    const lista = () => C.vigentes(K.vivo().documentos).map((d) => ({ ...d, ...C.vencimiento(d.fecha_vencimiento, hoyStr(), K.ajustes()) })).sort((a, b) => a.dias - b.dias);
    const fila = (d) => `<button type="button" class="fila fila--btn" data-doc="${esc(d.id)}">${d.placa ? K.chapa(d.placa) : ''}<span class="fila__d"><b>${esc(titulo(d))}</b><small>${d.placa ? '' : esc(d.conductor_nombre) + ' · '}${d.dias < 0 ? 'Venció' : 'Vence'} el ${fecha(d.fecha_vencimiento)}</small></span><span class="badge badge--${TONO[d.estado]}">${d.estado === 'al_dia' ? 'Al día' : d.dias < 0 ? 'Vencido' : d.dias === 0 ? 'Vence hoy' : plural(d.dias, 'día', 'días')}</span></button>`;
    const panel = () => `<section class="panel"><h2>Documentos<button type="button" class="btn btn--claro btn--chico" data-doc="">Agregar</button></h2><div class="lista">${lista().map(fila).join('') || '<p class="vacio">Agregue el SOAT, la tecnomecánica y las licencias para que le avise antes de que venzan.</p>'}</div></section>`;
    const editar = (x, renueva = null) => {
      const b = x || renueva, id = x?.id || crypto.randomUUID(), D = K.datos(), V = K.vivo(), quien = b ? (b.placa ? 'v:' + b.placa : 'c:' + b.conductor) : '';
      const campo = (i, t, v = '', y = '') => `<label for="${i}">${t}</label><input id="${i}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${y}>`, op = (v, t) => `<option value="${esc(v)}"${v === quien ? ' selected' : ''}>${esc(t)}</option>`;
      const gente = V.conductores.some((c) => c.id === b?.conductor) || !b?.conductor ? V.conductores : [...V.conductores, { id: b.conductor, nombre: b.conductor_nombre }];
      const { f } = K.abrir(`<h2 id="dlg-t">${x ? esc(titulo(x)) : renueva ? 'Renovar ' + esc(titulo(renueva)) : 'Agregar documento'}</h2><label for="d-qui">De quién es</label><select id="d-qui" class="campo"><option value="">Elija</option><optgroup label="Vehículos">${D.vehiculos.map((v) => op('v:' + v.placa, K.placaTxt(v.placa))).join('')}</optgroup><optgroup label="Conductores">${gente.map((c) => op('c:' + c.id, c.nombre)).join('')}</optgroup></select>
        <label for="d-tip">Documento</label><select id="d-tip" class="campo"></select><div data-nom>${campo('d-nom', 'Cuál', b?.nombre, 'maxlength="60"')}</div><div data-cat>${campo('d-cat', 'Categoría', b?.categoria, 'maxlength="10" placeholder="C2"')}</div>
        <div class="dos dos--txt"><div>${campo('d-num', 'Número', x?.numero, 'maxlength="40"')}</div><div>${campo('d-ent', 'Entidad', b?.entidad, 'maxlength="60"')}</div></div><div class="dos dos--txt"><div>${campo('d-emi', 'Se expidió', x?.fecha_emision, 'type="date"')}</div><div>${campo('d-ven', 'Vence', x?.fecha_vencimiento, 'type="date"')}</div></div>
        ${x?.soporte_url ? `<a class="enlace" data-ruta="${esc(x.soporte_url)}" target="_blank" rel="noopener">Ver el soporte</a>` : '<label for="d-arc">Soporte: PDF o foto (opcional)</label><input id="d-arc" class="campo" type="file" accept="application/pdf,image/*">'}
        ${x ? '<div class="dlg-acc2"><button type="button" class="btn btn--claro btn--bloque" data-renovar>Renovar</button><button type="button" class="enlace enlace--rojo" data-quitar>Quitar documento</button></div>' : ''}${K.pie('Guardar')}`, async (g) => {
        const q = $('#d-qui', g).value; if (!q) throw new Error('FALTA_DUENO'); if (!$('#d-ven', g).value) throw new Error('FALTA_VENCIMIENTO');
        const a = $('#d-arc', g)?.files[0];
        if (a) { const pdf = a.type === 'application/pdf'; if (pdf && a.size > 5242880) throw new Error('ARCHIVO_GRANDE'); await E.subir(K.sb, `documentos/${id}.${pdf ? 'pdf' : 'jpg'}`, pdf ? a : E.archivoDe(await E.achicar(a, 1600))); }
        await K.rpc('rem_guardar_documento', { p_id: id, p: { [q[0] === 'v' ? 'placa' : 'conductor']: q.slice(2), tipo: $('#d-tip', g).value, nombre: $('[data-nom]', g).hidden ? '' : $('#d-nom', g).value, categoria: $('[data-cat]', g).hidden ? '' : $('#d-cat', g).value, numero: $('#d-num', g).value, entidad: $('#d-ent', g).value, emite: $('#d-emi', g).value, vence: $('#d-ven', g).value } }); K.refrescar('Documento guardado.');
      });
      const ver = () => { const t = $('#d-tip', f).value; $('[data-nom]', f).hidden = !['poliza', 'curso', 'otro'].includes(t); $('[data-cat]', f).hidden = t !== 'licencia'; };
      const tipos = () => { const q = $('#d-qui', f).value[0], s = $('#d-tip', f), v = s.value || b?.tipo; s.innerHTML = (q === 'c' ? GENTE : CARRO).map((t) => `<option value="${t}"${t === v ? ' selected' : ''}>${TIPO[t]}</option>`).join(''); ver(); };
      tipos(); $('#d-qui', f).addEventListener('change', tipos); $('#d-tip', f).addEventListener('change', ver); E.mostrar(K.sb, f);
      $('[data-renovar]', f)?.addEventListener('click', () => editar(null, x)); $('[data-quitar]', f)?.addEventListener('click', () => K.pedirMotivo('¿Quitar este documento?', 'Deja de avisar su vencimiento.', 'Quitar', async (m) => { await K.rpc('rem_quitar_documento', { p_id: x.id, p_motivo: m }); K.refrescar('Documento quitado.'); }));
    };
    const abrir = (id) => editar(id ? K.vivo().documentos.find((d) => d.id === id) : null);
    return { panel, lista, fila, abrir };
  };
  window.RemDocumentos = { montar, titulo, TIPO };
})();
