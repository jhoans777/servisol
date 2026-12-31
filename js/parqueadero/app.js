/* Servisol Group · Parqueadero (entradas, salidas, cobro, mensualizados y turnos)
   - Entra con la misma cuenta de la página. Lo usan el administrador y quien tenga el
     puesto "parqueadero" en Usuarios.
   - Los datos están en Supabase (tablas web.parq_*). Aquí solo se leen; todo cambio pasa
     por funciones del servidor (supabase/*-parqueadero-*.sql), que revisan el permiso y
     ponen la hora y el cobro. Ocultar botones aquí es solo comodidad.
   - Para guardar se necesita conexión. Sin señal se ve la última lista de este equipo. */
(() => {
  'use strict';
  const Z = window.Zona, C = window.ParqCobro;
  const { $, $$, esc, soloNum, num, plata, TZ, hoyStr, hora, cuando, plural, sinTildes, avisar, ocupado, mostrar, ponerEstado } = Z;
  const chapa = (p) => `<span class="chapa${/^OBJ\d{4,}$/.test(p) ? ' chapa--obj' : ''}">${esc(C.mostrar(p))}</span>`;
  const badge = (t) => t === 'mensual' ? '<span class="badge badge--ok">Mensual</span>' : t === 'credito' ? '<span class="badge badge--co">Crédito</span>' : '<span class="badge badge--co">Diario</span>';

  const IC = {
    placa: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h10"/>',
    adentro: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    turno: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    mensual: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    horario: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 8.500-6.200"/><circle cx="17" cy="16" r="5"/><path d="M17 13.500V16l1.600 1.200"/>',
    reportes: '<path d="M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-6"/>',
    tarifas: '<circle cx="12" cy="12" r="9"/><path d="M15 9c-1-2-6-2-6 .5s6 2.500 6 5-5 2.500-6 .5M12 6v12"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M12 13v3l2 1"/>',
    basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    alerta: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    foto: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 8"/>',
    wa: '<path d="M4 20l1.3-3.900A8 8 0 1 1 8.200 18.900z"/><path d="M9 9.500c0 3 2.500 5.500 5.500 5.500l1-1.500-2-1-1 .800a4 4 0 0 1-1.800-1.800l.800-1-1-2z"/>',
    camara: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
    creditos: '<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M3 11h18"/><path d="M7 15h4"/>',
  };
  const ic = Z.iconos(IC);

  /* ---------- Estado ---------- */
  // Créditos está apagado: solo se atienden diarios y mensuales. Con true vuelven la pestaña, el selector de Placa, el conteo y el filtro.
  // Una entrada vieja a crédito se sigue viendo y se cuenta aparte: no suma en Mensuales ni en lo recaudado.
  const CREDITOS = false;
  const VACIO = { turno: null, estadias: [], mensuales: [], inactivos: [], tarifas: [], ultimos: [], creditos: [] };
  // Qué se guarda en el parqueadero. Cada uno con su tarifa (pestaña Tarifas)
  const TIPOV = { carro: ['🚗', 'Carro'], moto: ['🏍️', 'Moto'], mula: ['🚛', 'Mula'], trailer: ['🚚', 'Tráiler'], objeto: ['📦', 'Objeto o carpa'] };
  const tipoV = (v) => TIPOV[v] || TIPOV.carro;
  const tarifaDe = (v) => { const t = D.tarifas.find((x) => x.vehiculo === v); return { dia: Number(t?.valor_dia || 0), hora: t?.valor_hora == null ? null : Number(t.valor_hora), mes: Number(t?.valor_mes || 0) }; };
  const cuentaTipo = (v, en, sa) => { const t = tarifaDe(v); return t.dia ? C.cuenta(v, en, sa, t.dia, t.hora) : { dias: 0, horas: 0, total: null }; };
  let sb = null, yo = null, jefe = false, D = VACIO, vista = 'placa', cargado = false;
  let filtro = 'todos', todoElDia = false, intento = null; // intento: { placa, id } para no registrar dos veces si se repite el envío
  /* ---------- Sin señal (js/sin-senal.js): contingencia con UN solo equipo en caseta ----------
     Se guardan aquí las entradas y las salidas de contado, con su hora real, y suben en ese orden (supabase/86). Lo demás pide internet. */
  const SS = window.SinSenal, Q = SS.crear('parqueadero');
  let base = [], caida = false, vencida = false; // base: los carros como los tiene el servidor. caida: hay barras pero no contesta
  const sinRed = () => !navigator.onLine || caida;
  const esRed = (e) => !navigator.onLine || (!e?.code && /fetch|network|load failed|timeout|abort/i.test(String(e?.message || e)));
  // La lista del servidor con lo que falta por enviar de este equipo encima
  const conCola = (l) => {
    const m = new Map(l.map((e) => [e.id, e]));
    for (const op of SS.ordenar(Q.lista())) {
      const e = m.get(op.id);
      if (op.t === 'entrada') { if (!e) m.set(op.id, op.e); } else if (!e || e.estado === 'abierta') m.set(op.id, { ...e, ...op.e });
    }
    return [...m.values()];
  };
  const ponerBase = (l) => { base = l; D = { ...D, estadias: conCola(l) }; };
  const claveCache = () => 'parq_cache2_' + yo.id;
  const abiertas = () => D.estadias.filter((e) => e.estado === 'abierta');
  const mensualDe = (p) => D.mensuales.find((m) => m.placa === p);
  const inactivoDe = (p) => (D.inactivos || []).find((x) => x.placa === p);
  const adentroDe = (p) => abiertas().find((e) => e.placa === p);
  const empresaDe = (id) => D.creditos.find((x) => x.id === id);
  const empresasActivas = () => D.creditos.filter((x) => x.activo);
  const autorizada = (x, p) => (x?.placas || []).includes(p); // placa autorizada para entrar a crédito con esa empresa
  const ms = (t) => Date.parse(t);
  const cuentaDe = (e) => cuentaTipo(e.vehiculo, ms(e.entrada_en), Date.now());
  const badgeV = (e) => `<span class="badge">${tipoV(e.vehiculo).join(' ')}</span>`;

  /* ---------- Avisos, errores y ventanas ---------- */
  const ERRORES = {
    // De la bandeja de revisión (supabase/86)
    ES_CREDITO: 'Ese carro es a crédito: no se cobra de contado.',
    FALTA_COBRO: 'Salió como mensual, pero ese carro es diario: falta el cobro.',
    COBRO_MENOR: 'Sin señal se cobró menos de lo que da la cuenta con las tarifas de hoy.',
    DATOS_NO_VALIDOS: 'Faltan datos del registro.',
    HECHO_MUY_VIEJO: 'Se hizo hace más de 7 días.',
    HECHO_FUTURO: 'La hora del equipo estaba adelantada.',
    SIN_PERMISO: 'No tiene permiso para hacer esto.',
    // Primero los que contienen el nombre de otro (TURNO_REPETIDO trae REPETIDO; FALTA_HORARIO trae FALTA_HORA)
    FALTA_HORARIO: 'Elija qué poner.',
    TURNO_REPETIDO: 'Los dos turnos de ese día no pueden ser el mismo.',
    SIN_TURNOS: 'Esa quincena no tiene turnos para enviar.',
    FALTA_PRIMERO: 'Primero ponga un turno ese día; después, el segundo.',
    DIA_PAGADO: 'Esta fecha pertenece a una quincena ya pagada en Nómina: no se puede cambiar.',
    REPORTE_PAGADO: 'Esta quincena ya está pagada en Nómina: no se puede volver a enviar.',
    VALORES_CAMBIARON: 'El horario cambió mientras tanto. Ya se actualizó: revise y vuelva a enviar.',
    PLACA_NO_VALIDA: 'Esa placa no es válida: use de 3 a 9 letras y números.',
    YA_ESTA_ADENTRO: 'Ese carro ya está adentro.',
    YA_ES_MENSUAL: 'Esa placa ya está en la lista.',
    REPETIDO: 'Esa entrada ya se había registrado. Intente de nuevo.',
    YA_SALIO: 'Ese carro ya salió.',
    NO_EXISTE: 'Ese registro ya no existe. Actualice la lista.',
    FALTA_REFERENCIA: 'Escriba al menos los últimos 4 números del comprobante. Si el cliente no lo tiene, toque el botón otra vez: el gerente la verá sin referencia.',
    FALTA_MEDIO: 'Elija cómo pagó: efectivo, transferencia o tarjeta.',
    FALTA_TIPO: 'Elija qué vehículo es.',
    FALTA_OBJETO: 'Escriba qué es lo que deja.',
    FALTA_DUENO: 'Escriba quién lo deja.',
    FALTA_TARIFA: 'Falta el valor de la hora. Pídale al gerente que lo escriba en Tarifas.',
    VALOR_CAMBIO: 'El valor cambió porque pasó el tiempo. Revise el nuevo total.',
    VALOR_NO_VALIDO: 'Escriba un valor válido.',
    FALTA_MOTIVO: 'Escriba el motivo.',
    FALTA_EMPRESA_CUENTA: 'Elija la empresa.',
    NO_COMPARTE: 'El celular no dejó compartir el PDF. Descárguelo o envíe solo el mensaje.',
    FALTA_EMPRESA: 'Escriba la empresa o el dueño.',
    SIN_TURNO: 'No hay turno abierto. Ábralo en la pestaña Turno.',
    TURNO_DE_OTRO: 'Usted no está en ese turno. Ábralo o entre desde la pestaña Turno.',
    TURNO_ABIERTO: 'Ya hay un turno abierto.',
    SIN_HORARIO: 'Usted no tiene turno asignado en el horario. Pídale al gerente que se lo ponga en Horarios.',
    FALTA_HORA: 'Escriba el día y la hora en que entró.',
    HORA_FUTURA: 'Esa hora todavía no ha llegado.',
    FECHAS_AL_REVES: 'La salida debe ser después de la entrada.',
    FECHAS_CRUZADAS: 'Ese carro ya tiene otro registro a esa hora. Revise las fechas.',
    SIN_CAJA_ESE_DIA: 'Ese día no hubo turno, así que no hay caja donde sumar la plata.',
    ES_MENSUAL: 'Esa placa es mensual: no se cobra.',
    HORA_CRUZADA: 'Ese carro ya tuvo una salida después de esa hora. Revise el día y la hora.',
    HORARIO_NO_VALIDO: 'Escriba el nombre y las dos horas del turno.',
    PERSONA_NO_VALIDA: 'Esa persona ya no tiene ese puesto. Revíselo en Usuarios.',
    PUESTO_NO_VALIDO: 'El celador es del parqueadero o de la bomba.',
    DOS_TURNOS: 'Hay alguien puesto dos veces el mismo día. Cámbielo antes de guardar.',
    DOS_JUNTOS: 'En cada puesto va una sola persona a la vez. Cámbielo antes de guardar.',
    DOS_FIJOS: 'Otra persona ya tiene turno fijo en ese mismo puesto y hora. Quíteselo primero.',
    TRES_TURNOS: 'Una persona puede tener máximo dos turnos el mismo día.',
    FALTA_PERSONA: 'Elija la persona.',
    FALTA_DIA_DESCANSO: 'Elija si empieza descansando sábado o domingo.',
    FECHA_FIJO: 'Elija una fecha de hoy en adelante, máximo 8 semanas.',
    HORARIO_CAMBIO: 'El horario cambió mientras lo revisaba. Cierre esta ventana y vuelva a intentarlo: no se guardó nada.',
    FALTA_87: 'Falta instalar el descanso alternado del turno fijo en Supabase (archivo 87).',
    FALTA_74: 'Falta instalar el horario por quincena en Supabase (archivo 74).',
    FALTA_73: 'Falta instalar el turno fijo en Supabase (archivo 73).',
    RANGO_NO_VALIDO: 'Revise las fechas. Se pueden agendar hasta 62 días a la vez.',
    FALTA_CONTADO: 'Escriba cuánto efectivo contó. Si no hay, escriba 0.',
    YA_NO_ES_MENSUAL: 'Esa placa ya no es mensual.',
    MESES_NO_VALIDOS: 'Elija de 1 a 12 meses.',
    PAGO_CAMBIO: 'Alguien acaba de registrar un pago o cambió la fecha de esta placa. Revise antes de cobrar.',
    FALTA_VALOR_MES: 'Falta el valor del mes. Un gerente o administrador lo pone en Tarifas.',
    ANULE_EL_ULTIMO: 'Primero anule el pago más reciente de esa placa.',
    PLAZO_NO_VALIDO: 'Elija una fecha de hoy en adelante.',
    FALTA_CONCEPTO: 'Escriba en qué se gastó.',
    FALTA_FOTO: 'Falta la foto del comprobante.',
    YA_ARCHIVADO: 'Ese comprobante ya está archivado en Drive: no se puede cambiar.',
    MES_ACTUAL: 'Las fotos del mes actual no se pueden borrar.',
    FALTA_SINCRONIZAR: 'Espere el chulo verde de Google Drive y marque la casilla.',
    CARPETA_SIN_PERMISO: 'El navegador no dio permiso para leer la carpeta.',
    RESPALDO_CAMBIO: 'Algo cambió desde que guardó (un pago, una foto o un archivo de la carpeta). No se borró nada: guarde los comprobantes otra vez.',
    FOTO_NO_VALIDA: 'No se pudo usar esa foto. Tómela otra vez.',
    FOTO_NO_LEIDA: 'No se pudo leer esa imagen. Tome la foto otra vez o elija otra.',
    FOTO_NO_SUBIO: 'No se pudo subir la foto. Revise la señal e intente de nuevo.',
    PAGO_NO_EXISTE: 'Ese pago ya no existe.',
    FECHA_FUTURA: 'La fecha no puede ser después de hoy.',
    TIENE_PAGO: 'Ese mes tiene un pago registrado. Anule el pago en la lista de pagos de la placa.',
    SIN_FECHA: 'Esta placa no tiene fecha de pago. Póngasela en Cambiar datos.',
    FALTAN_CARROS: 'Elija al menos un carro.',
    DEMASIADOS_CARROS: 'Son demasiados carros para un solo pago (máximo 40).',
    PLACA_REPETIDA: 'Hay una placa repetida en el pago.',
    PAGO_NO_CUADRA: 'Lo que pagó no cuadra con lo que cubre. Revise los carros y los meses.',
    CEDULA_NO_VALIDA: 'Escriba la cédula de quien retira el vehículo (solo números).',
    FALTA_RETIRA: 'Escriba el nombre de quien retira el vehículo.',
    SOLO_MAS_TEMPRANO: 'Solo puede poner una hora más temprana. Para ponerla más tarde, pídaselo al gerente.',
    SOLO_JEFE_MENOS: 'Cobrar menos de lo calculado solo lo puede hacer el gerente o el administrador.',
    EMPRESA_NO_VALIDA: 'Esa empresa ya no existe o está inactiva.',
    EMPRESA_REPETIDA: 'Ya hay una empresa con ese nombre.',
    PLACA_NO_AUTORIZADA: 'Esa placa no está autorizada para crédito con esa empresa. Pídale al gerente que la agregue en Créditos.',
    ABONO_MAYOR: 'El abono es mayor que lo que debe la empresa.',
    ABONO_YA_GUARDADO: 'Ese abono ya había quedado guardado con otros datos. Cierre y revise el historial antes de hacer otro.',
    ABONO_NO_EXISTE: 'Ese abono ya no existe.',
    FALTA_QUIEN_RECIBE: 'Elija quién recibe la plata: gerencia o la caja del turno.',
    // Avisos al celular
    AVISOS_SIN_INSTALAR: 'Falta instalar los avisos en Supabase (archivo 80 y función avisos).',
    PERMISO_NEGADO: 'El celular no dio permiso para mostrar avisos. Actívelo en los ajustes del navegador.',
    CELULAR_NO_VALIDO: 'Este navegador no sirve para recibir avisos. Use Chrome en Android o la pantalla de inicio en iPhone.',
    AVISO_NO_SALIO: 'No se pudo enviar el aviso de prueba. Intente de nuevo en un momento.',
    PASARON_10: 'Ya pasaron los 10 minutos para corregirlo usted. Pídaselo al gerente.',
    PLACA_ADENTRO: 'Una de las dos placas está adentro. Primero dele salida.',
    DEBE_MENSUALIDAD: 'Esa placa debe meses: primero tiene que pagar. Después sí se puede dejar inactiva.',
    FALTA_FECHA_PAGO: 'Escriba la fecha del próximo pago.',
    ESTA_INACTIVA: 'Esa placa está en Inactivos: reactívela desde allí y conserva sus datos.',
    ...window.TurnosCaja.ERRORES,
    // Aquí no se consigna (sinConsignar)
    TURNO_VENCIDO: 'Su turno ya terminó. Haga el cierre. Para seguir registrando, abra el turno nuevo.',
    TURNO_CERRADO: 'Ese turno ya se cerró.',
  };
  const sinInstalar = (e) => Z.sinInstalar(e) || e?.code === '42703'; // 42703: falta una columna nueva
  const textoBase = Z.errores(ERRORES, { etiqueta: 'Parqueadero', sinRed: 'No hay conexión: no se guardó. Intente de nuevo cuando vuelva la señal.',
    instalar: 'Falta instalar el parqueadero en Supabase (archivos 08, 09, 10, 11, 13, 14, 15, 16, 19 a 27, 33, 38, 59, 60, 65, 71 y 90).' });
  // El servidor dice cuándo es su próximo turno: "TURNO_TEMPRANO sigue=2026-12-19T18:00"
  const textoTemprano = (d, h) => {
    const t = Date.parse(`${d}T${h}:00-05:00`), dia = hoyStr(t) === hoyStr() ? 'hoy' : hoyStr(t) === hoyStr(Date.now() + 864e5) ? 'mañana' : 'el ' + fechaLarga(d).toLowerCase();
    return `Ahora no tiene turno asignado. Su próximo turno es ${dia} a las ${doce(h)} y puede abrirlo desde las ${hora(t - 18e5)}`;
  };
  // El servidor dice cuánto se debe todavía: "ABONO_MAYOR saldo=50000"
  const textoError = (e) => { if (e?.code === '42703') return textoBase({ code: '42P01' }); const h = /TURNO_TEMPRANO sigue=([\d-]+)T([\d:]+)/.exec(e?.message || ''); if (h) return textoTemprano(h[1], h[2]);
    const k = window.TurnosCaja.textoError(e, plata); if (k) return k;
    const x = /ABONO_MAYOR saldo=(\d+)/.exec(e?.message || ''); return !x ? textoBase(e) : Number(x[1]) ? `El abono no puede ser mayor que el saldo: la empresa debe ${plata(x[1])}.` : 'Esa empresa no debe nada.'; };
  const textoLectura = (e) => sinInstalar(e) ? textoError(e) : 'No se pudo cargar. Revise la conexión.';
  const rpc = (nombre, datos) => Z.rpc(sb, nombre, datos);
  const { dlg, abrir, pie } = Z.ventana(textoError);
  const segMedio = (m) => `<div class="seg seg--tres seg--medio" role="group" aria-label="Medio de pago">${['Efectivo', 'Transferencia', 'Tarjeta'].map((x) => `<button type="button" data-medio="${x}" aria-pressed="${x === m}">${x}</button>`).join('')}</div>`;
  const medioDe = (f) => $('[data-medio][aria-pressed="true"]', f)?.dataset.medio || null;
  // Los campos de plata se ven con puntos: 20.000
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-plata]')) return;
    const v = soloNum(e.target.value).slice(0, 9);
    e.target.value = v ? num(v) : '';
  }, true);
  const valorDe = (inp) => { const v = soloNum(inp.value); return v === '' ? null : Number(v); };

  /* ---------- Datos ---------- */
  const todas = async (hacer) => {
    let out = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await hacer().range(desde, desde + 999);
      if (error) throw error;
      out = out.concat(data);
      if (data.length < 1000) return out;
    }
  };
  /* Dos clases de datos, para gastar pocos datos:
     - Lo vivo (turno, carros adentro y los que salieron): cada minuto, y solo las columnas que se usan.
     - Las listas (mensuales, tarifas, créditos, inactivas, últimos pagos): al entrar, al abrir su pestaña, al tocar
       "En línea" y después de guardar. Las arma parq_catalogo; al empleado no le llegan NIT, teléfonos, valores ni saldos. */
  const CADA = 60000, VIEJAS = 10 * 60000;
  const COLS = 'id,placa,vehiculo,tipo,estado,empresa,nombre,telefono,objeto,numero,entrada_en,entrada_por_nombre,entrada_turno_nombre,entrada_motivo,entrada_editada_por,salida_en,salida_por_nombre,dias,horas,valor_dia,valor_hora,calculado,cobrado,medio,corregido,cobro_anulado,recibo_perdido,retira_nombre,retira_cedula,empresa_credito_id,turno_id,agregada,fechas_motivo,referencia,registrada_en';
  const COLS_MES = 'id,placa,empresa,meses,valor,medio,gerencia,turno_id,hasta,motivo,creado_en,creado_por,creado_por_nombre,anulado,anulado_por,anulado_motivo,foto,foto_por,foto_en,grupo,comprobante_archivado_en';
  let con86 = true; // el código provisional OFF-XXXX llega con el SQL 86; sin él, la página sigue igual
  const leerEstadias = async (filtro) => {
    try { return await todas(() => filtro(sb.from('parq_estadias').select(COLS + (con86 ? ',codigo_sin_senal' : '')))); }
    catch (e) { if (e?.code !== '42703' || !con86) throw e; con86 = false; return leerEstadias(filtro); }
  };
  const colsMes = () => COLS_MES + (jefe ? ',comprobante_ruta_drive' : ''); // dónde quedó en Drive solo lo ven los jefes
  const LISTAS = ['mensuales', 'tarifas', 'inactivos', 'ultimos', ...(CREDITOS ? ['creditos'] : [])];
  // Cerrar el turno y turnos sin cerrar: js/turnos-caja.js. Sin consignaciones ni saldos (pedido del 2026-12-30)
  const caja = window.TurnosCaja.crear({ punto: 'parqueadero', sinConsignar: true, sb: () => sb, abrir, pie, avisar, textoError: (e) => textoError(e), alCambiar: () => { cierres = null; return cargar(); } });
  // Reportes (jefes): js/parqueadero/reportes.js
  const reportes = window.ParqReportes.crear({ rpc, Z, Excel: window.ParqExcel, quien: () => yo.nombre, visible: () => vista === 'reportes',
    textoError: (e) => Z.sinInstalar(e) ? 'Falta instalar los reportes en Supabase (archivo 89).' : /SIN_PERMISO/.test(e?.message) ? textoError(e) : 'No se pudo cargar el reporte. Revise la conexión.' });
  let pidiendo = null, otraVez = false, faltan = new Set(), listasDe = { t: 0, dia: '' };
  const pedir = async () => {
    const que = [...faltan]; faltan = new Set();
    try {
      const inicioDia = new Date(hoyStr() + 'T00:00:00-05:00').toISOString();
      // Las salidas de hoy y, si el turno abierto empezó ayer (el de la noche), también las de su turno
      const desde = (t) => t?.abierto_en && ms(t.abierto_en) < ms(inicioDia) ? new Date(ms(t.abierto_en)).toISOString() : inicioDia;
      // Primero lo de la caja: de paso cierra lo que ya venció (respaldo del reloj de Supabase)
      const deCaja = await caja.cargar();
      if (deCaja?.sinInstalar) throw { code: 'PGRST202' };
      const pTurno = rpc('parq_turno');
      const [dentro, salidas, turno, listas] = await Promise.all([
        leerEstadias((q) => q.eq('estado', 'abierta').order('id')),
        pTurno.then((t) => leerEstadias((q) => q.eq('estado', 'cerrada').gte('salida_en', desde(t)).order('id'))),
        pTurno,
        que.length ? rpc('parq_catalogo', { p_que: que }) : {},
      ]);
      if (otraVez) return que.forEach((x) => faltan.add(x)); // se guardó algo mientras se leía: se vuelve a leer
      const fuera = new Set(salidas.map((e) => e.id));
      D = { ...D, ...listas, turno: turno || null };
      ponerBase([...dentro.filter((e) => !fuera.has(e.id)), ...salidas]); caida = vencida = false;
      if (que.includes('creditos')) historiales.clear();
      if (LISTAS.every((x) => que.includes(x))) listasDe = { t: Date.now(), dia: hoyStr() };
      cargado = true;
      guardarCopia();
    } catch (e) { que.forEach((x) => faltan.add(x)); throw e; } // lo que no llegó se pide la próxima vez
  };
  // Copia para ver la lista sin señal. Sin NIT, cédulas ni teléfonos: queda en el celular
  const sinPrivado = ({ nit, tel_cliente, tel_conductor, telefono, retira_cedula, contacto, ...x }) => x;
  const guardarCopia = () => {
    const c = { ...D, estadias: base.map(sinPrivado), mensuales: D.mensuales.map(sinPrivado), creditos: D.creditos.map(sinPrivado),
      inactivos: (D.inactivos || []).map((x) => ({ ...x, datos: sinPrivado(x.datos || {}) })) };
    Q.guardarFoto(c).then(() => localStorage.removeItem(claveCache()));
  };
  const fallo = (t) => { const f = $('#falla'); f.textContent = t; f.hidden = !t; };
  // que: las listas que hay que volver a leer. auto: es el repaso de cada minuto, no algo que hizo la persona
  const cargar = (que = [], auto = false) => {
    que.forEach((x) => faltan.add(x));
    if (pidiendo) { if (!auto || que.length) otraVez = true; return pidiendo; }
    pidiendo = (async () => {
      try {
        do { otraVez = false; await pedir(); } while (otraVez);
        fallo('');
        if (!auto && vista === 'turno') cargarSub(); // Horarios no: se lee al entrar, al cambiar de semana o mes, o al tocar En línea
        return true;
      } catch (e) {
        if (esRed(e)) caida = true; else if (SS.sesionVencida(e)) vencida = true;
        if (sinInstalar(e)) fallo(textoError(e));
        else if (!esRed(e) && !vencida) fallo('No se pudo actualizar la lista. Lo que ve puede estar atrasado.');
        return false;
      } finally { pidiendo = null; estadoRed(); pintar(); }
    })();
    return pidiendo;
  };
  // Si las listas son de otro día (cambia quién debe) o tienen más de 10 minutos
  const siViejas = () => listasDe.dia !== hoyStr() || Date.now() - listasDe.t > VIEJAS ? LISTAS : [];
  const ponerEstadia = (e) => { // mostrar enseguida lo que respondió el servidor
    ponerBase([e, ...base.filter((x) => x.id !== e.id)].filter((x) => x.estado !== 'anulada'));
    pintar(); cargar();
  };
  const estadoRed = () => {
    const b = $('#red'), sin = sinRed(), l = Q.lista(), n = l.filter((op) => !op.error).length;
    b.dataset.estado = sin ? 'sin' : n ? 'pendiente' : 'ok';
    $('span', b).textContent = sin ? 'Sin señal' : n ? `Subiendo ${n}…` : 'En línea';
    b.title = sin ? 'Solo se registran entradas y salidas de contado. Suben cuando vuelva la señal.' : 'Toque para actualizar';
    SS.franja($('#sin-senal'), { sinRed: sin, n, vencida, ajenas: Q.ajenas(), texto: 'Sin internet — modo contingencia. Use UN SOLO equipo en caseta mientras vuelve la señal.',
      retenidos: l.filter((op) => op.error).map((op) => `${op.t === 'entrada' ? 'Entrada' : 'Salida'} de ${C.mostrar(op.e.placa)}: ${op.error}`) });
  };
  // Guarda en este equipo y lo muestra de una vez. Si no se puede guardar, la ventana lo dice y no se entrega recibo
  const guardarLocal = async (op) => {
    await Q.poner({ origen: sinTurno() ? 'administracion' : 'turno', turno: sinTurno() ? null : D.turno.id, sinRed: true, ...op });
    ponerBase(base); pintar(); estadoRed(); vaciar();
    return op.e;
  };
  // El empleado solo registra dentro de su turno; el turno nuevo se abre con internet
  const ESPERA = 30 * 6e4; // si el relevo no llega, el que sale puede seguir cobrando media hora (supabase/90)
  const turnoVivo = () => { if (!puedeCaja()) throw new Error('SIN_TURNO'); if (!sinTurno() && Date.now() >= ms(D.turno.hasta) + ESPERA) throw new Error('TURNO_VENCIDO'); };
  const entradaLocal = (id, placa, vehiculo, nombre, telefono) => {
    turnoVivo();
    const m = mensualDe(placa), hecho = SS.ahora(), codigo = SS.codigo(D.estadias.map((x) => x.codigo_sin_senal)), datos = { nombre: m ? '' : nombre.trim(), telefono: m ? '' : telefono.trim() };
    return guardarLocal({ t: 'entrada', id, hecho, codigo, e: { id, placa, vehiculo, tipo: m ? 'mensual' : 'diario', estado: 'abierta', empresa: m?.empresa || '', objeto: '', numero: null, codigo_sin_senal: codigo, entrada_en: hecho, entrada_por_nombre: yo.nombre,
      entrada_turno_nombre: sinTurno() ? 'Administración' : D.turno.nombre, entrada_motivo: '', recibo_perdido: false, retira_nombre: '', retira_cedula: '', cobro_anulado: false, corregido: false, pend: true, ...datos } });
  };
  const salidaLocal = (e, c, medio, perdio, ref) => {
    turnoVivo();
    if (e.tipo === 'credito') throw new Error('network');
    const hecho = SS.ahora(c?.ahora ? ms(c.ahora) : undefined), men = e.tipo === 'mensual';
    return guardarLocal({ t: 'salida', id: e.id, hecho, codigo: e.codigo_sin_senal || '', e: { placa: e.placa, vehiculo: e.vehiculo, tipo: e.tipo, id: e.id, numero: e.numero, codigo_sin_senal: e.codigo_sin_senal, entrada_en: e.entrada_en, objeto: e.objeto, nombre: e.nombre, estado: 'cerrada', salida_en: hecho, salida_por_nombre: yo.nombre, pend: true,
      ...(men ? { calculado: 0, cobrado: 0, medio: null } : { dias: c.dias, horas: c.horas, valor_dia: c.valor_dia, valor_hora: c.valor_hora, calculado: c.total, cobrado: c.total, medio, referencia: ref || '' }), corregido: false, cobro_anulado: false,
      recibo_perdido: !!perdio, retira_cedula: perdio?.cedula || '', retira_nombre: perdio?.nombre || '' } });
  };
  const enviarOp = (op) => {
    const { e } = op;
    return Z.rpc(sb, 'parq_sin_senal', { p_op: { id: op.k, tipo: op.t, hecho: op.hecho, origen: op.origen, turno: op.turno, codigo: op.codigo, estadia: op.id, placa: e.placa, vehiculo: e.vehiculo,
      ...(op.t === 'entrada' ? { nombre: e.nombre, telefono: e.telefono } : { mensual: e.tipo === 'mensual', medio: e.medio, referencia: e.referencia, cobrado: e.cobrado, cedula: e.retira_cedula, retira: e.retira_nombre }) } }, 25000);
  };
  // Sube todo en el orden en que se hizo. El servidor guarda cada una o la deja en la bandeja de revisión; solo entonces se quita de aquí
  let vaciando = null, otra = false;
  const vaciar = () => {
    if (vaciando) { otra = true; return vaciando; }
    if (!sb || !yo || !navigator.onLine || !SS.siguiente(Q.lista())) return Promise.resolve();
    let subio = false;
    vaciando = Q.solo(async () => {
      await Q.releer(); // otra pestaña pudo haber enviado algo
      for (let op; (op = SS.siguiente(Q.lista()));) {
        try {
          const r = await enviarOp(op);
          if (r.estadia) base = [r.estadia, ...base.filter((x) => x.id !== r.estadia.id)].filter((x) => x.estado !== 'anulada');
          await Q.quitar(op.k); caida = vencida = false; subio = true;
          if (r.estado === 'revision') avisar(`${op.t === 'entrada' ? 'La entrada' : 'La salida'} de ${C.mostrar(op.e.placa)} quedó en revisión del administrador: ${textoError({ code: 'P0001', message: r.error })}`, 'mal');
        } catch (err) {
          if (SS.rechazo(err)) { await Q.cambiar(op.k, { error: SS.faltaInstalar(err) ? 'Falta instalar el archivo 86 en Supabase.' : textoError(err) }); continue; }
          if (SS.sesionVencida(err)) vencida = true; else caida = true;
          break;
        }
      }
    }).catch((e) => console.warn('[Parqueadero] envío:', e)).finally(() => {
      vaciando = null; ponerBase(base); estadoRed(); pintar(); if (subio) cargar();
      if (otra) { otra = false; if (!caida && !vencida) vaciar(); }
    });
    return vaciando;
  };
  // Hacer cierre: con todo subido, para que la caja esté completa
  const cajaCompleta = async () => {
    if (Q.lista().length) await vaciar();
    if (Q.lista().length) avisar('Hay entradas o salidas por enviar. Espere la señal y toque «Enviar ahora» antes de tocar la caja.', 'mal');
    return !Q.lista().length;
  };
  const salir = async () => {
    if (!yo) return true;
    await Q.releer().catch(() => {});
    if (Q.lista().length) await vaciar();
    const n = Q.lista().length;
    if (n) avisar(`No se puede cerrar la sesión: hay ${plural(n, 'registro', 'registros')} por enviar. Busque señal y toque «Enviar ahora».`, 'mal');
    return !n;
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ss-enviar],[data-ss-entrar],[data-ss-reintentar]'); if (!b) return;
    if ('ssEntrar' in b.dataset) { mostrar('entrar'); return $('#en-usuario').focus(); }
    if ('ssReintentar' in b.dataset) for (const op of Q.lista()) if (op.error) await Q.cambiar(op.k, { error: null });
    if (!navigator.onLine) { estadoRed(); return avisar('Todavía no hay internet. Lo guardado se envía solo cuando vuelva.', 'mal'); }
    ocupado(b, true); await vaciar(); ocupado(b, false);
    if (!Q.lista().length) avisar('Todo quedó enviado.', 'ok'); else if (caida) avisar('El servidor no contestó. Lo guardado sigue en este equipo.', 'mal');
  });
  // Sin internet no se tocan turnos, caja, mensualidades, créditos, horas, cobros hechos ni reportes
  SS.bloquear(() => navigator.onLine, '[data-abrir-turno],[data-cerrar-turno],[data-revisar-caja],#form-gasto,[data-quitar-gasto],[data-hora],[data-cambiar-hora],[data-vehiculo],[data-fechas],[data-agregar-salida],[data-salio-antes],[data-otro],[data-corregir],[data-anular-cobro],[data-anular-entrada],[data-mio],[data-reentrar],[data-tr],[data-reporte-dia],[data-cambiar-placa],[data-cubrio],'
    + '[data-mensual],[data-mensual-nuevo],[data-pagar-mes],[data-anular-mes],[data-eliminar-mes],[data-eliminar-placa],[data-reactivar],[data-plazo],#m-pagar-varios,#m-cuenta,#m-excel,[data-cr-abono],[data-anular-abono],[data-credito-nuevo],#form-tarifas,[data-tab="horario"],[data-tab="tarifas"],[data-tab="creditos"],[data-sub="dia"],[data-sub="horario"],[data-excel-horario],#campana,#tipos [data-tipo="objeto"]', avisar);
  const porRevisar = SS.bandeja({ punto: 'parqueadero', rpc: (n, d) => Z.rpc(sb, n, d, 20000), abrir, pie, textoError: (e) => textoError(e), el: $('#por-revisar') });
  window.addEventListener('online', () => { if (yo) { caida = false; vaciar(); cargar(siViejas()); } });
  window.addEventListener('offline', () => { if (yo) { estadoRed(); pintar(); } });

  /* ---------- Arranque de la app ---------- */
  const iniciarApp = async () => {
    Object.keys(localStorage).filter((k) => k.startsWith('parq_cache_')).forEach((k) => localStorage.removeItem(k)); // la copia vieja traía NIT y teléfonos
    await Q.abrir(yo.id);
    for (const op of Q.lista()) if (op.error) await Q.cambiar(op.k, { error: null }); // al abrir se intenta otra vez
    let c = (await Q.foto())?.d; if (!c) try { c = JSON.parse(localStorage.getItem(claveCache())); } catch {}
    if (c?.estadias && c?.mensuales && c?.tarifas) { D = { ...VACIO, ...c }; cargado = true; }
    ponerBase(D.estadias);
    mostrar('app');
    armar(); verVista('placa'); estadoRed();
    window.MiTurno.mostrar($('#mi-turno'), sb, yo); iniciarAvisos();
    let ultimo = Date.now();
    vaciar(); await cargar(LISTAS); if (jefe) porRevisar.cargar();
    // Con la pantalla oculta no se pide nada; al volver se actualiza enseguida
    setInterval(() => { if (document.hidden) return; ultimo = Date.now(); if (navigator.onLine) { vaciar(); cargar(listasDe.dia === hoyStr() ? [] : LISTAS, true); } else pintar(); }, CADA);
    const volvio = () => { if (document.hidden || Date.now() - ultimo < 5000) return; ultimo = Date.now(); vaciar(); cargar(siViejas()); if (jefe && navigator.onLine) porRevisar.cargar(); };
    document.addEventListener('visibilitychange', volvio); window.addEventListener('focus', volvio);
  };

  const TABS = () => [['placa', 'Placa'], ['adentro', 'Adentro'], ['turno', 'Turno'], ['mensual', 'Mensuales'], ...(jefe && CREDITOS ? [['creditos', 'Créditos']] : []), ...(jefe ? [['horario', 'Horarios'], ['reportes', 'Reportes'], ['tarifas', 'Tarifas']] : [])];
  const armar = () => {
    Z.cuenta(yo, yo.rol === 'admin' ? 'Administrador' : yo.rol === 'gerente' ? 'Gerente del parqueadero' : 'Empleado del parqueadero');
    Z.pestanas(TABS(), ic);
    $('#m-agregar').hidden = !jefe;
    $('#m-excel').hidden = $('#m-cuenta').hidden = !jefe;
    if (jefe) armarRespaldo(); else $('#m-respaldo').remove();
    $('#cr-agregar').hidden = !jefe;
    if (CREDITOS) { $('#a-filtro').classList.replace('seg--tres', 'seg--cuatro'); $('#a-filtro').insertAdjacentHTML('beforeend', '<button type="button" data-filtro="credito"></button>'); }
    if (jefe) {
      // El horario tiene su propio apartado para quien lo arma
      $('[data-vista=horario]').append($('#turno-horario')); $('#turno-horario').hidden = false;
      $('[data-sub=horario]').remove(); $('#t-sub').classList.remove('seg--tres');
      Z.barraAdmin(yo, 'parqueadero');
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); });
    $('#red').addEventListener('click', async () => { if (vista === 'horario') cargarSemana(); else if (vista === 'reportes') reportes.leer(); if (await cargar(LISTAS)) avisar('Lista actualizada.'); else avisar('No se pudo actualizar.', 'mal'); });
    Z.menuCuenta(); window.Firma?.iniciar(sb, yo);
    eventosPlaca(); eventosAdentro(); eventosTurno(); eventosHorario(); eventosMensuales(); eventosTarifas(); eventosCreditos();
    if (jefe) reportes.eventos(); else $('[data-vista=reportes]').remove();
  };

  const DE_PESTANA = { mensual: ['mensuales', 'ultimos', 'inactivos'], creditos: ['creditos'], tarifas: ['tarifas'] };
  const irA = (v) => { verVista(v); if (navigator.onLine) { const q = DE_PESTANA[v] || (v === 'placa' ? siViejas() : []); if (q.length) cargar(q, true); } };
  const verVista = (v) => {
    vista = v;
    $$('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
    $$('[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === v));
    $('#franja').hidden = ['turno', 'mensual', 'horario', 'reportes', 'tarifas', 'creditos'].includes(v);
    pintar(); if (v === 'turno') cargarSub(); else if (v === 'horario') cargarSemana(); else if (v === 'reportes') reportes.leer(); window.scrollTo(0, 0);
    if (v === 'placa' && matchMedia('(min-width:1024px)').matches) $('#placa').focus();
  };
  const porTipo = (l) => l.reduce((c, e) => { c.todos++; c[e.tipo]++; return c; }, { todos: 0, diario: 0, mensual: 0, credito: 0 });
  const pintar = () => {
    if (!yo) return;
    $('#titulo-sub').textContent = Z.hoyLargo();
    const c = porTipo(abiertas()), n = (x) => cargado ? num(x) : '–';
    $('#franja').innerHTML = [['Adentro', c.todos], ['Diarios', c.diario], ['Mensuales', c.mensual], ...(CREDITOS ? [['Crédito', c.credito]] : [])].map(([t, x]) => `<div><small>${t}</small><b>${n(x)}</b></div>`).join('');
    ({ placa: pintarPlaca, adentro: pintarAdentro, turno: pintarTurno, mensual: pintarMensuales, horario: pintarSemana, reportes: () => {}, tarifas: llenarTarifas, creditos: pintarCreditos })[vista]();
    recordarCierre(); pintarCampana();
  };

  /* =========================================================
     1 · PLACA: registrar la entrada
     ========================================================= */
  const placaEscrita = () => C.normalizar($('#placa').value);
  let guardando = false, queEntra = null, tipoElegido = false; // tipoElegido: lo tocaron; si no, se deduce de la placa y, si no se sabe, mula
  let modoCredito = false, empresaElegida = null;
  // Lo que se escribió la última vez que vino ese carro: se llena solo y se puede cambiar
  const conocidos = new Map(); let relojCli = 0;
  const buscarCliente = (p) => {
    clearTimeout(relojCli);
    if (conocidos.has(p) || sinRed() || !C.comun(p)) return;
    relojCli = setTimeout(async () => {
      let c; try { c = await rpc('parq_cliente', { p_placa: p }); } catch { return; }
      conocidos.set(p, c);
      if (!c || placaEscrita() !== p || guardando) return;
      for (const [i, v] of [['#q-nombre', c.nombre], ['#q-tel', c.telefono]]) if (!$(i).value) $(i).value = v || '';
      pintarPlaca();
    }, 350);
  };
  const pintarPlaca = () => {
    // Sin turno no se registra: así todo carro queda a nombre de alguien
    const falta = cargado && !puedeCaja();
    $('#form-entrada').hidden = falta; $('#placa-turno').hidden = !falta;
    if (falta) {
      const x = tarjetaAbrir('Los carros que entren quedan en su turno.');
      if ($('#placa-turno').dataset.x !== x) { $('#placa-turno').innerHTML = x; $('#placa-turno').dataset.x = x; }
      return;
    }
    const p = placaEscrita(), ok = C.valida(p), m = mensualDe(p), e = adentroDe(p);
    if (!tipoElegido) queEntra = conocidos.get(p)?.vehiculo || C.parece(p) || (m && mesDe(m).k !== 'sin' ? m.vehiculo : null) || 'mula';
    const obj = queEntra === 'objeto', tar = queEntra && tarifaDe(queEntra);
    $('#tipos').innerHTML || ($('#tipos').innerHTML = Object.entries(TIPOV).map(([k, [i, n]]) => `<button type="button" data-tipo="${k}"><span aria-hidden="true">${i}</span>${n}</button>`).join(''));
    $$('#tipos button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tipo === queEntra)));
    $('#caja-placa').hidden = obj; $('#caja-objeto').hidden = !obj;
    if (obj) {
      $('#quien').hidden = true; $('#placa-estado').innerHTML = $('#sugerencias').innerHTML = ''; $('#caja-credito').hidden = true;
      $('#registrar').disabled = guardando || !cargado;
      $('#placa-info').innerHTML = cargado ? `<div class="alerta alerta--info">Paga al salir: ${plata(tar.dia)} por cada día.</div>` : '';
      return;
    }
    $('#placa-limpiar').hidden = !$('#placa').value;
    // Crédito: solo para placas diarias normales (no mensuales), con alguna empresa activa
    // El empleado solo ve las empresas que tienen autorizada esa placa; un jefe las ve todas (al registrar, queda autorizada)
    const puedeCredito = CREDITOS && cargado && ok && !e && !m && empresasActivas().length > 0, deEsta = puedeCredito ? empresasActivas().filter((x) => jefe || autorizada(x, p)) : [];
    $('#caja-credito').hidden = !puedeCredito;
    if (!puedeCredito && modoCredito) { modoCredito = false; empresaElegida = null; }
    if (puedeCredito) {
      $$('#pago-modo button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.modo === 'credito') === modoCredito)));
      $('#credito-empresa').hidden = !modoCredito || !deEsta.length;
      if (empresaElegida && !deEsta.some((x) => x.id === empresaElegida)) empresaElegida = null; // cambió la placa
      if (modoCredito) {
        const suyas = deEsta.filter((x) => autorizada(x, p));
        if (!empresaElegida && suyas.length === 1) empresaElegida = suyas[0].id;
        const opts = `<option value="">Elija la empresa</option>${deEsta.map((x) => `<option value="${esc(x.id)}"${x.id === empresaElegida ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('')}`;
        if ($('#e-empresa').dataset.opts !== opts) { $('#e-empresa').innerHTML = opts; $('#e-empresa').dataset.opts = opts; }
        $('#e-empresa').value = empresaElegida || '';
      }
    }
    const credito = modoCredito && puedeCredito;
    $('#registrar').disabled = guardando || !ok || !!e || !cargado || (credito && !empresaElegida);
    $('#quien').hidden = !ok || !!e || !!m || !cargado || credito;

    let est = '', info = '';
    if (!cargado) est = p ? 'Cargando la lista…' : '';
    else if (e) {
      est = `<b>Ya está adentro</b>${badge(e.tipo)}`;
      info = `<div class="cuadre cuadre--amb">${ic('alerta')}<div><b>Entró: ${esc(cuando(e.entrada_en))}</b><p>Lleva ${C.tiempo(Date.now() - ms(e.entrada_en))}.</p>
        <button type="button" class="btn btn--pet btn--bloque" data-salida="${esc(e.id)}">Dar salida</button>${m && e.tipo === 'mensual' && !e.pend ? `<button type="button" class="btn btn--claro btn--bloque" data-reentrar="${esc(e.id)}">Salió y volvió a entrar</button>` : ''}</div></div>${m ? avisoMes(m, true) : ''}`;
    } else if (m) {
      est = `<b>${esc(m.empresa)}</b>${badgeMes(m)}`;
      info = avisoMes(m, true);
    } else if (credito) {
      const emp = empresaDe(empresaElegida);
      est = `<b>A crédito</b>${badge('credito')}`;
      info = !deEsta.length ? '<div class="alerta">Esta placa no está autorizada para crédito. Pídale al gerente que la agregue en Créditos. <button type="button" class="enlace" data-ver-creditos>Ya la agregaron: actualizar</button></div>'
        : !emp ? '<div class="alerta">Elija la empresa.</div>'
        : `<div class="alerta alerta--info">${esc(emp.nombre)}: al salir se suma ${jefe ? plata(Math.round(Number(emp.tarifa_credito) || 0)) : 'el cobro'} a su deuda. No entra al efectivo ni a la caja.</div>${jefe && !autorizada(emp, p) ? '<div class="alerta">Esta placa no estaba autorizada con esa empresa: al registrarla, queda autorizada.</div>' : ''}`;
    } else if (ok) {
      est = `<b>No es mensual</b>${badge('diario')}`;
      const aviso = sinRed() ? '<div class="alerta">Sin internet: esta placa no está en la lista guardada. Si el carro ya estaba adentro, pudo entrar en otro equipo: no lo registre otra vez.</div>' : '';
      const dudosa = C.comun(p) ? '' : '<div class="alerta">Esta placa no tiene la forma de siempre. Revise que esté bien escrita.</div>';
      const casi = D.mensuales.filter((x) => C.parecidas(x.placa, p)).slice(0, 3);
      const parecida = casi.length ? `<div class="cuadre cuadre--amb">${ic('alerta')}<div><b>¿Quiso decir ${casi.map((x) => esc(C.mostrar(x.placa))).join(' o ')}?</b><p>Se parece a una placa mensual. Compare con la del carro antes de registrar.</p>${casi.map((x) => `<button type="button" class="btn btn--claro btn--bloque" data-elegir="${esc(x.placa)}">Es ${esc(C.mostrar(x.placa))} · ${esc(x.empresa)}</button>`).join('')}</div></div>` : '';
      buscarCliente(p);
      const cli = conocidos.get(p), vino = cli?.veces ? `<p class="nota nota--0">Ya ha venido ${plural(cli.veces, 'vez', 'veces')}.</p>` : '';
      info = parecida + aviso + dudosa + vino + (!queEntra ? '<div class="alerta">Elija arriba qué vehículo es.</div>'
        : dudosa ? '' : `<div class="alerta alerta--info">${tipoV(queEntra)[1]}: paga al salir ${plata(tar.dia)} el día${tar.hora ? `, o ${plata(tar.hora)} la hora si está menos de 10` : ''}.</div>`);
    }
    $('#placa-estado').innerHTML = est;
    $('#placa-info').innerHTML = info;

    // Sugerencias: carros adentro y mensualizados que contienen lo escrito
    const sug = new Map();
    if (p.length >= 3 && !m && !e) {
      abiertas().forEach((x) => { if (x.placa.includes(p)) sug.set(x.placa, 'adentro'); });
      D.mensuales.forEach((x) => { if (x.placa.includes(p) && !sug.has(x.placa)) sug.set(x.placa, x.empresa); });
    }
    $('#sugerencias').innerHTML = [...sug].slice(0, 6).map(([x, t]) => `<button type="button" class="chip" data-elegir="${esc(x)}">${esc(C.mostrar(x))}<small>${esc(t)}</small></button>`).join('');
  };
  const limpiarPlaca = () => { $('#form-entrada').reset(); intento = null; queEntra = null; tipoElegido = false; modoCredito = false; empresaElegida = null; pintarPlaca(); $('#placa').focus(); };
  const registrar = async (placa) => {
    if (guardando || !puedeCaja()) return;
    guardando = true;
    const btn = $('#registrar'), campo = $('#placa');
    btn.setAttribute('aria-busy', 'true'); campo.readOnly = true; pintarPlaca();
    const obj = queEntra === 'objeto', credito = modoCredito && !obj, clave = obj ? [$('#o-que').value, $('#o-nombre').value, $('#o-tel').value].join('|') : placa;
    if (intento?.placa !== clave) intento = { placa: clave, id: crypto.randomUUID() };
    try {
      const porRed = () => Z.rpc(sb, 'parq_entrar', { p_id: intento.id, p_vehiculo: queEntra, p_placa: obj ? '' : placa, p_objeto: obj ? $('#o-que').value : '', p_nombre: $(obj ? '#o-nombre' : '#q-nombre').value, p_telefono: $(obj ? '#o-tel' : '#q-tel').value, ...(credito ? { p_empresa_credito_id: empresaElegida } : {}) }, 12000);
      let r = null;
      if (!sinRed()) try { r = await porRed(); } catch (err) { if (!esRed(err)) throw err; caida = true; }
      if (!r) { // sin señal: queda en este equipo con el mismo identificador, así no se duplica si el envío sí había llegado
        if (obj || credito) throw new Error('network');
        r = await entradaLocal(intento.id, placa, queEntra, $('#q-nombre').value, $('#q-tel').value);
        limpiarPlaca(); avisar(`Entró ${C.mostrar(r.placa)}. Queda en este equipo y se envía cuando vuelva la señal.`, 'ok');
        if (r.tipo === 'diario') verRecibo(r, 'entrada');
        return;
      }
      if (r.tipo === 'credito' && !autorizada(empresaDe(r.empresa_credito_id), r.placa)) D = { ...D, creditos: D.creditos.map((x) => x.id === r.empresa_credito_id ? { ...x, placas: [...(x.placas || []), r.placa].sort() } : x) };
      ponerEstadia(r); limpiarPlaca();
      avisar(`Entró ${r.objeto ? r.objeto + ' · ' : ''}${C.mostrar(r.placa)}${r.tipo === 'mensual' ? ' · mensual' : r.tipo === 'credito' ? ' · a crédito' : ''}.`, 'ok');
      if (r.tipo === 'diario') verRecibo(r, 'entrada'); // el recibo que se le entrega al cliente
    } catch (err) {
      avisar(textoError(err), 'mal');
      if (/YA_ESTA_ADENTRO|REPETIDO|YA_SALIO|TURNO/.test(err?.message)) { intento = null; cargar(); }
      else if (/PLACA_NO_AUTORIZADA|EMPRESA_NO_VALIDA|YA_ES_MENSUAL/.test(err?.message)) cargar(['creditos', 'mensuales']);
    } finally { guardando = false; btn.removeAttribute('aria-busy'); campo.readOnly = false; pintarPlaca(); }
  };
  const eventosPlaca = () => {
    $('#placa').addEventListener('input', pintarPlaca);
    $('#tipos').addEventListener('click', (e) => { const b = e.target.closest('[data-tipo]'); if (!b || guardando) return; queEntra = b.dataset.tipo; tipoElegido = true; pintarPlaca(); (queEntra === 'objeto' ? $('#o-que') : $('#placa')).focus(); });
    $('#pago-modo').addEventListener('click', (e) => { const b = e.target.closest('[data-modo]'); if (!b || guardando) return; modoCredito = b.dataset.modo === 'credito'; if (!modoCredito) empresaElegida = null; pintarPlaca(); });
    $('#e-empresa').addEventListener('change', (e) => { empresaElegida = e.target.value || null; pintarPlaca(); });
    $('#placa-limpiar').addEventListener('click', limpiarPlaca);
    $('#placa-info').addEventListener('click', (e) => {
      if (e.target.closest('[data-ver-creditos]')) return cargar(['creditos']);
      const b = e.target.closest('[data-elegir]'); if (b) { $('#placa').value = C.mostrar(b.dataset.elegir); tipoElegido = false; pintarPlaca(); }
    });
    $('#sugerencias').addEventListener('click', (e) => {
      const b = e.target.closest('[data-elegir]'); if (!b) return;
      $('#placa').value = C.mostrar(b.dataset.elegir); pintarPlaca();
    });
    const pedirEntrada = () => {
      const p = placaEscrita();
      if (!cargado || guardando) return;
      if (queEntra === 'objeto') {
        for (const [s, k] of [['#o-que', 'FALTA_OBJETO'], ['#o-nombre', 'FALTA_DUENO']]) if ($(s).value.trim().length < 3) { $(s).focus(); return avisar(ERRORES[k], 'mal'); }
        return registrar('');
      }
      if (adentroDe(p)) return;
      if (!C.valida(p)) return avisar('Escriba la placa completa.', 'mal');
      if (!queEntra) { $('#tipos').scrollIntoView({ block: 'center' }); return avisar(ERRORES.FALTA_TIPO, 'mal'); }
      if (modoCredito && !empresaElegida) { $('#e-empresa').focus(); return avisar(ERRORES.FALTA_EMPRESA, 'mal'); }
      if (C.comun(p) || mensualDe(p) || (modoCredito && autorizada(empresaDe(empresaElegida), p))) return registrar(p);
      abrir(`<h2 id="dlg-t">¿La placa está bien?</h2><div class="dlg__placa">${chapa(p)}</div><p>No tiene la forma de siempre (ABC-123 o R-40457).</p>${pie('Sí, registrar', 'Corregir')}`,
        () => { registrar(p); }, true);
    };
    $('#form-entrada').addEventListener('submit', (e) => { e.preventDefault(); pedirEntrada(); });
  };

  /* =========================================================
     2 · ADENTRO: lista y salidas
     ========================================================= */
  const deQuien = (e) => e.tipo === 'mensual' ? e.empresa : e.tipo === 'credito' ? (empresaDe(e.empresa_credito_id)?.nombre || 'Empresa a crédito') : [e.objeto, e.nombre, e.telefono].filter(Boolean).join(' · ');
  const accionesCobro = (e) => {
    const pl = esc(C.mostrar(e.placa)), id = esc(e.id);
    // A crédito no se cambian fechas: no cuenta por tiempo, se suma la tarifa de la empresa
    return `<div class="fila__acc">${e.tipo === 'credito' ? '' : `<button type="button" data-fechas="${id}" aria-label="Cambiar las fechas de ${pl}">${ic('calendario')}</button>`}<button type="button" data-corregir="${id}" aria-label="Corregir el cobro de ${pl}">${ic('lapiz')}</button>${e.cobro_anulado ? '' : `<button type="button" class="borrar" data-anular-cobro="${id}" aria-label="Anular el cobro de ${pl}">${ic('basura')}</button>`}</div>`;
  };
  // Diez minutos para que cada quien corrija lo que acaba de registrar; el servidor revisa quién y cuándo
  const MIO = 10 * 6e4;
  const esMio = (e) => !e.pend && !sinRed() && e.vehiculo !== 'objeto' && (e.estado === 'abierta' ? e.tipo !== 'credito' && e.entrada_por_nombre === yo.nombre && !!e.registrada_en && Date.now() - ms(e.registrada_en) < MIO
    : e.tipo === 'diario' && !e.cobro_anulado && e.salida_por_nombre === yo.nombre && Date.now() - ms(e.salida_en) < MIO);
  const ventanaMio = (e) => {
    if (e.estado === 'abierta') return abrir(`<h2 id="dlg-t">Corregir la entrada</h2><p>Puede hacerlo durante 10 minutos. Queda anotado.</p>
      <label for="i-placa">Placa</label><input id="i-placa" class="campo chapa-campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12" value="${esc(C.mostrar(e.placa))}">
      <label for="i-tipo">Qué vehículo es</label><select id="i-tipo" class="campo">${opTipos(e.vehiculo)}</select>${pie('Guardar')}`, async () => {
      const p = C.normalizar($('#i-placa').value); if (!C.valida(p)) throw new Error('PLACA_NO_VALIDA');
      const x = await rpc('parq_corregir_mio', { p_id: e.id, p_placa: p, p_vehiculo: $('#i-tipo').value });
      ponerEstadia(x); avisar(`Quedó ${C.mostrar(x.placa)}${x.tipo === 'mensual' ? ', mensual' : ''}.`, 'ok');
      if (x.tipo === 'diario' && (x.placa !== e.placa || x.vehiculo !== e.vehiculo)) { verRecibo(x, 'entrada'); return false; } // el recibo de antes ya no sirve
    });
    const { f } = abrir(`<h2 id="dlg-t">Corregir cómo pagó</h2><div class="dlg__placa">${chapa(e.placa)}<b>${plata(e.cobrado)}</b></div><p>Puede hacerlo durante 10 minutos. Queda anotado.</p>${segMedio(e.medio)}${campoRef(e.referencia)}${pie('Guardar')}`, async (fm) => {
      const medio = medioDe(fm); if (!medio) throw new Error('FALTA_MEDIO');
      const x = await rpc('parq_corregir_mio', { p_id: e.id, p_medio: medio, p_referencia: leerRef(fm, medio) });
      ponerEstadia(x); avisar(`Quedó en ${medio.toLowerCase()}.`, 'ok');
    });
    verRef(f);
  };
  /* Referencia de la transferencia: con ella el gerente la busca en el banco y en las fotos del grupo.
     Si el cliente no la tiene se puede guardar sin ella, pero primero se avisa una vez. */
  const campoRef = (v = '') => `<div data-caja-ref hidden><label for="s-ref">Número del comprobante</label><input id="s-ref" class="campo" autocomplete="off" autocapitalize="characters" maxlength="40" placeholder="Los últimos números" value="${esc(v)}"><p class="nota nota--0">El gerente la busca con este número en el banco.</p></div>`;
  const leerRef = (f, medio) => {
    if (medio !== 'Transferencia') return '';
    const i = $('#s-ref', f), v = i.value.trim();
    if (v.length < 4 && !i.dataset.avisado) { i.dataset.avisado = '1'; i.focus(); throw new Error('FALTA_REFERENCIA'); }
    return v;
  };
  const verRef = (f) => { const ver = () => { $('[data-caja-ref]', f).hidden = medioDe(f) !== 'Transferencia'; }; f.addEventListener('click', () => setTimeout(ver)); ver(); };
  const estadia = (id) => D.estadias.find((x) => x.id === id) || cierres?.carros?.find((x) => x.id === id);
  let carroAbierto = null; // id del carro que se tocó en la lista
  const fichaCarro = (e, c) => {
    const turno = e.entrada_turno_nombre || '';
    const f = [(e.numero != null || e.codigo_sin_senal) && ['Recibo', [e.numero != null && `N.° ${R2.numero(e.numero)}`, esc(e.codigo_sin_senal || '')].filter(Boolean).join(' · ')], e.pend && ['Estado', 'Por enviar: se registró sin internet'], ['Lo registró', esc(e.entrada_por_nombre)], turno && turno !== e.entrada_por_nombre && ['Estaba de turno', esc(turno)],
      ['Qué es', e.vehiculo === 'objeto' ? esc(e.objeto) : `${tipoV(e.vehiculo)[1]}${jefe ? ` <button type="button" class="enlace" data-vehiculo="${esc(e.id)}">Cambiar</button>` : ''}`],
      ['Entró', esc(cuando(e.entrada_en))], ['Lleva adentro', C.tiempo(Date.now() - ms(e.entrada_en))],
      e.tipo !== 'diario' ? ['Empresa', esc(deQuien(e))] : ['Quién lo dejó', esc(e.nombre) || 'Sin nombre'],
      e.telefono && ['Teléfono', `<a href="tel:${esc(e.telefono.replace(/[^\d+]/g, ''))}">${esc(e.telefono)}</a>`],
      e.tipo === 'mensual' ? ['Cobro', 'Es mensual: no se cobra'] : e.tipo === 'credito' ? ['Cobro', 'Al salir se suma a la deuda de la empresa'] : c?.total != null && ['Debe hasta ahora', plata(c.total)],
      e.entrada_motivo && ['Hora cambiada por', `${esc(e.entrada_editada_por)}: ${esc(e.entrada_motivo)}`]].filter(Boolean);
    return `<dl class="pl__mas" id="carro-${esc(e.id)}">${f.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
  };
  const pintarAdentro = () => {
    const q = sinTildes($('#a-buscar').value.trim()), qp = C.normalizar(q), todosA = abiertas();
    const pasa = (e) => (filtro === 'todos' || e.tipo === filtro)
      && (!q || (qp && e.placa.includes(qp)) || sinTildes(`${e.codigo_sin_senal || ''} ${e.objeto || ''} ${tipoV(e.vehiculo)[1]} ${e.nombre || ''} ${e.telefono || ''} ${e.tipo === 'credito' ? deQuien(e) : e.empresa || ''}`).includes(q));
    const cuenta = porTipo(todosA);
    $$('#a-filtro button').forEach((b) => {
      const f = b.dataset.filtro; b.setAttribute('aria-pressed', String(f === filtro));
      b.innerHTML = `${{ todos: 'Todos', diario: 'Diarios', mensual: 'Mensuales', credito: 'Crédito' }[f]} <b>${num(cuenta[f])}</b>`;
    });
    // Los diarios primero, el que más tiempo lleva arriba; después los de crédito y los mensuales, igual
    const orden = { diario: 0, credito: 1, mensual: 2 }, l = todosA.filter(pasa).sort((a, b) => orden[a.tipo] - orden[b.tipo] || ms(a.entrada_en) - ms(b.entrada_en));
    $('#adentro').innerHTML = l.length ? l.map((e) => {
      const c = e.tipo === 'diario' ? cuentaDe(e) : null;
      const ver = e.id === carroAbierto;
      return `<div class="pl${ver ? ' pl--ver' : ''}"><button type="button" class="pl__toca" data-carro="${esc(e.id)}" aria-expanded="${ver}"${ver ? ` aria-controls="carro-${esc(e.id)}"` : ''}>${chapa(e.placa)}<span class="pl__d"><b>${esc(deQuien(e) || 'Sin nombre')}</b><small>hace ${C.tiempo(Date.now() - ms(e.entrada_en))}${e.pend ? ' · por enviar' : ''}</small><br>${badgeV(e)}${e.tipo !== 'diario' ? ' ' + badge(e.tipo) : ''}${c?.total != null ? ` <span class="pl__v">${plata(c.total)}</span>` : ''}</span></button>
        <div class="pl__acc"><button type="button" class="btn btn--claro btn--chico" data-salida="${esc(e.id)}" aria-label="Dar salida a ${esc(C.mostrar(e.placa))}">Salida</button><div class="pl__en">${esMio(e) ? `<button type="button" class="enlace" data-mio="${esc(e.id)}" aria-label="Corregir la placa o el tipo de ${esc(C.mostrar(e.placa))}">Corregir</button>` : ''}${e.tipo === 'diario' ? `<button type="button" class="enlace" data-recibo="${esc(e.id)}|entrada" aria-label="Ver el recibo de entrada de ${esc(C.mostrar(e.placa))}">Recibo</button>` : ''}<button type="button" class="enlace" data-hora="${esc(e.id)}" aria-label="Cambiar la hora de entrada de ${esc(C.mostrar(e.placa))}">Hora</button>${jefe ? `<button type="button" class="enlace" data-anular-entrada="${esc(e.id)}" aria-label="Anular la entrada de ${esc(C.mostrar(e.placa))}">Anular</button>` : ''}</div></div>${ver ? fichaCarro(e, c) : ''}</div>`;
    }).join('') : `<p class="vacio">${!cargado ? 'Cargando…' : todosA.length ? 'Ningún carro coincide.' + (sinRed() ? ' Sin internet la lista puede estar incompleta: pudo entrar en otro equipo.' : '') : 'No hay carros adentro.'}</p>`;

    // Con turno abierto: lo que salió en este turno (el de la noche pasa de medianoche) o, si lo escoge, todo lo de hoy. Sin turno: lo de hoy.
    const conTurno = !!D.turno?.abierto_en, t0 = conTurno && !todoElDia ? ms(D.turno.abierto_en) : null;
    $('#salieron-ver').hidden = !conTurno;
    $$('#salieron-ver button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.salieron === 'dia') === todoElDia)));
    const sal = D.estadias.filter((e) => e.estado === 'cerrada' && (t0 ? ms(e.salida_en) >= t0 : hoyStr(e.salida_en) === hoyStr())).sort((a, b) => ms(b.salida_en) - ms(a.salida_en));
    // Lo de crédito es deuda de la empresa: no es plata recaudada
    const suma = (medio) => sal.reduce((s, e) => s + (e.medio === medio && !e.cobro_anulado ? Number(e.cobrado || 0) : 0), 0);
    const ef = suma('Efectivo'), tr = suma('Transferencia'), tj = suma('Tarjeta'), cr = suma('Credito'), hayCr = sal.some((e) => e.tipo === 'credito');
    $('#salieron-t').textContent = t0 ? 'Salieron en este turno' : 'Salieron hoy';
    $('#salieron-sub').textContent = sal.length ? `${jefe || t0 ? '' : 'de usted · '}${plural(sal.length, 'carro', 'carros')}` : '';
    $('#salieron-sumas').innerHTML = !sal.length ? '' : `<div><small>Recaudado</small><b>${plata(ef + tr + tj)}</b><span>${[['Efectivo', ef], ['Transferencia', tr], ['Tarjeta', tj]].filter(([, v]) => v).map(([n, v]) => `${n} ${plata(v)}`).join(' · ') || 'Sin cobros'}</span></div>${hayCr ? `<div><small>Enviado a crédito</small><b>${plata(cr)}</b><span>No entra a la caja</span></div>` : ''}`;
    $('#salieron').innerHTML = sal.length ? sal.map((e) => {
      const men = e.tipo === 'mensual', cre = e.tipo === 'credito', est = e.cobro_anulado ? ' · cobro anulado' : e.corregido ? ' · corregido' : '';
      return `<div class="fila">${chapa(e.placa)}<div class="fila__d"><b>${men ? 'Mensual' : cre ? `Crédito · ${esc(deQuien(e))}` : esc(e.medio)}${e.medio === 'Transferencia' ? ` · ${e.referencia ? esc(e.referencia) : 'sin referencia'}` : ''}</b><small>${esc(e.objeto || tipoV(e.vehiculo)[1])} · ${hora(e.salida_en)} · ${esc(e.salida_por_nombre)}${est}${e.pend ? ' · por enviar' : ''}</small></div>
        ${men ? '' : `<div class="fila__v"><b>${plata(e.cobrado)}</b>${cre ? '' : `<button type="button" class="enlace" data-recibo="${esc(e.id)}|pago" aria-label="Ver el recibo de pago de ${esc(C.mostrar(e.placa))}">Recibo</button>`}${!jefe && esMio(e) ? `<button type="button" class="enlace" data-mio="${esc(e.id)}" aria-label="Corregir cómo pagó ${esc(C.mostrar(e.placa))}">Corregir</button>` : ''}</div>`}
        ${jefe && !men ? accionesCobro(e) : ''}</div>`;
    }).join('') : `<p class="vacio">${t0 ? 'Todavía no ha salido ningún carro en este turno.' : jefe ? 'Todavía no ha salido ningún carro hoy.' : 'Usted no ha registrado salidas hoy.'}</p>`;
  };

  // Corregir el tipo: cambia lo que paga
  const ventanaTipo = (id) => {
    const e = estadia(id); if (!e || e.estado !== 'abierta') return avisar(ERRORES.YA_SALIO, 'mal');
    abrir(`<h2 id="dlg-t">¿Qué vehículo es?</h2><div class="dlg__placa">${chapa(e.placa)}</div><label for="x-tipo">Tipo</label><select id="x-tipo" class="campo">${opTipos(e.vehiculo)}</select>${pie('Guardar')}`, async () => {
      ponerEstadia(await rpc('parq_cambiar_vehiculo', { p_id: id, p_vehiculo: $('#x-tipo').value })); avisar('Tipo cambiado.', 'ok');
    }, true);
  };
  const opTipos = (v) => Object.entries(TIPOV).filter(([k]) => k !== 'objeto').map(([k, [i, n]]) => `<option value="${k}"${k === v ? ' selected' : ''}>${i} ${n}</option>`).join('');

  /* ---------- Hora de entrada puesta a mano ---------- */
  const tsDe = (dia, hr) => { const t = dia && hr ? Date.parse(`${dia}T${hr}:00-05:00`) : NaN; return Number.isNaN(t) ? null : t; };
  const horaCampo = (t) => new Date(t).toLocaleTimeString('en-GB', { ...TZ, hour: '2-digit', minute: '2-digit' });
  const revisarHora = (t, motivoTxt) => {
    if (!t) throw new Error('FALTA_HORA');
    if (t > Date.now()) throw new Error('HORA_FUTURA');
    if (motivoTxt.trim().length < 3) throw new Error('FALTA_MOTIVO');
  };
  const cuantoVa = (t, mensual, v) => {
    if (!t) return '';
    if (t > Date.now()) return `<div class="alerta alerta--mal">${ERRORES.HORA_FUTURA}</div>`;
    const c = cuentaTipo(v, t, Date.now());
    return `<div class="alerta">Lleva ${C.tiempo(Date.now() - t)}.${mensual || c.total == null ? '' : ` Hasta ahora debe ${plata(c.total)}.`}</div>`;
  };
  const ventanaHora = (id, luego) => {
    const e = D.estadias.find((x) => x.id === id);
    if (!e || e.estado !== 'abierta') return avisar(ERRORES.YA_SALIO, 'mal');
    const { f } = abrir(`<h2 id="dlg-t">¿Cuándo entró?</h2><div class="dlg__placa">${chapa(e.placa)}</div>
      <div class="dos"><div><label for="z-dia">Día</label><input id="z-dia" class="campo" type="date" max="${hoyStr()}" value="${hoyStr(e.entrada_en)}"></div><div><label for="z-hora">Hora</label><input id="z-hora" class="campo" type="time" value="${horaCampo(e.entrada_en)}"></div></div>
      ${jefe ? '' : '<p class="nota nota--0">Solo puede ponerla más temprano. Si hay que ponerla más tarde, pídaselo al gerente.</p>'}
      <label for="z-motivo">Motivo</label><input id="z-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="Se fue la luz, quedó mal…">
      <div id="z-aviso" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const t = tsDe($('#z-dia').value, $('#z-hora').value), m = $('#z-motivo').value;
      revisarHora(t, m);
      if (!jefe && t > ms(e.entrada_en)) throw new Error('SOLO_MAS_TEMPRANO'); // más tarde = paga menos
      ponerEstadia(await rpc('parq_cambiar_entrada', { p_id: id, p_entrada: new Date(t).toISOString(), p_motivo: m }));
      avisar('Hora de entrada cambiada.', 'ok');
      if (luego) { luego(); return false; }
    });
    const ver = () => {
      const t = tsDe($('#z-dia').value, $('#z-hora').value);
      $('#z-aviso').innerHTML = !jefe && t && t > ms(e.entrada_en) && t <= Date.now() ? `<div class="alerta alerta--mal">${ERRORES.SOLO_MAS_TEMPRANO}</div>` : cuantoVa(t, e.tipo === 'mensual', e.vehiculo);
    };
    f.addEventListener('input', ver); ver();
  };

  /* ---------- Salidas de días anteriores (solo gerente y administrador) ---------- */
  const camposFecha = (pre, txt, t) => `<div class="dos"><div><label for="${pre}-dia">${txt}</label><input id="${pre}-dia" class="campo" type="date" max="${hoyStr()}" value="${t ? hoyStr(t) : ''}"></div><div><label for="${pre}-hora">Hora</label><input id="${pre}-hora" class="campo" type="time" value="${t ? horaCampo(t) : ''}"></div></div>`;
  const fechaDe = (pre) => tsDe($(`#${pre}-dia`).value, $(`#${pre}-hora`).value);
  const revisarFechas = (en, sa) => {
    if (!en || !sa) throw new Error('FALTA_HORA');
    if (sa > Date.now()) throw new Error('HORA_FUTURA');
    if (sa <= en) throw new Error('FECHAS_AL_REVES');
  };
  // Dice a qué caja va la plata; se pregunta al servidor al cambiar la salida
  const vigilarCaja = (vigente) => {
    let ultima = null, reloj = 0;
    return (sa) => {
      if (sa === ultima) return;
      ultima = sa; clearTimeout(reloj); $('#f-caja').innerHTML = '';
      if (!sa || sa > Date.now()) return;
      reloj = setTimeout(async () => {
        let html;
        try {
          const t = await rpc('parq_turno_para', { p_salida: new Date(sa).toISOString() });
          html = t ? `<div class="alerta alerta--info">La plata entra al turno de ${esc(t.nombre)} (${esc(cuando(t.abierto_en))}${t.cerrado_en ? ', ya cerrado' : ', abierto'}).</div>`
            : `<div class="alerta alerta--mal">${ERRORES.SIN_CAJA_ESE_DIA}</div>`;
        } catch (e) { html = `<div class="alerta alerta--mal">${esc(sinInstalar(e) ? textoError(e) : 'No se pudo revisar el turno de ese día.')}</div>`; }
        if (vigente() && sa === ultima) $('#f-caja').innerHTML = html;
      }, 350);
    };
  };
  const despuesDeFechas = (r, txt) => { cierres = null; ponerEstadia(r); if (vista === 'turno' && sub === 'dia') cargarDia(); avisar(txt, 'ok'); };

  // e: carro que sigue adentro (se cierra ese registro); sin e: uno que nunca se anotó
  const ventanaSalioAntes = (e = null, diaInicial = null) => {
    const id = e?.id || crypto.randomUUID(); let tocado = false;
    const { f, vigente } = abrir(`<h2 id="dlg-t">Salida de otro día</h2>
      ${e ? `<div class="dlg__placa">${chapa(e.placa)}<b>${esc(deQuien(e) || 'Sin nombre')}</b></div>` : `<div class="dos"><div><label for="f-placa">Placa</label><input id="f-placa" class="campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12" placeholder="ABC-123"></div><div><label for="f-nombre">Nombre (opcional)</label><input id="f-nombre" class="campo" autocomplete="off" maxlength="60"></div></div><label for="f-tipo">Qué vehículo es</label><select id="f-tipo" class="campo"><option value="">Elija…</option>${opTipos()}</select><div id="f-dentro" aria-live="polite"></div>`}
      ${camposFecha('f-en', 'Entró', e ? e.entrada_en : null)}${camposFecha('f-sa', 'Salió', null)}
      <label for="f-valor">Cuánto pagó</label><input id="f-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata>
      <div id="f-cuenta" class="nota" aria-live="polite"></div>
      ${segMedio(null)}
      <label for="f-motivo">Motivo</label><input id="f-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="No se anotó, se fue la luz…">
      <div id="f-caja" aria-live="polite"></div>${pie('Guardar salida')}`, async (fm) => {
      const placa = e ? e.placa : C.normalizar($('#f-placa').value), en = fechaDe('f-en'), sa = fechaDe('f-sa'), v = valorDe($('#f-valor')), medio = medioDe(fm), mot = $('#f-motivo').value.trim();
      const tipo = e ? e.vehiculo : $('#f-tipo').value;
      if (!C.valida(placa)) throw new Error('PLACA_NO_VALIDA');
      if (!tipo) throw new Error('FALTA_TIPO');
      revisarFechas(en, sa);
      if (v == null) throw new Error('VALOR_NO_VALIDO');
      if (!medio) throw new Error('FALTA_MEDIO');
      if (mot.length < 3) throw new Error('FALTA_MOTIVO');
      const r = await rpc('parq_salida_antes', { p_id: id, p_placa: placa, p_nombre: e ? '' : $('#f-nombre').value, p_entrada: new Date(en).toISOString(), p_salida: new Date(sa).toISOString(), p_valor: v, p_medio: medio, p_motivo: mot, p_vehiculo: tipo });
      despuesDeFechas(r, `Guardada la salida de ${C.mostrar(r.placa)} · ${plata(r.cobrado)}.`);
    });
    if (!e && diaInicial) $('#f-en-dia').value = diaInicial;
    if (diaInicial) $('#f-sa-dia').value = diaInicial;
    const caja = vigilarCaja(vigente);
    const ver = () => {
      const en = fechaDe('f-en'), sa = fechaDe('f-sa'), bien = en && sa && sa > en && sa <= Date.now();
      const ft = e ? e.vehiculo : $('#f-tipo').value, c = bien && ft ? cuentaTipo(ft, en, sa) : null;
      $('#f-cuenta').textContent = bien ? `Estuvo ${C.tiempo(sa - en)}.${c?.total == null ? '' : ` Según la tarifa: ${plata(c.total)}.`}` : en && sa ? (sa <= en ? ERRORES.FECHAS_AL_REVES : ERRORES.HORA_FUTURA) : '';
      if (!tocado) $('#f-valor').value = c?.total == null ? '' : num(c.total);
      caja(sa);
      if (e) return;
      const p = C.normalizar($('#f-placa').value), x = adentroDe(p);
      $('#f-dentro').innerHTML = x && x.tipo === 'diario' ? `<div class="alerta">Ese carro sigue adentro (entró: ${esc(cuando(x.entrada_en))}). <button type="button" class="enlace" data-usar="${esc(x.id)}">Sacar ese</button></div>`
        : mensualDe(p) ? `<div class="alerta alerta--mal">${ERRORES.ES_MENSUAL}</div>` : '';
    };
    f.addEventListener('input', (ev) => { if (ev.target.id === 'f-valor') tocado = ev.target.value !== ''; ver(); });
    f.addEventListener('click', (ev) => { const b = ev.target.closest('[data-usar]'); if (b) ventanaSalioAntes(estadia(b.dataset.usar), $('#f-sa-dia').value || null); });
    ver();
  };

  const ventanaFechas = (id) => {
    const e = estadia(id); if (!e) return;
    const { f, vigente } = abrir(`<h2 id="dlg-t">Cambiar fechas</h2><div class="dlg__placa">${chapa(e.placa)}<b>${plata(e.cobrado)}</b></div>
      ${camposFecha('f-en', 'Entró', e.entrada_en)}${camposFecha('f-sa', 'Salió', e.salida_en)}
      <div id="f-cuenta" class="nota" aria-live="polite"></div>
      <label for="f-motivo">Motivo</label><input id="f-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="Quedó mal anotado…">
      <div id="f-caja" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const [en, sa] = leer(), mot = $('#f-motivo').value.trim();
      revisarFechas(en, sa);
      if (mot.length < 3) throw new Error('FALTA_MOTIVO');
      despuesDeFechas(await rpc('parq_cambiar_fechas', { p_id: id, p_entrada: new Date(en).toISOString(), p_salida: new Date(sa).toISOString(), p_motivo: mot }), 'Fechas cambiadas.');
    });
    const caja = vigilarCaja(vigente);
    // El campo no muestra los segundos: si no lo tocan, se deja la hora exacta que tenía
    const inicial = [fechaDe('f-en'), fechaDe('f-sa')];
    const leer = () => [['f-en', e.entrada_en], ['f-sa', e.salida_en]].map(([k, o], i) => { const t = fechaDe(k); return t === inicial[i] ? ms(o) : t; });
    const ver = () => {
      const [en, sa] = leer(), bien = en && sa && sa > en;
      const c = bien ? (e.valor_dia == null ? cuentaTipo(e.vehiculo, en, sa) : C.cuenta(e.vehiculo, en, sa, Number(e.valor_dia), e.valor_hora == null ? null : Number(e.valor_hora))) : null;
      $('#f-cuenta').textContent = c ? `Estuvo ${C.tiempo(sa - en)}.${c.total == null ? '' : ` Según la tarifa: ${plata(c.total)}.`} Lo cobrado sigue en ${plata(e.cobrado)}.` : en && sa ? ERRORES.FECHAS_AL_REVES : '';
      caja(sa === ms(e.salida_en) ? null : sa);
    };
    f.addEventListener('input', ver); ver();
  };

  const linea = (a, b) => `<div class="cuenta-l"><span>${a}</span><b>${b}</b></div>`;
  const ventanaSalida = async (id, aviso = '', medioPrevio = null, refPrevia = '') => {
    const e = D.estadias.find((x) => x.id === id);
    if (!e || e.estado !== 'abierta') { if (dlg.open) dlg.close(); return avisar(ERRORES.YA_SALIO, 'mal'); }
    const cab = `<div class="dlg__placa">${chapa(e.placa)}<b>${esc(deQuien(e) || 'Sin nombre')}</b>${e.vehiculo === 'objeto' ? '' : badgeV(e)}</div>`;
    const alSalir = (r) => {
      if (!r.pend) ponerEstadia(r);
      avisar(r.tipo === 'mensual' ? `Salió ${C.mostrar(r.placa)}, sin cobro.` : r.tipo === 'credito' ? `Salió ${C.mostrar(r.placa)} · ${plata(r.cobrado)} a la deuda de ${esc(empresaDe(r.empresa_credito_id)?.nombre || 'la empresa')}.` : `Salió ${C.mostrar(r.placa)} · ${plata(r.cobrado)}.`, 'ok');
      if (vista === 'placa' && placaEscrita() === r.placa) limpiarPlaca();
      if (r.tipo === 'diario') verRecibo(r, 'pago'); // el recibo de pago sale siempre
    };
    if (!turnoListo(() => ventanaSalida(id))) return; // toda salida exige turno
    // Si el carro entró sin señal y eso no ha subido, su salida también espera en este equipo
    const aqui = () => sinRed() || Q.lista().some((op) => op.id === id);
    const dar = async (datos, local) => {
      if (!aqui()) try { return await Z.rpc(sb, 'parq_salida', datos, 12000); } catch (err) { if (!esRed(err)) throw err; caida = true; }
      return local();
    };
    if (e.tipo === 'mensual') {
      abrir(`<h2 id="dlg-t">Dar salida</h2>${cab}${linea('Entró', cuando(e.entrada_en))}<p>Es mensualizado: la salida no se cobra.</p>${mensualDe(e.placa) ? avisoMes(mensualDe(e.placa), true) : ''}${pie('Dar salida')}`,
        async () => { alSalir(await dar({ p_id: id }, () => salidaLocal(e))); }, true);
      return;
    }
    if (e.tipo === 'credito') {
      const emp = empresaDe(e.empresa_credito_id);
      abrir(`<h2 id="dlg-t">Dar salida</h2>${cab}${linea('Entró', cuando(e.entrada_en))}${emp ? linea('Empresa', esc(emp.nombre)) : ''}
        <p>Se suma ${jefe && emp ? plata(Math.round(Number(emp.tarifa_credito) || 0)) : 'el cobro'} a la deuda de la empresa. No entra al efectivo ni a la caja del turno.</p>${pie('Dar salida')}`,
        async () => { alSalir(await rpc('parq_salida', { p_id: id })); }, true);
      return;
    }
    // La cuenta la hace el servidor, con su propia hora
    const espera = abrir(`<h2 id="dlg-t">Salida y cobro</h2>${cab}<p>Calculando…</p>${pie('Cobrar y salir')}`, () => false);
    $('button[type=submit]', espera.f).disabled = true;
    let c;
    const calcular = () => { const ahora = Date.now(), t = tarifaDe(e.vehiculo); return { ...cuentaTipo(e.vehiculo, ms(e.entrada_en), ahora), valor_dia: t.dia, valor_hora: t.hora, ahora: new Date(ahora).toISOString(), tipo: 'diario', local: true }; };
    try {
      if (!aqui()) try { c = await Z.rpc(sb, 'parq_cotizar', { p_id: id }, 12000); } catch (err) { if (!esRed(err)) throw err; caida = true; estadoRed(); }
      if (!c) { turnoVivo(); c = calcular(); } // sin señal: la misma cuenta, con las tarifas guardadas
    } catch (err) {
      if (espera.vigente()) { dlg.close(); avisar(textoError(err), 'mal'); }
      if (/YA_SALIO/.test(err?.message)) cargar();
      return;
    }
    if (!espera.vigente()) return;
    if (c.tipo === 'mensual') { e.tipo = 'mensual'; cargar(); return ventanaSalida(id); } // lo acaban de pasar a mensual
    const sinTarifa = c.total == null, vh = Math.min(c.horas * c.valor_hora, c.valor_dia);
    const horasTxt = plural(c.horas, 'hora', 'horas');
    const { f } = abrir(`<h2 id="dlg-t">Salida y cobro</h2>${cab}
      ${c.local ? '<div class="alerta">Sin internet: el cobro se calcula con las tarifas guardadas en este equipo y se envía cuando vuelva la señal.</div>' : ''}${linea(`Entró${c.local ? '' : ' <button type="button" class="enlace" data-cambiar-hora>Cambiar</button>'}`, cuando(e.entrada_en))}${linea('Sale', cuando(c.ahora))}
      ${c.dias ? linea(`${plural(c.dias, 'día', 'días')} × ${plata(c.valor_dia)}`, plata(c.dias * c.valor_dia)) : ''}
      ${c.horas && !sinTarifa ? linea(c.horas * c.valor_hora > c.valor_dia ? `${horasTxt} (tope de un día)` : `${horasTxt} × ${plata(c.valor_hora)}`, plata(vh)) : ''}
      ${e.entrada_motivo ? `<div class="alerta alerta--info">Hora puesta a mano por ${esc(e.entrada_editada_por)}: ${esc(e.entrada_motivo)}</div>` : ''}
      <div class="resultado"><div><small>Total a cobrar</small><b>${sinTarifa ? 'Sin definir' : plata(c.total)}</b></div>${jefe && !c.local ? '<button type="button" class="enlace" data-otro>Otro valor</button>' : ''}</div>
      ${sinTarifa ? `<div class="alerta">${jefe ? 'Falta el valor de la hora: escríbalo en Tarifas, o use "Otro valor".' : 'Falta el valor de la hora. Avísele al gerente.'}</div>` : ''}
      <div data-caja-otro hidden><label for="s-valor">Valor que se cobra</label><input id="s-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata>
        <label for="s-motivo">Motivo</label><input id="s-motivo" class="campo" autocomplete="off" maxlength="200"></div>
      ${segMedio(medioPrevio)}${campoRef(refPrevia)}
      <div data-caja-vuelto hidden><label for="s-paga">¿Con cuánto paga? (opcional)</label><input id="s-paga" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata><div id="s-vuelto" aria-live="polite"></div></div>
      <button type="button" class="enlace" data-perdio>${e.recibo_perdido ? 'Sí trajo el recibo' : 'Perdió el recibo'}</button>
      <div class="perdio" data-caja-perdio${e.recibo_perdido ? '' : ' hidden'}><p class="nota nota--0">Pida la cédula de quien retira el vehículo. Queda para revisar.</p>
        <div class="dos"><div><label for="s-ced">Cédula</label><input id="s-ced" class="campo" inputmode="numeric" autocomplete="off" maxlength="20" value="${esc(e.retira_cedula)}"></div>
        <div><label for="s-ret">Nombre de quien retira</label><input id="s-ret" class="campo" autocomplete="off" maxlength="60" value="${esc(e.retira_nombre)}"></div></div></div>
      ${jefe && !c.local ? '<button type="button" class="enlace" data-salio-antes>Ya salió otro día</button>' : ''}${pie('Cobrar y salir')}`, async (fm) => {
      const medio = medioDe(fm), datos = { p_id: id, p_esperado: c.total, p_medio: medio };
      if (!medio) throw new Error('FALTA_MEDIO');
      const ref = datos.p_referencia = leerRef(fm, medio);
      // Sin recibo de entrada: primero se anota quién lo retira
      const perdio = !$('[data-caja-perdio]', fm).hidden; let quien = null;
      if (perdio) {
        const ced = $('#s-ced').value.replace(/[\s.,-]/g, '').toUpperCase(), nom = $('#s-ret').value.trim();
        if (!/^[0-9A-Z]{5,15}$/.test(ced)) { $('#s-ced').focus(); throw new Error('CEDULA_NO_VALIDA'); }
        if (nom.length < 3) { $('#s-ret').focus(); throw new Error('FALTA_RETIRA'); }
        quien = { cedula: ced, nombre: nom };
        if (!c.local && !aqui() && (!e.recibo_perdido || e.retira_cedula !== ced || e.retira_nombre !== nom)) Object.assign(e, await rpc('parq_recibo_perdido', { p_id: id, p_perdido: true, p_cedula: ced, p_nombre: nom }));
      } else if (e.recibo_perdido && !c.local && !aqui()) Object.assign(e, await rpc('parq_recibo_perdido', { p_id: id, p_perdido: false }));
      if (jefe && !$('[data-caja-otro]', fm).hidden) {
        datos.p_valor = valorDe($('#s-valor')); datos.p_motivo = $('#s-motivo').value.trim();
        if (datos.p_valor == null) throw new Error('VALOR_NO_VALIDO');
        if (datos.p_motivo.length < 3) throw new Error('FALTA_MOTIVO');
      }
      if (c.local) return alSalir(await salidaLocal(e, c, medio, quien, ref));
      try { alSalir(await dar(datos, () => { if ('p_valor' in datos) throw new Error('network'); return salidaLocal(e, c, medio, quien, ref); })); }
      catch (err) {
        if (/YA_SALIO|TURNO/.test(err?.message)) cargar();
        if (!/VALOR_CAMBIO/.test(err?.message)) throw err;
        ventanaSalida(id, ERRORES.VALOR_CAMBIO, medio, ref);
        return false;
      }
    });
    if (aviso) $('.estado', f).textContent = aviso;
    const bCobrar = $('button[type=submit]', f);
    // Cuánto devolver: solo ayuda, no se guarda
    const vuelto = () => {
      const paga = valorDe($('#s-paga', f)), total = $('[data-caja-otro]', f).hidden ? c.total : valorDe($('#s-valor', f));
      $('[data-caja-vuelto]', f).hidden = medioDe(f) !== 'Efectivo';
      $('#s-vuelto', f).innerHTML = paga == null || total == null ? '' : paga < total ? `<div class="alerta alerta--mal">Faltan ${plata(total - paga)}.</div>` : `<div class="alerta alerta--ok">${paga === total ? 'Paga exacto.' : `Devuelva <b>${plata(paga - total)}</b>.`}</div>`;
    };
    verRef(f); f.addEventListener('input', vuelto); f.addEventListener('click', () => setTimeout(vuelto)); vuelto();
    bCobrar.disabled = sinTarifa;
    $('[data-salio-antes]', f)?.addEventListener('click', () => ventanaSalioAntes(e));
    $('[data-perdio]', f).addEventListener('click', (ev) => {
      const caja = $('[data-caja-perdio]', f); caja.hidden = !caja.hidden;
      ev.currentTarget.textContent = caja.hidden ? 'Perdió el recibo' : 'Sí trajo el recibo';
      if (!caja.hidden) $('#s-ced').focus();
    });
    $('[data-cambiar-hora]', f)?.addEventListener('click', () => ventanaHora(id, () => ventanaSalida(id)));
    $('[data-otro]', f)?.addEventListener('click', (ev) => {
      const caja = $('[data-caja-otro]', f); caja.hidden = !caja.hidden;
      ev.currentTarget.textContent = caja.hidden ? 'Otro valor' : 'Usar el calculado';
      bCobrar.disabled = sinTarifa && caja.hidden;
      if (!caja.hidden) $('#s-valor').focus();
    });
  };

  /* ---------- Recibos de los diarios (js/parqueadero/recibo.js) ---------- */
  const R2 = window.ParqRecibo;
  // Pantalla e impresión en rollo de 80 mm (js/tiquete-termico.js)
  const TT = window.TiqueteTermico;
  const htmlRecibo = (lista) => TT.html(lista);
  // En la app de Android sale directo a la impresora (sin tildes ni eñes); en el navegador, como siempre
  const enApp = () => !!window.ServisolImpresora?.hayPuente();
  const imprimir = (lista) => enApp() ? window.ServisolImpresora.imprimir(TT.sencillo(lista), { anchoMm: TT.ancho() }) : TT.imprimir(lista);
  if (window.ServisolAndroid?.elegir) { const b = $('#elegir-impresora'); b.hidden = false; b.addEventListener('click', () => window.ServisolAndroid.elegir().catch((e) => avisar(e.message, 'mal'))); }
  const verRecibo = (e, k) => {
    if (!e || !R2) return;
    // La firma de quien está conectado sale sola; si no la ha registrado, queda la raya y se le ofrece
    const F = window.Firma, armar = () => { const m = F?.mia() || null; return k === 'entrada' ? R2.entrada(e, tarifaDe(e.vehiculo), m) : R2.pago(e, m); };
    let lista = armar();
    const enlace = (t) => `https://wa.me/${numeroWa(t) || ''}?text=${encodeURIComponent(R2.mensaje(lista))}`; // sin número, WhatsApp pide el contacto
    const { f } = abrir(`<h2 id="dlg-t">${k === 'entrada' ? 'Recibo de entrada' : 'Recibo de pago'}</h2><div id="rc-previa">${htmlRecibo(lista)}</div>
      <button type="button" class="enlace" id="rc-firma"${F?.puede() && !F.mia() ? '' : ' hidden'}>Registrar mi firma para que salga en el recibo</button>
      <label for="rc-tel">Celular del cliente (opcional)</label><input id="rc-tel" class="campo" type="tel" inputmode="tel" autocomplete="off" maxlength="25" placeholder="300 123 4567">
      <a class="btn btn--wa btn--bloque" id="rc-wa" href="${esc(enlace(''))}" target="_blank" rel="noopener">${ic('wa')}<span>Enviar por WhatsApp</span></a>
      <p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="submit" class="btn btn--pet">Imprimir</button></div>`,
    async () => { await imprimir(lista); return false; }, true);
    $('#rc-firma', f).addEventListener('click', () => F.abrir());
    const alFirmar = () => { if (!f.isConnected) return document.removeEventListener('mi-firma', alFirmar); lista = armar(); $('#rc-previa', f).innerHTML = htmlRecibo(lista); $('#rc-firma', f).hidden = !!F.mia(); };
    document.addEventListener('mi-firma', alFirmar);
    const tel = $('#rc-tel', f), wa = $('#rc-wa', f), est = $('.estado', f); $('button[type=submit]', f).focus({ preventScroll: true }); // que no salte el teclado del celular
    tel.addEventListener('input', () => { wa.href = enlace(tel.value); est.textContent = ''; });
    tel.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); wa.click(); } }); // aquí Enter envía, no imprime
    wa.addEventListener('click', (ev) => {
      if (!tel.value.trim() || numeroWa(tel.value)) return;
      ev.preventDefault(); est.textContent = 'Revise el celular: 10 números que empiecen por 3.'; tel.focus();
    });
  };

  const campoMotivo = '<label for="c-motivo">Motivo</label><input id="c-motivo" class="campo" autocomplete="off" maxlength="200">';
  const motivo = () => { const t = $('#c-motivo').value.trim(); if (t.length < 3) throw new Error('FALTA_MOTIVO'); return t; };
  const eventosAdentro = () => {
    $('#a-buscar').addEventListener('input', pintarAdentro);
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-recibo]'); if (!b) return;
      const [id, k] = b.dataset.recibo.split('|'); verRecibo(estadia(id), k);
    });
    $('#adentro').addEventListener('click', (e) => {
      const b = e.target.closest('[data-carro]'); if (!b) return;
      const id = b.dataset.carro; carroAbierto = carroAbierto === id ? null : id;
      pintarAdentro(); $(`[data-carro="${id}"]`)?.focus({ preventScroll: true });
    });
    $('#salieron-ver').addEventListener('click', (e) => { const b = e.target.closest('[data-salieron]'); if (b) { todoElDia = b.dataset.salieron === 'dia'; pintarAdentro(); } });
    $('#a-filtro').addEventListener('click', (e) => { const b = e.target.closest('[data-filtro]'); if (b) { filtro = b.dataset.filtro; pintarAdentro(); } });
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-salida],[data-hora],[data-vehiculo],[data-fechas],[data-agregar-salida],[data-corregir],[data-anular-cobro],[data-anular-entrada],[data-mio],[data-reentrar]'); if (!b) return;
      const ds = b.dataset, id = ds.salida || ds.corregir || ds.anularCobro || ds.anularEntrada;
      if (ds.mio) { const x = estadia(ds.mio); if (x) ventanaMio(x); return; }
      if (ds.reentrar) {
        const x = D.estadias.find((y) => y.id === ds.reentrar); if (!x) return;
        const nueva = crypto.randomUUID();
        return abrir(`<h2 id="dlg-t">¿Salió y volvió a entrar?</h2><div class="dlg__placa">${chapa(x.placa)}<b>${esc(x.empresa)}</b></div><p>Entró ${esc(cuando(x.entrada_en))} y no se le anotó la salida. Se cierra ese registro y queda una entrada nueva, sin cobro.</p>${pie('Registrar la entrada')}`, async () => {
          const y = await rpc('parq_reentrar', { p_id: x.id, p_nueva: nueva });
          ponerBase([y.entro, y.salio, ...base.filter((z) => z.id !== x.id)]); limpiarPlaca(); pintar(); cargar(); avisar(`Entró ${C.mostrar(x.placa)} · mensual.`, 'ok');
        }, true);
      }
      if (ds.salida) return ventanaSalida(id);
      if (ds.hora) return ventanaHora(ds.hora);
      if (ds.vehiculo) return ventanaTipo(ds.vehiculo);
      if (ds.fechas) return ventanaFechas(ds.fechas);
      if ('agregarSalida' in ds) return ventanaSalioAntes(null, elDia());
      const e = estadia(id); if (!e) return;
      const alCorregir = (x) => { cierres = null; ponerEstadia(x); if (x.tipo === 'credito') cargar(['creditos']); if (vista === 'turno' && sub === 'dia') cargarDia(); };
      const cab = `<div class="dlg__placa">${chapa(e.placa)}</div>`;
      if (ds.corregir) abrir(`<h2 id="dlg-t">Corregir cobro</h2>${cab}<label for="c-valor">Valor cobrado</label><input id="c-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata value="${num(e.cobrado)}">${e.tipo === 'credito' ? '<p class="nota nota--0">Es a crédito: cambia lo que debe la empresa, no la caja.</p>' : segMedio(e.medio)}${campoMotivo}${pie('Guardar')}`, async (f) => {
        const v = valorDe($('#c-valor')); if (v == null) throw new Error('VALOR_NO_VALIDO');
        alCorregir(await rpc('parq_corregir_cobro', { p_id: id, p_valor: v, p_medio: e.tipo === 'credito' ? 'Credito' : medioDe(f), p_motivo: motivo() })); avisar('Cobro corregido.', 'ok');
      });
      else if (ds.anularCobro) abrir(`<h2 id="dlg-t">Anular cobro</h2>${cab}<p>El cobro de ${plata(e.cobrado)} queda en $ 0. El carro sigue afuera.</p>${campoMotivo}${pie('Anular cobro')}`, async () => {
        alCorregir(await rpc('parq_anular_cobro', { p_id: id, p_motivo: motivo() })); avisar('Cobro anulado.', 'ok');
      });
      else abrir(`<h2 id="dlg-t">Anular entrada</h2>${cab}<p>Úselo si la placa se registró por error. El carro sale de la lista sin cobro.</p>${campoMotivo}${pie('Anular entrada')}`, async () => {
        ponerEstadia(await rpc('parq_anular_entrada', { p_id: id, p_motivo: motivo() })); avisar('Entrada anulada.', 'ok');
      });
    });
  };

  /* =========================================================
     3 · TURNO: abrir, gastos, cerrar y cierre del día
     ========================================================= */
  const esMiTurno = () => !!D.turno?.soy_parte;            // lo abrió o entró a ese turno
  const sinTurno = () => jefe && !esMiTurno();             // administrador y gerente registran sin turno; queda en auditoría (supabase/84)
  const yaTermino = () => esMiTurno() && Date.now() >= ms(D.turno.hasta);   // está en la media hora de espera
  const porRecibir = (t) => ms(t.hasta) - Date.now() <= ESPERA;             // última media hora: quien llega abre el turno que sigue
  const puedeCaja = () => jefe || esMiTurno();             // puede registrar entradas, salidas y pagos
  const veCaja = () => !!D.turno && (jefe || esMiTurno()); // ve las cuentas del turno abierto
  const FR = window.TurnosCaja.FRANJAS;
  const nombreTurno = (t) => [t.numero != null ? `Turno N.° ${t.numero}` : 'Turno', FR[t.franja]].filter(Boolean).join(' · ');
  // Los de administradores y gerentes no entran a la caja de nadie. El botón oculto lo leen las ventanas de pago
  const quienRecibe = () => sinTurno() ? '<button type="button" data-recibe="gerencia" aria-pressed="true" hidden></button><p class="nota nota--0">La recibe la administración: no entra a la caja de ningún turno.</p>'
    : `<span class="etq">¿Quién recibe la plata?</span><div class="seg seg--0" role="group" aria-label="Quién recibe la plata"><button type="button" data-recibe="gerencia" aria-pressed="true">Gerencia</button><button type="button" data-recibe="caja" aria-pressed="false">Caja del turno</button></div><p class="nota nota--0">Caja del turno: entra a las cuentas de su turno.</p>`;
  const kpi = (a, b, c, os) => `<div class="kpi${os ? ' kpi--os' : ''}"><small>${a}</small><b>${b}</b><em>${c}</em></div>`;
  const carros = (n) => plural(n || 0, 'cobro', 'cobros');
  const menos = (n) => (n < 0 ? '− ' : '') + plata(Math.abs(n));
  const descuadre = (d) => d === 0 ? '<span class="badge badge--ok">Cuadra</span>'
    : `<span class="badge ${d < 0 ? 'badge--mal' : 'badge--co'}">${d < 0 ? 'Falta' : 'Sobra'} ${plata(Math.abs(d))}</span>`;
  const filaGasto = (g, quitar) => `<div class="fila"><div class="fila__d"><b>${esc(g.concepto)}</b><small>${hora(g.creado_en)} · ${esc(g.nombre)}</small></div><div class="fila__v"><b>${plata(g.valor)}</b></div>
    ${quitar ? `<div class="fila__acc"><button type="button" class="borrar" data-quitar-gasto="${esc(g.id)}" aria-label="Quitar el gasto ${esc(g.concepto)}">${ic('basura')}</button></div>` : ''}</div>`;
  /* ---------- Tiquete de cierre (71) ---------- */
  // Turno abierto (D.turno), por cerrar o cerrado (cierres): sus datos y las cuentas
  const porCerrar = () => caja.estado()?.gracia || [];
  const turnoDe = (id) => { const v = [D.turno, ...porCerrar()].find((x) => x?.id === id); if (v) return { t: v, c: v }; const t = cierres?.lista?.find((x) => x.id === id); return t && { t, c: t.cuentas }; };
  const liquidado = (t) => !!t.cerrado_en && t.efectivo != null; // en gracia todavía no tiene valores
  const motivoDe = (t) => (t.motivo === window.TurnosCaja.MOTIVO_ENTREGA ? '' : t.motivo); // el que pone la página no se muestra
  const tirillaCierre = (t, copia) => TT.cierre({ entrega: true, sede: 'Parqueadero', turno: t.numero, franja: t.franja, abrio: t.abierto_por_nombre, abiertoEn: t.abierto_en, participantes: t.participantes,
    cerro: t.cerrado_por_nombre, cerradoEn: t.liquidado_en || t.cerrado_en, efectivo: t.efectivo, transferencias: t.transferencias, tarjeta: t.tarjeta || 0, gastos: t.gastos, base: t.base, motivo: motivoDe(t), copia });
  // Su turno terminó y falta cerrarlo: franja en todas las pestañas y una ventana una sola vez
  const recordarCierre = () => {
    const t = porCerrar()[0] || (yaTermino() ? D.turno : null), espera = t && t === D.turno, aviso = $('#cierre-aviso');
    aviso.hidden = !cargado || !t;
    if (aviso.hidden) return;
    const txt = `Su ${nombreTurno(t).toLowerCase()} ya terminó. Ciérrelo antes de las ${hora(t.vence_en)}; si no, se cierra solo.${espera ? ` Si no ha llegado su relevo, puede seguir cobrando hasta las ${hora(ms(t.hasta) + ESPERA)}` : ''}`;
    const x = `<div><b>No olvide cerrar su turno</b><p>${txt}</p></div><button type="button" class="btn btn--rojo" data-cerrar-turno="${esc(t.id)}">Hacer cierre</button>`;
    if (aviso.dataset.x !== x) { aviso.innerHTML = x; aviso.dataset.x = x; }
    // Si está escribiendo o con una ventana abierta no se interrumpe: sale en el siguiente repaso
    if (dlg.open || document.hidden || document.activeElement?.matches('input,textarea,select') || localStorage.getItem('parq_cierre_avisado') === t.id) return;
    localStorage.setItem('parq_cierre_avisado', t.id);
    abrir(`<h2 id="dlg-t">No olvide cerrar su turno</h2><p>${txt}</p>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Más tarde</button><button type="button" class="btn btn--rojo" data-cerrar-turno="${esc(t.id)}">Hacer cierre</button></div>`, null, true);
  };
  // Qué puede hacer quien no está en un turno: abrirlo, entrar al que hay o esperar
  const tarjetaAbrir = (nota) => {
    const t = D.turno, sigue = t && Date.now() < ms(t.hasta), lleno = sigue && (t.participantes?.length >= 2 || porRecibir(t));
    const boton = (x) => `<button type="button" class="btn btn--rojo btn--bloque btn--alto" data-abrir-turno>${x}</button>`;
    if (sinTurno()) return `<div class="tarjeta turno-cab"><div><b>${t ? 'Usted no está en este turno' : 'No hay turno abierto'}</b><small>Puede registrar sin abrir turno: queda como administración, fuera de la caja de los empleados.</small></div></div>`;
    if (!sigue) return `<div class="tarjeta turno-cab"><div><b>Primero abra su turno</b><small>${nota} La caja empieza en $ 0.</small></div></div>${boton('Abrir turno')}`;
    return `<div class="tarjeta turno-cab"><div><b>${esc(nombreTurno(t))} de ${esc(t.participantes?.join(' y ') || t.nombre)}</b><small>${sigue && porRecibir(t) ? 'Ese turno está por terminar. Abra el suyo: empieza en $ 0.' : lleno ? 'Ya tiene 2 personas. Si usted sigue después, podrá abrir el suyo desde media hora antes de su hora.'
      : 'Si trabajan juntos, entre a ese turno: comparten la caja. Si usted recibe el turno que sigue, se abre uno nuevo en $ 0.'}</small></div></div>${boton(lleno ? 'Abrir mi turno' : 'Entrar al turno')}`;
  };
  const ponerTurno = (t) => { D = { ...D, turno: t }; pintar(); cargar(); };

  let sub = 'turno'; // turno | dia | horario
  const cargarSub = () => { if (sub === 'dia') cargarDia(); else if (sub === 'horario') cargarSemana(); };
  const pintarTurno = () => {
    const t = D.turno, enTurno = sub === 'turno', ve = veCaja() && enTurno, mio = esMiTurno();
    $$('#t-sub button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sub === sub)));
    $('#turno-caja').hidden = !enTurno;
    const kpisDe = (x) => `<div class="kpis">${kpi('Efectivo para entregar', menos(x.debe), 'Efectivo menos gastos', true) + kpi('Efectivo', plata(x.efectivo), carros(x.carros_ef))}${kpi('Transferencias', plata(x.transferencias), carros(x.carros_tr))}${kpi('Tarjeta', plata(x.tarjeta), carros(x.carros_tj))}${kpi('Cobrado en el turno', plata(x.efectivo + x.transferencias + (x.tarjeta || 0)), carros(x.carros_ef + x.carros_tr + (x.carros_tj || 0)))}${x.abonos_n ? kpi('Abonos de empresas', plata(x.abonos), 'Ya están sumados') : ''}${kpi('Gastos', plata(x.gastos), plural(x.lista.length, 'gasto', 'gastos'))}</div>`;
    const gente = t && Object.entries(t.por_persona || {});
    const cabeza = !t ? '' : `<div class="tarjeta turno-cab"><div><b>${esc(nombreTurno(t))}</b><small>${esc(t.participantes?.join(' y ') || t.nombre)} · desde ${esc(cuando(t.abierto_en))} · termina a las ${hora(t.hasta)}</small>${t.base ? `<small>Base en la caja: ${plata(t.base)}</small>` : ''}</div><span class="badge badge--ok">Abierto</span></div>`;
    // Los que ya terminaron: solo hacer cierre
    const gracia = porCerrar().map((g) => `<div class="tarjeta turno-cab"><div><b>${esc(nombreTurno(g))}</b><small>Terminó. Se cierra solo a las ${hora(g.vence_en)}</small></div><span class="badge badge--co">Falta cerrar</span></div>${kpisDe(g)}
      <button type="button" class="btn btn--rojo btn--bloque btn--alto" data-cerrar-turno="${esc(g.id)}">Hacer cierre</button>`).join('');
    $('#turno-caja').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>'
      : `${gracia}${mio ? cabeza + (yaTermino() ? '<button type="button" class="btn btn--claro btn--bloque" data-abrir-turno>Sigo yo: abrir el turno nuevo</button>' : '') : tarjetaAbrir('Para registrar carros y cobrar hay que abrirlo.')}`
        + (ve && !mio ? cabeza : '') + (ve ? kpisDe(t) + (gente.length > 1 ? `<div class="tarjeta">${gente.map(([n, v]) => linea(`Efectivo que cobró ${esc(n)}`, plata(v))).join('')}</div>` : '') : '')
        + (jefe ? '<button type="button" class="btn btn--claro btn--bloque" data-revisar-caja>Turnos sin cerrar</button>' : '');
    $('#turno-gastos').hidden = !ve; $('#form-gasto').hidden = !mio;
    $('#turno-cerrar').hidden = !(mio && enTurno);
    if (mio) $('#turno-cerrar [data-cerrar-turno]').dataset.cerrarTurno = t.id;
    if (ve) $('#gastos').innerHTML = t.lista.length ? t.lista.map((g) => filaGasto(g, true)).join('') : '<p class="vacio">Sin gastos en este turno.</p>';
    $('#turno-dia').hidden = sub !== 'dia';
    if (!jefe) $('#turno-horario').hidden = sub !== 'horario';
    if (sub === 'dia') pintarDia();
    if (sub === 'horario') pintarSemana();
  };

  /* ---------- Cierre del día ---------- */
  let dia = null, cierres = null; // dia null = hoy; cierres: { dia, lista }
  const elDia = () => dia || hoyStr();
  const moverDia = (n) => { const x = hoyStr(Date.parse(elDia() + 'T12:00:00-05:00') + n * 864e5); dia = x >= hoyStr() ? null : x; cierres = null; pintarDia(); cargarDia(); };
  const cargarDia = async () => {
    const d = elDia();
    let r;
    try {
      r = { dia: d, lista: await rpc('parq_cierres', { p_dia: d }) };
      const ids = r.lista.map((t) => t.id);
      // Las mensualidades van con el turno que las cobró: un pago a las 2 a. m. sale en el cierre de ese turno, no en el del día siguiente.
      // Lo que recibió gerencia no pasó por ninguna caja: va aparte, por el día.
      const [iniD, finD] = [0, 864e5].map((n) => new Date(Date.parse(d + 'T00:00:00-05:00') + n).toISOString());
      const [enCaja, ger, car, abo, adm, quien] = await Promise.all([
        ids.length ? todas(() => sb.from('parq_mensualidades').select(colsMes()).in('turno_id', ids).order('id')) : [],
        jefe ? todas(() => sb.from('parq_mensualidades').select(colsMes()).eq('gerencia', true).gte('creado_en', iniD).lt('creado_en', finD).order('id')) : [],
        jefe && ids.length ? todas(() => sb.from('parq_estadias').select(COLS).eq('estado', 'cerrada').in('turno_id', ids).order('id')) : [],
        jefe && r.lista.some((t) => t.cuentas.abonos_n) ? todas(() => sb.from('parq_abonos').select('id,empresa_id,monto,medio_pago,fecha,creado_por_nombre,turno_id,estado,anulado_por_nombre,motivo_anulacion').in('turno_id', ids).order('id')) : [],
        jefe ? rpc('parq_cobros_admin', { p_dia: d }) : null,
        jefe ? rpc('parq_recibido_jefes', { p_desde: d, p_hasta: d }) : [],
      ]);
      // Las transferencias para comprobar, y si mañana falta alguien en el horario (solo al ver hoy)
      const manana = masDias(d, 1), [tr, sm] = await Promise.all([jefe ? rpc('parq_transferencias', { p_dia: d }) : null, jefe && d === hoyStr() ? rpc('parq_semana', { p_dia: manana }).catch(() => null) : null]);
      Object.assign(r, { transfer: tr, sinHorario: !!sm && T.faltan(sm.agenda, manana, (a) => sm.personas.find((p) => p.id === a.persona)?.activa !== false).length > 0 });
      Object.assign(r, { meses: enCaja.filter((x) => !x.gerencia), gerencia: ger, carros: car, abonos: abo, admin: adm, recibieron: quien });
    }
    catch (e) { r = cierres?.dia === d ? cierres : { dia: d, error: textoLectura(e) }; }
    if (d !== elDia()) return; // ya se pasó a otro día
    cierres = r; if (vista === 'turno' && sub === 'dia') pintarDia();
  };
  // Lo que cambió un jefe después de cerrado el turno
  const corregido = (t) => liquidado(t) && ((t.neto != null ? t.cuentas.debe !== t.neto : (t.cuentas.pendiente ?? t.cuentas.debe) !== t.esperado) || t.cuentas.transferencias !== t.transferencias || (t.cuentas.tarjeta || 0) !== (t.tarjeta || 0));
  const horario = (t) => `${hora(t.abierto_en)} a ${t.cerrado_en ? (hoyStr(t.cerrado_en) === hoyStr(t.abierto_en) ? hora(t.cerrado_en) : cuando(t.cerrado_en)) : 'ahora'}`;
  // Lo que se entrega al cerrar; en los cierres de antes, el resultado del conteo
  const resultado = (t) => t.neto == null ? descuadre(t.contado - t.esperado) : t.neto < 0 ? `<span class="badge badge--co">Gastos de más ${plata(-t.neto)}</span>` : `<span class="badge">Entrega ${plata(t.neto)}</span>`;
  /* ---------- Transferencias del día y reporte por WhatsApp (solo jefes, supabase/90) ---------- */
  const RD = window.ParqReporteDia;
  const verTransfer = (c) => {
    const l = c.transfer?.lista || [], a = c.transfer?.atrasadas, falta = l.filter((x) => !x.estado), no = l.filter((x) => x.estado === 'no_llego'), fotos = [...(c.meses || []), ...(c.gerencia || [])];
    const vieja = a?.n ? `<div class="alerta">Hay ${plural(a.n, 'transferencia', 'transferencias')} de días anteriores sin revisar, por ${plata(a.valor)}. <button type="button" class="enlace" data-tr-dia="${esc(a.desde)}">Ver el ${esc(fechaDia(a.desde))}</button></div>` : '';
    if (!l.length) return vieja;
    return `<h2 class="t-sec">Transferencias <small>${plural(l.length, 'pago', 'pagos')} por ${plata(RD.total(l))}</small></h2>${vieja}
      <p class="nota nota--0">Búsquelas en el banco por valor, hora y número, y marque si llegaron. ${falta.length ? `Faltan ${num(falta.length)} por revisar, por ${plata(RD.total(falta))}.` : 'Ya están todas revisadas.'}${no.length ? ` No llegaron ${num(no.length)}, por ${plata(RD.total(no))}.` : ''}</p>
      <div class="tarjeta lista">${l.map((x) => {
        const pago = x.que === 'mes' && fotos.find((y) => y.id === x.id), ds = (e) => `data-tr="${esc(x.que)}|${esc(x.id)}|${e}"`, pl = esc(C.mostrar(x.placa));
        return `<div class="fila fila--tr">${chapa(x.placa)}<div class="fila__d"><b>${x.referencia ? `N.° ${esc(x.referencia)}` : x.que === 'mes' ? `Mensualidad${x.carros > 1 ? ` de ${x.carros} carros` : ''}` : 'Sin referencia'}</b><small>${esc(cuando(x.en))} · ${esc(x.por)}</small>
          ${x.repetida ? '<small class="tr-mal">Ese número ya se usó en otro cobro</small>' : ''}${x.estado ? `<small>Revisó ${esc(x.pago_por)}</small>` : ''}</div>
          <div class="fila__v"><b>${plata(x.valor)}</b><span class="badge badge--${x.estado === 'llego' ? 'ok' : x.estado ? 'mal' : 'co'}">${x.estado === 'llego' ? 'Llegó' : x.estado ? 'No llegó' : 'Por revisar'}</span></div>
          <div class="tr-acc">${pago ? botonFoto(recordarPago(pago)) : ''}${x.estado ? `<button type="button" class="enlace" ${ds('')} aria-label="Volver a revisar ${pl}">Deshacer</button>` : `<button type="button" class="btn btn--claro btn--chico" ${ds('no_llego')} aria-label="${pl}: no llegó">No llegó</button><button type="button" class="btn btn--pet btn--chico" ${ds('llego')} aria-label="${pl}: llegó al banco">Llegó</button>`}</div></div>`;
      }).join('')}</div>`;
  };
  // Lo que conviene mirar ese día; va también en el mensaje
  const porMirar = (c, d) => {
    const l = c.transfer?.lista || [], hoy = d === hoyStr();
    const viejos = hoy ? abiertas().filter((e) => e.tipo === 'diario' && Date.now() - ms(e.entrada_en) > 7 * 864e5) : [], falta = l.filter((x) => !x.estado), no = l.filter((x) => x.estado === 'no_llego'), rep2 = l.filter((x) => x.repetida);
    return [falta.length && `${plural(falta.length, 'transferencia', 'transferencias')} sin revisar por ${plata(RD.total(falta))}`, no.length && `${plural(no.length, 'transferencia no llegó', 'transferencias no llegaron')} al banco: ${no.map((x) => C.mostrar(x.placa)).join(', ')}`,
      rep2.length && `Número de comprobante repetido: ${rep2.map((x) => C.mostrar(x.placa)).join(', ')}`,
      viejos.length && `${plural(viejos.length, 'carro diario lleva', 'carros diarios llevan')} más de 7 días adentro: ${viejos.slice(0, 5).map((e) => C.mostrar(e.placa)).join(', ')}${viejos.length > 5 ? '…' : ''}`,
      hoy && c.sinHorario && 'Mañana falta gente en Horarios'].filter(Boolean);
  };
  const enviarReporteDia = () => {
    const d = elDia(), c = cierres?.dia === d ? cierres : null; if (!c?.lista) return;
    const texto = RD.dia({ fecha: fechaLarga(d), revisar: porMirar(c, d), transfer: c.transfer?.lista || [],
      // Lo de gerencia y administración: carros, mensualidades y abonos que no pasaron por la caja
      admin: (c.recibieron || []).reduce((s, q) => ({ efectivo: s.efectivo + Number(q.efectivo), transferencias: s.transferencias + Number(q.transferencia), tarjeta: s.tarjeta + Number(q.tarjeta) }), { efectivo: 0, transferencias: 0, tarjeta: 0 }),
      turnos: [...c.lista].reverse().map((t) => ({ quien: t.participantes?.join(' y ') || t.abierto_por_nombre, franja: FR[t.franja], efectivo: t.cuentas.efectivo, transferencias: t.cuentas.transferencias, tarjeta: t.cuentas.tarjeta, gastos: t.cuentas.gastos })) });
    abrir(`<h2 id="dlg-t">Enviar el reporte</h2><p>Se abre WhatsApp para que usted elija el chat o el grupo.</p><label for="rd-txt">Mensaje</label><textarea id="rd-txt" class="campo" rows="12">${esc(texto)}</textarea>${pie('Abrir WhatsApp')}`, () => { window.open(RD.enlace($('#rd-txt').value), '_blank', 'noopener'); });
  };
  const pintarDia = () => {
    const d = elDia(), f = new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' });
    $('#dia-t').textContent = d === hoyStr() ? 'Hoy · ' + f : f.charAt(0).toUpperCase() + f.slice(1);
    $('#dia-sig').disabled = d === hoyStr();
    const c = cierres?.dia === d ? cierres : null, l = c?.lista;
    $('#dia-agregar').hidden = !jefe;
    if (!l) { $('#dia-kpis').innerHTML = ''; $('#dia-especiales').innerHTML = ''; $('#dia-carros').innerHTML = ''; $('#dia-meses').innerHTML = ''; $('#dia-reporte').innerHTML = ''; $('#dia-transfer').innerHTML = ''; $('#dia-turnos').innerHTML = `<p class="vacio">${c?.error ? esc(c.error) : 'Cargando…'}</p>`; return; }
    const suma = (k) => l.reduce((s, t) => s + (t.cuentas[k] || 0), 0), nG = l.reduce((s, t) => s + t.cuentas.lista.length, 0);
    $('#dia-kpis').innerHTML = !l.length ? '' : kpi('Cobrado', plata(suma('efectivo') + suma('transferencias') + suma('tarjeta')), carros(suma('carros_ef') + suma('carros_tr') + suma('carros_tj')), true)
      + kpi('Efectivo a entregar', menos(suma('debe')), 'Ya sin gastos') + kpi('Transferencias', plata(suma('transferencias')), carros(suma('carros_tr'))) + kpi('Tarjeta', plata(suma('tarjeta')), carros(suma('carros_tj'))) + kpi('Gastos', plata(suma('gastos')), plural(nG, 'gasto', 'gastos'));
    const mirar = jefe && c.transfer ? porMirar(c, d) : [];
    $('#dia-reporte').innerHTML = !jefe || !c.transfer || !(l.length || c.recibieron?.length) ? '' : `${mirar.length ? `<div class="cuadre cuadre--amb">${ic('alerta')}<div><b>Para revisar</b>${mirar.map((x) => `<p>${esc(x)}.</p>`).join('')}</div></div>` : ''}<button type="button" class="btn btn--wa btn--bloque" data-reporte-dia>${ic('wa')}<span>Enviar reporte por WhatsApp</span></button>`;
    $('#dia-transfer').innerHTML = jefe && c.transfer ? verTransfer(c) : '';
    const adm = c.admin?.carros ? `<div class="tarjeta"><b>Cobros de administración</b>${linea('Efectivo', plata(c.admin.efectivo))}${linea('Transferencias', plata(c.admin.transferencias))}${linea('Tarjeta', plata(c.admin.tarjeta))}<p class="nota nota--0">${carros(c.admin.carros)} de administradores y gerentes. No están en la caja de ningún turno.</p></div>` : '';
    // Por nombre, para cuadrar lo que cada uno tiene en la mano
    const porMedio = (q, k) => [['efectivo', 'efectivo'], ['transferencia', 'transferencia'], ['tarjeta', 'tarjeta']].filter(([m]) => Number(q[`${k}_${m}`])).map(([m, t]) => `${t} ${plata(q[`${k}_${m}`])}`).join(' · ') || plata(0);
    const quien = !c.recibieron?.length ? '' : `<h2 class="t-sec">Recibieron administradores y gerentes <small>no está en la caja de los turnos</small></h2><div class="tarjeta lista">${c.recibieron.map((q) => `<div class="fila"><div class="fila__d"><b>${esc(q.nombre)}</b>
      ${[['carros', 'Carros diarios'], ['meses', 'Mensualidades'], ['abonos', 'Abonos de empresas']].filter(([k]) => Number(q[k])).map(([k, t]) => `<small>${t} (${num(q[k])}): ${porMedio(q, k)}</small>`).join('')}
      <small>En total: transferencia ${plata(q.transferencia)}${Number(q.tarjeta) ? ` · tarjeta ${plata(q.tarjeta)}` : ''}</small></div><div class="fila__v"><b>${plata(q.efectivo)}</b><small>en efectivo</small></div></div>`).join('')}</div>`;
    $('#dia-turnos').innerHTML = !l.length ? '<p class="vacio">No hubo turnos ese día.</p>' : l.map((t) => `<button type="button" class="fila fila--btn" data-ver-turno="${esc(t.id)}">
      <span class="fila__d"><b>${esc(t.participantes?.join(' y ') || t.abierto_por_nombre)}</b><small>${t.franja ? FR[t.franja] + ' · ' : ''}${horario(t)}${corregido(t) ? ' · corregido después' : ''}</small></span>
      <span class="fila__v"><b>${plata(t.cuentas.efectivo + t.cuentas.transferencias + (t.cuentas.tarjeta || 0))}</b>${liquidado(t) ? resultado(t) : `<span class="badge${t.cerrado_en ? ' badge--co' : ''}">${t.cerrado_en ? 'Falta cerrar' : 'Abierto'}</span>`}</span></button>`).join('');
    const sumaMes = (l2) => l2.reduce((t, x) => t + (x.anulado ? 0 : Number(x.valor)), 0), nuevos = (l2) => [...(l2 || [])].sort((x, y) => ms(y.creado_en) - ms(x.creado_en));
    const seccion = (t, nota, l2, fila) => !l2.length ? '' : `<h2 class="t-sec">${t} <small>${nota}</small></h2><div class="tarjeta lista">${l2.map(fila).join('')}</div>`;
    $('#dia-meses').innerHTML = adm + quien + seccion('Mensualidades en caja', `${plata(sumaMes(c.meses || []))}, ya sumados arriba`, nuevos(c.meses), (x) => filaMes(x, false, true))
      + seccion('Mensualidades que recibió gerencia', `${plata(sumaMes(c.gerencia || []))}, no entran a la caja`, jefe ? nuevos(c.gerencia) : [], (x) => filaMes(x, false, true))
      + seccion('Abonos de empresas en caja', `${plata((c.abonos || []).reduce((t, x) => t + (x.estado === 'anulado' ? 0 : Number(x.monto)), 0))}, ya sumados arriba`, [...(c.abonos || [])].sort((x, y) => ms(y.fecha) - ms(x.fecha)), (x) => {
        const nulo = x.estado === 'anulado';
        return `<div class="fila"><div class="fila__d"><b>${esc(empresaDe(x.empresa_id)?.nombre || 'Empresa')}</b><small>${esc(x.medio_pago)} · ${esc(cuando(x.fecha))} · ${esc(x.creado_por_nombre)}</small>${nulo ? `<small>Anulado por ${esc(x.anulado_por_nombre)}: ${esc(x.motivo_anulacion)}</small>` : ''}</div><div class="fila__v"><b${nulo ? ' class="tachado"' : ''}>${plata(x.monto)}</b></div></div>`; });
    const car = [...(c.carros || [])].sort((a, b) => ms(b.salida_en) - ms(a.salida_en));
    $('#dia-carros').innerHTML = !car.length ? '' : `<h2 class="t-sec">Carros cobrados <small>${num(car.length)}</small></h2><div class="tarjeta lista">${car.map((e) => `<div class="fila">${chapa(e.placa)}<div class="fila__d"><b>${esc(e.medio)}</b><small>${hoyStr(e.salida_en) === d ? hora(e.salida_en) : esc(cuando(e.salida_en))} · ${esc(e.salida_por_nombre)}${e.cobro_anulado ? ' · cobro anulado' : e.agregada ? ' · agregado después' : e.fechas_motivo ? ' · fechas cambiadas' : e.corregido ? ' · corregido' : ''}</small></div><div class="fila__v"><b>${plata(e.cobrado)}</b></div>${accionesCobro(e)}</div>`).join('')}</div>`;
    const esp = l.flatMap((t) => (t.especiales || []).map((x) => ({ ...x, de: t.abierto_por_nombre })));
    $('#dia-especiales').innerHTML = !esp.length ? '' : `<h2 class="t-sec">Para revisar <small>cobros cambiados y fechas puestas a mano</small></h2><div class="tarjeta lista">${esp.map((x) => `<div class="fila">${chapa(x.placa)}<div class="fila__d">
      ${x.anulado ? '<b>Cobro anulado</b>' : x.corregido ? `<b>${plata(x.cobrado)}${x.calculado == null ? '' : ` en vez de ${plata(x.calculado)}`}</b>` : `<b>${plata(x.cobrado)}</b>`}
      ${x.motivo ? `<small>${esc(x.motivo)}</small>` : ''}${x.hora_motivo ? `<small>Hora puesta por ${esc(x.hora_por)}: ${esc(x.hora_motivo)}</small>` : ''}${x.fechas_motivo ? `<small>${x.agregada ? 'Agregado después por' : 'Fechas cambiadas por'} ${esc(x.fechas_por)}: ${esc(x.fechas_motivo)}</small>` : ''}${x.recibo_perdido ? `<small>Sin recibo de entrada${x.numero != null ? ` (N.° ${R2.numero(x.numero)})` : ''}. Retiró ${esc(x.retira_nombre)}, C.C. ${esc(x.retira_cedula)}${x.salida_por ? `. Le dio salida ${esc(x.salida_por)}` : ''}.</small>` : ''}<small>Turno de ${esc(x.de)}</small></div></div>`).join('')}</div>`;
  };
  const verTurno = (t) => {
    const c = t.cuentas;
    abrir(`<h2 id="dlg-t">${esc(nombreTurno(t))}</h2><p>${esc(t.participantes?.join(' y ') || t.abierto_por_nombre)} · ${esc(cuando(t.abierto_en))}${t.cerrado_en ? ` a ${hoyStr(t.cerrado_en) === hoyStr(t.abierto_en) ? hora(t.cerrado_en) : esc(cuando(t.cerrado_en))}` : ' · sigue abierto'}</p>
      ${linea('Efectivo · ' + carros(c.carros_ef), plata(c.efectivo))}${linea('Gastos', plata(c.gastos))}${linea('Transferencias · ' + carros(c.carros_tr), plata(c.transferencias))}${linea('Tarjeta · ' + carros(c.carros_tj), plata(c.tarjeta))}${c.abonos_n ? linea('De eso, abonos de empresas', plata(c.abonos)) : ''}
      ${!liquidado(t) || t.neto != null ? linea('Efectivo para entregar', menos(liquidado(t) ? t.neto : c.debe)) : linea(t.pendiente != null ? 'Pendiente en mano al cerrar' : 'Debía tener al cerrar', menos(t.esperado)) + linea('Contó', plata(t.contado)) + linea('Resultado', resultado(t))}
      ${motivoDe(t) ? `<div class="alerta">Motivo: ${esc(motivoDe(t))}</div>` : ''}
      ${t.cerrado_por_nombre && t.cerrado_por !== t.abierto_por ? `<div class="alerta alerta--info">Lo cerró ${esc(t.cerrado_por_nombre)}.</div>` : ''}
      ${corregido(t) ? `<div class="alerta">Después de cerrar se corrigieron o agregaron cobros. Ahora el efectivo daría ${menos(c.debe)}, las transferencias ${plata(c.transferencias)} y la tarjeta ${plata(c.tarjeta)}.</div>` : ''}
      ${(() => { const l = (cierres?.meses || []).filter((x) => x.turno_id === t.id); return l.length ? `<h3 class="t-sec">Mensualidades</h3><div class="lista">${l.map((x) => filaMes(x, false, true)).join('')}</div>` : ''; })()}
      ${c.lista.length ? `<h3 class="t-sec">Gastos</h3><div class="lista">${c.lista.map((g) => filaGasto(g)).join('')}</div>` : ''}
      <div class="dlg__acc${liquidado(t) && t.pendiente != null ? '' : ' dlg__acc--uno'}"><button type="button" class="btn btn--claro" data-cerrar>Volver</button>${liquidado(t) && t.pendiente != null ? `<button type="button" class="btn btn--pet" data-reimp-cierre="${esc(t.id)}">Reimprimir cierre</button>` : ''}</div>`);
  };

  /* ---------- Horario: lo arma el jefe en su apartado (semana o mes); los demás ven su semana en Turno ----------
     Solo se lee al entrar, al cambiar de semana o mes y al guardar: el repaso de cada minuto no pide nada de aquí. */
  const T = window.ParqTurnos;
  let semDia = null, modoH = 'semana', mesH = null, quiH = null; // semDia null = esta semana; mesH: AAAA-MM cuando se ve el mes; quiH: { mes, q: 1 | 2 } cuando se ve la quincena (así abren los jefes)
  let sems = {}, ultSem = null, semana = null, errSem = ''; // sems: lunes → lo último que respondió parq_semana; semana: lo que se ve, ya armado
  let pincel = null; // código de la paleta, 'borrar' o null (todavía no se ha escogido)
  let cola = Promise.resolve(), enCola = 0; // lo agendado se guarda en orden
  const pend = new Map(), escrita = {}; // pend: casillas pintadas que el servidor aún no confirma; escrita: cuántas veces se guardó en esa semana
  const { masDias, lunesDe } = T;
  // El horario arranca el 1 de enero de 2027: antes de ese día se abre ahí (diciembre se puede ver con la flecha)
  const arranque = () => { const h = hoyStr(); return h < '2027-01-01' ? '2027-01-01' : h; };
  const qDe = (d) => ({ mes: d.slice(0, 7), q: Number(d.slice(8)) <= 15 ? 1 : 2 });
  const diasQ = () => T.diasDe(quiH.mes).filter((d) => qDe(d).q === quiH.q);
  const mesVisible = () => modoH === 'mes' ? mesH : modoH === 'quincena' ? quiH.mes : semDia ? masDias(semDia, 3).slice(0, 7) : hoyStr().slice(0, 7);
  const elLunes = () => lunesDe(modoH === 'mes' ? mesH + '-01' : modoH === 'quincena' ? diasQ()[0] : semDia || hoyStr());
  const diasVista = () => modoH === 'mes' ? T.diasDe(mesH) : modoH === 'quincena' ? diasQ() : [...Array(7)].map((_, i) => masDias(elLunes(), i));
  const nombreMes = (m) => new Date(m + '-01T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, month: 'long', year: 'numeric' });
  // Al armar el horario solo se ofrece Descanso. Permiso, vacaciones e incapacidad (y la falta) son solo para leer lo ya guardado
  const TIPOS = { libre: 'Descanso', permiso: 'Permiso', vacaciones: 'Vacaciones', incapacidad: 'Incapacidad' };
  const doce = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
  const duracion = (s) => { const m = Math.round(s / 60); return `${num(Math.floor(m / 60))} h${m % 60 ? ` ${m % 60} min` : ''}`; };
  const fechaLarga = (d) => { const t = new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const guardarSem = (r) => { sems[r.lunes] = r; ultSem = r; };
  const recibirSem = (r) => { escrita[r.lunes] = (escrita[r.lunes] || 0) + 1; guardarSem(r); repCambio(); }; // respuesta de algo que se guardó
  // Las semanas que se ven, más las del mes del resumen (solo jefe)
  const semanasVista = () => jefe ? [...new Set([...T.semanasDe(diasVista()), ...T.semanasDe(T.diasDe(mesVisible()))])] : [elLunes()];
  const mesListo = () => T.semanasDe(T.diasDe(mesVisible())).every((l) => sems[l]);
  const armarSemana = () => {
    const l = elLunes();
    semana = null;
    if (!T.semanasDe(diasVista()).slice(jefe ? 0 : -1).every((x) => sems[x])) return;
    const vistas = [...new Set(diasVista().map(lunesDe))].map((x) => sems[x]);
    const personas = ultSem.personas.filter((p) => p.activa), hay = new Set(personas.map((p) => p.id));
    // Quien ya no trabaja aquí (eliminado, bloqueado o sin ese puesto) solo sale en los días que ya pasaron, y si estuvo en los que se ven
    const hoy = hoyStr(), agenda = Object.values(sems).flatMap((s) => s.agenda).filter((a) => !pend.has(T.clave(a.persona, a.dia)) && (a.dia < hoy || hay.has(a.persona)));
    const vis = new Set(diasVista()), estuvo = new Set(agenda.filter((a) => vis.has(a.dia)).map((a) => a.persona));
    vistas.flatMap((s) => s.personas).forEach((p) => { if (!hay.has(p.id) && estuvo.has(p.id)) { hay.add(p.id); personas.push({ ...p, activa: false }); } });
    pend.forEach((x) => { if (x.a) agenda.push(x.a); });
    semana = { lunes: l, horarios: ultSem.horarios, personas, agenda, antes: [], horas: sems[l].horas, pagado: Object.values(sems).flatMap((s) => s.pagado || []) };
  };
  // Turnos fijos: { persona, horario_id, como, puesto, descansos ([6] o [7]: qué descansa el primer fin de semana; de ahí alterna), alterna, desde }. null = no se han podido leer
  // Sin "alterna": se guardó antes del archivo 87 y sus días ya puestos siguen con los descansos de antes
  let fijos = null;
  const cargarFijos = async () => { try { fijos = await rpc('parq_fijos_lista'); } catch (e) { throw Z.sinInstalar(e) ? new Error('FALTA_73') : e; } };
  const fijoDe = (id) => fijos?.find((f) => f.persona === id);
  const codigoFijo = (f) => { const h = semana?.horarios.find((x) => x.id === f.horario_id); return h ? T.codigo({ ...h, tipo: 'turno', como: f.como, puesto: f.puesto }) : ''; };
  const nombreFijo = (f) => { const c = codigoFijo(f); return c === 'X' ? semana.horarios.find((x) => x.id === f.horario_id).nombre : T.CODIGOS[c]?.nombre || ''; };
  // faltantes: al moverse solo se piden la semana que se abre y las que no se han leído
  const cargarSemana = async (faltantes = false) => {
    const ls = semanasVista(), l = elLunes(), pedir = faltantes ? ls.filter((x) => !sems[x] || (x === l && modoH === 'semana')) : ls;
    errSem = '';
    const leeFijos = jefe && (!faltantes || !fijos) ? cargarFijos().catch(() => {}) : null; // sin el archivo 73 el horario sigue igual
    const r = await Promise.allSettled(pedir.map(async (x) => { const v = escrita[x] || 0, s = await rpc('parq_semana', { p_dia: x }); if ((escrita[x] || 0) === v) guardarSem(s); }));
    await leeFijos;
    const mal = r.find((x) => x.status === 'rejected');
    if (mal) errSem = textoLectura(mal.reason);
    else if (!faltantes && String(semanasVista()) === String(ls)) Object.keys(sems).forEach((x) => { if (!ls.includes(x)) delete sems[x]; });
    if (vista === 'horario' || (vista === 'turno' && sub === 'horario')) pintarSemana();
  };
  // Guarda un día de una persona. q: id de turno, tipo (libre, vacaciones…) o '' para dejarlo sin asignar
  // puesto (solo celador): 'parqueadero' (C1) o 'bomba' (C2); null = el servidor pone el que falte esa noche
  // La respuesta trae la semana ya guardada: no hay que volver a leerla
  const agendar = (persona, dia, q, como, nota = '', falto = false, puesto = null) => {
    const tipo = !q ? null : TIPOS[q] ? q : 'turno';
    return encolar('parq_agendar', { p_persona: persona, p_dia: dia, p_tipo: tipo, p_horario: tipo === 'turno' ? q : null, p_como: como, p_nota: nota, p_falto: falto, p_puesto: como === 'celador' && tipo === 'turno' ? puesto : null });
  };
  // El segundo turno del mismo día (D, N, C1 o C2); c = '' lo quita
  const segundo = (persona, dia, c, falto = false) => encolar('parq_agendar_segundo', { p_persona: persona, p_dia: dia, p_horario: c ? T.horarioDe(semana.horarios, c).id : null, p_como: T.CODIGOS[c]?.como || 'empleado', p_puesto: T.CODIGOS[c]?.puesto || null, p_falto: falto });
  const encolar = (nombre, datos) => {
    enCola++;
    const r = cola.then(() => rpc(nombre, datos))
      .then((s) => { recibirSem(s); return s; });
    cola = r.then(() => {}, () => {}).then(() => { enCola--; });
    return r;
  };
  window.addEventListener('beforeunload', (e) => { if (enCola) e.preventDefault(); }); // todavía se está guardando
  const agendado = (persona, dia) => semana?.agenda?.find((x) => x.persona === persona && x.dia === dia); // viene ordenado: el primero es el principal
  const doble = (persona, dia) => semana?.agenda?.filter((x) => x.persona === persona && x.dia === dia)[1];
  const yaPagado = (persona, dia) => !!semana?.pagado.some((x) => x.persona === persona && x.desde <= dia && dia <= x.hasta); // quincena pagada en Nómina
  // Celador: con emoji para distinguirlo. La noche es obligatoria; de día se puede poner si se quiere.
  const R = window.ParqReparto;
  const esCel = (p) => !!p?.celador && !p.empleado;
  const conEmoji = (p) => (esCel(p) ? '👮 ' : '') + p.nombre;
  const NO_VIENE = { libre: 'de descanso', permiso: 'de permiso', vacaciones: 'de vacaciones', incapacidad: 'con incapacidad' };
  const ausente = (persona, dia, agenda = semana.agenda) => NO_VIENE[agenda.find((a) => a.persona === persona && a.dia === dia)?.tipo] || '';
  // En cada puesto va una sola persona a la vez (empleado o celador). Quien ya no trabaja aquí no cuenta de hoy en adelante
  const cuentaT = (a) => a.dia < hoyStr() || semana.personas.find((p) => p.id === a.persona)?.activa !== false;
  const enPuesto = (l) => (l === 'bomba' ? 'la bomba' : 'el parqueadero');
  const yaHay = (a, agenda = semana.agenda) => [...new Set(T.juntos(agenda, a, cuentaT).map((b) => semana.personas.find((p) => p.id === b.persona)?.nombre || b.persona_nombre || 'Otra persona'))];
  const diceSobra = (x) => `${x.personas.map((id) => semana.personas.find((p) => p.id === id)?.nombre || 'otra persona').join(' y ')} están juntos en ${enPuesto(x.lugar)} ${x.noche ? 'de noche' : 'de día'}`;
  const cajaAvisos = (l) => l.length ? `<div class="alerta">${l.map((x) => `<p>⚠️ ${esc(x)}</p>`).join('')}</div>` : '';
  /* Modo pincel: un toque pone el turno escogido. Se ve de una vez y se guarda detrás; si el servidor lo rechaza, la casilla
     vuelve a lo último guardado. Si ya tiene lo mismo no pasa nada: para dejarla vacía está Borrar. */
  const pintarCasilla = (id, dia) => {
    const p = semana?.personas.find((x) => x.id === id); if (!p) return;
    const antes = agendado(id, dia), k = T.clave(id, dia), no = (t) => avisar(t, 'mal');
    if (yaPagado(id, dia)) return no(ERRORES.DIA_PAGADO);
    if (pincel !== 'borrar' && doble(id, dia)) return T.codigo(antes) === pincel ? undefined : no(`${p.nombre} tiene dos turnos ese día. Use Borrar primero.`);
    if (T.codigo(antes) === (pincel === 'borrar' ? '' : pincel)) return;
    const c = T.CODIGOS[pincel];
    let q = '', como = antes?.como || 'empleado', puesto = null, a = null;
    if (pincel !== 'borrar') {
      if (!p.activa) return no(`${p.nombre} ya no trabaja aquí: solo se puede borrar lo que tenía.`);
      if (!p[como]) como = p.empleado ? 'empleado' : 'celador';
      if (c.tipo) { q = c.tipo; a = { persona: id, dia, como, tipo: q, horario_id: null, horario: '', falto: false, nota: '' }; }
      else {
        if (!p[c.como]) return no(c.como === 'celador' ? `${p.nombre} no tiene el puesto Celador. Póngaselo en Usuarios.` : `${p.nombre} es solo celador: no tiene el puesto Parqueadero.`);
        const h = T.horarioDe(semana.horarios, pincel); if (!h) return no(`Falta crear el turno ${c.nombre} de 12 horas. Use el botón de arriba.`);
        q = h.id; como = c.como; puesto = c.puesto || null;
        a = { persona: id, dia, como, tipo: 'turno', horario_id: h.id, horario: h.nombre, inicia: h.inicia, termina: h.termina, puesto, falto: false, nota: antes?.tipo === 'turno' ? antes.nota : '' };
      }
    }
    const otros = a ? yaHay(a) : [];
    if (otros.length) return no(`${otros.join(' y ')} ya ${otros.length > 1 ? 'están' : 'está'} en ${enPuesto(T.lugar(a))} a esa hora, y solo va una persona. Borre ese turno primero, o cámbielo en Estado del día.`);
    const pone = pincel, mio = { a }, l = lunesDe(dia);
    pend.set(k, mio); pintarSemana();
    agendar(id, dia, q, como, a?.nota || '', false, puesto).then((s) => {
      if (pend.get(k) !== mio) return;
      pend.delete(k);
      const g = T.codigo(s.agenda.find((x) => x.persona === id && x.dia === dia));
      if (g !== (pone === 'borrar' ? '' : pone)) avisar('Ese día conserva las horas que tenía guardadas. Bórrelo y vuelva a ponerlo.', 'mal');
    }, (e) => {
      if (pend.get(k) === mio) pend.delete(k);
      avisar(`${p.nombre}, ${fechaLarga(dia).toLowerCase()}: no se guardó. ${textoError(e)}`, 'mal');
      // Pudo guardarse y perderse la respuesta: se lee solo esa semana
      const v = escrita[l] || 0;
      rpc('parq_semana', { p_dia: l }).then((s) => { if ((escrita[l] || 0) === v) guardarSem(s); pintarSemana(); }).catch(() => {});
    }).finally(pintarSemana);
  };
  // Cómo se ve cada código. Celadores: policía con P (parqueadero) y policía con surtidor (bomba, Servi 10)
  const textoCompleto = (d) => `Día completo: ${T.especial(d) ? '2 personas de día' : '1 persona de día'} y 2 de noche`;
  const POL = { C1: 'P', C2: '⛽', C3: 'P', C4: '⛽' }, DE_DIA = T.DE_DIA, pol = (c) => `<span class="pol" aria-hidden="true">👮<u class="${{ C3: 'C1', C4: 'C2' }[c] || c}">${POL[c]}</u>${DE_DIA.includes(c) ? '<b>☀️</b>' : ''}</span>`;
  const enTexto = (c) => POL[c] ? `👮 ${POL[c]}${DE_DIA.includes(c) ? ' ☀️' : ''}` : c;
  const letraDe = (c) => POL[c] ? pol(c) : c === 'I' ? 'Inc' : c;
  const irSemana = (d) => { const x = lunesDe(d); semDia = x === lunesDe(hoyStr()) ? null : x; };
  const moverSemana = (n) => { if (modoH === 'mes') mesH = C.masMeses(mesH + '-01', n).slice(0, 7); else if (modoH === 'quincena') quiH = qDe(masDias(n < 0 ? diasQ()[0] : diasQ().at(-1), n)); else irSemana(masDias(elLunes(), n * 7)); pintarSemana(); cargarSemana(true); };
  const irDia = (d) => { if (modoH === 'mes') mesH = d.slice(0, 7); else if (modoH === 'quincena') quiH = qDe(d); else irSemana(d); };
  const verModo = (m) => {
    if (m === modoH) return;
    const ds = diasVista(), h = hoyStr(), d = ds.includes(h) ? h : modoH === 'semana' ? ds[3] : ds[0];
    modoH = m; irDia(m === 'semana' && d.slice(8) === '01' ? masDias(d, 3) : d);
    pintarSemana(); cargarSemana(true);
  };

  // Escribe solo si cambió: así el repaso de cada minuto y cada toque no mueven la pantalla ni el foco
  const escrito = new WeakMap();
  const poner = (el, html) => { if (escrito.get(el) !== html) { escrito.set(el, html); el.innerHTML = html; } };
  const LET = ['L', 'M', 'M', 'J', 'V', 'S', 'D'], letra = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const textoHoras = (c) => `${doce(c.inicia)} a ${doce(c.termina)}`;
  const diceDe = (a) => {
    if (!a) return 'sin turno';
    if (a.tipo !== 'turno') return TIPOS[a.tipo];
    const t = a.como === 'celador' ? T.CODIGOS[T.codigo({ ...a, falto: false })].nombre : a.horario;
    return `${t}, ${textoHoras(a)}${a.falto ? ', faltó' : ''}`;
  };
  const pintarPaleta = () => {
    const s = semana, el = $('#sem-pincel');
    if (!jefe || !s?.personas.length || !s.horarios.length) return poner(el, '');
    const faltaH = ['D', 'N', ...(s.personas.some((p) => p.celador) ? ['C1'] : [])].filter((c) => !T.horarioDe(s.horarios, c));
    const b = (v, icono, n, dice) => `<button type="button" data-pincel="${v}" aria-pressed="${pincel === v}" aria-label="${esc(dice)}" title="${esc(dice)}">${icono}${n ? `<span>${n}</span>` : ''}</button>`;
    const e = (x) => `<em aria-hidden="true">${x}</em>`, dice = (c) => { const x = T.CODIGOS[c]; return `${x.nombre}${x.inicia ? `, ${textoHoras(x)}` : ''}`; };
    const botones = b('D', e('☀️'), 'Día', dice('D')) + b('N', e('🌙'), 'Noche', dice('N')) + b('C2', pol('C2'), '', dice('C2')) + b('C4', pol('C4'), '', dice('C4')) + b('L', e('🛌'), 'Descanso', dice('L'));
    const x = T.CODIGOS[pincel];
    poner(el, `<div class="tarjeta pincel"><div class="pincel__l" role="group" aria-label="Qué poner">${botones}${b('borrar', e('🧽'), 'Borrar', 'Borrar: deja la casilla vacía')}</div>
      <p class="nota pincel__q" aria-live="polite">${x ? `Tocando para asignar: <b>${esc(x.nombre)}${x.inicia ? ` (${doce(x.inicia)}–${doce(x.termina)})` : ''}</b>` : pincel === 'borrar' ? 'Tocando para <b>borrar</b> la casilla' : 'Escoja un turno y toque las casillas'}</p></div>
      ${faltaH.length ? `<div class="alerta">Para usar ${faltaH.map((c) => c === 'C1' ? 'los celadores' : T.CODIGOS[c].nombre).join(', ')} falta crear ${faltaH.length > 1 ? 'los turnos' : 'el turno'} de 12 horas. <button type="button" class="enlace" data-crear-doce="${faltaH}">Crear ahora</button></div>` : ''}`);
  };

  // Columnas del resumen del mes: [clave, título, explicación]
  // La última solo sale si alguien tiene de esas en el mes (ya no se ponen, pero lo guardado se sigue leyendo)
  const COLS_R = [['D', 'D', 'Turnos de día'], ['N', 'N', 'Turnos de noche'], ['C', '👮', 'Turnos de celador'], ['turnos', 'Turnos', 'Total de turnos trabajados'], ['L', 'L', 'Descansos'], ['nov', 'V·P·F', 'Vacaciones, permisos y faltas']];
  const esTotal = (i) => COLS_R[i][0] === 'turnos';
  let cuadroH = { clave: '', vista: '', celdas: new Map() };
  const pintarSemana = () => {
    armarSemana();
    const s = semana, l = elLunes(), dom = masDias(l, 6), esMes = modoH === 'mes', esQ = modoH === 'quincena', largo = esMes || esQ, dias = diasVista(), hoy = hoyStr(), mes = mesVisible();
    const corto = (d, m) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, day: 'numeric', ...(m ? { month: 'short' } : {}) });
    const tit = esMes ? nombreMes(mes) : esQ ? `${Number(dias[0].slice(8))} al ${Number(dias.at(-1).slice(8))} de ${nombreMes(mes)}` : `${corto(l, l.slice(5, 7) !== dom.slice(5, 7))} al ${corto(dom, true)}`;
    if ($('#sem-t').textContent !== tit) $('#sem-t').textContent = tit;
    $('#sem-ant').setAttribute('aria-label', esMes ? 'Mes anterior' : esQ ? 'Quincena anterior' : 'Semana anterior'); $('#sem-sig').setAttribute('aria-label', esMes ? 'Mes siguiente' : esQ ? 'Quincena siguiente' : 'Semana siguiente');
    $('#sem-modo').hidden = !jefe; $$('#sem-modo [data-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === modoH)));
    if (document.activeElement !== $('#sem-mes')) $('#sem-mes').value = mes;
    $('#sem-acc').hidden = !jefe || !s; $$('#sem-acc [data-solo-semana]').forEach((b) => { b.hidden = largo; }); $$('#sem-acc [data-no-mes]').forEach((b) => { b.hidden = esMes; });
    pintarPaleta(); if (jefe) repSigue();
    if (!s) { ['#sem-hoy', '#sem-resumen'].forEach((x) => poner($(x), '')); cuadroH.clave = ''; return poner($('#sem-cuadro'), `<p class="vacio">${esc(errSem) || 'Cargando…'}</p>`); }
    const nom = (id) => s.personas.find((p) => p.id === id)?.nombre || 'otra persona';
    const cuenta = (a) => a.dia < hoy || s.personas.find((p) => p.id === a.persona)?.activa !== false; // lo futuro de quien ya no trabaja no cubre
    const idx = T.indice(s.agenda), av = jefe ? T.avisos(s.agenda, dias, nom, cuenta) : new Map();
    // Las cuentas son de lo que se ve: la quincena o, en Semana y Mes, el mes
    const diasR = esQ ? dias : T.diasDe(mes), cuentasDe = esQ ? tit : nombreMes(mes), listo = jefe && mesListo();
    const filas = [...s.personas.filter((p) => p.empleado), ...s.personas.filter((p) => !p.empleado)];
    const hayNov = listo && filas.some((p) => T.resumen(idx, p.id, diasR).novedades), COLS = hayNov ? COLS_R : COLS_R.slice(0, -1);
    const res = new Map(jefe ? filas.map((p) => {
      if (!listo) return [p.id, COLS.map(() => '…')];
      const r = T.resumen(idx, p.id, diasR);
      return [p.id, COLS.map(([k]) => k === 'nov' ? `${r.V}·${r.P}·${r.F}${r.I ? ` +${r.I} inc.` : ''}` : String(r[k]))];
    }) : []);

    // Cada casilla: [clase, contenido]. Al cambiar algo solo se toca la que cambió
    const celdas = new Map();
    for (const p of filas) {
      for (const d of dias) {
        const k = T.clave(p.id, d), a = idx.get(k), c = T.codigo(a), w = av.get(k) || [];
        const pag = yaPagado(p.id, d), dice = `${p.nombre}, ${fechaLarga(d)}: ${T.todos(a).map(diceDe).join(' y ') || diceDe()}${a?.nota ? `. ${a.nota}` : ''}${w.length ? `. Aviso: ${w.join('. ')}` : ''}${pag ? '. Ya pagado en Nómina: no se cambia' : ''}`;
        const ve = a?.otro ? `<span class="par">${T.todos(a).map((x) => `<span>${T.codigo(x) === 'X' ? esc(x.horario.slice(0, 3)) : letraDe(T.codigo(x))}</span>`).join('')}</span>` : c === 'X' ? `<span class="cor">${esc(a.horario.slice(0, 3))}</span><span class="lar">${esc(largo ? a.horario.slice(0, 3) : a.horario)}</span>`
          : POL[c] ? pol(c) : c ? `<span class="cor">${letraDe(c)}</span><span class="lar">${largo ? letraDe(c) : esc(c === 'F' ? 'Falta' : T.CODIGOS[c].nombre)}</span>` : '';
        celdas.set(k, [`${c ? 'c-' + c : ''}${w.length ? ' av' : ''}${pag ? ' pag' : ''}${d === hoy ? ' hoy' : ''}`, jefe && (p.activa || a)
          ? `<button type="button" data-celda="${esc(k)}" aria-label="${esc(dice)}" title="${esc(dice)}">${ve}${w.length ? '<i aria-hidden="true">!</i>' : ''}${pag ? '<s aria-hidden="true">🔒</s>' : ''}</button>` : `<div title="${esc(dice)}">${ve}</div>`]);
      }
      if (jefe) res.get(p.id).forEach((v, i) => celdas.set(`${p.id}|r${i}`, [esTotal(i) ? 'rs rs--t' : 'rs', v]));
    }
    if (jefe) for (const d of dias) {
      const f = T.faltan(s.agenda, d, cuenta), que = f.length ? 'Falta ' + f.map((c) => T.CODIGOS[c].nombre).join(', ') : textoCompleto(d), van = `${T.puestosDe(d).length - f.length}/${T.puestosDe(d).length}`, sob = T.sobran(s.agenda, d, cuenta), dos = sob.map(diceSobra).join('. ');
      celdas.set(`e|${d}`, [f.length || dos ? 'falta' : 'bien', `<button type="button" data-dia="${d}" aria-label="${esc(`${fechaLarga(d)}: ${dos ? `${dos}. ` : ''}${dos && !f.length ? 'Solo va una persona' : que}`)}" title="${esc(dos || que)}">${dos ? (largo ? 'Dos' : 'Dos juntos') : !f.length ? 'OK' : `<span class="cor">${van}</span><span class="lar">${largo ? van : f.map((c) => POL[c] ? pol(c) : `<span>${T.CODIGOS[c].nombre}</span>`).join('')}</span>`}</button>`]);
    }
    const clave = JSON.stringify([jefe, modoH, dias[0], hoy, hayNov, filas.map((p) => [p.id, p.nombre, p.activa, p.empleado, p.celador, fijoDe(p.id) && nombreFijo(fijoDe(p.id))])]), caja = $('#sem-cuadro');
    if (cuadroH.clave === clave) {
      const foco = document.activeElement?.dataset?.celda;
      $$('td[data-k]', caja).forEach((x) => {
        const n = celdas.get(x.dataset.k), v = cuadroH.celdas.get(x.dataset.k);
        if (n[0] !== v[0]) x.className = n[0];
        if (n[1] !== v[1]) x.innerHTML = n[1];
      });
      if (foco && document.activeElement?.dataset?.celda !== foco) $(`[data-celda="${foco}"]`, caja)?.focus({ preventScroll: true });
    } else {
      const td = (k) => `<td data-k="${esc(k)}" class="${celdas.get(k)[0]}">${celdas.get(k)[1]}</td>`;
      const doble = (p) => (p.empleado && p.celador ? '<small>y celador</small>' : '') + (jefe && p.activa && fijoDe(p.id) ? `<small class="fijo">📌 ${esc(nombreFijo(fijoDe(p.id)))}</small>` : ''); // tiene los dos puestos: recibe D, N, C1 y C2
      const fila = (p) => `<tr${p.id === yo.id ? ' class="yo"' : ''}><th scope="row" title="${esc(p.nombre)}">${jefe && p.activa ? `<button type="button" data-persona="${esc(p.id)}" aria-label="Agendar varios días a ${esc(p.nombre)}">${esc(conEmoji(p))}${doble(p)}</button>` : esc(conEmoji(p))}</th>${dias.map((d) => td(T.clave(p.id, d))).join('')}${jefe ? COLS.map((_, i) => td(`${p.id}|r${i}`)).join('') : ''}</tr>`;
      const dondeIba = cuadroH.vista === modoH + dias[0] ? $('.hs-rueda', caja)?.scrollLeft : null;
      escrito.delete(caja);
      caja.innerHTML = !filas.length ? '<p class="vacio">No hay empleados ni celadores para agendar.</p>' : `<div class="tarjeta hs-caja"><div class="hs-rueda"><table class="hs hs--${modoH}${jefe ? ' hs--jefe' : ''}" style="--n:${dias.length}"><thead><tr><th class="hs__v"></th>${dias.map((d) => `<th scope="col" class="${d === hoy ? 'hoy' : ''}${letra(d) === 6 ? ' dom' : ''}">${LET[letra(d)]}<br>${Number(d.slice(8))}</th>`).join('')}${jefe ? COLS.map(([k, t, n]) => `<th scope="col" class="rs rs--${k}" title="${n}: ${cuentasDe}">${t}</th>`).join('') : ''}</tr></thead>
        <tbody>${filas.map(fila).join('')}</tbody>
        ${jefe ? `<tfoot><tr><th scope="row">Estado del día</th>${dias.map((d) => td(`e|${d}`)).join('')}${COLS.map(() => '<td class="rs"></td>').join('')}</tr></tfoot>` : ''}</table></div></div>`;
      const rueda = $('.hs-rueda', caja), h = rueda && $('thead .hoy', rueda);
      if (rueda) rueda.scrollLeft = dondeIba ?? (largo && h ? Math.max(0, h.offsetLeft - 160) : 0); // en el mes, abre donde está hoy
    }
    cuadroH = { clave, celdas, vista: modoH + dias[0] };

    // Los avisos también van escritos: en el celular no hay cómo pasar el cursor
    const lav = [...av].flatMap(([k, ts]) => { const [id, d] = k.split('|'); return ts.map((t) => [d, `${nom(id)}: ${t}`]); }).sort((x, y) => x[0].localeCompare(y[0]));
    const usados = new Set(s.agenda.filter((a) => dias.includes(a.dia)).map(T.codigo));
    const otros = usados.has('X') ? s.horarios.filter((h) => !['D', 'N', 'C1'].some((c) => T.horarioDe(s.horarios, c)?.id === h.id)) : [];
    const leyenda = (jefe ? '' : ['D', 'N', 'C1', 'C2', 'C3', 'C4', 'L', 'V', 'P', 'F'].filter((c) => usados.has(c)).map((c) => `<span><i class="c-${c}">${letraDe(c)}</i>${T.CODIGOS[c].nombre}${T.CODIGOS[c].inicia ? ` · ${textoHoras(T.CODIGOS[c])}` : ''}</span>`).join(''))
      + otros.map((h) => `<span><i class="c-X">${esc(h.nombre.slice(0, 3))}</i>${esc(h.nombre)} · ${textoHoras(h)}</span>`).join('');
    poner($('#sem-resumen'), (lav.length ? `<details class="alerta hor-av"${$('#sem-resumen .hor-av')?.open ? ' open' : ''}><summary>${plural(lav.length, 'aviso', 'avisos')} del horario</summary>${lav.slice(0, 30).map(([d, t]) => `<p>${esc(fechaLarga(d))} · ${esc(t)}</p>`).join('')}${lav.length > 30 ? `<p>Y ${lav.length - 30} más.</p>` : ''}</details>` : '')
      + (leyenda ? `<div class="ley">${leyenda}</div>` : '')
      + (jefe && !s.horarios.length ? '<div class="tarjeta"><div class="paso"><b>Primero, los turnos de las 24 horas</b></div><p class="nota nota--0">Para usar la paleta, cree los de 12 horas: Día y Noche. Después puede cambiarlos en Editar turnos.</p><div class="sem-acc sem-acc--2"><button type="button" class="btn btn--pet" data-preparar="2">2 turnos de 12 horas</button><button type="button" class="btn btn--claro" data-preparar="3">3 turnos de 8 horas</button></div></div>' : '')
      + (jefe && filas.length ? `<div class="res-movil"><h2 class="t-sec">Resumen ${esQ ? 'del' : 'de'} ${cuentasDe}</h2><div class="tarjeta hs-caja"><table class="res"><thead><tr><th></th>${COLS.map(([, t, n]) => `<th scope="col" title="${n}">${t}</th>`).join('')}</tr></thead><tbody>${filas.map((p) => `<tr><th scope="row">${esc(conEmoji(p))}</th>${res.get(p.id).map((v, i) => `<td${esTotal(i) ? ' class="rs--t"' : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
        <p class="nota nota--0">Un día queda en OK con 1 persona de día y 2 de noche: una en el parqueadero y otra en la bomba. Los sábados, domingos, festivos, 24 y 31 de diciembre va también una de día en la bomba (☀️). En cada puesto va una sola persona a la vez, sea empleado o celador: si hay dos, el día sale en rojo con «Dos». Toque el Estado del día para llenar o cambiar los puestos. Las cuentas son ${esQ ? 'del' : 'de'} ${cuentasDe}; cada turno suma completo en el día en que empieza, y quien hace dos turnos el mismo día suma 2. 👮 ⛽ es el celador de la bomba (Servi 10).${usados.has('C1') || usados.has('C3') ? ' 👮 P es un celador en el parqueadero: ya no se pone, solo sale en los días que lo tenían.' : ''}${usados.has('X') ? ' Los turnos de otra duración también suman en Turnos.' : ''}</p>` : '')
      + (jefe && !s.personas.some((p) => p.celador) ? '<p class="nota nota--0">Para agendar celadores, créelos en <a href="usuarios.html">Usuarios</a> con el puesto Celador.</p>' : ''));

    // Jefe: quién está disponible hoy. Los demás: su semana, día por día
    const gente = jefe && !esMes && dias.includes(hoy) ? s.personas.filter((p) => p.activa) : [], mia = jefe ? [] : dias.flatMap((d) => T.todos(idx.get(T.clave(yo.id, d))).map((a) => [d, a]));
    poner($('#sem-hoy'), gente.length ? `<h2 class="t-sec">Disponibles hoy</h2><div class="disp">${gente.map((p) => {
      const a = idx.get(T.clave(p.id, hoy)), fuera = a && (a.tipo !== 'turno' || a.falto);
      return `<button type="button" class="${fuera ? 'fuera' : ''}" data-persona="${esc(p.id)}"><b>${esc(conEmoji(p))}</b><small>${esc(!a ? 'Disponible' : a.falto ? 'No vino' : a.tipo === 'turno' ? T.todos(a).map((x) => T.CODIGOS[T.codigo(x)]?.nombre || x.horario).join(' y ') : TIPOS[a.tipo])}</small></button>`;
    }).join('')}</div>` : mia.length ? `<h2 class="t-sec">Su horario</h2><div class="tarjeta lista">${mia.map(([d, a]) => { const c = T.codigo(a); return `<div class="fila"><div class="fila__d"><b>${fechaLarga(d)}</b><small>${a.tipo === 'turno' ? textoHoras(a) : 'No trabaja'}${a.nota ? ` · ${esc(a.nota)}` : ''}</small></div><div class="fila__v"><span class="cod c-${c}">${c === 'X' ? esc(a.horario) : c === 'I' ? 'Incapacidad' : `${POL[c] ? pol(c) + ' ' : ''}${T.CODIGOS[c].nombre}`}</span></div></div>`; }).join('')}</div>` : '');
  };

  // Excel del mes que se ve: se arma aquí con lo ya cargado, sin guardar nada en el servidor
  const excelHorario = async (b) => {
    if (b.disabled) return; b.disabled = true;
    try {
      await cola;
      if (!mesListo()) await cargarSemana(true);
      armarSemana(); if (!semana || !mesListo()) throw new Error('network');
      const mes = mesVisible(), dias = T.diasDe(mes), idx = T.indice(semana.agenda), hoy = hoyStr();
      const gente = [...new Map([...T.semanasDe(dias).flatMap((l) => sems[l].personas), ...semana.personas].map((p) => [p.id, p])).values()]
        .filter((p) => p.activa || dias.some((d) => idx.get(T.clave(p.id, d)))).sort((x, y) => (y.empleado - x.empleado) || x.nombre.localeCompare(y.nombre));
      const cuenta = (a) => a.dia < hoy || gente.find((p) => p.id === a.persona)?.activa !== false;
      const qui = modoH === 'quincena' ? quiH.q : 0;
      bajarExcel(window.ParqExcelTurnos.hojas({ mes, qui, titulo: `Parqueadero · Turnos de ${nombreMes(mes)}`, agenda: semana.agenda, cuenta,
        gente: gente.map((p) => ({ id: p.id, nombre: p.nombre, fijo: p.activa && fijoDe(p.id) ? nombreFijo(fijoDe(p.id)) : '' })) }), `Turnos parqueadero ${qui ? `${qui === 1 ? '1 al 15' : `16 al ${dias.length}`} ` : ''}${nombreMes(mes).replace(' de ', ' ')}.xlsx`);
    } catch (e) { avisar(textoLectura(e), 'mal'); } finally { b.disabled = false; }
  };
  /* ---------- Reporte quincenal para Nómina ----------
     Se pide solo al abrirlo (y al cambiar el horario si está abierto): el repaso de cada minuto no lo toca.
     Lo que cuenta es lo que diga el servidor (parq_quincena, archivo 62): aquí solo se muestra. */
  let rep = null, repDatos = null, repError = '', turnoRep = 0, tRep = 0; // rep: { mes: 'AAAA-MM', q: 1 | 2 }
  // El reporte sigue a la quincena que se ve en el horario; en él se puede escoger otra, hasta que se cambie de fecha arriba
  let repDe = '';
  const repSigue = () => {
    const v = modoH === 'quincena' ? quiH : modoH === 'mes' ? { mes: mesH, q: 1 } : qDe(masDias(elLunes(), 3)), k = v.mes + v.q;
    if (k === repDe) return;
    repDe = k; rep = { ...v }; repDatos = null; if ($('#sem-quincena').open) cargarRep();
  };
  const repArgs = () => { const [a, m] = rep.mes.split('-').map(Number); return { p_anio: a, p_mes: m, p_quincena: rep.q }; };
  const repTitulo = (r = repDatos) => `${Number(r.desde.slice(8))} al ${Number(r.hasta.slice(8))} de ${nombreMes(r.desde.slice(0, 7))}`;
  const repCambio = () => { if (!$('#sem-quincena')?.open) return; clearTimeout(tRep); tRep = setTimeout(async () => { await cola; cargarRep(); }, 1200); };
  const irRep = (n) => { rep = n; repDatos = null; cargarRep(); };
  const cargarRep = async () => {
    const mio = ++turnoRep; repError = ''; pintarRep();
    try { const [r, rev] = await Promise.all([rpc('parq_quincena', repArgs()), rpc('parq_quincena_revisar', repArgs())]); if (mio !== turnoRep) return false; repDatos = { ...r, revisar: rev }; }
    catch (e) { if (mio !== turnoRep) return false; repDatos = null; repError = textoLectura(e); }
    pintarRep(); return !repError;
  };
  const repCuentas = () => {
    const con = repDatos.filas.filter((x) => x.turnos || x.f || x.otros || x.cambio), suman = con.filter((x) => x.vinculo === 'ok');
    return { con, sin: repDatos.filas.length - con.length, turnos: repDatos.filas.reduce((t, x) => t + x.turnos, 0), plata: suman.reduce((t, x) => t + (x.total || 0), 0), porPagar: suman.filter((x) => x.turnos), fuera: con.filter((x) => x.vinculo !== 'ok' && x.turnos) };
  };
  const VINCULO = { sin_ficha: 'Sin ficha en Nómina: revise la cédula en Usuarios', otra_modalidad: 'No está Por turno: cámbielo en Usuarios' };
  const pintarRep = () => {
    const c = $('#rep-cuerpo'), r = repDatos, e = r?.reporte;
    const arriba = `<div class="rep__q"><input type="month" id="rep-mes" class="campo" value="${rep.mes}" aria-label="Mes del reporte"><div class="seg" role="group" aria-label="Quincena">${[1, 2].map((n) => `<button type="button" data-rep="q${n}" aria-pressed="${rep.q === n}">${n === 1 ? '1 al 15' : `16 al ${T.diasDe(rep.mes).length}`}</button>`).join('')}</div></div>`;
    if (!r) return poner(c, arriba + `<p class="vacio">${esc(repError) || 'Cargando…'}</p>`);
    const k = repCuentas(), pagados = k.con.filter((x) => x.pagado).length, cambio = e && r.filas.some((x) => x.cambio), pagado = e?.estado === 'pagado';
    const est = !e ? '<span class="badge badge--co">Sin enviar</span>' : pagado ? '<span class="badge badge--ok">Pagado en Nómina</span>'
      : `<span class="badge">Enviado a Nómina</span><small>${esc(cuando(e.enviado_en))}${e.enviado_por ? ` · ${esc(e.enviado_por)}` : ''}${pagados ? ` · ${pagados} de ${k.porPagar.length} ya pagados` : ''}</small>`;
    const fila = (x) => {
      const av = [x.turnos && VINCULO[x.vinculo], x.otros && `${plural(x.otros, 'día', 'días')} de otro turno o incapacidad: no suman`, x.cambio && e && 'Cambió después de enviar'].filter(Boolean);
      return `<tr><th scope="row">${esc(x.nombre)}${x.pagado ? ' 🔒' : ''}${av.map((t) => `<small class="rep__av">${esc(t)}</small>`).join('')}</th><td>${x.d}</td><td>${x.n}</td><td>${x.c1}</td><td>${x.c2}</td><td>${x.f || '–'}</td><td class="rs--t">${x.turnos}</td><td class="rep__v">${x.valor == null ? '–' : `<b>${plata(x.total)}</b><small>× ${plata(x.valor)}</small>`}</td></tr>`;
    };
    // Quien estaba en el horario y no abrió ni entró al turno: si otro lo cubrió, se le pasa
    const rv = pagado ? [] : r.revisar || [];
    const noVino = !rv.length ? '' : `<div class="alerta rep-rv"><p><b>El horario no coincide con quién trabajó.</b> Corríjalo antes de enviar: se paga lo que diga el horario.</p>${rv.map((x) => `<p>${esc(fechaLarga(x.dia))}, ${esc(x.horario.toLowerCase())}: estaba ${esc(x.nombre)} y no abrió turno.${x.cubrieron.length ? x.cubrieron.map((q) => ` <button type="button" class="btn btn--claro btn--chico" data-cubrio="${esc([x.persona, x.dia, x.orden, q.persona].join('|'))}">Lo cubrió ${esc(q.nombre)}</button>`).join('') : ' Nadie más figura en ese turno.'}</p>`).join('')}</div>`;
    poner(c, `${arriba}<p class="rep__e">${est}</p>${noVino}
      ${cambio && !pagado ? '<div class="alerta">El horario cambió después de enviar el reporte. Actualícelo para que Nómina pague lo correcto.</div>' : ''}
      ${k.con.length ? `<div class="hs-rueda"><table class="res rep__t"><thead><tr><th></th><th scope="col" title="Día">D</th><th scope="col" title="Noche">N</th><th scope="col" title="Celador parqueadero">C1</th><th scope="col" title="Celador bomba">C2</th><th scope="col" title="Faltas: no se pagan">F</th><th scope="col">Turnos</th><th scope="col">Total</th></tr></thead>
        <tbody>${k.con.map(fila).join('')}</tbody><tfoot><tr><th scope="row">Total</th><td colspan="5"></td><td class="rs--t">${k.turnos}</td><td class="rep__v"><b>${plata(k.plata)}</b></td></tr></tfoot></table></div>` : '<p class="vacio">Esa quincena no tiene turnos en el horario.</p>'}
      <p class="nota nota--0">D y N: parqueadero. C1 y C2: celador. Cada turno vale 1 y cuenta completo en el día en que empieza.${k.sin ? ` ${plural(k.sin, 'persona', 'personas')} sin turnos.` : ''}${k.fuera.length ? ' El total solo suma a quienes están Por turno.' : ''}</p>
      ${pagado ? '<div class="alerta alerta--info">🔒 Esta quincena ya se pagó: es solo para consultar y esos días del horario no se cambian.</div>' : ''}
      ${k.con.length ? `<div class="sem-acc sem-acc--2">${pagado ? '' : `<button type="button" class="btn btn--pet" data-rep="enviar"${k.turnos ? '' : ' disabled'}>${e ? 'Actualizar reporte enviado' : 'Enviar quincena a Nómina'}</button>`}<button type="button" class="btn btn--claro" data-rep="excel">Excel quincenal</button></div>` : ''}`);
  };
  const enviarRep = async (b) => {
    if (b.disabled) return; b.disabled = true;
    await cola; const listo = await cargarRep(); if (!listo) return; // lo último que haya en el horario
    const k = repCuentas(), e = repDatos.reporte, args = repArgs(); if (!k.turnos || e?.estado === 'pagado') return;
    abrir(`<h2 id="dlg-t">${e ? '¿Actualizar el reporte enviado?' : '¿Enviar la quincena a Nómina?'}</h2><p>Del ${esc(repTitulo())}</p>
      ${linea('Empleados por turno', num(k.porPagar.length))}${linea('Turnos', num(k.porPagar.reduce((t, x) => t + x.turnos, 0)))}${linea('Total estimado', plata(k.plata))}
      ${repDatos.revisar?.length ? `<div class="alerta alerta--mal">Hay ${plural(repDatos.revisar.length, 'turno', 'turnos')} en que el horario no coincide con quién trabajó. Revíselos antes de enviar.</div>` : ''}
      ${k.fuera.length ? `<div class="alerta">Estos tienen turnos pero no se pagan por turno: ${esc(k.fuera.map((x) => x.nombre).join(', '))}.</div>` : ''}
      ${repDatos.hasta > hoyStr() ? `<div class="alerta">La quincena todavía no termina: también cuentan los turnos ya puestos hasta el ${Number(repDatos.hasta.slice(8))}. Si algo cambia, actualice el reporte.</div>` : ''}
      ${e ? '<p>Reemplaza lo que se había enviado. A quien ya se le pagó no se le cambia nada.</p>' : ''}${pie(e ? 'Actualizar' : 'Enviar')}`, async () => {
      try { repDatos = await rpc('parq_enviar_quincena', { ...args, p_turnos: k.turnos }); }
      catch (err) { if (/VALORES_CAMBIARON|REPORTE_PAGADO/.test(err?.message)) cargarRep(); throw err; }
      pintarRep(); avisar(e ? 'Reporte actualizado en Nómina.' : 'Quincena enviada a Nómina.', 'ok');
    }, true);
  };
  const bajarExcel = (hojas, nombre) => {
    const url = URL.createObjectURL(new Blob([ParqExcel.libro(hojas)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    avisar('Excel descargado.', 'ok');
  };
  const excelRep = () => {
    const k = repCuentas(), n = (t, ancho = 8) => ({ t, tipo: 'num', ancho }), pl = (t) => ({ t, tipo: 'plata', ancho: 14 }), e = repDatos.reporte;
    const estado = !e ? 'Sin enviar' : e.estado === 'pagado' ? 'Pagado en Nómina' : 'Enviado a Nómina';
    bajarExcel([
      { nombre: 'Quincena', titulo: `Turnos del ${repTitulo()} · ${estado}`, columnas: [{ t: 'Nombre', ancho: 28 }, n('D'), n('N'), n('C1'), n('C2'), n('Parqueadero', 12), n('Celador', 10), n('Total turnos', 13), n('Faltas'), n('Descansos', 11), n('Vacaciones', 11), n('Permisos', 10), pl('Valor turno'), pl('Total'), { t: 'Observación', ancho: 44 }],
        filas: [...k.con.map((x) => [x.nombre, x.d, x.n, x.c1, x.c2, x.d + x.n, x.c1 + x.c2, x.turnos, x.f, x.l, x.v, x.p, x.valor, x.total, [x.pagado && 'Pagado', x.turnos && VINCULO[x.vinculo], x.otros && `${x.otros} de otro turno o incapacidad: no suman`].filter(Boolean).join('. ')]),
          ['Total', ...['d', 'n', 'c1', 'c2'].map((c) => k.con.reduce((t, x) => t + x[c], 0)), k.con.reduce((t, x) => t + x.d + x.n, 0), k.con.reduce((t, x) => t + x.c1 + x.c2, 0), k.turnos, k.con.reduce((t, x) => t + x.f, 0), '', '', '', '', k.plata, '']] },
      { nombre: 'Detalle', filtro: true, columnas: [{ t: 'Nombre', ancho: 28 }, { t: 'Fecha', tipo: 'fecha', ancho: 12 }, { t: 'Código', ancho: 9 }, { t: 'Qué es', ancho: 24 }, { t: 'Puesto', ancho: 14 }, n('Cuenta')],
        filas: k.con.flatMap((x) => x.lista.map((y) => [x.nombre, y.fecha, y.codigo === 'X' ? 'Otro' : y.codigo, T.CODIGOS[y.codigo]?.nombre || 'Turno de otra duración', { parqueadero: 'Parqueadero', celador: 'Celador' }[y.tipo] || 'No se paga', y.tipo === 'no_pagable' ? 0 : 1])) },
    ], `Quincena ${repTitulo().replace(/ de /g, ' ')}.xlsx`);
  };
  const tocarRep = (b) => { const x = b.dataset.rep; if (x === 'enviar') enviarRep(b); else if (x === 'excel') excelRep(); else if (rep.q !== Number(x[1])) irRep({ ...rep, q: Number(x[1]) }); };

  // Los turnos de 12 horas que le faltan a la paleta, con la función de siempre
  const crearDoce = async (b) => {
    if (b.disabled) return; b.disabled = true;
    try {
      for (const c of b.dataset.crearDoce.split(',')) {
        const x = T.CODIGOS[c], n = c === 'C1' ? 'Celador' : x.nombre;
        await rpc('parq_guardar_horario', { p_id: crypto.randomUUID(), p_nombre: ultSem.horarios.some((h) => h.nombre === n) ? n + ' 12 h' : n, p_inicia: x.inicia, p_termina: x.termina });
      }
      avisar('Listo: ya puede usar la paleta.', 'ok');
    } catch (e) { avisar(textoError(e), 'mal'); b.disabled = false; }
    await cargarSemana();
  };

  /* Varios días de una vez, al tocar el nombre: turno o descanso */
  const ventanaRango = (id) => {
    const gente = semana?.personas?.filter((p) => p.activa) || [];
    if (!gente.length) return avisar('No hay empleados ni celadores para agendar.', 'mal');
    const LET = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    const { f } = abrir(`<h2 id="dlg-t">Agendar varios días</h2>
      <label for="v-quien">Persona</label><select id="v-quien" class="campo">${gente.map((p) => `<option value="${esc(p.id)}"${p.id === id ? ' selected' : ''}>${esc(conEmoji(p))}</option>`).join('')}</select>
      <label for="v-que">Qué poner</label><select id="v-que" class="campo"><option value="-">Elija…</option><option value="libre">Descanso</option>${semana.horarios.map((h) => `<option value="${esc(h.id)}">${esc(h.nombre)} · ${doce(h.inicia)} a ${doce(h.termina)}</option>`).join('')}<option value="">Quitar lo que tenga</option></select>
      <div class="dos"><div><label for="v-desde">Desde</label><input id="v-desde" class="campo" type="date" value="${diasVista()[0]}"></div><div><label for="v-hasta">Hasta</label><input id="v-hasta" class="campo" type="date" value="${diasVista().at(-1)}"></div></div>
      <div class="dias7" role="group" aria-label="Días de la semana">${LET.map((t, i) => `<button type="button" data-d7="${i}" aria-pressed="true">${t}</button>`).join('')}</div>
      <label for="v-nota">Nota <small class="opc">(opcional)</small></label><input id="v-nota" class="campo" autocomplete="off" maxlength="80">
      <div id="v-aviso" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const p = gente.find((x) => x.id === $('#v-quien').value), q = $('#v-que').value, ds = lista();
      if (!p) throw new Error('FALTA_PERSONA');
      if (q === '-') throw new Error('FALTA_HORARIO');
      if (!ds.length || ds.length > 62) throw new Error('RANGO_NO_VALIDO');
      const nota = $('#v-nota').value, como = p.empleado ? 'empleado' : 'celador';
      const h = semana.horarios.find((x) => x.id === q);
      if (h) { // puede abarcar semanas que no están en pantalla
        const sems = await Promise.all([...new Set(ds.map(lunesDe))].map((x) => rpc('parq_semana', { p_dia: x })));
        const ag = sems.flatMap((s) => s.agenda);
        dobles = new Set(ag.filter((a) => a.persona === p.id && a.orden === 2).map((a) => a.dia));
        // El celador va a la bomba. Si ya hay alguien en ese puesto, no se guarda
        const mal = [];
        for (const d of ds) {
          const x = (puesto) => ({ persona: p.id, dia: d, tipo: 'turno', como, puesto, inicia: h.inicia, termina: h.termina });
          const l = como === 'celador' ? ['bomba'] : [null], libre = l.find((y) => !yaHay(x(y), ag).length);
          if (libre === undefined) mal.push(`${fechaLarga(d)}: ya hay alguien (${yaHay(x(l[0]), ag).join(' y ')}).`); else puestoEn[d] = libre;
        }
        if (mal.length) { $('#v-aviso').innerHTML = `<div class="alerta alerta--mal"><p><b>No se guardó: en cada puesto va una sola persona a la vez.</b></p>${mal.slice(0, 5).map((y) => `<p>${esc(y)}</p>`).join('')}${mal.length > 5 ? `<p>Y ${plural(mal.length - 5, 'día más', 'días más')}.</p>` : ''}</div>`; return false; }
        const av = ds.filter((d) => ausente(p.id, d, ag)).map((d) => [d, [`${p.nombre} está ${ausente(p.id, d, ag)} ese día.`]]);
        if (av.length && !visto) {
          visto = true;
          $('#v-aviso').innerHTML = cajaAvisos([...av.slice(0, 4).map(([d, l2]) => `${fechaLarga(d)}: ${l2.join(' ')}`), ...(av.length > 4 ? [`Y en ${plural(av.length - 4, 'día más', 'días más')}.`] : [])]);
          $('button[type=submit]', f).textContent = 'Guardar igual';
          return false;
        }
      }
      try { for (const d of ds) { if (h && dobles.has(d)) await segundo(p.id, d, ''); await agendar(p.id, d, q, como, nota, false, puestoEn[d] || null); } }
      finally { await cola; pintarSemana(); }
      avisar(`${p.nombre}: ${plural(ds.length, 'día guardado', 'días guardados')}.`, 'ok');
    });
    const lista = () => {
      const a = $('#v-desde').value, b = $('#v-hasta').value, r = [];
      const si = $$('[data-d7]', f).map((x) => x.getAttribute('aria-pressed') === 'true');
      if (!a || !b) return r;
      for (let d = a, i = 0; d <= b && i < 400; d = masDias(d, 1), i++) if (si[(new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7]) r.push(d);
      return r;
    };
    const puestoEn = {};
    let visto = false, dobles = new Set(); // visto: ya se le mostró la advertencia; dobles: días en que tenía dos turnos
    const ver = () => { visto = false; $('button[type=submit]', f).textContent = 'Guardar'; const n = lista().length; $('#v-aviso').innerHTML = n > 62 ? `<div class="alerta alerta--mal">${ERRORES.RANGO_NO_VALIDO}</div>` : n ? `<div class="alerta alerta--info">${plural(n, 'día', 'días')}. Reemplaza lo que ya tenga agendado en esas fechas.</div>` : ''; };
    f.addEventListener('input', ver);
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-d7]'); if (b) { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); ver(); } });
    ver();
  };

  /* Turno fijo: siempre el mismo turno y un solo descanso por semana: un fin de semana el sábado y el siguiente el domingo (R.fijoDescansa).
     El servidor llena 8 semanas y sigue solo cada noche (archivos 73 y 87) */
  const ventanaFijo = async (b) => {
    if (b.disabled) return;
    if (!semana?.horarios.length) return avisar('Primero cree los turnos en Editar turnos.', 'mal');
    b.disabled = true;
    try { await cola; await cargarFijos(); } catch (e) { return avisar(textoError(e), 'mal'); } finally { b.disabled = false; }
    const gente = semana.personas.filter((p) => p.activa), hoy = hoyStr();
    if (!gente.length) return avisar('No hay empleados ni celadores para agendar.', 'mal');
    // Los turnos que puede tener cada quien según su puesto
    const opciones = (p) => [
      ...(p.empleado ? semana.horarios.filter((h) => !/^celador/i.test(h.nombre)).map((h) => ({ h, como: 'empleado', puesto: null, t: `Parqueadero · ${h.nombre}` })) : []),
      ...(p.celador ? ['C2', 'C4', ...['C1', 'C3'].filter((c) => fijoDe(p.id) && codigoFijo(fijoDe(p.id)) === c)].map((c) => ({ h: T.horarioDe(semana.horarios, c), como: 'celador', puesto: T.CODIGOS[c].puesto, t: T.CODIGOS[c].nombre })).filter((o) => o.h) : []),
    ];
    const v = (o) => `${o.como}|${o.puesto || ''}|${o.h ? o.h.id : o.horario_id}`;
    const salen = (x, desde, n) => { const r = []; for (let d = desde; r.length < n; d = masDias(d, 1)) if (R.fijoDescansa(x, d)) r.push(d); return r; };
    const corta = (d) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'short' }).replace(/,|\.| de(?= )/g, '');
    const ya = gente.filter((p) => fijoDe(p.id));
    const { f } = abrir(`<h2 id="dlg-t">Turno fijo</h2><p>Siempre le toca el mismo turno. Descansa un día por semana: un fin de semana el sábado y el siguiente el domingo.</p>
      ${ya.length ? `<div class="lista">${ya.map((p) => `<div class="fila"><div class="fila__d"><b>📌 ${esc(conEmoji(p))}</b><small>${esc(nombreFijo(fijoDe(p.id)))} · ${fijoDe(p.id).alterna ? `próximo descanso: ${corta(salen(fijoDe(p.id), hoy > fijoDe(p.id).desde ? hoy : fijoDe(p.id).desde, 1)[0])}` : 'tiene los descansos de antes: ábralo y guárdelo otra vez'}</small></div><div class="fila__acc"><button type="button" data-f-editar="${esc(p.id)}" aria-label="Cambiar el turno fijo de ${esc(p.nombre)}">${ic('lapiz')}</button></div></div>`).join('')}</div>` : ''}
      <label for="f-quien">Persona</label><select id="f-quien" class="campo"><option value="">Elija…</option>${gente.map((p) => `<option value="${esc(p.id)}">${esc(conEmoji(p))}</option>`).join('')}</select>
      <div data-f-resto hidden><label for="f-turno">Turno</label><select id="f-turno" class="campo"></select>
        <label for="f-desde">Desde</label><input id="f-desde" class="campo" type="date" min="${hoy}" max="${masDias(hoy, 55)}" value="${arranque()}">
        <div data-f-des><label for="f-primero">¿Cómo empieza a descansar?</label><select id="f-primero" class="campo"></select></div></div>
      <div id="f-aviso" aria-live="polite"></div>${pie('Guardar')}`, async () => {
      const p = quien(), q = $('#f-turno').value, desde = $('#f-desde').value;
      if (!p) throw new Error('FALTA_PERSONA');
      if (!desde) throw new Error('FECHA_FIJO');
      if (q === '') throw new Error('FALTA_HORARIO');
      const [como, puesto, id] = q.split('|');
      if (q !== '-') { // dos fijos en el mismo puesto se juntarían casi todos los días
        const h = semana.horarios.find((y) => y.id === id), en = (o, y) => ({ ...y, tipo: 'turno', persona: o, dia: desde });
        const mio = { ...en(p.id, h), como, puesto: puesto || null };
        if (gente.some((o) => { const y = o.id !== p.id && fijoDe(o.id), hy = y && semana.horarios.find((z) => z.id === y.horario_id); return hy && T.juntos([{ ...en(o.id, hy), como: y.como, puesto: y.puesto }], mio).length; })) throw new Error('DOS_FIJOS');
      }
      await cola;
      try {
        fijos = await rpc('parq_fijo_guardar', q === '-' ? { p_persona: p.id, p_horario: null, p_como: null, p_puesto: null, p_desde: desde, p_primero: null }
          : { p_persona: p.id, p_horario: id, p_como: como, p_puesto: puesto || null, p_desde: desde, p_primero: primero() });
      } catch (e) { throw Z.sinInstalar(e) ? new Error('FALTA_87') : e; }
      sems = {}; repCambio(); await cargarSemana();
      avisar(q === '-' ? `${p.nombre} ya no tiene turno fijo.` : `${p.nombre} queda con turno fijo. Primer descanso: ${corta(salen(fijoDe(p.id), desde, 1)[0])}.`, 'ok');
    });
    const quien = () => gente.find((p) => p.id === $('#f-quien').value), primero = () => Number($('#f-primero').value);
    // Las dos maneras de empezar, con sus fechas. Si ya venía alternando, queda escogida la que sigue su orden
    const opcionesDescanso = () => {
      const desde = $('#f-desde').value, x = fijoDe($('#f-quien').value); if (!desde) return;
      const va = x && !R.fijoDescansa(x, masDias(lunesDe(desde), 5)) ? 7 : 6;
      $('#f-primero').innerHTML = [6, 7].map((n) => { const [a, c] = salen({ descansos: [n], desde }, desde, 2); return `<option value="${n}"${n === va ? ' selected' : ''}>${corta(a).replace(/^./, (y) => y.toUpperCase())}, luego ${corta(c)}</option>`; }).join('');
    };
    const ver = () => {
      const p = quien(), q = $('#f-turno').value, desde = $('#f-desde').value, [como, puesto, id] = q.split('|'), av = [];
      $('button[type=submit]', f).textContent = q === '-' ? 'Quitar turno fijo' : 'Guardar';
      $('[data-f-des]', f).hidden = q === '-' || !desde;
      if (!p || !q || !desde) { $('#f-aviso').innerHTML = ''; return; }
      if (q === '-') { $('#f-aviso').innerHTML = '<div class="alerta">Se quitan del horario los turnos y descansos fijos desde esa fecha. Lo que se cambió a mano se queda.</div>'; return; }
      const h = semana.horarios.find((x) => x.id === id), x = { descansos: [primero()], desde }, mio = (a) => T.lugar(a) === T.lugar({ como, puesto });
      // Quién más está en ese puesto a esa hora, en los días que se ven
      const otros = {};
      for (const a of semana.agenda) if (a.dia >= desde && a.persona !== p.id && !R.fijoDescansa(x, a.dia) && T.trabaja(a) && mio(a) && gente.some((x) => x.id === a.persona) && R.cruza(R.rango(a, a.dia), R.rango(h, a.dia))) otros[a.persona] = (otros[a.persona] || 0) + 1;
      for (const [o, n] of Object.entries(otros)) av.push(`${gente.find((x) => x.id === o).nombre} ya está en ese puesto ${plural(n, 'día', 'días')} de los que se ven, y solo va una persona. Después de guardar, use Asignación automática con «Volver a repartir todo».`);
      $('#f-aviso').innerHTML = `<div class="alerta alerta--info">Se llenan las próximas 8 semanas y después sigue solo. Reemplaza los turnos y descansos que ${esc(p.nombre)} ya tenga. <b>Descansaría:</b> ${salen(x, desde, 4).map(corta).join(', ')}, y así sigue. Esos días hay que poner a otra persona.</div>${cajaAvisos(av)}`;
    };
    const llenar = () => {
      const p = quien(); $('[data-f-resto]', f).hidden = !p;
      if (!p) return ver();
      const x = fijoDe(p.id), l = opciones(p), val = x ? v(x) : l.length === 1 ? v(l[0]) : '';
      $('#f-turno').innerHTML = `${val ? '' : '<option value="">Elija…</option>'}${l.map((o) => `<option value="${esc(v(o))}"${v(o) === val ? ' selected' : ''}>${esc(o.t)} · ${doce(o.h.inicia)} a ${doce(o.h.termina)}</option>`).join('')}${x ? '<option value="-">Quitar el turno fijo</option>' : ''}`;
      opcionesDescanso();
      ver();
    };
    f.addEventListener('change', (e) => { if (e.target.id === 'f-quien') return llenar(); if (e.target.id === 'f-desde') opcionesDescanso(); ver(); });
    f.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-f-editar]');
      if (ed) { $('#f-quien').value = ed.dataset.fEditar; llenar(); $('#f-turno').focus(); }
    });
  };

  /* Un día completo: los puestos de T.puestosDe. Si ese día hay alguien más, también sale, para poder quitarlo. Un puesto por renglón, todos en la misma ventana.
     Los descansos se ponen con la paleta; otros turnos, tocando el nombre. */
  const ventanaDia = (dia) => {
    const pide = T.puestosDe(dia), sinCrear = pide.filter((c) => !T.horarioDe(semana.horarios, c));
    if (sinCrear.length) return avisar(`Primero cree los turnos de 12 horas (${sinCrear.map((c) => T.CODIGOS[c].nombre).join(', ')}) con el botón Crear ahora.`, 'mal');
    const activa = (a) => semana.personas.find((p) => p.id === a.persona)?.activa !== false;
    const en = (c) => semana.agenda.filter((a) => a.dia === dia && T.trabaja(a) && (dia < hoyStr() || activa(a)) && T.codigo(a) === c).map((a) => a.persona);
    const puestos = [...pide, ...['C1', 'C3', 'C4'].filter((c) => !pide.includes(c) && en(c).length)].flatMap((c) => (en(c).length ? en(c) : ['']).map((id) => [c, id]));
    const nom = (id) => semana.personas.find((p) => p.id === id)?.nombre || 'Otra persona';
    const tiene = (id, c) => { const a = agendado(id, dia), k = T.codigo(a); if (yaPagado(id, dia)) return ' · 🔒 pagado'; return !k || k === c || doble(id, dia) ? '' : ` · ${k === 'F' ? 'No vino' : k === 'X' ? a.horario : k === 'I' ? 'Incapacidad' : T.CODIGOS[k].nombre}`; };
    const fila = ([c, ya]) => {
      const x = T.CODIGOS[c], l = semana.personas.filter((p) => p.id === ya || (p.activa && p[x.como]));
      return `<div class="fila"><div class="fila__d"><b>${POL[c] ? pol(c) + ' ' : ''}${esc(x.nombre)}</b><small>${textoHoras(x)}</small></div>
        <select class="campo" data-cupo="${c}" data-antes="${esc(ya)}" aria-label="${esc(x.nombre)}"><option value="">Nadie</option>${l.map((p) => `<option value="${esc(p.id)}"${p.id === ya ? ' selected' : ''}>${esc(p.nombre + tiene(p.id, c))}</option>`).join('')}</select></div>`;
    };
    const elegidos = () => $$('[data-cupo]', dlg);
    const actuales = (id) => semana.agenda.filter((a) => a.persona === id && a.dia === dia && T.trabaja(a)).map(T.codigo);
    const { f } = abrir(`<h2 id="dlg-t">${fechaLarga(dia)}</h2><div id="y-aviso" aria-live="polite"></div><div class="lista">${puestos.map(fila).join('')}</div>${pie('Guardar')}`, async () => {
      if (sobra().length) throw new Error('DOS_JUNTOS');
      const sel = elegidos(), cambios = sel.filter((x) => x.value !== x.dataset.antes);
      // Cómo debe quedar cada persona que entra o sale: uno o dos turnos (el mismo en dos puestos es un doble turno)
      const gente = [...new Set(cambios.flatMap((x) => [x.dataset.antes, x.value]).filter(Boolean))].map((id) => {
        const salio = cambios.filter((x) => x.dataset.antes === id).map((x) => x.dataset.cupo), suyos = actuales(id).filter((c) => c !== 'X' && !salio.includes(c));
        return { id, tenia: !!agendado(id, dia), doble: !!doble(id, dia), van: [...new Set([...suyos, ...cambios.filter((x) => x.value === id).map((x) => x.dataset.cupo)])] };
      });
      if (gente.some((g) => g.van.length > 2)) throw new Error('TRES_TURNOS');
      try {
        for (const g of gente) if (g.doble && g.van.length) await segundo(g.id, dia, '');
        for (const g of gente) if (!g.van.length && g.tenia) await agendar(g.id, dia, '', agendado(g.id, dia)?.como || 'empleado');
        for (const g of gente) {
          if (g.van[0]) { const c = T.CODIGOS[g.van[0]], a = agendado(g.id, dia); await agendar(g.id, dia, T.horarioDe(semana.horarios, g.van[0]).id, c.como, a?.tipo === 'turno' ? a.nota : '', false, c.puesto || null); }
          if (g.van[1]) await segundo(g.id, dia, g.van[1]);
        }
      } finally { await cola; pintarSemana(); }
    });
    // Cómo quedaría el día con lo escogido
    const quedaria = () => {
      const sel = elegidos(), ids = sel.map((x) => x.value).filter(Boolean), antes = sel.map((x) => x.dataset.antes);
      const queda = [...semana.antes, ...semana.agenda].filter((a) => a.dia !== dia || (!ids.includes(a.persona) && !antes.includes(a.persona)));
      for (const x of sel) if (x.value) { const c = T.CODIGOS[x.dataset.cupo]; queda.push({ persona: x.value, dia, como: c.como, puesto: c.puesto || null, tipo: 'turno', falto: false, inicia: c.inicia, termina: c.termina }); }
      return queda;
    };
    const sobra = () => T.sobran(quedaria(), dia, cuentaT);
    const ver = () => {
      const sel = elegidos(), ids = sel.map((x) => x.value).filter(Boolean), queda = quedaria(), sob = sobra();
      const misma = T.tramo(T.CODIGOS.N)[0], noche = sel.filter((x) => x.value && T.tramo(T.CODIGOS[x.dataset.cupo])[0] === misma).map((x) => x.value);
      const faltan = T.faltan(queda, dia, (a) => a.dia < hoyStr() || activa(a));
      const rep = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
      const av = sel.filter((x) => x.value && x.value !== x.dataset.antes && ausente(x.value, dia)).map((x) => `${nom(x.value)} está ${ausente(x.value, dia)} ese día.`);
      rep.forEach((id) => av.push(`${nom(id)} hace dos turnos ese día: cuentan 2.${noche.filter((x) => x === id).length !== 1 ? ' Son a la misma hora.' : ' Son 24 horas seguidas.'}`));
      $('#y-aviso').innerHTML = (sob.length ? `<div class="alerta alerta--mal">${sob.map((x) => `<p>${esc(diceSobra(x))}. Solo va una persona: ponga «Nadie» en uno de los dos.</p>`).join('')}</div>` : faltan.length ? `<div class="alerta"><b>${pide.length - faltan.length} de ${pide.length}.</b> Falta: ${faltan.map((c) => T.CODIGOS[c].nombre).join(', ')}.</div>` : `<div class="alerta alerta--ok"><b>${textoCompleto(dia)}.</b></div>`) + cajaAvisos(av);
      $('button[type=submit]', f).textContent = av.length ? 'Guardar igual' : 'Guardar';
    };
    f.addEventListener('change', ver); ver();
  };

  /* Asignación automática: propone la semana, el jefe la revisa o la cambia, y solo entonces se guarda */
  const ahoraMin = () => Math.floor((Date.now() - 5 * 36e5) / 6e4); // minutos seguidos, hora de Colombia
  const rpc74 = async (n, d) => { try { return await rpc(n, d); } catch (e) { throw Z.sinInstalar(e) ? new Error('FALTA_74') : e; } };
  const ventanaAuto = async (b) => {
    if (b.disabled) return;
    if (!semana?.horarios.length) return avisar('Primero cree los turnos en Editar turnos.', 'mal');
    const dias = diasVista(), esQ = modoH === 'quincena', hoy = hoyStr(), ls = []; // las semanas de esos días, 4 antes y 1 después
    if (dias.at(-1) < hoy) return avisar(`Esa ${esQ ? 'quincena' : 'semana'} ya pasó.`, 'mal');
    for (let l = masDias(lunesDe(dias[0]), -28); l <= masDias(lunesDe(dias.at(-1)), 7); l = masDias(l, 7)) ls.push(l);
    ocupado(b, true); b.disabled = true;
    let leidas;
    try { await cola; if (!fijos) await cargarFijos().catch((e) => { if (e.message !== 'FALTA_73') throw e; }); leidas = await Promise.all(ls.map((l) => rpc('parq_semana', { p_dia: l }))); }
    catch (e) { return avisar(textoError(e), 'mal'); } finally { ocupado(b, false); b.disabled = false; }
    if (dias[0] !== diasVista()[0] || dias.length !== diasVista().length) return;
    const s = leidas.at(-1), completa = leidas.flatMap((x) => x.agenda), pagos = leidas.flatMap((x) => x.pagado || []), ahora = ahoraMin();
    const cerrado = (persona, dia) => pagos.some((x) => x.persona === persona && x.desde <= dia && dia <= x.hasta);
    const activas = s.personas.filter((p) => p.activa), orden = activas.sort((x, y) => (!!fijoDe(y.id) - !!fijoDe(x.id)) || (y.empleado - x.empleado) || x.nombre.localeCompare(y.nombre));
    // Lo que se puede volver a repartir: turnos y descansos de estos días que no han empezado, de quien no tiene turno fijo
    const deFijo = (a) => { const x = fijoDe(a.persona); return x && x.desde <= a.dia; };
    const suelto = (a) => dias.includes(a.dia) && a.dia >= hoy && !cerrado(a.persona, a.dia) && !deFijo(a) && activas.some((p) => p.id === a.persona)
      && (a.tipo === 'libre' || (a.tipo === 'turno' && !a.falto && R.rango(a, a.dia)[0] > ahora)) && completa.filter((x) => x.persona === a.persona && x.dia === a.dia).length === 1;
    const sueltos = completa.filter(suelto);
    let deNuevo = false, agenda = completa, plan = [], libres;
    const K = esQ ? 'parq_libres_q' : 'parq_libres', OPC = esQ ? [1, 2, 3, 4, 5, 6] : [1, 2, 3], usual = esQ ? 2 : 1;
    libres = Number(localStorage.getItem(K) ?? usual); if (!OPC.includes(libres)) libres = usual;
    const calcular = () => { agenda = deNuevo ? completa.filter((a) => !suelto(a)) : completa; plan = R.proponer({ dias, horarios: s.horarios, personas: s.personas, agenda, ahora, libres, fijos: fijos || [], cerrado, especial: T.especial }); };
    calcular();
    const hora = (h) => `${doce(h.inicia)} a ${doce(h.termina)}`, periodo = esQ ? 'la quincena' : 'la semana';
    const { f } = abrir(`<h2 id="dlg-t">Asignación automática</h2><p><b>${esQ ? 'Quincena' : 'Semana'} del ${esc($('#sem-t').textContent)}.</b> Todos rotan y quedan con los mismos turnos en el mes; quien tiene turno fijo hace el suyo y descansa un día por semana: un sábado y el siguiente fin de semana el domingo. Nadie hace 24 horas seguidas ni más de 3 noches seguidas. Nada se guarda hasta que usted lo confirme.</p>
      <label for="u-libres">Descansos de quienes rotan, si alcanza la gente</label><select id="u-libres" class="campo">${OPC.map((n) => `<option value="${n}"${n === libres ? ' selected' : ''}>${plural(n, 'día', 'días')}${esQ ? ' en la quincena' : ' en la semana'}</option>`).join('')}</select>
      ${sueltos.length ? `<label class="op op--x"><input type="checkbox" id="u-nuevo"><span><b>Volver a repartir todo</b><small>Cambia los turnos y descansos que ya están puestos. Conserva los turnos fijos.</small></span></label>` : ''}
      <div id="u-aviso" aria-live="polite"></div><div id="u-suma"></div><details class="u-uno"${esQ ? '' : ' open'}><summary>Cambiar turnos uno por uno</summary><div id="u-plan"></div></details>${pie('Guardar horario')}`, async () => {
      const van = plan.filter((e) => e.persona), des = faltaDescanso();
      if (!van.length && !des.length) throw new Error('FALTA_HORARIO');
      if (repetidos().length) { $('#u-aviso').scrollIntoView({ block: 'center' }); throw new Error('DOS_TURNOS'); }
      const items = [...van.map((e) => ({ persona: e.persona, dia: e.dia, tipo: 'turno', horario: e.horario.id, como: e.como, puesto: e.puesto || null })), ...des.map((e) => ({ persona: e.persona, dia: e.dia, tipo: 'libre', horario: null, como: e.como, puesto: null }))];
      await cola; (await rpc74('parq_agendar_varios', { p_items: items })).forEach(recibirSem); pintarSemana();
      avisar(`${plural(van.length, 'turno asignado', 'turnos asignados')} y ${plural(des.length, 'descanso', 'descansos')}.`, 'ok');
    });
    // Al volver a repartir (y siempre en la quincena) queda escrito qué hace cada quien cada día
    const faltaDescanso = () => R.descansos({ dias, personas: s.personas, agenda, plan, hoy, libres, fijos: fijos || [], todos: esQ || deNuevo, cerrado });
    const nom = (id) => s.personas.find((p) => p.id === id);
    // Alguien puesto dos veces el mismo día: no se puede guardar
    const repetidos = () => [...new Set(plan.filter((e) => e.persona && plan.some((x) => x !== e && x.dia === e.dia && x.persona === e.persona)).map((e) => `${nom(e.persona).nombre} está dos veces el ${fechaLarga(e.dia).toLowerCase()}.`))];
    const codPlan = (e) => T.codigo({ ...e.horario, tipo: 'turno', como: e.como, puesto: e.puesto });
    const pintarSuma = () => {
      const des = faltaDescanso(), faltan = plan.filter((e) => !e.persona), rep = repetidos(), mesS = (esQ ? dias[0] : dias[3]).slice(0, 7);
      const cansados = orden.filter((p) => fijoDe(p.id) && !fijoDe(p.id).alterna).map((p) => `${p.nombre} todavía tiene puestos los descansos de antes. Abra «Turno fijo» y guárdelo otra vez.`);
      const filas = orden.map((p) => {
        const t = [...agenda.filter((a) => a.persona === p.id && a.tipo === 'turno' && !a.falto).map((a) => ({ dia: a.dia, r: R.rango(a, a.dia), c: T.codigo(a) })), ...plan.filter((e) => e.persona === p.id).map((e) => ({ dia: e.dia, r: e.r, c: codPlan(e), nuevo: true }))];
        const mios = t.filter((x) => dias.includes(x.dia)), nuevos = mios.filter((x) => x.nuevo), n = (c) => mios.filter((x) => x.c === c).length, trabaja = new Set(t.map((x) => x.dia));
        if (nuevos.some((e) => t.some((x) => x !== e && x.dia !== e.dia && R.cruza([x.r[0] - R.DESCANSO, x.r[1] + R.DESCANSO], e.r)))) cansados.push(`${p.nombre} tiene dos turnos con menos de 12 horas de descanso.`);
        if (nuevos.length && !fijoDe(p.id)) {
          if (mios.length > dias.length - libres) cansados.push(`${p.nombre} queda con ${plural(dias.length - new Set(mios.map((x) => x.dia)).size, 'día de descanso', 'días de descanso')}.`);
          const deNoche = new Set(t.filter((x) => x.r[1] % 1440 <= x.r[0] % 1440).map((x) => x.dia));
          if (dias.some((d) => [0, 1, 2, 3].every((i) => deNoche.has(masDias(d, -i))))) cansados.push(`${p.nombre} hace más de 3 noches seguidas.`);
          if (dias.some((d) => [0, 1, 2, 3, 4, 5, 6].every((i) => trabaja.has(masDias(d, i))))) cansados.push(`${p.nombre} trabaja 7 días seguidos o más.`);
        }
        const L = dias.filter((d) => des.some((x) => x.persona === p.id && x.dia === d) || agenda.some((x) => x.persona === p.id && x.dia === d && x.tipo === 'libre'));
        return { p, mios, mes: t.filter((x) => x.dia.slice(0, 7) === mesS && x.dia <= dias.at(-1)).length, L, det: [['D', 'de día'], ['N', 'de noche'], ['C1', 'celador P'], ['C2', 'celador bomba'], ['C3', 'celador P de día'], ['C4', 'celador bomba de día']].filter(([c]) => n(c)).map(([c, x]) => `${n(c)} ${x}`).join(' · ') };
      });
      // Agrupado por puesto: «Celador bomba de día: sáb 2, dom 3»
      const D3 = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'], porPuesto = {};
      faltan.forEach((e) => { const c = codPlan(e); (porPuesto[T.CODIGOS[c]?.nombre || e.horario.nombre] ||= []).push(`${D3[letra(e.dia)]} ${Number(e.dia.slice(8))}`); });
      $('#u-aviso').innerHTML = (!plan.length && !des.length ? `<div class="alerta alerta--ok">${esQ ? 'Esta quincena' : 'Esta semana'} ya está cubierta.${sueltos.length ? ' Para cambiarla, marque «Volver a repartir todo».' : ''}</div>`
        : faltan.length ? `<div class="alerta"><p><b>No alcanza la gente: ${plural(faltan.length, 'turno queda', 'turnos quedan')} sin cubrir.</b></p>${Object.entries(porPuesto).map(([t, l]) => `<p>${esc(t)}: ${l.join(', ')}</p>`).join('')}<p>Para cubrirlos hace falta otra persona esos días.</p></div>` : '<div class="alerta alerta--ok">Todo queda cubierto.</div>')
        + (rep.length ? `<div class="alerta alerta--mal">${rep.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : '') + cajaAvisos(cansados);
      // Lo que ya estaba puesto (y lo propuesto) no puede dejar dos personas juntas ni horas sin nadie
      const va = [...agenda, ...plan.filter((e) => e.persona).map((e) => ({ ...e.horario, persona: e.persona, dia: e.dia, tipo: 'turno', como: e.como, puesto: e.puesto || null }))];
      const jun = dias.filter((d) => d >= hoy).flatMap((d) => T.sobran(va, d, cuentaT).map((x) => `${fechaLarga(d)}: ${diceSobra(x)}.`));
      const solos = dias.filter((d) => d > hoy && !plan.some((e) => e.dia === d && !e.persona) && T.faltan(va, d, cuentaT).length);
      if (jun.length) $('#u-aviso').insertAdjacentHTML('beforeend', `<div class="alerta alerta--mal"><p><b>Solo va una persona en cada puesto.</b>${!deNuevo && sueltos.length ? ' Marque «Volver a repartir todo».' : ' Cámbielo en Estado del día.'}</p>${jun.slice(0, 6).map((x) => `<p>${esc(x)}</p>`).join('')}</div>`);
      if (solos.length) $('#u-aviso').insertAdjacentHTML('beforeend', `<div class="alerta"><p>Quedan horas sin nadie: ${solos.map((d) => esc(fechaLarga(d))).join(', ')}. Revise los turnos de otra duración.</p></div>`);
      const celda = (x, d) => {
        const c = x.mios.filter((y) => y.dia === d).map((y) => y.c), a = agenda.find((y) => y.persona === x.p.id && y.dia === d && y.tipo !== 'turno'), k = c[0] || (a ? T.codigo(a) : x.L.includes(d) ? 'L' : '');
        return `<td class="${k ? 'c-' + k : ''}">${k ? c.length > 1 ? c.map(letraDe).join('') : letraDe(k) : ''}</td>`;
      };
      const cuadro = `<div class="hs-rueda u-cuadro"><table class="hs hs--quincena" style="--n:${dias.length}"><thead><tr><th></th>${dias.map((d) => `<th class="${letra(d) === 6 ? 'dom' : ''}">${LET[letra(d)]}<br>${Number(d.slice(8))}</th>`).join('')}</tr></thead><tbody>${filas.map((x) => `<tr><th scope="row">${fijoDe(x.p.id) ? '📌 ' : ''}${esc(x.p.nombre)}</th>${dias.map((d) => celda(x, d)).join('')}</tr>`).join('')}</tbody></table></div>`;
      const ver = plan.length || des.length, rueda = $('#u-suma .hs-rueda')?.scrollLeft || 0;
      $('#u-suma').innerHTML = ver ? `<h3 class="t-sec">Así queda ${periodo}</h3>${cuadro}<div class="lista">${filas.map((x) => `<div class="fila"><div class="fila__d"><b>${fijoDe(x.p.id) ? '📌 ' : ''}${esc(conEmoji(x.p))}</b><small>${fijoDe(x.p.id) ? 'Turno fijo · ' : ''}${x.det || 'Sin turnos'}</small><small>${x.L.length ? esQ ? plural(x.L.length, 'día de descanso', 'días de descanso') : `Descansa: ${x.L.map((d) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long' })).join(' y ')}` : 'Sin descanso puesto'}</small></div><div class="fila__v"><b>${plural(x.mios.length, 'turno', 'turnos')}</b><small>Mes: ${x.mes}</small></div></div>`).join('')}</div>` : '';
      const nueva = $('#u-suma .hs-rueda'); if (nueva) nueva.scrollLeft = rueda;
      $('button[type=submit]', f).hidden = !ver; $('.u-uno', f).hidden = !plan.length;
    };
    const pintarPlan = () => {
      $('#u-plan').innerHTML = dias.map((d) => {
        const es = plan.map((e, i) => [e, i]).filter(([e]) => e.dia === d);
        return es.length ? `<h3 class="t-sec">${fechaLarga(d)}</h3><div class="lista">${es.map(([e, i]) => `<div class="fila"><div class="fila__d"><b>${e.como === 'celador' ? `👮 ${e.puesto === 'bomba' ? 'Bomba' : 'Parqueadero'}${e.noche ? '' : ' de día'}` : esc(e.horario.nombre)}</b><small>${hora(e.horario)}</small></div>
          <select class="campo${e.persona ? '' : ' falta'}" data-plan="${i}" aria-label="${esc(`${e.como === 'celador' ? 'Celador' : e.horario.nombre}, ${fechaLarga(d)}`)}"><option value="">Nadie</option>${activas.filter((p) => (e.como === 'celador' ? p.celador : p.empleado)).map((p) => {
            const a = agenda.find((x) => x.persona === p.id && x.dia === d), pag = cerrado(p.id, d);
            return `<option value="${esc(p.id)}"${p.id === e.persona ? ' selected' : ''}${a || pag ? ' disabled' : ''}>${esc(p.nombre)}${a ? ` (${esc(a.tipo === 'turno' ? a.horario : TIPOS[a.tipo])})` : pag ? ' (pagado)' : ''}</option>`;
          }).join('')}</select></div>`).join('')}</div>` : '';
      }).join('');
      pintarSuma();
    };
    f.addEventListener('change', (e) => {
      if (e.target.id === 'u-libres') { libres = Number(e.target.value); localStorage.setItem(K, libres); calcular(); return pintarPlan(); }
      if (e.target.id === 'u-nuevo') { deNuevo = e.target.checked; calcular(); return pintarPlan(); }
      const i = e.target.dataset.plan; if (i === undefined) return;
      plan[i].persona = e.target.value || null; e.target.classList.toggle('falta', !e.target.value); pintarSuma();
    });
    pintarPlan();
  };

  // Turnos de arranque para cubrir las 24 horas
  const prepararTurnos = async (n, b) => {
    if (b.disabled) return;
    ocupado(b, true);
    try {
      for (const [nombre, i, t] of n === '3' ? [['Mañana', '06:00', '14:00'], ['Tarde', '14:00', '22:00'], ['Noche', '22:00', '06:00']] : [['Día', '06:00', '18:00'], ['Noche', '18:00', '06:00']])
        if (!semana.horarios.some((h) => h.nombre === nombre)) await rpc('parq_guardar_horario', { p_id: crypto.randomUUID(), p_nombre: nombre, p_inicia: i, p_termina: t });
      avisar('Turnos creados.', 'ok');
    } catch (e) { avisar(textoError(e), 'mal'); } finally { ocupado(b, false); await cargarSemana(); }
  };

  const ventanaHorarios = (editar = null) => {
    const idH = editar?.id || crypto.randomUUID();
    const { f } = abrir(`<h2 id="dlg-t">${editar ? 'Cambiar turno' : 'Turnos'}</h2>
      ${editar ? '<p>Lo agendado desde hoy toma las horas nuevas.</p>' : `<div class="lista">${(semana?.horarios || []).map((h) => `<div class="fila"><div class="fila__d"><b>${esc(h.nombre)}</b><small>${doce(h.inicia)} a ${doce(h.termina)}</small></div><div class="fila__acc"><button type="button" data-h-editar="${esc(h.id)}" aria-label="Cambiar ${esc(h.nombre)}">${ic('lapiz')}</button><button type="button" class="borrar" data-h-quitar="${esc(h.id)}" aria-label="Quitar ${esc(h.nombre)}">${ic('basura')}</button></div></div>`).join('') || '<p class="vacio">Todavía no hay turnos.</p>'}</div><h3 class="t-sec">Turno nuevo</h3>`}
      <label for="h-nombre">Nombre</label><input id="h-nombre" class="campo" autocomplete="off" maxlength="20" placeholder="Mañana, Tarde, Noche…" value="${esc(editar?.nombre)}">
      <div class="dos"><div><label for="h-ini">Empieza</label><input id="h-ini" class="campo" type="time" value="${editar?.inicia || ''}"></div><div><label for="h-fin">Termina</label><input id="h-fin" class="campo" type="time" value="${editar?.termina || ''}"></div></div>
      ${pie(editar ? 'Guardar' : 'Agregar', editar ? 'Cancelar' : 'Cerrar')}`, async () => {
      const n = $('#h-nombre').value.trim(), i = $('#h-ini').value, t = $('#h-fin').value;
      if (!n || !i || !t) throw new Error('HORARIO_NO_VALIDO');
      await rpc('parq_guardar_horario', { p_id: idH, p_nombre: n, p_inicia: i, p_termina: t });
      await cargarSemana(); avisar('Turno guardado.', 'ok'); ventanaHorarios(); return false;
    });
    f.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-h-editar]'), q = e.target.closest('[data-h-quitar]');
      const h = semana?.horarios.find((x) => x.id === (ed?.dataset.hEditar || q?.dataset.hQuitar));
      if (!h) return;
      if (ed) return ventanaHorarios(h);
      abrir(`<h2 id="dlg-t">¿Quitar el turno ${esc(h.nombre)}?</h2><p>Lo que ya está agendado se conserva.</p>${pie('Quitar')}`, async () => { await rpc('parq_quitar_horario', { p_id: h.id }); await cargarSemana(); }, true);
    });
  };
  /* Borrar lo armado en la semana que se ve, para volver a hacerlo */
  const ventanaBorrar = () => {
    const l = elLunes(), dias = diasVista(), esQ = modoH === 'quincena', hoy = hoyStr(), ahora = ahoraMin();
    const van = (semana?.agenda || []).filter((a) => a.dia >= hoy && dias.includes(a.dia) && (a.tipo === 'libre' || (a.tipo === 'turno' && R.rango(a, a.dia)[0] > ahora)));
    const t = van.filter((a) => a.tipo === 'turno').length, cual = esQ ? 'Esa quincena' : 'Esa semana';
    if (!van.length) return avisar(dias.at(-1) < hoy ? `${cual} ya pasó: no se puede borrar.` : `${cual} no tiene nada que borrar.`, 'mal');
    abrir(`<h2 id="dlg-t">¿Borrar el horario?</h2><p>${esQ ? 'Quincena' : 'Semana'} del ${esc($('#sem-t').textContent)}. Se quitan <b>${plural(t, 'turno', 'turnos')} y ${plural(van.length - t, 'descanso', 'descansos')}</b> para volver a hacerla.</p><p>${dias[0] <= hoy ? 'Se conservan los turnos que ya empezaron.' : ''}${fijos?.length ? ' Los turnos fijos se vuelven a poner solos.' : ''}</p>${pie('Borrar horario')}`, async () => {
      await cola;
      if (esQ) (await rpc74('parq_borrar_dias', { p_desde: dias[0], p_hasta: dias.at(-1) })).forEach(recibirSem);
      else { recibirSem(await rpc('parq_borrar_semana', { p_dia: l })); if (fijos?.length) recibirSem(await rpc('parq_fijos_semana', { p_dia: l })); }
      pintarSemana(); avisar('Horario borrado. Ya puede volver a hacerlo.', 'ok');
    }, true);
  };
  const eventosHorario = () => {
    if (jefe) {
      modoH = 'quincena'; quiH = qDe(arranque());
      // En PC también se pinta arrastrando
      const caja = $('#sem-cuadro'); let arrastra = false, ult = null;
      const pinta = (x) => {
        if (!x) return;
        const [id, d] = x.dataset.celda.split('|'), ds = diasVista(), i = ds.indexOf(d), j = ult?.id === id ? ds.indexOf(ult.d) : -1;
        // Si el ratón va rápido se salta casillas: se pintan también las de en medio
        (j < 0 ? [d] : ds.slice(Math.min(i, j), Math.max(i, j) + 1)).forEach((y) => pintarCasilla(id, y)); ult = { id, d };
      };
      caja.addEventListener('pointerdown', (e) => {
        const x = e.target.closest('[data-celda]');
        if (x && e.pointerType === 'mouse' && e.button === 0 && pincel !== null) { arrastra = true; ult = null; pinta(x); }
      });
      caja.addEventListener('pointerover', (e) => { if (arrastra && e.buttons === 1) pinta(e.target.closest('[data-celda]')); else arrastra = false; });
      document.addEventListener('pointerup', () => { arrastra = false; });
      $('#sem-quincena').hidden = false;
      $('#sem-quincena').addEventListener('toggle', () => { if ($('#sem-quincena').open) { repSigue(); cargarRep(); } });
      $('#sem-quincena').addEventListener('change', (e) => { if (e.target.id === 'rep-mes' && /^20\d{2}-\d{2}$/.test(e.target.value)) irRep({ ...rep, mes: e.target.value }); });
      $('#sem-mes').addEventListener('change', (e) => {
        const m = e.target.value; if (!/^20\d{2}-\d{2}$/.test(m)) return;
        irDia(m === hoyStr().slice(0, 7) ? hoyStr() : modoH === 'semana' ? masDias(m + '-01', 3) : m + '-01');
        pintarSemana(); cargarSemana(true);
      });
    }
    if (jefe) $('#rep-cuerpo').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cubrio]'); if (!b) return;
      const [p, dd, o, q] = b.dataset.cubrio.split('|'), x = repDatos?.revisar?.find((y) => y.persona === p && y.dia === dd && String(y.orden) === o), quien = x?.cubrieron.find((y) => y.persona === q); if (!quien) return;
      abrir(`<h2 id="dlg-t">¿${esc(quien.nombre)} cubrió ese turno?</h2><p>${esc(fechaLarga(dd))}, ${esc(x.horario.toLowerCase())}. El turno pasa a ${esc(quien.nombre)} y a ${esc(x.nombre)} le queda la falta: ese día no se le paga.</p>${pie('Sí, cambiarlo')}`, async () => {
        await cola; await rpc('parq_cubrio', { p_persona: p, p_dia: dd, p_orden: Number(o), p_quien: q }); await Promise.all([cargarSemana(true), cargarRep()]); avisar('Horario corregido.', 'ok');
      }, true);
    });
    document.addEventListener('click', (e) => {
      const x = e.target.closest('[data-celda],[data-persona],[data-dia],[data-pincel],[data-turno-fijo],[data-auto],[data-modo],[data-crear-doce],[data-excel-horario],[data-preparar],[data-copiar-semana],[data-borrar-semana],[data-editar-horarios],[data-rep],#sem-ant,#sem-sig'); if (!x) return;
      if (x.id === 'sem-ant') return moverSemana(-1);
      if (x.id === 'sem-sig') return moverSemana(1);
      if (!jefe) return;
      if (x.dataset.celda) {
        const [id, d] = x.dataset.celda.split('|');
        return pincel === null ? avisar('Primero escoja arriba qué va a poner.', 'mal') : pintarCasilla(id, d); // en PC ya se pintó al oprimir: repetirla no cambia nada
      }
      if (x.dataset.rep) return tocarRep(x);
      if (x.dataset.persona) return ventanaRango(x.dataset.persona);
      if (x.dataset.dia) return ventanaDia(x.dataset.dia);
      if ('pincel' in x.dataset) { pincel = x.dataset.pincel; pintarPaleta(); $(`[data-pincel="${pincel}"]`)?.focus({ preventScroll: true }); return; }
      if ('turnoFijo' in x.dataset) return ventanaFijo(x);
      if ('auto' in x.dataset) return ventanaAuto(x);
      if (x.dataset.modo) return verModo(x.dataset.modo);
      if ('crearDoce' in x.dataset) return crearDoce(x);
      if ('excelHorario' in x.dataset) return excelHorario(x);
      if (x.dataset.preparar) return prepararTurnos(x.dataset.preparar, x);
      if ('editarHorarios' in x.dataset) return ventanaHorarios();
      if ('borrarSemana' in x.dataset) return ventanaBorrar();
      abrir(`<h2 id="dlg-t">¿Copiar la semana anterior?</h2><p>Llena solo los días vacíos.</p>${pie('Copiar')}`, async () => { await cola; recibirSem(await rpc('parq_copiar_semana', { p_dia: elLunes() })); pintarSemana(); avisar('Semana copiada.', 'ok'); }, true);
    });
  };

  /* ---------- Abrir y cerrar ---------- */
  let idTurno = null; // el mismo si se repite el envío
  const abrirTurno = async () => {
    idTurno = idTurno || crypto.randomUUID();
    try { const t = await rpc('parq_abrir_turno', { p_id: idTurno }); idTurno = null; ponerTurno(t); avisar('Turno abierto.', 'ok'); }
    catch (e) { if (/TURNO_ABIERTO/.test(e?.message)) { idTurno = null; cargar(); } throw e; }
  };
  // Sin turno propio no se registra nada (el servidor tampoco deja). El administrador y el gerente sí pueden
  const turnoListo = (seguir) => {
    if (puedeCaja()) return true;
    const t = D.turno, entra = t && Date.now() < ms(t.hasta) && !porRecibir(t) && t.participantes?.length < 2;
    abrir(`<h2 id="dlg-t">Primero ${entra ? 'entre al turno' : 'abra su turno'}</h2><p>${entra ? `Está abierto el de <b>${esc(t.participantes.join(' y '))}</b>. Si trabajan juntos, comparten la caja.` : 'Así lo que cobre queda en su caja, que empieza en $ 0.'}</p>${pie(entra ? 'Entrar y seguir' : 'Abrir y seguir')}`,
      async () => { await abrirTurno(); seguir(); return false; }, true);
    return false;
  };
  /* Al hacer su cierre, el EMPLEADO sale de su cuenta (varios trabajan en el mismo equipo): al tocar «Listo», a los 3 minutos o si recarga.
     Sigue adentro si ya abrió el turno que viene o le falta cerrar otro. */
  const SALIR = 'parq_salir', saleTras = (id) => yo.rol === 'empleado' && !(esMiTurno() && D.turno.id !== id) && !porCerrar().some((g) => g.id !== id);
  const salirSolo = () => { clearTimeout(relojSalir); $('#cuenta-menu [data-salir]').click(); };
  let relojSalir = 0;
  const ventanaCierre = async (id, aviso = '', previo = {}) => {
    if (!(await cajaCompleta())) return;
    if (!aviso) await cargar();
    const t = turnoDe(id)?.t;
    if (!t || t.debe == null) { if (dlg.open) dlg.close(); return avisar(ERRORES.TURNO_CERRADO, 'mal'); }
    // Para el mensaje del grupo: las transferencias que se cobraron en este turno
    let transfer = [];
    try {
      const [c, m] = await Promise.all(['parq_estadias', 'parq_mensualidades'].map((x) => todas(() => sb.from(x).select(x === 'parq_estadias' ? 'id,placa,cobrado,salida_en,referencia,cobro_anulado' : 'id,placa,valor,creado_en,foto,anulado').eq('turno_id', t.id).eq('medio', 'Transferencia').order('id'))));
      transfer = [...c.filter((x) => !x.cobro_anulado).map((x) => ({ que: 'carro', placa: x.placa, valor: x.cobrado, en: x.salida_en, referencia: x.referencia })), ...m.filter((x) => !x.anulado).map((x) => ({ que: 'mes', placa: x.placa, valor: x.valor, en: x.creado_en, foto: x.foto }))];
    } catch (e) { console.warn('[Parqueadero] transferencias del turno', e); transfer = null; }
    caja.cerrar(t, {
      alTerminar: () => { if (localStorage.getItem(SALIR) === yo.id) salirSolo(); },
      alGuardar: (x) => (!saleTras(t.id) ? '' : (localStorage.setItem(SALIR, yo.id), relojSalir = setTimeout(salirSolo, 180000), '<p>Imprima el cierre y envíe el reporte. Al tocar <b>Listo</b> se cierra su sesión.</p>')) + (!transfer ? '' : `<a class="btn btn--wa btn--bloque" target="_blank" rel="noopener" href="${esc(RD.enlace(RD.turno({ nombre: nombreTurno(x), quien: x.participantes?.join(' y ') || x.abierto_por_nombre, efectivo: x.efectivo, transferencias: x.transferencias, tarjeta: x.tarjeta, gastos: x.gastos, transfer })))}">${ic('wa')}<span>Enviar reporte por WhatsApp</span></a>`),
      funcion: 'parq_cerrar_turno', datos: {},
      arriba: `<p>${esc(nombreTurno(t))}</p>${linea('Cobrado en efectivo · ' + carros(t.carros_ef), plata(t.efectivo))}${linea('Gastos', menos(-t.gastos))}${linea('Transferencias · ' + carros(t.carros_tr), plata(t.transferencias))}${linea('Tarjeta · ' + carros(t.carros_tj), plata(t.tarjeta))}${t.abonos_n ? linea('De eso, abonos de empresas', plata(t.abonos)) : ''}`,
      nota: t.participantes?.length > 1 ? 'El turno se cierra para las dos personas.' : '',
      tiqueteCierre: (x) => tirillaCierre(x, false),
      repetir: (d, cambio) => ventanaCierre(id, cambio ? 'Entraron cobros o gastos nuevos. Revise el total.' : '', d),
    }, aviso, previo);
  };

  const eventosTurno = () => {
    $('#t-sub').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) { sub = b.dataset.sub; pintarTurno(); cargarSub(); window.scrollTo(0, 0); } });
    const f = $('#form-gasto'), b = $('button[type=submit]', f);
    let idGasto = null;
    f.addEventListener('input', () => { idGasto = null; }); // cambió lo escrito: es otro gasto
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const concepto = $('#g-concepto').value.trim(), valor = valorDe($('#g-valor'));
      if (b.disabled) return;
      if (!concepto) return avisar(ERRORES.FALTA_CONCEPTO, 'mal');
      if (!valor) return avisar('Escriba el valor del gasto.', 'mal');
      idGasto = idGasto || crypto.randomUUID();
      ocupado(b, true);
      try { const t = await rpc('parq_agregar_gasto', { p_id: idGasto, p_concepto: concepto, p_valor: valor }); f.reset(); idGasto = null; ponerTurno(t); avisar('Gasto agregado.', 'ok'); }
      catch (err) { avisar(textoError(err), 'mal'); if (/TURNO/.test(err?.message)) cargar(); }
      finally { ocupado(b, false); }
    });
    document.addEventListener('click', async (e) => {
      const x = e.target.closest('[data-abrir-turno],[data-cerrar-turno],[data-reimp-cierre],[data-revisar-caja],[data-quitar-gasto],[data-ver-turno],[data-tr],[data-tr-dia],[data-reporte-dia],#dia-ant,#dia-sig'); if (!x) return;
      if ('reimpCierre' in x.dataset) { const d = turnoDe(x.dataset.reimpCierre); if (d) imprimir(tirillaCierre(d.t, true)); return; }
      if (x.id === 'dia-ant') return moverDia(-1);
      if (x.id === 'dia-sig') return moverDia(1);
      if ('reporteDia' in x.dataset) return enviarReporteDia();
      if (x.dataset.trDia) { dia = x.dataset.trDia; cierres = null; pintarDia(); cargarDia(); return window.scrollTo(0, 0); }
      if (x.dataset.tr) {
        const [que, id, est] = x.dataset.tr.split('|'), t = cierres?.transfer?.lista.find((y) => y.id === id); if (!t || x.disabled) return;
        ocupado(x, true); x.disabled = true;
        try { await rpc('parq_transferencia_revisar', { p_que: que, p_id: id, p_estado: est || null }); Object.assign(t, { estado: est || null, pago_por: est ? yo.nombre : '' }); pintarDia(); }
        catch (err) { avisar(textoError(err), 'mal'); cargarDia(); }
        finally { ocupado(x, false); x.disabled = false; }
        return;
      }
      if ('verTurno' in x.dataset) { const t = cierres?.lista?.find((y) => y.id === x.dataset.verTurno); if (t) verTurno(t); return; }
      if ('quitarGasto' in x.dataset) {
        const g = D.turno?.lista?.find((y) => y.id === x.dataset.quitarGasto); if (!g) return;
        return abrir(`<h2 id="dlg-t">¿Quitar este gasto?</h2><p>${esc(g.concepto)} · ${plata(g.valor)}</p>${campoMotivo}${pie('Quitar')}`, async () => { ponerTurno(await rpc('parq_quitar_gasto', { p_id: g.id, p_motivo: motivo() })); avisar('Gasto quitado.', 'ok'); }, true);
      }
      if (x.disabled) return;
      ocupado(x, true);
      try { if ('abrirTurno' in x.dataset) await abrirTurno(); else if ('revisarCaja' in x.dataset) await caja.abrirPanel(); else await ventanaCierre(x.dataset.cerrarTurno); }
      catch (err) {
        if (!/SIN_HORARIO|TURNO_TEMPRANO/.test(err?.message)) avisar(textoError(err), 'mal');
        else abrir(`<h2 id="dlg-t">Todavía no puede abrir turno</h2><p>${esc(textoError(err))}</p><div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--claro" data-cerrar>Entendido</button></div>`, null, true);
      }
      finally { ocupado(x, false); }
    });
  };

  /* =========================================================
     4 · MENSUALES: placas, estado de pago y pagos
     ========================================================= */
  const fechaDia = (d) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'long', ...(d.slice(0, 4) === hoyStr().slice(0, 4) ? {} : { year: 'numeric' }) });
  // Al empleado solo le llega { placa, empresa, vehiculo, estado: 'sin' | 'ok' | 'debe' }
  const mesDe = (m) => !m.estado ? C.estadoMes(m, hoyStr()) : m.estado === 'debe' ? { k: 'mal', meses: 1, faltan: -1 } : { k: m.estado, meses: 0, faltan: 9 };
  const ligera = (m) => jefe || !m ? m : { placa: m.placa, empresa: m.empresa, vehiculo: m.vehiculo, estado: !m.vence ? 'sin' : m.vence < hoyStr() ? 'debe' : 'ok' };
  const valorMes = (m) => m.valor_mes != null ? Number(m.valor_mes) : tarifaDe(m.vehiculo).mes;
  const meses = (n) => plural(n, 'mes', 'meses');
  /* El empleado solo ve si está al día o debe: ni fechas, ni días que faltan, ni cuánto debe */
  const debeMes = (m) => ['mal', 'plazo'].includes(mesDe(m).k);
  const badgeMes = (m) => {
    if (!jefe) return mesDe(m).k === 'sin' ? '<span class="badge">Sin fecha de pago</span>' : debeMes(m) ? '<span class="badge badge--mal">Debe</span>' : '<span class="badge badge--ok">Al día</span>';
    const s = mesDe(m);
    const [c, t] = { sin: ['', 'Sin fecha de pago'], ok: ['badge--ok', 'Al día'], mal: ['badge--mal', `Debe ${meses(s.meses)}`], plazo: ['badge--co', `Debe ${meses(s.meses)}`],
      amb: ['badge--co', s.faltan === 0 ? 'Paga hoy' : s.faltan === 1 ? 'Falta 1 día' : `Faltan ${s.faltan} días`] }[s.k];
    return `<span class="badge ${c}">${t}</span>`;
  };
  const detalleMes = (m) => {
    const s = mesDe(m);
    if (s.k === 'sin') return 'Falta ponerle la fecha de pago.';
    if (s.faltan > 0) return `Pagó hasta el ${fechaDia(m.vence)}. ${s.faltan === 1 ? 'Falta 1 día' : `Faltan ${s.faltan} días`} para el próximo pago.`;
    if (s.faltan === 0) return 'El pago se vence hoy.';
    return `Venció el ${fechaDia(m.vence)}, hace ${plural(-s.faltan, 'día', 'días')}.${s.k === 'plazo' ? ` Tiene plazo hasta el ${fechaDia(m.plazo)}.` : ''}`;
  };
  // El aviso de color al escribir la placa, en la ficha y al dar salida
  const avisoMes = (m, boton) => {
    if (!jefe) {
      const debe = debeMes(m);
      return `<div class="cuadre cuadre--${debe ? 'mal' : 'ok'}">${ic(debe ? 'alerta' : 'ok')}<div><b>${debe ? 'Debe la mensualidad' : mesDe(m).k === 'sin' ? 'Mensual' : 'Al día'}</b>${debe ? '<p>Puede entrar. Recuérdele que se acerque a pagar.</p>' : ''}${boton && debe ? `<button type="button" class="btn btn--pet btn--bloque" data-pagar-mes="${esc(m.placa)}">Cobrar mensualidad</button>` : ''}</div></div>`;
    }
    const s = mesDe(m), v = valorMes(m);
    const t = { sin: 'Sin fecha de pago', ok: 'Al día', amb: s.faltan === 0 ? 'Debe pagar hoy' : 'Se acerca el pago', plazo: 'Debe, con plazo', mal: '' }[s.k]
      || `Debe ${meses(s.meses)}${v ? ': ' + plata(v * s.meses) : ''}`;
    return `<div class="cuadre cuadre--${s.k === 'ok' ? 'ok' : s.k === 'mal' ? 'mal' : 'amb'}">${ic(s.k === 'ok' ? 'ok' : 'alerta')}<div><b>${t}</b><p>${detalleMes(m)}</p>${boton && s.k !== 'ok' ? `<button type="button" class="btn btn--pet btn--bloque" data-pagar-mes="${esc(m.placa)}">Cobrar mensualidad</button>` : ''}</div></div>`;
  };
  const ponerMensual = (r, placa = r?.placa) => {
    D = { ...D, mensuales: [...D.mensuales.filter((x) => x.placa !== placa), ...(r?.placa ? [ligera(r)] : [])].sort((a, b) => a.placa.localeCompare(b.placa)) };
    pintar(); cargar(['mensuales', 'ultimos', 'inactivos']);
  };
  let mFiltro = 'todos';
  const pintarMensuales = () => {
    const q = sinTildes($('#m-buscar').value.trim()), qp = C.normalizar(q);
    const todos = D.mensuales.map((m) => ({ m, s: mesDe(m) }));
    // Totales: lo que se recoge al mes (todas las que pagan), lo de las que están al día y lo que deben
    const pagan = todos.filter((x) => x.m.vence), alDia = pagan.filter((x) => !x.s.meses), deben = pagan.filter((x) => x.s.meses);
    const suma = (l2, f) => l2.reduce((t, x) => t + f(x), 0);
    $('#m-resumen').innerHTML = !jefe || !cargado || !todos.length ? '' : `<div class="kpis kpis--tres">${kpi('Se recoge al mes', plata(suma(pagan, (x) => valorMes(x.m))), plural(pagan.length, 'placa', 'placas'), true)}${kpi('Al día', plata(suma(alDia, (x) => valorMes(x.m))), plural(alDia.length, 'placa', 'placas'))}${kpi('Deben', plata(suma(deben, (x) => x.s.meses * valorMes(x.m))), plural(deben.length, 'placa', 'placas'))}</div>`;
    // Se les acabó el mes: el jefe confirma si siguen (se cobra) o no (queda inactiva)
    const porConf = todos.filter((x) => porConfirmar(x.s)), modoConf = jefe && mFiltro === 'confirmar', modoInact = jefe && mFiltro === 'inactivos';
    if (jefe && cargado && porConf.length && !modoConf && !modoInact) $('#m-resumen').insertAdjacentHTML('beforeend', `<div class="cuadre cuadre--amb m-conf">${ic('alerta')}<div><b>${porConf.length === 1 ? '1 placa terminó su mes' : `${porConf.length} placas terminaron su mes`}</b><p>Confirme si siguen: a las que siguen, cóbreles; a las que no, déjelas inactivas.</p><button type="button" class="btn btn--claro btn--bloque" data-mfiltro="confirmar">Ver y confirmar</button></div></div>`);
    // Empresas para el filtro (se conserva la elegida)
    const selE = $('#m-fempresa'), elegida = selE.value, empresas = [...new Set(D.mensuales.map((m) => (m.empresa || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    const opts = `<option value="">Todas las empresas</option>${empresas.map((e) => `<option value="${esc(e)}">${esc(e)}</option>`).join('')}`;
    if (selE.dataset.opts !== opts) { selE.innerHTML = opts; selE.dataset.opts = opts; selE.value = empresas.includes(elegida) ? elegida : ''; }
    const emp = selE.value;
    document.querySelectorAll('#m-filtro button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mfiltro === mFiltro)));
    $('#m-buscar-x').hidden = !q;
    if (jefe) { pintarRespaldo(); $('#m-respaldo').hidden = !!q; }
    $('#m-resumen').hidden = $('.m-filtros').hidden = !!q; // al buscar, los resultados quedan justo debajo del buscador
    $('#m-filtro').hidden = $('.m-filtros__d').hidden = !jefe; // el empleado no ve quién debe ni filtra por empresa
    const conFiltro = mFiltro !== 'todos' || !!emp; // al buscar se busca en todas las placas, sin los filtros
    const pasa = (s) => mFiltro === 'confirmar' ? porConfirmar(s) : mFiltro === 'deben' ? s.meses > 0 : mFiltro === 'aldia' ? s.k === 'ok' || s.k === 'amb' : true;
    const busca = (m) => !q || (qp && m.placa.includes(qp)) || sinTildes(m.empresa).includes(q) || sinTildes(m.conductor).includes(q) || sinTildes(m.nit).includes(q);
    $('#mensuales').classList.toggle('ml-simple', !jefe || (modoInact && !q));
    if (modoInact && !q) { // las placas que no siguieron: sus datos y sus pagos quedan guardados
      const li = (D.inactivos || []).filter((x) => !emp || (x.datos?.empresa || '').trim() === emp);
      $('#mensuales').innerHTML = li.length ? `<div class="ml__cab" aria-hidden="true"><span>Placa</span><span>Empresa</span><span>Estado</span><span></span></div>${li.map(filaInactivo).join('')}`
        : `<p class="vacio">${emp ? 'Ninguna placa inactiva de esa empresa.' : 'No hay placas inactivas.'}</p>`;
      return;
    }
    const l = todos.filter(({ m, s }) => q || (pasa(s) && (!emp || (m.empresa || '').trim() === emp)))
      .filter(({ m }) => busca(m))
      .sort((a, b) => (jefe ? (a.m.vence || '9999').localeCompare(b.m.vence || '9999') : 0) || a.m.placa.localeCompare(b.m.placa)); // jefes: primero el que vence antes
    const ult = new Map((D.ultimos || []).map((x) => [x.placa, x]));
    if (!jefe) { // el empleado: placa, empresa y si está al día o debe
      $('#mensuales').innerHTML = l.length ? `<div class="ml__cab" aria-hidden="true"><span>Placa</span><span>Empresa</span><span>Estado</span><span></span></div>`
        + l.map(({ m }) => `<div class="ml"><button type="button" class="ml__toca" data-mensual="${esc(m.placa)}" aria-label="Ver ${esc(C.mostrar(m.placa))}">${chapa(m.placa)}
          <span class="ml__emp"><b>${esc(m.empresa)}</b>${m.conductor ? `<small>${esc(m.conductor)}</small>` : ''}${adentroDe(m.placa) ? '<small>Adentro</small>' : ''}</span>
          <span class="ml__est">${badgeMes(m)}</span></button>
          <div class="ml__acc"><button type="button" class="btn btn--claro btn--chico" data-pagar-mes="${esc(m.placa)}" aria-label="Registrar el pago de ${esc(C.mostrar(m.placa))}">Pagar</button></div></div>`).join('')
        : `<p class="vacio">${!cargado ? 'Cargando…' : D.mensuales.length ? 'Ninguna placa coincide.' : 'Todavía no hay placas mensualizadas.'}</p>`;
      return;
    }
    $('#mensuales').innerHTML = l.length ? `<div class="ml__cab" aria-hidden="true"><span>Placa</span><span>Empresa</span><span>Vence</span><span>Estado</span><span>Valor del mes</span><span>Último pago</span><span></span></div>`
      + l.map(({ m }) => {
        const v = valorMes(m), u = ult.get(m.placa);
        if (u) recordarPago(u);
        const pago = u ? `${fechaCorta(u.creado_en)} · ${plata(u.valor)} · ${esc(u.medio)}<small>${u.gerencia ? 'Gerencia: ' : ''}${esc(u.creado_por_nombre)}</small>${textoArchivo(u) ? `<small class="arch">${textoArchivo(u)}</small>` : ''}` : '<span class="ml__no">Sin pagos</span>';
        return `<div class="ml"><button type="button" class="ml__toca" data-mensual="${esc(m.placa)}" aria-label="Ver ${esc(C.mostrar(m.placa))}">${chapa(m.placa)}
          <span class="ml__emp"><b>${esc(m.empresa)}</b>${m.conductor ? `<small>${esc(m.conductor)}</small>` : ''}${m.ingreso ? `<small>Entró ${fechaVence(m.ingreso)}</small>` : ''}${m.nota ? `<small>${esc(m.nota)}</small>` : ''}${adentroDe(m.placa) ? '<small>Adentro</small>' : ''}</span>
          <span class="ml__vence"><small>Vence</small><b>${m.vence ? fechaVence(m.vence) : 'Sin fecha'}</b>${m.plazo && mesDe(m).meses ? `<small>plazo hasta ${fechaVence(m.plazo)}</small>` : ''}</span>
          <span class="ml__est">${badgeMes(m)}${mesDe(m).meses && v ? `<b class="ml__debe">${plata(mesDe(m).meses * v)}</b>` : ''}</span>
          <span class="ml__datos"><span class="ml__c"><small>Mes</small>${v ? plata(v) : 'Falta'}</span>
          <span class="ml__c ml__u"><small>Último</small>${pago}</span></span></button>
          <div class="ml__acc">${(() => { const w = enlaceWa(m, m.tel_cliente) || enlaceWa(m, m.tel_conductor); return w ? `<a class="ml__wa" href="${esc(w)}" target="_blank" rel="noopener" aria-label="Escribirle por WhatsApp a ${esc(C.mostrar(m.placa))}">${ic('wa')}</a>` : ''; })()}${modoConf
            ? `<button type="button" class="btn btn--claro btn--chico" data-eliminar-placa="${esc(m.placa)}" aria-label="${esc(C.mostrar(m.placa))} no sigue: dejarla inactiva">No sigue</button><button type="button" class="btn btn--rojo btn--chico" data-pagar-mes="${esc(m.placa)}" aria-label="${esc(C.mostrar(m.placa))} sigue: cobrar la mensualidad">Sigue</button>`
            : `${u ? botonFoto(u) : ''}<button type="button" class="ml__borrar" data-eliminar-placa="${esc(m.placa)}" aria-label="Dejar inactiva ${esc(C.mostrar(m.placa))} (no sigue)">${ic('basura')}</button><button type="button" class="btn btn--claro btn--chico" data-pagar-mes="${esc(m.placa)}" aria-label="Registrar el pago de ${esc(C.mostrar(m.placa))}">Pagar</button>`}</div></div>`;
      }).join('')
      : `<p class="vacio">${!cargado ? 'Cargando…' : modoConf && !q ? 'No hay placas por confirmar.' : D.mensuales.length ? (!q && !emp && mFiltro === 'deben' ? 'Ninguna placa debe. 🎉' : 'Ninguna placa coincide.') : 'Todavía no hay placas mensualizadas.'}</p>`;
    if (modoConf && !q) $('#mensuales').insertAdjacentHTML('afterbegin', `<p class="ml__pie m-conf-cab">Se les acabó el mes. <b>Sigue</b>: se cobra la mensualidad. <b>No sigue</b>: queda inactiva (si debe, primero tiene que pagar). <button type="button" class="enlace" data-mfiltro="todos">Ver todas</button></p>`);
    if (l.length && l.length !== todos.length) $('#mensuales').insertAdjacentHTML('beforeend', `<p class="ml__pie">${q && conFiltro ? 'Buscando en todas las placas · ' : ''}${plural(l.length, 'placa', 'placas')} de ${todos.length}${l.some((x) => x.s.meses) ? ` · deben ${plata(l.reduce((t, x) => t + x.s.meses * valorMes(x.m), 0))}` : ''}</p>`);
    // Al buscar también aparecen las inactivas, al final
    const li = q ? (D.inactivos || []).filter((x) => busca({ ...(x.datos || {}), placa: x.placa })) : [];
    if (li.length) { if (!l.length) $('#mensuales').innerHTML = ''; $('#mensuales').insertAdjacentHTML('beforeend', `<p class="ml__pie"><b>Inactivas</b> · no siguieron</p>${li.map(filaInactivo).join('')}`); }
  };
  const porConfirmar = (s) => s.k !== 'sin' && s.faltan <= 0; // le llegó la fecha de pago o ya pasó
  const filaInactivo = (x) => { const m = x.datos || {};
    return `<div class="ml"><button type="button" class="ml__toca" data-inactivo="${esc(x.placa)}" aria-label="Ver ${esc(C.mostrar(x.placa))}">${chapa(x.placa)}
      <span class="ml__emp"><b>${esc(m.empresa)}</b>${x.motivo ? `<small>${esc(x.motivo)}</small>` : ''}</span>
      <span class="ml__est"><span class="badge">Inactiva</span><small>desde ${fechaCorta(x.retirado_en)}</small></span></button>
      <div class="ml__acc"><button type="button" class="btn btn--claro btn--chico" data-reactivar="${esc(x.placa)}" aria-label="Reactivar ${esc(C.mostrar(x.placa))}">Reactivar</button></div></div>`; };

  const fechaVence = (d) => new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '').replace(/ de /g, ' ');

  /* ---------- Foto del comprobante ---------- */
  const fechaCorta = (t) => new Date(t).toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short', ...(new Date(t).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }).replace('.', '');
  const pagosVistos = new Map(); // id → pago, para abrir su foto desde cualquier lista
  const recordarPago = (x) => { pagosVistos.set(x.id, x); return x; };
  const puedeFoto = (x) => jefe || x.creado_por === yo?.id;
  const textoArchivo = (x) => !x.comprobante_archivado_en ? '' : jefe ? `Archivado en Drive · ${esc(x.comprobante_ruta_drive)}` : 'Foto archivada';
  const botonFoto = (x) => x.comprobante_archivado_en ? `<span class="foto-b foto-b--solo" role="img" title="${textoArchivo(x)}" aria-label="${textoArchivo(x)}">${ic('foto')}</span>` : x.anulado && !x.foto ? '' : x.foto && !puedeFoto(x) ? `<span class="foto-b foto-b--solo" role="img" aria-label="Tiene foto del comprobante">${ic('foto')}</span>` : x.foto
    ? `<button type="button" class="foto-b" data-ver-foto="${esc(x.id)}" aria-label="Ver la foto del comprobante">${ic('foto')}</button>`
    : puedeFoto(x) ? `<button type="button" class="foto-b foto-b--falta" data-ver-foto="${esc(x.id)}" aria-label="Poner la foto del comprobante">${ic('camara')}<span>Sin foto</span></button>`
    : '<span class="foto-b foto-b--falta foto-b--solo"><span>Sin foto</span></span>';
  const nombreFoto = (medio) => medio === 'Efectivo' ? 'Foto del recibo' : medio ? 'Pantallazo de la transferencia' : 'Foto del comprobante';
  // La foto se achica en el celular (lado mayor 1400 px, sin agrandar) y se guarda en WebP; si el navegador no sabe (Safari viejo), en JPG
  const reducirFoto = async (file) => {
    if (file.type && !/^image\//.test(file.type)) throw new Error('FOTO_NO_LEIDA');
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      img = await new Promise((ok, mal) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); mal(new Error('FOTO_NO_LEIDA')); }; i.src = u; });
    }
    const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
    if (!w || !h) throw new Error('FOTO_NO_LEIDA');
    const k = Math.min(1, 1400 / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    img.close?.();
    const sacar = (tipo, q) => new Promise((ok) => c.toBlob(ok, tipo, q));
    for (const q of [0.78, 0.6, 0.45]) {
      let b = await sacar('image/webp', q);
      if (b?.type !== 'image/webp') b = await sacar('image/jpeg', q); // sin WebP, el navegador entrega PNG o nada
      if (b && b.size <= 2.8 * 1024 * 1024) return b;
    }
    throw new Error('FOTO_NO_LEIDA');
  };
  const subirFoto = async (ruta, blob) => {
    if (!navigator.onLine) throw new Error('network');
    const { error } = await sb.storage.from('parq-comprobantes').upload(ruta, blob, { contentType: blob.type, upsert: false });
    if (!error) return;
    const t = `${error.message || ''} ${error.statusCode || ''} ${error.error || ''}`;
    if (/exist|duplicate|409/i.test(t)) return; // ya había subido en un intento anterior
    if (/row-level|unauthorized|403/i.test(t)) throw new Error('SIN_PERMISO');
    if (/fetch|network/i.test(t)) throw new Error('network');
    throw new Error('FOTO_NO_SUBIO');
  };
  // Los dos botones para la foto y la vista previa. `al` recibe la foto ya achicada.
  const campoFoto = (titulo) => `<span class="etq" data-foto-t>${titulo} <span class="req" aria-hidden="true">*</span></span>
    <div class="foto-c" data-foto-c><img data-foto-ver alt="Vista previa del comprobante" hidden><p class="foto-c__m" data-foto-m hidden></p>
      <div class="foto-c__b"><label class="btn btn--claro btn--chico">${ic('camara')}<span data-foto-l1>Tomar foto</span><input type="file" accept="image/*" capture="environment" data-foto-in></label>
      <label class="btn btn--claro btn--chico">${ic('foto')}<span>Elegir de galería</span><input type="file" accept="image/*" data-foto-in></label></div></div>`;
  const activarFoto = (f, al) => {
    let url = null;
    f.addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-foto-in]'); if (!inp?.files?.[0]) return;
      const file = inp.files[0], est = $('.estado', f), msg = $('[data-foto-m]', f);
      inp.value = ''; est.textContent = ''; msg.hidden = false; msg.textContent = 'Preparando la foto…';
      try {
        const b = await reducirFoto(file);
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(b);
        const im = $('[data-foto-ver]', f); im.src = url; im.hidden = false; msg.textContent = `Pesa ${ParqRespaldo.peso(b.size)}`;
        $('[data-foto-l1]', f).textContent = 'Tomar otra';
        al(b);
      } catch (err) { msg.hidden = true; est.textContent = textoError(err); }
    });
    dlg.addEventListener('close', () => { if (url) URL.revokeObjectURL(url); }, { once: true });
  };
  // Ver la foto de un pago y, si puede, cambiarla
  const ventanaFoto = async (x, volver) => {
    const puede = puedeFoto(x);
    if (x.comprobante_archivado_en || (!x.foto && !puede)) return;
    let nueva = null;
    const { f, vigente } = abrir(`<h2 id="dlg-t">${x.foto ? 'Comprobante' : 'Poner comprobante'}</h2><div class="dlg__placa">${chapa(x.placa)}<b>${plata(x.valor)} · ${esc(x.medio)}</b></div>
      <p class="nota nota--0">${esc(cuando(x.creado_en))} · ${x.gerencia ? 'Gerencia: ' : ''}${esc(x.creado_por_nombre)}${x.foto_por && x.foto_en && x.foto_por !== x.creado_por_nombre ? ` · foto de ${esc(x.foto_por)}` : ''}</p>
      ${x.foto ? '<div class="foto-g" data-foto-g><p class="vacio">Cargando la foto…</p></div>' : ''}
      ${puede ? `<details class="foto-cambiar"${x.foto ? '' : ' open'}><summary>${x.foto ? 'Cambiar foto' : 'Poner la foto'}</summary>${campoFoto(nombreFoto(x.medio))}</details>` : ''}
      <p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar data-volver>${volver ? 'Volver' : 'Cerrar'}</button>${puede ? `<button type="submit" class="btn btn--rojo"${x.foto ? ' hidden' : ''}>Guardar foto</button>` : ''}</div>`, async () => {
      if (!nueva) throw new Error('FALTA_FOTO');
      const ruta = `pagos/${x.grupo || x.id}-${Date.now().toString(36)}.${ParqRespaldo.extDe(nueva.type)}`; // pago de varios carros: la foto es del grupo
      await subirFoto(ruta, nueva);
      const r = recordarPago(await rpc('parq_foto_mes', { p_id: x.id, p_foto: ruta }));
      D = { ...D, ultimos: (D.ultimos || []).map((y) => y.id === r.id ? r : y) };
      // La nueva ya quedó guardada: la anterior no la usa nadie y se borra para no llenar el almacenamiento (solo un jefe puede borrar). Si falla, no pasa nada
      if (jefe && x.foto && x.foto !== r.foto) sb.storage.from('parq-comprobantes').remove([x.foto]).catch(() => {});
      avisar('Foto guardada.', 'ok'); cierres = null; cargar(['ultimos']); pintar();
      if (volver) { setTimeout(volver); return false; }
    });
    if (volver) $('[data-volver]', f).addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); volver(); });
    if (puede) activarFoto(f, (b) => { nueva = b; $('button[type=submit]', f).hidden = false; });
    if (!x.foto) return;
    try {
      const { data, error } = await sb.storage.from('parq-comprobantes').createSignedUrl(x.foto, 600);
      if (error) throw error;
      if (vigente()) $('[data-foto-g]', f).innerHTML = `<a href="${esc(data.signedUrl)}" target="_blank" rel="noopener"><img src="${esc(data.signedUrl)}" alt="Comprobante de ${esc(C.mostrar(x.placa))}"></a>`;
    } catch (e) {
      if (vigente()) $('[data-foto-g]', f).innerHTML = `<p class="vacio">${/not.?found|404|400|403|row-level/i.test(`${e?.message} ${e?.statusCode}`) ? 'No tiene permiso para ver esta foto, o ya no existe.' : 'No se pudo cargar la foto. Revise la conexión.'}</p>`;
    }
  };

  /* Registrar el pago. El empleado, a la caja de su turno; el de un jefe lo recibe gerencia */
  const ventanaPago = async (placa, aviso = '') => {
    if (!turnoListo(() => ventanaPago(placa))) return;
    // Valor y fecha se piden al momento de cobrar: así están al día y no viajan a cada rato
    const espera = abrir(`<h2 id="dlg-t">Pago de mensualidad</h2><div class="dlg__placa">${chapa(placa)}</div><p>Cargando…</p>${pie('Guardar pago')}`, () => false);
    $('button[type=submit]', espera.f).disabled = true;
    let m;
    try { m = (await rpc('parq_para_cobrar', { p_placa: placa }))[0]; }
    catch (e) { if (espera.vigente()) { dlg.close(); avisar(textoError(e), 'mal'); } return; }
    if (!espera.vigente()) return;
    if (!m) { dlg.close(); cargar(['mensuales']); return avisar(ERRORES.YA_NO_ES_MENSUAL, 'mal'); }
    const v = valorMes(m), s = mesDe(m), idPago = crypto.randomUUID();
    let n = Math.min(12, Math.max(1, s.meses)), foto = null, subida = false, escrito = false; // escrito: el jefe cambió a mano lo que pagó
    // Solo jefes: escriben cuánto pagó; si es menos de lo calculado (o la placa no tiene valor del mes) hay que poner la razón
    const pago = () => jefe ? valorDe($('#y-valor', f)) : v * n;
    const menor = () => jefe && pago() != null && (!v || pago() < v * n);
    const { f } = abrir(`<h2 id="dlg-t">Pago de mensualidad</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b>${badgeMes(m)}</div>
      <div class="cuenta-l"><span>Meses que paga</span><div class="pasos"><button type="button" data-mas="-1" aria-label="Un mes menos">−</button><b data-n aria-live="polite"></b><button type="button" data-mas="1" aria-label="Un mes más">+</button></div></div>
      ${jefe ? linea('Queda pago hasta', '<span data-hasta></span>') : ''}
      <div class="resultado"><div><small>${jefe ? 'Calculado' : 'Total'}</small><b data-total></b></div></div>
      ${v ? '' : `<div class="alerta">${ERRORES.FALTA_VALOR_MES}</div>`}${m.vence || !jefe ? '' : '<div class="alerta alerta--info">Esta placa no tiene fecha de pago: el mes cuenta desde hoy.</div>'}
      ${jefe ? `<label for="y-valor">¿Cuánto pagó?</label><input id="y-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata value="${v ? num(v * n) : ''}">
      <p class="alerta" data-mas-de hidden>No puede ser más de lo calculado. Si paga más, súbale los meses.</p>
      <div class="pv-rep" data-caja-menor hidden><p><b>Pago menor</b> <span data-menor-t></span></p><label for="y-motivo">¿Por qué paga menos? <span class="req" aria-hidden="true">*</span></label><input id="y-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="Escriba la razón"></div>` : ''}
      ${jefe ? quienRecibe() : ''}
      ${segMedio(null)}${campoFoto(nombreFoto(null))}${pie('Guardar pago')}`, async (fm) => {
      const medio = medioDe(fm), gerencia = $('[data-recibe="gerencia"]', fm)?.getAttribute('aria-pressed') === 'true';
      if (!medio) throw new Error('FALTA_MEDIO');
      if (!foto) throw new Error('FALTA_FOTO');
      const datos = { p_id: idPago, p_placa: placa, p_meses: n, p_vence: m.vence || null, p_esperado: v * n, p_medio: medio, p_gerencia: gerencia, p_foto: `pagos/${idPago}.${ParqRespaldo.extDe(foto.type)}` };
      if (jefe) {
        const pg = pago();
        if (pg == null) { $('#y-valor', fm).focus(); throw new Error('VALOR_NO_VALIDO'); }
        if (v && pg > v * n) { $('#y-valor', fm).focus(); throw new Error('VALOR_NO_VALIDO'); }
        if (menor()) {
          datos.p_valor = pg; datos.p_motivo = $('#y-motivo', fm).value.trim();
          if (datos.p_motivo.length < 3) { $('#y-motivo', fm).focus(); throw new Error('FALTA_MOTIVO'); }
        }
      }
      if (!subida) { await subirFoto(datos.p_foto, foto); subida = true; } // la misma foto no se vuelve a subir si se reintenta
      try {
        const r = await rpc('parq_pagar_mes_foto', datos);
        ponerMensual(r); avisar(!jefe ? `Pago guardado: ${C.mostrar(r.placa)}.` : `Pago guardado. ${C.mostrar(r.placa)} queda al ${mesDe(r).meses ? 'debe ' + meses(mesDe(r).meses) : 'día hasta el ' + fechaDia(r.vence)}.`.replace('queda al debe', 'todavía debe'), 'ok');
      } catch (err) {
        if (/TURNO|YA_NO_ES/.test(err?.message)) cargar(['mensuales']);
        if (!/PAGO_CAMBIO|VALOR_CAMBIO/.test(err?.message)) throw err;
        ventanaPago(placa, ERRORES[/PAGO_CAMBIO/.test(err.message) ? 'PAGO_CAMBIO' : 'VALOR_CAMBIO']);
        return false;
      }
    });
    if (aviso) $('.estado', f).textContent = aviso;
    const ver = () => {
      $('[data-n]', f).textContent = n;
      $('[data-mas="-1"]', f).disabled = n <= 1; $('[data-mas="1"]', f).disabled = n >= 12;
      if (jefe) $('[data-hasta]', f).textContent = fechaDia(C.masMeses(m.vence || hoyStr(), n, m.dia_pago));
      $('[data-total]', f).textContent = v ? plata(v * n) : 'Sin definir';
      if (jefe && !escrito && v) $('#y-valor', f).value = num(v * n); // sigue a los meses mientras no lo cambien a mano
      verPago();
    };
    const verPago = () => {
      const pg = pago(), mas = !!(jefe && v && pg != null && pg > v * n);
      if (jefe) {
        $('[data-mas-de]', f).hidden = !mas;
        $('[data-caja-menor]', f).hidden = !menor();
        $('[data-menor-t]', f).textContent = !v ? '· esta placa no tiene valor del mes.' : `· lo calculado es ${plata(v * n)}; paga ${plata(pg || 0)} (${plata(v * n - (pg || 0))} menos).`;
      }
      $('button[type=submit]', f).disabled = jefe ? pg == null || mas : !v;
    };
    $('#y-valor', f)?.addEventListener('input', () => { escrito = true; verPago(); });
    f.addEventListener('click', (e) => {
      const p = e.target.closest('[data-mas]'), r = e.target.closest('[data-recibe]');
      if (p) { n = Math.min(12, Math.max(1, n + Number(p.dataset.mas))); ver(); }
      if (r) $$('[data-recibe]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === r)));
      const md = e.target.closest('[data-medio]');
      if (md) $('[data-foto-t]', f).firstChild.textContent = nombreFoto(md.dataset.medio) + ' ';
    });
    activarFoto(f, (b) => { foto = b; subida = false; });
    ver();
  };

  /* Un pago que cubre varios carros de una empresa, con un solo comprobante.
     Se escribe cuánto pagó y se marcan solos los carros (y meses) que alcanza a cubrir, empezando por el que vence primero. */
  const ventanaPagoVarios = (empresa = '', aviso = '') => {
    if (!turnoListo(() => ventanaPagoVarios(empresa))) return;
    let lista = [], pedido = 0; // los carros de la empresa elegida, con su valor y su fecha de ahora
    const empresas = [...new Set(D.mensuales.map((m) => (m.empresa || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    if (!empresas.includes(empresa)) empresa = '';
    const idGrupo = crypto.randomUUID(), ids = new Map();
    let foto = null, subida = false, pagado = null, n = new Map(); // placa → meses que cubre
    const otros = new Map(); // solo jefes: placa → { valor, motivo } cuando a ese carro se le cobra otro valor
    // Pago menor (solo jefes): si pagan menos de lo calculado, lo pagado se reparte entre los carros escogidos y hay que poner el motivo
    let rep = null, motivoRep = '', tocado = false; // tocado: ya escogió los carros a mano, no se vuelven a escoger solos
    const calc = () => carros().reduce((t, m) => t + (n.get(m.placa) || 0) * valorMes(m), 0);
    // Lo pagado se divide entre los carros escogidos, según lo que le toca a cada uno (iguales si pagan lo mismo); los pesos que sobran van a los primeros
    const partes = () => {
      const sel = carros().filter((m) => n.get(m.placa)), w = sel.map((m) => n.get(m.placa) * valorMes(m)), W = w.reduce((a, b) => a + b, 0), out = new Map();
      if (!sel.length || !W) return out;
      let resto = pagado || 0;
      sel.forEach((m, i) => { const v = Math.floor((pagado || 0) * w[i] / W); out.set(m.placa, v); resto -= v; });
      for (let i = 0; resto > 0; i = (i + 1) % sel.length, resto--) out.set(sel[i].placa, out.get(sel[i].placa) + 1);
      return out;
    };
    const cobra = (m) => { const k = n.get(m.placa) || 0, o = otros.get(m.placa); return !k ? 0 : rep ? (partes().get(m.placa) || 0) : o ? (o.valor ?? 0) : k * valorMes(m); };
    const carros = () => lista.filter((m) => valorMes(m))
      .sort((a, b) => (a.vence || '0000').localeCompare(b.vence || '0000') || a.placa.localeCompare(b.placa));
    const cubre = () => carros().reduce((t, m) => t + cobra(m), 0);
    const repartir = () => { // con lo que pagó: un mes a cada carro (el que vence antes primero); si sobra, otra vuelta
      n = new Map(); let queda = pagado || 0; const l = carros();
      for (let vuelta = 1; vuelta <= 12; vuelta++) {
        let dio = false;
        for (const m of l) if (valorMes(m) <= queda && (n.get(m.placa) || 0) < vuelta) { n.set(m.placa, vuelta); queda -= valorMes(m); dio = true; }
        if (!dio) break;
      }
    };
    const { f, vigente } = abrir(`<h2 id="dlg-t">Realizar pago</h2>
      <p class="nota nota--0">Un solo pago para varios carros de la misma empresa, con un solo comprobante.</p>
      <label for="pv-empresa">Empresa o dueño</label><select id="pv-empresa" class="campo"><option value="">Elija la empresa</option>${empresas.map((e) => `<option value="${esc(e)}"${e === empresa ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select>
      <label for="pv-pagado">¿Cuánto pagó?</label><input id="pv-pagado" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata placeholder="$ 0">
      <div id="pv-carros"></div>
      <div class="resultado"><div><small>Cubre</small><b data-cubre>$ 0</b></div><div class="pv-cuadre" data-cuadre aria-live="polite"></div></div>
      ${jefe ? '<div class="pv-rep" id="pv-rep" hidden></div>' : ''}
      ${jefe ? quienRecibe() : ''}
      ${segMedio(null)}${campoFoto(nombreFoto(null))}${pie('Guardar pago')}`, async (fm) => {
      const medio = medioDe(fm), gerencia = $('[data-recibe="gerencia"]', fm)?.getAttribute('aria-pressed') === 'true';
      const sel = carros().filter((m) => n.get(m.placa));
      if (!empresa || !sel.length) throw new Error('FALTAN_CARROS');
      if (rep && rep.motivo.trim().length < 3) { $('#pv-rep-motivo', fm)?.focus(); throw new Error('FALTA_MOTIVO'); }
      const malo = !rep && sel.find((m) => otros.has(m.placa) && (otros.get(m.placa).valor == null || otros.get(m.placa).motivo.trim().length < 3));
      if (malo) { $(`[data-pvo-valor="${malo.placa}"]`, fm)?.focus(); throw new Error(otros.get(malo.placa).valor == null ? 'VALOR_NO_VALIDO' : 'FALTA_MOTIVO'); }
      if (pagado == null || pagado !== cubre()) throw new Error('PAGO_NO_CUADRA');
      if (!medio) throw new Error('FALTA_MEDIO');
      if (!foto) throw new Error('FALTA_FOTO');
      const items = sel.map((m) => { if (!ids.has(m.placa)) ids.set(m.placa, crypto.randomUUID());
        const o = rep ? { valor: partes().get(m.placa), motivo: rep.motivo } : otros.get(m.placa);
        return { id: ids.get(m.placa), placa: m.placa, meses: n.get(m.placa), vence: m.vence || null, esperado: n.get(m.placa) * valorMes(m),
          ...(o ? { valor: o.valor, motivo: o.motivo.trim() } : {}) }; });
      const ruta = `pagos/${idGrupo}.${ParqRespaldo.extDe(foto.type)}`;
      if (!subida) { await subirFoto(ruta, foto); subida = true; }
      try {
        const r = await rpc('parq_pagar_grupo', { p_grupo: idGrupo, p_items: items, p_pagado: pagado, p_medio: medio, p_foto: ruta, p_gerencia: gerencia });
        const nuevos = new Map((r || []).map((x) => [x.placa, ligera(x)]));
        D = { ...D, mensuales: D.mensuales.map((x) => nuevos.get(x.placa) || x) };
        cierres = null; pintar(); cargar(['mensuales', 'ultimos']);
        avisar(`Pago guardado: ${plural(sel.length, 'carro', 'carros')} de ${empresa} por ${plata(pagado)}.`, 'ok');
      } catch (err) {
        if (/TURNO|YA_NO_ES/.test(err?.message)) cargar(['mensuales']);
        if (!/PAGO_CAMBIO|VALOR_CAMBIO/.test(err?.message)) throw err;
        ventanaPagoVarios(empresa, ERRORES[/PAGO_CAMBIO/.test(err.message) ? 'PAGO_CAMBIO' : 'VALOR_CAMBIO']);
        return false;
      }
    });
    if (aviso) $('.estado', f).textContent = aviso;
    const ver = () => {
      const l = carros();
      rep = jefe && pagado != null && l.some((m) => n.get(m.placa)) && pagado < calc() ? { motivo: motivoRep } : null;
      $('#pv-carros').innerHTML = !empresa ? '' : l.length ? `<div class="pv-lista">${l.map((m) => {
        const k = n.get(m.placa) || 0, s = mesDe(m), v = valorMes(m), o = k && otros.get(m.placa);
        return `<div class="pv${k ? ' pv--si' : ''}"><button type="button" class="pv__marca" data-pv="${esc(m.placa)}" aria-pressed="${!!k}" aria-label="${k ? 'Quitar' : 'Incluir'} ${esc(C.mostrar(m.placa))}">${k ? ic('ok') : ''}</button>
          <div class="pv__d">${chapa(m.placa)}${jefe ? `<small>${m.vence ? `Vence ${fechaVence(m.vence)}` : 'Sin fecha'}${s.meses ? ` · <b class="pv__debe">debe ${meses(s.meses)}</b>` : ''} · ${plata(v)}</small>${k ? `<small>Queda pago hasta el ${fechaVence(C.masMeses(m.vence || hoyStr(), k, m.dia_pago))}</small>` : ''}` : `<small>${debeMes(m) ? '<b class="pv__debe">debe</b> · ' : ''}${plata(v)} el mes</small>`}</div>
          ${k ? `<div class="pasos"><button type="button" data-pvm="${esc(m.placa)}|-1" aria-label="Un mes menos">−</button><b>${k}</b><button type="button" data-pvm="${esc(m.placa)}|1" aria-label="Un mes más"${k >= 12 ? ' disabled' : ''}>+</button></div>` : ''}
          ${k && rep ? `<div class="pv__otro"><small class="pv__parte">Paga <b data-parte="${esc(m.placa)}"></b> <span>(calculado ${plata(k * v)})</span></small></div>` : ''}
          ${k && jefe && !rep ? `<div class="pv__otro">${o ? `<div class="pv__otro-c"><label for="pvo-v-${esc(m.placa)}">Valor que se cobra <small>(calculado ${plata(k * v)})</small></label><input id="pvo-v-${esc(m.placa)}" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata data-pvo-valor="${esc(m.placa)}" value="${o.valor == null ? '' : num(o.valor)}">
            <label for="pvo-m-${esc(m.placa)}">Motivo</label><input id="pvo-m-${esc(m.placa)}" class="campo" autocomplete="off" maxlength="200" data-pvo-motivo="${esc(m.placa)}" value="${esc(o.motivo)}" placeholder="Por qué paga ese valor"></div>` : ''}
            <button type="button" class="enlace" data-pvo="${esc(m.placa)}">${o ? 'Usar el calculado' : 'Otro valor'}</button></div>` : ''}</div>`; }).join('')}</div>`
        : `<p class="vacio">${leyendo || 'Esta empresa no tiene carros con valor del mes.'}</p>`;
      const caja = $('#pv-rep', f);
      if (caja) {
        caja.hidden = !rep;
        if (rep && !$('#pv-rep-motivo', caja)) caja.innerHTML = `<p><b>Pago menor</b> <span data-rep-t></span></p><label for="pv-rep-motivo">¿Por qué pagan menos? <span class="req" aria-hidden="true">*</span></label>
          <input id="pv-rep-motivo" class="campo" autocomplete="off" maxlength="200" placeholder="Escriba la razón">`;
        if (rep) $('#pv-rep-motivo', caja).value = rep.motivo;
        if (!rep) caja.innerHTML = '';
      }
      totales();
    };
    const totales = () => {
      const l = carros(), c = cubre(), cuantos = l.filter((m) => n.get(m.placa)).length, dif = (pagado || 0) - c;
      $('[data-cubre]', f).textContent = `${plata(c)}${cuantos ? ` · ${plural(cuantos, 'carro', 'carros')}` : ''}`;
      $('[data-cuadre]', f).innerHTML = pagado == null || !empresa ? '' : !dif ? (cuantos ? '<span class="badge badge--ok">Cuadra</span>' : '')
        : dif > 0 ? `<span class="badge badge--co">Sobran ${plata(dif)}</span>` : `<span class="badge badge--mal">Faltan ${plata(-dif)}</span>`;
      $('button[type=submit]', f).disabled = !empresa || !cuantos || pagado == null || !!dif;
      if (rep) {
        const pt = partes(); $$('[data-parte]', f).forEach((b) => { b.textContent = plata(pt.get(b.dataset.parte) || 0); });
        const t = $('[data-rep-t]', f); if (t) t.textContent = `· lo calculado es ${plata(calc())}; los ${plata(pagado || 0)} se reparten entre ${plural(cuantos, 'carro', 'carros')}.`;
      }
    };
    let leyendo = '';
    const traer = async () => {
      const mio = ++pedido; lista = []; leyendo = empresa ? 'Cargando…' : ''; repartir(); ver();
      if (!empresa) return;
      let l = [], mal = '';
      try { l = await rpc('parq_para_cobrar', { p_empresa: empresa }); } catch (e) { mal = esc(textoError(e)); }
      if (mio !== pedido || !vigente()) return; // ya eligió otra
      lista = l; leyendo = mal; repartir(); ver();
    };
    $('#pv-empresa').addEventListener('change', (e) => { empresa = e.target.value; ids.clear(); motivoRep = ''; tocado = false; otros.clear(); traer(); });
    $('#pv-pagado').addEventListener('input', (e) => { pagado = valorDe(e.target); if (!tocado) repartir(); ver(); });
    f.addEventListener('input', (e) => { // escribir el otro valor o el motivo no vuelve a pintar la lista (no se pierde el cursor)
      const iv = e.target.closest('[data-pvo-valor]'), im = e.target.closest('[data-pvo-motivo]');
      if (iv && otros.has(iv.dataset.pvoValor)) { otros.get(iv.dataset.pvoValor).valor = valorDe(iv); totales(); }
      if (im && otros.has(im.dataset.pvoMotivo)) otros.get(im.dataset.pvoMotivo).motivo = im.value;
      if (e.target.id === 'pv-rep-motivo') { motivoRep = e.target.value; if (rep) rep.motivo = motivoRep; }
    });
    f.addEventListener('click', (e) => {
      const r = e.target.closest('[data-recibe]'), mk = e.target.closest('[data-pv]'), pm = e.target.closest('[data-pvm]'), md = e.target.closest('[data-medio]');
      if (r) $$('[data-recibe]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === r)));
      if (mk || pm) tocado = true;
      if (mk) { const p = mk.dataset.pv; if (n.get(p)) n.delete(p); else n.set(p, 1); ver(); }
      if (pm) { const [p, d] = pm.dataset.pvm.split('|'); const k = Math.min(12, (n.get(p) || 0) + Number(d)); if (k > 0) n.set(p, k); else n.delete(p); ver(); }
      const po = e.target.closest('[data-pvo]');
      if (po) { const p = po.dataset.pvo; if (otros.has(p)) { otros.delete(p); ver(); } else { otros.set(p, { valor: null, motivo: '' }); ver(); $(`[data-pvo-valor="${p}"]`, f)?.focus(); } }
      if (md) $('[data-foto-t]', f).firstChild.textContent = nombreFoto(md.dataset.medio) + ' ';
    });
    activarFoto(f, (b) => { foto = b; subida = false; });
    traer();
    if (!empresa) $('#pv-empresa').focus(); else $('#pv-pagado').focus();
  };

  /* Ficha de la placa: cómo va, sus pagos y, para los jefes, plazo y datos */
  // Antes de cambiar una ficha se leen sus datos de ahora: la copia sin señal no tiene NIT ni teléfonos, y guardarla así los borraría
  const conLoUltimo = async (que, abrirla) => {
    const b = document.activeElement?.closest?.('button'); if (b) ocupado(b, true);
    const ok = await cargar(que);
    if (b) ocupado(b, false);
    if (ok) abrirla(); else avisar('No hay conexión: para cambiar los datos se necesita señal.', 'mal');
  };
  const ventanaFicha = async (placa) => {
    const m = mensualDe(placa); if (!m) return;
    const v = valorMes(m);
    const { f, vigente } = abrir(`<h2 id="dlg-t">Mensual</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div>${avisoMes(m)}
      ${jefe ? linea('Paga al mes', v ? plata(v) : 'Falta el valor') : ''}${datosFicha(m)}
      ${botonesWa(m) ? `<div class="wa-b">${botonesWa(m)}</div>` : ''}
      ${jefe ? `<div class="sem-acc sem-acc--2">${mesDe(m).meses ? '<button type="button" class="btn btn--claro" data-plazo>Dar plazo</button>' : ''}<button type="button" class="btn btn--claro" data-editar>Cambiar datos</button>${m.vence ? '<button type="button" class="btn btn--claro" data-quitar-meses>Quitar mes pagado</button>' : ''}</div>` : ''}
      <h3 class="t-sec">Pagos</h3><div class="lista" id="f-pagos"><p class="vacio">Cargando…</p></div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="button" class="btn btn--rojo" data-pagar-mes="${esc(m.placa)}">Pagar</button></div>
      ${jefe ? '<button type="button" class="enlace enlace--rojo" data-eliminar-mes>No sigue · dejar inactiva</button>' : ''}`, null);
    $('[data-editar]', f)?.addEventListener('click', () => conLoUltimo(['mensuales'], () => { const x = mensualDe(placa); if (x) ventanaMensual(x); else { dlg.close(); avisar(ERRORES.YA_NO_ES_MENSUAL, 'mal'); } }));
    $('[data-plazo]', f)?.addEventListener('click', () => ventanaPlazo(m));
    $('[data-quitar-meses]', f)?.addEventListener('click', () => ventanaQuitarMeses(m, l));
    $('[data-eliminar-mes]', f)?.addEventListener('click', () => ventanaEliminar(m));
    let l = [];
    f.addEventListener('click', (e) => {
      const vf = e.target.closest('[data-ver-foto]');
      if (vf) { e.stopPropagation(); const x = pagosVistos.get(vf.dataset.verFoto); if (x) ventanaFoto(x, () => ventanaFicha(placa)); return; }
      const x = l.find((y) => y.id === e.target.closest('[data-anular-mes]')?.dataset.anularMes); if (!x) return;
      abrir(`<h2 id="dlg-t">Anular pago</h2><div class="dlg__placa">${chapa(m.placa)}</div><p>El pago de ${plata(x.valor)} queda anulado y la placa vuelve a la fecha de antes.${x.turno_id ? ' También se resta del turno.' : ''}</p>${campoMotivo}${pie('Anular pago')}`, async () => {
        ponerMensual(await rpc('parq_anular_mes', { p_id: x.id, p_motivo: motivo() }), placa); cierres = null; avisar('Pago anulado.', 'ok');
      });
    });
    try {
      let cons = sb.from('parq_mensualidades').select(colsMes()).eq('placa', placa);
      if (!jefe) cons = cons.eq('gerencia', false); // lo que recibió gerencia no lo ve el empleado (el servidor tampoco se lo entrega)
      const { data, error } = await cons.order('creado_en', { ascending: false }).range(0, 23);
      if (error) throw error;
      l = data.filter((x) => jefe || !x.gerencia).sort((a, b) => ms(b.creado_en) - ms(a.creado_en)).map(recordarPago);
      const ultimo = l.find((x) => !x.anulado);
      if (vigente()) $('#f-pagos').innerHTML = l.length ? l.map((x) => filaMes(x, x === ultimo)).join('') : `<p class="vacio">${jefe ? 'Todavía no tiene pagos.' : 'No tiene pagos recibidos en caja.'}</p>`;
    } catch (e) { if (vigente()) $('#f-pagos').innerHTML = `<p class="vacio">${esc(textoLectura(e))}</p>`; }
  };
  // Placa que sale al día sin haber pagado: la fecha de pago se devuelve 1 a 3 meses y queda debiendo
  const ventanaQuitarMeses = (m, pagos) => {
    const conPago = (pagos || []).find((x) => !x.anulado && x.hasta === m.vence);
    if (conPago) return abrir(`<h2 id="dlg-t">Quitar mes pagado</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div>
      <p>El mes hasta el ${fechaDia(m.vence)} tiene un pago registrado de ${plata(conPago.valor)} (${esc(cuando(conPago.creado_en))}, ${esc(conPago.creado_por_nombre)}).</p>
      <p>Para quitarlo, anule ese pago con la papelera en la lista de pagos de la placa. Así también se resta del turno donde se cobró.</p>
      <div class="dlg__acc"><button type="button" class="btn btn--claro btn--bloque" data-cerrar>Entendido</button></div>`, null);
    let n = 1;
    const v = valorMes(m), queda = (k) => C.masMeses(m.vence, -k, m.dia_pago);
    const texto = () => { const s = C.estadoMes({ ...m, vence: queda(n), plazo: null }, hoyStr());
      return `Ahora sale pagado hasta el ${fechaDia(m.vence)}. Quedaría pagado hasta el ${fechaDia(queda(n))}. ${s.meses ? `Queda debiendo ${meses(s.meses)}${v ? ': ' + plata(s.meses * v) : ''}.` : 'Todavía no queda debiendo: su próximo pago llega antes.'}`; };
    const { f } = abrir(`<h2 id="dlg-t">Quitar mes pagado</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div>
      <p>Úselo cuando la placa sale al día pero no ha pagado. La fecha de pago se devuelve y la placa queda debiendo.</p>
      <span class="etq">¿Cuántos meses quitar?</span><div class="seg seg--tres seg--0" role="group" aria-label="Meses a quitar">${[1, 2, 3].map((k) => `<button type="button" data-qm="${k}" aria-pressed="${k === 1}">${meses(k)}</button>`).join('')}</div>
      <div class="cuadre cuadre--amb" aria-live="polite"><div><p id="qm-texto">${texto()}</p></div></div>
      ${m.plazo ? '<p class="nota nota--0">El plazo que tenía se quita.</p>' : ''}${campoMotivo}${pie('Quitar')}`, async () => {
      ponerMensual(await rpc('parq_quitar_meses', { p_placa: m.placa, p_meses: n, p_vence: m.vence, p_motivo: motivo() }));
      avisar(`${C.mostrar(m.placa)}: se quitó ${meses(n)}.`, 'ok');
    }, true);
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-qm]'); if (!b) return; n = +b.dataset.qm;
      $$('[data-qm]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('#qm-texto').innerHTML = texto(); });
  };
  /* WhatsApp para el gerente: abre el chat con el mensaje escrito; él decide si lo envía */
  const numeroWa = (t) => {
    const d = String(t || '').split(/[\/,;]| y /)[0].replace(/\D/g, '');
    return d.length === 10 && d[0] === '3' ? '57' + d : d.length === 12 && d.startsWith('57') ? d : null;
  };
  const mensajeWa = (m) => {
    const s = mesDe(m), v = valorMes(m), pl = C.mostrar(m.placa);
    const hola = `Hola${m.empresa ? ', ' + m.empresa.trim() : ''}. Le escribimos del parqueadero de Servisol Group.`;
    if (s.meses) return `${hola} La mensualidad de la placa ${pl} venció el ${fechaDia(m.vence)}. Debe ${meses(s.meses)}${v ? `: ${plata(v * s.meses)}` : ''}.${s.k === 'plazo' ? ` Tiene plazo hasta el ${fechaDia(m.plazo)}.` : ''} Quedamos atentos a su pago. ¡Gracias!`;
    return `${hola} La mensualidad de la placa ${pl} ${s.faltan === 0 ? 'se vence hoy' : `vence el ${fechaDia(m.vence)} (${s.faltan === 1 ? 'falta 1 día' : `faltan ${s.faltan} días`})`}.${v ? ` Valor del mes: ${plata(v)}.` : ''} ¡Gracias!`;
  };
  const enlaceWa = (m, tel) => { const n = numeroWa(tel); return jefe && m.vence && n ? `https://wa.me/${n}?text=${encodeURIComponent(mensajeWa(m))}` : null; };
  const botonesWa = (m) => [['cliente', m.tel_cliente], ['conductor', m.tel_conductor]]
    .map(([quien, t]) => { const u = enlaceWa(m, t); return u ? `<a class="btn btn--wa" href="${esc(u)}" target="_blank" rel="noopener">${ic('wa')}<span>WhatsApp al ${quien}</span></a>` : ''; }).join('');
  /* Lo que debe una empresa: PDF y mensaje de WhatsApp. Una página no puede adjuntar sola el archivo en un chat:
     en el celular se comparte; en el computador se descarga y se abre el chat con el mensaje escrito */
  const Cta = window.ParqCuenta;
  const ventanaCuenta = (cual = '') => {
    const hoy = hoyStr(), lista = Cta.porEmpresa(D.mensuales, hoy, valorMes);
    if (!lista.length) return avisar('Ninguna empresa debe mensualidades.', 'ok');
    if (cual && !lista.some((e) => e.empresa === cual)) return avisar(`${cual} no debe mensualidades.`, 'ok');
    let e = null, doc = null, turnoPdf = 0; // doc: el PDF ya hecho; compartir exige responder rápido al toque
    const comparte = () => { try { return matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; } };
    const { f } = abrir(`<h2 id="dlg-t">Enviar cuenta a una empresa</h2>
      <label for="ct-emp">Empresa</label><select id="ct-emp" class="campo"><option value="">Elija…</option>${lista.map((x) => `<option value="${esc(x.empresa)}"${x.empresa === cual ? ' selected' : ''}>${esc(x.empresa)} · debe ${plata(x.total)}</option>`).join('')}</select>
      <div id="ct-detalle"></div>
      <div data-ct hidden><label for="ct-tel">WhatsApp de la empresa</label><input id="ct-tel" class="campo" inputmode="tel" autocomplete="off" placeholder="300 123 4567">
        <label for="ct-msj">Mensaje</label><textarea id="ct-msj" class="campo" rows="9"></textarea>
        <div class="ct-acc"><button type="button" class="enlace" data-ct-pdf>Descargar el PDF</button><button type="button" class="enlace" data-ct-chat>Enviar solo el mensaje</button></div>
        <p class="nota">Es un estado de cuenta: no reemplaza la factura electrónica.</p></div>${pie('Enviar por WhatsApp', 'Cerrar')}`, async () => {
      if (!listo()) return false;
      if (comparte()) {
        const a = await archivo(); if (!a) return false;
        try { await navigator.share({ files: [a], title: a.name, text: $('#ct-msj').value }); }
        catch (err) { if (err.name !== 'AbortError') throw new Error('NO_COMPARTE'); return false; }
        return;
      }
      if (!chat()) return false; // primero el chat: el navegador solo deja abrirlo justo al tocar
      const a = await archivo(); if (!a) return false;
      bajar(a); decir('Se abrió WhatsApp y el PDF quedó en Descargas: adjúntelo en el chat.'); return false;
    });
    const decir = (t) => { $('.estado', f).textContent = t; };
    const bajar = (a) => window.LlenComprobantes.bajar(a);
    const listo = () => { if (!e) decir(ERRORES.FALTA_EMPRESA_CUENTA); else if (!e.total) decir('Falta el valor del mes de esas placas. Póngalo antes de enviar la cuenta.'); else return true; return false; };
    const chat = () => {
      const t = $('#ct-tel').value.trim(), n = numeroWa(t);
      if (t && !n) { decir('Revise el WhatsApp: un celular de 10 números que empiece por 3.'); $('#ct-tel').focus(); return false; }
      window.open(`https://wa.me/${n || ''}?text=${encodeURIComponent($('#ct-msj').value)}`, '_blank', 'noopener'); return true; // sin número, WhatsApp pide el contacto
    };
    const preparar = () => { const mio = ++turnoPdf; doc = null; if (e?.total) Cta.pdf(e, hoy).then((a) => { if (mio === turnoPdf) doc = a; }, () => {}); };
    const archivo = async () => {
      if (doc) return doc;
      const mio = turnoPdf;
      try { const a = await Cta.pdf(e, hoy); if (mio !== turnoPdf) return null; return (doc = a); }
      catch (err) { console.warn('[Parqueadero] cuenta:', err); decir('No se pudo hacer el PDF. Revise la conexión, o use «Enviar solo el mensaje».'); return null; }
    };
    const ver = () => {
      e = lista.find((x) => x.empresa === $('#ct-emp').value) || null; decir(''); $('[data-ct]', f).hidden = !e?.total; preparar();
      if (!e) { $('#ct-detalle').innerHTML = ''; return; }
      $('#ct-detalle').innerHTML = `${e.sinValor.length ? `<div class="alerta">A ${esc(e.sinValor.join(', '))} le falta el valor del mes: no va en la cuenta.</div>` : ''}
        ${e.placas.length ? `<div class="lista">${e.placas.map((p) => `<div class="fila"><div class="fila__d"><b>${esc(p.placa)}</b><small>${meses(p.meses)} · venció el ${fechaDia(p.desde)}</small></div><div class="fila__v"><b>${plata(p.total)}</b></div></div>`).join('')}<div class="fila"><div class="fila__d"><b>Total por pagar</b></div><div class="fila__v"><b>${plata(e.total)}</b></div></div></div>` : ''}`;
      $('#ct-tel').value = e.telefonos.find(numeroWa) || ''; $('#ct-msj').value = Cta.mensaje(e, hoy);
    };
    f.addEventListener('change', (x) => { if (x.target.id === 'ct-emp') ver(); });
    f.addEventListener('click', async (x) => {
      const b = x.target.closest('[data-ct-pdf],[data-ct-chat]'); if (!b || !listo()) return;
      decir('');
      if ('ctChat' in b.dataset) return void chat();
      b.disabled = true; try { const a = await archivo(); if (a) { bajar(a); decir('El PDF quedó en Descargas.'); } } finally { b.disabled = false; }
    });
    ver();
  };
  const telLink = (t) => t ? `<a href="tel:${esc(String(t).replace(/[^\d+]/g, ''))}">${esc(t)}</a>` : '';
  const datosFicha = (m) => [
    m.nit && linea('NIT o cédula', esc(m.nit)),
    m.tel_cliente && linea('Teléfono del cliente', telLink(m.tel_cliente)),
    m.conductor && linea('Conductor', esc(m.conductor)),
    m.tel_conductor && linea('Teléfono del conductor', telLink(m.tel_conductor)),
    m.ingreso && linea('Ingresó', fechaDia(m.ingreso)),
    m.nota && `<div class="alerta alerta--info">${esc(m.nota)}</div>`,
  ].filter(Boolean).join('');
  const filaMes = (x, anular, conPlaca) => `<div class="fila">${conPlaca ? chapa(x.placa) : ''}<div class="fila__d"><b>${x.anulado ? 'Anulado' : `${meses(x.meses)} · ${esc(x.medio)}`}</b><small>${esc(cuando(x.creado_en))} · ${x.gerencia ? 'Gerencia: ' : ''}${esc(x.creado_por_nombre)}</small>${x.anulado ? `<small>${esc(x.anulado_por)}: ${esc(x.anulado_motivo)}</small>` : jefe ? `<small>Pago hasta el ${fechaDia(x.hasta)}</small>` : ''}${x.motivo ? `<small>Otro valor: ${esc(x.motivo)}</small>` : ''}${x.grupo ? '<small>Pago de varios carros (mismo comprobante)</small>' : ''}${textoArchivo(x) ? `<small class="arch">${textoArchivo(x)}</small>` : ''}</div><div class="fila__v"><b${x.anulado ? ' class="tachado"' : ''}>${plata(x.valor)}</b></div><div class="fila__acc">${botonFoto(recordarPago(x))}${jefe && anular ? `<button type="button" class="borrar" data-anular-mes="${esc(x.id)}" aria-label="Anular este pago">${ic('basura')}</button>` : ''}</div></div>`;
  const ventanaPlazo = (m) => {
    const { f } = abrir(`<h2 id="dlg-t">Dar plazo</h2><div class="dlg__placa">${chapa(m.placa)}</div><p>Sigue debiendo, pero el aviso sale amarillo hasta ese día.</p>
      <label for="x-plazo">Paga el</label><input id="x-plazo" class="campo" type="date" min="${hoyStr()}" value="${m.plazo || masDias(hoyStr(), 3)}">${m.plazo ? '<button type="button" class="enlace enlace--rojo" data-sin-plazo>Quitar el plazo</button>' : ''}${pie('Guardar')}`, async () => {
      const d = sinPlazo ? null : $('#x-plazo').value; if (!sinPlazo && !d) throw new Error('PLAZO_NO_VALIDO');
      ponerMensual(await rpc('parq_dar_plazo', { p_placa: m.placa, p_hasta: d })); avisar(d ? 'Plazo guardado.' : 'Plazo quitado.', 'ok');
    }, true);
    let sinPlazo = false;
    $('[data-sin-plazo]', f)?.addEventListener('click', () => { sinPlazo = true; f.requestSubmit(); });
  };
  const ventanaMensual = (m) => {
    const { f } = abrir(`<h2 id="dlg-t">${m ? 'Placa mensual' : 'Agregar placa mensual'}</h2>
      ${m ? `<div class="dlg__placa">${chapa(m.placa)}</div>` : '<label for="m-placa">Placa o tráiler</label><input id="m-placa" class="campo chapa-campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12">'}
      <label for="m-empresa">Empresa o dueño</label><input id="m-empresa" class="campo" autocomplete="off" maxlength="80" value="${esc(m?.empresa)}">
      <div class="dos"><div><label for="m-tipo">Vehículo</label><select id="m-tipo" class="campo">${Object.entries(TIPOV).filter(([k]) => k !== 'objeto').map(([k, [, t]]) => `<option value="${k}"${k === (m?.vehiculo || 'mula') ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label for="m-valor">Valor del mes</label><input id="m-valor" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata value="${m?.valor_mes ? num(m.valor_mes) : ''}"></div></div>
      <label for="m-vence">Próximo pago</label><input id="m-vence" class="campo" type="date" value="${m ? m.vence || '' : hoyStr()}">
      <p class="nota nota--0">Es el día en que le toca pagar. Si ya pagó este mes, ponga la fecha del mes que viene.</p>
      <details class="m-mas"${m && (m.nit || m.tel_cliente || m.conductor || m.tel_conductor || m.ingreso || m.nota) ? ' open' : ''}><summary>Cliente y conductor</summary>
      <div class="dos"><div><label for="m-nit">NIT o cédula</label><input id="m-nit" class="campo" autocomplete="off" maxlength="40" value="${esc(m?.nit)}"></div>
      <div><label for="m-telc">Teléfono del cliente</label><input id="m-telc" class="campo" type="tel" inputmode="tel" autocomplete="off" maxlength="40" value="${esc(m?.tel_cliente)}"></div></div>
      <div class="dos"><div><label for="m-cond">Conductor</label><input id="m-cond" class="campo" autocomplete="off" maxlength="80" value="${esc(m?.conductor)}"></div>
      <div><label for="m-telk">Teléfono del conductor</label><input id="m-telk" class="campo" type="tel" inputmode="tel" autocomplete="off" maxlength="40" value="${esc(m?.tel_conductor)}"></div></div>
      <label for="m-ingreso">Fecha de ingreso</label><input id="m-ingreso" class="campo" type="date" max="${hoyStr()}" value="${m ? m.ingreso || '' : hoyStr()}">
      <label for="m-nota">Nota</label><input id="m-nota" class="campo" autocomplete="off" maxlength="300" value="${esc(m?.nota)}"></details>
      <div class="alerta" data-pregunta hidden><b>Este carro está adentro como diario.</b> ¿Esta vez paga?
        <div class="seg" role="group" aria-label="¿Esta vez paga?"><button type="button" data-conv="no" aria-pressed="false">Sí paga</button><button type="button" data-conv="si" aria-pressed="false">No paga</button></div></div>
      ${pie('Guardar')}${m ? '<button type="button" class="enlace enlace--rojo" data-quitar>No sigue · dejar inactiva</button><button type="button" class="enlace" data-cambiar-placa>Cambió de carro: cambiar la placa</button>' : ''}`, async (fm) => {
      const placa = m ? m.placa : C.normalizar($('#m-placa').value), empresa = $('#m-empresa').value.trim();
      if (!C.valida(placa)) throw new Error('PLACA_NO_VALIDA');
      if (!empresa) throw new Error('FALTA_EMPRESA');
      if (!m && mensualDe(placa)) throw new Error('YA_ES_MENSUAL');
      if (!m && inactivoDe(placa)) throw new Error('ESTA_INACTIVA');
      const conv = $('[data-conv][aria-pressed="true"]', fm)?.dataset.conv;
      try {
        const r = await rpc('parq_guardar_mensual_ficha', { p_placa: placa, p_empresa: empresa, p_convertir: conv ? conv === 'si' : null, p_vehiculo: $('#m-tipo').value, p_vence: $('#m-vence').value || null, p_valor: valorDe($('#m-valor')),
          p_nit: $('#m-nit').value, p_tel_cliente: $('#m-telc').value, p_conductor: $('#m-cond').value, p_tel_conductor: $('#m-telk').value, p_ingreso: $('#m-ingreso').value || null, p_nota: $('#m-nota').value });
        ponerMensual(r); avisar('Placa guardada.', 'ok');
      } catch (err) {
        if (!/ESTA_ADENTRO/.test(err?.message)) throw err;
        $('[data-pregunta]', fm).hidden = false;
        return false;
      }
    });
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-conv]'); if (b) $$('[data-conv]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
    const verValor = () => { const t = tarifaDe($('#m-tipo').value).mes; $('#m-valor').placeholder = t ? num(t) : 'Falta'; };
    $('#m-tipo').addEventListener('change', verValor); verValor();
    $('#m-placa')?.addEventListener('input', () => {
      const pl = C.normalizar($('#m-placa').value), t = /^[A-Z]+\d{4,}$/.test(pl) || pl === 'TRAILER' ? 'trailer' : C.parece(pl) || 'mula'; // los mensuales son mulas; letras + 4 números o más, tráiler
      $('#m-tipo').value = t; verValor(); // otra placa: la pregunta anterior ya no vale
      $('[data-pregunta]', f).hidden = true; $$('[data-conv]', f).forEach((x) => x.setAttribute('aria-pressed', 'false'));
    });
    $('[data-quitar]', f)?.addEventListener('click', () => ventanaEliminar(m));
    $('[data-cambiar-placa]', f)?.addEventListener('click', () => abrir(`<h2 id="dlg-t">Cambiar la placa</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div><p>La empresa, la fecha de pago y los pagos pasan a la placa nueva. La anterior deja de ser mensual.</p>
      <label for="k-placa">Placa nueva</label><input id="k-placa" class="campo chapa-campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12">${campoMotivo}${pie('Cambiar placa')}`, async () => {
      const p = C.normalizar($('#k-placa').value); if (!C.valida(p)) throw new Error('PLACA_NO_VALIDA');
      const x = await rpc('parq_cambiar_placa_mensual', { p_placa: m.placa, p_nueva: p, p_motivo: motivo() });
      D = { ...D, mensuales: D.mensuales.filter((y) => y.placa !== m.placa) }; ponerMensual(x); avisar(`${C.mostrar(m.placa)} ahora es ${C.mostrar(x.placa)}.`, 'ok');
    }));
  };
  // Excel del mes (AAAA-MM): el resumen, todas las placas (con filtros de Excel) y los pagos registrados en el mes
  const armarExcel = async (elMes) => {
    if (!await cargar(['mensuales', 'ultimos'])) throw new Error('network'); // con los datos de ahora, NIT y teléfonos
    const h = hoyStr(), [pagos, recibieron] = await Promise.all([pagosDelMes(elMes), rpc('parq_recibido_jefes', { p_desde: elMes + '-01', p_hasta: masDias(C.masMeses(elMes + '-01', 1), -1) })]);
    const mes = new Date(elMes + '-01T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, month: 'long', year: 'numeric' }).replace(' de ', ' ');
    const pared = (t) => ms(t) - 5 * 3600e3; // hora de Colombia (sin horario de verano)
    const todos = D.mensuales.map((m) => ({ m, s: mesDe(m) }))
      .sort((a, b2) => (a.m.vence || '9999').localeCompare(b2.m.vence || '9999') || a.m.placa.localeCompare(b2.m.placa));
    const pagan = todos.filter((x) => x.m.vence), alDia = pagan.filter((x) => !x.s.meses), deben = pagan.filter((x) => x.s.meses);
    const suma = (l2, f) => l2.reduce((t, x) => t + f(x), 0), ok = pagos.filter((x) => !x.anulado);
    const ult = new Map((D.ultimos || []).map((x) => [x.placa, x]));
    const estado = (s) => ({ sin: 'Sin fecha', ok: 'Al día', amb: s.faltan === 0 ? 'Paga hoy' : `Faltan ${s.faltan} días`, mal: 'Debe', plazo: 'Debe (con plazo)' }[s.k]);
    const archivo = ParqExcel.libro([
      { nombre: 'Resumen', titulo: `Mensualidades de ${mes}`, columnas: [{ t: 'Concepto', ancho: 26 }, { t: 'Valor', tipo: 'plata', ancho: 16 }, { t: 'Placas', tipo: 'num', ancho: 10 }],
        filas: [['Se recoge al mes', suma(pagan, (x) => valorMes(x.m)), pagan.length], ['Al día', suma(alDia, (x) => valorMes(x.m)), alDia.length],
          ['Deben', suma(deben, (x) => x.s.meses * valorMes(x.m)), deben.length], [`Pagado en ${mes.split(' ')[0]} (registrado en la app)`, suma(ok, (x) => Number(x.valor)), ok.length],
          [], ...(elMes === mesActual() ? [] : [['Las placas y lo que deben son de hoy; los pagos, de ese mes']]), ['Sacado el', new Date().toLocaleString('es-CO', { ...TZ, dateStyle: 'long', timeStyle: 'short' })], ['Por', yo.nombre]] },
      { nombre: 'Placas', filtro: true, columnas: [{ t: 'Placa', ancho: 11 }, { t: 'Empresa', ancho: 30 }, { t: 'NIT o cédula', ancho: 18 }, { t: 'Tel. cliente', ancho: 16 }, { t: 'Conductor', ancho: 20 },
        { t: 'Tel. conductor', ancho: 14 }, { t: 'Vehículo', ancho: 10 }, { t: 'Ingreso', tipo: 'fecha', ancho: 11 }, { t: 'Vence', tipo: 'fecha', ancho: 11 }, { t: 'Estado', ancho: 16 },
        { t: 'Meses que debe', tipo: 'num', ancho: 9 }, { t: 'Valor del mes', tipo: 'plata', ancho: 14 }, { t: 'Debe', tipo: 'plata', ancho: 14 },
        { t: 'Último pago', tipo: 'fechahora' }, { t: 'Valor último pago', tipo: 'plata', ancho: 14 }, { t: 'Nota', ancho: 30 }],
        filas: todos.map(({ m, s }) => { const v = valorMes(m), u = ult.get(m.placa);
          return [C.mostrar(m.placa), m.empresa, m.nit, m.tel_cliente, m.conductor, m.tel_conductor, (TIPOV[m.vehiculo] || [, m.vehiculo])[1], m.ingreso, m.vence, estado(s),
            s.meses || null, v || null, s.meses && v ? s.meses * v : null, u ? pared(u.creado_en) : null, u ? Number(u.valor) : null, m.nota]; }) },
      { nombre: `Pagos ${mes.split(' ')[0]}`, filtro: true, columnas: [{ t: 'Fecha', tipo: 'fechahora' }, { t: 'Placa', ancho: 11 }, { t: 'Empresa', ancho: 30 }, { t: 'Meses', tipo: 'num', ancho: 8 },
        { t: 'Pagó hasta', tipo: 'fecha', ancho: 11 }, { t: 'Medio', ancho: 14 }, { t: 'Recibió', ancho: 22 }, { t: 'Quién recibe la plata', ancho: 16 }, { t: 'Valor', tipo: 'plata', ancho: 14 },
        { t: 'Anulado', ancho: 9 }, { t: 'Motivo de anulación', ancho: 30 }],
        filas: pagos.map((x) => [pared(x.creado_en), C.mostrar(x.placa), x.empresa, x.meses, x.hasta, x.medio, x.creado_por_nombre, x.gerencia ? 'Gerencia' : 'Caja del turno',
          Number(x.valor), x.anulado ? 'Sí' : '', x.anulado ? x.anulado_motivo : '']) },
      ParqExcel.hojaRecibido(recibieron || [], mes),
    ]);
    return { blob: new Blob([archivo], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nombre: `Mensualidades ${mes} (${h}).xlsx` };
  };
  const excelDelMes = async () => {
    const b = $('#m-excel'); if (b.disabled) return; b.disabled = true;
    try {
      const x = await armarExcel(mesActual()), url = URL.createObjectURL(x.blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: x.nombre });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      avisar('Excel descargado.', 'ok');
    } catch (e) { avisar(textoLectura(e), 'mal'); }
    finally { b.disabled = false; }
  };
  /* ---------- Respaldo de comprobantes en una carpeta (solo jefes, Chrome o Edge en PC) ----------
     Con la carpeta escogida se guardan solas mientras la página esté abierta: al abrir, lo que falte; después, cada 5 minutos lo de este mes.
     Borrarlas de Supabase nunca corre solo: hay que guardar el mes con el botón y confirmarlo. */
  const R6 = window.ParqRespaldo, PEND = 'parq_archivo_pend';
  const mesActual = () => hoyStr().slice(0, 7);
  const resp = { mes: '', ocupado: false, hecho: null }; // hecho: el respaldo sin errores de esta sesión { mes, items: [{ id, placa, foto, nombre, bytes }] }
  const pagosDelMes = (mes) => {
    const [ini, fin] = [0, 1].map((n) => new Date(C.masMeses(mes + '-01', n) + 'T00:00:00-05:00').toISOString());
    return todas(() => sb.from('parq_mensualidades').select(colsMes()).gte('creado_en', ini).lt('creado_en', fin).order('creado_en').order('id'));
  };
  // Cuántas placas tienen pago ese mes. En el actual, las que hoy están al día; en uno anterior, las que quedaron pagas hasta después de ese mes
  const cuentaMes = (mes) => {
    const fin = C.masMeses(mes + '-01', 1), l = D.mensuales.filter((m) => m.vence && (mes === mesActual() || !m.ingreso || m.ingreso < fin));
    return { n: l.length, ok: l.filter((m) => mes === mesActual() ? !mesDe(m).meses : m.vence >= fin).length };
  };
  const armarRespaldo = async () => {
    const c = $('#m-respaldo');
    // Con Google Drive conectado (SQL 107) lo guarda Supabase, y este computador ya no escribe en su carpeta
    if (await window.ServisolDrive?.montar({ sb, admin: yo.rol === 'admin', que: 'Los comprobantes', dibujar: (h) => { c.innerHTML = `<section class="tarjeta">${h}</section>`; } })) return;
    if (!R6.puede) { c.innerHTML = '<p class="nota resp__no">El respaldo de comprobantes en carpeta está disponible en Chrome/Edge desde PC.</p>'; return; }
    resp.mes = mesActual();
    c.innerHTML = `<details class="tarjeta resp"><summary><b>Respaldo de comprobantes</b><span class="badge" data-r-cuenta></span></summary>
      <div class="resp__f"><div><label for="r-mes">Mes</label><input id="r-mes" class="campo" type="month" max="${resp.mes}" value="${resp.mes}"></div>
        <div class="resp__c"><button type="button" class="btn btn--claro" data-r-elegir>Elegir carpeta</button><small data-r-carpeta></small></div></div>
      <label class="resp__x"><input type="checkbox" id="r-excel"> Guardar también el Excel de mensuales de ese mes</label>
      <button type="button" class="btn btn--claro btn--bloque" data-r-guardar>Guardar comprobantes del mes</button>
      <p class="resp__e" data-r-estado role="status"></p>
      <div class="resp__b"><button type="button" class="btn btn--claro resp__rojo" data-r-borrar></button><p class="nota" data-r-nota></p></div></details>`;
    $('#r-mes').addEventListener('change', (e) => {
      if (!/^\d{4}-\d{2}$/.test(e.target.value) || e.target.value > mesActual()) e.target.value = resp.mes;
      if (e.target.value === resp.mes) return;
      resp.mes = e.target.value; resp.hecho = null; decir(''); pintarRespaldo();
    });
    $('[data-r-elegir]').addEventListener('click', async () => {
      try { await R6.elegir(); resp.hecho = null; decir(''); guardarSolo(true); } catch (e) { if (e?.name !== 'AbortError') decir('No se pudo usar esa carpeta. Elija otra.', true); }
      pintarRespaldo();
    });
    $('[data-r-guardar]').addEventListener('click', () => {
      const { n, ok } = cuentaMes(resp.mes), faltan = n - ok;
      if (!faltan) return respaldar();
      abrir(`<h2 id="dlg-t">${faltan === 1 ? 'Falta 1 placa' : `Faltan ${faltan} placas`} por pagar</h2><p>En ${resp.mes} van ${ok} de ${n} al día. Puede guardar lo que hay y repetirlo después: no se duplica nada.</p>${pie('Guardar igual')}`, () => { respaldar(); }, true);
    });
    $('[data-r-borrar]').addEventListener('click', ventanaBorrarFotos);
    $('#carpeta-permiso button').addEventListener('click', async () => { if (await R6.autorizar()) guardarSolo(); else pedirPermiso(true); });
    await R6.iniciar();
    pintarRespaldo();
    guardarSolo(); setInterval(guardarSolo, 300000); // también con la pestaña atrás
    terminarPendiente().catch(() => {}); // si la página se cerró entre borrar y marcar
  };
  const decir = (t, mal = false) => { const e = $('[data-r-estado]'); e.textContent = t; e.classList.toggle('resp__e--mal', mal); };
  const pintarRespaldo = () => {
    if (!resp.mes) return;
    const { n, ok } = cuentaMes(resp.mes), todo = n > 0 && ok === n, viejo = resp.mes < mesActual(), h = resp.hecho, g = $('[data-r-guardar]');
    const b = $('[data-r-cuenta]'); b.textContent = `${ok} / ${n} al día`; b.classList.toggle('badge--ok', todo);
    g.classList.toggle('btn--pet', todo); g.classList.toggle('btn--claro', !todo);
    g.disabled = resp.ocupado || !R6.nombre() || !cargado;
    $('[data-r-elegir]').textContent = R6.nombre() ? 'Cambiar carpeta' : 'Elegir carpeta';
    $('[data-r-carpeta]').textContent = R6.nombre() ? `${R6.nombre()} / ${resp.mes} · se guardan solos mientras el Parqueadero esté abierto` : 'Elija la carpeta de Google Drive en este computador.';
    ['[data-r-elegir]', '#r-mes', '#r-excel'].forEach((s) => { $(s).disabled = resp.ocupado; });
    const bb = $('[data-r-borrar]'); bb.hidden = !viejo; bb.textContent = `Borrar fotos de ${resp.mes} en Supabase`; bb.disabled = resp.ocupado || !viejo || h?.mes !== resp.mes;
    $('[data-r-nota]').textContent = !viejo ? 'Las fotos del mes actual siempre quedan en la página.' : bb.disabled ? 'Se habilita al guardar los comprobantes de ese mes sin errores.' : '';
  };
  // Una foto vieja (.jpg) se pasa a WebP; si el navegador no sabe hacerlo, queda como está
  const paraCarpeta = async (blob, foto) => {
    if (/\.webp$/.test(foto)) return { blob, ext: 'webp' };
    const b = await reducirFoto(blob);
    return b.type === 'image/webp' ? { blob: b, ext: 'webp' } : { blob, ext: R6.extDe(blob.type) };
  };
  const pedirPermiso = (si) => { $('#carpeta-permiso').hidden = !si; };
  // todo === true: se acaba de escoger la carpeta. Una vez al día revisa todos los meses con fotos; las demás veces, solo el actual
  const guardarSolo = async (todo) => {
    if (!R6.nombre() || resp.ocupado || !navigator.onLine) return;
    const p = await R6.permiso(); pedirPermiso(p !== 'granted'); if (p !== 'granted' || resp.ocupado) return;
    const cols = 'id, placa, empresa, creado_en, foto, anulado, comprobante_ruta_drive', completo = todo === true || R6.dia() !== hoyStr(), fotos = new Map(); let bien = 0, mal = 0;
    resp.ocupado = true; pintarRespaldo();
    const ronda = async () => {
      const ini = new Date(mesActual() + '-01T00:00:00-05:00').toISOString();
      const l = (await todas(() => { let q = sb.from('parq_mensualidades').select(cols).order('creado_en').order('id'); if (!completo) q = q.gte('creado_en', ini); return q; })).filter((x) => !x.anulado), meses = new Map();
      l.forEach((x) => { const m = hoyStr(x.creado_en).slice(0, 7); meses.set(m, [...(meses.get(m) || []), x]); });
      for (const [mes, pagos] of meses) {
        if (!pagos.some((x) => x.foto)) continue;
        const nombres = R6.nombrar(pagos, mes);
        for (const x of R6.porGuardar(pagos, nombres, R6.hechos(), await R6.enMes(mes))) {
          try {
            if (!fotos.has(x.foto)) { const { data, error } = await sb.storage.from('parq-comprobantes').download(x.foto); if (error) throw error; if (!data?.size) throw new Error('ARCHIVO_VACIO'); fotos.clear(); fotos.set(x.foto, await paraCarpeta(data, x.foto)); } // un pago de varios carros comparte la foto
            const a = fotos.get(x.foto), nombre = `${nombres.get(x.id)}.${a.ext}`;
            await R6.escribir(mes, nombre, a.blob); R6.hechos()[x.id] = { foto: x.foto, nombre }; bien++;
          } catch (e) { if (e?.name === 'NotAllowedError') throw e; mal++; console.warn('[Parqueadero] guardar solo:', x.placa, e); }
        }
      }
      if (completo && !mal) R6.ponerDia(hoyStr());
    };
    try {
      if (navigator.locks) await navigator.locks.request('servisol-parq-carpeta', { ifAvailable: true }, (c) => (c ? ronda() : null)); else await ronda(); // con dos pestañas escribe una sola
      if (mal) decir(`${plural(mal, 'comprobante no se pudo guardar', 'comprobantes no se pudieron guardar')}. Se intenta otra vez en unos minutos.`, true);
      else if (bien) decir(`${plural(bien, 'comprobante guardado solo', 'comprobantes guardados solos')} · ${hora(Date.now())}`);
    } catch (e) {
      console.warn('[Parqueadero] guardar solo:', e);
      if (e?.name === 'NotAllowedError') pedirPermiso(true);
      else decir(e?.name === 'NotFoundError' ? 'No se encontró la carpeta. Si la movió, elíjala de nuevo.' : 'No se pudo guardar solo. Se intenta otra vez en unos minutos.', true);
    } finally { if (bien || completo) await R6.recordar(); resp.ocupado = false; pintarRespaldo(); }
  };
  const respaldar = async () => {
    if (resp.ocupado) return;
    const mes = resp.mes, conExcel = $('#r-excel').checked;
    resp.ocupado = true; resp.hecho = null; decir('Preparando…'); pintarRespaldo();
    try {
      if (!await R6.autorizar()) return decir('El navegador no dio permiso para escribir en la carpeta. Pulse Guardar otra vez y acepte, o elija la carpeta de nuevo.', true);
      await terminarPendiente();
      const l = (await pagosDelMes(mes)).filter((x) => !x.anulado), nombres = R6.nombrar(l, mes), fotos = new Map(), items = [], malos = [];
      l.filter((x) => x.foto).forEach((x) => fotos.set(x.foto, [...(fotos.get(x.foto) || []), x])); // un pago de varios carros comparte la foto
      let van = 0; const total = nombres.size;
      for (const [foto, pagos] of fotos) {
        let a = null, bytes = 0;
        try {
          const { data, error } = await sb.storage.from('parq-comprobantes').download(foto);
          if (error) throw error;
          if (!data?.size) throw new Error('ARCHIVO_VACIO');
          bytes = data.size; a = await paraCarpeta(data, foto);
        } catch (e) { console.warn('[Parqueadero] respaldo:', foto, e); }
        for (const x of pagos) {
          decir(`Guardando ${++van} de ${total}…`);
          const nombre = `${nombres.get(x.id)}.${a?.ext}`;
          try { if (!a) throw new Error('FOTO_NO_LEIDA'); await R6.escribir(mes, nombre, a.blob); items.push({ id: x.id, placa: x.placa, foto, nombre, bytes }); }
          catch (e) { console.warn('[Parqueadero] respaldo:', nombre, e); malos.push(x.placa); }
        }
      }
      let excel = '', excelMal = false;
      if (conExcel) {
        decir('Guardando el Excel…');
        try { await R6.escribir(mes, `Mensuales ${mes}.xlsx`, (await armarExcel(mes)).blob); excel = ' y el Excel'; } catch (e) { console.warn('[Parqueadero] Excel:', e); excelMal = true; }
      }
      const yaArch = l.filter((x) => x.comprobante_archivado_en).length, sinFoto = l.filter((x) => !x.foto && !x.comprobante_archivado_en);
      decir([total ? `${plural(items.length, 'guardado', 'guardados')} en ${mes}${excel}${malos.length ? `, ${malos.length} con error: ${malos.join(', ')}` : ''}.` : `No hay comprobantes por guardar en ${mes}${excel ? '; se guardó el Excel' : ''}.`,
        excelMal && 'El Excel no se pudo guardar: ciérrelo si lo tiene abierto y repita.',
        yaArch && `${plural(yaArch, 'ya estaba archivado', 'ya estaban archivados')}.`, sinFoto.length && `Sin foto: ${sinFoto.map((x) => x.placa).join(', ')}.`].filter(Boolean).join(' '), !!malos.length || excelMal);
      if (items.length && !malos.length && !excelMal && mes < mesActual()) resp.hecho = { mes, items };
    } catch (e) { decir(textoLectura(e), true); }
    finally { resp.ocupado = false; pintarRespaldo(); }
  };
  // Marca en la base los pagos cuya foto ya se borró. El servidor comprueba una por una que la foto no siga guardada.
  const marcarArchivados = (mes, items) => rpc('parq_marcar_comprobantes_archivados', { p_mes: mes, p_items: items.map((x) => ({ pago_id: x.id, ruta_drive: `${mes}/${x.nombre}` })) });
  const terminarPendiente = async () => {
    let p = null; try { p = JSON.parse(localStorage.getItem(PEND)); } catch {}
    if (!p?.items?.length) return;
    const r = await marcarArchivados(p.mes, p.items);
    localStorage.removeItem(PEND);
    if (r.archivados) { cierres = null; await cargar(['ultimos']); }
  };
  const ventanaBorrarFotos = () => {
    const h = resp.hecho; if (!h || h.mes !== resp.mes || h.mes >= mesActual()) return;
    const fotos = new Map(h.items.map((x) => [x.foto, x.bytes]));
    abrir(`<h2 id="dlg-t">Borrar fotos de ${h.mes}</h2><p>Se borran <b>${plural(fotos.size, 'foto', 'fotos')}</b> de Supabase y se liberan cerca de <b>${R6.peso([...fotos.values()].reduce((a, b) => a + b, 0))}</b>. Los pagos conservan todos sus datos.</p>
      <div class="alerta">Antes de seguir, espere a que Google Drive para escritorio termine de sincronizar la carpeta <b>${esc(R6.nombre())} / ${h.mes}</b> (chulo verde).</div>
      <label class="resp__x"><input type="checkbox" data-r-listo> Drive ya terminó: veo el chulo verde</label>
      <p>En Supabase no se puede deshacer.</p>${pie('Borrar fotos')}`, async (f) => {
      if (!$('[data-r-listo]', f).checked) throw new Error('FALTA_SINCRONIZAR');
      if (!await R6.autorizar()) throw new Error('CARPETA_SIN_PERMISO');
      await terminarPendiente(); // por si en un intento anterior se borraron fotos y faltó marcarlas
      // Todo debe seguir igual que al guardar: los mismos pagos, las mismas fotos y los archivos completos en la carpeta
      const ahora = new Map((await pagosDelMes(h.mes)).filter((x) => !x.anulado && x.foto).map((x) => [x.id, x.foto])), suyos = new Map(h.items.map((x) => [x.id, x.foto]));
      const items = h.items.filter((x) => ahora.has(x.id));
      let igual = [...ahora].every(([id, foto]) => suyos.get(id) === foto);
      for (const x of items) if (igual && !await R6.pesoDe(h.mes, x.nombre)) igual = false;
      if (!igual) { resp.hecho = null; pintarRespaldo(); throw new Error('RESPALDO_CAMBIO'); }
      const rutas = [...new Set(items.map((x) => x.foto))], borradas = new Set();
      if (rutas.length) localStorage.setItem(PEND, JSON.stringify({ mes: h.mes, items: items.map(({ id, nombre }) => ({ id, nombre })) }));
      for (let i = 0; i < rutas.length; i += 20) {
        $('.estado', f).textContent = `Borrando ${Math.min(i + 20, rutas.length)} de ${rutas.length}…`;
        const { data, error } = await sb.storage.from('parq-comprobantes').remove(rutas.slice(i, i + 20));
        if (error) console.warn('[Parqueadero] borrar fotos:', error); else (data || []).forEach((x) => borradas.add(x.name)); // solo lo que el servidor confirma
      }
      $('.estado', f).textContent = '';
      const si = items.filter((x) => borradas.has(x.foto)), no = items.filter((x) => !borradas.has(x.foto));
      if (si.length) await marcarArchivados(h.mes, si);
      // Las que no se confirmaron quedan anotadas: si en verdad se borraron y solo se perdió la respuesta, se marcan al reintentar
      if (no.length) localStorage.setItem(PEND, JSON.stringify({ mes: h.mes, items: no.map(({ id, nombre }) => ({ id, nombre })) })); else localStorage.removeItem(PEND);
      resp.hecho = no.length ? { mes: h.mes, items: no } : null;
      decir(`${rutas.length ? `${plural(borradas.size, 'foto borrada', 'fotos borradas')} de Supabase` : 'Esas fotos ya estaban borradas'}.${no.length ? ` Sin confirmar: ${no.map((x) => x.placa).join(', ')}. Pulse Borrar otra vez.` : ' Los pagos quedaron con la referencia de Drive.'}`, !!no.length);
      pintarRespaldo(); cierres = null; await cargar(['ultimos']);
    }, true);
  };
  // No sigue el próximo mes: queda inactiva (no se borra). Si debe, primero tiene que pagar.
  const ventanaEliminar = (m) => {
    const s = mesDe(m), v = valorMes(m), dentro = adentroDe(m.placa);
    if (s.meses) return abrir(`<h2 id="dlg-t">Primero tiene que pagar</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div>
      <div class="alerta alerta--mal">Debe ${meses(s.meses)}${v ? ': ' + plata(v * s.meses) : ''}.</div>
      <p>No puede quedar debiendo. Registre el pago y después sí la puede dejar inactiva.</p>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="button" class="btn btn--rojo" data-pagar-mes="${esc(m.placa)}">Cobrar</button></div>`, null);
    abrir(`<h2 id="dlg-t">¿No sigue el próximo mes?</h2><div class="dlg__placa">${chapa(m.placa)}<b>${esc(m.empresa)}</b></div>
      <p>Queda inactiva: desde la próxima entrada paga como diario.${dentro?.tipo === 'mensual' ? ` <b>Está adentro:</b> si no ha salido, empieza a pagar como diario ${m.vence ? `después del ${fechaDia(m.vence)}` : 'desde ahora'}.` : ''}</p>
      <p class="nota nota--0">Sus datos, sus pagos y las fotos quedan guardados en Inactivas. Si vuelve, se reactiva desde allí.</p>${campoMotivo}${pie('Dejar inactiva')}`, async () => {
      const r = await rpc('parq_retirar_mensual', { p_placa: m.placa, p_motivo: motivo() });
      D = { ...D, mensuales: D.mensuales.filter((x) => x.placa !== m.placa), inactivos: [...(D.inactivos || []).filter((x) => x.placa !== m.placa), r].sort((a, b) => a.placa.localeCompare(b.placa)) };
      pintar(); cargar(['mensuales', 'inactivos']); avisar(`${C.mostrar(m.placa)} quedó inactiva.`, 'ok');
    }, true);
  };
  /* Ficha de una placa inactiva: cuándo y por qué dejó de ser mensual, sus datos y sus pagos */
  const ventanaInactivo = async (placa) => {
    const x = inactivoDe(placa); if (!x) return;
    const m = x.datos || {}, v = valorMes(m);
    const { vigente } = abrir(`<h2 id="dlg-t">Mensual inactiva</h2><div class="dlg__placa">${chapa(x.placa)}<b>${esc(m.empresa)}</b></div>
      <div class="cuadre cuadre--amb">${ic('alerta')}<div><b>Inactiva desde ${esc(cuando(x.retirado_en))}</b><p>${esc(x.retirado_por_nombre)}${x.motivo ? ': ' + esc(x.motivo) : ''}</p></div></div>
      ${linea('Pagaba al mes', v ? plata(v) : 'Sin valor')}${m.vence ? linea('Pagó hasta', fechaDia(m.vence)) : ''}${datosFicha(m)}
      <h3 class="t-sec">Pagos</h3><div class="lista" id="f-pagos"><p class="vacio">Cargando…</p></div>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="button" class="btn btn--rojo" data-reactivar="${esc(x.placa)}">Reactivar</button></div>`, null);
    try {
      const { data, error } = await sb.from('parq_mensualidades').select(colsMes()).eq('placa', x.placa).order('creado_en', { ascending: false }).range(0, 23);
      if (error) throw error;
      if (vigente()) $('#f-pagos').innerHTML = data.length ? data.map((y) => filaMes(y, false)).join('') : '<p class="vacio">No tiene pagos registrados.</p>';
    } catch (e) { if (vigente()) $('#f-pagos').innerHTML = `<p class="vacio">${esc(textoLectura(e))}</p>`; }
  };
  const ventanaReactivar = (placa) => {
    const x = inactivoDe(placa); if (!x) return;
    abrir(`<h2 id="dlg-t">Reactivar mensual</h2><div class="dlg__placa">${chapa(x.placa)}<b>${esc(x.datos?.empresa)}</b></div>
      <p>Vuelve a ser mensual con todos sus datos.</p>
      <label for="r-vence">Próximo pago</label><input id="r-vence" class="campo" type="date" value="${hoyStr()}">
      <p class="nota nota--0">Es el día en que le toca pagar. Si paga hoy, deje la fecha de hoy y regístrele el pago.</p>${pie('Reactivar')}`, async () => {
      const d = $('#r-vence').value; if (!d) throw new Error('FALTA_FECHA_PAGO');
      const r = await rpc('parq_reactivar_mensual', { p_placa: x.placa, p_vence: d });
      D = { ...D, inactivos: (D.inactivos || []).filter((y) => y.placa !== x.placa) };
      ponerMensual(r); avisar(`${C.mostrar(x.placa)} volvió a mensuales.`, 'ok');
    }, true);
  };
  const eventosMensuales = () => {
    $('#m-buscar').addEventListener('input', pintarMensuales);
    $('#m-buscar').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.target.value = ''; pintarMensuales(); } });
    $('#m-buscar-x').addEventListener('click', () => { const i = $('#m-buscar'); i.value = ''; pintarMensuales(); i.focus(); });
    // El buscador queda fijo debajo del encabezado: se mide el encabezado para saber dónde pararlo
    const cab = document.querySelector('.cab');
    if (cab && 'ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--cab-alto', cab.offsetHeight + 'px')).observe(cab);
    $('#m-fempresa').addEventListener('change', pintarMensuales);
    $('#m-excel').addEventListener('click', excelDelMes);
    $('#m-cuenta').addEventListener('click', () => conLoUltimo(['mensuales'], () => ventanaCuenta($('#m-fempresa').value)));
    $('#m-pagar-varios').addEventListener('click', () => ventanaPagoVarios($('#m-fempresa').value));
    $('[data-vista="mensual"]').addEventListener('click', (e) => { const b = e.target.closest('[data-mfiltro]'); if (b) { mFiltro = b.dataset.mfiltro; pintarMensuales(); } });
    document.addEventListener('click', (e) => {
      const pg = e.target.closest('[data-pagar-mes]');
      if (pg) return ventanaPago(pg.dataset.pagarMes);
      const vf = e.target.closest('[data-ver-foto]');
      if (vf && !vf.closest('dialog')) { const x = pagosVistos.get(vf.dataset.verFoto); return x && ventanaFoto(x); }
      if (jefe && e.target.closest('[data-mensual-nuevo]')) return ventanaMensual(null);
      const el = e.target.closest('[data-eliminar-placa]');
      if (jefe && el) { const m = mensualDe(el.dataset.eliminarPlaca); return m && ventanaEliminar(m); }
      const ra = e.target.closest('[data-reactivar]');
      if (jefe && ra) return ventanaReactivar(ra.dataset.reactivar);
      const ia = e.target.closest('[data-inactivo]');
      if (jefe && ia) return ventanaInactivo(ia.dataset.inactivo);
      const b = e.target.closest('[data-mensual]');
      if (b) ventanaFicha(b.dataset.mensual);
    });
  };

  /* =========================================================
     6 · CRÉDITOS: empresas a crédito y sus abonos (solo gerente y administrador)
     ========================================================= */
  let creditoAbierto = null; // id de la empresa con el historial desplegado
  const historiales = new Map(); // empresa id → su historial (se limpia al registrar un abono)
  const saldoDe = (x) => Number(x.saldo || 0);
  const ponerCreditos = (actualizar) => { D = { ...D, creditos: actualizar(D.creditos) }; pintar(); cargar(['creditos']); };
  const pintarCreditos = () => {
    const l = D.creditos;
    $('#cr-lista').innerHTML = !cargado ? '<p class="vacio">Cargando…</p>' : !l.length ? '<p class="vacio">Todavía no hay empresas a crédito.</p>'
      : l.map((x) => {
        const ver = x.id === creditoAbierto;
        return `<div class="tarjeta cr${x.activo ? '' : ' cr--inactiva'}">
          <div class="cr__cab"><b>${esc(x.nombre)}</b>${x.activo ? '' : '<span class="badge">Inactiva</span>'}<button type="button" class="enlace" data-cr-editar="${esc(x.id)}">Editar</button></div>
          ${x.contacto ? `<small>${esc(x.contacto)}</small>` : ''}
          <div class="kpis kpis--tres"><div class="kpi"><small>Placas autorizadas</small><b>${num((x.placas || []).length)}</b></div><div class="kpi"><small>Total causado</small><b>${plata(x.causado)}</b></div><div class="kpi"><small>Total abonado</small><b>${plata(x.abonado)}</b></div></div>
          <div class="resultado"><div><small>Saldo pendiente</small><b class="${saldoDe(x) > 0 ? 'cr__debe' : ''}">${plata(saldoDe(x))}</b></div>
            <button type="button" class="btn btn--pet" data-cr-abono="${esc(x.id)}"${saldoDe(x) > 0 ? '' : ' disabled'}>+ Registrar Abono</button></div>
          <div class="cr__en"><button type="button" class="enlace" data-cr-placas="${esc(x.id)}">Placas autorizadas</button><button type="button" class="enlace" data-cr-historial="${esc(x.id)}">${ver ? 'Ocultar' : 'Ver'} historial</button></div>
          ${ver ? `<div class="lista" id="cr-hist-${esc(x.id)}"><p class="vacio">Cargando…</p></div>` : ''}
        </div>`;
      }).join('');
    if (creditoAbierto) verHistorial(creditoAbierto);
  };
  const filaHistorial = (l) => !l.length ? '<p class="vacio">Sin movimientos.</p>' : l.map((x) => x.tipo === 'abono'
    ? `<div class="fila"><div class="fila__d"><b>${x.anulado ? 'Abono anulado' : `Abono · ${esc(x.medio)}`}</b><small>${esc(cuando(x.fecha))} · ${esc(x.por)} · ${x.recibido_en === 'caja' ? 'Caja del turno' : 'Gerencia'}${x.referencia ? ` · ${esc(x.referencia)}` : ''}</small>${x.observacion ? `<small>${esc(x.observacion)}</small>` : ''}${x.anulado ? `<small>${esc(x.anulado_por)}: ${esc(x.motivo_anulacion)}</small>` : ''}</div><div class="fila__v"><b${x.anulado ? ' class="tachado"' : ''}>${plata(x.valor)}</b></div>${x.anulado ? '' : `<div class="fila__acc"><button type="button" class="borrar" data-anular-abono="${esc(x.id)}" aria-label="Anular el abono de ${plata(x.valor)}">${ic('basura')}</button></div>`}</div>`
    : `<div class="fila">${chapa(x.placa)}<div class="fila__d"><b>${x.estado === 'abierta' ? 'Adentro' : x.anulado ? 'Anulado' : 'Movimiento'}</b><small>${esc(cuando(x.fecha))} · ${esc(x.por)}</small></div><div class="fila__v"><b${x.anulado ? ' class="tachado"' : ''}>${x.valor != null ? plata(x.valor) : '—'}</b></div></div>`
  ).join('');
  const verHistorial = async (id) => {
    const cont = () => $(`#cr-hist-${id}`);
    const cache = historiales.get(id);
    if (cache) { if (cont()) cont().innerHTML = filaHistorial(cache); return; }
    try {
      const l = await rpc('parq_historial_credito', { p_empresa: id });
      historiales.set(id, l);
      if (id === creditoAbierto && cont()) cont().innerHTML = filaHistorial(l);
    } catch (e) { if (id === creditoAbierto && cont()) cont().innerHTML = `<p class="vacio">${esc(textoLectura(e))}</p>`; }
  };
  const ventanaEmpresa = (x) => {
    abrir(`<h2 id="dlg-t">${x ? 'Editar empresa' : 'Nueva empresa'}</h2>
      <label for="ce-nombre">Nombre</label><input id="ce-nombre" class="campo" autocomplete="off" maxlength="80" value="${esc(x?.nombre)}">
      <label for="ce-tarifa">Tarifa por movimiento a crédito</label><input id="ce-tarifa" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata value="${x?.tarifa_credito ? num(Math.round(Number(x.tarifa_credito))) : ''}">
      <label for="ce-contacto">Contacto <small class="opc">(opcional)</small></label><input id="ce-contacto" class="campo" autocomplete="off" maxlength="80" value="${esc(x?.contacto)}">
      ${x ? `<label class="marca"><input type="checkbox" id="ce-activo"${x.activo ? ' checked' : ''}><span>Activa</span></label>` : ''}
      ${pie('Guardar')}`, async () => {
      const nombre = $('#ce-nombre').value.trim(), tarifa = valorDe($('#ce-tarifa'));
      if (!nombre) throw new Error('FALTA_EMPRESA');
      if (tarifa == null) throw new Error('VALOR_NO_VALIDO');
      const r = await rpc('parq_guardar_empresa_credito', { p_id: x?.id || null, p_nombre: nombre, p_tarifa: tarifa, p_contacto: $('#ce-contacto').value, p_activo: x ? $('#ce-activo').checked : true });
      ponerCreditos((l) => [...l.filter((y) => y.id !== r.id),
        { ...r, placas: x?.placas || [], causado: x?.causado || 0, abonado: x?.abonado || 0, saldo: (x?.causado || 0) - (x?.abonado || 0) }].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
      avisar('Empresa guardada.', 'ok');
    }, true);
  };
  // Placas que pueden entrar a crédito con la empresa. Las de antes ya vienen puestas
  const ventanaPlacas = (id) => {
    const x = empresaDe(id); if (!x) return;
    const lista = (l) => l.length ? l.map((p) => `<div class="fila">${chapa(p)}<div class="fila__d"></div><div class="fila__acc"><button type="button" class="borrar" data-quitar-placa="${esc(p)}" aria-label="Quitar ${esc(C.mostrar(p))}">${ic('basura')}</button></div></div>`).join('') : '<p class="vacio">Todavía no tiene placas autorizadas.</p>';
    const { f } = abrir(`<h2 id="dlg-t">Placas autorizadas</h2><p class="nota nota--0"><b>${esc(x.nombre)}</b>. Los empleados solo pueden registrar a crédito estas placas.</p>
      <label for="cp-placa">Agregar placa</label><input id="cp-placa" class="campo chapa-campo" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12" placeholder="ABC-123">
      <p class="estado" role="alert"></p><button type="submit" class="btn btn--pet btn--bloque">Agregar</button>
      <div class="lista" id="cp-lista">${lista(x.placas || [])}</div>
      <div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--claro" data-cerrar>Listo</button></div>`, async () => {
      const p = C.normalizar($('#cp-placa').value); if (!C.valida(p)) throw new Error('PLACA_NO_VALIDA');
      await poner(p, true); $('#cp-placa').value = ''; $('#cp-placa').focus(); return false;
    });
    const poner = async (p, activa) => {
      const l = await rpc('parq_autorizar_placa', { p_empresa: id, p_placa: p, p_activa: activa });
      ponerCreditos((c) => c.map((y) => y.id === id ? { ...y, placas: l } : y));
      if ($('#cp-lista', f)) $('#cp-lista', f).innerHTML = lista(l);
      avisar(`${C.mostrar(p)} ${activa ? 'quedó autorizada' : 'ya no está autorizada'}.`, 'ok');
    };
    f.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-quitar-placa]'); if (!b || b.disabled) return;
      ocupado(b, true);
      try { await poner(b.dataset.quitarPlaca, false); } catch (err) { ocupado(b, false); ponerEstado(f, textoError(err)); }
    });
  };
  const ventanaAnularAbono = (id) => {
    const x = historiales.get(creditoAbierto)?.find((y) => y.id === id); if (!x) return;
    abrir(`<h2 id="dlg-t">Anular abono</h2><p>El abono de ${plata(x.valor)} (${esc(cuando(x.fecha))}) queda anulado y la empresa vuelve a deber esa plata.${x.recibido_en === 'caja' ? ' También se resta del turno que lo recibió.' : ''} No se borra: queda en el historial.</p>${campoMotivo}${pie('Anular abono')}`, async () => {
      await rpc('parq_anular_abono', { p_id: id, p_motivo: motivo() });
      cierres = null; await cargar(['creditos']); avisar('Abono anulado.', 'ok');
    }, true);
  };
  const ventanaAbono = (x) => {
    if (!turnoListo(() => ventanaAbono(x))) return;
    const saldo = saldoDe(x), id = crypto.randomUUID(); // el mismo mientras la ventana esté abierta: si se repite el envío, no se duplica
    const { f } = abrir(`<h2 id="dlg-t">Registrar abono</h2><p class="nota nota--0"><b>${esc(x.nombre)}</b> · saldo pendiente ${plata(saldo)}</p>
      <label for="ab-monto">Monto</label><input id="ab-monto" class="campo campo--num" inputmode="numeric" autocomplete="off" data-plata>
      ${saldo > 0 ? '<button type="button" class="enlace" data-saldar>Saldar deuda completa</button>' : ''}
      ${segMedio(null)}
      ${quienRecibe()}
      <label for="ab-ref">Referencia o comprobante <small class="opc">(opcional)</small></label><input id="ab-ref" class="campo" autocomplete="off" maxlength="100">
      <div data-caja-fecha><label for="ab-fecha">Fecha</label><input id="ab-fecha" class="campo" type="date" max="${hoyStr()}" value="${hoyStr()}"></div>
      <label for="ab-obs">Observación <small class="opc">(opcional)</small></label><input id="ab-obs" class="campo" autocomplete="off" maxlength="300">
      ${pie('Guardar abono')}`, async (fm) => {
      const monto = valorDe($('#ab-monto')), medio = medioDe(fm);
      if (!monto || monto <= 0) throw new Error('VALOR_NO_VALIDO');
      if (!medio) throw new Error('FALTA_MEDIO');
      if (monto > saldo) throw new Error(`ABONO_MAYOR saldo=${Math.max(0, saldo)}`);
      const recibe = $('[data-recibe][aria-pressed="true"]', fm)?.dataset.recibe || 'gerencia';
      const fecha = recibe !== 'caja' && $('#ab-fecha').value && $('#ab-fecha').value !== hoyStr() ? new Date($('#ab-fecha').value + 'T12:00:00-05:00').toISOString() : new Date().toISOString();
      try { await rpc('parq_registrar_abono', { p_id: id, p_empresa: x.id, p_monto: monto, p_medio: medio, p_referencia: $('#ab-ref').value, p_fecha: fecha, p_observacion: $('#ab-obs').value, p_recibido_en: recibe }); }
      catch (err) { if (/ABONO_|SIN_TURNO/.test(err?.message)) cargar(['creditos']); throw err; }
      cierres = null; await cargar(['creditos']); // el saldo lo dice el servidor
      avisar('Abono guardado.', 'ok');
    });
    $('[data-saldar]', f)?.addEventListener('click', () => { $('#ab-monto').value = num(saldo); });
    f.addEventListener('click', (e) => {
      const r = e.target.closest('[data-recibe]'); if (!r) return;
      $$('[data-recibe]', f).forEach((y) => y.setAttribute('aria-pressed', String(y === r)));
      $('[data-caja-fecha]', f).hidden = r.dataset.recibe === 'caja';
    });
  };
  const eventosCreditos = () => {
    document.addEventListener('click', (e) => {
      if (jefe && e.target.closest('[data-credito-nuevo]')) return ventanaEmpresa(null);
      const ed = e.target.closest('[data-cr-editar]');
      if (jefe && ed) { const x = empresaDe(ed.dataset.crEditar); return x && conLoUltimo(['creditos'], () => ventanaEmpresa(empresaDe(x.id))); }
      const ab = e.target.closest('[data-cr-abono]');
      if (jefe && ab) { const x = empresaDe(ab.dataset.crAbono); return x && conLoUltimo(['creditos'], () => { const y = empresaDe(x.id); if (saldoDe(y) > 0) ventanaAbono(y); else avisar('Esa empresa no debe nada.'); }); }
      const pl = e.target.closest('[data-cr-placas]');
      if (jefe && pl) return ventanaPlacas(pl.dataset.crPlacas);
      const aa = e.target.closest('[data-anular-abono]');
      if (jefe && aa) return ventanaAnularAbono(aa.dataset.anularAbono);
      const hs = e.target.closest('[data-cr-historial]');
      if (hs) { const id = hs.dataset.crHistorial; creditoAbierto = creditoAbierto === id ? null : id; pintarCreditos(); }
    });
  };

  /* =========================================================
     5 · TARIFAS
     ========================================================= */
  let tarifasTocadas = false;
  const ejemplo = () => {
    const d = valorDe($('#t-dia-carro')), h = valorDe($('#t-hora-carro')), t = (horas) => plata(C.calcular(0, horas * 3600e3, d, h).total);
    $('#t-ejemplo').innerHTML = d && h ? `<div><small>Carro, 3 horas</small><b>${t(3)}</b></div><div><small>10 horas</small><b>${t(10)}</b></div><div><small>1 día y 5 horas</small><b>${t(29)}</b></div>` : '';
  };
  const llenarTarifas = () => {
    if (tarifasTocadas || !cargado) return;
    const campo = (k, que, txt, v) => `<div><label for="t-${que}-${k}">${txt}</label><input id="t-${que}-${k}" class="campo campo--num" inputmode="numeric" autocomplete="off" maxlength="11" placeholder="Falta" data-plata value="${v ? num(v) : ''}"></div>`;
    $('#t-tipos').innerHTML = Object.entries(TIPOV).map(([k, [i, n]]) => {
      const t = tarifaDe(k);
      return `<fieldset class="t-tipo"><legend>${i} ${n}</legend><div class="dos">${campo(k, 'dia', 'Día', t.dia)}${k === 'objeto' ? '' : campo(k, 'hora', 'Hora', t.hora)}</div>${k === 'objeto' ? '' : `<div class="t-mes">${campo(k, 'mes', 'Mes', t.mes)}</div>`}</fieldset>`;
    }).join('');
    ejemplo();
  };
  const eventosTarifas = () => {
    const f = $('#form-tarifas'), b = $('button[type=submit]', f);
    f.addEventListener('input', () => { tarifasTocadas = true; ponerEstado(f, ''); ejemplo(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const lista = Object.keys(TIPOV).map((k) => ({ vehiculo: k, dia: valorDe($('#t-dia-' + k)), ...(k === 'objeto' ? {} : { hora: valorDe($('#t-hora-' + k)), mes: valorDe($('#t-mes-' + k)) }) }));
      const falta = lista.find((x) => !x.dia || (x.vehiculo !== 'objeto' && (!x.hora || !x.mes)));
      if (falta) return ponerEstado(f, `Falta el valor de: ${tipoV(falta.vehiculo)[1].toLowerCase()}.`);
      if (b.disabled) return;
      ocupado(b, true);
      try {
        const r = await rpc('parq_guardar_tarifas_tipos', { p_tarifas: lista });
        D = { ...D, tarifas: r };
        tarifasTocadas = false; ponerEstado(f, 'Tarifas guardadas.', true); cargar(['tarifas']);
      } catch (err) { ponerEstado(f, textoError(err)); }
      finally { ocupado(b, false); }
    });
  };

  /* ---------- Avisos de mensualidades: la campana y el aviso diario en este celular (solo jefes) ---------- */
  const A = window.ParqAvisos, celu = A.celular({ sb: () => sb, rpc });
  const grupos = () => A.clasificar(D.mensuales, hoyStr(), C.estadoMes);
  const pintarCampana = () => {
    const b = $('#campana'), n = jefe && cargado ? A.cuantos(grupos()) : 0;
    b.hidden = !jefe; $('b', b).hidden = !n; $('b', b).textContent = n > 99 ? '99+' : n;
    b.setAttribute('aria-label', n ? `Avisos de mensualidades: ${n}` : 'Avisos de mensualidades');
  };
  const ventanaAvisos = async () => {
    if (!jefe) return;
    const falla = { candado: `Los avisos necesitan la dirección con candado. <a class="enlace" href="${esc('https://' + location.host + location.pathname)}#avisos">Abrir con candado</a>`,
      inicio: 'En iPhone, toque Compartir → Agregar a inicio, abra Parqueadero desde ese ícono y enciéndalos ahí.',
      navegador: 'Este navegador no recibe avisos. Use Chrome.', bloqueado: 'Los avisos están bloqueados en este navegador. Permítalos en los ajustes del sitio y recargue.' }[A.impide(window)];
    const { f, vigente } = abrir(`<h2 id="dlg-t">Avisos</h2><div data-av-lista><p class="vacio">Cargando…</p></div>
      <div class="av-celu"><label class="marca"><input type="checkbox" data-av-celu disabled><span>Avisarme en este celular</span></label>
      <p class="nota nota--0">${falla || 'Un aviso al día, a las 7 de la mañana, cuando haya algo por cobrar.'}</p></div>
      <p class="estado" role="alert"></p><div class="dlg__acc"><button type="button" class="btn btn--claro btn--bloque" data-cerrar>Cerrar</button></div>`, null);
    const est = $('.estado', f), caja = $('[data-av-celu]', f);
    let avisados = new Map();
    const fila = ({ m, s }) => {
      const u = enlaceWa(m, m.tel_cliente) || enlaceWa(m, m.tel_conductor), ya = avisados.get(m.placa), v = valorMes(m) * Math.max(1, s.meses);
      const cuando = s.faltan < 0 ? `hace ${plural(-s.faltan, 'día', 'días')}${s.k === 'plazo' ? `, con plazo hasta el ${fechaDia(m.plazo)}` : ''}` : s.faltan ? (s.faltan === 1 ? 'mañana' : `en ${s.faltan} días`) : '';
      return `<div class="fila av-f"><button type="button" class="av-ver" data-av-ver="${esc(m.placa)}" aria-label="Ver ${esc(C.mostrar(m.placa))}">${chapa(m.placa)}<small>${[esc(m.empresa), cuando, v && plata(v)].filter(Boolean).join(' · ')}</small></button>
        <span class="av-a">${u ? `<a class="btn btn--chico ${ya ? 'btn--claro' : 'btn--wa'}" href="${esc(u)}" target="_blank" rel="noopener" data-av-avisar="${esc(m.placa)}" aria-label="${ya ? 'Avisar otra vez' : 'Avisar'} por WhatsApp a ${esc(C.mostrar(m.placa))}">${ya ? 'Otra vez' : 'Avisar'}</a>` : '<small>Sin celular</small>'}${ya != null ? `<small>Avisado hoy${ya ? ' · ' + esc(ya.split(' ')[0]) : ''}</small>` : ''}</span></div>`;
    };
    const lista = () => {
      const g = grupos();
      $('[data-av-lista]', f).innerHTML = [['Deben', g.deben], ['Vencen hoy', g.hoy], [`Vencen en ${A.DIAS} días o menos`, g.pronto]].filter((x) => x[1].length)
        .map(([t, l]) => `<h3 class="t-sec">${t} <small>${l.length}</small></h3><div class="lista">${l.map(fila).join('')}</div>`).join('') || '<p class="vacio">Nadie debe ni está por vencer.</p>';
    };
    f.addEventListener('click', (e) => {
      const v = e.target.closest('[data-av-ver]'); if (v) return ventanaFicha(v.dataset.avVer);
      const a = e.target.closest('[data-av-avisar]'); if (!a) return;
      const pl = a.dataset.avAvisar; if (avisados.has(pl)) return; // el enlace abre WhatsApp solo
      rpc('parq_avisos_avisado', { p_placa: pl }).then(() => { avisados.set(pl, yo.nombre); if (vigente()) lista(); }).catch((err) => { if (vigente()) est.textContent = `No quedó marcado como avisado: ${textoError(err)}`; });
    });
    caja.addEventListener('change', async () => {
      const si = caja.checked; caja.disabled = true; est.textContent = '';
      try { await (si ? celu.encender() : celu.apagar()); avisar(si ? 'Avisos encendidos. Le llegó uno de prueba.' : 'Avisos apagados en este celular.', 'ok'); }
      catch (err) { if (vigente()) est.textContent = textoError(err); }
      if (vigente()) await leer();
    });
    const leer = async () => {
      const s = await celu.actual();
      const r = await rpc('parq_avisos_estado', { p_endpoint: s?.endpoint || null });
      if (!vigente()) return;
      avisados = new Map(r.avisados.map((x) => [x.placa, x.por])); caja.checked = !!s && r.mio; caja.disabled = !!falla; lista();
    };
    const listo = cargar(['mensuales']); // lo que otro jefe haya cobrado
    try { await listo; if (vigente()) { lista(); await leer(); } }
    catch (err) { if (vigente()) { lista(); est.textContent = sinInstalar(err) ? ERRORES.AVISOS_SIN_INSTALAR : textoError(err); } }
  };
  const iniciarAvisos = () => {
    // Un empleado en un celular que usaba un jefe: aquí ya no llegan los avisos
    if (!jefe) return void celu.apagar().catch(() => {});
    $('#campana').addEventListener('click', ventanaAvisos);
    const deAviso = () => { if (location.hash !== '#avisos') return; history.replaceState(null, '', location.pathname + location.search); ventanaAvisos(); };
    navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data === 'ver-avisos') ventanaAvisos(); });
    window.addEventListener('hashchange', deAviso); deAviso();
  };

  /* ---------- Arranque ---------- */
  Z.sesion({ etiqueta: 'Parqueadero', app: 'parqueadero', cache: 'parq_', sinSenal: true, antesDeSalir: salir, alSalir: () => { if (yo) Q.borrarFoto(); },
    alEntrar: async (cliente, p, j) => {
      if (yo) return location.reload(); // entró otra vez porque la sesión se había vencido
      sb = cliente; yo = p; jefe = j;
      const sale = localStorage.getItem('parq_salir') === p.id; localStorage.removeItem('parq_salir');
      await iniciarApp();
      if (sale) $('#cuenta-menu [data-salir]').click(); // recargó después de hacer el cierre
    } });
  // Para abrir sin señal. Es el mismo de los avisos de mensualidades: una página solo puede tener uno
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw-avisos.js', { scope: './parqueadero.html' }).catch((e) => console.warn('[Parqueadero] sin modo sin señal', e));
})();
