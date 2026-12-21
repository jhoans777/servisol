/* Servisol Group · Nómina: pagos de la quincena (15 y 30) y ficha de los empleados
   - Entran solo el administrador y el gerente con el puesto "nomina" (Usuarios).
   - Los datos están en Supabase (web.nom_empleados). Todo cambio pasa por funciones del servidor
     (supabase/27, 30, 46, 47 y 62), que revisan el permiso y anotan quién cambió qué.
   - Fechas, cálculo y mensajes: calculo.js. PDF y carpeta del computador: certificado.js.
   - Nada de esto se guarda en el celular: son salarios y cuentas. */
(() => {
  'use strict';
  const Z = window.Zona, N = window.NomCalculo, C = window.NomCertificado;
  const { $, $$, esc, soloNum, num, plata, plural, sinTildes, avisar, mostrar } = Z;

  const IC = {
    empleados: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    quincenas: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    parametros: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
    correo: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>',
    whatsapp: '<path d="M4 20l1.3-4A8 8 0 1 1 8.3 19z"/><path d="M9 9c0 3.5 2.5 6 6 6l.8-1.8-2-1-1 .9a4 4 0 0 1-1.9-1.9l.9-1-1-2z"/>',
    editar: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  };
  const ic = Z.iconos(IC);

  const PAGOS = { banco: 'Banco', daviplata: 'Daviplata', nequi: 'Nequi', efectivo: 'Efectivo' };
  const PERIODOS = { quincenal: 'Quincenal', mensual: 'Mensual' };
  const CONTRATOS = { fijo: 'Fijo mensual', diario: 'Trabajador diario', proyecto: 'Temporal (por días, con fechas)', por_turno: 'Por turno' };
  const esDeTurnos = (e) => e?.tipo_contrato === 'por_turno' || (e?.puestos || []).some((p) => p === 'parqueadero' || p === 'celador'); // los que se agendan en Horarios
  const MEDIOS = { Bancolombia: 'Bancolombia', Nequi: 'Nequi', Daviplata: 'Daviplata', Efectivo: 'Efectivo' };

  /* ---------- Estado ---------- */
  let sb = null, yo = null, lista = [], valores = [], cargado = false, vista = 'quincenas', filtro = 'activos';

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
    ESCRIBA_SUELDO: 'Escriba el sueldo, o elija "Salario mínimo".',
    SOLO_ADMIN: 'Solo un administrador puede borrar empleados.',
    FALTA_CLAVE: 'Escriba la palabra clave.',
    CLAVE_NO_VALIDA: 'La palabra clave no es correcta. No se borró nada.',
    SIN_CLAVE: 'Falta poner la palabra clave en Supabase (archivo 53).',
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    CONTRATO_NO_VALIDO: 'Elija la modalidad del empleado.',
    FECHAS_NO_VALIDAS: 'La fecha de fin no puede ser antes de la de inicio.',
    QUINCENA_NO_VALIDA: 'Elija si es la primera o la segunda quincena.',
    CORREO_NO_VALIDO: 'El correo no es válido.',
    DIAS_NO_VALIDOS: 'Revise los días: no pueden ser más que los de la quincena.',
    SOLO_POR_DIAS: 'Los días solo se escriben a quien trabaja por días.',
    FECHA_PAGO_NO_VALIDA: 'La fecha de pago no puede quedar vacía ni ser después de hoy.',
    FALTA_VALOR_DIARIO: 'Primero asigne el valor diario.',
    FALTA_REPORTE: N.SIN_REPORTE + '.',
    FALTAN_TURNOS: 'El reporte no trae turnos de esta persona.',
    FALTA_VALOR_TURNO: 'Escriba el valor del turno.',
    FALTA_NOTA: 'Escriba la nota: por qué se suma o se descuenta.',
    SOLO_POR_TURNO: 'El ajuste es solo para quien se paga por turno.',
    FALTAN_DIAS: 'Primero escriba los días trabajados.',
    NETO_NO_VALIDO: 'El neto debe ser mayor que cero. Revise los descuentos.',
    VALORES_CAMBIARON: 'Los valores cambiaron mientras tanto. Ya se actualizaron: cierre, revise y vuelva a pagar.',
    YA_PAGADO: 'Esta quincena ya estaba pagada.',
    PAGO_CONGELADO: 'Esa quincena ya está pagada y no se puede cambiar.',
    PRESTAMO_MAYOR: 'El descuento es mayor que el saldo del préstamo.',
    PORCENTAJE_NO_VALIDO: 'El porcentaje va de 0 a 50, por ejemplo 4 o 4,5.',
    FALTA_FECHA: 'Elija desde qué fecha valen estos valores.',
    FECHA_REPETIDA: 'Ya hay valores desde esa fecha. Tóquelos en el historial para corregirlos.',
    FALTA_MINIMO: 'Escriba el salario mínimo.',
    ULTIMOS_VALORES: 'No se pueden borrar los únicos valores que hay.',
    NO_REGISTRADO: 'Esta persona ya no está registrada en Usuarios. Actualice la lista.',
    CREAR_EN_USUARIOS: 'Los empleados se agregan en Usuarios.',
    CEDULA_EN_USUARIOS: 'La cédula se cambia en Usuarios.',
  };
  const textoError = Z.errores(ERRORES, { etiqueta: 'Nómina', instalar: 'Falta instalar Nómina en Supabase (archivos 46 a 54 y 62).' });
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
    const turno = e.tipo_contrato === 'por_turno';
    if (turno ? !Number(e.valor_turno) : e.tipo_contrato !== 'fijo' && !e.tarifa_diaria) f.push(turno ? 'Asignar valor del turno' : 'Asignar valor diario');
    if (e.medio_pago !== 'Efectivo' && !e.numero_cuenta) f.push('Falta número de cuenta');
    if (!turno && e.bono > 0 && e.bono_salarial == null) f.push('Bono: ¿salarial?');
    if (!turno && e.aplica_seguridad_social && (!e.eps || !e.pension)) f.push('Falta EPS o pensión');
    if (e.por_confirmar) f.push('Por confirmar');
    return f;
  };

  // Fijo sin sueldo propio (0) = gana el salario mínimo vigente
  const ganaMinimo = (e) => e.tipo_contrato === 'fijo' && !Number(e.salario);
  const sueldoDe = (e) => (ganaMinimo(e) ? Number(vigentes()?.smmlv) || 0 : Number(e.salario) || 0);

  // Rojo = falta un dato; amarillo = algo por decidir o confirmar
  const etiquetas = (e) => faltas(e).map((x) => `<span class="badge badge--${x === 'Por confirmar' || x.startsWith('Bono') ? 'co' : 'mal'}">${esc(x)}</span>`).join('');

  /* ---------- Datos ---------- */
  // Solo las columnas que usa la ficha
  const COLUMNAS = 'id,nombre,cedula,cargo,telefono,correo,fecha_ingreso,periodo,salario,bono,bono_salarial,forma_pago,eps,pension,caja,arl_riesgo,nota,por_confirmar,activo,retiro,tipo_contrato,puestos,auxilio_transporte,aplica_seguridad_social,bono_fijo_mensual,bono_junto,tarifa_diaria,valor_turno,nombre_proyecto,fecha_inicio,fecha_fin,medio_pago,numero_cuenta';
  const cargar = async () => {
    try {
      const { data, error } = await sb.from('nom_empleados').select(COLUMNAS).order('nombre').order('id');
      if (error) throw error;
      lista = data; cargado = true; fallo('');
      return true;
    } catch (e) {
      fallo(Z.sinInstalar(e) ? textoError(e) : 'No se pudo cargar la lista. Revise la conexión.');
      return false;
    } finally { pintar(); }
  };

  /* ---------- Arranque ---------- */
  // Trae lo que se está viendo. Los empleados solo se piden al abrir su pestaña
  const refrescar = async () => {
    const r = await Promise.all([cargarValores(), cargarQ(), vista === 'empleados' || cargado ? cargar() : true]);
    return r.every(Boolean);
  };
  const iniciarApp = async () => {
    mostrar('app');
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : 'Gerente');
    Z.pestanas([['quincenas', 'Quincena'], ['empleados', 'Empleados'], ['parametros', 'Parámetros']], ic);
    Z.barraAdmin(yo, 'nomina');
    Z.menuCuenta(); window.Firma?.iniciar(sb, yo);
    document.addEventListener('mi-firma', () => pdfs.clear()); // los certificados se arman de nuevo con la firma actual
    $('#titulo-sub').textContent = Z.hoyLargo();
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { const ok = await (vista === 'quincenas' ? cargarQ() : vista === 'parametros' ? cargarValores() : cargar()); avisar(ok ? 'Lista actualizada.' : 'No se pudo actualizar.', ok ? '' : 'mal'); });
    eventos(); eventosQ(); eventosValores();
    irA('quincenas');
    await Promise.all([cargarValores(), cargarQ()]);
    // Al volver a la página se actualiza la quincena, si ya pasó un minuto y no se está escribiendo
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && vista === 'quincenas' && Date.now() - leidoEn > 60000 && !$('#dlg').open && !document.activeElement?.closest('#q-lista')) cargarQ();
    });
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    if (v === 'quincenas') pintarQ(); else if (v === 'parametros') { pintarValores(); if (!valores.length) cargarValores(); } else { pintar(); if (!cargado) cargar(); }
    window.scrollTo(0, 0);
  };

  /* =========================================================
     EMPLEADOS
     ========================================================= */
  const pintar = () => {
    if (!yo || vista !== 'empleados') return;
    const act = lista.filter((e) => e.activo);
    const porCompletar = act.filter((e) => faltas(e).length);
    const total = act.reduce((t, e) => t + (e.tipo_contrato === 'por_turno' ? 0 : sueldoDe(e) + Number(e.bono)), 0);
    $('#e-kpis').innerHTML = `
      <div class="kpi kpi--os"><small>Empleados activos</small><b>${cargado ? num(act.length) : '–'}</b><em>${cargado ? plural(lista.length - act.length, 'retirado', 'retirados') : ''}</em></div>
      <div class="kpi"><small>Salarios y bonos al mes</small><b>${cargado ? plata(total) : '–'}</b><em>antes de descuentos</em></div>
      <div class="kpi${porCompletar.length ? ' kpi--aviso' : ''}"><small>Fichas por completar</small><b>${cargado ? num(porCompletar.length) : '–'}</b><em>${porCompletar.length ? 'toque "Incompletos"' : 'todo en orden'}</em></div>`;

    const q = sinTildes($('#e-buscar').value.trim());
    const base = filtro === 'retirados' ? lista.filter((e) => !e.activo) : filtro === 'faltan' ? porCompletar : act;
    const ls = base.filter((e) => !q || [e.nombre, e.cedula, e.cargo].some((c) => sinTildes(c).includes(q)));
    $('#empleados').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>'
      : ls.map(fila).join('') || `<p class="vacio">${q ? 'Nadie coincide con la búsqueda.' : filtro === 'faltan' ? 'Todas las fichas están completas.' : filtro === 'retirados' ? 'No hay retirados.' : 'Aún no hay empleados registrados. Se agregan en Usuarios.'}</p>`;
  };
  const modalidadTxt = (e) => e.tipo_contrato === 'proyecto' ? 'Temporal' : CONTRATOS[e.tipo_contrato] || CONTRATOS.fijo;
  const insignias = (e) => {
    const b = [`<span class="badge">${esc(N.puesto(e))}</span>`, `<span class="badge">${esc(modalidadTxt(e))}</span>`];
    if (e.tipo_contrato === 'proyecto' && (e.fecha_inicio || e.fecha_fin)) {
      b.push(`<span class="badge">${esc(e.fecha_inicio || '?')} → ${esc(e.fecha_fin || '?')}</span>`);
    }
    return b.join('');
  };
  const valorPrincipal = (e) => e.tipo_contrato === 'por_turno' ? (Number(e.valor_turno) ? plata(e.valor_turno) + '/turno' : '–') : e.tipo_contrato === 'fijo' ? (sueldoDe(e) ? plata(sueldoDe(e)) : '–') : (e.tarifa_diaria ? plata(e.tarifa_diaria) + '/día' : '–');
  const fila = (e) => {
    const f = faltas(e);
    const pago = e.medio_pago || PAGOS[e.forma_pago];
    const sub = [e.cargo, PERIODOS[e.periodo], pago].filter(Boolean).join(' · ');
    return `<button type="button" class="fila fila--btn${e.activo ? '' : ' retirado'}" data-emp="${esc(e.id)}">
      <span class="av-e" aria-hidden="true">${esc((e.nombre.trim()[0] || '?').toUpperCase())}</span>
      <span class="fila__d"><b>${esc(e.nombre)}</b><small>${esc(e.cedula ? 'C.C. ' + e.cedula : 'Sin cédula')}${sub ? ' · ' + esc(sub) : ''}</small>
        <span class="faltas">${insignias(e)}</span>
        ${f.length ? `<span class="faltas">${etiquetas(e)}</span>` : ''}</span>
      <span class="fila__v"><b>${valorPrincipal(e)}</b>${ganaMinimo(e) ? '<small>salario mínimo</small>' : ''}${e.bono_fijo_mensual && e.tipo_contrato !== 'por_turno' ? `<small>+ bono ${plata(e.bono_fijo_mensual)}</small>` : ''}${e.activo ? '' : `<span class="badge badge--mal">Retirado</span>`}</span>
      ${ic('flecha')}</button>`;
  };

  /* ---------- Ficha (crear y editar) ---------- */
  const opciones = (obj, actual) => Object.entries(obj).map(([k, t]) => `<option value="${k}"${k === actual ? ' selected' : ''}>${t}</option>`).join('');
  const campo = (id, t, v, extra = '') => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}></div>`;
  const ficha = (e) => {
    const x = e || { periodo: 'quincenal', medio_pago: 'Bancolombia', activo: true, bono_salarial: null, tipo_contrato: 'fijo', aplica_seguridad_social: true };
    const min = Number(vigentes()?.smmlv) || 0, minimo = !Number(x.salario);
    const bs = x.bono_salarial == null ? '' : x.bono_salarial ? 'si' : 'no';
    const { f } = abrir(`<h2 id="dlg-t">${e ? esc(e.nombre) : 'Nuevo empleado'}</h2>
      ${e && faltas(e).length ? `<div class="faltas">${etiquetas(e)}</div>` : ''}

      <h3 class="sec">Datos personales</h3>
      ${campo('f-nombre', 'Nombre completo <small class="opc">(se cambia en Usuarios)</small>', x.nombre, 'maxlength="80" readonly')}
      <div class="g2">
        ${campo('f-cedula', 'Cédula <small class="opc">(se cambia en Usuarios)</small>', x.cedula, 'inputmode="numeric" maxlength="12" readonly')}
        ${campo('f-tel', 'Celular <small class="opc">(opcional)</small>', x.telefono, 'type="tel" inputmode="numeric" maxlength="15" data-solo-num')}
      </div>
      <div class="g2">
        ${campo('f-cargo', 'Cargo', x.cargo, 'maxlength="60" placeholder="Conductor, celador…"')}
        ${campo('f-ingreso', 'Fecha de ingreso', x.fecha_ingreso, 'type="date"')}
      </div>
      ${campo('f-correo', 'Correo <small class="opc">(para enviarle el certificado de pago)</small>', x.correo, 'type="email" inputmode="email" maxlength="120"')}

      <h3 class="sec">Modalidad y pago</h3>
      <div><label for="f-contrato">Modalidad</label><select id="f-contrato" class="campo">${opciones(Object.fromEntries(Object.entries(CONTRATOS).filter(([k]) => k !== 'por_turno' || esDeTurnos(x))), x.tipo_contrato)}</select></div>
      <div data-si-contrato="por_turno">${campo('f-turno', 'Valor del turno ($)', num(x.valor_turno ?? 80000), 'inputmode="numeric" data-plata placeholder="$"')}
        <small class="opc">Solo se paga el valor del turno reportado desde Parqueadero (sin auxilio, recargos, deducciones ni provisiones de ley).</small></div>
      <div data-si-contrato="fijo" class="g2">
        <div><label for="f-sueldo">Sueldo al mes</label><select id="f-sueldo" class="campo">
          <option value="minimo"${minimo ? ' selected' : ''}>Salario mínimo${min ? ` (${plata(min)})` : ''}</option>
          <option value="otro"${minimo ? '' : ' selected'}>Otro valor</option></select></div>
        <div data-si-otro>${campo('f-salario', 'Valor al mes <small class="opc">(cada quincena, la mitad)</small>', x.salario ? num(x.salario) : '', 'inputmode="numeric" data-plata placeholder="$"')}</div>
        <div><label for="f-periodo">Se le paga</label><select id="f-periodo" class="campo">${opciones(PERIODOS, x.periodo)}</select></div>
      </div>
      <div data-si-contrato="diario proyecto" class="g2">
        ${campo('f-tarifa', 'Valor diario', x.tarifa_diaria ? num(x.tarifa_diaria) : '', 'inputmode="numeric" data-plata placeholder="$"')}
      </div>
      <div data-si-contrato="proyecto" class="g2">
        ${campo('f-finicio', 'Fecha de inicio', x.fecha_inicio, 'type="date"')}
        ${campo('f-ffin', 'Fecha de fin', x.fecha_fin, 'type="date"')}
      </div>
      <div class="juntos" data-si-contrato="fijo diario proyecto">
      <div class="g2">
        ${campo('f-bono', 'Bono al mes <small class="opc">(solo si tiene)</small>', x.bono_fijo_mensual ? num(x.bono_fijo_mensual) : '', 'inputmode="numeric" data-plata placeholder="$"')}
        <div data-si-bono><label for="f-bj">¿Cómo se paga el bono?</label><select id="f-bj" class="campo">
          <option value="no"${x.bono_junto ? '' : ' selected'}>Por separado</option>
          <option value="si"${x.bono_junto ? ' selected' : ''}>Junto: la mitad cada quincena</option></select></div>
      </div>
      <div class="g2" data-si-bono>
        <div><label for="f-bs">¿El bono es salarial? <small class="opc">(si lo es, descuenta salud y pensión)</small></label><select id="f-bs" class="campo">
          <option value=""${bs === '' ? ' selected' : ''}>Falta que diga el contador</option>
          <option value="no"${bs === 'no' ? ' selected' : ''}>No salarial</option>
          <option value="si"${bs === 'si' ? ' selected' : ''}>Salarial</option></select></div>
      </div>
      <label class="marca"><input type="checkbox" id="f-auxtte"${x.auxilio_transporte ? ' checked' : ''}><span>Aplica transporte</span></label>
      <label class="marca"><input type="checkbox" id="f-segsoc"${x.aplica_seguridad_social !== false ? ' checked' : ''}><span>Aplica seguridad social${datos ? ` (Salud ${N.pct(datos.parametros.salud_pct)} / Pensión ${N.pct(datos.parametros.pension_pct)})` : ''}</span></label>
      </div>

      <div class="g2">
        <div><label for="f-medio">Medio de pago</label><select id="f-medio" class="campo">${opciones(MEDIOS, x.medio_pago || PAGOS[x.forma_pago])}</select></div>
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
      ${e && yo.rol === 'admin' ? '<button type="button" class="enlace enlace--rojo borrar" data-borrar>Borrar empleado y su historial</button>' : ''}`, async (g) => {
      const v = (id) => $(id, g).value.trim();
      const bsv = v('#f-bs');
      const contrato = v('#f-contrato');
      const medio = v('#f-medio');
      const cedula = v('#f-cedula');
      const otro = $('#f-sueldo', g).value === 'otro';
      if (contrato === 'fijo' && otro && !Number(soloNum(v('#f-salario')))) throw new Error('ESCRIBA_SUELDO');
      if (contrato === 'por_turno' && !Number(soloNum(v('#f-turno')))) throw new Error('FALTA_VALOR_TURNO');
      const nuevo = await rpc('nom_guardar_empleado', { p: {
        id: e?.id ?? null, nombre: v('#f-nombre'), cedula, telefono: v('#f-tel'), correo: v('#f-correo'), cargo: v('#f-cargo'),
        fecha_ingreso: v('#f-ingreso'), tipo_contrato: contrato,
        periodo: v('#f-periodo'), salario: contrato === 'fijo' && !otro ? '' : soloNum(v('#f-salario')), // vacío = gana el mínimo
        bono_fijo_mensual: soloNum(v('#f-bono')), bono: soloNum(v('#f-bono')),
        bono_junto: v('#f-bj') === 'si',
        bono_salarial: bsv === '' ? null : bsv === 'si',
        auxilio_transporte: $('#f-auxtte', g)?.checked ?? false,
        aplica_seguridad_social: $('#f-segsoc', g).checked,
        valor_turno: soloNum(v('#f-turno')), tarifa_diaria: soloNum(v('#f-tarifa')), nombre_proyecto: x.nombre_proyecto || '', // ya no se pide; se conserva lo que había
       
        fecha_inicio: v('#f-finicio'), fecha_fin: v('#f-ffin'),
        medio_pago: medio, numero_cuenta: medio === 'Efectivo' ? '' : v('#f-cuenta'),
        eps: v('#f-eps'), pension: v('#f-pension'), caja: v('#f-caja'), arl_riesgo: v('#f-arl'), nota: v('#f-nota'),
        por_confirmar: $('#f-confirmar', g).checked, activo: !($('#f-retirado', g)?.checked), retiro: $('#f-retiro', g) ? v('#f-retiro') : '',
      } });
      await refrescar();
      avisar(e ? 'Cambios guardados.' : 'Empleado agregado.', 'ok');
      resaltar(nuevo);
    });
    // Mostrar solo los campos de la modalidad elegida
    const ajustarContrato = (porCambio) => {
      const c = $('#f-contrato', f).value;
      $$('[data-si-contrato]', f).forEach((d) => { d.hidden = !d.dataset.siContrato.split(' ').includes(c); });
      if (porCambio) $('#f-segsoc', f).checked = c !== 'diario' && c !== 'por_turno';
    };
    $('#f-contrato', f).addEventListener('change', () => ajustarContrato(true)); ajustarContrato(false);
    // El valor del sueldo solo si no gana el mínimo
    const ajustarSueldo = (porCambio) => { const o = $('#f-sueldo', f).value === 'otro'; $('[data-si-otro]', f).hidden = !o; if (o && porCambio) $('#f-salario', f).focus(); };
    $('#f-sueldo', f).addEventListener('change', () => ajustarSueldo(true)); ajustarSueldo(false);
    // Las preguntas del bono solo si tiene bono
    const ajustarBono = () => $$('[data-si-bono]', f).forEach((d) => { d.hidden = !soloNum($('#f-bono', f).value); });
    $('#f-bono', f).addEventListener('input', ajustarBono); ajustarBono();
    // Mostrar el número de cuenta solo si no es pago en efectivo
    const ajustarMedio = () => { $('[data-si-efectivo]', f).hidden = $('#f-medio', f).value === 'Efectivo'; };
    $('#f-medio', f).addEventListener('change', ajustarMedio); ajustarMedio();
    $('#f-retirado', f)?.addEventListener('change', (ev) => { $('[data-retiro]', f).hidden = !ev.target.checked; });
    $('[data-borrar]', f)?.addEventListener('click', () => borrarEmpleado(e));
    if (!e) $('#f-nombre', f).focus();
  };
  /* Borrado definitivo: solo administradores y con palabra clave (las dos cosas las revisa la base) */
  const borrarEmpleado = async (e) => {
    const { data, error } = await sb.from('nomina_liquidaciones').select('pagado_en').eq('empleado_id', e.id);
    if (error) return avisar(textoError(error), 'mal');
    const n = data.filter((x) => x.pagado_en).length;
    const { f } = abrir(`<h2 id="dlg-t">¿Borrar a ${esc(e.nombre)}?</h2>
      <div class="alerta">Se borra para siempre su ficha y todo su historial de Nómina: <b>${n ? plural(n, 'quincena pagada', 'quincenas pagadas') : 'no tiene quincenas pagadas'}</b>, préstamos y enlaces de certificados. No se puede recuperar.</div>
      <p>Si la persona solo dejó de trabajar, mejor márquela como retirada: así conserva los pagos.</p>
      <label class="marca"><input type="checkbox" id="x-cuenta"><span>Borrar también su cuenta de Usuarios (no podrá volver a entrar). Si la deja, la ficha puede volver a aparecer vacía cuando la editen en Usuarios.</span></label>
      ${campo('x-clave', 'Palabra clave', '', 'type="password" autocomplete="new-password" maxlength="60"')}
      ${pie('Borrar para siempre')}`, async (g) => {
      const clave = $('#x-clave', g).value.trim(), cuenta = $('#x-cuenta', g).checked;
      if (!clave) throw new Error('FALTA_CLAVE');
      const r = await rpc('nom_borrar_empleado', { p_id: e.id, p_clave: clave });
      let mal = false;
      if (cuenta && r.cuenta) {
        try { const x = await sb.functions.invoke('usuarios', { body: { accion: 'eliminar', id: r.cuenta } }); mal = !!x.error; } catch { mal = true; }
      }
      await refrescar();
      if (mal) avisar('Se borró de Nómina, pero no su cuenta. Bórrela en Usuarios.', 'mal');
      else avisar(cuenta ? 'Empleado, historial y cuenta borrados.' : 'Empleado e historial borrados.', 'ok');
    }, true);
    $('#x-clave', f).focus();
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
    $('#empleados').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-emp]'); if (b) ficha(lista.find((x) => x.id === b.dataset.emp));
    });
  };

  /* =========================================================
     PARÁMETROS: valores con fecha, como en Servi 10
     ========================================================= */
  const vigentes = () => { const hoy = Z.hoyStr(); return valores.find((v) => v.desde <= hoy) || valores[valores.length - 1] || null; };
  const fechaTxt = (d) => new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
  const cargarValores = async () => {
    try {
      const { data, error } = await sb.from('nomina_valores').select('desde,smmlv,auxilio_mensual,auxilio_tope,salud_pct,pension_pct,nota').order('desde', { ascending: false });
      if (error) throw error;
      valores = data.sort((a, b) => b.desde.localeCompare(a.desde)); return true;
    } catch (e) {
      fallo(Z.sinInstalar(e) ? textoError(e) : 'No se pudieron cargar los parámetros. Revise la conexión.');
      return false;
    } finally { pintarValores(); pintar(); }
  };
  const pintarValores = () => {
    if (!yo || vista !== 'parametros') return;
    const v = vigentes(), hoy = Z.hoyStr();
    if (!v) { $('#vigentes').innerHTML = `<p class="vacio">${$('#falla').hidden ? 'Cargando…' : 'No se pudieron cargar los parámetros.'}</p>`; $('#historial').innerHTML = ''; return; }
    const prox = valores.filter((x) => x.desde > hoy).pop();
    $('#vigentes').innerHTML = `<h2>Vigentes hoy <small>desde el ${fechaTxt(v.desde)}</small></h2>
      <div class="valores">
        <div class="valor valor--os"><small>Salario mínimo</small><b>${plata(v.smmlv)}</b></div>
        <div class="valor valor--os"><small>Auxilio de transporte</small><b>${plata(v.auxilio_mensual)}</b></div>
        <div class="valor"><small>Transporte: sueldos de hasta</small><b>${v.auxilio_tope ? plata(v.auxilio_tope) : 'Sin tope'}</b></div>
        <div class="valor"><small>Salud (descuento)</small><b>${N.pct(v.salud_pct)}</b></div>
        <div class="valor"><small>Pensión (descuento)</small><b>${N.pct(v.pension_pct)}</b></div>
      </div>
      ${v.nota ? `<p class="nota-v">${esc(v.nota)}</p>` : ''}
      ${prox ? `<div class="alerta alerta--info">Ya hay valores nuevos programados desde el <b>${fechaTxt(prox.desde)}</b>.</div>` : ''}`;
    $('#historial').innerHTML = valores.map((x) => `<button type="button" class="fila fila--btn" data-valores="${esc(x.desde)}">
      <span class="fila__d"><b>Desde el ${fechaTxt(x.desde)} ${x === v ? '<span class="badge badge--ok">Vigente</span>' : x.desde > hoy ? '<span class="badge badge--co">Programado</span>' : ''}</b>
        <small>Mínimo ${plata(x.smmlv)} · Transporte ${plata(x.auxilio_mensual)} · Salud ${N.pct(x.salud_pct)} · Pensión ${N.pct(x.pension_pct)}${x.nota ? ' · ' + esc(x.nota) : ''}</small></span>
      ${ic('flecha')}</button>`).join('');
  };
  const fichaValores = (base) => {
    const x = base || vigentes(); if (!x) return;
    const dec = (n) => String(n).replace('.', ',');
    const { f } = abrir(`<h2 id="dlg-t">${base ? 'Valores desde el ' + fechaTxt(base.desde) : 'Cambiar valores'}</h2>
      <p>${base ? 'Corrija los valores de esta fecha.' : 'Valen para las quincenas que terminen desde la fecha que elija.'} Lo que ya está pagado no cambia.</p>
      ${base ? '' : campo('v-desde', 'Valen desde', Z.hoyStr(), 'type="date"')}
      <h3 class="sec">Salario y transporte</h3>
      <div class="g2">
        ${campo('v-smmlv', 'Salario mínimo mensual', num(x.smmlv), 'inputmode="numeric" data-plata')}
        ${campo('v-aux', 'Auxilio de transporte al mes', num(x.auxilio_mensual), 'inputmode="numeric" data-plata')}
      </div>
      ${campo('v-tope', 'El transporte se paga a sueldos de hasta', x.auxilio_tope ? num(x.auxilio_tope) : '', 'inputmode="numeric" data-plata placeholder="Sin tope"')}
      <p>Los fijos sin otro sueldo en su ficha ganan el mínimo. El transporte es solo para quien tenga "Aplica transporte".</p>
      <h3 class="sec">Descuentos al trabajador</h3>
      <div class="g2">
        ${campo('v-salud', 'Salud %', dec(x.salud_pct), 'inputmode="decimal" maxlength="5"')}
        ${campo('v-pension', 'Pensión %', dec(x.pension_pct), 'inputmode="decimal" maxlength="5"')}
      </div>
      <p>Solo a quien tenga "Aplica seguridad social". Nunca se calculan sobre el transporte.</p>
      ${campo('v-nota', 'Nota <small class="opc">(opcional: de dónde salen, decreto…)</small>', base ? x.nota : '', 'maxlength="200"')}
      ${pie(base ? 'Guardar cambios' : 'Guardar valores nuevos')}
      ${base && valores.length > 1 ? '<button type="button" class="enlace enlace--rojo borrar" data-borrar>Borrar estos valores</button>' : ''}`, async (g) => {
      const v = (id) => $(id, g).value.trim(), pc = (id) => v(id).replace(',', '.'), desde = base ? base.desde : v('#v-desde');
      if (!desde) throw new Error('FALTA_FECHA');
      if (!base && valores.some((y) => y.desde === desde)) throw new Error('FECHA_REPETIDA');
      await rpc('nom_guardar_parametros', { p: { desde, smmlv: soloNum(v('#v-smmlv')), auxilio_mensual: soloNum(v('#v-aux')), auxilio_tope: soloNum(v('#v-tope')),
        salud_pct: pc('#v-salud'), pension_pct: pc('#v-pension'), nota: v('#v-nota') } });
      await refrescar(); avisar('Valores guardados.', 'ok');
    });
    // Si el tope era de dos mínimos, sigue siendo de dos mínimos al cambiar el mínimo
    if (x.auxilio_tope === x.smmlv * 2) $('#v-smmlv', f).addEventListener('input', (ev) => { const n = Number(soloNum(ev.target.value)); if (n) $('#v-tope', f).value = num(n * 2); });
    $('[data-borrar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Borrar los valores desde el ${fechaTxt(base.desde)}?</h2>
      <p>Desde esa fecha volverán a valer los anteriores. Lo que ya está pagado no cambia.</p>${pie('Borrar')}`, async () => {
      await rpc('nom_eliminar_parametros', { p_desde: base.desde });
      await refrescar(); avisar('Valores borrados.', 'ok');
    }, true));
  };
  const eventosValores = () => {
    $('[data-nuevos-valores]').addEventListener('click', () => fichaValores(null));
    $('#historial').addEventListener('click', (ev) => { const b = ev.target.closest('[data-valores]'); if (b) fichaValores(valores.find((x) => x.desde === b.dataset.valores)); });
  };

  /* =========================================================
     QUINCENA: la lista de pagos del 15 y del 30
     ========================================================= */
  const METODOS = { Bancolombia: 'Bancolombia', Nequi: 'Nequi', Daviplata: 'Daviplata', Transferencia: 'Transferencia', Efectivo: 'Efectivo' };
  const MOVIL = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  let q = N.deFecha(Z.hoyStr()), datos = null, turnoQ = 0, qEstado = 'todos', qPuesto = '', leidoEn = 0;
  const colas = new Map(); // días que se están guardando, por persona

  const calc = (f) => N.calcular(f, datos.parametros);
  const estadoDe = (f) => N.estado(f, datos.pago, Z.hoyStr());
  const ids = (f) => ({ empleado_id: f.empleado_id, anio: q.anio, mes: q.mes, quincena: q.quincena });
  const filaDe = (id) => datos?.filas.find((f) => f.empleado_id === id);

  /* ---------- Cargar ---------- */
  const cargarQ = async () => {
    const mio = ++turnoQ, pedida = q;
    try {
      await Promise.all(colas.values()); // primero termina de guardar lo escrito
      const r = await rpc('nom_quincena', { p_anio: pedida.anio, p_mes: pedida.mes, p_quincena: pedida.quincena });
      if (mio !== turnoQ) return true; // ya se pidió otra quincena
      r.filas.forEach((f) => {
        if (f.pagado) ['nombre', 'cedula', 'puestos', 'tipo', 'nota'].forEach((k) => { if (k in f.snapshot) f[k] = f.snapshot[k]; });
        f.ok = { dias: f.dias, valor_diario: f.valor_diario, nota: f.nota };
      });
      datos = r; leidoEn = Date.now(); fallo(''); pintarQ();
      return true;
    } catch (e) {
      if (mio !== turnoQ) return false;
      fallo(textoError(e)); pintarQ();
      return false;
    }
  };
  const irAQuincena = (nueva) => { q = nueva; datos = null; pintarPeriodo(); pintarQ(); cargarQ(); };

  /* ---------- Pintar ---------- */
  const pintarPeriodo = () => {
    const hoy = N.deFecha(Z.hoyStr()), claves = new Set([N.clave(q)]);
    for (let i = -24; i <= 4; i++) claves.add(N.clave(N.mover(hoy, i)));
    $('#q-periodo').innerHTML = [...claves].sort().reverse().map((c) => {
      const x = N.deClave(c);
      return `<option value="${c}"${c === N.clave(q) ? ' selected' : ''}>${N.diaPago(x)} de ${N.MESES[x.mes - 1]} ${x.anio}${c === N.clave(hoy) ? ' · actual' : ''}</option>`;
    }).join('');
    $('#q-rango').textContent = `Trabajo del ${N.periodo(q)}`;
  };
  const enPuesto = (f) => !qPuesto || (f.puestos || []).includes(qPuesto);
  const pintarPuestos = () => {
    const hay = new Set(datos.filas.flatMap((f) => f.puestos || []));
    if (!hay.has(qPuesto)) qPuesto = '';
    $('#q-puesto').innerHTML = '<option value="">Todos los puestos</option>' + Object.entries(N.PUESTOS).filter(([p]) => hay.has(p))
      .map(([p, t]) => `<option value="${p}"${p === qPuesto ? ' selected' : ''}>${t}</option>`).join('');
  };
  const pintarKpisQ = () => {
    const t = { todos: [0, 0], pagado: [0, 0], pendiente: [0, 0], debe: [0, 0], aldia: [0, 0] };
    let sin = 0, cuantas = 0;
    (datos?.filas || []).filter(enPuesto).forEach((f) => {
      const c = calc(f), e = estadoDe(f), v = N.falta(f, c) ? 0 : c.neto;
      if (!f.pagado && !v) sin++;
      // Pendiente y se le debe: suma todo lo atrasado de la persona, no solo esta quincena
      const d = N.deudas(f, datos.pago), suma = d.reduce((s, x) => s + (x.pago === datos.pago ? v : Math.max(0, Number(x.neto))), 0);
      if (e === 'debe') cuantas += d.length;
      t.todos[0] += v; t.todos[1]++; t[e][0] += e === 'pagado' ? v : suma; t[e][1]++;
    });
    const tarjeta = (k, titulo, clase) => `<button type="button" class="kpi kpi--btn ${clase}" data-estado="${k}" aria-pressed="${qEstado === k}"><small>${titulo}</small><b>${datos ? plata(t[k][0]) : '–'}</b><em>${datos ? plural(t[k][1], 'persona', 'personas') : ''}${k === 'todos' && t.aldia[1] ? ` · ${t.aldia[1]} al día` : ''}${k === 'todos' && sin ? ` · ${sin} sin valor` : ''}${k === 'debe' && cuantas ? ` · ${plural(cuantas, 'quincena', 'quincenas')}` : ''}</em></button>`;
    $('#q-kpis').innerHTML = tarjeta('todos', 'Total quincena', 'kpi--os') + tarjeta('pagado', 'Pagado', 'kpi--pagado') + tarjeta('pendiente', 'Pendiente', 'kpi--pendiente') + tarjeta('debe', 'Se le debe', 'kpi--debe');
  };

  const BADGE = { pagado: 'ok', aldia: 'ok', pendiente: 'co', debe: 'mal' };
  const celda = {
    transporte: (f, c) => (c.transporte ? `<b>${plata(c.transporte)}</b>` : `<span class="q-no">${!f.pagado && f.auxilio ? (f.tipo !== 'fijo' && !c.dias ? '–' : 'Pasa el tope') : 'No aplica'}</span>`),
    descuentos: (f, c) => {
      if (f.tipo === 'por_turno') { // solo el ajuste a mano
        const v = c.ajuste ? `<b>${c.ajuste > 0 ? '+ ' : '- '}${plata(Math.abs(c.ajuste))}</b>${c.nota ? `<small>${esc(c.nota)}</small>` : ''}` : `<span class="q-no">${f.pagado ? 'Sin ajuste' : ''}</span>`;
        return v + (f.pagado ? '' : `<button type="button" class="enlace" data-q="ajuste">${c.ajuste ? 'Cambiar ajuste' : 'Agregar ajuste'}</button>${Number(f.saldo_prestamo) > 0 ? `<small>Debe un préstamo de ${plata(f.saldo_prestamo)}: no se descuenta solo, póngalo como ajuste</small>` : ''}`);
      }
      const d = [c.salud > 0 && `Salud ${N.pct(c.salud_pct)}`, c.pension > 0 && `Pensión ${N.pct(c.pension_pct)}`, c.prestamo > 0 && `Préstamo ${plata(c.prestamo)}`].filter(Boolean);
      return c.descuentos ? `<b>${plata(c.descuentos)}</b><small>${d.join(' · ')}</small>` : '<span class="q-no">Sin descuentos</span>';
    },
    neto: (f, c) => {
      const x = N.falta(f, c);
      return !x ? `<b class="q-neto">${plata(c.neto)}</b>${c.bono > 0 ? `<small>incluye bono ${plata(c.bono)}</small>` : ''}` : x === 'Asignar valor diario' ? `<button type="button" class="badge badge--mal q-falta" data-q="valor">${x}</button>`
        : x === N.SIN_REPORTE ? '<span class="q-no">Sin reporte</span>' : x === 'Falta el sueldo' || x === 'Falta el valor del turno' ? `<button type="button" class="badge badge--mal q-falta" data-q="editar">${x}</button>` : `<span class="badge badge--co">${x}</span>`;
    },
  };
  const boton = (accion, icono, t) => `<button type="button" class="q-ic" data-q="${accion}" aria-label="${t}" title="${t}">${ic(icono)}</button>`;
  // Por turno: '12 turnos (D: 2, N: 3…) × $ 80.000 = $ 960.000' y las fechas al abrirlo
  const celdaTurnos = (f, c) => {
    if (!f.pagado && !f.reporte) return `<span class="badge badge--co q-aviso">${N.SIN_REPORTE}</span>`;
    const dia = (d) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`, otros = c.lista.filter((x) => x.tipo === 'no_pagable');
    return `<b>${plata(c.subtotal)}</b><small>${N.cuentaTurnos(c)} = ${plata(c.subtotal)}</small>
      ${!f.pagado && f.reporte.cambio ? '<span class="badge badge--co q-aviso">El horario cambió después de enviarlo: actualice el reporte en Parqueadero → Horarios</span>' : ''}
      ${c.lista.length ? `<details class="q-turnos"><summary>Ver fechas</summary><ul>${c.lista.map((x) => `<li${x.tipo === 'no_pagable' ? ' class="no"' : ''}>${dia(x.fecha)} <b>${esc(x.codigo)}</b></li>`).join('')}</ul>${otros.length ? '<small>En gris: falta (F), descanso (L), vacaciones (V), permiso (P) u otro turno. No se pagan.</small>' : ''}</details>` : ''}`;
  };
  const celdaSueldo = (f, c) => {
    if (f.tipo === 'por_turno') return celdaTurnos(f, c);
    if (f.tipo === 'fijo') return c.subtotal ? `<b>${plata(c.subtotal)}</b>${!f.pagado && f.es_minimo ? '<small>salario mínimo</small>' : ''}` : '<span class="q-no">Sin sueldo</span>';
    if (f.pagado) return `<b>${plata(c.subtotal)}</b><small>${N.nDias(c.dias)} × ${plata(c.valor_diario)}</small>${f.nota ? `<small>${esc(f.nota)}</small>` : ''}`;
    const n = esc(f.nombre);
    return `<div class="q-dias"><label>Días<input class="campo" data-k="dias" inputmode="decimal" maxlength="5" value="${f.dias ? String(f.dias).replace('.', ',') : ''}" placeholder="0" aria-label="Días trabajados de ${n}"></label><i>×</i>
      <label>Valor diario<input class="campo" data-k="valor_diario" data-plata inputmode="numeric" value="${c.valor_diario ? num(c.valor_diario) : ''}" placeholder="$" aria-label="Valor diario de ${n}"></label></div>
      <small>= <span data-c="sub">${plata(c.subtotal)}</span></small>
      <input class="campo q-nota" data-k="nota" maxlength="120" value="${esc(f.nota)}" placeholder="Nota (opcional): qué días" aria-label="Nota de ${n}">`;
  };
  const filaQ = (f) => {
    const c = calc(f), e = estadoDe(f);
    return `<tr data-id="${esc(f.empleado_id)}" class="es-${e}">
      <td class="q-nom"><b>${esc(f.nombre)}</b><span class="faltas"><span class="badge">${esc(N.puesto(f))}</span>${f.tipo !== 'fijo' ? `<span class="badge">${f.tipo === 'por_turno' ? 'Por turno' : 'Por días'}</span>` : ''}${!f.pagado && f.tipo === 'fijo' && f.periodo === 'mensual' ? '<span class="badge badge--co">Ficha: pago mensual</span>' : ''}</span>
        ${!f.pagado && f.tipo !== 'por_turno' && Number(f.bono) > 0 && !f.bono_junto ? `<small>Bono de ${plata(f.bono)} al mes: se paga por separado</small>` : ''}</td>
      <td data-l="Sueldo quincenal">${celdaSueldo(f, c)}</td>
      <td data-l="Transporte" data-c="transporte">${celda.transporte(f, c)}</td>
      <td data-l="Descuentos" data-c="descuentos">${celda.descuentos(f, c)}</td>
      <td data-l="Neto a pagar" data-c="neto">${celda.neto(f, c)}</td>
      <td data-l="Fecha de pago"><b>${N.fechaCorta(datos.pago)}</b><small class="q-plazo">${N.plazo(f, datos.pago, Z.hoyStr())}</small></td>
      <td data-l="Estado"><span class="badge badge--${BADGE[e]}">${N.textoEstado(f, datos.pago, Z.hoyStr())}</span>${N.deudas(f, datos.pago).filter((x) => x.pago < datos.pago).map((x) => `<button type="button" class="enlace q-ir" data-q="ir" data-clave="${N.clave(x)}">Falta la del ${N.fechaCorta(x.pago)}</button>`).join('')}</td>
      <td class="q-acc"><div>${f.pagado ? '<button type="button" class="btn btn--claro btn--chico" data-q="certificado">Certificado</button>'
        : `<button type="button" class="btn btn--rojo btn--chico" data-q="pagar"${N.falta(f, c) ? ` disabled title="${N.falta(f, c)}"` : ''}>Pagar</button>`}
        ${boton('correo', 'correo', 'Enviar por correo')}${boton('whatsapp', 'whatsapp', 'Enviar por WhatsApp')}${boton('editar', 'editar', 'Editar la ficha')}</div></td></tr>`;
  };
  const pintarQ = () => {
    if (!yo || vista !== 'quincenas') return;
    if (datos) pintarPuestos();
    pintarKpisQ();
    const b = sinTildes($('#q-buscar').value.trim());
    const ls = (datos?.filas || []).filter((f) => enPuesto(f) && (qEstado === 'todos' || estadoDe(f) === qEstado) && (!b || sinTildes(f.nombre).includes(b)));
    $('#q-lista').innerHTML = !datos ? `<p class="vacio">${$('#falla').hidden ? 'Cargando…' : 'No se pudo cargar la quincena.'}</p>`
      : !ls.length ? `<p class="vacio">${datos.filas.length ? 'Nadie coincide con el filtro.' : 'No hay empleados activos. Se agregan en Usuarios.'}</p>`
        : `<table class="q-tabla"><thead><tr><th>Nombre</th><th>Sueldo quincenal</th><th>Transporte</th><th>Descuentos</th><th>Neto a pagar</th><th>Fecha de pago</th><th>Estado</th><th><span class="oculto">Acciones</span></th></tr></thead><tbody>${ls.map(filaQ).join('')}</tbody></table>`;
  };
  const trDe = (f) => $(`#q-lista tr[data-id="${f.empleado_id}"]`);
  const repintarFila = (f) => { const tr = trDe(f); if (tr) tr.outerHTML = filaQ(f); pintarKpisQ(); };
  // Mientras se escribe solo cambian los resultados: la casilla no pierde el cursor
  const recalcular = (f) => {
    const tr = trDe(f), c = calc(f), x = N.falta(f, c);
    ['transporte', 'descuentos', 'neto'].forEach((k) => { $(`[data-c="${k}"]`, tr).innerHTML = celda[k](f, c); });
    $('[data-c="sub"]', tr).textContent = plata(c.subtotal);
    const b = $('[data-q="pagar"]', tr); b.disabled = !!x; b.title = x;
    pintarKpisQ();
  };

  /* ---------- Días, valor diario y nota ---------- */
  const escribir = (ev) => {
    const i = ev.target.closest('[data-k]'); if (!i) return;
    const f = filaDe(i.closest('tr').dataset.id), k = i.dataset.k;
    if (k === 'dias') {
      i.value = i.value.replace(/[^\d.,]/g, '').replace('.', ',').replace(/(,\d{0,2}).*$/, '$1').replace(/^(\d{2})\d+/, '$1');
      f.dias = Number(i.value.replace(',', '.')) || 0;
    } else if (k === 'valor_diario') f.valor_diario = Number(soloNum(i.value)) || null;
    else f.nota = i.value;
    if (k !== 'nota') recalcular(f);
  };
  const guardarDias = (f) => {
    const id = f.empleado_id, nuevo = { dias: f.dias || 0, valor_diario: f.valor_diario, nota: f.nota.trim() };
    if (nuevo.dias > N.maxDias(q)) {
      avisar(`Esta quincena tiene ${N.maxDias(q)} días.`, 'mal');
      f.dias = f.ok.dias; repintarFila(f); return;
    }
    const p = { ...ids(f), dias: String(nuevo.dias), valor_diario: nuevo.valor_diario ? String(nuevo.valor_diario) : '', nota: nuevo.nota };
    const t = (colas.get(id) || Promise.resolve()).then(() => rpc('nom_guardar_dias', { p })).then(
      () => { f.ok = nuevo; return true; },
      (e) => {
        avisar(textoError(e), 'mal');
        if (colas.get(id) === t) { Object.assign(f, f.ok); if (filaDe(id) === f) repintarFila(f); }
        return false;
      }).finally(() => { if (colas.get(id) === t) colas.delete(id); });
    colas.set(id, t);
  };

  /* ---------- Marcar pagado ---------- */
  const resumen = (f, c, titulo) => `<table class="q-resumen"><tbody>${N.renglones(c, f.tipo).map(([t, v, menos]) => `<tr><td>${esc(t)}</td><td>${menos ? '- ' : ''}${plata(v)}</td></tr>`).join('')}</tbody><tfoot><tr><td>${titulo}</td><td>${plata(c.neto)}</td></tr></tfoot></table>`;
  // Por turno: lo único que se puede sumar o descontar, siempre con su nota
  const ajustar = (f) => {
    const a = Number(f.ajuste) || 0;
    abrir(`<h2 id="dlg-t">Ajuste de ${esc(f.nombre)}</h2><p>Quincena del ${N.periodo(q)}</p>
      <div class="g2"><div><label for="j-tipo">Qué es</label><select id="j-tipo" class="campo">${opciones({ menos: 'Descuento', mas: 'Pago adicional' }, a > 0 ? 'mas' : 'menos')}</select></div>
        ${campo('j-valor', 'Valor <small class="opc">(vacío = sin ajuste)</small>', a ? num(Math.abs(a)) : '', 'inputmode="numeric" data-plata placeholder="$"')}</div>
      ${campo('j-nota', 'Nota', f.nota, 'maxlength="120" placeholder="Anticipo, uniforme…"')}
      ${pie('Guardar')}`, async (d) => {
      const n = Number(soloNum($('#j-valor', d).value)) || 0, nota = $('#j-nota', d).value.trim(), ajuste = $('#j-tipo', d).value === 'mas' ? n : -n || 0;
      if (n && !nota) throw new Error('FALTA_NOTA');
      const p = ids(f);
      await rpc('nom_guardar_ajuste', { p: { ...p, ajuste: String(ajuste), nota } });
      const ahora = p.anio === q.anio && p.mes === q.mes && p.quincena === q.quincena && filaDe(f.empleado_id);
      if (ahora) { Object.assign(ahora, { ajuste, nota }); repintarFila(ahora); }
      avisar('Ajuste guardado.', 'ok');
    });
  };
  const pagar = (f) => {
    const plano = f.tipo === 'por_turno', prueba = { ...f, con_bono: !plano && !!f.bono_junto && Number(f.bono) > 0 }, hoy = Z.hoyStr(), antes = N.deudas(f, datos.pago).filter((x) => x.pago < datos.pago);
    const { f: g } = abrir(`<h2 id="dlg-t">Pagar a ${esc(f.nombre)}</h2>
      <p>Quincena del ${N.periodo(q)}</p>
      ${antes.length ? `<div class="alerta">Todavía falta pagarle la del ${antes.map((x) => N.fechaCorta(x.pago)).join(' y la del ')}. Aquí va a pagar la del ${N.fechaCorta(datos.pago)}.</div>` : ''}
      <div data-resumen>${resumen(f, calc(f), 'Neto a pagar')}</div>
      <div class="g2">
        ${campo('p-fecha', 'Fecha en que se pagó', hoy, `type="date" max="${hoy}"`)}
        <div><label for="p-metodo">Método de pago</label><select id="p-metodo" class="campo">${opciones(METODOS, f.medio_pago || 'Efectivo')}</select></div>
      </div>
      ${plano ? (f.reporte?.cambio ? '<div class="alerta">El horario cambió después de enviar este reporte. Si paga ahora, se paga lo reportado y esos días quedan cerrados.</div>' : '') : campo('p-prestamo', 'Préstamo o anticipo a descontar <small class="opc">(si tiene)</small>', f.prestamo ? num(f.prestamo) : '', 'inputmode="numeric" data-plata placeholder="$"')}
      ${!plano && Number(f.bono) > 0 ? `<label class="marca"><input type="checkbox" id="p-bono"${f.bono_junto ? ' checked' : ''}><span>Pagar el bono junto con esta quincena (${plata(Number(f.bono) / 2)})</span></label>` : ''}
      <p>Márquelo cuando el dinero ya esté entregado: después estos valores quedan fijos${plano ? ' y los días de esta quincena ya no se cambian en Horarios' : ''}.</p>
      ${pie('Marcar pagado')}`, async (d) => {
      const c = calc(prueba), x = N.falta(prueba, c), quincena = q;
      if (x) throw new Error('NETO_NO_VALIDO');
      const permiso = C.carpeta.estado() === 'autorizar' ? C.carpeta.autorizar() : null; // el navegador lo exige pegado al toque
      if (permiso) await permiso;
      if (colas.has(f.empleado_id) && !(await colas.get(f.empleado_id))) throw new Error('VALORES_CAMBIARON');
      let r;
      try {
        r = await rpc('nom_marcar_pagado', { p: { ...ids(f), prestamo: String(prueba.prestamo || 0), con_bono: prueba.con_bono, neto: String(c.neto), fecha_pago: $('#p-fecha', d).value, metodo_pago: $('#p-metodo', d).value } });
      } catch (e) { if (/VALORES_CAMBIARON|YA_PAGADO|timeout/.test(String(e?.message))) cargarQ(); throw e; }
      Object.assign(f, r);
      if (N.clave(quincena) === N.clave(q) && filaDe(f.empleado_id)) { Object.assign(filaDe(f.empleado_id), r); pintarQ(); }
      avisar('Pago guardado.', 'ok');
      certificado(f, quincena, true);
      return false; // la ventana sigue abierta, ahora con el comprobante
    });
    const cambiar = (k, v) => { prueba[k] = v; $('[data-resumen]', g).innerHTML = resumen(prueba, calc(prueba), 'Neto a pagar'); };
    $('#p-prestamo', g)?.addEventListener('input', (ev) => cambiar('prestamo', Number(soloNum(ev.target.value)) || 0));
    $('#p-bono', g)?.addEventListener('change', (ev) => cambiar('con_bono', ev.target.checked));
  };

  /* ---------- Comprobante en PDF ---------- */
  const fotos = new Map(); // foto de la transferencia por pago: solo en esta visita, no se sube a ninguna parte
  const claveDe = (f, qq) => `${f.empleado_id} ${N.clave(qq)}`;
  const pdfs = new Map(), guardados = new WeakMap(); // un pago hecho no cambia: su PDF sirve toda la visita
  const pdfDe = (f, qq) => {
    const k = claveDe(f, qq);
    if (!pdfs.has(k)) {
      const igual = (x) => N.archivo(x.nombre, qq).toLowerCase(), repetido = (datos?.filas || []).some((x) => x.empleado_id !== f.empleado_id && igual(x) === igual(f));
      const t = C.pdf(f, qq, N.archivo(f.snapshot.nombre, qq, repetido ? f.cedula : ''), fotos.get(k), window.Firma?.mia());
      pdfs.set(k, t); t.catch(() => { if (pdfs.get(k) === t) pdfs.delete(k); });
    }
    return pdfs.get(k);
  };
  // Guarda una sola vez por visita; `otra` obliga a guardarlo de nuevo
  const guardarPdf = async (file, qq, otra = false) => {
    if (C.carpeta.estado() === 'autorizar') await C.carpeta.autorizar();
    pintarCarpeta();
    if (!otra && guardados.has(file)) return guardados.get(file);
    const r = await C.guardar(file, N.carpetaMes(qq));
    guardados.set(file, r.texto); pintarCarpeta();
    return r.texto;
  };
  // Enlace para que el trabajador abra su certificado con la cédula (comprobante.html)
  const enlaceDe = async (f, qq) => {
    const t = await rpc('nom_enlace_certificado', { p: { empleado_id: f.empleado_id, anio: qq.anio, mes: qq.mes, quincena: qq.quincena } });
    return new URL(`comprobante.html#${t}`, location.href.replace(/^http:(?=\/\/(www\.)?servisol\.)/, 'https:')).href;
  };
  const SIN_PDF = 'No se pudo preparar el PDF. Revise la conexión y vuelva a abrir esta ventana.';
  const certificado = (f, qq = q, recien = false) => {
    let file = null;
    const { f: g, vigente } = abrir(`<h2 id="dlg-t">Certificado de pago</h2>
      <p>${esc(f.nombre)} · ${N.periodo(qq)}\nPagado el ${N.fechaCorta(f.fecha_pago)} · ${esc(f.metodo_pago)}</p>
      ${resumen(f, f.snapshot, 'NETO PAGADO')}
      <p class="alerta alerta--info" role="status" data-est>Preparando el PDF…</p>
      <div class="q-opc">
        <button type="button" class="btn btn--rojo" data-x="guardar" disabled>${C.carpeta.estado() === 'ninguna' ? 'Descargar certificado' : 'Guardar certificado'}</button>
        <button type="button" class="btn btn--claro" data-x="imprimir" disabled>Imprimir</button>
        <button type="button" class="btn btn--claro" data-x="correo">Enviar por correo</button>
        <button type="button" class="btn btn--claro" data-x="whatsapp">Enviar por WhatsApp</button>
      </div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`);
    const est = (t) => { if (vigente()) $('[data-est]', g).textContent = t; else avisar(t); };
    pdfDe(f, qq).then(async (x) => {
      file = x; $$('[data-x]', g).forEach((b) => { b.disabled = false; });
      if (recien && C.carpeta.estado() === 'lista') est(await guardarPdf(x, qq));
      else if (vigente()) est(guardados.get(x) || `Listo: ${x.name}`);
    }).catch((e) => { console.warn('[Nómina] PDF', e); if (vigente()) est(SIN_PDF); });
    g.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'correo' || b.dataset.x === 'whatsapp') return enviar(f, b.dataset.x, qq);
      if (b.dataset.x === 'guardar') est(await guardarPdf(file, qq, true));
      else C.imprimir(file);
    });
  };

  /* ---------- Correo y WhatsApp ----------
     Pagado: va con el PDF. Sin pagar: solo el mensaje con el estado y la fecha. */
  const copiar = async (t) => {
    try { await navigator.clipboard.writeText(t); avisar('Copiado.', 'ok'); } catch { avisar('No se pudo copiar: selecciónelo y cópielo a mano.', 'mal'); }
  };
  const enviar = (f, via, qq = q) => {
    const correo = via === 'correo', app = correo ? (MOVIL ? 'el correo' : 'Gmail') : 'WhatsApp', c = f.pagado ? f.snapshot : calc(f);
    let file = null;
    const { f: g, vigente } = abrir(`<h2 id="dlg-t">${f.pagado ? 'Enviar certificado' : 'Enviar recordatorio'} por ${correo ? 'correo' : 'WhatsApp'}</h2>
      <p>${esc(f.nombre)}</p>
      ${correo ? campo('m-para', 'Correo del trabajador', f.correo, 'type="email" inputmode="email" maxlength="120" placeholder="nombre@correo.com"')
        : campo('m-para', 'Celular del trabajador', f.telefono, 'type="tel" inputmode="tel" maxlength="20" placeholder="300 000 0000"')}
      <label for="m-texto">Mensaje</label><textarea id="m-texto" class="campo" rows="10">${esc(N.mensaje(f, c, qq, Z.hoyStr()))}</textarea>
      ${f.pagado && f.metodo_pago !== 'Efectivo' ? `<div class="q-foto"><label class="btn btn--claro btn--chico" for="m-foto">Anexar foto de la transferencia</label>
        <input type="file" id="m-foto" class="oculto" accept="image/*"><button type="button" class="enlace" data-x="sinfoto" hidden>Quitar foto</button></div>` : ''}
      <p class="alerta alerta--info" role="status" data-est>${f.pagado ? 'Preparando el certificado…' : 'Solo se envía el mensaje: el certificado sale cuando el pago esté hecho.'}</p>
      <button type="button" class="btn btn--rojo btn--bloque" data-x="enviar"${f.pagado ? ' disabled' : ''}>Abrir ${app}</button>
      <div class="q-cortos">${correo ? '<button type="button" class="enlace" data-x="copiar">Copiar correo</button>' : ''}${f.pagado && !MOVIL ? '<button type="button" class="enlace" data-x="compartir" hidden>Compartir el PDF</button>' : ''}${f.pagado ? `<a class="enlace" data-x="abrir" target="_blank" rel="noopener" href="#">Abrir ${app}</a>` : ''}</div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`);
    const para = $('#m-para', g), texto = $('#m-texto', g), principal = $('[data-x="enviar"]', g);
    const est = (t) => { if (vigente()) $('[data-est]', g).textContent = t; else avisar(t); };
    const url = () => {
      const e = encodeURIComponent, t = e(texto.value), a = e(N.asunto(f, qq)), d = para.value.trim();
      if (!correo) return `https://wa.me/${N.telefono(d)}?text=${t}`;
      return MOVIL ? `mailto:${e(d)}?subject=${a}&body=${t}` : `https://mail.google.com/mail/?view=cm&fs=1&to=${e(d)}&su=${a}&body=${t}`;
    };
    const valido = () => {
      const d = para.value.trim(), ok = correo ? N.correoValido(d) : N.telefono(d).length >= 11;
      if (!ok) { est(correo ? 'Escriba un correo válido.' : 'Escriba un celular de 10 números.'); para.focus(); }
      return ok;
    };
    const puede = () => !!file && !!navigator.canShare?.({ files: [file] }), comparte = () => MOVIL && puede();
    const compartir = async () => {
      if (correo && para.value.trim()) navigator.clipboard?.writeText(para.value.trim()).catch(() => {});
      try { await navigator.share({ files: [file], title: N.asunto(f, qq), text: texto.value }); }
      catch (e) { if (e?.name !== 'AbortError') est('No se pudo compartir. Use el certificado para descargarlo.'); }
    };
    // El certificado va en el mensaje como enlace: ni Gmail ni WhatsApp dejan que una página adjunte el archivo sola
    let conEnlace = false, turno = 0;
    const enlace = !f.pagado ? null : enlaceDe(f, qq).then((u) => {
      conEnlace = true;
      if (texto.value.includes(N.ADJUNTO)) texto.value = texto.value.replace(N.ADJUNTO, () => N.textoEnlace(u));
      else texto.value = `${texto.value.trimEnd()}\n\n${N.textoEnlace(u)}`;
    }).catch((e) => console.warn('[Nómina] enlace', e));
    // Qué falta hacer después de abrir Gmail o WhatsApp
    const queda = () => (!conEnlace ? `No se pudo crear el enlace: adjunte el PDF en ${app}.` : fotos.has(claveDe(f, qq)) ? `El certificado va en el mensaje. La foto no: para enviarla, adjunte el PDF en ${app}.` : 'El certificado ya va en el mensaje: no tiene que adjuntar nada.');
    const alistar = () => {
      const mio = ++turno, foto = fotos.has(claveDe(f, qq));
      file = null; principal.disabled = true;
      if ($('#m-foto', g)) { $('[data-x="sinfoto"]', g).hidden = !foto; $('[for="m-foto"]', g).textContent = foto ? 'Cambiar foto' : 'Anexar foto de la transferencia'; }
      Promise.all([pdfDe(f, qq), enlace]).then(([x]) => {
        if (mio !== turno) return;
        file = x; principal.disabled = false;
        if (!vigente()) return;
        if (comparte()) principal.textContent = 'Compartir el PDF';
        if ($('[data-x="compartir"]', g)) $('[data-x="compartir"]', g).hidden = !puede();
        est((foto ? 'Foto anexada: va en la segunda hoja del PDF. ' : '') + (comparte() ? (correo ? 'El correo queda copiado: elija su app de correo y péguelo en "Para".' : 'Elija WhatsApp y el contacto.') : queda()));
      }).catch((e) => { console.warn('[Nómina] PDF', e); if (mio === turno && vigente()) est(SIN_PDF); });
    };
    const ponerFoto = (foto) => { const k = claveDe(f, qq); if (foto) fotos.set(k, foto); else fotos.delete(k); pdfs.delete(k); alistar(); };
    if (f.pagado) alistar();
    $('#m-foto', g)?.addEventListener('change', async (ev) => {
      const i = ev.target, archivo = i.files[0]; if (!archivo) return;
      est('Preparando la foto…'); principal.disabled = true;
      try { ponerFoto(await C.leerFoto(archivo)); }
      catch (e) { console.warn('[Nómina] foto', e); principal.disabled = !file; est('No se pudo leer esa foto. Use una imagen JPG o PNG, o una captura de pantalla.'); }
      i.value = '';
    });
    g.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-x]'); if (!b) return;
      const x = b.dataset.x;
      if (x === 'sinfoto') return ponerFoto(null);
      if (x === 'copiar') { if (valido()) copiar(para.value.trim()); return; }
      if (x === 'abrir') { if (valido()) b.href = url(); else ev.preventDefault(); return; }
      if (x === 'compartir' || comparte()) return compartir();
      if (!valido()) return;
      if (file && C.carpeta.estado() === 'autorizar') await C.carpeta.autorizar();
      const w = window.open(url(), '_blank'); // antes de guardar: si no, el navegador la bloquea
      if (w) try { w.opener = null; } catch {}
      const bloqueada = w || MOVIL ? '' : ` El navegador bloqueó la ventana: toque "Abrir ${app}".`;
      if (!file) return est(bloqueada.trim() || `Se abrió ${app} con el mensaje.`);
      try { est(`${queda()} ${await guardarPdf(file, qq)}.${bloqueada}`); } catch (e) { console.warn('[Nómina]', e); est('No se pudo guardar el PDF. Intente de nuevo.'); }
    });
  };

  /* ---------- Carpeta "Comprobantes" ---------- */
  const pintarCarpeta = () => {
    const b = $('#q-carpeta'), e = C.carpeta.estado();
    b.hidden = !C.carpeta.disponible || MOVIL; b.dataset.e = e;
    b.title = e === 'lista' ? `Vinculada: ${C.carpeta.nombre()}` : e === 'autorizar' ? 'Tóquela para escoger la carpeta o seguir con la de antes' : 'Elegir en qué carpeta se guardan los certificados';
    $('span', b).textContent = 'Carpeta Comprobantes';
  };
  const elegirCarpeta = async () => {
    try { await C.carpeta.elegir(); avisar(`Carpeta vinculada: ${C.carpeta.nombre()}`, 'ok'); $('#dlg').close(); }
    catch (e) { if (e?.name !== 'AbortError') { console.warn('[Nómina] carpeta', e); avisar('No se pudo vincular esa carpeta. Elija otra.', 'mal'); } }
    pintarCarpeta();
  };
  const tocarCarpeta = async () => {
    const e = C.carpeta.estado();
    if (e === 'ninguna') return elegirCarpeta(); // abre la ventana de Windows para que la persona la escoja
    // Si ya había una, nunca se reusa sola: se pregunta
    const { f: g } = abrir(`<h2 id="dlg-t">Carpeta de certificados</h2>
      <p>${e === 'lista' ? 'Vinculada' : 'Guardada de antes, sin autorizar'}: <b>${esc(C.carpeta.nombre())}</b>\nLos certificados se guardan por mes: ${esc(C.carpeta.nombre())}/${N.carpetaMes(q)}/</p>
      <div class="q-opc"><button type="button" class="btn btn--rojo" data-x="otra">Escoger otra carpeta</button>${e === 'autorizar' ? `<button type="button" class="btn btn--claro" data-x="usar">Seguir usando ${esc(C.carpeta.nombre())}</button>` : ''}<button type="button" class="btn btn--claro" data-x="quitar">Desvincular</button></div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, null, true);
    g.addEventListener('click', async (ev) => {
      const x = ev.target.closest('[data-x]')?.dataset.x;
      if (x === 'otra') elegirCarpeta();
      if (x === 'usar') { const ok = await C.carpeta.autorizar(); pintarCarpeta(); $('#dlg').close(); avisar(ok ? 'Carpeta autorizada.' : 'No se dio el permiso. Escoja otra carpeta.', ok ? 'ok' : 'mal'); }
      if (x === 'quitar') { await C.carpeta.quitar(); pintarCarpeta(); $('#dlg').close(); avisar('Carpeta desvinculada. Sus archivos siguen ahí.'); }
    });
  };

  /* ---------- Préstamos y anticipos ---------- */
  const prestamosDlg = () => {
    if (!datos) return;
    abrir(`<h2 id="dlg-t">Préstamos y anticipos</h2>
      <p>La cuota se descuenta sola en cada quincena que se pague, hasta terminar.</p>
      <div class="g2">
        <div><label for="pr-emp">Empleado</label><select id="pr-emp" class="campo">${datos.filas.filter((x) => x.tipo !== 'por_turno').map((x) => `<option value="${esc(x.empleado_id)}">${esc(x.nombre)}</option>`).join('')}</select></div>
        ${campo('pr-concepto', 'Concepto', '', 'maxlength="120" placeholder="Préstamo, anticipo…"')}
      </div>
      <div class="g2">
        ${campo('pr-monto', 'Monto total', '', 'inputmode="numeric" data-plata placeholder="$"')}
        ${campo('pr-cuota', 'Valor de la cuota', '', 'inputmode="numeric" data-plata placeholder="$"')}
      </div>
      ${campo('pr-cuotas', 'Número de cuotas', '', 'inputmode="numeric" maxlength="3" data-solo-num')}
      ${pie('Agregar préstamo')}`, async (g) => {
      await rpc('nom_guardar_prestamo', { p: {
        empleado_id: $('#pr-emp', g).value, concepto: $('#pr-concepto', g).value.trim(),
        monto_total: soloNum($('#pr-monto', g).value), valor_cuota: soloNum($('#pr-cuota', g).value),
        cuotas_totales: soloNum($('#pr-cuotas', g).value) } });
      await cargarQ(); avisar('Préstamo agregado.', 'ok');
    });
  };

  /* ---------- Excel de la quincena ----------
     Sale toda la quincena (sin los filtros de la pantalla). En Chrome y Edge de computador
     la persona elige la carpeta y el nombre; si no se puede, queda en Descargas. */
  const MODAL = { fijo: 'Fijo', diario: 'Por días', proyecto: 'Por días', por_turno: 'Por turno' };
  const excelQ = async () => {
    if (!datos) return avisar('Espere a que cargue la quincena.', 'mal');
    const X = window.ParqExcel; if (!X) return avisar('No se pudo preparar el Excel.', 'mal');
    const tot = { sub: 0, tr: 0, bono: 0, aj: 0, salud: 0, pen: 0, pres: 0, desc: 0, neto: 0 };
    const filas = datos.filas.map((f) => {
      const c = calc(f), x = N.falta(f, c), aj = Number(c.ajuste) || 0;
      const detalle = f.tipo === 'por_turno' ? ((f.pagado || f.reporte) ? N.cuentaTurnos(c) : '')
        : f.tipo === 'fijo' ? (f.es_minimo ? 'Salario mínimo' : 'Sueldo fijo') : `${N.nDias(c.dias)} × ${plata(c.valor_diario)}`;
      const v = (n) => (x ? null : Number(n) || 0);
      if (!x) { tot.sub += v(c.subtotal); tot.tr += v(c.transporte); tot.bono += v(c.bono); tot.aj += aj; tot.salud += v(c.salud); tot.pen += v(c.pension); tot.pres += v(c.prestamo); tot.desc += v(c.descuentos); tot.neto += v(c.neto); }
      return [f.nombre, f.cedula || '', N.puesto(f), MODAL[f.tipo] || f.tipo, detalle, v(c.subtotal), v(c.transporte), v(c.bono), x ? null : aj,
        v(c.salud), v(c.pension), v(c.prestamo), v(c.descuentos), v(c.neto), x || N.textoEstado(f, datos.pago, Z.hoyStr()),
        f.medio_pago || '', f.numero_cuenta || '', f.pagado ? f.fecha_pago : '', f.pagado ? (f.metodo_pago || '') : '', f.tipo === 'por_turno' ? (c.nota || '') : (f.nota || '')];
    });
    filas.push(['TOTAL', '', '', '', plural(filas.length, 'persona', 'personas'), tot.sub, tot.tr, tot.bono, tot.aj, tot.salud, tot.pen, tot.pres, tot.desc, tot.neto]);
    const p = (t, ancho = 13) => ({ t, tipo: 'plata', ancho });
    const titulo = `Nómina · pago del ${N.diaPago(q)} de ${N.MESES[q.mes - 1]} de ${q.anio} · trabajo del ${N.periodo(q)}`;
    const libro = X.libro([{ nombre: 'Quincena', titulo, filtro: true, columnas: [
      { t: 'Nombre', ancho: 30 }, { t: 'Cédula', ancho: 13 }, { t: 'Puesto', ancho: 18 }, { t: 'Modalidad', ancho: 11 }, { t: 'Días o turnos', ancho: 30 },
      p('Sueldo quincenal', 16), p('Transporte'), p('Bono'), p('Ajuste'), p('Salud'), p('Pensión'), p('Préstamo'), p('Total descuentos', 16), p('Neto a pagar', 15),
      { t: 'Estado', ancho: 22 }, { t: 'Medio de pago', ancho: 14 }, { t: 'Número de cuenta', ancho: 18 }, { t: 'Fecha en que se pagó', tipo: 'fecha', ancho: 14 }, { t: 'Pagado con', ancho: 13 }, { t: 'Nota', ancho: 30 },
    ], filas }]);
    const nombre = `Nomina ${N.diaPago(q)} ${N.MESES[q.mes - 1]} ${q.anio}.xlsx`;
    const blob = new Blob([libro], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    if (typeof window.showSaveFilePicker === 'function' && !MOVIL) {
      try {
        const h = await window.showSaveFilePicker({ id: 'nomina-excel', startIn: 'documents', suggestedName: nombre,
          types: [{ description: 'Libro de Excel', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] });
        const w = await h.createWritable();
        try { await w.write(blob); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
        return avisar(`Excel guardado: ${h.name}`, 'ok');
      } catch (e) {
        if (e?.name === 'AbortError') return; // cerró la ventana sin guardar
        console.warn('[Nómina] excel', e);
        avisar('No se pudo guardar ahí (¿está abierto ese Excel?). Quedó en Descargas.', 'mal');
      }
    }
    const a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = nombre; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
    if (!(typeof window.showSaveFilePicker === 'function' && !MOVIL)) avisar('Excel descargado.', 'ok');
  };

  const eventosQ = () => {
    pintarPeriodo();
    C.carpeta.iniciar().then(pintarCarpeta);
    $('#q-periodo').addEventListener('change', (ev) => irAQuincena(N.deClave(ev.target.value)));
    $('#q-antes').addEventListener('click', () => irAQuincena(N.mover(q, -1)));
    $('#q-despues').addEventListener('click', () => irAQuincena(N.mover(q, 1)));
    $('#q-carpeta').addEventListener('click', tocarCarpeta);
    $('#q-prestamos').addEventListener('click', prestamosDlg);
    $('#q-excel').addEventListener('click', excelQ);
    $('#q-buscar').addEventListener('input', pintarQ);
    $('#q-puesto').addEventListener('change', (ev) => { qPuesto = ev.target.value; pintarQ(); });
    $('#q-kpis').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-estado]'); if (!b) return;
      qEstado = qEstado === b.dataset.estado ? 'todos' : b.dataset.estado; pintarQ();
      $(`#q-kpis [data-estado="${b.dataset.estado}"]`).focus();
    });
    const l = $('#q-lista');
    l.addEventListener('input', escribir);
    l.addEventListener('change', (ev) => { const i = ev.target.closest('[data-k]'); if (i) guardarDias(filaDe(i.closest('tr').dataset.id)); });
    l.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-q]'); if (!b) return;
      const tr = b.closest('tr'), f = filaDe(tr.dataset.id), x = b.dataset.q;
      if (x === 'ir') irAQuincena(N.deClave(b.dataset.clave));
      else if (x === 'pagar') pagar(f);
      else if (x === 'ajuste') ajustar(f);
      else if (x === 'certificado') certificado(f);
      else if (x === 'correo' || x === 'whatsapp') enviar(f, x);
      else if (x === 'valor') $('[data-k="valor_diario"]', tr).focus();
      else {
        try {
          const { data, error } = await sb.from('nom_empleados').select(COLUMNAS).eq('id', f.empleado_id).single();
          if (error) throw error;
          ficha(data);
        } catch (e) { avisar(textoError(e), 'mal'); }
      }
    });
  };

  /* ---------- Entrar: solo jefes de nómina ---------- */
  Z.sesion({ etiqueta: 'Nómina', app: 'nomina', cache: 'nom_', puede: (p, jefe) => jefe,
    alEntrar: async (cliente, p) => { sb = cliente; yo = p; await iniciarApp(); } });
})();
