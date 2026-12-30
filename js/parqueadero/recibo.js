/* Servisol Group · Parqueadero: el texto de los recibos de los carros diarios (sin pantalla).
   Recibo de entrada: se entrega al registrar y se recoge al salir.
   Recibo de pago: sale siempre al cobrar.
   Se imprime en rollo de 80 mm (js/tiquete-termico.js); los renglones caben también en 58 mm (32 letras).
   Cada recibo es una lista de renglones:
     { t: 'texto', c: true (centrado), g: true (letra grande), n: true (negrilla) }
     { logo: 'servi10' }               el logo de EDS Servi 10 (js/parqueadero/logo-servi10.js); en el mensaje va el nombre
     { raya: true }                    línea punteada
     { a: 'Entró', b: '12 dic 7:42 a. m.' }   dato a la izquierda y valor a la derecha
   La misma lista sirve para la vista previa en pantalla, para la impresora y para el mensaje de WhatsApp (mensaje).
   La tolerancia de 15 minutos no aparece. No es factura de venta. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const C = nodo ? require('./cobro.js') : raiz.ParqCobro;
  const EMPRESA = nodo ? require('../empresa.js') : raiz.SERVISOL_EMPRESA;
  const T = () => (nodo ? require('../tiquete-termico.js') : raiz.TiqueteTermico);
  // La firma va solo en el papel: en el mensaje de WhatsApp no sale
  const firmar = (titulo, quien, firma) => [{ raya: true, papel: true }, ...T().espacioFirma(titulo, quien, firma).map((r) => ({ ...r, papel: true }))];
  const ANCHO = 32;
  const TZ = { timeZone: 'America/Bogota' };

  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const plata = (n) => '$' + num(n);
  const numero = (n) => n == null ? '' : String(n).padStart(6, '0');
  const fecha = (t) => new Date(t).toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ');
  const hora = (t) => new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }).replace(/ | /g, ' ');
  // "Juan Pérez Gómez" → "Juan P."
  const corto = (n) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0] || ''; };
  const TIPO = { carro: 'Carro', moto: 'Moto', mula: 'Mula', trailer: 'Tráiler', objeto: 'Objeto o carpa' };

  // Hecho sin internet: todavía no tiene número; sale el código provisional (OFF-XXXX)
  const encabezado = (titulo, { numero: n, codigo_sin_senal: prov }) => [
    { logo: 'servi10', nombre: 'EDS Servi 10' },
    ...EMPRESA.servi10.map((t, i) => ({ t, c: true, ...(i ? {} : { n: true }) })),
    { t: 'Parqueadero', c: true, n: true },
    { raya: true },
    { t: titulo, c: true, n: true },
    ...(n != null ? [{ t: `N.° ${numero(n)}`, c: true, g: true, n: true }] : prov ? [{ t: prov, c: true, g: true, n: true }, { t: 'Código provisional', c: true }] : []),
    { raya: true },
  ];
  // La placa en grande; un objeto no tiene placa: qué es y quién lo deja
  const queEs = (e) => e.vehiculo === 'objeto'
    ? [{ t: e.objeto || 'Objeto', c: true, g: true, n: true }, { a: 'Lo deja', b: e.nombre || '' }]
    : [{ t: C.mostrar(e.placa), c: true, g: true, n: true }, { a: 'Vehículo', b: TIPO[e.vehiculo] || 'Carro' }];

  /* Al entrar. tarifa: { dia, hora } del tipo de vehículo. firma: { trazos, nombre } de quien está conectado (js/firma.js) */
  const entrada = (e, tarifa = {}, firma = null) => [
    ...encabezado('RECIBO DE ENTRADA', e),
    ...queEs(e),
    { a: 'Entró', b: fecha(e.entrada_en) },
    { a: '', b: hora(e.entrada_en) },
    { a: 'Registró', b: corto(e.entrada_por_nombre) },
    { raya: true },
    ...(e.vehiculo === 'objeto'
      ? [{ t: `Tarifa: ${plata(tarifa.dia)} por día` }]
      : [{ t: `Tarifa: ${plata(tarifa.dia)} el día` }, ...(tarifa.hora ? [{ t: `o ${plata(tarifa.hora)} la hora (menos de 10 h)` }] : [])]),
    ...firmar('Registrado por', e.entrada_por_nombre, firma),
    { raya: true },
    { t: 'Presente este recibo para retirar su vehículo.', c: true },
    { t: 'Si lo pierde, se le pedirá la cédula de quien retira el vehículo.', c: true },
    { t: 'No respondemos por objetos dejados dentro del vehículo que no se hayan declarado al ingresar.', c: true },
    { t: 'No es factura de venta', c: true },
  ];

  /* Al cobrar la salida. Si el cobro se cambió a mano, solo se muestra el total que pagó */
  const pago = (e, firma = null) => {
    const en = Date.parse(e.entrada_en), sa = Date.parse(e.salida_en);
    const igual = !e.corregido && !e.cobro_anulado && e.calculado != null && Number(e.calculado) === Number(e.cobrado);
    const detalle = [], vd = Number(e.valor_dia || 0), vhr = Number(e.valor_hora || 0);
    if (igual && e.dias) detalle.push({ a: `${e.dias} ${e.dias === 1 ? 'día' : 'días'} x ${plata(vd)}`, b: plata(e.dias * vd) });
    if (igual && e.horas) {
      const vh = Math.min(e.horas * vhr, vd);
      detalle.push({ a: `${e.horas} ${e.horas === 1 ? 'hora' : 'horas'}${vh < e.horas * vhr ? ' (tope 1 día)' : ` x ${plata(vhr)}`}`, b: plata(vh) });
    }
    return [
      ...encabezado('RECIBO DE PAGO', e),
      ...queEs(e),
      { a: 'Entró', b: `${fecha(en)} ${hora(en)}` },
      { a: 'Salió', b: `${fecha(sa)} ${hora(sa)}` },
      { a: 'Tiempo', b: C.tiempo(sa - en) },
      { raya: true },
      ...detalle,
      ...(e.cobro_anulado ? [{ t: 'COBRO ANULADO', c: true, g: true, n: true }] : [{ a: 'TOTAL', b: plata(e.cobrado), g: true, n: true }]),
      { a: 'Pagó con', b: e.medio || '' },
      { a: 'Cobró', b: corto(e.salida_por_nombre) },
      ...(e.recibo_perdido ? [{ raya: true }, { t: 'Sin recibo de entrada. Retiró:', c: true }, { t: e.retira_nombre, c: true, n: true }, { t: `C.C. ${e.retira_cedula}`, c: true }] : []),
      ...firmar('Cobrado por', e.salida_por_nombre, firma),
      { raya: true },
      { t: 'Gracias por su visita.', c: true },
      { t: 'No es factura de venta', c: true },
    ];
  };

  /* Como texto plano, renglón por renglón (para pruebas y para una impresora sencilla) */
  const partir = (t, w) => {
    const out = []; let l = '';
    for (const p of String(t).split(/\s+/)) {
      if (!l) l = p; else if ((l + ' ' + p).length <= w) l += ' ' + p; else { out.push(l); l = p; }
    }
    out.push(l); return out;
  };
  const texto = (lista) => lista.flatMap((r) => {
    if (r.logo || r.firma) return [];
    if (r.raya) return ['-'.repeat(ANCHO)];
    if (r.a != null) {
      const a = String(r.a), b = String(r.b ?? ''), hueco = ANCHO - a.length - b.length;
      return hueco >= 1 ? [a + ' '.repeat(hueco) + b] : [a, ' '.repeat(Math.max(0, ANCHO - b.length)) + b];
    }
    return partir(r.t, ANCHO).map((l) => r.c ? ' '.repeat(Math.max(0, Math.floor((ANCHO - l.length) / 2))) + l : l);
  }).join('\n');

  /* Para enviarlo por WhatsApp: lo grande va en *negrilla* y las rayas quedan como renglón en blanco */
  const mensaje = (lista) => {
    const out = [], fuerte = (r, t) => (r.g ? `*${t}*` : t);
    for (const r of lista) {
      if (r.papel) continue;
      if (r.logo) out.push(`*${r.nombre}*`);
      else if (r.raya) out.push('');
      else if (r.a === '') out[out.length - 1] += ` ${r.b}`; // la hora, debajo de la fecha en el papel
      else if (r.a != null) out.push(fuerte(r, `${r.a}: ${r.b}`));
      else out.push(fuerte(r, r.t));
    }
    return out.join('\n').trim();
  };

  const api = { entrada, pago, texto, mensaje, numero, ANCHO };
  if (nodo) module.exports = api;
  else raiz.ParqRecibo = api;
})(typeof window !== 'undefined' ? window : globalThis);
