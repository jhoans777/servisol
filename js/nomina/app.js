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
  const CONTRATOS = { fijo: 'Fijo mensual', diario: 'Trabajador diario', proyecto: 'Por proyecto / Temporal' };
  const ZONAS = { parqueadero: 'Parqueadero', llenadero: 'Llenadero', remisiones: 'Remisiones', proyecto: 'Obra/Proyecto', administracion: 'Administración' };
  const MEDIOS = { Bancolombia: 'Bancolombia', Nequi: 'Nequi', Efectivo: 'Efectivo' };
  const ZONAS_USUARIO = ['parqueadero', 'llenadero', 'remisiones'];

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
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    CONTRATO_NO_VALIDO: 'Elija la modalidad del empleado.',
    ZONA_NO_VALIDA: 'Elija la zona de trabajo.',
    FECHAS_NO_VALIDAS: 'La fecha de fin no puede ser antes de la de inicio.',
    QUINCENA_NO_VALIDA: 'Elija si es la primera o la segunda quincena.',
    QUINCENA_CERRADA: 'Esta quincena ya está cerrada; no se puede editar.',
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
    if (e.tipo_contrato === 'fijo' && !e.salario) f.push('Falta salario');
    if (e.tipo_contrato !== 'fijo' && !e.tarifa_diaria) f.push('Falta tarifa diaria');
    if (e.tipo_contrato === 'proyecto' && !e.nombre_proyecto) f.push('Falta nombre del proyecto');
    if (e.medio_pago !== 'Efectivo' && !e.numero_cuenta) f.push('Falta número de cuenta');
    if (e.bono > 0 && e.bono_salarial == null) f.push('Bono: ¿salarial?');
    if (e.aplica_seguridad_social && (!e.eps || !e.pension)) f.push('Falta EPS o pensión');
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
    eventos(); eventosQ();
    irA('empleados');
    await cargar();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#dlg').open) cargar(); });
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    if (v === 'quincenas') pintarQ(); else pintar();
    window.scrollTo(0, 0);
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
  const modalidadTxt = (e) => e.tipo_contrato === 'proyecto' ? `Proyecto: ${e.nombre_proyecto || 'sin nombre'}` : CONTRATOS[e.tipo_contrato] || CONTRATOS.fijo;
  const insignias = (e) => {
    const b = [`<span class="badge">${esc(ZONAS[e.zona_trabajo] || ZONAS.administracion)}</span>`, `<span class="badge">${esc(modalidadTxt(e))}</span>`];
    if (e.tipo_contrato === 'proyecto' && (e.fecha_inicio || e.fecha_fin)) {
      b.push(`<span class="badge">${esc(e.fecha_inicio || '?')} → ${esc(e.fecha_fin || '?')}</span>`);
    }
    return b.join('');
  };
  const valorPrincipal = (e) => e.tipo_contrato === 'fijo' ? (e.salario ? plata(e.salario) : '–') : (e.tarifa_diaria ? plata(e.tarifa_diaria) + '/día' : '–');
  const fila = (e) => {
    const f = faltas(e);
    const pago = e.medio_pago || PAGOS[e.forma_pago];
    const sub = [e.cargo, PERIODOS[e.periodo], pago].filter(Boolean).join(' · ');
    return `<button type="button" class="fila fila--btn${e.activo ? '' : ' retirado'}" data-emp="${esc(e.id)}">
      <span class="av-e" aria-hidden="true">${esc((e.nombre.trim()[0] || '?').toUpperCase())}</span>
      <span class="fila__d"><b>${esc(e.nombre)}</b><small>${esc(e.cedula ? 'C.C. ' + e.cedula : 'Sin cédula')}${sub ? ' · ' + esc(sub) : ''}</small>
        <span class="faltas">${insignias(e)}</span>
        ${f.length ? `<span class="faltas">${etiquetas(e)}</span>` : ''}</span>
      <span class="fila__v"><b>${valorPrincipal(e)}</b>${e.bono_fijo_mensual ? `<small>+ bono ${plata(e.bono_fijo_mensual)}</small>` : ''}${e.activo ? '' : `<span class="badge badge--mal">Retirado</span>`}</span>
      ${ic('flecha')}</button>`;
  };

  /* ---------- Ficha (crear y editar) ---------- */
  const opciones = (obj, actual) => Object.entries(obj).map(([k, t]) => `<option value="${k}"${k === actual ? ' selected' : ''}>${t}</option>`).join('');
  const campo = (id, t, v, extra = '') => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}></div>`;
  const ficha = (e) => {
    const x = e || { periodo: 'quincenal', medio_pago: 'Bancolombia', activo: true, bono_salarial: null, tipo_contrato: 'fijo', zona_trabajo: 'administracion', aplica_seguridad_social: true };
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
      <div><label for="f-zona">Zona de trabajo</label><select id="f-zona" class="campo">${opciones(ZONAS, x.zona_trabajo)}</select></div>

      <h3 class="sec">Modalidad y pago</h3>
      <div><label for="f-contrato">Modalidad</label><select id="f-contrato" class="campo">${opciones(CONTRATOS, x.tipo_contrato)}</select></div>
      <div data-si-contrato="fijo" class="g2">
        ${campo('f-salario', 'Salario básico al mes', x.salario ? num(x.salario) : '', 'inputmode="numeric" data-plata placeholder="$"')}
        <div><label for="f-periodo">Se le paga</label><select id="f-periodo" class="campo">${opciones(PERIODOS, x.periodo)}</select></div>
      </div>
      <div data-si-contrato="diario proyecto" class="g2">
        ${campo('f-tarifa', 'Tarifa diaria', x.tarifa_diaria ? num(x.tarifa_diaria) : '', 'inputmode="numeric" data-plata placeholder="$"')}
      </div>
      <div data-si-contrato="proyecto" class="g2">
        ${campo('f-proyecto', 'Nombre del proyecto', x.nombre_proyecto, 'maxlength="120"')}
      </div>
      <div data-si-contrato="proyecto" class="g2">
        ${campo('f-finicio', 'Fecha de inicio', x.fecha_inicio, 'type="date"')}
        ${campo('f-ffin', 'Fecha de fin', x.fecha_fin, 'type="date"')}
      </div>
      <div data-si-contrato="fijo" class="g2">
        ${campo('f-bono', 'Bono fijo al mes <small class="opc">(si tiene)</small>', x.bono_fijo_mensual ? num(x.bono_fijo_mensual) : '', 'inputmode="numeric" data-plata placeholder="$"')}
        <div><label for="f-bs">¿El bono es salarial?</label><select id="f-bs" class="campo">
          <option value=""${bs === '' ? ' selected' : ''}>Falta que diga el contador</option>
          <option value="no"${bs === 'no' ? ' selected' : ''}>No salarial</option>
          <option value="si"${bs === 'si' ? ' selected' : ''}>Salarial</option></select></div>
      </div>
      <div data-si-contrato="fijo"><label class="marca"><input type="checkbox" id="f-auxtte"${x.auxilio_transporte ? ' checked' : ''}><span>Tiene auxilio de transporte</span></label></div>
      <label class="marca"><input type="checkbox" id="f-segsoc"${x.aplica_seguridad_social !== false ? ' checked' : ''}><span>Aplica seguridad social (Salud 4% / Pensión 4%)</span></label>

      <div class="g2">
        <div><label for="f-medio">Medio de pago</label><select id="f-medio" class="campo">${opciones(MEDIOS, x.medio_pago)}</select></div>
        <div data-si-efectivo="no">${campo('f-cuenta', 'Número de cuenta', x.numero_cuenta, 'inputmode="numeric" maxlength="24" data-cuenta')}</div>
      </div>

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
      const contrato = v('#f-contrato');
      const medio = v('#f-medio');
      const cedula = v('#f-cedula');
      const zona = v('#f-zona');
      const nuevo = await rpc('nom_guardar_empleado', { p: {
        id: e?.id ?? null, nombre: v('#f-nombre'), cedula, telefono: v('#f-tel'), cargo: v('#f-cargo'),
        fecha_ingreso: v('#f-ingreso'), zona_trabajo: zona, tipo_contrato: contrato,
        periodo: v('#f-periodo'), salario: soloNum(v('#f-salario')),
        bono_fijo_mensual: soloNum(v('#f-bono')), bono: soloNum(v('#f-bono')),
        bono_salarial: bsv === '' ? null : bsv === 'si',
        auxilio_transporte: $('#f-auxtte', g)?.checked ?? false,
        aplica_seguridad_social: $('#f-segsoc', g).checked,
        tarifa_diaria: soloNum(v('#f-tarifa')), nombre_proyecto: v('#f-proyecto'),
        fecha_inicio: v('#f-finicio'), fecha_fin: v('#f-ffin'),
        medio_pago: medio, numero_cuenta: medio === 'Efectivo' ? '' : v('#f-cuenta'),
        eps: v('#f-eps'), pension: v('#f-pension'), caja: v('#f-caja'), arl_riesgo: v('#f-arl'), nota: v('#f-nota'),
        por_confirmar: $('#f-confirmar', g).checked, activo: !($('#f-retirado', g)?.checked), retiro: $('#f-retiro', g) ? v('#f-retiro') : '',
      } });
      await cargar();
      avisar(e ? 'Cambios guardados.' : 'Empleado agregado.', 'ok');
      resaltar(nuevo);
      if (cedula && ZONAS_USUARIO.includes(zona)) {
        sb.functions.invoke('usuarios', { body: { accion: 'sincronizar_zona', cedula, zona } }).catch(() => {});
      }
    });
    // Mostrar solo los campos de la modalidad elegida
    const ajustarContrato = (porCambio) => {
      const c = $('#f-contrato', f).value;
      $$('[data-si-contrato]', f).forEach((d) => { d.hidden = !d.dataset.siContrato.split(' ').includes(c); });
      if (porCambio) $('#f-segsoc', f).checked = c !== 'diario';
    };
    $('#f-contrato', f).addEventListener('change', () => ajustarContrato(true)); ajustarContrato(false);
    // Mostrar el número de cuenta solo si no es pago en efectivo
    const ajustarMedio = () => { $('[data-si-efectivo]', f).hidden = $('#f-medio', f).value === 'Efectivo'; };
    $('#f-medio', f).addEventListener('change', ajustarMedio); ajustarMedio();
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

  /* =========================================================
     QUINCENAS
     ========================================================= */
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const INCAPACIDADES = { comun: 'Común', laboral: 'Laboral (ARL)' };
  let qDatos = null; // { quincena, desde, hasta, liquidaciones }

  const calcLiq = (l, emp, q) => {
    const H = (k) => Number(l[k]) || 0;
    const base = emp.tipo_contrato === 'fijo' ? Number(emp.salario) : Number(emp.tarifa_diaria) * 30;
    const vh = base / 220;
    const dias = H('dias_trabajados');
    const devBase = emp.tipo_contrato === 'fijo' ? Number(emp.salario) / 30 * dias : Number(emp.tarifa_diaria) * dias;
    const aux = (emp.auxilio_transporte && base <= q.smmlv * 2) ? Number(q.aux_transporte_base) / 30 * dias : 0;
    const bonoProp = Number(emp.bono_fijo_mensual) / 30 * dias;
    const extras = H('horas_recargo_nocturno') * vh * 0.35 + H('horas_extra_diurna') * vh * 1.25 + H('horas_extra_nocturna') * vh * 1.75
      + H('horas_dom_diurna') * vh * 1.75 + H('horas_dom_nocturna') * vh * 2.10
      + H('horas_extra_dom_diurna') * vh * 2.00 + H('horas_extra_dom_nocturna') * vh * 2.50;
    const inc = H('dias_incapacidad');
    const incVal = l.tipo_incapacidad === 'laboral' ? inc * (base / 30)
      : l.tipo_incapacidad === 'comun' ? Math.min(inc, 2) * (base / 30) + Math.max(inc - 2, 0) * (base / 30) * 0.6667 : 0;
    const final = l.es_liquidacion_final && emp.tipo_contrato === 'proyecto';
    const acumulado = devBase + aux + bonoProp + extras;
    const prima = final ? acumulado * 0.0833 : 0, ces = final ? acumulado * 0.0833 : 0;
    const interes = final ? ces * 0.12 : 0, vac = final ? acumulado * 0.0417 : 0;
    const devengado = Math.round(devBase + aux + bonoProp + extras + incVal + H('bono_extra') + prima + ces + interes + vac);
    const ibc = devBase + bonoProp;
    const segsoc = (emp.aplica_seguridad_social && emp.tipo_contrato !== 'diario') ? Math.round(ibc * 0.08) : 0;
    const deducciones = segsoc + H('anticipo_descuento');
    return { devengado, deducciones, neto: devengado - deducciones, segsoc };
  };

  const rangoQuincena = () => {
    const anio = Number($('#q-anio').value), mes = Number($('#q-mes').value), qn = Number($('#q-num').value);
    return { anio, mes, qn };
  };

  const kpisQ = () => {
    const ls = qDatos?.liquidaciones || [];
    const t = ls.reduce((a, l) => { const c = calcLiq(l, l.empleado, qDatos.quincena); a.dev += c.devengado; a.ded += c.deducciones; a.neto += c.neto; return a; }, { dev: 0, ded: 0, neto: 0 });
    $('#q-kpis').hidden = !ls.length;
    $('#q-kpis').innerHTML = !ls.length ? '' : `
      <div class="kpi"><small>Empleados en la quincena</small><b>${num(ls.length)}</b><em>${qDatos.quincena.estado === 'cerrada' ? 'Quincena cerrada' : 'Borrador'}</em></div>
      <div class="kpi"><small>Total devengado</small><b>${plata(t.dev)}</b><em>antes de descuentos</em></div>
      <div class="kpi"><small>Total neto a pagar</small><b>${plata(t.neto)}</b><em>deducciones ${plata(t.ded)}</em></div>`;
  };

  const filaQ = (l) => {
    const e = l.empleado, c = calcLiq(l, e, qDatos.quincena);
    const cerrada = qDatos.quincena.estado === 'cerrada';
    const horasCampo = (id, t, k) => `<div><label for="${id}">${t}</label><input id="${id}" class="campo campo--mini" inputmode="decimal" value="${l[k] || ''}" data-liq="${k}"${cerrada ? ' disabled' : ''}></div>`;
    return `<details class="q-emp" data-liq-id="${l.id}">
      <summary><span class="av-e" aria-hidden="true">${esc((e.nombre.trim()[0] || '?').toUpperCase())}</span>
        <span class="fila__d"><b>${esc(e.nombre)}</b><small>${esc(e.cedula || '')} · ${esc(ZONAS[e.zona_trabajo])} · ${esc(e.tipo_contrato === 'proyecto' ? 'Proyecto: ' + (e.nombre_proyecto || '') : CONTRATOS[e.tipo_contrato])}</small></span>
        <span class="fila__v"><b data-neto>${plata(c.neto)}</b><small>neto</small></span></summary>
      <div class="g2">
        <div><label>Días trabajados</label><input class="campo campo--mini" inputmode="decimal" value="${l.dias_trabajados || ''}" data-liq="dias_trabajados"${cerrada ? ' disabled' : ''}></div>
        <div><label>Días de incapacidad</label><input class="campo campo--mini" inputmode="decimal" value="${l.dias_incapacidad || ''}" data-liq="dias_incapacidad"${cerrada ? ' disabled' : ''}></div>
      </div>
      <div class="g2">
        <div><label>Tipo de incapacidad</label><select class="campo" data-liq="tipo_incapacidad"${cerrada ? ' disabled' : ''}><option value="">Ninguna</option>${opciones(INCAPACIDADES, l.tipo_incapacidad)}</select></div>
        <div><label>Bono extra</label><input class="campo campo--mini" inputmode="numeric" data-plata value="${l.bono_extra ? num(l.bono_extra) : ''}" data-liq="bono_extra"${cerrada ? ' disabled' : ''}></div>
      </div>
      <div class="g4 q-horas">
        ${horasCampo('', 'Rec. nocturno 35%', 'horas_recargo_nocturno')}
        ${horasCampo('', 'Extra diurna 25%', 'horas_extra_diurna')}
        ${horasCampo('', 'Extra nocturna 75%', 'horas_extra_nocturna')}
        ${horasCampo('', 'Dom/fest diurna 75%', 'horas_dom_diurna')}
        ${horasCampo('', 'Dom/fest nocturna 110%', 'horas_dom_nocturna')}
        ${horasCampo('', 'Extra dom diurna 100%', 'horas_extra_dom_diurna')}
        ${horasCampo('', 'Extra dom nocturna 150%', 'horas_extra_dom_nocturna')}
        <div><label>Descuento anticipo/préstamo</label><input class="campo campo--mini" inputmode="numeric" data-plata value="${l.anticipo_descuento ? num(l.anticipo_descuento) : ''}" data-liq="anticipo_descuento"${cerrada ? ' disabled' : ''}></div>
      </div>
      ${e.tipo_contrato === 'proyecto' ? `<label class="marca"><input type="checkbox" data-liq="es_liquidacion_final"${l.es_liquidacion_final ? ' checked' : ''}${cerrada ? ' disabled' : ''}><span>Liquidación final de proyecto (prima, cesantías, intereses y vacaciones proporcionales)</span></label>` : ''}
      <div class="q-totales">
        <span>Devengado <b data-dev>${plata(c.devengado)}</b></span>
        <span>Deducciones <b data-ded>${plata(c.deducciones)}</b></span>
        <span>Neto a pagar <b data-neto2>${plata(c.neto)}</b></span>
        ${cerrada ? '' : '<button type="button" class="btn btn--claro" data-guardar-liq>Guardar</button>'}
      </div>
    </details>`;
  };

  const pintarQ = () => {
    if (!qDatos) { $('#q-lista').innerHTML = '<p class="vacio">Elija el período y toque "Cargar / Actualizar borrador".</p>'; $('#q-kpis').hidden = true; return; }
    kpisQ();
    $('#q-lista').innerHTML = qDatos.liquidaciones.map(filaQ).join('') || '<p class="vacio">No hay empleados activos para liquidar.</p>';
    const cerrada = qDatos.quincena.estado === 'cerrada';
    $('[data-cerrar]').hidden = cerrada; $('[data-imprimir]').hidden = false; $('[data-consignar]').hidden = false;
  };

  const recalcDetalle = (det) => {
    const id = det.dataset.liqId, l = qDatos.liquidaciones.find((x) => x.id === id);
    $$('[data-liq]', det).forEach((cEl) => {
      const k = cEl.dataset.liq;
      l[k] = cEl.type === 'checkbox' ? cEl.checked : (cEl.tagName === 'SELECT' ? cEl.value : (k.startsWith('horas') || k === 'dias_trabajados' || k === 'dias_incapacidad' ? Number(cEl.value) || 0 : soloNum(cEl.value)));
    });
    const c = calcLiq(l, l.empleado, qDatos.quincena);
    $('[data-dev]', det).textContent = plata(c.devengado);
    $('[data-ded]', det).textContent = plata(c.deducciones);
    $('[data-neto2]', det).textContent = plata(c.neto);
    $('[data-neto]', det.querySelector('summary')).textContent = plata(c.neto);
  };

  const guardarLiq = async (det) => {
    const id = det.dataset.liqId, l = qDatos.liquidaciones.find((x) => x.id === id);
    const p = { id, dias_trabajados: l.dias_trabajados, dias_incapacidad: l.dias_incapacidad, tipo_incapacidad: l.tipo_incapacidad || null,
      horas_recargo_nocturno: l.horas_recargo_nocturno, horas_extra_diurna: l.horas_extra_diurna, horas_extra_nocturna: l.horas_extra_nocturna,
      horas_dom_diurna: l.horas_dom_diurna, horas_dom_nocturna: l.horas_dom_nocturna, horas_extra_dom_diurna: l.horas_extra_dom_diurna,
      horas_extra_dom_nocturna: l.horas_extra_dom_nocturna, bono_extra: l.bono_extra, anticipo_descuento: l.anticipo_descuento,
      es_liquidacion_final: l.es_liquidacion_final };
    try {
      const guardada = await rpc('nom_guardar_liquidacion', { p });
      Object.assign(l, guardada);
      avisar('Novedades guardadas.', 'ok');
      pintarQ();
    } catch (err) { avisar(textoError(err), 'mal'); }
  };

  const cargarBorrador = async () => {
    const { anio, mes, qn } = rangoQuincena();
    if (!anio || !mes) return;
    const smmlv = soloNum($('#q-smmlv').value), aux = soloNum($('#q-aux').value);
    try {
      qDatos = await rpc('nom_cargar_borrador_quincena', { p_anio: anio, p_mes: mes, p_quincena: qn, p_smmlv: smmlv || null, p_aux: aux || null });
      $('#q-smmlv').value = num(qDatos.quincena.smmlv); $('#q-aux').value = num(qDatos.quincena.aux_transporte_base);
      pintarQ();
    } catch (err) { fallo(textoError(err)); }
  };

  const cerrarQuincena = () => {
    if (!qDatos || qDatos.quincena.estado === 'cerrada') return;
    abrir(`<h2 id="dlg-t">¿Cerrar esta quincena?</h2>
      <p>Ya no se podrán editar las novedades ni los valores. Se descontarán las cuotas de los préstamos activos.</p>
      ${pie('Cerrar quincena')}`, async () => {
      await rpc('nom_cerrar_quincena', { p_quincena_id: qDatos.quincena.id });
      await cargarBorrador();
      avisar('Quincena cerrada.', 'ok');
    }, true);
  };

  /* ---------- Comprobantes para imprimir ---------- */
  const comprobante = (l) => {
    const e = l.empleado, c = calcLiq(l, e, qDatos.quincena);
    const fila = (t, v) => v ? `<tr><td>${esc(t)}</td><td>${plata(v)}</td></tr>` : '';
    return `<section class="cp">
      <h2>Servisol Group · Comprobante de pago</h2>
      <p>${esc(e.nombre)} · C.C. ${esc(e.cedula || '')} · ${esc(e.cargo || '')}</p>
      <p>Quincena ${qDatos.quincena.quincena} · ${MESES[qDatos.quincena.mes - 1]} ${qDatos.quincena.anio}</p>
      <table><thead><tr><th colspan="2">Devengado</th></tr></thead><tbody>
        ${fila('Días/tarifa trabajada', l.detalle_json?.devengado_base)}
        ${fila('Auxilio de transporte', l.detalle_json?.auxilio_transporte)}
        ${fila('Bono proporcional', l.detalle_json?.bono_proporcional)}
        ${fila('Horas extra y recargos', l.detalle_json?.extras)}
        ${fila('Incapacidad', l.detalle_json?.incapacidad)}
        ${fila('Bono extra', l.bono_extra)}
        ${fila('Prima proporcional', l.prima_proporcional)}
        ${fila('Cesantías proporcionales', l.cesantias_proporcional)}
        ${fila('Intereses de cesantías', l.intereses_cesantias)}
        ${fila('Vacaciones proporcionales', l.vacaciones_proporcional)}
        <tr><td><b>Total devengado</b></td><td><b>${plata(c.devengado)}</b></td></tr>
      </tbody></table>
      <table><thead><tr><th colspan="2">Deducciones</th></tr></thead><tbody>
        ${fila('Salud y pensión', l.detalle_json?.seguridad_social)}
        ${fila('Anticipo / préstamo', l.anticipo_descuento)}
        <tr><td><b>Total deducciones</b></td><td><b>${plata(c.deducciones)}</b></td></tr>
      </tbody></table>
      <p class="cp-neto">Neto a pagar: ${plata(c.neto)}</p>
      <p>Medio de pago: ${esc(e.medio_pago || '')}${e.numero_cuenta ? ' · Cuenta ' + esc(e.numero_cuenta) : ''}</p>
      <div class="cp-firmas"><span>Vo. Bo. Gerencia</span><span>Vo. Bo. Empleado</span></div>
    </section>`;
  };

  const imprimirComprobantes = () => {
    if (!qDatos?.liquidaciones.length) return;
    const w = window.open('', '_blank');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Comprobantes de pago</title><style>
      body{font:14px/1.4 Arial, sans-serif;color:#111}
      .cp{page-break-after:always;padding:24px;max-width:560px}
      .cp h2{margin:0 0 4px;font-size:16px}
      .cp table{width:100%;border-collapse:collapse;margin:10px 0}
      .cp td,.cp th{border-bottom:1px solid #ccc;padding:4px 2px;text-align:left}
      .cp td:last-child,.cp th:last-child{text-align:right}
      .cp-neto{font-size:16px;font-weight:700;margin:12px 0}
      .cp-firmas{display:flex;justify-content:space-between;margin-top:48px}
      .cp-firmas span{border-top:1px solid #333;padding-top:4px;width:45%;text-align:center}
      </style></head><body>${qDatos.liquidaciones.map(comprobante).join('')}</body></html>`);
    w.document.close(); w.focus(); w.print();
  };

  /* ---------- Lista de consignaciones (CSV) ---------- */
  const exportarConsignaciones = () => {
    if (!qDatos?.liquidaciones.length) return;
    const filas = [['Medio de pago', 'Cédula', 'Nombre', 'Cuenta', 'Valor']];
    let totalPatronal = 0;
    [...qDatos.liquidaciones].sort((a, b) => (a.empleado.medio_pago || '').localeCompare(b.empleado.medio_pago || '')).forEach((l) => {
      const e = l.empleado, c = calcLiq(l, e, qDatos.quincena);
      filas.push([e.medio_pago || '', e.cedula || '', e.nombre, e.numero_cuenta || '', c.neto]);
      totalPatronal += c.segsoc;
    });
    filas.push([]); filas.push(['Provisiones patronales del mes (salud + pensión)', '', '', '', totalPatronal]);
    const csv = filas.map((f) => f.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `consignaciones_${qDatos.quincena.anio}-${String(qDatos.quincena.mes).padStart(2, '0')}-Q${qDatos.quincena.quincena}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  };

  /* ---------- Préstamos y anticipos ---------- */
  const prestamosDlg = () => {
    const activos = lista.filter((x) => x.activo);
    abrir(`<h2 id="dlg-t">Préstamos y anticipos</h2>
      <div class="g2">
        <div><label for="pr-emp">Empleado</label><select id="pr-emp" class="campo">${activos.map((x) => `<option value="${esc(x.id)}">${esc(x.nombre)}</option>`).join('')}</select></div>
        ${campo('pr-concepto', 'Concepto', '', 'maxlength="120" placeholder="Préstamo, anticipo…"')}
      </div>
      <div class="g2">
        ${campo('pr-monto', 'Monto total', '', 'inputmode="numeric" data-plata placeholder="$"')}
        ${campo('pr-cuota', 'Valor de la cuota', '', 'inputmode="numeric" data-plata placeholder="$"')}
      </div>
      ${campo('pr-cuotas', 'Número de cuotas', '', 'inputmode="numeric" data-solo-num')}
      ${pie('Agregar préstamo')}`, async (g) => {
      await rpc('nom_guardar_prestamo', { p: {
        empleado_id: $('#pr-emp', g).value, concepto: $('#pr-concepto', g).value.trim(),
        monto_total: soloNum($('#pr-monto', g).value), valor_cuota: soloNum($('#pr-cuota', g).value),
        cuotas_totales: soloNum($('#pr-cuotas', g).value) } });
      avisar('Préstamo agregado.', 'ok');
    });
  };

  const eventosQ = () => {
    MESES.forEach((m, i) => $('#q-mes').insertAdjacentHTML('beforeend', `<option value="${i + 1}">${m}</option>`));
    const hoy = new Date();
    $('#q-anio').value = hoy.getFullYear(); $('#q-mes').value = hoy.getMonth() + 1; $('#q-num').value = hoy.getDate() <= 15 ? '1' : '2';
    $('#q-smmlv').value = num(1750905); $('#q-aux').value = num(249095);
    $('[data-cargar]').addEventListener('click', cargarBorrador);
    $('[data-cerrar]').addEventListener('click', cerrarQuincena);
    $('[data-imprimir]').addEventListener('click', imprimirComprobantes);
    $('[data-consignar]').addEventListener('click', exportarConsignaciones);
    $('[data-prestamos]').addEventListener('click', prestamosDlg);
    $('#q-lista').addEventListener('input', (ev) => { const d = ev.target.closest('.q-emp'); if (d) recalcDetalle(d); });
    $('#q-lista').addEventListener('change', (ev) => { const d = ev.target.closest('.q-emp'); if (d) recalcDetalle(d); });
    $('#q-lista').addEventListener('click', (ev) => { const b = ev.target.closest('[data-guardar-liq]'); if (b) guardarLiq(b.closest('.q-emp')); });
  };

  /* ---------- Entrar: solo jefes de nómina ---------- */
  Z.sesion({ etiqueta: 'Nómina', app: 'nomina', cache: 'nom_', puede: (p, jefe) => jefe,
    alEntrar: async (cliente, p) => { sb = cliente; yo = p; await iniciarApp(); } });
})();
