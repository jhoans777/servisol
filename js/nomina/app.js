/* Servisol Group · Nómina, paso 1: ficha de los empleados
   - Entran solo el administrador y el gerente con el puesto "nomina" (Usuarios).
   - Los datos están en Supabase (web.nom_empleados). Todo cambio pasa por funciones del servidor
     (supabase/27-nomina-empleados.sql), que revisan el permiso y anotan quién cambió qué.
   - Nada de esto se guarda en el celular: son salarios y cuentas. */
(() => {
  'use strict';
  const Z = window.Zona;
  const { $, $$, esc, soloNum, num, plata, plural, sinTildes, avisar, mostrar } = Z;

  const IC = {
    empleados: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    quincenas: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
  };
  const ic = Z.iconos(IC);

  const PAGOS = { banco: 'Banco', daviplata: 'Daviplata', nequi: 'Nequi', efectivo: 'Efectivo' };
  const PERIODOS = { quincenal: 'Quincenal', mensual: 'Mensual' };

  /* ---------- Estado ---------- */
  let sb = null, yo = null, lista = [], cargado = false, vista = 'empleados', filtro = 'activos';

  /* ---------- Errores y ventanas ---------- */
  const ERRORES = {
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    FALTA_NOMBRE: 'Escriba el nombre completo.',
    CEDULA_NO_VALIDA: 'La cédula no es válida (de 5 a 12 números).',
    CEDULA_REPETIDA: 'Ya hay un empleado con esa cédula.',
    TELEFONO_NO_VALIDO: 'El teléfono no es válido.',
    CUENTA_NO_VALIDA: 'El número de cuenta no es válido.',
    PAGO_NO_VALIDO: 'Revise la forma de pago.',
    PERIODO_NO_VALIDO: 'Elija si se paga por quincena o por mes.',
    ARL_NO_VALIDA: 'El riesgo de la ARL va de 1 a 5.',
    VALOR_NO_VALIDO: 'Revise el salario y el bono: solo números.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    NO_EXISTE: 'Ese empleado ya no existe. Actualice la lista.',
  };
  const textoError = Z.errores(ERRORES, { etiqueta: 'Nómina', instalar: 'Falta instalar Nómina en Supabase (archivo 27).' });
  const rpc = (nombre, datos) => Z.rpc(sb, nombre, datos, 15000);
  const { abrir, pie } = Z.ventana(textoError);
  const fallo = (t) => { const f = $('#falla'); f.textContent = t; f.hidden = !t; };

  // La plata se ve con puntos mientras se escribe: 1.750.905
  document.addEventListener('input', (e) => {
    if (e.target.matches('[data-plata]')) { const v = soloNum(e.target.value).slice(0, 8); e.target.value = v ? num(v) : ''; }
    else if (e.target.matches('[data-solo-num]')) e.target.value = soloNum(e.target.value);
    else if (e.target.matches('[data-cuenta]')) e.target.value = e.target.value.replace(/[^0-9-]/g, '');
  }, true);

  /* ---------- Qué le falta a cada ficha ---------- */
  const faltas = (e) => {
    const f = [];
    if (!e.cedula) f.push('Falta cédula');
    if (!e.salario) f.push('Falta salario');
    if (e.forma_pago !== 'efectivo' && !e.cuenta) f.push(e.forma_pago === 'banco' ? 'Falta cuenta' : 'Falta número');
    if (e.forma_pago === 'banco' && !e.banco) f.push('Falta banco');
    if (e.bono > 0 && e.bono_salarial == null) f.push('Bono: ¿salarial?');
    if (!e.eps || !e.pension) f.push('Falta EPS o pensión');
    if (e.por_confirmar) f.push('Por confirmar');
    return f;
  };

  // Rojo = falta un dato; amarillo = algo por decidir o confirmar
  const etiquetas = (e) => faltas(e).map((x) => `<span class="badge badge--${x === 'Por confirmar' || x.startsWith('Bono') ? 'co' : 'mal'}">${esc(x)}</span>`).join('');

  /* ---------- Datos ---------- */
  const cargar = async () => {
    try {
      const { data, error } = await sb.from('nom_empleados').select('*').order('nombre').order('id');
      if (error) throw error;
      lista = data; cargado = true; fallo('');
      return true;
    } catch (e) {
      fallo(Z.sinInstalar(e) ? textoError(e) : 'No se pudo cargar la lista. Revise la conexión.');
      return false;
    } finally { pintar(); }
  };

  /* ---------- Arranque ---------- */
  const iniciarApp = async () => {
    mostrar('app');
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : 'Gerente');
    Z.pestanas([['empleados', 'Empleados'], ['quincenas', 'Quincenas']], ic);
    Z.barraAdmin(yo, 'nomina');
    Z.menuCuenta();
    $('#titulo-sub').textContent = Z.hoyLargo();
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { const ok = await cargar(); avisar(ok ? 'Lista actualizada.' : 'No se pudo actualizar.', ok ? '' : 'mal'); });
    eventos();
    irA('empleados');
    await cargar();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#dlg').open) cargar(); });
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    pintar(); window.scrollTo(0, 0);
  };

  /* =========================================================
     EMPLEADOS
     ========================================================= */
  const pintar = () => {
    if (!yo || vista !== 'empleados') return;
    const act = lista.filter((e) => e.activo);
    const porCompletar = act.filter((e) => faltas(e).length);
    const total = act.reduce((t, e) => t + Number(e.salario) + Number(e.bono), 0);
    $('#e-kpis').innerHTML = `
      <div class="kpi kpi--os"><small>Empleados activos</small><b>${cargado ? num(act.length) : '–'}</b><em>${cargado ? plural(lista.length - act.length, 'retirado', 'retirados') : ''}</em></div>
      <div class="kpi"><small>Salarios y bonos al mes</small><b>${cargado ? plata(total) : '–'}</b><em>sin recargos ni descuentos</em></div>
      <div class="kpi${porCompletar.length ? ' kpi--aviso' : ''}"><small>Fichas por completar</small><b>${cargado ? num(porCompletar.length) : '–'}</b><em>${porCompletar.length ? 'toque "Incompletos"' : 'todo en orden'}</em></div>`;

    const q = sinTildes($('#e-buscar').value.trim());
    const base = filtro === 'retirados' ? lista.filter((e) => !e.activo) : filtro === 'faltan' ? porCompletar : act;
    const ls = base.filter((e) => !q || [e.nombre, e.cedula, e.cargo].some((c) => sinTildes(c).includes(q)));
    $('#empleados').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>'
      : ls.map(fila).join('') || `<p class="vacio">${q ? 'Nadie coincide con la búsqueda.' : filtro === 'faltan' ? 'Todas las fichas están completas.' : filtro === 'retirados' ? 'No hay retirados.' : 'Aún no hay empleados. Toque "Agregar empleado".'}</p>`;
  };
  const fila = (e) => {
    const f = faltas(e);
    const pago = e.forma_pago === 'banco' ? (e.banco || 'Banco') : PAGOS[e.forma_pago];
    const sub = [e.cargo, PERIODOS[e.periodo], pago].filter(Boolean).join(' · ');
    return `<button type="button" class="fila fila--btn${e.activo ? '' : ' retirado'}" data-emp="${esc(e.id)}">
      <span class="av-e" aria-hidden="true">${esc((e.nombre.trim()[0] || '?').toUpperCase())}</span>
      <span class="fila__d"><b>${esc(e.nombre)}</b><small>${esc(e.cedula ? 'C.C. ' + e.cedula : 'Sin cédula')}${sub ? ' · ' + esc(sub) : ''}</small>
        ${f.length ? `<span class="faltas">${etiquetas(e)}</span>` : ''}</span>
      <span class="fila__v"><b>${e.salario ? plata(e.salario) : '–'}</b>${e.bono ? `<small>+ bono ${plata(e.bono)}</small>` : ''}${e.activo ? '' : `<span class="badge badge--mal">Retirado</span>`}</span>
      ${ic('flecha')}</button>`;
  };

  /* ---------- Ficha (crear y editar) ---------- */
  const opciones = (obj, actual) => Object.entries(obj).map(([k, t]) => `<option value="${k}"${k === actual ? ' selected' : ''}>${t}</option>`).join('');
  const campo = (id, t, v, extra = '') => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}></div>`;
  const ficha = (e) => {
    const x = e || { periodo: 'quincenal', forma_pago: 'banco', activo: true, bono_salarial: null };
    const bs = x.bono_salarial == null ? '' : x.bono_salarial ? 'si' : 'no';
    const { f } = abrir(`<h2 id="dlg-t">${e ? esc(e.nombre) : 'Nuevo empleado'}</h2>
      ${e && faltas(e).length ? `<div class="faltas">${etiquetas(e)}</div>` : ''}

      <h3 class="sec">Datos personales</h3>
      ${campo('f-nombre', 'Nombre completo', x.nombre, 'maxlength="80" autocapitalize="words"')}
      <div class="g2">
        ${campo('f-cedula', 'Cédula', x.cedula, 'inputmode="numeric" maxlength="12" placeholder="Solo números" data-solo-num')}
        ${campo('f-tel', 'Celular <small class="opc">(opcional)</small>', x.telefono, 'type="tel" inputmode="numeric" maxlength="15" data-solo-num')}
      </div>
      <div class="g2">
        ${campo('f-cargo', 'Cargo', x.cargo, 'maxlength="60" placeholder="Conductor, celador…"')}
        ${campo('f-ingreso', 'Fecha de ingreso', x.fecha_ingreso, 'type="date"')}
      </div>

      <h3 class="sec">Pago</h3>
      <div class="g2">
        ${campo('f-salario', 'Salario básico al mes', x.salario ? num(x.salario) : '', 'inputmode="numeric" data-plata placeholder="$"')}
        <div><label for="f-periodo">Se le paga</label><select id="f-periodo" class="campo">${opciones(PERIODOS, x.periodo)}</select></div>
      </div>
      <div class="g2">
        ${campo('f-bono', 'Bono fijo al mes <small class="opc">(si tiene)</small>', x.bono ? num(x.bono) : '', 'inputmode="numeric" data-plata placeholder="$"')}
        <div><label for="f-bs">¿El bono es salarial?</label><select id="f-bs" class="campo">
          <option value=""${bs === '' ? ' selected' : ''}>Falta que diga el contador</option>
          <option value="no"${bs === 'no' ? ' selected' : ''}>No salarial</option>
          <option value="si"${bs === 'si' ? ' selected' : ''}>Salarial</option></select></div>
      </div>
      <div class="g2">
        <div><label for="f-pago">Forma de pago</label><select id="f-pago" class="campo">${opciones(PAGOS, x.forma_pago)}</select></div>
        <div data-si-pago="banco">${campo('f-banco', 'Banco', x.banco, 'maxlength="40" placeholder="Bancolombia…" list="bancos"')}</div>
      </div>
      <div class="g2" data-si-pago="banco daviplata nequi">
        <div data-si-pago="banco"><label for="f-tipo">Tipo de cuenta</label><select id="f-tipo" class="campo">
          <option value="">Sin saber</option>${opciones({ ahorros: 'Ahorros', corriente: 'Corriente' }, x.tipo_cuenta)}</select></div>
        ${campo('f-cuenta', '<span data-etq-cuenta>Número de cuenta</span>', x.cuenta, 'inputmode="numeric" maxlength="24" data-cuenta')}
      </div>
      <datalist id="bancos"><option>Bancolombia</option><option>Banco de Bogotá</option><option>Davivienda</option><option>BBVA</option><option>Banco Agrario</option><option>Banco Caja Social</option><option>Banco Popular</option><option>AV Villas</option><option>Banco de Occidente</option><option>Nu</option></datalist>

      <h3 class="sec">Seguridad social</h3>
      <div class="g2">
        ${campo('f-eps', 'EPS', x.eps, 'maxlength="60"')}
        ${campo('f-pension', 'Fondo de pensión', x.pension, 'maxlength="60"')}
      </div>
      <div class="g2">
        ${campo('f-caja', 'Caja de compensación', x.caja, 'maxlength="60"')}
        <div><label for="f-arl">Riesgo ARL</label><select id="f-arl" class="campo"><option value="">Sin saber</option>${opciones({ 1: '1 · Oficina', 2: '2', 3: '3', 4: '4 · Conductores', 5: '5' }, String(x.arl_riesgo ?? ''))}</select></div>
      </div>

      <h3 class="sec">Otros</h3>
      <label for="f-nota">Nota <small class="opc">(opcional)</small></label>
      <textarea id="f-nota" class="campo" maxlength="300" rows="2">${esc(x.nota)}</textarea>
      <label class="marca"><input type="checkbox" id="f-confirmar"${x.por_confirmar ? ' checked' : ''}><span>Hay datos por confirmar</span></label>
      ${e ? `<label class="marca"><input type="checkbox" id="f-retirado"${x.activo ? '' : ' checked'}><span>Ya no trabaja aquí (retirado)</span></label>
      <div data-retiro${x.activo ? ' hidden' : ''}>${campo('f-retiro', 'Fecha de retiro', x.retiro, 'type="date"')}</div>` : ''}
      ${pie(e ? 'Guardar cambios' : 'Agregar')}
      ${e ? '<button type="button" class="enlace enlace--rojo borrar" data-borrar>Borrar esta ficha (si se creó por error)</button>' : ''}`, async (g) => {
      const v = (id) => $(id, g).value.trim();
      const bsv = v('#f-bs');
      const nuevo = await rpc('nom_guardar_empleado', { p: {
        id: e?.id ?? null, nombre: v('#f-nombre'), cedula: v('#f-cedula'), telefono: v('#f-tel'), cargo: v('#f-cargo'),
        fecha_ingreso: v('#f-ingreso'), periodo: v('#f-periodo'), salario: soloNum(v('#f-salario')), bono: soloNum(v('#f-bono')),
        bono_salarial: bsv === '' ? null : bsv === 'si', forma_pago: v('#f-pago'),
        banco: v('#f-pago') === 'banco' ? v('#f-banco') : '', tipo_cuenta: v('#f-pago') === 'banco' ? v('#f-tipo') : '',
        cuenta: v('#f-pago') === 'efectivo' ? '' : v('#f-cuenta'),
        eps: v('#f-eps'), pension: v('#f-pension'), caja: v('#f-caja'), arl_riesgo: v('#f-arl'), nota: v('#f-nota'),
        por_confirmar: $('#f-confirmar', g).checked, activo: !($('#f-retirado', g)?.checked), retiro: $('#f-retiro', g) ? v('#f-retiro') : '',
      } });
      await cargar();
      avisar(e ? 'Cambios guardados.' : 'Empleado agregado.', 'ok');
      resaltar(nuevo);
    });
    // Mostrar solo los campos de la forma de pago elegida
    const ajustarPago = () => {
      const p = $('#f-pago', f).value;
      $$('[data-si-pago]', f).forEach((d) => { d.hidden = !d.dataset.siPago.split(' ').includes(p); });
      $('[data-etq-cuenta]', f).textContent = p === 'banco' ? 'Número de cuenta' : `Número de ${PAGOS[p]}`;
    };
    $('#f-pago', f).addEventListener('change', ajustarPago); ajustarPago();
    $('#f-retirado', f)?.addEventListener('change', (ev) => { $('[data-retiro]', f).hidden = !ev.target.checked; });
    $('[data-borrar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Borrar la ficha de ${esc(e.nombre)}?</h2>
      <p>Úselo solo si se creó por error. Si la persona se fue, mejor márquela como retirada.</p>
      <label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off">${pie('Borrar')}`, async (g) => {
      const m = $('#x-motivo', g).value.trim();
      if (m.length < 3) throw new Error('FALTA_MOTIVO');
      await rpc('nom_eliminar_empleado', { p_id: e.id, p_motivo: m });
      await cargar(); avisar('Ficha borrada.', 'ok');
    }, true));
    if (!e) $('#f-nombre', f).focus();
  };
  const resaltar = (id) => {
    const b = $(`[data-emp="${id}"]`); if (!b) return;
    b.classList.add('fila--nueva'); b.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => b.classList.remove('fila--nueva'), 3000);
  };

  const eventos = () => {
    $('#e-buscar').addEventListener('input', pintar);
    $('#e-filtro').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-filtro]'); if (!b) return;
      filtro = b.dataset.filtro;
      $$('[data-filtro]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      pintar();
    });
    $('[data-nuevo]').addEventListener('click', () => ficha(null));
    $('#empleados').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-emp]'); if (b) ficha(lista.find((x) => x.id === b.dataset.emp));
    });
  };

  /* ---------- Entrar: solo jefes de nómina ---------- */
  Z.sesion({ etiqueta: 'Nómina', app: 'nomina', cache: 'nom_', puede: (p, jefe) => jefe,
    alEntrar: async (cliente, p) => { sb = cliente; yo = p; await iniciarApp(); } });
})();
