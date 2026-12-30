/* Servisol Group · Tirillas para la impresora térmica (sin pantalla).
   Mientras llega la impresora se imprimen con el navegador. Papel de 58 mm (32 letras) o 80 mm (42 letras).
   Cada tirilla es una lista de renglones, igual que los recibos del Parqueadero (js/parqueadero/recibo.js):
     { t: 'texto', c: true (centrado), g: true (letra grande), n: true (negrilla) }
     { raya: true }                      línea punteada
     { a: 'Efectivo', b: '$ 20.000' }    dato a la izquierda y valor a la derecha
     { qr: 'https://…' }                 código QR (necesita js/qr.js; en texto plano no sale)
     { logo: true }                      el logo de Servicom en blanco y negro (js/logo-termico.js); { logo: 'servi10' } el de EDS Servi 10 (js/parqueadero/logo-servi10.js). En texto plano no sale
     { firma: 'M x y L x y…' }           firma dibujada (necesita js/firma.js; en texto plano no sale)
   Plantillas:
     consignacion(d)  la que se grapa con la plata (lleva el código CON-LLEN-… o CON-PARQ-…)
     cierre(d)        el cierre del turno
     remision(d)      la remisión del conductor (js/remisiones/tiquete.js)
     despacho(d)      la remisión del Llenadero (js/llenadero/remision.js)
   sencillo(lista) quita tildes, ñ, ³ y ° para las impresoras que los cambian por símbolos raros.
   Con copia: true sale la marca *** COPIA ***. No son factura de venta.
   Cualquier otra página (por ejemplo Remisiones) puede usar texto(), html() e imprimir() con su propia lista. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const EMPRESA = (nodo ? require('./empresa.js') : raiz.SERVISOL_EMPRESA) || { nombre: 'Servisol Group', lineas: [] };
  const LOGO = (cual) => (cual === 'servi10' ? (nodo ? require('./parqueadero/logo-servi10.js') : raiz.LOGO_SERVI10) : nodo ? require('./logo-termico.js') : raiz.LOGO_TERMICO);
  const ANCHO_MM = 58;
  const LETRAS = { 58: 32, 80: 42 };
  const TZ = { timeZone: 'America/Bogota' };
  const anchoDe = (mm) => LETRAS[mm] || LETRAS[ANCHO_MM];

  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const plata = (n) => (Number(n) < 0 ? '-$ ' : '$ ') + num(Math.abs(Number(n || 0)));
  const numero = (n) => n == null ? '' : String(n).padStart(6, '0');
  const fecha = (t) => new Date(t).toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ');
  const hora = (t) => new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }).replace(/ | /g, ' ');
  const fechaHora = (t) => t ? `${fecha(t)} ${hora(t)}` : '';
  const corto = (n) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0] || ''; };
  const sinNeg = (n) => Math.max(0, Number(n || 0));

  /* Ancho del papel: lo configura el administrador por punto (71). ancho() lo dice; ancho(80) lo cambia */
  let mmActual = ANCHO_MM;
  const ancho = (mm) => { if (LETRAS[mm]) mmActual = Number(mm); return mmActual; };

  // Nombre del lugar en el papel
  const LUGARES = { llenadero: 'LLENADERO DE AGUA', parqueadero: 'PARQUEADERO' };
  const lugarDe = (s) => LUGARES[String(s || '').toLowerCase()] || String(s || '').toUpperCase();
  const FRANJAS = { dia: 'Dia', noche: 'Noche' };
  const turnoDe = (d) => [d.turno != null && d.turno !== '' ? (/^\d+$/.test(String(d.turno)) ? `N.° ${d.turno}` : d.turno) : '', FRANJAS[d.franja] || ''].filter(Boolean).join(' · ');
  const ESTADOS = { pendiente: 'PENDIENTE DE VERIFICAR', confirmada: 'CONFIRMADA', con_diferencia: 'CON DIFERENCIA', anulada: 'ANULADA' };

  const encabezado = (sede, titulo, codigo, copia) => [
    { t: EMPRESA.nombre.toUpperCase(), c: true, g: true, n: true },
    ...(sede ? [{ t: lugarDe(sede), c: true, n: true }] : []),
    ...(EMPRESA.lineas || []).slice(0, 2).map((t) => ({ t, c: true })),
    { raya: true },
    ...(copia ? [{ t: '*** COPIA ***', c: true, g: true, n: true }] : []),
    { t: titulo, c: true, n: true },
    ...(codigo ? [{ t: codigo, c: true, g: true, n: true }] : []),
    { raya: true },
  ];
  // Espacio en blanco para firmar con esfero, encima de cada raya: 4 renglones, unos 15 mm
  const paraFirmar = () => Array.from({ length: 4 }, () => ({ t: ' ' }));
  const firmas = () => [
    ...paraFirmar(), { t: '______________________' }, { t: 'Entrega' },
    ...paraFirmar(), { t: '______________________' }, { t: 'Recibe' },
  ];
  /* La firma registrada de quien imprime (o el espacio para firmar a mano) con su nombre debajo. `quien`: el que hizo el trabajo.
     Pueden ser distintos: la firma lleva siempre el nombre de su dueño */
  const espacioFirma = (titulo, quien, firma) => [
    ...(firma ? [{ firma: firma.trazos }] : paraFirmar()),
    { t: '______________________________', c: true },
    { t: firma && quien && firma.nombre !== quien ? `Firma: ${firma.nombre}` : `${titulo}${firma || quien ? `: ${firma?.nombre || quien}` : ''}`, c: true },
  ];
  const pie = () => [{ raya: true }, { t: 'No es factura de venta', c: true }];
  const responsable = (nombre, cedula) => [{ t: `Responsable: ${nombre || ''}` }, ...(cedula ? [{ a: 'C.C.', b: cedula }] : [])];

  /* La que se grapa con la plata.
     d: { sede, codigo, turno (número), franja, fecha, responsable, cedula, valor (total), saldoAnterior (la parte de turnos viejos),
          base, esperado (efectivo neto del turno), previo, queda, saldoAntes, saldoQueda, abonos: [{ turno, franja, abierto_en, valor }],
          medio, comprobante, estado, observacion, nota, anulado, motivo, copia }
     Sin `esperado` es una consignación que solo paga turnos anteriores. */
  const consignacion = (d) => {
    const valor = Number(d.valor || 0), viejo = Number(d.saldoAnterior || 0), delTurno = d.esperado != null, estado = d.anulado ? 'anulada' : d.estado || 'pendiente';
    const turno = turnoDe(d), abonos = d.abonos || [];
    return [
      ...encabezado(d.sede, 'CONSIGNACION', d.codigo || (d.numero == null ? '' : `N.° ${numero(d.numero)}`), d.copia),
      ...(turno ? [{ a: 'Turno', b: turno }] : []),
      { a: 'Fecha', b: fecha(d.fecha) },
      { a: 'Hora', b: hora(d.fecha) },
      ...responsable(d.responsable, d.cedula),
      { raya: true },
      ...(delTurno ? [
        ...(Number(d.base) ? [{ a: 'Base (no se consigna)', b: plata(d.base) }] : []),
        { a: 'Efectivo esperado', b: plata(d.esperado) },
        { a: 'Consignado previo', b: plata(d.previo) },
        { raya: true },
      ] : []),
      { t: 'CONSIGNADO AHORA', c: true, n: true },
      { t: plata(valor), c: true, g: true, n: true },
      ...(viejo && delTurno ? [{ a: 'De este turno', b: plata(valor - viejo) }, { a: 'De turnos anteriores', b: plata(viejo) }] : []),
      { raya: true },
      ...(delTurno ? [Number(d.queda) < 0 ? { a: 'Sobrante', b: plata(sobrante(d.queda, valor - viejo)), n: true } : { a: 'Saldo pendiente', b: plata(d.queda), n: true }] : []),
      ...(abonos.length ? [{ t: 'Abona a turnos anteriores:', n: true }, ...abonos.map((x) => ({ a: `${turnoDe(x)} ${fecha(x.abierto_en)}`, b: plata(x.valor) }))] : []),
      ...(viejo || Number(d.saldoAntes) ? [{ a: 'Saldo anterior', b: plata(d.saldoQueda), n: true }] : []),
      { raya: true },
      ...(d.medio ? [{ a: 'Destino', b: d.medio }] : []),
      ...(d.comprobante ? [{ a: 'Comprobante', b: d.comprobante }] : []),
      ...(d.nota ? [{ t: `Nota: ${d.nota}` }] : []),
      { t: ESTADOS[estado] || estado, c: true, n: true, ...(d.anulado ? { g: true } : {}) },
      ...(d.anulado && d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : []),
      ...(!d.anulado && d.observacion ? [{ t: `Observacion: ${d.observacion}` }] : []),
      ...firmas(),
      ...pie(),
    ];
  };

  // Lo que se consignó de más. Si los gastos ya pasaban el efectivo, esa parte no es sobrante
  const sobrante = (queda, valor) => Math.max(0, Math.min(-Number(queda || 0), valor));
  /* Diferencia del conteo de los cierres de antes del 71: 'Cuadra exacto', 'Todo consignado', 'Faltan $ x' o 'Sobran $ x' */
  const diferencia = (pendiente, contado, consignado) => {
    const x = Number(contado || 0) - Number(pendiente || 0);
    if (x === 0) return Number(pendiente || 0) === 0 && Number(consignado || 0) > 0 ? 'Todo consignado' : 'Cuadra exacto';
    return `${x < 0 ? 'Faltan' : 'Sobran'} ${plata(Math.abs(x))}`;
  };

  /* d: { sede, turno, franja, abrio, abiertoEn, cerro, cerradoEn, participantes, lecturas: { ini, fin, m3, descuadre } (llenadero),
          efectivo, transferencias, tarjeta, credito, administracion, gastos, base, consignaciones: [{ numero, codigo, valor, saldo_anterior, anulado }],
          pendiente, saldo: true (cierre del 71: lo que falta queda como saldo) | contado (cierres de antes), motivo, copia } */
  const cierre = (d) => {
    const lista = (d.consignaciones || []).filter((k) => !k.anulado).map((k) => ({ ...k, valor: Number(k.valor || 0) - Number(k.saldo_anterior || 0) })).sort((a, b) => a.numero - b.numero);
    const neto = Number(d.efectivo || 0) - Number(d.gastos || 0);
    const consignado = lista.reduce((s, k) => s + k.valor, 0);
    const pendiente = d.pendiente != null ? Number(d.pendiente) : neto - consignado;
    const contado = d.contado == null ? null : Number(d.contado);
    const l = d.lecturas, turno = turnoDe(d);
    const deMas = pendiente < 0 ? lista.reduce((s, k) => s + sobrante(k.foto?.queda, k.valor), 0) : 0, gastosDeMas = pendiente < 0 && neto - consignado < 0 ? Math.max(0, -pendiente - deMas) : 0;
    return [
      ...encabezado(d.sede, 'CIERRE DE TURNO', '', d.copia),
      ...(turno ? [{ a: 'Turno', b: turno }] : []),
      ...(d.participantes?.length > 1 ? [{ t: `En el turno: ${d.participantes.join(', ')}` }] : []),
      { a: 'Abrio', b: corto(d.abrio) },
      { a: '', b: fechaHora(d.abiertoEn) },
      { a: 'Cerro', b: /autom/i.test(d.cerro || '') ? 'Automatico' : corto(d.cerro) },
      { a: '', b: fechaHora(d.cerradoEn) },
      ...(l ? [{ raya: true },
        ...(l.ini != null ? [{ a: 'Lectura inicial', b: num(l.ini) }] : []),
        ...(l.fin != null ? [{ a: 'Lectura final', b: num(l.fin) }] : []),
        ...(l.ini != null && l.fin != null ? [{ a: 'Marco el medidor', b: `${num(l.fin - l.ini)} m3` }] : []),
        ...(l.m3 != null ? [{ a: 'Agua despachada', b: `${num(l.m3)} m3` }] : []),
        ...(l.descuadre != null ? [{ a: 'Diferencia', b: `${l.descuadre > 0 ? '+' : ''}${num(l.descuadre)} m3`, n: true }] : [])] : []),
      { raya: true },
      { a: 'Efectivo', b: plata(d.efectivo) },
      { a: 'Transferencias', b: plata(d.transferencias) },
      ...(d.tarjeta != null ? [{ a: 'Tarjeta', b: plata(d.tarjeta) }] : []),
      ...(d.credito != null ? [{ a: 'Credito', b: plata(d.credito) }] : []),
      ...(Number(d.administracion) ? [{ a: 'Cobro administracion', b: plata(d.administracion) }] : []),
      { a: 'Gastos', b: plata(d.gastos) },
      ...(Number(d.base) ? [{ a: d.entrega ? 'Base (se queda)' : 'Base (no se consigna)', b: plata(d.base) }] : []),
      // entrega (Parqueadero): no se consigna; el cierre dice cuánto efectivo se entrega
      ...(d.entrega ? [{ raya: true }, { t: neto < 0 ? 'GASTOS SOBRE EL EFECTIVO' : 'EFECTIVO PARA ENTREGAR', c: true, n: true }, { t: plata(Math.abs(neto)), c: true, g: true, n: true }, ...(d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : [])] : [
      { a: 'Efectivo esperado', b: plata(neto), n: true },
      { raya: true },
      { t: 'Consignaciones', n: true },
      ...(lista.length ? lista.map((k) => ({ a: k.codigo || `#${numero(k.numero)}`, b: plata(k.valor) })) : [{ t: 'Ninguna' }]),
      // Se anuló después de cerrar: el cierre queda como fue y se dice la diferencia
      ...(d.consignado != null && Number(d.consignado) !== consignado ? [{ a: 'Anulada despues', b: plata(Number(d.consignado) - consignado) }] : []),
      { a: 'Total consignado', b: plata(d.consignado ?? consignado), n: true },
      { raya: true },
      ...(d.saldo ? [
        ...(gastosDeMas ? [{ t: 'GASTOS SOBRE EL EFECTIVO', c: true, n: true }, { t: plata(gastosDeMas), c: true, g: true, n: true }] : []),
        ...(!gastosDeMas || deMas ? [{ t: pendiente < 0 ? 'SOBRANTE' : 'SALDO PENDIENTE', c: true, n: true },
          { t: plata(gastosDeMas ? deMas : Math.abs(pendiente)), c: true, g: true, n: true }] : []),
        ...(d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : []),
      ] : [
        { a: 'Pendiente mano', b: plata(pendiente), n: true },
        ...(contado == null ? [] : [
          { a: 'Contado mano', b: plata(sinNeg(contado)), n: true },
          { t: diferencia(pendiente, contado, consignado), c: true, g: true, n: true },
          ...(d.motivo && contado !== pendiente ? [{ t: `Motivo: ${d.motivo}` }] : []),
        ]),
      ]),
      ]),
      { raya: true },
      ...firmas(),
      ...pie(),
    ];
  };

  /* El servicio (remisión): el tiquete que se le da al cliente.
     d: { numero, provisional, fecha, salida, cliente, direccion, ciudad, conductor, placa, km, items: [{ servicio, cantidad, unidad }],
          observaciones, recibe, cedula, firmada, lineas (encabezado de Ajustes), qr, firma: { trazos, nombre } de quien lo imprime, copia, anulada } */
  const remision = (d) => [
    { logo: true },
    ...(d.lineas?.length ? d.lineas : [0, 1, 4].map((i) => EMPRESA.lineas?.[i]).filter(Boolean)).map((t, i) => ({ t, c: true, ...(i ? {} : { n: true }) })),
    { raya: true },
    ...(d.copia ? [{ t: '*** COPIA ***', c: true, g: true, n: true }] : []),
    { t: 'SERVICIO', c: true, n: true },
    { t: d.numero ? `No. ${d.numero}` : d.provisional, c: true, g: true, n: true },
    ...(d.numero && d.provisional ? [{ t: `Provisional ${d.provisional}`, c: true }] : []),
    ...(d.numero ? [] : [{ t: 'Número provisional: el oficial se asigna al enviarse.', c: true }]),
    ...(d.anulada ? [{ t: '*** ANULADA ***', c: true, g: true, n: true }] : []),
    { raya: true },
    { a: 'Fecha', b: fecha(d.fecha) },
    { a: 'Hora de entrega', b: hora(d.fecha) },
    ...(d.salida ? [{ a: 'Hora de salida', b: hora(d.salida) }] : []),
    { t: 'Cliente:' }, { t: d.cliente, n: true },
    ...(d.direccion || d.ciudad ? [{ t: `Obra: ${[d.direccion, d.ciudad].filter(Boolean).join(', ')}` }] : []),
    { a: 'Conductor', b: d.conductor },
    { a: 'Placa', b: d.placa },
    ...(d.km != null ? [{ a: 'Km al salir', b: num(d.km) }] : []),
    { raya: true },
    ...d.items.map((i) => ({ a: i.servicio, b: `${num(i.cantidad)} ${i.unidad}`, n: true })),
    { raya: true },
    ...(d.observaciones ? [{ t: `Obs: ${d.observaciones}` }, { raya: true }] : []),
    ...espacioFirma('Despachado por', d.conductor, d.firma),
    ...(d.firmada ? [{ t: 'Firmada en el celular', c: true }] : [...paraFirmar(), { t: '____________________________' }, { t: 'Recibe (firma)' }]),
    { t: `Nombre: ${d.recibe || '____________________'}` },
    { t: `C.C.: ${d.cedula || '______________________'}` },
    ...(d.qr ? [{ qr: d.qr }] : []),
    ...pie(),
  ];

  /* La remisión del Llenadero.
     d: { numero, fecha: '28/12/2026', entrega, salida, senor, ciudad, conductor, placa, m3, valor, descripcion, observaciones,
          despacho (quien despachó), firma: { trazos, nombre } de quien la imprime } */
  const despacho = (d) => {
    const E = EMPRESA.servisol || {}, otro = d.firma && d.despacho && d.firma.nombre !== d.despacho;
    // Un dato largo va en su propio renglón; vacío, queda la raya para escribirlo a mano
    const dato = (a, b) => (b ? (`${a} ${b}`.length > LETRAS[80] ? [{ t: `${a}:` }, { t: b, n: true }] : [{ a, b }]) : [{ a, b: '____________________' }]);
    return [
      { logo: true },
      { t: String(E.razon || EMPRESA.nombre).toUpperCase(), c: true, n: true },
      ...(E.nit ? [{ t: `NIT ${E.nit}`, c: true, n: true }] : []),
      { t: 'LLENADERO DE AGUA', c: true, n: true },
      { t: [E.direccion, d.ciudad].filter(Boolean).join(' - '), c: true },
      ...(E.telefonos?.length ? [{ t: `Tel. ${E.telefonos.join(' - ')}`, c: true }] : []),
      { raya: true },
      { t: 'REMISIÓN DE DESPACHO', c: true, n: true },
      { t: `No. ${d.numero || 'pendiente'}`, c: true, g: true, n: true },
      { raya: true },
      { a: 'Fecha', b: d.fecha },
      ...(d.entrega ? [{ a: 'Hora entrega', b: d.entrega }] : []),
      ...(d.salida ? [{ a: 'Hora salida', b: d.salida }] : []),
      { t: 'Empresa / Señor(es):' }, { t: d.senor || '______________________________', n: true },
      ...dato('Conductor', d.conductor),
      { a: 'PLACA', b: d.placa || '__________', g: true, n: true },
      { raya: true },
      { t: d.descripcion || 'Suministro de agua' },
      { a: 'Cantidad', b: `${num(d.m3)} m³`, n: true },
      { raya: true },
      { a: 'TOTAL', b: plata(d.valor), g: true, n: true },
      { raya: true },
      ...(d.observaciones ? [{ t: `Obs: ${d.observaciones}` }] : []),
      ...(otro ? dato('Despachó', d.despacho) : []),
      ...espacioFirma('Despachado por', d.despacho, d.firma),
      ...paraFirmar(),
      { t: '______________________________', c: true },
      { t: 'Recibido por (firma y sello)', c: true },
      { raya: true },
      { t: 'Documento de control interno de despacho. No reemplaza la factura electrónica de venta.', c: true },
    ];
  };

  // Sin tildes ni signos raros: "Señor, 5 m³ · 30 °C" → "Senor, 5 m3 - 30 oC"
  const CAMBIOS = { '³': '3', '²': '2', '°': 'o', 'º': 'o', 'ª': 'a', '·': '-', '–': '-', '—': '-', '−': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...' };
  const plano = (t) => String(t ?? '').replace(/[³²°ºª·–—−“”‘’…]/g, (c) => CAMBIOS[c]).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e\n]/g, ' ');
  const sencillo = (lista) => lista.map((r) => ({ ...r, ...(r.t != null ? { t: plano(r.t) } : {}), ...(r.a != null ? { a: plano(r.a), b: plano(r.b) } : {}) }));

  /* ---------- Texto plano (pruebas y una impresora sencilla) ---------- */
  const partir = (t, w) => {
    const out = []; let l = '';
    for (const p of String(t).split(/\s+/)) {
      for (let q = p; q; q = q.slice(w)) { // una palabra más larga que el renglón se corta
        const pedazo = q.slice(0, w);
        if (!l) l = pedazo; else if ((l + ' ' + pedazo).length <= w) l += ' ' + pedazo; else { out.push(l); l = pedazo; }
        if (q.length <= w) break;
      }
    }
    out.push(l); return out;
  };
  const texto = (lista, ancho = anchoDe(mmActual)) => lista.flatMap((r) => {
    if (r.raya) return ['-'.repeat(ancho)];
    if (r.qr || r.firma || r.logo) return [];
    if (r.a != null) {
      const a = String(r.a), b = String(r.b ?? ''), hueco = ancho - a.length - b.length;
      return hueco >= 1 ? [a + ' '.repeat(hueco) + b] : [...partir(a, ancho), ...partir(b, ancho).map((x) => ' '.repeat(Math.max(0, ancho - x.length)) + x)];
    }
    return partir(r.t, ancho).map((l) => r.c ? ' '.repeat(Math.max(0, Math.floor((ancho - l.length) / 2))) + l : l);
  }).join('\n');

  /* ---------- Pantalla e impresión del navegador ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const ESTILO = '.recibo{max-width:280px;margin:12px auto;padding:14px 12px;background:#fff;color:#111;border-radius:4px;box-shadow:0 0 0 1px #ccc;font:12px/1.4 Consolas,ui-monospace,monospace;overflow-wrap:anywhere}'
    + '.recibo .r-c{text-align:center}.recibo .r-g{font-size:17px}.recibo .r-n{font-weight:700}'
    + '.recibo .r-dos{display:flex;justify-content:space-between;gap:8px}.recibo .r-dos span:last-child{text-align:right}'
    + '.recibo hr{border:0;border-top:1px dashed #888;margin:6px 0}';
  const estilo = () => {
    if (typeof document === 'undefined' || document.getElementById('tt-estilo')) return;
    const s = document.createElement('style'); s.id = 'tt-estilo'; s.textContent = ESTILO; document.head.appendChild(s);
  };
  const html = (lista) => {
    estilo();
    return `<div class="recibo"${mmActual >= 80 ? ' style="max-width:360px"' : ''}>${lista.map((r) => {
      const k = `${r.c ? ' r-c' : ''}${r.g ? ' r-g' : ''}${r.n ? ' r-n' : ''}`;
      return r.raya ? '<hr>' : r.logo ? (LOGO(r.logo) ? `<img class="r-logo" src="${LOGO(r.logo).png}" width="${LOGO(r.logo).ancho}" height="${LOGO(r.logo).alto}" alt="${LOGO(r.logo).nombre}" style="display:block;width:${LOGO(r.logo).ancho / 8}mm;max-width:100%;height:auto;margin:0 auto 6px">` : '') : r.firma ? `<svg class="r-firma" viewBox="0 0 50 14" style="display:block;width:50mm;max-width:80%;margin:6px auto -8px" role="img" aria-label="Firma">${raiz.Firma ? raiz.Firma.svg(r.firma, 1, 1, 48, 12, 0.5, '#000') : ''}</svg>` : r.qr ? `<div class="r-qr" style="width:104px;margin:8px auto">${(nodo ? require('./qr.js') : raiz.ServisolQR).svg(r.qr)}</div>` : r.a != null ? `<div class="r-dos${k}"><span>${esc(r.a)}</span><span>${esc(r.b)}</span></div>` : `<div class="${k.trim()}">${String(r.t).trim() ? esc(r.t) : '&nbsp;'}</div>`;
    }).join('')}</div>`;
  };
  // Los rollos de 80 mm imprimen 72 mm: con 68 mm de texto y los márgenes no se corta a los lados
  const imprimir = (lista, { anchoMm = mmActual } = {}) => {
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(fr);
    const d = fr.contentDocument;
    d.open();
    d.write(`<!doctype html><html><head><meta charset="utf-8"><style>@page { size: ${anchoMm}mm auto; margin: 2mm }body{margin:0;width:${anchoMm >= 80 ? 68 : anchoMm - 4}mm;font:${anchoMm >= 80 ? 11 : 10}px/1.35 Consolas,ui-monospace,monospace;color:#000}
      .recibo{all:unset;display:block;max-width:none!important}.r-c{text-align:center}.r-g{font-size:15px}.r-n{font-weight:700}.r-dos{display:flex;justify-content:space-between;gap:6px}.r-dos span:last-child{text-align:right}hr{border:0;border-top:1px dashed #000;margin:4px 0}</style></head><body>${html(lista)}</body></html>`);
    d.close();
    // El logo tiene que estar listo antes de abrir la impresión; si falla, sale sin él
    const listo = Promise.all([...d.images].map((i) => i.decode().catch(() => {})));
    setTimeout(async () => { await Promise.race([listo, new Promise((ok) => setTimeout(ok, 1500))]); fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); }, 100);
  };

  const api = { ANCHO_MM, LETRAS, anchoDe, ancho, logo: LOGO, lugarDe, consignacion, cierre, remision, despacho, espacioFirma, sencillo, diferencia, texto, html, imprimir, numero, plata };
  if (nodo) module.exports = api;
  else raiz.TiqueteTermico = api;
})(typeof window !== 'undefined' ? window : globalThis);
