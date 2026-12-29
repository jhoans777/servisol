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
  assert.match(l, /\$ 0/); assert.match(l, /Sin datos/); assert.match(l, /\$ 1\.250\.000/); assert.match(l, /Acumulado total/);
  assert.match(I.cuerpo('parqueadero', datos(), 'Hoy'), /Sin datos/);
});
test('cierres por revisar: cuánto deben los turnos cerrados', () => {
  const a = datos(); Object.assign(a.llenadero, { cierres_revisar: 2, saldo_cerrados: 45000 });
  assert.match(I.cuerpo('llenadero', a, 'Hoy'), /Turnos cerrados que deben \$ 45\.000 por consignar/);
  Object.assign(a.llenadero, { cierres_revisar: 0, saldo_cerrados: 0 });
  assert.match(I.cuerpo('llenadero', a, 'Hoy'), /Ningún turno cerrado debe plata/);
});
test('si falla la nómina, el personal se sigue viendo (y al revés)', () => {
  const a = datos(); a.nomina = { ok: false };
  assert.match(I.cuerpo('personal', a, 'Hoy'), /5 en nómina general · 2 en Servi 10/);
  const b = datos(); b.personal = { ok: false };
  assert.match(I.cuerpo('personal', b, 'Hoy'), /\$ 900\.000/);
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

test('Parqueadero: lo de administración va aparte de la caja y suma en el total', () => {
  const d = datos(); d.parqueadero = { ok: true, efectivo_periodo: 100000, mensuales_valor: 350000, mensuales_placas: 1, adentro: 0, turno: null, administracion: { carros: 2, efectivo: 40000, transferencia: 20000, tarjeta: 0 } };
  const h = I.cuerpo('parqueadero', d, 'Hoy');
  assert.match(h, /Contado en total<\/dt><dd>\$ 140\.000/); assert.match(h, /Caja de turnos<\/dt><dd>\$ 100\.000/); assert.match(h, /Administración \/ Gerencia<\/dt><dd>\$ 40\.000/); assert.match(h, /\$ 350\.000/);
  delete d.parqueadero.administracion; assert.match(I.cuerpo('parqueadero', d, 'Hoy'), /Contado que debió quedar<\/dt><dd>\$ 100\.000/);
});
