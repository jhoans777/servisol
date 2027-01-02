/* Servisol Group · EDS Servi 10: cuadro de turnos, nómina quincenal, bomberos, vacaciones, turnos y valores
   (supabase/34 a 37-servi10-*.sql)
   - Entran el administrador y el gerente con el puesto "servi10" (Usuarios).
   - Los bomberos NO están en la Nómina general: tienen su propia ficha aquí (web.s10_bomberos).
   - Dos tipos de empleado: bombero y gerente (js/servi10/personal.js). El gerente gana sueldo fijo y no entra en el cuadro.
   - Todo cambio pasa por funciones del servidor (supabase/34-servi10-personal.sql), que revisan
     el permiso y anotan quién cambió qué.
   - Nada se guarda en el celular: son salarios y cuentas. */
(() => {
  'use strict';
  const Z = window.Zona;
  const { $, $$, esc, soloNum, num, plata, plural, sinTildes, avisar, mostrar } = Z;

  const IC = {
    cuadro: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M8 13h2M14 13h2M8 17h2M14 17h2"/>',
    nomina: '<rect x="2" y="6" width="20" height="13" rx="2"/><circle cx="12" cy="12.5" r="2.5"/><path d="M6 9.5h.01M18 15.5h.01"/>',
    bomberos: '<path d="M7 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M5 21h14M9 7h6v4H9zM17 9h1.5a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0 3 0V8l-3-3"/>',
    turnos: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    vacaciones: '<circle cx="12" cy="8" r="4"/><path d="M12 2v1M12 13v1M5 8H4M20 8h-1M7 3.5l.7.7M16.3 12.3l.7.7M7 12.5l.7-.7M16.3 3.7l.7-.7M3 21c3-3 6-4 9-4s6 1 9 4"/>',
    valores: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
    inventario: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    flecha: '<path d="m9 6 6 6-6 6"/>',
  };
  const ic = Z.iconos(IC);
  const TITULOS = { cuadro: 'Cuadro de turnos', nomina: 'Nómina de la quincena', bomberos: 'Personal', turnos: 'Turnos', valores: 'Valores de nómina', inventario: 'Inventario de lubricantes' };
  const MEDIOS = ['Efectivo', 'Bancolombia', 'Nequi', 'Daviplata'];

  /* ---------- Estado ---------- */
  let sb = null, yo = null, vista = 'bomberos', filtro = 'activos';
  let bomberos = [], turnos = [], valores = [], cargado = false;

  /* ---------- Errores y ventanas ---------- */
  const ERRORES = {
    HORARIO_BLOQUEADO: 'El horario de esa quincena está bloqueado. Para cambiarlo, toque «Desbloquear» en Cuadro.',
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    FALTA_NOMBRE: 'Escriba el nombre.',
    FALTA_RETIRO: 'Elija el último día que trabajó.',
    RETIRO_ANTES: 'La fecha de retiro no puede ser antes de la fecha de ingreso.',
    CEDULA_NO_VALIDA: 'La cédula no es válida (de 5 a 12 números).',
    CEDULA_REPETIDA: 'Ya hay un empleado con esa cédula.',
    TURNOS_SIN_CERRAR: 'Tiene turnos trabajados en una quincena sin cerrar. Cierre primero esa quincena en Nómina y luego cámbielo a gerente.',
    ES_GERENTE: 'El gerente no lleva turnos en el cuadro. Actualice la página.',
    TELEFONO_NO_VALIDO: 'El celular no es válido.',
    CUENTA_NO_VALIDA: 'El número de cuenta no es válido.',
    PAGO_NO_VALIDO: 'Revise el medio de pago.',
    VALOR_NO_VALIDO: 'Revise los valores en pesos: solo números.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    CODIGO_NO_VALIDO: 'El código del turno va de 1 a 4 letras o números, sin espacios.',
    CODIGO_RESERVADO: 'Ese código está reservado para descansos y novedades. Use otro.',
    CODIGO_REPETIDO: 'Ya hay un turno con ese código.',
    TRAMOS_NO_VALIDOS: 'Revise las horas: cada tramo necesita hora de entrada y de salida distintas.',
    TURNO_MUY_LARGO: 'Un turno no puede pasar de 16 horas.',
    FALTA_FECHA: 'Elija desde qué fecha valen estos valores.',
    YA_PAGADO: 'A esa persona ya se le marcó el pago de esta quincena.',
    PAGO_HECHO: 'Ya se le marcó el pago de esa quincena: sus turnos y descuentos no se pueden cambiar. El administrador puede anular el pago.',
    TIENE_PAGOS: 'Esta ficha tiene pagos o préstamos: no se puede borrar. Márquela como retirada.',
    FECHA_PAGO: 'Revise la fecha en que se pagó: no puede ser después de hoy.',
    AUN_NO_EMPIEZA: 'Esa quincena todavía no empieza.',
    NETO_NO_VALIDO: 'Los descuentos superan el pago. Revise los descuentos o baje la cuota del préstamo.',
    PRESTAMO_MAYOR: 'La cuota es mayor que lo que debe del préstamo. Actualice la página.',
    CUOTA_NO_VALIDA: 'La cuota debe ser mayor que cero y no pasar de lo que debe.',
    VALORES_CAMBIARON: 'Los valores cambiaron mientras tanto. Ya se actualizaron: cierre, revise y vuelva a pagar.',
    CAPTURA_NO_VALIDA: 'No se pudo usar esa captura. Pruebe con otra imagen.',
    CORREO_NO_VALIDO: 'El correo no es válido.',
    SIN_RED: 'No se pudo revisar la nómina antes de pagar. Revise la conexión e intente de nuevo.',
    DOMINICAL_NOCTURNO: 'El dominical nocturno es el valor total de la hora: debe estar entre 100 y 400 %.',
    HORA_NO_VALIDA: 'Revise las horas del horario nocturno (0 a 23).',
    PORCENTAJE_NO_VALIDO: 'Revise los porcentajes: números de hasta 3 cifras, con 2 decimales como máximo.',
    VALOR_FUERA_DE_RANGO: 'Algún valor está fuera de lo permitido. Revise los números.',
    JORNADA_NO_VALIDA: 'La jornada quincenal va de 40 a 150 horas, sin decimales.',
    QUINCENA_CERRADA: 'Esa quincena ya está cerrada en la nómina: no se puede cambiar. El administrador puede reabrirla.',
    SOLO_ADMIN: 'Solo el administrador puede hacer esto.',
    FALTA_CONCEPTO: 'Escriba el concepto.',
    NADA_QUE_CERRAR: 'No hay nada que cerrar en esta quincena.',
    DIAS_NO_VALIDOS: 'Revise el número de días (de 1 a 60).',
    DATOS_NO_VALIDOS: 'Algo no cuadra en los datos. Actualice la página e intente de nuevo.',
    TURNO_NO_EXISTE: 'Ese turno ya no existe. Actualice la página.',
    AUS_PROTEGIDA: 'Esta ausencia se administra desde Personal.',
    AUS_CONFIRMAR: 'Marque la confirmación del cuadro antes de guardar.',
    AUS_CAMBIO: 'El cuadro cambió o tiene cambios pendientes. Actualice Personal y revise el rango.',
    AUS_FECHAS: 'Revise las fechas de la novedad y del contrato.',
    AUS_CRUCE: 'Ya existe otra ausencia en esas fechas. Edítela desde el historial.',
    AUS_ARCHIVO: 'Seleccione un PDF, JPG o PNG válido de hasta 2 MB.',
    FALTA_70: 'Falta instalar el turno fijo en Supabase (archivo 70).',
    TURNO_EN_USO: 'Ese turno ya está en algún cuadro y falta instalar el archivo 69 en Supabase para poder borrarlo.',
    ULTIMOS_VALORES: 'No se pueden borrar los únicos valores que hay.',
    PRODUCTO_REPETIDO: 'Ya hay un producto con ese nombre.',
    CANTIDAD_NO_VALIDA: 'Revise la cantidad: solo números enteros.',
    STOCK_INSUFICIENTE: 'No hay tantas unidades en bodega.',
    FECHA_FUTURA: 'La fecha no puede ser de días que no han pasado.',
    YA_ANULADO: 'Ese movimiento ya estaba anulado. Actualice la lista.',
    RANGO_LARGO: 'Elija un rango de máximo 62 días.',
  };
  const textoError = Z.errores(ERRORES, { etiqueta: 'Servi 10', instalar: 'Falta instalar Servi 10 en Supabase (archivo 34).' });
  const { TIPOS, esGerente, gerentesPrimero, casillaNomina } = window.S10Personal;
  const paraTurnos = () => window.S10Personal.paraTurnos(bomberos);
  const rpc = (nombre, datos) => Z.rpc(sb, nombre, datos, 15000);
  const { abrir, pie } = Z.ventana(textoError);
  const fallo = (t) => { const f = $('#falla'); f.textContent = t; f.hidden = !t; };

  // La plata se ve con puntos mientras se escribe: 1.750.905
  document.addEventListener('input', (e) => {
    if (e.target.matches('[data-plata]')) { const v = soloNum(e.target.value).slice(0, 8); e.target.value = v ? num(v) : ''; }
    else if (e.target.matches('[data-solo-num]')) e.target.value = soloNum(e.target.value);
    else if (e.target.matches('[data-cuenta]')) e.target.value = e.target.value.replace(/[^0-9-]/g, '');
    else if (e.target.matches('[data-pct]')) e.target.value = e.target.value.replace(/[^0-9.,]/g, '').slice(0, 6);
  }, true);

  /* ---------- Horas ---------- */
  const aMin = (h) => { const [a, b] = String(h).split(':').map(Number); return a * 60 + b; };
  const durTramo = (t) => { let m = aMin(t.hasta) - aMin(t.desde); if (m < 0) m += 1440; return m; };
  const horasTramos = (tr) => tr.reduce((s, t) => s + durTramo(t), 0) / 60;
  const hora12 = (h) => { const [a, b] = String(h).split(':').map(Number); if (a === 12 && !b) return '12 m.'; const ap = a < 12 ? 'a. m.' : 'p. m.'; const x = a % 12 || 12; return `${x}${b ? ':' + String(b).padStart(2, '0') : ''} ${ap}`; };
  const textoTramos = (tr) => tr.map((t) => `${hora12(t.desde)} – ${hora12(t.hasta)}`).join(' y ');
  const numH = (h) => Number(h).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  // Minutos de un tramo que caen en el horario nocturno (ej. 19 → 6)
  const minNocturnos = (t, nd, nh) => {
    const ini = aMin(t.desde), dur = durTramo(t);
    let n = 0;
    for (let m = 0; m < dur; m++) {
      const h = Math.floor(((ini + m) % 1440) / 60);
      if (nd > nh ? (h >= nd || h < nh) : (h >= nd && h < nh)) n++;
    }
    return n;
  };
  const vigentes = (fecha = Z.hoyStr()) => valores.find((v) => v.desde <= fecha) || valores[valores.length - 1] || null;
  const nocturnasTurno = (t) => {
    const v = vigentes(); if (!v) return 0;
    return t.tramos.reduce((s, x) => s + minNocturnos(x, v.nocturno_desde, v.nocturno_hasta), 0) / 60;
  };

  /* ---------- Datos ---------- */
  const cargar = async () => {
    try {
      const [b, t, v] = await Promise.all([
        sb.from('s10_bomberos').select('*').order('nombre').order('id'),
        sb.from('s10_turnos').select('*').order('orden').order('codigo'),
        sb.from('s10_parametros').select('*').order('desde', { ascending: false }),
      ]);
      const err = b.error || t.error || v.error; if (err) throw err;
      bomberos = b.data; turnos = t.data; valores = v.data; cargado = true;
      // El color sale de la hora
      // Los turnos borrados (cuadros viejos) se colorean aparte para no gastar colores de los que se usan
      [turnos.filter((x) => !x.eliminado), turnos.filter((x) => x.eliminado)].forEach((ls) => {
        const k = window.S10Asignar.colores(ls);
        ls.forEach((x) => { x.color = k[x.id].c; x.tx = k[x.id].tx; });
      });
      fallo('');
      return true;
    } catch (e) {
      fallo(Z.sinInstalar(e) ? textoError(e) : 'No se pudo cargar la información. Revise la conexión.');
      return false;
    } finally { pintar(); }
  };

  /* ---------- Arranque ---------- */
  const iniciarApp = async () => {
    mostrar('app');
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : 'Gerente · Servi 10');
    Z.pestanas([['cuadro', 'Cuadro'], ['bomberos', 'Personal'], ['turnos', 'Turnos'], ['nomina', 'Nómina'], ['valores', 'Parámetros'], ['inventario', 'Inventario']], ic);
    Z.barraAdmin(yo, 'servi10');
    Z.menuCuenta(); window.Firma?.iniciar(sb, yo);
    $('#titulo-sub').textContent = Z.hoyLargo();
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { await guardarPendientes(); const ok = (await cargar()) && (await cargarCuadro()) && (await cargarVac()) && (await cargarNom()) && (await window.S10Inv.cargar()); avisar(ok ? 'Información actualizada.' : 'No se pudo actualizar.', ok ? '' : 'mal'); });
    eventos(); eventosCuadro(); eventosVac(); eventosNom();
    window.S10Inv.iniciar({ sb, rpc, abrir, pie });
    const captura = async (id) => { const { data, error } = await sb.from('s10_nom_capturas').select('datos').eq('pago_id', id).maybeSingle(); if (error) throw error; return data?.datos || null; };
    P.iniciar({ rpc, captura, abrir, pie, campo, yo, q: () => q, filas: listaNomina, recargar: recargarNomina, lineas: lineasComprobante, bomberos: () => bomberos, bombero: (id) => bomberos.find((b) => b.id === id) });
    const pedida = ['#personal','#vacaciones'].includes(location.hash) ? 'bomberos' : location.hash.slice(1);
    irA(TITULOS[pedida] ? pedida : 'cuadro');
    await cargar(); await Promise.all([cargarCuadro(), cargarVac(), cargarNom(), window.S10Inv.cargar()]);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#dlg').open && !pendientes.size) { cargar(); cargarCuadro(); cargarVac(); cargarNom(); } });
  };
  const irA = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    $('#titulo-h').textContent = TITULOS[v];
    history.replaceState(null, '', '#' + v);
    pintar();
    if (v === 'bomberos' && sb) guardarPendientes().then(cargarVac);
    if (v === 'nomina' && sb) cargarNom();
    if (v === 'inventario' && sb) window.S10Inv.cargar();
    window.scrollTo(0, 0);
  };
  const pintar = () => { if (!yo) return; marcarFlechas(); if (vista === 'cuadro') pintarCuadro(); else if (vista === 'nomina') pintarNomina(); else if (vista === 'bomberos') pintarBomberos(); else if (vista === 'turnos') pintarTurnos(); else if (vista === 'inventario') window.S10Inv.pintar(); else pintarValores(); };

  /* =========================================================
     BOMBEROS
     ========================================================= */
  const P = window.S10Pagos;
  const sueldoHoy = (b) => P.sueldoMes(b, vigentes()); // bombero: el mínimo de Parámetros; gerente: el de su ficha
  const faltas = (b) => {
    const f = [];
    if (!b.cedula) f.push('Falta cédula');
    if (esGerente(b) && !b.salario) f.push('Falta salario');
    if (b.medio_pago !== 'Efectivo' && !b.numero_cuenta) f.push('Falta número de cuenta');
    if (!b.eps || !b.pension) f.push('Falta EPS o pensión');
    return f;
  };
  const pintarBomberos = () => {
    const act = bomberos.filter((b) => b.activo);
    pintarPersonal(act);
    const nomina = act.reduce((t, b) => t + sueldoHoy(b), 0), jefes = act.filter(esGerente).length;
    const incompletos = act.filter((b) => faltas(b).length).length;
    $('#b-kpis').innerHTML = `
      <div class="kpi kpi--os"><small>Bomberos activos</small><b>${cargado ? num(act.length - jefes) : '–'}</b><em>${cargado ? (jefes ? `+ ${plural(jefes, 'gerente', 'gerentes')} · ` : '') + plural(bomberos.length - act.length, 'retirado', 'retirados') : ''}</em></div>
      <div class="kpi kpi--rojo"><small>Salarios básicos al mes</small><b>${cargado ? plata(nomina) : '–'}</b><em>sin recargos ni descuentos</em></div>
      <div class="kpi"><small>Fichas por completar</small><b>${cargado ? num(incompletos) : '–'}</b><em>${incompletos ? 'les falta algún dato' : 'todo en orden'}</em></div>`;
    const q = sinTildes($('#b-buscar').value.trim());
    const ls = gerentesPrimero(bomberos.filter((b) => (filtro === 'retirados' ? !b.activo : b.activo) && (!q || [b.nombre, b.cedula].some((c) => sinTildes(c).includes(q)))));
    $('#bomberos').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>'
      : ls.map(filaBombero).join('') || `<p class="vacio">${q ? 'Nadie coincide con la búsqueda.' : filtro === 'retirados' ? 'No hay empleados retirados.' : 'Aún no hay empleados. Toque "Agregar empleado".'}</p>`;
  };
  const filaBombero = (b) => {
    const f = faltas(b);
    const sub = [b.cedula ? 'C.C. ' + b.cedula : 'Sin cédula', b.cargo !== 'Bombero' ? b.cargo : '', b.medio_pago, b.activo && turnoFijoDe(b) ? 'Fijo en turno ' + turnoFijoDe(b).codigo : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="fila fila--btn${b.activo ? '' : ' retirado'}" data-bombero="${esc(b.id)}">
      <span class="av-b${b.activo && esGerente(b) ? ' av-b--g' : ''}" aria-hidden="true">${esc((b.nombre.trim()[0] || '?').toUpperCase())}</span>
      <span class="fila__d"><b>${esc(b.nombre)}</b><small>${esc(sub)}</small>${esGerente(b) ? '<span class="badge badge--ok">Gerente</span> ' : ''}${estadoPersona(b)}
        ${f.length ? `<span class="faltas">${f.map((x) => `<span class="badge badge--mal">${esc(x)}</span>`).join('')}</span>` : ''}</span>
      <span class="fila__v"><b>${sueldoHoy(b) ? plata(sueldoHoy(b)) : '–'}</b><small>${b.activo ? (esGerente(b) ? 'al mes' : 'mínimo al mes') : 'retirado ' + esc(b.retiro || '')}</small></span>
      ${ic('flecha')}</button>`;
  };

  const campo = (id, t, v, extra = '') => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}></div>`;
  const fichaBombero = (b) => {
    const x = b || { tipo: 'bombero', cargo: 'Bombero', medio_pago: 'Efectivo', auxilio_transporte: true, activo: true };
    const { f } = abrir(`<h2 id="dlg-t">${b ? esc(b.nombre) : 'Nuevo empleado'}</h2>
      <label for="f-tipo">Tipo de empleado</label>
      <select id="f-tipo" class="campo">${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}"${k === (x.tipo || 'bombero') ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <p class="ayuda" id="f-tipo-nota"></p>
      <h3 class="sec">Datos personales</h3>
      ${campo('f-nombre', 'Nombre completo', x.nombre, 'maxlength="80" autocapitalize="words"')}
      <div class="g2">
        ${campo('f-cedula', 'Cédula', x.cedula, 'inputmode="numeric" maxlength="12" placeholder="Solo números" data-solo-num')}
        ${campo('f-tel', 'Celular <small>(opcional)</small>', x.telefono, 'type="tel" inputmode="numeric" maxlength="15" data-solo-num')}
      </div>
      <div class="g2">
        ${campo('f-cargo', 'Cargo', x.cargo, 'maxlength="60"')}
        ${campo('f-ingreso', 'Fecha de ingreso', x.fecha_ingreso, 'type="date"')}
      </div>
      ${campo('f-correo', 'Correo <small>(para enviarle el comprobante de pago)</small>', x.correo, 'type="email" inputmode="email" maxlength="120"')}

      <h3 class="sec">Pago</h3>
      <div class="g2">
        <div data-si-gerente>${campo('f-salario', 'Salario básico al mes', x.salario ? num(x.salario) : '', 'inputmode="numeric" data-plata placeholder="$"')}</div>
        <div data-si-bombero><label for="f-minimo">Salario básico al mes</label><input id="f-minimo" class="campo" readonly value="${esc(plata(vigentes()?.smmlv || 0))} · mínimo de Parámetros"></div>
        <div><label for="f-medio">Medio de pago</label><select id="f-medio" class="campo">${MEDIOS.map((m) => `<option${m === x.medio_pago ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
      </div>
      <div data-cuenta-caja>${campo('f-cuenta', 'Número de cuenta o celular', x.numero_cuenta, 'inputmode="numeric" maxlength="24" data-cuenta')}</div>
      <label class="marca"><input type="checkbox" id="f-aux"${x.auxilio_transporte ? ' checked' : ''}><span>Recibe auxilio de transporte (si gana hasta 2 mínimos)</span></label>

      <h3 class="sec">Seguridad social</h3>
      <div class="g2">
        ${campo('f-eps', 'EPS', x.eps, 'maxlength="60"')}
        ${campo('f-pension', 'Fondo de pensión', x.pension, 'maxlength="60"')}
      </div>
      <label for="f-nota">Nota <small>(opcional)</small></label>
      <textarea id="f-nota" class="campo" maxlength="300" rows="2">${esc(x.nota)}</textarea>
      ${b && !b.activo ? campo('f-retiro', 'Fecha de retiro', x.retiro, `type="date" max="${Z.hoyStr()}"`) : ''}
      ${b?.activo && !esGerente(b) ? `<button type="button" class="btn btn--claro f-estado" data-fijo>${turnoFijoDe(b) ? 'Turno fijo: ' + esc(turnoFijoDe(b).codigo) + ' · cambiar' : 'Poner turno fijo'}</button>` : ''}
      ${b ? (b.activo ? '<button type="button" class="btn btn--claro f-estado" data-retirar>Retirar empleado</button>' : '<button type="button" class="btn btn--claro f-estado" data-reactivar>Volver a activar</button>') : ''}
      ${pie(b ? 'Guardar cambios' : 'Agregar')}
      ${b ? '<button type="button" class="enlace enlace--rojo borrar" data-borrar>Borrar esta ficha (si se creó por error)</button>' : ''}`, async (g) => {
      const v = (id) => $(id, g).value.trim(), correo = v('#f-correo').toLowerCase();
      if (correo && !window.NomCalculo.correoValido(correo)) throw new Error('CORREO_NO_VALIDO');
      const id = await rpc('s10_guardar_bombero', { p: {
        id: b?.id ?? null, nombre: v('#f-nombre'), cedula: v('#f-cedula'), telefono: v('#f-tel'), tipo: v('#f-tipo'), cargo: v('#f-cargo'),
        fecha_ingreso: v('#f-ingreso'), salario: soloNum(v('#f-salario')), medio_pago: v('#f-medio'),
        numero_cuenta: v('#f-medio') === 'Efectivo' ? '' : v('#f-cuenta'), auxilio_transporte: $('#f-aux', g).checked,
        eps: v('#f-eps'), pension: v('#f-pension'), nota: v('#f-nota'),
        activo: b ? b.activo : true, retiro: $('#f-retiro', g) ? v('#f-retiro') || b.retiro : '',
      } });
      if (correo !== (b?.correo || '')) await rpc('s10_guardar_correo', { p_id: id, p_correo: correo });
      await cargar();
      if (b && (b.tipo || 'bombero') !== v('#f-tipo')) await Promise.all([cargarCuadro(), cargarVac()]); // al pasar a gerente se le quitan los turnos que venían
      avisar(b ? 'Cambios guardados.' : 'Empleado agregado.', 'ok');
      resaltar(`[data-bombero="${id}"]`);
    });
    const medio = () => { $('[data-cuenta-caja]', f).hidden = $('#f-medio', f).value === 'Efectivo'; };
    $('#f-medio', f).addEventListener('change', medio); medio();
    const tipo = () => {
      const g = $('#f-tipo', f).value === 'gerente', c = $('#f-cargo', f);
      $('[data-si-gerente]', f).hidden = !g; $('[data-si-bombero]', f).hidden = g;
      $('#f-tipo-nota', f).textContent = g ? `Sueldo fijo, sin horas extra ni recargos. No entra en el cuadro de turnos.${b && !esGerente(b) ? ' Al guardar se le quitan los turnos y descansos que tenga puestos de hoy en adelante.' : ''}`
        : 'Entra en el cuadro de turnos. Gana el salario mínimo de Parámetros, más recargos y horas extra.';
      if (Object.values(TIPOS).includes(c.value.trim())) c.value = TIPOS[g ? 'gerente' : 'bombero']; // un cargo escrito a mano no se toca
    };
    $('#f-tipo', f).addEventListener('change', tipo); tipo();
    $('[data-retirar]', f)?.addEventListener('click', () => retirar(b));
    $('[data-fijo]', f)?.addEventListener('click', () => ponerFijo(b));
    $('[data-reactivar]', f)?.addEventListener('click', () => reactivar(b));
    $('[data-borrar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Borrar la ficha de ${esc(b.nombre)}?</h2>
      <p>Úselo solo si se creó por error. Si la persona se fue, mejor márquela como retirada.</p>
      <label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off">${pie('Borrar')}`, async (g) => {
      const m = $('#x-motivo', g).value.trim();
      if (m.length < 3) throw new Error('FALTA_MOTIVO');
      await rpc('s10_eliminar_bombero', { p_id: b.id, p_motivo: m });
      await cargar(); avisar('Ficha borrada.', 'ok');
    }, true));
    if (!b) $('#f-nombre', f).focus();
  };
  const resaltar = (sel) => {
    const el = $(sel); if (!el) return;
    el.classList.add('fila--nueva'); el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => el.classList.remove('fila--nueva'), 3000);
  };

  /* =========================================================
     TURNOS
     ========================================================= */
  // Los eliminados solo se conservan para poder leer los cuadros viejos que los usaron
  const sinEliminar = () => turnos.filter((t) => !t.eliminado);
  const pintarTurnos = () => {
    $('#turnos').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>'
      : sinEliminar().map((t) => {
        const noc = nocturnasTurno(t);
        return `<button type="button" class="turno${t.activo ? '' : ' turno--off'}" data-turno="${esc(t.id)}" style="--c:${esc(t.color)};--tx:${esc(t.tx)}">
          <span class="turno__cod">${esc(t.codigo)}</span>
          <span class="turno__d"><b>${esc(t.nombre || 'Turno ' + t.codigo)}</b><span>${esc(textoTramos(t.tramos))}</span>
            <small>${numH(t.horas)} h</small>${noc ? `<small class="noc">${numH(noc)} h nocturnas</small>` : ''}${t.activo ? '' : '<small>Sin usar</small>'}</span>
        </button>`;
      }).join('') || '<p class="vacio">Aún no hay turnos. Toque "Agregar turno".</p>';
  };
  const filaTramo = (t, i) => `<div class="tramo" data-tramo>
      <input class="campo" type="time" value="${esc(t.desde)}" aria-label="Entrada del tramo ${i + 1}" data-desde>
      <span>a</span>
      <input class="campo" type="time" value="${esc(t.hasta)}" aria-label="Salida del tramo ${i + 1}" data-hasta>
      ${i ? '<button type="button" data-quitar-tramo aria-label="Quitar este tramo">×</button>' : '<span></span>'}
    </div>`;
  const fichaTurno = (t) => {
    const colorDe = (tramos) => window.S10Asignar.colores([...sinEliminar().filter((y) => y.id !== t?.id), { id: 'este', tramos }]).este.c;
    const x = t || { codigo: String((sinEliminar().reduce((m, y) => Math.max(m, Number(y.codigo) || 0), 0)) + 1), nombre: '', tramos: [{ desde: '06:00', hasta: '14:00' }], activo: true };
    const { f } = abrir(`<h2 id="dlg-t">${t ? 'Turno ' + esc(t.codigo) : 'Nuevo turno'}</h2>
      <div class="g2">
        ${campo('t-cod', 'Código <small>(lo que sale en el cuadro)</small>', x.codigo, 'maxlength="4" autocapitalize="characters"')}
        ${campo('t-nombre', 'Nombre <small>(opcional)</small>', x.nombre, 'maxlength="40" placeholder="Mañana, partido…"')}
      </div>
      <span class="etq" style="margin-top:12px">Horario</span>
      <div class="tramos" id="t-tramos">${x.tramos.map(filaTramo).join('')}</div>
      <button type="button" class="enlace" data-otro-tramo>+ Agregar otro tramo (turno partido)</button>
      <p class="horas-turno" id="t-horas"></p>
      <p class="ayuda color-turno"><i id="t-color"></i>El color sale solo de la hora: rojos, naranjas y amarillos temprano, azules en la tarde y oscuro en la noche. Al agregar o borrar turnos se reparten de nuevo para que no se parezcan.</p>
      ${t ? `<label class="marca"><input type="checkbox" id="t-activo"${x.activo ? ' checked' : ''}><span>Se usa en el cuadro</span></label>` : ''}
      ${pie(t ? 'Guardar cambios' : 'Agregar turno')}
      ${t ? '<button type="button" class="enlace enlace--rojo borrar" data-borrar>Borrar este turno</button>' : ''}`, async (g) => {
      const tramos = leerTramos(g);
      if (!tramos.length || tramos.some((y) => !y.desde || !y.hasta)) throw new Error('TRAMOS_NO_VALIDOS');
      await rpc('s10_guardar_turno', { p: {
        id: t?.id ?? null, codigo: $('#t-cod', g).value.trim(), nombre: $('#t-nombre', g).value.trim(), tramos,
        color: colorDe(tramos), activo: $('#t-activo', g) ? $('#t-activo', g).checked : true,
      } });
      await cargar();
      avisar(t ? 'Turno guardado.' : 'Turno agregado.', 'ok');
    });
    const leerTramos = (g) => $$('[data-tramo]', g).map((r) => ({ desde: $('[data-desde]', r).value, hasta: $('[data-hasta]', r).value }));
    const horas = () => {
      const tr = leerTramos(f).filter((y) => y.desde && y.hasta && y.desde !== y.hasta);
      const h = horasTramos(tr), v = vigentes();
      const noc = v ? tr.reduce((s, y) => s + minNocturnos(y, v.nocturno_desde, v.nocturno_hasta), 0) / 60 : 0;
      $('#t-horas', f).innerHTML = tr.length ? `${numH(h)} horas${noc ? `<small>${numH(noc)} de ellas nocturnas</small>` : ''}` : '';
      $('#t-color', f).style.background = colorDe(tr);
      $('[data-otro-tramo]', f).hidden = $$('[data-tramo]', f).length >= 2;
    };
    f.addEventListener('input', (ev) => { if (ev.target.closest('[data-tramo]')) horas(); });
    f.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-otro-tramo]')) { $('#t-tramos', f).insertAdjacentHTML('beforeend', filaTramo({ desde: '16:00', hasta: '20:00' }, 1)); horas(); }
      if (ev.target.closest('[data-quitar-tramo]')) { ev.target.closest('[data-tramo]').remove(); horas(); }
    });
    horas();
    $('[data-borrar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Borrar el turno ${esc(t.codigo)}?</h2>
      <p>Desaparece de la lista y la asignación automática ya no lo usa. Los días que ya lo tienen puesto lo conservan hasta que vuelva a asignar esa quincena o los cambie a mano.</p>${pie('Borrar')}`, async () => {
      await rpc('s10_eliminar_turno', { p_id: t.id });
      if (pincelSel === t.id) pincelSel = null;
      await cargar(); avisar('Turno borrado. Para quitarlo del cuadro, use "Asignación automática".', 'ok');
    }, true));
    if (!t) $('#t-cod', f).select();
  };

  /* =========================================================
     VALORES DE NÓMINA
     ========================================================= */
  const pctTxt = (n) => numH(n) + ' %';
  // La base guarda la jornada por semana (42 h); aquí se muestra y se escribe por quincena: 15 días de 30 al mes = 2,5 veces (105 h)
  const jornadaQ = (v) => Math.round(Number(v.jornada_semanal) * 250) / 100;
  // Hora nocturna de domingo o festivo: valor TOTAL de la hora (215 % = 100 % que ya va en el sueldo + 115 % de recargo)
  const domNoc = (v) => Number(v.dominical_nocturno ?? 215);
  const pintarValores = () => {
    const v = vigentes();
    if (!cargado) { $('#vigentes').innerHTML = '<p class="vacio">Cargando…</p>'; $('#historial').innerHTML = ''; return; }
    if (!v) { $('#vigentes').innerHTML = '<p class="vacio">Aún no hay valores. Toque "Cambiar valores".</p>'; $('#historial').innerHTML = ''; return; }
    const hoy = Z.hoyStr(), prox = valores.filter((x) => x.desde > hoy).sort((a, b) => a.desde.localeCompare(b.desde))[0];
    $('#vigentes').innerHTML = `<h2>Vigentes hoy <small>desde el ${fechaTxt(v.desde)}</small></h2>
      <div class="valores">
        <div class="valor valor--negro"><small>Salario mínimo</small><b>${plata(v.smmlv)}</b></div>
        <div class="valor valor--negro"><small>Auxilio de transporte</small><b>${plata(v.aux_transporte)}</b></div>
        <div class="valor"><small>Jornada quincenal</small><b>${numH(jornadaQ(v))} h</b></div>
        <div class="valor"><small>Horario nocturno</small><b>${hora12(v.nocturno_desde + ':00')} – ${hora12(v.nocturno_hasta + ':00')}</b></div>
        <div class="valor valor--rojo"><small>Recargo nocturno</small><b>${pctTxt(v.recargo_nocturno)}</b></div>
        <div class="valor valor--rojo"><small>Dominical y festivo</small><b>${pctTxt(v.dominical)}</b></div>
        <div class="valor valor--rojo"><small>Dominical nocturno (total)</small><b>${pctTxt(domNoc(v))}</b></div>
        <div class="valor"><small>Hora extra</small><b>${pctTxt(v.extra_diurna)}</b></div>
        <div class="valor"><small>Salud (descuento)</small><b>${pctTxt(v.salud)}</b></div>
        <div class="valor"><small>Pensión (descuento)</small><b>${pctTxt(v.pension)}</b></div>
      </div>
      ${v.nota ? `<p class="nota-v">${esc(v.nota)}</p>` : ''}
      ${prox ? `<div class="alerta alerta--info prox">Ya hay valores nuevos programados desde el <b>${fechaTxt(prox.desde)}</b>.</div>` : ''}`;
    $('#historial').innerHTML = valores.map((x) => `<button type="button" class="fila fila--btn hist" data-valores="${esc(x.desde)}">
      <span class="fila__d"><b>Desde el ${fechaTxt(x.desde)}${x === v ? '<span class="badge badge--ok">Vigente</span>' : x.desde > hoy ? '<span class="badge badge--co">Programado</span>' : ''}</b>
        <small>Mínimo ${plata(x.smmlv)} · Jornada quincenal ${numH(jornadaQ(x))} h · Nocturno ${pctTxt(x.recargo_nocturno)} · Dominical ${pctTxt(x.dominical)} · Dominical nocturno ${pctTxt(domNoc(x))}${x.nota ? ' · ' + esc(x.nota) : ''}</small></span>
      ${ic('flecha')}</button>`).join('');
  };
  const fechaTxt = (d) => new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
  const fichaValores = (base, editar) => {
    const x = base || vigentes() || {};
    const pct = (id, t, k) => `<div><label for="${id}">${t}</label><div class="pct"><input id="${id}" class="campo" inputmode="decimal" value="${esc(x[k] != null ? numH(x[k]) : '')}" data-pct></div></div>`;
    const horasSel = (id, t, k) => `<div><label for="${id}">${t}</label><select id="${id}" class="campo">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${Number(x[k]) === h ? ' selected' : ''}>${hora12(h + ':00')}</option>`).join('')}</select></div>`;
    const { f } = abrir(`<h2 id="dlg-t">${editar ? 'Valores desde el ' + fechaTxt(base.desde) : 'Cambiar valores'}</h2>
      <p>${editar ? 'Corrija los valores de esta fecha.' : 'Los valores nuevos valen desde la fecha que elija. Las quincenas anteriores conservan los valores que tenían.'}</p>
      ${editar ? '' : campo('v-desde', 'Valen desde', Z.hoyStr(), 'type="date"')}
      <h3 class="sec">Salario y jornada</h3>
      <div class="g2">
        ${campo('v-smmlv', 'Salario mínimo mensual', x.smmlv ? num(x.smmlv) : '', 'inputmode="numeric" data-plata')}
        ${campo('v-aux', 'Auxilio de transporte', x.aux_transporte ? num(x.aux_transporte) : '', 'inputmode="numeric" data-plata')}
      </div>
      <div class="g3">
        ${campo('v-jornada', 'Jornada quincenal (horas)', x.jornada_semanal != null ? numH(jornadaQ(x)) : '105', 'inputmode="numeric" data-pct')}
        ${horasSel('v-nd', 'Nocturno desde', 'nocturno_desde')}
        ${horasSel('v-nh', 'Nocturno hasta', 'nocturno_hasta')}
      </div>
      <h3 class="sec">Recargos (sobre la hora ordinaria)</h3>
      <div class="g2">
        ${pct('v-noc', 'Recargo nocturno', 'recargo_nocturno')}
        ${pct('v-dom', 'Dominical y festivo', 'dominical')}
        <div><label for="v-dn">Dominical nocturno (total)</label><div class="pct"><input id="v-dn" class="campo" inputmode="decimal" value="${esc(numH(domNoc(x)))}" data-pct></div></div>
        ${pct('v-ed', 'Hora extra', 'extra_diurna')}
      </div>
      <p class="ayuda">El dominical nocturno es el valor completo de la hora: 215 % es el 100 % que ya va en el sueldo más 115 % de recargo. Reemplaza al nocturno y al dominical en esas horas, no se suma.</p>
      <h3 class="sec">Descuentos al bombero</h3>
      <div class="g2">
        ${pct('v-salud', 'Salud', 'salud')}
        ${pct('v-pension', 'Pensión', 'pension')}
      </div>
      ${campo('v-nota', 'Nota <small>(opcional: de dónde salen, decreto…)</small>', editar ? x.nota : '', 'maxlength="200"')}
      ${pie(editar ? 'Guardar cambios' : 'Guardar valores nuevos')}
      ${editar && valores.length > 1 ? '<button type="button" class="enlace enlace--rojo borrar" data-borrar>Borrar estos valores</button>' : ''}`, async (g) => {
      const v = (id) => $(id, g).value.trim();
      const desde = editar ? base.desde : v('#v-desde');
      if (!desde) throw new Error('FALTA_FECHA');
      const jq = Number(v('#v-jornada').replace(',', '.'));
      if (!(Number.isInteger(jq) && jq >= 40 && jq <= 150)) throw new Error('JORNADA_NO_VALIDA');
      const dn = Number(v('#v-dn').replace(',', '.'));
      if (!(dn >= 100 && dn <= 400)) throw new Error('DOMINICAL_NOCTURNO');
      await rpc('s10_guardar_parametros', { p: {
        desde, smmlv: soloNum(v('#v-smmlv')), aux_transporte: soloNum(v('#v-aux')), jornada_semanal: String(jq / 2.5),
        nocturno_desde: v('#v-nd'), nocturno_hasta: v('#v-nh'), recargo_nocturno: v('#v-noc'), dominical: v('#v-dom'),
        extra_diurna: v('#v-ed'), extra_nocturna: x.extra_nocturna ?? 75 /* ya no se usa; la base lo pide */, dominical_nocturno: dn, salud: v('#v-salud'), pension: v('#v-pension'), nota: v('#v-nota'),
      } });
      await cargar();
      avisar('Valores guardados.', 'ok');
    });
    $('[data-borrar]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">¿Borrar los valores desde el ${fechaTxt(base.desde)}?</h2>
      <p>Desde esa fecha volverán a valer los valores anteriores.</p>${pie('Borrar')}`, async () => {
      await rpc('s10_eliminar_parametros', { p_desde: base.desde });
      await cargar(); avisar('Valores borrados.', 'ok');
    }, true));
  };

  /* =========================================================
     CUADRO DE LA QUINCENA
     ========================================================= */
  const NOVEDADES = {
    DES: { t: 'Descanso', c: '#e7e5e4', tx: '#3f3f46' },
    VAC: { t: 'Vacaciones', c: '#16a34a', tx: '#fff' },
    INC: { t: 'Incapacidad', c: '#be185d', tx: '#fff' },
    NR: { t: 'No remunerado', c: '#525252', tx: '#fff' },
    PER: { t: 'Permiso', c: '#7e22ce', tx: '#fff' },
  };
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const fechaUTC = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
  const sumarDias = (s, n) => { const d = fechaUTC(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const diaSem = (s) => fechaUTC(s).getUTCDay();

  // Festivos de Colombia (Ley 51 de 1983: los que caen entre semana se pasan al lunes)
  const festivosCache = {};
  const festivos = (anio) => {
    if (festivosCache[anio]) return festivosCache[anio];
    const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
      l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    const pascua = iso(new Date(Date.UTC(anio, mes - 1, dia)));
    const lunes = (s) => { const w = diaSem(s); return w === 1 ? s : sumarDias(s, (8 - w) % 7); };
    const f2 = (m2, d2) => `${anio}-${String(m2).padStart(2, '0')}-${String(d2).padStart(2, '0')}`;
    const lista = {
      [f2(1, 1)]: 'Año Nuevo', [lunes(f2(1, 6))]: 'Reyes Magos', [lunes(f2(3, 19))]: 'San José',
      [sumarDias(pascua, -3)]: 'Jueves Santo', [sumarDias(pascua, -2)]: 'Viernes Santo', [f2(5, 1)]: 'Día del Trabajo',
      [sumarDias(pascua, 43)]: 'Ascensión', [sumarDias(pascua, 64)]: 'Corpus Christi', [sumarDias(pascua, 71)]: 'Sagrado Corazón',
      [lunes(f2(6, 29))]: 'San Pedro y San Pablo', [f2(7, 20)]: 'Independencia', [f2(8, 7)]: 'Batalla de Boyacá',
      [lunes(f2(8, 15))]: 'Asunción', [lunes(f2(10, 12))]: 'Día de la Raza', [lunes(f2(11, 1))]: 'Todos los Santos',
      [lunes(f2(11, 11))]: 'Independencia de Cartagena', [f2(12, 8)]: 'Inmaculada Concepción', [f2(12, 25)]: 'Navidad',
    };
    return (festivosCache[anio] = lista);
  };
  const festivo = (s) => festivos(Number(s.slice(0, 4)))[s] || null;
  const esDomFest = (s) => diaSem(s) === 0 || !!festivo(s);

  // Quincena: { anio, mes (1-12), n (1|2) }
  // Abre en la quincena de hoy, pero nunca antes del 1 de enero de 2027: los horarios de 2026 ya no se cambian
  const PRIMERA_Q = '2027-01-01';
  let q = (() => { const h = Z.hoyStr() < PRIMERA_Q ? PRIMERA_Q : Z.hoyStr(); return { anio: +h.slice(0, 4), mes: +h.slice(5, 7), n: +h.slice(8, 10) <= 15 ? 1 : 2 }; })();
  const rangoQ = (x = q) => {
    const ult = new Date(Date.UTC(x.anio, x.mes, 0)).getUTCDate();
    const desde = `${x.anio}-${String(x.mes).padStart(2, '0')}-${x.n === 1 ? '01' : '16'}`;
    const hasta = `${x.anio}-${String(x.mes).padStart(2, '0')}-${x.n === 1 ? '15' : String(ult)}`;
    const dias = []; for (let s = desde; s <= hasta; s = sumarDias(s, 1)) dias.push(s);
    return { desde, hasta, dias };
  };
  // No se ve ni se cambia nada antes del 1 de enero de 2027
  const esPrimeraQ = (x = q) => rangoQ(x).desde <= PRIMERA_Q;
  const marcarFlechas = () => $$('[data-q="-1"]').forEach((b) => { b.disabled = esPrimeraQ(); b.title = esPrimeraQ() ? 'Servi 10 empieza el 1 de enero de 2027' : ''; });
  const moverQ = (x, k) => {
    let { anio, mes, n } = x; n += k;
    if (n > 2) { n = 1; mes++; } if (n < 1) { n = 2; mes--; }
    if (mes > 12) { mes = 1; anio++; } if (mes < 1) { mes = 12; anio--; }
    return { anio, mes, n };
  };
  // Lista de la Nómina: de la más nueva (la que sigue a hoy, o la que se está viendo) hasta la primera de Servi 10
  const quincenasLista = () => {
    const hoy = Z.hoyStr(), sig = moverQ({ anio: +hoy.slice(0, 4), mes: +hoy.slice(5, 7), n: +hoy.slice(8, 10) <= 15 ? 1 : 2 }, 1);
    let x = rangoQ(q).desde > rangoQ(sig).desde ? q : sig; const out = [];
    for (; rangoQ(x).desde >= PRIMERA_Q; x = moverQ(x, -1)) out.push(x);
    return out;
  };
  const pintarIrA = () => {
    const anios = new Map();
    quincenasLista().forEach((x) => anios.set(x.anio, [...(anios.get(x.anio) || []), x]));
    $('#n-ir').innerHTML = [...anios].map(([a, ls]) => `<optgroup label="${a}">${ls.map((x) => `<option value="${qLlave(x)}"${qLlave(x) === qLlave() ? ' selected' : ''}>${x.n === 1 ? 'Primera' : 'Segunda'} quincena de ${MESES[x.mes - 1]} de ${a}</option>`).join('')}</optgroup>`).join('');
  };
  const irAQuincena = async (destino) => {
    await guardarPendientes();
    q = destino; cuadroCargado = false; pintar(); estadoGuardado('');
    await Promise.all([cargarCuadro(), cargarNom()]);
  };

  let celdas = {}, cuadroCargado = false, pincelSel = null, pendientes = new Map(), tGuardar = 0, guardando = false;
  // Candado de la quincena (archivo 112): la fila si está puesto, null si no, undefined si no está instalado
  let candado, moviendoCandado = false;
  const llave = (b, f) => b + '|' + f;

  const cargarCuadro = async () => {
    const { desde, hasta } = rangoQ(), k = qLlave();
    const ini = sumarDias(desde, -35); // cinco semanas antes: días seguidos sin descanso y a quién le tocó descansar los domingos
    try {
      const [c, cd] = await Promise.all([
        sb.from('s10_cuadro').select('bombero_id, fecha, turno_id, novedad, tramos, horas').gte('fecha', ini).lte('fecha', hasta),
        sb.from('s10_candados').select('*').eq('anio', q.anio).eq('mes', q.mes).eq('quincena', q.n).maybeSingle(),
      ]);
      if (c.error) throw c.error;
      if (cd.error && !Z.sinInstalar(cd.error)) throw cd.error;
      if (k !== qLlave()) return false; // cambió de quincena mientras cargaba
      candado = cd.error ? undefined : cd.data || null;
      if (candado) { pincelSel = null; quien = null; }
      celdas = {}; c.data.forEach((x) => { celdas[llave(x.bombero_id, x.fecha)] = x; });
      // lo que aún no se guardó gana sobre lo que llegó del servidor
      pendientes.forEach((v, k) => { aplicarLocal(k, v); });
      cuadroCargado = true;
      return true;
    } catch (e) {
      fallo(Z.sinInstalar(e) ? 'Falta instalar el cuadro de Servi 10 en Supabase (archivo 35).' : 'No se pudo cargar el cuadro. Revise la conexión.');
      return false;
    } finally { if (vista === 'cuadro') pintarCuadro(); else if (vista === 'nomina') pintarNomina(); }
  };

  // Pone el valor en la casilla sin esperar al servidor
  const aplicarLocal = (k, valor) => {
    const [b, f] = k.split('|');
    if (!valor) { delete celdas[k]; return; }
    if (NOVEDADES[valor]) { celdas[k] = { bombero_id: b, fecha: f, turno_id: null, novedad: valor, tramos: null, horas: 0 }; return; }
    const t = turnos.find((x) => x.id === valor);
    if (t) celdas[k] = { bombero_id: b, fecha: f, turno_id: t.id, novedad: null, tramos: t.tramos, horas: t.horas };
  };
  const estadoGuardado = (t, mal = false) => { const e = $('#q-guardado'); e.textContent = t; e.classList.toggle('mal', mal); };
  const poner = (b, f, valor) => {
    const k = llave(b, f), act = celdas[k], actual = act ? (act.novedad || act.turno_id) : '';
    if (actual === (valor || '')) return false;
    if (candado) { avisar(ERRORES.HORARIO_BLOQUEADO, 'mal'); return false; }
    if (P.deFecha(b, f)) { avisar(ERRORES.PAGO_HECHO, 'mal'); return false; }
    if (protegida(b,f)) { avisar('Edite esta novedad desde Personal.', 'mal'); return false; }
    aplicarLocal(k, valor);
    pendientes.set(k, valor || '');
    estadoGuardado('Sin guardar…');
    clearTimeout(tGuardar); tGuardar = setTimeout(guardarPendientes, 700);
    return true;
  };
  const guardarPendientes = async () => {
    if (guardando || !pendientes.size) return;
    guardando = true;
    const lote = [...pendientes.entries()];
    estadoGuardado('Guardando…');
    try {
      await rpc('s10_guardar_cuadro', { p: lote.map(([k, valor]) => { const [bombero_id, fecha] = k.split('|'); return { bombero_id, fecha, valor }; }) });
      lote.forEach(([k, v]) => { if (pendientes.get(k) === v) pendientes.delete(k); });
      estadoGuardado(pendientes.size ? 'Sin guardar…' : 'Guardado ✓');
    } catch (e) {
      estadoGuardado('No se guardó', true);
      avisar(textoError(e), 'mal');
      lote.forEach(([k]) => pendientes.delete(k));
      await cargarCuadro();
    } finally {
      guardando = false;
      if (pendientes.size) { clearTimeout(tGuardar); tGuardar = setTimeout(guardarPendientes, 300); }
    }
  };
  // Pone o quita el candado de la quincena que se está viendo
  const moverCandado = async () => {
    if (moviendoCandado || !cuadroCargado || candado === undefined || cerrada()) return;
    const poner = !candado, x = q, b = $('[data-candado]');
    moviendoCandado = true; b.disabled = true;
    try {
      if (poner) {
        await guardarPendientes();
        if (guardando || pendientes.size) return avisar('Espere a que termine el guardado.', 'mal');
      }
      await rpc('s10_candado', { p_anio: x.anio, p_mes: x.mes, p_quincena: x.n, p_poner: poner });
      await cargarCuadro();
      avisar(poner ? 'Horario bloqueado.' : 'Horario desbloqueado: ya se puede cambiar.', 'ok');
    } catch (e) { avisar(textoError(e), 'mal'); }
    finally { moviendoCandado = false; b.disabled = false; }
  };
  window.addEventListener('beforeunload', (e) => { if (pendientes.size) { guardarPendientes(); e.preventDefault(); } });

  /* ---------- Cálculos de horas ---------- */
  // Recorre minuto a minuto los tramos de una casilla y reparte las horas
  const repartir = (c) => {
    const r = { total: 0, noc: 0, domfest: 0 };
    if (!c?.tramos) return r;
    const v = vigentes(c.fecha) || {};
    const nd = v.nocturno_desde ?? 19, nh = v.nocturno_hasta ?? 6;
    c.tramos.forEach((t) => {
      const ini = aMin(t.desde), dur = durTramo(t);
      for (let m = 0; m < dur; m += 15) {
        const abs = ini + m, dia = abs >= 1440 ? sumarDias(c.fecha, 1) : c.fecha, h = Math.floor((abs % 1440) / 60);
        r.total += 0.25;
        if (nd > nh ? (h >= nd || h < nh) : (h >= nd && h < nh)) r.noc += 0.25;
        if (esDomFest(dia)) r.domfest += 0.25;
      }
    });
    return r;
  };
  const resumenBombero = (b, dias) => {
    const r = { total: 0, noc: 0, domfest: 0, turnos: 0, DES: 0, VAC: 0, INC: 0, NR: 0, PER: 0, vacias: 0 };
    dias.forEach((f) => {
      const c = celdas[llave(b.id, f)];
      if (!c) { r.vacias++; return; }
      if (c.novedad) { r[c.novedad]++; return; }
      const x = repartir(c); r.total += x.total; r.noc += x.noc; r.domfest += x.domfest; r.turnos++;
    });
    return r;
  };
  const hhmm = (m) => hora12(`${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  // Días seguidos trabajando (contando la semana anterior a la quincena)
  const seguidos = (b, dias) => {
    let max = 0, run = 0, hasta = '';
    for (let f = sumarDias(dias[0], -7); f <= dias[dias.length - 1]; f = sumarDias(f, 1)) {
      const c = celdas[llave(b.id, f)];
      if (c?.turno_id) { run++; if (run > max && f >= dias[0]) { max = run; hasta = f; } } else run = 0;
    }
    return { max, hasta };
  };

  /* ---------- Pintar ---------- */
  const bomberosCuadro = (dias) => window.S10Personal.enCuadro(bomberos, dias, (id, f) => celdas[llave(id, f)]);
  const textoCelda = (c) => {
    if (!c) return { txt: '', st: '' };
    if (c.novedad) { const n = NOVEDADES[c.novedad]; return { txt: c.novedad, st: `--c:${n.c};--tx:${n.tx}` }; }
    const t = turnos.find((x) => x.id === c.turno_id);
    return { txt: t ? t.codigo : '?', st: `--c:${t ? t.color : '#999'};--tx:${t ? t.tx : '#fff'}` };
  };
  // En el cuadro solo se pintan estas; incapacidad, permiso y no remunerado se registran desde Personal
  const NOV_PINCEL = ['DES', 'VAC'];
  // Horario corto para los botones: 4am–1pm; el partido va en dos renglones
  const horaCorta = (h) => { const [a, m] = h.split(':').map(Number); return `${a % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${a % 24 < 12 ? 'am' : 'pm'}`; };
  const tramosCortos = (l) => l.map((x) => `${horaCorta(x.desde)}–${horaCorta(x.hasta)}`).join('\n');
  const pintarPincel = () => {
    const act = turnos.filter((t) => t.activo);
    const boton = (val, cod, titulo, st, corto = titulo) => `<button type="button" role="radio" aria-checked="${pincelSel === val}" data-pincel="${esc(val)}" style="${st}" title="${esc(titulo)}"><b>${esc(cod)}</b><small>${esc(corto)}</small></button>`;
    $('#pincel').innerHTML = act.map((t) => boton(t.id, t.codigo, textoTramos(t.tramos), `--c:${t.color};--tx:${t.tx}`, tramosCortos(t.tramos))).join('')
      + NOV_PINCEL.map((k) => boton(k, k, NOVEDADES[k].t, `--c:${NOVEDADES[k].c};--tx:${NOVEDADES[k].tx}`)).join('')
      + boton('', '⌫', 'Borrar', '--c:var(--sup);--tx:var(--tinta)');
    const s = pincelSel === null ? null : pincelSel === '' ? 'Borrar' : NOVEDADES[pincelSel]?.t || ('Turno ' + (turnos.find((t) => t.id === pincelSel)?.codigo || ''));
    $('#pincel-ayuda').textContent = s ? `Pintando: ${s}. Toque las casillas (en computador puede arrastrar).` : 'Elija un turno o una novedad y toque las casillas del cuadro.';
  };
  const pintarCuadro = () => {
    const trabado = cuadroCargado && !!candado, bc = $('[data-candado]');
    bc.hidden = !cuadroCargado || candado === undefined || cerrada();
    bc.classList.toggle('puesto', trabado);
    $('span', bc).textContent = trabado ? 'Desbloquear' : 'Bloquear horario';
    $('[data-vista="cuadro"]').classList.toggle('trabado', trabado || cerrada());
    $('#q-candado').hidden = !trabado || cerrada();
    if (trabado) $('#q-candado span').textContent = `${candado.puesto_por_nombre ? `Lo bloqueó ${candado.puesto_por_nombre}` : 'Está bloqueado'}. Para cambiarlo, toque «Desbloquear».`;
    $('[data-vaciar]').hidden = !cuadroCargado || trabado || cerrada();
    const { dias } = rangoQ();
    $('#q-nombre').textContent = `${q.n === 1 ? 'Primera' : 'Segunda'} quincena de ${MESES[q.mes - 1]}`;
    $('#q-rango').textContent = `${dias[0].slice(8)} al ${dias[dias.length - 1].slice(8)} de ${MESES[q.mes - 1]} de ${q.anio}`;
    pintarPincel();
    aplicarModo();
    if (!cargado || !cuadroCargado) { $('#cuadro').innerHTML = '<tbody><tr><td class="vacio">Cargando…</td></tr></tbody>'; $('#horas').innerHTML = '<p class="vacio">Cargando…</p>'; $('#q-avisos').innerHTML = ''; return; }
    const lista = bomberosCuadro(dias);
    if (!lista.length) {
      $('#cuadro').innerHTML = '<tbody><tr><td class="vacio">Primero agregue los bomberos en la pestaña "Personal".</td></tr></tbody>';
      $('#horas').innerHTML = '<p class="vacio">Primero agregue los bomberos en la pestaña "Bomberos".</p>'; $('#q-quien').innerHTML = '';
      $('#q-avisos').innerHTML = ''; return;
    }
    const hoy = Z.hoyStr();
    const cab = dias.map((f) => {
      const fe = festivo(f), w = diaSem(f);
      return `<th class="${w === 0 || fe ? 'dom' : ''}${f === hoy ? ' hoy' : ''}"${fe ? ` title="${esc(fe)}"` : ''}><small>${DIAS[w]}</small>${+f.slice(8)}${fe ? '<i>F</i>' : ''}</th>`;
    }).join('');
    const filas = lista.map((b) => {
      const r = resumenBombero(b, dias);
      return `<tr><th class="nom" scope="row"><span>${esc(b.nombre)}</span>${b.activo ? (esGerente(b) ? '<small>gerente</small>' : turnoFijoDe(b) ? `<small>fijo ${esc(turnoFijoDe(b).codigo)}</small>` : '') : '<small>retirado</small>'}</th>
        ${dias.map((f) => { const c = celdas[llave(b.id, f)], x = textoCelda(c); return `<td class="cel${esDomFest(f) ? ' dom' : ''}${pendientes.has(llave(b.id, f)) ? ' pend' : ''}" data-b="${b.id}" data-f="${f}"><span style="${x.st}">${esc(x.txt)}</span></td>`; }).join('')}
        <td class="tot"><b>${numH(r.total)}</b></td><td class="tot">${numH(r.noc)}</td><td class="tot">${numH(r.domfest)}</td><td class="tot">${r.DES}</td></tr>`;
    }).join('');
    const enTurno = dias.map((f) => `<td>${lista.filter((b) => celdas[llave(b.id, f)]?.turno_id).length}</td>`).join('');
    $('#cuadro').innerHTML = `<thead><tr><th class="nom">Bombero</th>${cab}<th class="tot" title="Horas trabajadas">Horas</th><th class="tot" title="Horas nocturnas">Noct.</th><th class="tot" title="Horas en domingo o festivo">Dom/F</th><th class="tot" title="Descansos">Desc.</th></tr></thead>
      <tbody>${filas}</tbody>
      <tfoot><tr class="cuenta"><th class="nom">En turno</th>${enTurno}<td colspan="4"></td></tr>
</tfoot>`;
    pintarAvisos(lista, dias);
    pintarHoras(lista, dias);
    $('[data-copiar]').hidden = trabado || cerrada() || esPrimeraQ();
    $('[data-auto]').hidden = trabado || cerrada();
    $('#cuadro').classList.toggle('bloqueado', trabado || cerrada());
    if (cerrada()) $('#q-avisos').innerHTML = `<div class="n-cerrada"><b>Quincena cerrada</b><span>La nómina de esta quincena ya se cerró: el cuadro no se puede cambiar.</span></div>`;
    const puestas = new Set(lista.flatMap((b) => dias.map((f) => celdas[llave(b.id, f)]?.novedad)));
    $('#leyenda').innerHTML = Object.entries(NOVEDADES).filter(([k]) => NOV_PINCEL.includes(k) || puestas.has(k)).map(([k, n]) => `<span><i style="--c:${n.c};--tx:${n.tx}">${k}</i>${n.t}</span>`).join('')
      + '<span><i class="lf">F</i>Festivo</span><span><i class="ld"></i>Domingo o festivo</span>';
  };
  const nomTurno = (c) => 'Turno ' + (turnos.find((t) => t.id === c.turno_id)?.codigo || '?');
  const diaTxt = (f) => `${DIAS[diaSem(f)]} ${+f.slice(8)}`;
  const pintarAvisos = (lista, dias) => {
    const A = window.S10Asignar, av = [], act = window.S10Personal.paraTurnos(lista);
    const res = new Map(act.map((b) => [b.id, resumenBombero(b, dias)]));
    const vacias = act.reduce((t, b) => t + res.get(b.id).vacias, 0);
    if (vacias) av.push(`Faltan <b>${plural(vacias, 'casilla', 'casillas')}</b> por llenar.`);
    // Cobertura por franja: basta 1 bombero; se avisa si no hay nadie o si pasan de 3
    const franjas = [], excesos = [];
    dias.forEach((f) => {
      if (!lista.some((b) => celdas[llave(b.id, f)])) return;
      const segs = lista.flatMap((b) => segmentos(b, f).map((x) => [x.a, x.z]));
      A.cobertura(segs).forEach((x) => {
        if (x.hay > 3) return excesos.push(`<b>${diaTxt(f)}</b> de ${hhmm(x.a)} a ${hhmm(x.z)} · ${x.hay} bomberos`);
        franjas.push(`<b>${diaTxt(f)}</b>: sin nadie de ${hhmm(x.a)} a ${hhmm(x.z)}`);
      });
    });
    if (excesos.length) av.push(`<strong class="s10-exceso">Exceso de capacidad · máximo 3 puestos</strong><ul class="s10-exceso">${excesos.map((x) => `<li>${x}</li>`).join('')}</ul>`);
    if (franjas.length) av.push(`Horas sin ningún bombero:<ul>${franjas.map((x) => `<li>${x}</li>`).join('')}</ul>`);
    // Descanso de menos de 8 horas entre un turno y el del día siguiente
    const cortos = [];
    act.forEach((b) => dias.forEach((f) => {
      const c = celdas[llave(b.id, f)], p = celdas[llave(b.id, sumarDias(f, -1))];
      if (!c?.tramos || !p?.tramos) return;
      const m = A.descansoEntre(p.tramos, c.tramos);
      if (m < A.DESCANSO_MIN) cortos.push(`<b>${esc(b.nombre)}</b>: descanso menor a 8 h (${numH(Math.max(0, m) / 60)} h) entre ${nomTurno(p)} del ${diaTxt(sumarDias(f, -1))} y ${nomTurno(c)} del ${diaTxt(f)}`);
    }));
    if (cortos.length) av.push(`Descanso entre turnos:<ul>${cortos.map((x) => `<li>${x}</li>`).join('')}</ul>`);
    // Descansos de la quincena (solo si el bombero ya está completo y no tiene otras novedades)
    const [desMin, desMax] = A.descansosMeta(dias.length);
    act.forEach((b) => {
      const r = res.get(b.id);
      if (!r.vacias && !(r.VAC + r.INC + r.NR + r.PER) && (r.DES < desMin || r.DES > desMax)) av.push(`<b>${esc(b.nombre)}</b> tiene ${plural(r.DES, 'descanso', 'descansos')} en la quincena (lo acordado son ${desMin === desMax ? desMin : `${desMin} o ${desMax}`}).`);
      const s = seguidos(b, dias);
      if (r.total > A.MAX_HORAS) av.push(`<strong class="s10-exceso">${esc(b.nombre)} acumula ${numH(r.total)} h. Máximo quincenal de ${A.MAX_HORAS} h.</strong>`);
      if (s.max > A.MAX_RACHA) av.push(`<b>${esc(b.nombre)}</b> trabaja ${s.max} días seguidos sin descanso (hasta el ${+s.hasta.slice(8)}).`);
    });
    $('#q-avisos').innerHTML = !av.length ? (vacias === 0 ? '<div class="cuadre cuadre--ok"><b>Cuadro completo</b></div>' : '')
      : `<details class="cuadre ${excesos.length ? 's10-exceso' : 'cuadre--amb'} avisos"><summary><b>Revise el cuadro</b><span>${plural(av.length, 'aviso', 'avisos')} · toque para ver</span></summary>${av.map((x) => `<p>${x}</p>`).join('')}</details>`;
  };

  /* ---------- Vista por horas: los días arriba, las horas hacia abajo ----------
     Cada bombero es una barra de su color en las horas que cubre. Si dos están a la misma hora,
     se ven lado a lado. Se elige el bombero, luego el horario, y se tocan los días. */
  let modoC = localStorage.getItem('s10_vista') === 'tabla' ? 'tabla' : 'horas', quien = null;
  const COL_P = ['#d9261c', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#475569', '#b45309', '#0f766e', '#9333ea'];
  const colorP = (b) => {
    const ord = [...bomberos].sort((x, y) => x.nombre.localeCompare(y.nombre) || x.id.localeCompare(y.id));
    return COL_P[Math.max(0, ord.findIndex((x) => x.id === b.id)) % COL_P.length];
  };
  const nombreCorto = (b) => b.nombre.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || b.nombre;
  // Pedazos de un día que cubre un bombero, en minutos desde las 0 horas (incluye la noche que viene del día anterior)
  const segmentos = (b, f) => {
    const out = [], c = celdas[llave(b.id, f)], p = celdas[llave(b.id, sumarDias(f, -1))];
    (c?.tramos || []).forEach((t) => { const a = aMin(t.desde), d = durTramo(t); out.push({ a, z: Math.min(a + d, 1440), c }); });
    (p?.tramos || []).forEach((t) => { const a = aMin(t.desde), d = durTramo(t); if (a + d > 1440) out.push({ a: 0, z: a + d - 1440, c: p, sigue: true }); });
    return out;
  };
  const aplicarModo = () => {
    $$('[data-solo-horas]').forEach((x) => { x.hidden = modoC !== 'horas'; });
    $$('[data-solo-tabla]').forEach((x) => { x.hidden = modoC !== 'tabla'; });
    $$('[data-vista-c]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.vistaC === modoC)));
  };
  const pintarQuien = (lista) => {
    const act = window.S10Personal.paraTurnos(lista);
    if (quien && !act.some((b) => b.id === quien)) quien = null;
    const { dias } = rangoQ();
    $('#q-quien').innerHTML = act.map((b) => {
      const r = resumenBombero(b, dias);
      return `<button type="button" role="radio" aria-checked="${quien === b.id}" data-quien-h="${b.id}" style="--c:${colorP(b)}">
        <i aria-hidden="true"></i><span><b>${esc(nombreCorto(b))}</b><small>${plural(r.turnos, 'turno', 'turnos')} · ${numH(r.total)} h</small></span></button>`;
    }).join('') || '<p class="ayuda">Primero agregue los bomberos en la pestaña "Bomberos".</p>';
  };
  const ayudaHoras = () => {
    if (modoC !== 'horas') return;
    const b = bomberos.find((x) => x.id === quien);
    const s = pincelSel === null ? null : pincelSel === '' ? 'borrar' : NOVEDADES[pincelSel]?.t.toLowerCase() || ('el turno ' + (turnos.find((t) => t.id === pincelSel)?.codigo || ''));
    $('#pincel-ayuda').innerHTML = !b ? 'Toque arriba el bombero que va a programar.'
      : s === null ? `Ahora elija el horario de <b>${esc(nombreCorto(b))}</b>.`
      : `<b>3.</b> Toque los días para ${s === 'borrar' ? 'borrarle lo que tenga a' : 'poner a'} <b>${esc(nombreCorto(b))}</b>${s === 'borrar' ? '' : ' en ' + esc(s)}. Si toca un día que ya tiene eso, se quita.`;
    if (!b || s === null) $('#pincel-ayuda').innerHTML += ' <span class="hm-tip">Toque una casilla del cuadro para ver quién cubre esa hora.</span>';
  };
  /* Mapa de calor: una fila por hora de 4 a. m. a 10 p. m., una columna por día y en cada casilla
     cuántos bomberos cubren esa hora completa (color tipo semáforo). */
  const H_INI = 4, H_FIN = 22, SOLO_HASTA = 6; // de 4 a 6 a. m. se permite un bombero solo
  const sufijo = (h) => (h < 12 || h === 24 ? 'a. m.' : h === 12 ? 'm.' : 'p. m.');
  const n12 = (h) => h % 12 || 12;
  const franjaTxt = (h) => sufijo(h) === sufijo(h + 1) ? `${n12(h)}–${n12(h + 1)} ${sufijo(h)}` : `${n12(h)} ${sufijo(h)}–${n12(h + 1)} ${sufijo(h + 1)}`;
  const franjaCorta = (h) => `${n12(h)} ${h === 12 ? 'm' : h < 12 ? 'am' : 'pm'}`; // en celular: la hora en que empieza
  // Quién cubre cada hora de un día: completa (cuenta) o solo una parte (se nombra, no cuenta)
  const quienesHora = (lista, f, h) => {
    const a = h * 60, z = a + 60, out = [];
    lista.forEach((b) => {
      const segs = segmentos(b, f).filter((x) => x.a < z && x.z > a);
      if (!segs.length) return;
      const min = segs.reduce((t, x) => t + Math.min(z, x.z) - Math.max(a, x.a), 0);
      out.push({ b, segs, c: segs[0].c, completa: min >= 60, sigue: segs[0].sigue });
    });
    return out;
  };
  // Se conserva el conteo de horas completas salvo cuando hay un pico de sobrecupo.
  const ocupacion = (qs, h) => {
    const cambios = new Int16Array(61);
    for (const x of qs) for (const s of x.segs) {
      cambios[Math.max(0, s.a - h * 60)]++;
      cambios[Math.min(60, s.z - h * 60)]--;
    }
    let pico = 0, presentes = 0;
    for (const delta of cambios) { presentes += delta; pico = Math.max(pico, presentes); }
    return pico > 3 ? pico : qs.filter((x) => x.completa).length;
  };
  const nivel = (n, h, domFest) => (n === 0 ? 'cero' : n === 1 ? (domFest || h < SOLO_HASTA ? 'solo-ok' : 'solo') : n === 2 ? 'ideal' : n === 3 ? 'mas' : 'exceso');
  const pintarHoras = (lista, dias) => {
    pintarQuien(lista);
    ayudaHoras();
    const hoy = Z.hoyStr(), horas = Array.from({ length: H_FIN - H_INI }, (_, i) => H_INI + i);
    const algo = (f) => lista.some((b) => segmentos(b, f).length);
    const cab = dias.map((f) => {
      const fe = festivo(f), w = diaSem(f);
      return `<button type="button" class="hm-dia${w === 0 || fe ? ' dom' : ''}${f === hoy ? ' hoy' : ''}" data-dia-h="${f}"${fe ? ` title="${esc(fe)}"` : ''}><small>${DIAS[w]}</small><b>${+f.slice(8)}</b>${fe ? '<i>F</i>' : ''}</button>`;
    }).join('');
    const filas = horas.map((h) => `<div class="hm-h${h < SOLO_HASTA ? ' solo-ok' : ''}"><span class="larga">${franjaTxt(h)}</span><span class="corta">${franjaCorta(h)}</span></div>` + dias.map((f) => {
      const qs = quienesHora(lista, f, h), n = ocupacion(qs, h);
      const mio = quien && qs.some((x) => x.b.id === quien);
      const cls = algo(f) ? nivel(n, h, esDomFest(f)) : 'nada';
      return `<button type="button" class="hm-c hm-c--${cls}${mio ? ' mio' : ''}${esDomFest(f) ? ' dom' : ''}" data-dia-h="${f}" data-h="${h}" aria-label="${esc(`${diaTxt(f)}, ${franjaTxt(h)}: ${n > 3 ? 'Exceso de capacidad · pico de ' : ''}${plural(n, 'bombero', 'bomberos')}`)}">${algo(f) ? n : ''}</button>`;
    }).join('')).join('');
    const pie = dias.map((f) => {
      const ns = lista.map((b) => [b, celdas[llave(b.id, f)]]).filter(([, c]) => c?.novedad);
      return `<div class="hm-nov">${ns.map(([b, c]) => `<span style="--c:${NOVEDADES[c.novedad].c};--tx:${NOVEDADES[c.novedad].tx}" title="${esc(b.nombre)}: ${NOVEDADES[c.novedad].t}"><b>${c.novedad}</b>${esc(nombreCorto(b))}</span>`).join('')}</div>`;
    }).join('');
    const hz = $('#horas');
    hz.style.setProperty('--n', dias.length);
    hz.innerHTML = `<div class="hm-esq">Hora</div>${cab}${filas}<div class="hm-esq hm-esq--pie"><span>Novedades</span></div>${pie}`;
    $('#hm-ley').innerHTML = `<span><i class="hm-c--cero">0</i>Sin cobertura</span><span><i class="hm-c--solo">1</i>Solo</span><span><i class="hm-c--solo-ok">1</i>Solo de 4 a 6 a. m. o en domingo o festivo (permitido)</span><span><i class="hm-c--ideal">2</i>Ideal</span><span><i class="hm-c--mas">3</i>Refuerzo</span><span><i class="hm-c--exceso">4+</i>Exceso de capacidad</span>`;
    cerrarPop();
  };
  // Ventanita con quién cubre una hora (al pasar el mouse o al tocar)
  let popDe = null, popFijo = false; // fijo: se abrió tocando (no solo pasando el mouse)
  const cerrarPop = () => { const p = $('#hm-pop'); if (p) p.hidden = true; popDe = null; popFijo = false; };
  const abrirPop = (cel, fijo = false) => {
    const f = cel.dataset.diaH, h = Number(cel.dataset.h), p = $('#hm-pop');
    const lista = bomberosCuadro(rangoQ().dias), qs = quienesHora(lista, f, h), n = ocupacion(qs, h);
    const turnoTxt = (c) => { const t = turnos.find((x) => x.id === c.turno_id); return t ? `Turno ${t.codigo}${t.nombre ? ' · ' + t.nombre : ''} (${textoTramos(c.tramos || t.tramos)})` : ''; };
    p.innerHTML = `<b>${esc(diaTxt(f))} · ${franjaTxt(h)}</b><small${n > 3 ? ' class="s10-exceso"' : ''}>${n > 3 ? 'Exceso de capacidad · pico de ' : ''}${n ? plural(n, 'bombero', 'bomberos') : 'Sin cobertura'}</small>
      ${qs.length ? `<ul>${qs.map((x) => `<li${x.b.id === quien ? ' class="mio"' : ''}><i style="--c:${colorP(x.b)}"></i><span><b>${esc(x.b.nombre)}</b><small>${esc(turnoTxt(x.c))}${x.sigue ? ' · viene de la noche anterior' : ''}${x.completa ? '' : ' · solo parte de la hora'}</small></span></li>`).join('')}</ul>` : ''}`;
    p.hidden = false; popDe = cel; popFijo = fijo;
    const r = cel.getBoundingClientRect(), w = p.offsetWidth, alto = p.offsetHeight;
    let x = r.left + r.width / 2 - w / 2, y = r.bottom + 6;
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    // la barra de pestañas de abajo (en celular) también tapa
    const abajo = [...document.querySelectorAll('nav, .pestanas, .tabs')].map((x) => x.getBoundingClientRect()).filter((b) => b.height && b.bottom >= innerHeight - 1 && b.top > innerHeight / 2).reduce((m, b) => Math.min(m, b.top), innerHeight);
    if (y + alto > abajo - 8) y = Math.max(8, r.top - alto - 6);
    p.style.left = x + 'px'; p.style.top = y + 'px';
  };
  const tocarDia = (f) => {
    if (cerrada()) return avisar('Esta quincena ya está cerrada en la nómina: no se puede cambiar.', 'mal');
    if (candado) return avisar(ERRORES.HORARIO_BLOQUEADO, 'mal');
    if (!quien) return avisar('Primero elija el bombero (paso 1).');
    if (pincelSel === null) return avisar('Ahora elija el horario o la novedad (paso 2).');
    const c = celdas[llave(quien, f)], act = c ? (c.novedad || c.turno_id) : '';
    poner(quien, f, act === pincelSel ? '' : pincelSel);
    pintarCuadro();
  };

  /* ---------- Copiar la quincena anterior ---------- */
  // Copia día por día corriendo el patrón: el día 1 de esta quincena toma lo del día 1 de la anterior, etc.
  const copiarAnterior = () => {
    if (P.hayPagos()) return avisar(CON_PAGOS, 'mal');
    const { dias } = rangoQ(), ant = rangoQ(moverQ(q, -1)).dias;
    const lista = paraTurnos();
    const ocupadas = lista.reduce((t, b) => t + dias.filter((f) => celdas[llave(b.id, f)]).length, 0);
    abrir(`<h2 id="dlg-t">¿Copiar la quincena anterior?</h2>
      <p>Cada bombero queda con los mismos turnos y descansos que tuvo en la quincena anterior, día por día (el día 1 de esta copia el primer día de aquella).${ocupadas ? `\n\nOjo: ya hay ${plural(ocupadas, 'casilla llena', 'casillas llenas')} en esta quincena. Solo se llenan las vacías.` : ''}</p>
      <p>Las vacaciones, incapacidades y permisos no se copian.</p>${pie('Copiar')}`, async () => {
      const r = await sb.from('s10_cuadro').select('bombero_id, fecha, turno_id, novedad').gte('fecha', ant[0]).lte('fecha', ant[ant.length - 1]);
      if (r.error) throw r.error;
      const prev = {}; r.data.forEach((x) => { prev[llave(x.bombero_id, x.fecha)] = x; });
      let n = 0;
      lista.forEach((b) => dias.forEach((f, i) => {
        if (celdas[llave(b.id, f)]) return;
        const p = prev[llave(b.id, ant[i % ant.length])];
        if (!p) return;
        const valor = p.turno_id ? (turnos.find((t) => t.id === p.turno_id && t.activo) ? p.turno_id : null) : p.novedad === 'DES' ? 'DES' : null;
        if (valor && poner(b.id, f, valor)) n++;
      }));
      pintarCuadro();
      await guardarPendientes();
      avisar(n ? `Se copiaron ${plural(n, 'casilla', 'casillas')}.` : 'No había nada para copiar.', n ? 'ok' : '');
    }, true);
  };

  const CON_PAGOS = 'En esta quincena ya hay pagos marcados: el cuadro completo no se puede copiar, vaciar ni asignar de nuevo. Cambie a mano los turnos de quien falta por pagar.';

  /* ---------- Asignación automática (reglas en js/servi10/asignar.js) ---------- */
  const vaciarHorario = async () => {
    if (!cuadroCargado || cerrada()) return;
    if (P.hayPagos()) return avisar(CON_PAGOS, 'mal');
    await guardarPendientes();
    if (guardando || pendientes.size) return avisar('Espere a que termine el guardado.', 'mal');
    const { desde, hasta } = rangoQ();
    const filas = Object.values(celdas).filter(c => c.fecha >= desde && c.fecha <= hasta);
    if (!filas.length) return avisar('El horario ya está vacío.');
    const base = filas.filter(c => c.turno_id || c.novedad === 'DES');
    const manuales = filas.filter(c => !protegida(c.bombero_id,c.fecha));
    const extras = manuales.length - base.length;
    abrir(`<h2 id="dlg-t">¿Vaciar horario?</h2>
      <p>Del <b>${fechaTxt(desde)}</b> al <b>${fechaTxt(hasta)}</b>, para todos los bomberos.</p>
      <p>Se borrarán los turnos y descansos (DES) de ${plural(base.length, 'casilla', 'casillas')}. Esta acción no se puede deshacer.</p>
      ${extras ? `<label><input type="checkbox" id="vaciar-todo"> Borrar también las novedades manuales del cuadro (${extras})</label>` : ''}
      <p>Las novedades registradas desde Personal se conservan.</p>${pie('Vaciar horario')}`, async g => {
      if (cerrada() || !cuadroCargado || rangoQ().desde !== desde || guardando || pendientes.size)
        return avisar('El cuadro cambió. Revíselo antes de vaciarlo.', 'mal');
      const lote = $('#vaciar-todo', g)?.checked ? manuales : base;
      if (!lote.length) return avisar('Se conservaron las novedades. No hubo cambios.');
      await rpc('s10_guardar_cuadro', { p: lote.map(({ bombero_id, fecha }) => ({ bombero_id, fecha, valor: '' })) });
      if (rangoQ().desde !== desde) return;
      lote.forEach(c => aplicarLocal(llave(c.bombero_id, c.fecha), ''));
      pincelSel = null;
      pintarCuadro();
      estadoGuardado('Guardado ✓');
      avisar(`Se borraron ${plural(lote.length, 'casilla', 'casillas')} del horario.`, 'ok');
    }, true);
  };

  // Domingos y festivos de las cinco semanas anteriores en que descansó, para que se roten
  const domingosDescansados = (desde, casilla) => Array.from({ length: 35 }, (_, i) => sumarDias(desde, -i - 1))
    .filter((f) => esDomFest(f) && casilla(f)?.novedad === 'DES');
  const asignacionAutomatica = () => {
    const A = window.S10Asignar; if (!A) return avisar('No se pudo cargar la asignación automática.', 'mal');
    if (cerrada()) return avisar('Esta quincena ya está cerrada en la nómina: no se puede cambiar.', 'mal');
    if (P.hayPagos()) return avisar(CON_PAGOS, 'mal');
    const { dias } = rangoQ(), lista = paraTurnos();
    if (!lista.length) return avisar('Primero agregue los bomberos en la pestaña "Bomberos".', 'mal');
    if (!A.usables(turnos).length) return avisar('Agregue al menos un turno en la pestaña "Turnos".', 'mal');
    const enContrato = (b, f) => (!b.fecha_ingreso || f >= b.fecha_ingreso) && (!b.retiro || f <= b.retiro);
    // moverDes: los descansos ya pintados se vuelven a repartir junto con los turnos
    let moverDes = false;
    const desFijo = (id, f) => !moverDes && celdas[llave(id, f)]?.novedad === 'DES';
    const libre = (b, f) => { const nov = celdas[llave(b.id, f)]?.novedad; return enContrato(b, f) && (!nov || (nov === 'DES' && moverDes)); };
    const porId = new Map(lista.map((b) => [b.id, b]));
    const hacer = async () => {
      const ant = sumarDias(dias[0], -1);
      const r = A.asignar({
        dias, personas: lista, turnos, noc: nocturnasTurno, vuelta: q.anio * 24 + (q.mes - 1) * 2 + q.n - 1,
        libre: (id, f) => libre(porId.get(id), f),
        fijo: (id) => porId.get(id).turno_fijo,
        esDescanso: desFijo,
        desYa: (id) => dias.filter((f) => desFijo(id, f)).length,
        ayer: (id) => celdas[llave(id, ant)]?.tramos || null,
        racha: (id) => { let n = 0; for (let f = ant; n < 7 && celdas[llave(id, f)]?.turno_id; f = sumarDias(f, -1)) n++; return n; },
        domingosAntes: (id) => domingosDescansados(dias[0], (f) => celdas[llave(id, f)]),
        domingo: (f) => diaSem(f) === 0, domFest: esDomFest,
      });
      if (r.error) return avisar('No se modificó el cuadro. Agregue al menos un turno en la pestaña "Turnos".', 'mal');
      let n = 0;
      lista.forEach((b) => dias.forEach((f) => { if (libre(b, f) && r.plan[llave(b.id, f)] && poner(b.id, f, r.plan[llave(b.id, f)])) n++; }));
      pintarCuadro();
      await guardarPendientes();
      const sin = r.sinDes.map((x) => `${nombreCorto(porId.get(x.id))} (le ${x.faltan === 1 ? 'falta 1 descanso' : 'faltan ' + x.faltan + ' descansos'})`);
      const menos = r.cortos.map((x) => `${nombreCorto(porId.get(x.id))} (${numH(x.horas)} de ${x.meta} h)`);
      const malo = [sin.length ? `no hubo días con gente suficiente para los descansos de: ${sin.join(', ')}` : '', menos.length ? `con estos turnos no completan sus horas: ${menos.join(', ')}` : ''].filter(Boolean);
      avisar(malo.length ? `Cuadro asignado, pero ${malo.join('; ')}.` : n ? `Cuadro asignado: ${plural(n, 'casilla', 'casillas')}. Revise los avisos.` : 'El cuadro ya estaba así: no hubo cambios.', malo.length ? 'mal' : 'ok');
    };
    const trabajo = lista.reduce((t, b) => t + dias.filter((f) => celdas[llave(b.id, f)]?.turno_id).length, 0);
    const descansos = lista.reduce((t, b) => t + dias.filter((f) => celdas[llave(b.id, f)]?.novedad === 'DES').length, 0);
    const [desMin, desMax] = A.descansosMeta(dias.length);
    const reglas = `<p>Cada bombero queda con ${A.MAX_HORAS} horas y ${desMin === desMax ? desMin : `${desMin} o ${desMax}`} descansos, sin turnos de más de 10 horas.</p>`;
    if (!trabajo) return hacer().catch((e) => avisar(textoError(e), 'mal'));
    abrir(`<h2 id="dlg-t">¿Asignar el cuadro automáticamente?</h2>
      <p>Ya hay ${plural(trabajo, 'turno de trabajo pintado', 'turnos de trabajo pintados')} en esta quincena: se van a reemplazar por la asignación automática.</p>
      <p>Se respetan las casillas con <b>VAC</b>, <b>INC</b>, <b>NR</b> y <b>PER</b>.</p>
      ${lista.some(turnoFijoDe) ? `<p>Con turno fijo: <b>${lista.filter(turnoFijoDe).map((b) => `${esc(nombreCorto(b))} (${esc(turnoFijoDe(b).codigo)})`).join(', ')}</b>.</p>` : ''}
      ${descansos ? `<label class="marca"><input type="checkbox" id="mover-des" checked><span>Repartir también los descansos (DES), dos personas cada domingo y festivo. Quite la marca si pintó descansos a mano que no se deben mover.</span></label>` : ''}${reglas}${pie('Asignar')}`, (g) => { moverDes = !!$('#mover-des', g)?.checked; return hacer(); }, true);
  };

  /* ---------- Excel ---------- */
  const exportarExcel = () => {
    const X = window.ParqExcel; if (!X || !window.S10ExcelCuadro) return avisar('No se pudo preparar el Excel.', 'mal');
    const { dias } = rangoQ(), lista = bomberosCuadro(dias);
    const usados = new Set(lista.flatMap((b) => dias.map((f) => celdas[llave(b.id, f)]?.turno_id)).filter(Boolean));
    const novUsadas = new Set(lista.flatMap((b) => dias.map((f) => celdas[llave(b.id, f)]?.novedad)).filter(Boolean));
    const ROJO = { fondo: '#fde8e8', letra: '#7a1016' }; // encabezado de domingos y festivos en «Por horas»
    // La hoja que se entrega: blanco y grises con los descansos en amarillo, solo con los turnos y novedades que se usaron
    const horario = window.S10ExcelCuadro.hoja({
      periodo: `${$('#q-nombre').textContent} de ${q.anio}`,
      dias: dias.map((f) => ({ ...window.S10ExcelCuadro.fechaDia(f), sombra: esDomFest(f) })),
      filas: lista.map((b) => ({ nombre: b.nombre, celdas: dias.map((f) => {
        const c = celdas[llave(b.id, f)]; if (!c) return null;
        return c.novedad ? { codigo: c.novedad, tipo: 'novedad' } : { codigo: textoCelda(c).txt, tipo: 'turno', tramos: c.tramos || turnos.find((t) => t.id === c.turno_id)?.tramos };
      }) })),
      novedades: Object.entries(NOVEDADES).filter(([k]) => novUsadas.has(k)).map(([k, n]) => ({ codigo: k, texto: n.t })),
    });
    // Los totales van aparte para que el horario quede limpio
    const totales = {
      nombre: 'Horas', imprime: true, titulo: `EDS Servi 10 · Horas por bombero · ${$('#q-nombre').textContent} de ${q.anio}`,
      columnas: [{ t: 'Bombero', ancho: 28 }, ...[['Horas', 9], ['Nocturnas', 11], ['Dom/Festivo', 12], ['Descansos', 11], ['Vacaciones', 11], ['Incapacidad', 12], ['No remun.', 11], ['Permisos', 10]]
        .map(([t, ancho]) => ({ t, tipo: 'num', ancho }))].map((c) => ({ ...c, fondo: '#f2f2f2', letra: '#000000' })),
      filas: lista.map((b) => { const r = resumenBombero(b, dias); return [b.nombre, r.total, r.noc, r.domfest, r.DES, r.VAC, r.INC, r.NR, r.PER]; }),
    };
    // El mismo cuadro por horas de la pantalla: cuántos bomberos hay en cada hora, con sus colores, y abajo las novedades
    const NIVEL = { cero: ['#d9261c', '#ffffff'], solo: ['#f5b301', '#3b2a00'], 'solo-ok': ['#c7d2de', '#1e293b'], ideal: ['#22a352', '#ffffff'], mas: ['#1d6fd8', '#ffffff'], exceso: ['#7f1d1d', '#ffffff'], nada: ['#eceff1', '#1e293b'] };
    const color = (n, v) => ({ v, fondo: NIVEL[n][0], letra: NIVEL[n][1], negrita: true });
    const gente = dias.map((f) => lista.some((b) => segmentos(b, f).length));
    const novs = dias.map((f) => lista.map((b) => [b, NOVEDADES[celdas[llave(b.id, f)]?.novedad], celdas[llave(b.id, f)]?.novedad]).filter((x) => x[1]));
    const ley = [['cero', '0', 'Sin nadie'], ['solo', '1', 'Uno solo'], ['solo-ok', '1', 'Uno solo (permitido)'], ['ideal', '2', 'Ideal'], ['mas', '3', 'Refuerzo'], ['exceso', '4+', 'Exceso']];
    const leyH = [0, 1].map((r) => { const f = ['']; ley.slice(r * 3, r * 3 + 3).forEach(([n, v, t], i) => { f[1 + i * 5] = color(n, v); f[2 + i * 5] = t; }); return f; });
    const porHoras = {
      nombre: 'Por horas', titulo: `EDS Servi 10 · Bomberos por hora · ${$('#q-nombre').textContent} de ${q.anio}`, arriba: leyH, alto: 21, altoCab: 34, fijaNombre: true, imprime: true,
      columnas: [{ t: 'Hora', ancho: 19 }, ...dias.map((f) => ({ t: Object.values(window.S10ExcelCuadro.fechaDia(f)).join('\n') + (festivo(f) ? ' F' : ''), ajusta: true, tipo: 'num', ancho: 10.5, ...(diaSem(f) === 0 || festivo(f) ? ROJO : { fondo: '#1f2937', letra: '#ffffff' }) }))],
      filas: [
        ...Array.from({ length: H_FIN - H_INI }, (_, i) => H_INI + i).map((h) => [franjaTxt(h), ...dias.map((f, i) => {
          if (!gente[i]) return color('nada', '');
          const n = ocupacion(quienesHora(lista, f, h), h);
          return color(nivel(n, h, esDomFest(f)), n);
        })]), [],
        ...Array.from({ length: Math.max(0, ...novs.map((x) => x.length)) }, (_, r) => [r ? '' : 'Novedades', ...novs.map((x) => (x[r] ? { v: `${x[r][2]} ${nombreCorto(x[r][0])}`, fondo: x[r][2] === 'DES' ? window.S10ExcelCuadro.DESCANSO : x[r][1].c, letra: x[r][2] === 'DES' ? '#000000' : x[r][1].tx, negrita: true, encoge: true } : ''))]),
      ],
    };
    const tabla = {
      nombre: 'Turnos', columnas: [{ t: 'Código', ancho: 8 }, { t: 'Nombre', ancho: 18 }, { t: 'Horario', ancho: 36 }, { t: 'Horas', tipo: 'num', ancho: 8 }].map((c) => ({ ...c, fondo: '#f2f2f2', letra: '#000000' })),
      filas: [...turnos.filter((t) => t.activo || usados.has(t.id)).map((t) => [{ v: t.codigo, negrita: true }, t.nombre, textoTramos(t.tramos), Number(t.horas)]), [],
        ...Object.entries(NOVEDADES).map(([k, n]) => [{ v: k, negrita: true }, n.t])],
    };
    const bytes = X.libro([horario, totales, porHoras, tabla]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `servi10-cuadro-${q.anio}-${String(q.mes).padStart(2, '0')}-Q${q.n}.xlsx`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  /* ---------- Eventos del cuadro ---------- */
  const eventosCuadro = () => {
    $('#pincel').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-pincel]'); if (!b) return;
      pincelSel = pincelSel === b.dataset.pincel ? null : b.dataset.pincel;
      pintarPincel(); ayudaHoras();
    });
    $$('[data-q]').forEach((b) => b.addEventListener('click', () => {
      if (Number(b.dataset.q) < 0 && esPrimeraQ()) return;
      irAQuincena(moverQ(q, Number(b.dataset.q)));
    }));
    $('[data-excel]').addEventListener('click', exportarExcel);
    // Vista por horas
    $('#q-vista').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-vista-c]'); if (!b) return;
      modoC = b.dataset.vistaC; localStorage.setItem('s10_vista', modoC); pintarCuadro();
    });
    $('#q-quien').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-quien-h]'); if (!b) return;
      quien = quien === b.dataset.quienH ? null : b.dataset.quienH; pintarCuadro();
    });
    // Mapa de calor: el día de arriba aplica lo elegido; una casilla muestra quién está (o aplica, si ya eligió bombero y horario)
    const hm = $('#horas');
    hm.addEventListener('click', (ev) => {
      const c = ev.target.closest('[data-dia-h]'); if (!c) return;
      if (!c.dataset.h || (quien && pincelSel !== null)) { cerrarPop(); tocarDia(c.dataset.diaH); return; }
      if (popDe === c && popFijo) cerrarPop(); else abrirPop(c, true);
    });
    hm.addEventListener('pointerover', (ev) => { if (ev.pointerType !== 'mouse') return; const c = ev.target.closest('.hm-c'); if (c && c !== popDe && !popFijo) abrirPop(c); });
    hm.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse' && !popFijo) cerrarPop(); });
    document.addEventListener('pointerdown', (ev) => { if (popDe && !ev.target.closest('.hm-c, #hm-pop')) cerrarPop(); });
    window.addEventListener('scroll', cerrarPop, { passive: true });
    $('[data-candado]').addEventListener('click', moverCandado);
    $('[data-copiar]').addEventListener('click', copiarAnterior);
    $('[data-auto]').addEventListener('click', asignacionAutomatica);
    $('[data-vaciar]').addEventListener('click', vaciarHorario);
    // Pintar: tocar una casilla, o arrastrar con el mouse
    let arrastrando = false;
    const pintarCelda = (td) => {
      if (!td || pincelSel === null) return;
      if (poner(td.dataset.b, td.dataset.f, pincelSel)) {
        const x = textoCelda(celdas[llave(td.dataset.b, td.dataset.f)]);
        td.innerHTML = `<span style="${x.st}">${esc(x.txt)}</span>`; td.classList.add('pend');
      }
    };
    const tabla = $('#cuadro');
    tabla.addEventListener('pointerdown', (ev) => {
      const td = ev.target.closest('td.cel'); if (!td) return;
      if (cerrada()) { avisar('Esta quincena ya está cerrada en la nómina: no se puede cambiar.', 'mal'); return; }
      if (candado) { avisar(ERRORES.HORARIO_BLOQUEADO, 'mal'); return; }
      if (pincelSel === null) { avisar('Primero elija arriba un turno o una novedad.'); return; }
      if (ev.pointerType === 'mouse') { arrastrando = true; ev.preventDefault(); }
      pintarCelda(td);
    });
    tabla.addEventListener('pointerover', (ev) => { if (arrastrando) pintarCelda(ev.target.closest('td.cel')); });
    document.addEventListener('pointerup', () => { if (arrastrando) { arrastrando = false; pintarCuadro(); } });
    // Al soltar el pincel con el teclado: Enter en una casilla
    tabla.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { pintarCelda(ev.target.closest('td.cel')); } });
    // Cuando termina de guardar, recalcular totales y avisos
    let tTot = 0;
    tabla.addEventListener('pointerup', () => { clearTimeout(tTot); tTot = setTimeout(() => { if (!arrastrando) pintarCuadro(); }, 400); });
  };

  /* =========================================================
     VACACIONES
     ========================================================= */
  let vacs = [], nrs = [], ajustes = [], vacCargado = false;
  const habil = (f) => diaSem(f) !== 0 && !festivo(f);
  const fechaCorta = (f) => `${+f.slice(8)} ${MESES[+f.slice(5, 7) - 1].slice(0, 3)} ${f.slice(0, 4)}`;
  // Días entre dos fechas en año de 360 días (cada mes de 30), contando ambos extremos
  const dias360 = (a, b) => {
    const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
    return (y2 - y1) * 360 + (m2 - m1) * 30 + (Math.min(d2, 30) - Math.min(d1, 30)) + 1;
  };
  const saldoVac = (b) => {
    const hoy = Z.hoyStr();
    const fin = b.retiro && b.retiro < hoy ? b.retiro : hoy;
    const mias = vacs.filter((x) => x.bombero_id === b.id).map((x) => x.fecha);
    const tomados = mias.filter((f) => f <= hoy && habil(f)).length;
    const programados = mias.filter((f) => f > hoy && habil(f)).length;
    const ajuste = ajustes.filter((x) => x.bombero_id === b.id).reduce((t, x) => t + Number(x.dias), 0);
    if (!b.fecha_ingreso) return { sinIngreso: true, tomados, programados, ajuste, mias };
    const nr = nrs.filter((x) => x.bombero_id === b.id && x.fecha >= b.fecha_ingreso && x.fecha <= fin).length;
    const trabajados = Math.max(0, dias360(b.fecha_ingreso, fin) - nr);
    const ganados = trabajados * 15 / 360;
    return { ganados, tomados, programados, ajuste, nr, trabajados, pendientes: ganados + ajuste - tomados - programados, mias };
  };
  const d1 = (n) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: 1 });
  // Personal: los registros del cuadro anteriores a la migración se agrupan sin reescribirlos.
  let ausencias = [], historialPersonal = [], mesPersonal = '', cargaPersonal = 0;
  const tiposPersonal = { VAC: 'Vacaciones', INC: 'Incapacidad', PER: 'Permiso remunerado', NR: 'Permiso no remunerado' };
  const paginas = async consulta => {
    const rows = [];
    for (;;) {
      const { data, error } = await consulta().range(rows.length, rows.length + 499);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 500) return rows;
    }
  };
  const incluir = (a, fecha) => !a.cancelada && a.desde <= fecha && a.hasta >= fecha;
  const protegida = (id, fecha) => ausencias.some(a => a.bombero_id === id && incluir(a, fecha));
  const cargarVac = async () => {
    const sec = ++cargaPersonal;
    try {
      const [dias, registros, aj] = await Promise.all([
        paginas(() => sb.from('s10_cuadro').select('bombero_id,fecha,novedad').in('novedad', Object.keys(tiposPersonal)).order('fecha').order('bombero_id')),
        paginas(() => sb.from('s10_ausencias').select('id,bombero_id,tipo,desde,hasta,nota,archivo,version,cancelada').order('desde').order('id')),
        paginas(() => sb.from('s10_vac_ajustes').select('*').order('creado_en',{ascending:false}).order('id'))
      ]);
      if (sec !== cargaPersonal) return false;
      ausencias = registros;
      vacs = dias.filter(x => x.novedad === 'VAC');
      nrs = dias.filter(x => x.novedad === 'NR');
      ajustes = aj;
      const previas = [], ultima = new Map();
      for (const {bombero_id,fecha,novedad:tipo} of dias) {
        if (protegida(bombero_id,fecha)) continue;
        const u = ultima.get(bombero_id);
        if (u && u.tipo === tipo && sumarDias(u.hasta,1) === fecha) u.hasta = fecha;
        else {
          const x = {bombero_id,tipo,desde:fecha,hasta:fecha};
          previas.push(x); ultima.set(bombero_id,x);
        }
      }
      historialPersonal = [...registros,...previas].sort((a,b) => b.desde.localeCompare(a.desde));
      vacCargado = true;
      return true;
    } catch (e) {
      if (sec === cargaPersonal) vacCargado = false;
      return false;
    } finally { if (vista === 'bomberos') pintarBomberos(); }
  };
  const estadoAus = a => a.cancelada ? 'Cancelada' : a.desde > Z.hoyStr() ? 'Programada' : a.hasta < Z.hoyStr() ? 'Finalizada' : 'En curso';
  const historialDe = id => historialPersonal.filter(a => a.bombero_id === id);
  const activaHoy = id => historialDe(id).find(a => incluir(a,Z.hoyStr()));
  const retorno = a => {
    let dia = sumarDias(a.hasta,1);
    const otros = historialDe(a.bombero_id);
    for (let x; (x = otros.find(o => o !== a && o !== a.editando && incluir(o,dia)));) dia = sumarDias(x.hasta,1);
    return dia;
  };
  const duracion = a => 1 + (Date.parse(a.hasta)-Date.parse(a.desde))/86400000;
  const habilesAus = a => {
    let n = 0;
    for (let f=a.desde; f<=a.hasta; f=sumarDias(f,1)) if (habil(f)) n++;
    return n;
  };
  const etiquetaAus = a => `<span class="pa-tag" style="--marca:${NOVEDADES[a.tipo].c}">${tiposPersonal[a.tipo]}</span>`;
  const estadoPersona = b => {
    if (!vacCargado || !b.activo) return '';
    const a = activaHoy(b.id);
    if (a) return `${etiquetaAus(a)}<small>Disponible desde ${fechaCorta(retorno(a))}</small>`;
    if (b.fecha_ingreso > Z.hoyStr()) return `<small>Ingresa el ${fechaCorta(b.fecha_ingreso)}</small>`;
    return '<span class="pa-tag">Disponible</span>';
  };
  const fechaMes = f => f.slice(0,7);
  const pintarPersonal = act => {
    const panel = $('#pa-panel');
    if (!vacCargado) { panel.innerHTML = '<p class="ayuda">Historial sin cargar. Use Actualizar para volver a consultar Personal.</p>'; return; }
    const hoy = Z.hoyStr(), proximas = sumarDias(hoy,30);
    const actuales = act.filter(b => !(b.fecha_ingreso > hoy)).map(b => activaHoy(b.id));
    const avisos = [];
    for (const b of act) for (const a of historialDe(b.id)) {
      if (a.cancelada) continue;
      if (a.desde > hoy && a.desde <= proximas) avisos.push([a.desde,b.nombre,tiposPersonal[a.tipo]]);
      const fin = sumarDias(a.hasta,1);
      if (fin >= hoy && fin <= proximas && !historialDe(b.id).some(o=>incluir(o,fin))) avisos.push([fin,b.nombre,'Regreso']);
    }
    panel.innerHTML = `<div class="pa-count">${[['Disponibles',actuales.filter(x=>!x).length],...Object.entries(tiposPersonal).map(([tipo,t])=>[t,actuales.filter(x=>x?.tipo===tipo).length])].map(([t,n])=>`<div><b>${n}</b> ${t}</div>`).join('')}</div>
      <details class="tarjeta pa-next" ${avisos.length?'open':''}><summary>Próximos 30 días · ${avisos.length} eventos</summary>
      ${avisos.sort(([a],[b])=>a.localeCompare(b)).map(([f,n,t])=>`<p>${fechaCorta(f)} · <b>${esc(n)}</b> · ${t}</p>`).join('') || '<p>Sin salidas ni regresos previstos.</p>'}</details>`;
    if (!mesPersonal) mesPersonal = fechaMes(hoy < PRIMERA_Q ? PRIMERA_Q : hoy);
    pintarMes();
  };
  const pintarMes = () => {
    const [y,m] = mesPersonal.split('-').map(Number);
    const inicio = mesPersonal + '-01', dias = new Date(Date.UTC(y,m,0)).getUTCDate();
    $('#pa-mes').textContent = MESES[m-1] + ' ' + y;
    $('#pa-grid').innerHTML = DIAS.map(t=>`<strong>${t}</strong>`).join('') +
      Array.from({length:dias},(_,i)=>{
        const f=sumarDias(inicio,i), lista=historialPersonal.filter(a=>incluir(a,f));
        return `<div class="pa-day ${lista.length>1?'pa-risk':''}" ${!i?`style="grid-column-start:${diaSem(f)+1}"`:''}><b>${i+1}</b>${lista.map(a=>{
          const b=bomberos.find(x=>x.id===a.bombero_id);
          return b?`<button type="button" style="--marca:${NOVEDADES[a.tipo].c}" data-persona="${b.id}" title="${esc(b.nombre)} · ${tiposPersonal[a.tipo]}">${a.tipo} · ${esc(nombreCorto(b))}</button>`:'';
        }).join('')}</div>`;
      }).join('');
  };
  const descargarPersonal = (bytes,nombre,tipo) => {
    const el=document.createElement('a');
    el.href=URL.createObjectURL(new Blob([bytes],{type:tipo})); el.download=nombre;
    el.click(); setTimeout(()=>URL.revokeObjectURL(el.href),5000);
  };
  const excelPersonal = b => {
    if (!vacCargado) return avisar('Actualice Personal antes de exportar.', 'mal');
    const personal=b?[b]:bomberos, filas=b?historialDe(b.id):historialPersonal;
    const columnas = campos=>campos.map(t=>({t,ancho:t==='Empleado'||t==='Novedad'?30:17}));
    const libro=window.ParqExcel.libro([{
      nombre:'Historial',titulo:'EDS Servi 10 · Novedades de personal',
      columnas:columnas(['Empleado','Novedad','Inicio','Fin','Calendario','Hábiles','Disponible','Estado','Soporte']),
      filas:filas.map(a=>[personal.find(x=>x.id===a.bombero_id)?.nombre||'',tiposPersonal[a.tipo],a.desde,a.hasta,duracion(a),habilesAus(a),a.cancelada?'':retorno(a),estadoAus(a),a.archivo?'Sí':'No'])
    },{
      nombre:'Vacaciones',columnas:columnas(['Empleado','Ganados','Tomados','Programados','Ajustes','Pendientes']),
      filas:personal.map(x=>{const s=saldoVac(x);return [x.nombre,s.ganados==null?'':+s.ganados.toFixed(2),s.tomados,s.programados,s.ajuste,s.pendientes==null?'':+s.pendientes.toFixed(2)];})
    }]);
    descargarPersonal(libro,`personal-${b?b.nombre:'servi10'}-${Z.hoyStr()}.xlsx`,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };
  /* Retirar o volver a activar: guarda la ficha tal como está y solo cambia el estado y la fecha de retiro */
  const cambiarEstado = async (b, activo, retiro) => {
    const { id, nombre, cedula, telefono, cargo, fecha_ingreso, salario, auxilio_transporte, medio_pago, numero_cuenta, eps, pension, nota } = b;
    await rpc('s10_guardar_bombero', { p: { id, nombre, cedula, telefono, cargo, fecha_ingreso, salario, auxilio_transporte, medio_pago, numero_cuenta, eps, pension, nota, activo, retiro } });
    await cargar();
  };
  const retirar = (b) => abrir(`<h2 id="dlg-t">¿Retirar a ${esc(b.nombre)}?</h2>
    <p>Sale de los activos y de los turnos automáticos. Su ficha y su historial se conservan, y puede volver a activarlo después.</p>
    <label for="r-fecha">Último día que trabajó</label>
    <input id="r-fecha" class="campo" type="date" value="${Z.hoyStr()}" max="${Z.hoyStr()}"${b.fecha_ingreso ? ` min="${esc(b.fecha_ingreso)}"` : ''}>
    <p class="vac-nota">La nómina se le cuenta hasta ese día.</p>${pie('Retirar')}`, async (g) => {
    const f = $('#r-fecha', g).value;
    if (!f) throw new Error('FALTA_RETIRO');
    if (f > Z.hoyStr()) throw new Error('FECHA_FUTURA');
    if (b.fecha_ingreso && f < b.fecha_ingreso) throw new Error('RETIRO_ANTES');
    await cambiarEstado(b, false, f);
    // Los turnos que ya tenía puestos no se borran solos: se avisa para que cubran esos días
    const { count } = await sb.from('s10_cuadro').select('fecha', { count: 'exact', head: true }).eq('bombero_id', b.id).gt('fecha', f).not('turno_id', 'is', null);
    avisar(`${b.nombre} quedó en Retirados.${count ? ` Tiene ${plural(count, 'turno puesto', 'turnos puestos')} después de esa fecha: quítelos en el Cuadro.` : ''}`, count ? 'mal' : 'ok');
  }, true);
  const reactivar = (b) => abrir(`<h2 id="dlg-t">¿Volver a activar a ${esc(b.nombre)}?</h2>
    <p>Vuelve a la lista de activos y se borra la fecha de retiro. Si regresó con un contrato nuevo, cambie también la fecha de ingreso en su ficha.</p>${pie('Activar')}`, async () => {
    await cambiarEstado(b, true, '');
    avisar(`${b.nombre} volvió a los activos.`, 'ok');
  }, true);

  /* Turno fijo: la asignación automática siempre le pone ese. Si el turno se borró o no se usa, vuelve a rotar */
  const turnoFijoDe = (b) => (b.turno_fijo && window.S10Asignar.usables(turnos).find((t) => t.id === b.turno_fijo)) || null;
  const ponerFijo = (b) => {
    const act = turnoFijoDe(b);
    abrir(`<h2 id="dlg-t">Turno fijo de ${esc(b.nombre)}</h2>
      <p>La asignación automática le pondrá siempre este turno y acomodará a los demás. Los descansos sí se le siguen rotando.</p>
      <label for="tf-turno">Turno</label>
      <select id="tf-turno" class="campo"><option value="">Sin turno fijo (rota con los demás)</option>
        ${window.S10Asignar.usables(turnos).map((t) => `<option value="${esc(t.id)}"${t.id === act?.id ? ' selected' : ''}>${esc(t.codigo)} · ${esc(textoTramos(t.tramos))}</option>`).join('')}</select>
      ${pie('Guardar')}`, async (g) => {
      const id = $('#tf-turno', g).value || null;
      try { await rpc('s10_turno_fijo', { p_bombero: b.id, p_turno: id }); }
      catch (e) { if (Z.sinInstalar(e)) throw new Error('FALTA_70'); throw e; }
      await cargar();
      avisar(`${nombreCorto(b)} ${id ? 'queda en el turno ' + turnos.find((t) => t.id === id)?.codigo : 'vuelve a rotar'}. Para que se vea en el cuadro, toque "Asignación automática".`, 'ok');
    });
  };

  const verPersonal = b => {
    if (!b) return;
    if (!vacCargado) return fichaBombero(b);
    const s=saldoVac(b), r=resumenBombero(b,rangoQ().dias), lista=historialDe(b.id);
    const acciones=ajustes.filter(x=>x.bombero_id===b.id);
    const {f}=abrir(`<h2 id="dlg-t">${esc(b.nombre)}</h2>
      <div class="pa-tools">${estadoPersona(b)} <button type="button" class="enlace" data-perfil>Editar ficha</button></div>
      ${esGerente(b) ? '<p class="vac-nota">Gerente: sueldo fijo, no entra en el cuadro de turnos.</p>' : b.activo ? `<button type="button" class="btn btn--claro f-estado" data-fijo>${turnoFijoDe(b) ? 'Turno fijo: ' + esc(turnoFijoDe(b).codigo) + ' · cambiar' : 'Poner turno fijo'}</button>` : ''}
      <h3 class="sec">Registrar novedad</h3>
      <div class="pa-actions">${Object.entries(tiposPersonal).map(([k,n])=>`<button type="button" data-tipo="${k}" style="--marca:${NOVEDADES[k].c}">${n}</button>`).join('')}</div>
      <h3 class="sec">Vacaciones · días hábiles</h3>
      ${s.sinIngreso?'<p>Complete la fecha de ingreso para calcular el saldo.</p>':`<div class="vac-num">${[['Ganados',s.ganados],['Tomados',s.tomados],['Programados',s.programados],['Pendientes',s.pendientes]].map(([t,v])=>`<div><small>${t}</small><b>${d1(v)}</b></div>`).join('')}</div>${s.pendientes>=15?`<p class="alerta">Acumula ${Math.floor(s.pendientes/15)} periodos de vacaciones.</p>`:''}`}
      <p class="vac-nota">15 días hábiles por año. No se descuentan domingos ni festivos. Ajustes incluidos · ${d1(s.ajuste)} días.</p>
      <button type="button" class="enlace" data-ajuste>Ajustar saldo</button>
      ${acciones.map(x=>`<p>${fechaCorta(x.creado_en.slice(0,10))} · ${esc(x.creado_por_nombre||'')} · ${d1(x.dias)} días · ${esc(x.motivo)} <button type="button" class="enlace" data-quitar="${x.id}">Quitar ajuste</button></p>`).join('')}
      ${esGerente(b)?'':`<h3 class="sec">Resumen · ${fechaCorta(rangoQ().desde)} a ${fechaCorta(rangoQ().hasta)}</h3>
      <p>${cuadroCargado?`${numH(r.total)} h programadas · ${numH(r.noc)} h nocturnas · ${numH(r.domfest)} h dominicales y festivas · ${r.DES} descansos`:'Cuadro sin cargar'}</p>`}
      <div class="pa-tools"><h3 class="sec">Historial</h3><button type="button" class="enlace" data-exportar>Exportar a Excel</button></div>
      ${lista.map((a,i)=>`<article class="pa-record">${etiquetaAus(a)} · ${estadoAus(a)}
        <p>${fechaCorta(a.desde)} – ${fechaCorta(a.hasta)} · ${duracion(a)} días · ${habilesAus(a)} hábiles</p>
        ${a.nota?`<p>${esc(a.nota)}</p>`:''}
        <div class="pa-tools">${a.archivo?`<button type="button" class="enlace" data-soporte="${i}">Descargar ${a.archivo.toUpperCase()}</button>`:''}
        ${a.cancelada||a.desde<PRIMERA_Q?'':`<button type="button" class="enlace" data-editar="${i}">Editar</button><button type="button" class="enlace enlace--rojo" data-cancelar="${i}">Cancelar novedad</button>`}</div></article>`).join('')||'<p>Sin novedades registradas.</p>'}
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button>
        ${b.activo?'<button type="button" class="btn btn--rojo" data-retirar>Retirar empleado</button>':'<button type="button" class="btn btn--pet" data-reactivar>Volver a activar</button>'}</div>`,()=>false);
    f.addEventListener('click', async ev=>{
      const t=ev.target.closest('button')?.dataset;
      if (!t) return;
      if ('perfil' in t) fichaBombero(b);
      if ('retirar' in t) retirar(b);
      if ('fijo' in t) ponerFijo(b);
      if ('reactivar' in t) reactivar(b);
      if ('ajuste' in t) ajustarVac(b.id);
      if ('exportar' in t) excelPersonal(b);
      if (t.tipo) formularioAus(b,t.tipo);
      if (t.editar) formularioAus(b,lista[t.editar].tipo,lista[t.editar]);
      if (t.cancelar) {
        const a=lista[t.cancelar];
        abrir(`<h2 id="dlg-t">¿Cancelar ${tiposPersonal[a.tipo].toLowerCase()}?</h2><p>${esc(b.nombre)} · ${fechaCorta(a.desde)} a ${fechaCorta(a.hasta)}. Las casillas quedarán libres para reprogramar. Se conservará el historial.</p>${pie('Cancelar novedad','Volver')}`,()=>guardarAus({...datosAus(a),cancelar:true}),true);
      }
      if (t.quitar) abrir(`<h2 id="dlg-t">¿Quitar este ajuste?</h2>${pie('Quitar')}`,async()=>{
        await rpc('s10_eliminar_ajuste_vacaciones',{p_id:t.quitar}); await cargarVac(); avisar('Ajuste quitado.','ok');
      },true);
      if (t.soporte) {
        const a=lista[t.soporte];
        try {
          const datos=await rpc('s10_leer_soporte',{p_id:a.id});
          if (!datos) throw new Error();
          descargarPersonal(Uint8Array.from(atob(datos),x=>x.charCodeAt(0)),`soporte-${a.desde}.${a.archivo}`,'application/octet-stream');
        } catch {avisar('No se pudo descargar el soporte.','mal');}
      }
    });
  };
  const datosAus = a => a ? {bombero_id:a.bombero_id,tipo:a.tipo,desde:a.desde,hasta:a.hasta,id:a.id,version:a.version,
    anterior:a.id?undefined:{tipo:a.tipo,desde:a.desde,hasta:a.hasta}} : {};
  const guardarAus = async p => {
    if (guardando || pendientes.size) throw new Error('AUS_CAMBIO');
    await rpc('s10_ausencia',{p});
    const ok=await Promise.all([cargarVac(),cargarCuadro(),cargarNom()]);
    avisar(ok.includes(false)?'Guardado. Actualice la vista para comprobar el cuadro.':p.cancelar?'Novedad cancelada. Revise las fechas liberadas.':esGerente(bomberos.find(b=>b.id===p.bombero_id))?'Novedad guardada.':'Novedad guardada. Revise el cuadro y ejecute Asignación automática para redistribuir turnos.',ok.includes(false)?'mal':'ok');
  };

  // Simulación sobre una copia: no guardar turnos ni modificar la quincena visible.
  const preverAus = async (a,previa) => {
    const A=window.S10Asignar, inicio=previa && previa.desde<a.desde?previa.desde:a.desde;
    const fin=previa && previa.hasta>a.hasta?previa.hasta:a.hasta;
    const periodo=f=>({anio:+f.slice(0,4),mes:+f.slice(5,7),n:+f.slice(8)<=15?1:2});
    const datos=await paginas(()=>sb.from('s10_cuadro').select('bombero_id,fecha,novedad,turno_id,tramos')
      .gte('fecha',sumarDias(rangoQ(periodo(inicio)).desde,-35)).lte('fecha',rangoQ(periodo(fin)).hasta).order('fecha').order('bombero_id'));
    const copia=new Map(), personas=paraTurnos(), informes=[];
    let reemplazos=0, riesgo=false;
    for (const c of datos) {
      if (c.bombero_id===a.bombero_id && previa && incluir(previa,c.fecha)) continue;
      if (c.bombero_id===a.bombero_id && incluir(a,c.fecha)) {
        if (tiposPersonal[c.novedad]) throw new Error('AUS_CRUCE');
        reemplazos++;
      }
      copia.set(llave(c.bombero_id,c.fecha),c);
    }
    if (esGerente(bomberos.find(b=>b.id===a.bombero_id))) return {reemplazos,riesgo,html:'<p class="pa-ok">El gerente no entra en el cuadro: los turnos no cambian.</p>'};
    for (let f=a.desde;f<=a.hasta;f=sumarDias(f,1)) copia.set(llave(a.bombero_id,f),{novedad:a.tipo});
    const get=(id,f)=>copia.get(llave(id,f));
    for (let x=periodo(inicio);rangoQ(x).desde<=fin;x=moverQ(x,1)) {
      const {dias,desde,hasta}=rangoQ(x);
      if (previa && (hasta<previa.desde||desde>previa.hasta) && (hasta<a.desde||desde>a.hasta)) continue;
      const ant=sumarDias(desde,-1);
      const libre=(id,f)=>{
        const b=personas.find(b=>b.id===id);
        return (!b.fecha_ingreso||f>=b.fecha_ingreso)&&(!b.retiro||f<=b.retiro)&&!get(id,f)?.novedad;
      };
      const r=A.asignar({dias,personas,turnos,noc:nocturnasTurno,vuelta:x.anio*24+(x.mes-1)*2+x.n-1,
        libre,domingo:f=>diaSem(f)===0,domFest:esDomFest,ayer:id=>get(id,ant)?.tramos,
        fijo:id=>personas.find(b=>b.id===id)?.turno_fijo,
        domingosAntes:id=>domingosDescansados(desde,f=>get(id,f)),
        esDescanso:(id,f)=>get(id,f)?.novedad==='DES',desYa:id=>dias.filter(f=>get(id,f)?.novedad==='DES').length,
        racha:id=>{let n=0;while(n<7 && get(id,sumarDias(ant,-n))?.turno_id)n++;return n;}});
      let msg='No hay turnos activos';
      let alerta=!!r.error;
      if (!r.error) {
        let max=0;
        alerta=!!(r.sinDes.length||r.cortos.length);
        for (const b of personas) {
          let horas=0,racha=0;
          while(racha<7&&get(b.id,sumarDias(ant,-racha))?.turno_id) racha++;
          for (const f of dias) {
            const v=r.plan[llave(b.id,f)],t=turnos.find(t=>t.id===v);
            if (v) copia.set(llave(b.id,f),t?{turno_id:v,tramos:t.tramos}:{novedad:v});
            const c=get(b.id,f);
            racha=c?.turno_id?racha+1:0;
            if (racha>A.MAX_RACHA) alerta=true;
            horas+=(c?.tramos||[]).reduce((s,t)=>s+durTramo(t)/60,0);
          }
          max=Math.max(max,horas);
        }
        if (max>A.MAX_HORAS) alerta=true;
        const huecos=dias.some(f=>A.cobertura(personas.flatMap(b=>(get(b.id,f)?.tramos||[]).map(t=>[aMin(t.desde),aMin(t.hasta)]))).length);
        if (huecos) alerta=true;
        msg=`${huecos?'Hay horas sin nadie o con más de 3':alerta?'Revisar descansos u horas':'Cobertura viable'} · máx. ${numH(max)} h`;
      }
      riesgo ||= alerta;
      informes.push(`<p class="${alerta?'alerta alerta--mal':'pa-ok'}">${fechaCorta(desde)} – ${fechaCorta(hasta)} · ${msg}</p>`);
    }
    return {reemplazos,riesgo,html:informes.join('')};
  };
  const formularioAus = (b,tipo,previa) => {
    const inicio=previa?.desde||[PRIMERA_Q,Z.hoyStr(),b.fecha_ingreso||''].sort().pop();
    const {f}=abrir(`<h2 id="dlg-t">${previa?'Editar':'Registrar'} novedad</h2><p>${esc(b.nombre)}</p>
      <label for="pa-tipo">Tipo de novedad</label><select id="pa-tipo" class="campo">${Object.entries(tiposPersonal).map(([k,t])=>`<option value="${k}" ${tipo===k?'selected':''}>${t}</option>`).join('')}</select>
      <div class="g2">${campo('pa-desde','Desde',inicio,'type="date" min="2027-01-01"')}${campo('pa-hasta','Último día incluido',previa?.hasta||inicio,'type="date" min="2027-01-01"')}</div>
      <div id="pa-resultado" aria-live="polite"></div>
      <label for="pa-nota">Observaciones (opcional)</label><textarea class="campo" id="pa-nota" maxlength="500" rows="2">${esc(previa?.nota||'')}</textarea>
      <label for="pa-file">${previa?.archivo?'Reemplazar soporte':'Adjuntar soporte'} · PDF, JPG o PNG hasta 2 MB</label>
      <input type="file" id="pa-file" accept=".pdf,.jpg,.jpeg,.png" class="campo">
      <p class="ayuda">Acceso exclusivo de administración de Servi 10. El Excel no incluye documentos ni observaciones.</p>
      ${pie('Guardar novedad')}`,async g=>{
        if (!revision || revision.clave!==clave()) throw new Error('AUS_CAMBIO');
        if ($('#pa-confirmar',g)&&!$('#pa-confirmar',g).checked) throw new Error('AUS_CONFIRMAR');
        const p={...revision.a,reemplazos:revision.reemplazos,nota:$('#pa-nota',g).value.trim()};
        const file=$('#pa-file',g).files[0];
        if (file) {
          if (file.size>2097152) throw new Error('AUS_ARCHIVO');
          const data=new Uint8Array(await file.arrayBuffer());
          const firma=[...data.slice(0,4)].join(',');
          p.archivo=firma==='37,80,68,70'?'pdf':firma.startsWith('255,216,255,')?'jpg':firma==='137,80,78,71'?'png':null;
          if (!p.archivo) throw new Error('AUS_ARCHIVO');
          let s='';
          for(let i=0;i<data.length;i+=8192)s+=String.fromCharCode(...data.subarray(i,i+8192));
          p.datos=btoa(s);
        }
        await guardarAus(p);
      });
    const leer=()=>({...datosAus(previa),bombero_id:b.id,tipo:$('#pa-tipo',f).value,desde:$('#pa-desde',f).value,hasta:$('#pa-hasta',f).value});
    const clave=()=>JSON.stringify(leer());
    let revision=null, sec=0;
    const calcular=async()=>{
      const s=++sec,a=leer(),res=$('#pa-resultado',f);
      revision=null;
      if (!a.desde||!a.hasta||a.desde<PRIMERA_Q||a.hasta<a.desde||duracion(a)>500||a.desde<b.fecha_ingreso||b.retiro&&a.hasta>b.retiro) {
        res.textContent='Revise el rango de fechas y el contrato. Máximo 500 días por registro.'; return;
      }
      const n=habilesAus(a),saldo=saldoVac(b);
      const disponible=saldo.pendientes+(previa?.tipo==='VAC'?habilesAus(previa):0);
      res.innerHTML=`<div class="pa-summary">${plural(duracion(a),'día calendario','días calendario')} · ${plural(n,'hábil','hábiles')} · Disponible desde ${fechaCorta(retorno({...a,editando:previa}))}</div>
        ${a.tipo==='VAC'&&n>disponible+0.01?`<p class="alerta">Vacaciones anticipadas. Saldo disponible de ${d1(disponible)} días.</p>`:''}
        <div data-preview>Calculando cobertura…</div>`;
      const out=$('[data-preview]',res);
      try {
        const v=await preverAus(a,previa);
        if (s!==sec)return;
        revision={a,clave:JSON.stringify(a),reemplazos:v.reemplazos};
        out.innerHTML=v.html+`<p class="ayuda">${esGerente(b)?'':'Simulación al reasignar. '}Solo se guardará la ausencia. ${previa?'Los días liberados quedan vacíos.':''}</p>`+
          (v.reemplazos||v.riesgo?`<label class="marca"><input id="pa-confirmar" type="checkbox"><span>${v.reemplazos?`Confirmo reemplazar ${plural(v.reemplazos,'casilla','casillas')} de turno o descanso. `:''}${v.riesgo?'Registrar aun con alertas de programación.':''}</span></label>`:'');
      } catch(e) {out.textContent=textoError(e);}
    };
    f.addEventListener('change',e=>{if(e.target.matches('#pa-desde,#pa-hasta,#pa-tipo'))calcular();});
    calcular();
  };
  const eventosVac = () => {
    $('#pa-excel').onclick=()=>excelPersonal();
    $('#pa-agenda').addEventListener('click',ev=>{
      const t=ev.target.closest('button')?.dataset;
      if (t?.persona) verPersonal(bomberos.find(b=>b.id===t.persona));
      if (t?.mes && mesPersonal) {
        const [y,m]=mesPersonal.split('-').map(Number);
        mesPersonal=new Date(Date.UTC(y,m-1+Number(t.mes),1)).toISOString().slice(0,7);
        pintarMes();
      }
    });
  };


  const ajustarVac = (idB) => {
    const b = bomberos.find((x) => x.id === idB);
    abrir(`<h2 id="dlg-t">Ajustar vacaciones · ${esc(b.nombre)}</h2>
      <p>Para vacaciones que tomó antes de usar la app, o para corregir el saldo.</p>
      <div class="seg" role="group" aria-label="Tipo de ajuste" style="margin-top:12px">
        <button type="button" data-medio="resta" aria-pressed="true">Ya tomó días (resta)</button>
        <button type="button" data-medio="suma" aria-pressed="false">Sumar días</button>
      </div>
      ${campo('aj-dias', 'Días hábiles', '', 'inputmode="decimal" maxlength="6" data-pct')}
      ${campo('aj-motivo', 'Motivo', '', 'maxlength="200" placeholder="Ej.: vacaciones de 2025 tomadas en diciembre"')}
      ${pie('Guardar ajuste')}`, async (g) => {
      const resta = $('[data-medio][aria-pressed="true"]', g).dataset.medio === 'resta';
      const n = $('#aj-dias', g).value.trim();
      if (!n) throw new Error('DIAS_NO_VALIDOS');
      await rpc('s10_ajustar_vacaciones', { p_bombero: b.id, p_dias: (resta ? '-' : '') + n, p_motivo: $('#aj-motivo', g).value });
      await cargarVac(); avisar('Ajuste guardado.', 'ok');
    }, true);
  };

  /* =========================================================
     NÓMINA DE LA QUINCENA
     ========================================================= */
  let nomNov = [], cierre = null, nomCargado = false, nomLlave = '';
  const qLlave = (x = q) => `${x.anio}-${x.mes}-${x.n}`;
  const peso = (n) => Math.round(Number(n) || 0);
  const cargarNom = async () => {
    const k = qLlave();
    try {
      const [n, c, pg, pr] = await Promise.all([
        sb.from('s10_nom_novedades').select('*').eq('anio', q.anio).eq('mes', q.mes).eq('quincena', q.n).order('creado_en'),
        sb.from('s10_nom_cierres').select('*').eq('anio', q.anio).eq('mes', q.mes).eq('quincena', q.n).maybeSingle(),
        paginas(() => sb.from('s10_nom_pagos').select('*').order('creado_en').order('id')),
        paginas(() => sb.from('s10_prestamos').select('*').order('creado_en').order('id')),
      ]);
      if (n.error || c.error) throw n.error || c.error;
      if (k !== qLlave()) return false; // cambió de quincena mientras cargaba
      P.poner(pg, pr); nomNov = n.data; cierre = c.data; nomCargado = true; nomLlave = k;
      return true;
    } catch (e) {
      if (vista === 'nomina') fallo(Z.sinInstalar(e) ? 'Falta instalar la nómina de Servi 10 en Supabase (archivos 37 y 110).' : 'No se pudo cargar la nómina.');
      return false;
    } finally { if (vista === 'nomina') pintarNomina(); else if (vista === 'cuadro') pintarCuadro(); }
  };
  const cerrada = () => !!cierre && nomLlave === qLlave();

  // Días de mes comercial (cada mes de 30; el último día de febrero cuenta como 30), contando ambos extremos
  const finMes = (s) => +s.slice(8) === new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0)).getUTCDate();
  const diaCom = (s) => (finMes(s) ? 30 : Math.min(+s.slice(8), 30));
  const diasCom = (a, b) => {
    const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number);
    return (y2 - y1) * 360 + (m2 - m1) * 30 + diaCom(b) - diaCom(a) + 1;
  };
  // Cada 15 minutos de una casilla: ¿nocturno? ¿domingo o festivo?
  const pedazos = (c) => {
    const v = vigentes(c.fecha) || {}, nd = v.nocturno_desde ?? 19, nh = v.nocturno_hasta ?? 6, out = [];
    (c.tramos || []).forEach((t) => {
      const ini = aMin(t.desde), dur = durTramo(t);
      for (let m = 0; m < dur; m += 15) {
        const abs = ini + m, h = Math.floor((abs % 1440) / 60);
        out.push({ noc: nd > nh ? (h >= nd || h < nh) : (h >= nd && h < nh), df: esDomFest(abs >= 1440 ? sumarDias(c.fecha, 1) : c.fecha) });
      }
    });
    return out;
  };

  /* Liquidación de un bombero en la quincena (el mínimo de Parámetros; el gerente, el sueldo de su ficha):
     - Sueldo: salario / 30 por cada día pagado (la quincena son 15 días; los no remunerados se descuentan).
     - Incapacidad: 2/3 del día, nunca menos del mínimo diario. Vacaciones y permisos: día completo.
     - Auxilio de transporte: por los días trabajados (no en vacaciones ni incapacidad), si gana hasta 2 mínimos.
     - Hora ordinaria = salario / (jornada quincenal × 2). Con 105 h son 210 horas al mes.
     - Horas extra: solo lo que pase de la jornada quincenal, 105 h (decisión del usuario, 2026-12-31; antes era por
       semana, lo que pasara de la jornada semanal). Son las últimas horas trabajadas de la quincena.
       Se pagan todas con el mismo porcentaje; si son de noche llevan además su recargo nocturno (usuario, 2026-12-31:
       ya no hay hora extra nocturna).
     - Cada hora lleva un solo recargo: nocturno, dominical o festivo, o dominical nocturno (domingo o festivo de noche).
       El dominical nocturno se guarda como valor total de la hora (215 %): se paga lo que pasa de 100, que ya va en el sueldo.
     - Salud y pensión sobre lo devengado sin el auxilio de transporte.
     El gerente se liquida igual, pero sin horas: ni recargos ni extras. De sus casillas solo cuentan las ausencias. */
  const liquidar = (b) => {
    const { desde, hasta, dias } = rangoQ();
    const v = vigentes(desde);
    if (!v) return null;
    const ini = b.fecha_ingreso && b.fecha_ingreso > desde ? b.fecha_ingreso : desde;
    const fin = b.retiro && b.retiro < hasta ? b.retiro : hasta;
    if (ini > fin) return null; // no trabajó en esta quincena
    const casilla = (f) => casillaNomina(b, celdas[llave(b.id, f)]);
    const S = window.S10Pagos.sueldoMes(b, v), pct = (k) => Number(v[k]) / 100;
    const reales = dias.filter((f) => f >= ini && f <= fin);
    const n = { VAC: 0, INC: 0, NR: 0, PER: 0, DES: 0, turnos: 0, vacias: 0 };
    reales.forEach((f) => {
      const c = casilla(f);
      if (!c) { if (!esGerente(b)) n.vacias++; return; }
      if (c.novedad) { if (+f.slice(8) !== 31) n[c.novedad]++; } else n.turnos++;
    });
    const contratados = Math.min(15, diasCom(ini, fin));
    const todoNR = reales.length && reales.every((f) => casilla(f)?.novedad === 'NR');
    const pagados = todoNR ? 0 : Math.max(0, contratados - n.NR);
    const diaVal = S / 30, horaVal = S / (jornadaQ(v) * 2);
    const diaInc = Math.min(diaVal, Math.max(diaVal * 2 / 3, Number(v.smmlv) / 30));
    const inc = Math.min(n.INC, pagados), vac = Math.min(n.VAC, pagados - inc);
    const trabajo = pagados - inc - vac;

    // Horas de la quincena en orden: desde que se completa la jornada quincenal, son extra
    const tope = jornadaQ(v), h = { total: 0, noc: 0, df: 0, dn: 0, ex: 0 };
    reales.forEach((f) => {
      const c = casilla(f); if (!c?.tramos) return;
      pedazos(c).forEach((p) => {
        h.total += 0.25; if (h.total > tope + 1e-9) h.ex += 0.25;
        if (p.df && p.noc) h.dn += 0.25; else if (p.df) h.df += 0.25; else if (p.noc) h.noc += 0.25;
      });
    });

    const r = {
      bombero_id: b.id, tipo: b.tipo || 'bombero', nombre: b.nombre, cedula: b.cedula, cargo: b.cargo, medio_pago: b.medio_pago, numero_cuenta: b.numero_cuenta,
      salario: S, dias: pagados, dias_trabajo: trabajo, vac, inc, nr: n.NR, per: n.PER, des: n.DES, turnos: n.turnos, vacias: n.vacias,
      horas: h.total, h_noc: h.noc, h_df: h.df, h_dn: h.dn, h_ex_d: h.ex,
      sueldo: peso(diaVal * trabajo), vacaciones: peso(diaVal * vac), incapacidad: peso(diaInc * inc),
      rec_noc: peso(h.noc * horaVal * pct('recargo_nocturno')),
      rec_df: peso(h.df * horaVal * pct('dominical')),
      rec_dn: peso(h.dn * horaVal * (domNoc(v) / 100 - 1)),
      ex_d: peso(h.ex * horaVal * (1 + pct('extra_diurna'))),
      aux: b.auxilio_transporte && S <= 2 * Number(v.smmlv) ? peso(Number(v.aux_transporte) / 30 * trabajo) : 0,
      hora: horaVal,
    };
    r.devengado = r.sueldo + r.vacaciones + r.incapacidad + r.rec_noc + r.rec_df + r.rec_dn + r.ex_d;
    r.salud = peso(r.devengado * pct('salud'));
    r.pension = peso(r.devengado * pct('pension'));
    r.novedades = nomNov.filter((x) => x.bombero_id === b.id).map((x) => ({ id: x.id, tipo: x.tipo, concepto: x.concepto, valor: Number(x.valor) }));
    r.otros_pagos = r.novedades.filter((x) => x.tipo === 'pago').reduce((t, x) => t + x.valor, 0);
    r.otros_desc = r.novedades.filter((x) => x.tipo === 'descuento').reduce((t, x) => t + x.valor, 0);
    r.total_pagos = r.devengado + r.aux + r.otros_pagos;
    r.total_desc = r.salud + r.pension + r.otros_desc;
    r.neto = r.total_pagos - r.total_desc;
    return r;
  };
  const listaNomina = () => {
    const { desde, hasta, dias } = rangoQ(), cuota = (r) => P.conPrestamos(r, P.cuotasDe(r.bombero_id, P.quincena()));
    const ls = (cerrada() ? cierre.resultado : bomberos.filter((b) => (b.activo || (b.retiro && b.retiro >= desde) || dias.some((f) => celdas[llave(b.id, f)])) && (!b.fecha_ingreso || b.fecha_ingreso <= hasta))
      .map(liquidar).filter(Boolean))
      .map((r) => { const p = P.pagoDe(r.bombero_id); return p ? { ...p.snapshot, pago: p } : cuota(r); }); // lo pagado no se recalcula
    P.pagosDeQ().forEach((p) => { if (!ls.some((r) => r.bombero_id === p.bombero_id)) ls.push({ ...p.snapshot, pago: p }); });
    return gerentesPrimero(ls);
  };
  const recargarNomina = async () => {
    await guardarPendientes();
    if (pendientes.size) return false;
    return (await Promise.all([cargar(), cargarCuadro(), cargarNom()])).every(Boolean);
  };

  const estadoPago = (r) => { const e = P.estado(r, bomberos.find((b) => b.id === r.bombero_id)); return `<span class="n-estado">${e.html}<small>${esc(e.plazo)}</small></span>`; };
  const pintarNomina = () => {
    const { dias } = rangoQ();
    $('#n-nombre').textContent = `${q.n === 1 ? 'Primera' : 'Segunda'} quincena de ${MESES[q.mes - 1]}`;
    pintarIrA();
    $('#n-rango').textContent = `${dias[0].slice(8)} al ${dias[dias.length - 1].slice(8)} de ${MESES[q.mes - 1]} de ${q.anio}`;
    if (!cargado || !cuadroCargado || !nomCargado || nomLlave !== qLlave()) {
      $('#nomina').innerHTML = '<p class="vacio">Cargando…</p>'; $('#n-kpis').innerHTML = ''; $('#n-avisos').innerHTML = ''; $('#n-estado').innerHTML = ''; return;
    }
    const ls = listaNomina(), cer = cerrada(), pagadas = ls.filter((r) => r.pago);
    const tot = (k) => ls.reduce((t, r) => t + Number(r[k] || 0), 0);
    $('#n-estado').innerHTML = cer
      ? `<div class="n-cerrada"><b>Quincena cerrada</b><span>por ${esc(cierre.cerrada_por_nombre || '—')} el ${fechaCorta(cierre.cerrada_en.slice(0, 10))}. El cuadro y la nómina ya no cambian.</span>${yo.rol === 'admin' ? '<button type="button" class="enlace" data-n-reabrir>Reabrir</button>' : ''}</div>`
      : '';
    $('[data-n-cerrar]').hidden = cer;
    $('#n-kpis').innerHTML = `
      <div class="kpi kpi--rojo"><small>Total a pagar</small><b>${plata(tot('neto'))}</b><em>${pagadas.length ? `${pagadas.length} de ${ls.length} pagados · faltan ${plata(tot('neto') - pagadas.reduce((t, r) => t + r.neto, 0))}` : plural(ls.length, 'empleado', 'empleados')}</em></div>
      <div class="kpi kpi--os"><small>Devengado</small><b>${plata(tot('devengado'))}</b><em>+ ${plata(tot('aux'))} de auxilio</em></div>
      <div class="kpi"><small>Recargos y extras</small><b>${plata(tot('rec_noc') + tot('rec_df') + tot('rec_dn') + tot('ex_d'))}</b><em>${numH(tot('h_ex_d'))} h extra</em></div>
      <div class="kpi"><small>Descuentos</small><b>${plata(tot('total_desc'))}</b><em>salud, pensión y otros</em></div>`;
    const av = [];
    if (!cer) {
      const vacias = tot('vacias');
      if (vacias) av.push(`El cuadro tiene <b>${plural(vacias, 'casilla vacía', 'casillas vacías')}</b>: esos días no suman horas.`);
      const sinSal = ls.filter((r) => !r.salario).map((r) => esc(r.nombre));
      if (sinSal.length) av.push(`Sin salario (en la ficha del gerente o en Parámetros): <b>${sinSal.join(', ')}</b>.`);
      if (pendientes.size) av.push('Hay casillas del cuadro sin guardar todavía.');
    }
    $('#n-avisos').innerHTML = av.length ? `<div class="cuadre cuadre--amb"><div><b>Antes de cerrar</b>${av.map((x) => `<p>${x}</p>`).join('')}</div></div>` : '';
    $('#nomina').innerHTML = ls.map((r) => `<button type="button" class="fila fila--btn" data-nom="${esc(r.bombero_id)}">
        <span class="av-b${esGerente(r) ? ' av-b--g' : ''}" aria-hidden="true">${esc((r.nombre.trim()[0] || '?').toUpperCase())}</span>
        <span class="fila__d"><b>${esc(r.nombre)}</b><small>${esGerente(r) ? 'Gerente · ' : ''}${plural(r.dias, 'día', 'días')}${esGerente(r) ? '' : ` · ${numH(r.horas)} h`}${r.h_ex_d ? ` · ${numH(r.h_ex_d)} extra` : ''}${r.h_df + r.h_dn ? ` · ${numH(r.h_df + r.h_dn)} dom/fest` : ''}${r.otros_desc ? ' · descuentos ' + plata(r.otros_desc) : ''}${r.prestamo ? ' · préstamo ' + plata(r.prestamo) : ''}</small>${estadoPago(r)}</span>
        <span class="fila__v"><b>${plata(r.neto)}</b><small>${esc(r.medio_pago || '')}</small></span>
        ${ic('flecha')}</button>`).join('') || '<p class="vacio">No hay empleados en esta quincena.</p>';
  };

  const lineasComprobante = (r) => {
    const L = [];
    const add = (t, det, val) => { if (val) L.push([t, det, val]); };
    add('Sueldo', plural(r.dias_trabajo, 'día', 'días'), r.sueldo);
    add('Vacaciones', plural(r.vac, 'día', 'días'), r.vacaciones);
    add('Incapacidad', plural(r.inc, 'día', 'días'), r.incapacidad);
    add('Recargo nocturno', numH(r.h_noc) + ' h', r.rec_noc);
    add('Dominical y festivo', numH(r.h_df) + ' h', r.rec_df);
    add('Dominical y festivo nocturno', numH(r.h_dn) + ' h', r.rec_dn);
    add('Horas extra', numH(r.h_ex_d) + ' h', r.ex_d);
    add('Auxilio de transporte', plural(r.dias_trabajo, 'día', 'días'), r.aux);
    r.novedades.filter((x) => x.tipo === 'pago').forEach((x) => add(x.concepto, '', x.valor));
    const D = [];
    if (r.salud) D.push(['Salud', '', r.salud]);
    if (r.pension) D.push(['Pensión', '', r.pension]);
    r.novedades.filter((x) => x.tipo === 'descuento').forEach((x) => D.push([x.concepto, '', x.valor]));
    (r.prestamos || []).forEach((x) => D.push([x.concepto, `queda debiendo ${plata(x.saldo)}`, x.valor]));
    return { pagos: L, desc: D };
  };
  const detalleNomina = (id) => {
    const r = listaNomina().find((x) => x.bombero_id === id); if (!r) return;
    const { pagos, desc } = lineasComprobante(r), cer = cerrada() || !!r.pago, empezo = rangoQ().desde <= Z.hoyStr();
    const tabla = (ls) => ls.map(([t, d, v]) => `<tr><td>${esc(t)}${d ? `<small>${esc(d)}</small>` : ''}</td><td>${plata(v)}</td></tr>`).join('');
    const { f } = abrir(`<h2 id="dlg-t">${esc(r.nombre)}</h2>
      <p>${esc($('#n-nombre').textContent)} de ${q.anio} · Salario ${plata(r.salario)}${esGerente(r) ? '' : ` · Hora ordinaria ${plata(peso(r.hora))}`}</p>
      ${estadoPago(r)}
      <div class="n-dias">
        ${esGerente(r) ? `<span><b>${r.dias}</b>días pagados</span>` : `<span><b>${r.turnos}</b>turnos</span><span><b>${r.des}</b>descansos</span>`}${r.vac ? `<span><b>${r.vac}</b>vacaciones</span>` : ''}${r.inc ? `<span><b>${r.inc}</b>incapacidad</span>` : ''}${r.per ? `<span><b>${r.per}</b>permisos</span>` : ''}${r.nr ? `<span><b>${r.nr}</b>no remun.</span>` : ''}
      </div>
      <table class="n-tabla"><tbody>
        <tr class="n-sec"><th colspan="2">Pagos</th></tr>${tabla(pagos)}
        <tr class="n-sub"><td>Total pagos</td><td>${plata(r.total_pagos)}</td></tr>
        <tr class="n-sec"><th colspan="2">Descuentos</th></tr>${tabla(desc) || '<tr><td colspan="2"><small>Sin descuentos</small></td></tr>'}
        <tr class="n-sub"><td>Total descuentos</td><td>${plata(r.total_desc)}</td></tr>
        <tr class="n-neto"><td>Neto a pagar</td><td>${plata(r.neto)}</td></tr>
      </tbody></table>
      ${r.novedades.length && !cer ? `<h3 class="sec">Otros pagos y descuentos</h3><ul class="n-nov">${r.novedades.map((x) => `<li><span>${x.tipo === 'pago' ? '+' : '−'} ${esc(x.concepto)} · ${plata(x.valor)}</span><button type="button" class="enlace enlace--rojo" data-quitar-nov="${x.id}">Quitar</button></li>`).join('')}</ul>` : ''}
      <p class="estado" role="alert"></p>
      <div class="dlg__acc">
        ${cer ? '' : '<button type="button" class="btn btn--claro" data-agregar-nov>Agregar faltante, bono u otro</button>'}
        ${r.pago ? '<button type="button" class="btn btn--rojo" data-comprobante>Comprobante</button>' : empezo ? '<button type="button" class="btn btn--rojo" data-pagar>Pagar</button>' : ''}
      </div>
      <button type="button" class="enlace borrar" data-cerrar>Cerrar</button>`, async () => false, true);
    f.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-pagar]')) return P.pagar(r);
      if (ev.target.closest('[data-comprobante]')) return P.certificado(r.pago);
      if (ev.target.closest('[data-agregar-nov]')) novedadNomina(r);
      const qn = ev.target.closest('[data-quitar-nov]');
      if (qn) {
        Z.ocupado(qn, true);
        try { await rpc('s10_eliminar_novedad_nomina', { p_id: qn.dataset.quitarNov }); await cargarNom(); avisar('Quitado.', 'ok'); detalleNomina(id); }
        catch (e) { $('.estado', f).textContent = textoError(e); Z.ocupado(qn, false); }
      }
    });
  };
  const CONCEPTOS = { descuento: ['Faltante', 'Anticipo', 'Uniforme'], pago: ['Bonificación', 'Reintegro'] };
  const novedadNomina = (r) => {
    const { f } = abrir(`<h2 id="dlg-t">Agregar a ${esc(r.nombre)}</h2>
      <div class="seg" role="group" aria-label="Tipo" style="margin-top:4px">
        <button type="button" data-tipo="descuento" aria-pressed="true">Descuento</button>
        <button type="button" data-tipo="pago" aria-pressed="false">Pago</button>
      </div>
      <div class="chips" id="nv-chips"></div>
      ${campo('nv-concepto', 'Concepto', 'Faltante', 'maxlength="80"')}
      ${campo('nv-valor', 'Valor', '', 'inputmode="numeric" data-plata placeholder="$"')}
      ${pie('Agregar')}`, async (g) => {
      const tipo = $('[data-tipo][aria-pressed="true"]', g).dataset.tipo;
      if (!soloNum($('#nv-valor', g).value)) throw new Error('VALOR_NO_VALIDO');
      await rpc('s10_guardar_novedad_nomina', { p: { anio: q.anio, mes: q.mes, quincena: q.n, bombero_id: r.bombero_id, tipo, concepto: $('#nv-concepto', g).value.trim(), valor: soloNum($('#nv-valor', g).value) } });
      await cargarNom(); avisar('Agregado a la nómina.', 'ok');
      setTimeout(() => detalleNomina(r.bombero_id), 50);
    });
    const chips = () => {
      const tipo = $('[data-tipo][aria-pressed="true"]', f).dataset.tipo;
      $('#nv-chips', f).innerHTML = CONCEPTOS[tipo].map((c) => `<button type="button" class="chip" data-concepto="${c}">${c}</button>`).join('');
    };
    f.addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-tipo]');
      if (t) { $$('[data-tipo]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === t))); $('#nv-concepto', f).value = CONCEPTOS[t.dataset.tipo][0]; chips(); }
      const c = ev.target.closest('[data-concepto]'); if (c) { $('#nv-concepto', f).value = c.dataset.concepto; $('#nv-valor', f).focus(); }
    });
    chips();
  };

  const cerrarQuincena = () => {
    const ls = listaNomina();
    if (!ls.length) return avisar('No hay nada que cerrar en esta quincena.', 'mal');
    const vacias = ls.reduce((t, r) => t + r.vacias, 0), faltan = ls.filter((r) => !r.pago);
    abrir(`<h2 id="dlg-t">¿Cerrar la ${esc($('#n-nombre').textContent.toLowerCase())}?</h2>
      <p>Total a pagar: <b>${plata(ls.reduce((t, r) => t + r.neto, 0))}</b> a ${plural(ls.length, 'empleado', 'empleados')}.</p>
      <p>Al cerrarla, el cuadro y la nómina de esta quincena quedan como están y ya no se pueden cambiar. Solo el administrador puede reabrirla.</p>
      ${faltan.length ? `<p class="alerta">Falta marcar el pago de: <b>${faltan.map((r) => esc(r.nombre)).join(', ')}</b>. Se puede marcar después de cerrar.</p>` : ''}
      ${vacias ? `<p class="alerta">Ojo: el cuadro tiene ${plural(vacias, 'casilla vacía', 'casillas vacías')}.</p>` : ''}
      ${pie('Cerrar quincena')}`, async () => {
      await guardarPendientes();
      const v = vigentes(rangoQ().desde);
      await rpc('s10_cerrar_quincena', { p_anio: q.anio, p_mes: q.mes, p_quincena: q.n, p_resultado: listaNomina().map(({ pago, ...r }) => r), p_parametros: v });
      await cargarNom(); avisar('Quincena cerrada.', 'ok');
    }, true);
  };
  const reabrirQuincena = () => abrir(`<h2 id="dlg-t">¿Reabrir la quincena?</h2>
      <p>Se podrán cambiar otra vez el cuadro y la nómina. Al cerrarla de nuevo se vuelve a calcular.</p>
      ${campo('ra-motivo', 'Motivo', '', 'maxlength="200"')}${pie('Reabrir')}`, async (g) => {
    await rpc('s10_reabrir_quincena', { p_anio: q.anio, p_mes: q.mes, p_quincena: q.n, p_motivo: $('#ra-motivo', g).value.trim() });
    await cargarNom(); avisar('Quincena reabierta.', 'ok');
  }, true);

  /* ---------- Comprobantes para imprimir ---------- */
  const imprimirComprobantes = () => {
    const ls = listaNomina(); if (!ls.length) return avisar('No hay nada que imprimir.', 'mal');
    const titulo = `${$('#n-nombre').textContent} de ${q.anio}`, { desde, hasta } = rangoQ();
    const filas = (L) => L.map(([t, d, v]) => `<tr><td>${esc(t)}${d ? ` <small>(${esc(d)})</small>` : ''}</td><td>${plata(v)}</td></tr>`).join('');
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Comprobantes · ${esc(titulo)}</title><style>
      @page{size:letter;margin:12mm}*{box-sizing:border-box}body{font:12px/1.35 Arial,sans-serif;color:#111;margin:0}
      .c{border:1.5px solid #111;border-radius:6px;padding:10px 12px;margin:0 0 10mm;break-inside:avoid}
      .c header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #d9261c;padding-bottom:6px;margin-bottom:8px}
      .c h1{font-size:15px;margin:0}.c h2{font-size:13px;margin:0}.c header small{display:block;color:#555}
      .g{display:grid;grid-template-columns:1fr 1fr;gap:12px}table{width:100%;border-collapse:collapse}
      th{text-align:left;font-size:11px;text-transform:uppercase;color:#d9261c;border-bottom:1px solid #999;padding:2px 0}
      td{padding:2px 0;border-bottom:1px dotted #ccc}td:last-child{text-align:right;white-space:nowrap}small{color:#555}
      .t td{font-weight:700;border-bottom:none}.neto{margin-top:8px;display:flex;justify-content:space-between;background:#111;color:#fff;padding:6px 10px;border-radius:4px;font-size:14px;font-weight:700}
      .f{display:flex;gap:30px;margin-top:22px}.f div{flex:1;border-top:1px solid #111;padding-top:3px;font-size:11px;color:#555}
    </style></head><body>${ls.map((r) => { const { pagos, desc } = lineasComprobante(r); return `<section class="c">
      <header><div><h1>EDS Servi 10 · Comprobante de pago</h1><small>${esc(titulo)} · del ${fechaCorta(desde)} al ${fechaCorta(hasta)}</small></div>
        <div style="text-align:right"><h2>${esc(r.nombre)}</h2><small>C.C. ${esc(r.cedula || '—')} · ${esc(r.cargo || 'Bombero')}</small><small>Salario ${plata(r.salario)} · ${esc(r.medio_pago || '')}${r.numero_cuenta ? ' ' + esc(r.numero_cuenta) : ''}</small></div></header>
      <div class="g"><table><tr><th colspan="2">Pagos</th></tr>${filas(pagos)}<tr class="t"><td>Total pagos</td><td>${plata(r.total_pagos)}</td></tr></table>
        <table><tr><th colspan="2">Descuentos</th></tr>${filas(desc)}<tr class="t"><td>Total descuentos</td><td>${plata(r.total_desc)}</td></tr></table></div>
      <div class="neto"><span>Neto a pagar</span><span>${plata(r.neto)}</span></div>
      <div class="f"><div>Firma del ${esGerente(r) ? 'gerente' : 'bombero'}</div><div>Entregó</div></div></section>`; }).join('')}</body></html>`;
    const w = window.open('', '_blank');
    if (!w) return avisar('El navegador bloqueó la ventana. Permita ventanas emergentes para imprimir.', 'mal');
    w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  };

  /* ---------- Excel de la nómina ---------- */
  const excelNomina = () => {
    const X = window.ParqExcel; if (!X) return avisar('No se pudo preparar el Excel.', 'mal');
    const ls = listaNomina(); if (!ls.length) return avisar('No hay nada que exportar.', 'mal');
    const $c = (t, ancho = 13) => ({ t, tipo: 'plata', ancho }), h = (t) => ({ t, tipo: 'num', ancho: 9 });
    const hoja = {
      nombre: 'Nómina', titulo: `EDS Servi 10 · Nómina ${$('#n-nombre').textContent} de ${q.anio}${cerrada() ? ' (cerrada)' : ' (sin cerrar)'}`,
      columnas: [{ t: 'Empleado', ancho: 24 }, { t: 'Cédula', ancho: 12 }, $c('Salario'), h('Días'), h('Horas'), h('H. noct.'), h('H. dom/fest'), h('H. dom. noct.'), h('H. extra'),
        $c('Sueldo'), $c('Vacaciones'), $c('Incapacidad'), $c('Rec. nocturno'), $c('Dominical/fest.'), $c('Dom. nocturno'), $c('Horas extra'), $c('Aux. transporte'), $c('Otros pagos'),
        $c('Salud'), $c('Pensión'), $c('Otros descuentos'), $c('Préstamos'), $c('Neto a pagar', 14), { t: 'Medio de pago', ancho: 13 }, { t: 'Cuenta', ancho: 16 }, { t: 'Estado', ancho: 14 }, { t: 'Fecha de pago', ancho: 13 }, { t: 'Pagado por', ancho: 14 }],
      filas: ls.map((r) => [r.nombre, r.cedula || '', r.salario, r.dias, r.horas, r.h_noc, r.h_df, r.h_dn, r.h_ex_d,
        r.sueldo, r.vacaciones, r.incapacidad, r.rec_noc, r.rec_df, r.rec_dn, r.ex_d, r.aux, r.otros_pagos, r.salud, r.pension, r.otros_desc, r.prestamo || 0, r.neto, r.medio_pago || '', r.numero_cuenta || '', r.pago ? 'Pagado' : 'Sin pagar', r.pago ? r.pago.fecha_pago.split('-').reverse().join('/') : '', r.pago ? r.pago.metodo_pago : '']),
    };
    const T = (k) => ls.reduce((t, r) => t + Number(r[k] || 0), 0);
    hoja.filas.push([], ['TOTAL', '', '', '', T('horas'), T('h_noc'), T('h_df'), T('h_dn'), T('h_ex_d'), T('sueldo'), T('vacaciones'), T('incapacidad'), T('rec_noc'), T('rec_df'), T('rec_dn'), T('ex_d'), T('aux'), T('otros_pagos'), T('salud'), T('pension'), T('otros_desc'), T('prestamo'), T('neto')]);
    const nov = { nombre: 'Novedades', columnas: [{ t: 'Empleado', ancho: 24 }, { t: 'Tipo', ancho: 11 }, { t: 'Concepto', ancho: 24 }, $c('Valor')],
      filas: ls.flatMap((r) => r.novedades.map((x) => [r.nombre, x.tipo === 'pago' ? 'Pago' : 'Descuento', x.concepto, x.valor])) };
    const bytes = X.libro(nov.filas.length ? [hoja, nov] : [hoja]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `servi10-nomina-${q.anio}-${String(q.mes).padStart(2, '0')}-Q${q.n}.xlsx`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const eventosNom = () => {
    $('#nomina').addEventListener('click', (ev) => { const b = ev.target.closest('[data-nom]'); if (b) detalleNomina(b.dataset.nom); });
    $('#n-ir').addEventListener('change', (ev) => { const [anio, mes, n] = ev.target.value.split('-').map(Number); irAQuincena({ anio, mes, n }); });
    $('[data-n-cerrar]').addEventListener('click', cerrarQuincena);
    $('[data-n-imprimir]').addEventListener('click', imprimirComprobantes);
    $('[data-n-excel]').addEventListener('click', excelNomina);
    $('#n-estado').addEventListener('click', (ev) => { if (ev.target.closest('[data-n-reabrir]')) reabrirQuincena(); });
  };

  /* ---------- Eventos ---------- */
  const eventos = () => {
    $('#b-buscar').addEventListener('input', pintarBomberos);
    $('#b-filtro').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-filtro]'); if (!b) return;
      filtro = b.dataset.filtro;
      $$('[data-filtro]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      pintarBomberos();
    });
    $('[data-nuevo-bombero]').addEventListener('click', () => fichaBombero(null));
    $('#bomberos').addEventListener('click', (ev) => { const b = ev.target.closest('[data-bombero]'); if (b) verPersonal(bomberos.find((x) => x.id === b.dataset.bombero)); });
    $('[data-nuevo-turno]').addEventListener('click', () => fichaTurno(null));
    $('#turnos').addEventListener('click', (ev) => { const b = ev.target.closest('[data-turno]'); if (b) fichaTurno(turnos.find((x) => x.id === b.dataset.turno)); });
    $('[data-nuevos-valores]').addEventListener('click', () => fichaValores(null, false));
    $('#historial').addEventListener('click', (ev) => { const b = ev.target.closest('[data-valores]'); if (b) fichaValores(valores.find((x) => x.desde === b.dataset.valores), true); });
  };

  /* ---------- Entrar: solo jefes de Servi 10 ---------- */
  Z.sesion({ etiqueta: 'Servi 10', app: 'servi10', cache: 's10_', puede: (p, jefe) => jefe,
    alEntrar: async (cliente, p) => { sb = cliente; yo = p; await iniciarApp(); } });
})();
