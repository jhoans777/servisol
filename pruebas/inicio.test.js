/* Inicio del administrador: fechas del filtro, estados y textos. Datos inventados. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../js/inicio.js');
const HOY = '2026-12-22';
const datos = () => ({
  desde: HOY, hasta: HOY, hoy: HOY, generado_en: '2026-12-22T15:00:00Z',
  llenadero: { ok: true, despachos: 0, m3: 0, contado: 0, contado_m3: 0, credito: 0, credito_m3: 0, abonos: 0, deuda: 1250000, vendido_30: 0, turno: null, medidor: null, cierres_revisar: null },
  parqueadero: { ok: false, error: '42P01' },
  personal: { ok: true, en_turno: { llenadero: 1, parqueadero: 2, ruta: 0, servi10: 1, total: 4 }, nomina: 5, bomberos: 2, novedades: { vacaciones: 1, incapacidades: 0 } },
  nomina: { ok: true, total: 900000, pagado: 0, sin_valor: 1, al_dia: 3, pendientes: 1, con_deuda: 1, quincenas_debidas: 2, proximo_pago: '2026-12-30', bomberos_total: null },
  servi10: { ok: true, bomberos: 2, inv_disponible: true, productos: 3, agotados: ['Aceite <b>'], bajos: [{ nombre: 'Agua', stock: 2, minimo: 5 }], sin_conteo: ['Gaseosa'] },
});

test('el período: día, mes y rango', () => {
  assert.deepEqual(I.rango({ modo: 'dia' }, HOY), { desde: HOY, hasta: HOY, texto: 'Hoy' });
  assert.equal(I.rango({ modo: 'dia', dia: '2026-12-23' }, HOY).error, 'Escoja hoy o un día anterior.');
  assert.deepEqual(I.rango({ modo: 'mes' }, HOY), { desde: '2026-12-01', hasta: HOY, texto: 'Diciembre 2026' }); // el mes en curso va hasta hoy
  assert.equal(I.rango({ modo: 'mes', mes: '2024-02' }, HOY).hasta, '2024-02-29');
  assert.equal(I.rango({ modo: 'rango', desde: '2026-11-30', hasta: '2026-12-02' }, HOY).texto, '30 nov 2026 a 2 dic 2026');
  assert.match(I.rango({ modo: 'rango', desde: '2026-12-05', hasta: '2026-12-02' }, HOY).error, /antes/);
  assert.ok(I.rango({ modo: 'rango', desde: '2026-02-31', hasta: HOY }, HOY).error);
  assert.ok(I.rango({ modo: 'rango', desde: '', hasta: HOY }, HOY).error);
});
test('el día cambia a medianoche de Colombia, no de Londres', () => {
  assert.equal(I.hoyCo(Date.parse('2026-12-23T04:59:00Z')), '2026-12-22');
  assert.equal(I.hoyCo(Date.parse('2026-12-23T05:00:00Z')), '2026-12-23');
});
test('los meses pasan bien de un año a otro', () => assert.deepEqual(I.ultimosMeses('2027-01-10', 3), ['2027-01', '2026-12', '2026-11']));
test('cargando, cero y sin datos se distinguen', () => {
  assert.match(I.cuerpo('llenadero', null, 'Hoy'), /Cargando…/);
  const l = I.cuerpo('llenadero', datos(), 'Hoy');
  assert.match(l, /\$ 0/); assert.match(l, /Sin datos/); assert.match(l, /\$ 1\.250\.000/);
  assert.match(I.cuerpo('parqueadero', datos(), 'Hoy'), /Sin datos/);
});
test('los errores se dicen en palabras', () => {
  assert.match(I.errorTexto({ code: 'PGRST202' }), /66-inicio/);
  assert.match(I.errorTexto({ message: 'SIN_PERMISO' }), /solo para administradores/);
  assert.match(I.errorTexto(new Error('Failed to fetch')), /internet/);
});

const b = (nombre, fecha, tramos, activo = true) => ({ fecha, turno_id: 't', tramos: tramos.map(([desde, hasta]) => ({ desde, hasta })), s10_bomberos: { nombre, activo } });
const estacion = () => ({
  cuadro: [b('Zoe <b>', HOY, [['06:00', '14:00']]), b('Ana', HOY, [['10:00', '14:00'], ['16:00', '20:00']]), b('Beto', HOY, [['14:00', '22:00']]), b('Retirado', HOY, [['06:00', '14:00']], false), { fecha: HOY, turno_id: null, novedad: 'DES', tramos: null, s10_bomberos: { nombre: 'Libre', activo: true } }],
  celadores: [{ dia: '2026-12-21', nombre: 'Celso', falto: false, inicia: '22:00', termina: '06:00' }, { dia: HOY, nombre: 'Faltón', falto: true, inicia: '22:00', termina: '06:00' }],
});
test('Servi 10: quién está en la estación según la hora de Colombia', () => {
  const en = (h) => I.enEstacion(estacion(), Date.parse(`${HOY}T${h}:00-05:00`)).map((x) => x.nombre);
  assert.deepEqual(en('11:00'), ['Ana', 'Zoe <b>']); assert.deepEqual(en('14:00'), ['Beto'], 'el que sale a las 2 ya no está');
  assert.deepEqual(en('15:00'), ['Beto'], 'turno partido: en el descanso no está'); assert.deepEqual(en('17:00'), ['Ana', 'Beto']);
  assert.deepEqual(en('05:59'), ['Celso'], 'el celador entró anoche'); assert.deepEqual(en('23:00'), []);
});
test('Servi 10: lista, sin turnos y sin datos se distinguen; el inventario ya no sale', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${HOY}T11:00:00-05:00`) });
  const d = datos(); d.estacion = estacion(); const h = I.cuerpo('servi10', d, 'Hoy');
  assert.match(h, /En la estación ahora/); assert.match(h, /Zoe &lt;b&gt;<\/b><small>hasta las/); assert.ok(!/nventario|Aceite/.test(h));
  d.estacion = { cuadro: [], celadores: [{ dia: HOY, nombre: 'Celso', falto: false, inicia: '06:00', termina: '18:00' }] }; assert.match(I.cuerpo('servi10', d, 'Hoy'), /Celso[\s\S]*no tienen turnos puestos hoy/);
  d.estacion = null; assert.match(I.cuerpo('servi10', d, 'Hoy'), /Sin datos/);
});

test('Llenadero resumido: agua, plata que entró y créditos del mes', () => {
  const d = datos(); Object.assign(d.llenadero, { m3: 120, despachos: 9, contado: 300000, abonos: 200000, cierres_revisar: 2 }); d.creditosMes = 750000;
  const h = I.cuerpo('llenadero', d, 'Hoy');
  assert.match(h, /Agua despachada<\/dt><dd>120 m³/); assert.match(h, /Plata que entró<\/dt><dd>\$ 500\.000<small>contado \$ 300\.000 · créditos \$ 200\.000/); assert.match(h, /Diciembre 2026[\s\S]*\$ 750\.000<small>Todavía deben \$ 1\.250\.000/);
  assert.ok(!/Cierres|Medidor|Turno|consignar|30 días/i.test(h));
  d.creditosMes = null; assert.match(I.cuerpo('llenadero', d, 'Hoy'), /Sin datos/);
});
test('Parqueadero: solo carros adentro y lo que ingresó', () => {
  const d = datos(); d.parqueadero = { ok: true, efectivo_periodo: 100000, mensuales_valor: 350000, adentro: 7, turno: null }; d.ingresoParq = 510000;
  const h = I.cuerpo('parqueadero', d, 'Hoy'); assert.match(h, /Plata que ingresó<\/dt><dd>\$ 510\.000/); assert.match(h, /Carros adentro[\s\S]*<dd>7/); assert.ok(!/caja|350\.000|100\.000/i.test(h));
  d.ingresoParq = null; assert.match(I.cuerpo('parqueadero', d, 'Hoy'), /Plata que ingresó<\/dt><dd><span class="sin">Sin datos/); // si falla, no dice $ 0
});
test('un rango largo se pide por partes, sin días repetidos ni perdidos', () => {
  assert.deepEqual(I.partes(HOY, HOY), [[HOY, HOY]]);
  const p = I.partes('2023-12-20', '2026-12-22'); assert.equal(p.length, 2); assert.equal(p[0][0], '2023-12-20'); assert.equal(p[1][1], '2026-12-22');
  assert.equal(Date.parse(p[1][0]) - Date.parse(p[0][1]), 864e5);
});
