const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../js/parqueadero/excel-turnos.js'), X = require('../js/parqueadero/excel.js');
const t = (persona, dia, x = {}) => ({ persona, dia, tipo: 'turno', como: 'empleado', inicia: '06:00', termina: '18:00', horario: 'Día', orden: 1, ...x });
const NOCHE = { inicia: '18:00', termina: '06:00', horario: 'Noche' };
const datos = { mes: '2027-01', titulo: 'Turnos de prueba', gente: [{ id: 'a', nombre: 'Ana', fijo: 'Día' }, { id: 'b', nombre: 'Beto', fijo: '' }], cuenta: () => true,
  agenda: [t('a', '2027-01-01'), t('a', '2027-01-03'), { persona: 'a', dia: '2027-01-04', tipo: 'libre' }, t('a', '2027-01-20'), t('b', '2027-01-02', NOCHE), t('b', '2027-01-05'), t('b', '2027-01-05', { ...NOCHE, orden: 2 }), t('b', '2027-01-06', { falto: true })] };
const col = (h, x) => h.columnas.findIndex((c) => c.t === x);
const res = (x) => E.hojas({ ...datos, ...x }).find((h) => h.nombre === 'Resumen');
test('los turnos de cada quincena suman los del mes', () => {
  const [q1, q2, m] = [res({ qui: 1 }), res({ qui: 2 }), res({})], h = (x, i) => x.filas[i][col(x, 'Turnos')].v;
  assert.deepEqual([h(q1, 0), h(q2, 0), h(m, 0)], [2, 1, 3]); assert.deepEqual([h(q1, 1), h(q2, 1), h(m, 1)], [3, 0, 3]);
  assert.deepEqual(E.hojas(datos).map((x) => x.nombre), ['1 al 15', '16 al 31', 'Día por día', 'Resumen']);
  assert(col(q1, 'Faltas') > 0); assert.equal(col(q2, 'Faltas'), -1); assert.equal(col(q1, 'Vacaciones'), -1); // sin columnas en cero
  assert.equal(m.filas[0][0].v, 'Ana (fijo: Día)'); assert.equal(m.filas[0][col(m, 'Domingos y festivos')].v, 2); // 1 de enero y domingo 3
});
test('el horario: un día por columna, y cada cuadro con nombre, puesto y hora', () => {
  const [q1, q2] = E.hojas(datos), [fecha, a, b] = q1.filas;
  assert.deepEqual([q1.columnas.length, q2.columnas.length, q1.columnas[0].t, fecha[0].v, q2.filas[0][0].v], [15, 16, 'VIERNES', '01/01/2027', '16/01/2027']);
  assert.equal(a[0].v, 'ANA\nPARQUEADERO\n6:00 AM A 6:00 PM'); assert.equal(a[1].v, 'ANA\nSIN TURNO');
  assert.deepEqual([a[3].v, a[3].fondo], ['ANA\nDESCANSO', '#ffff00']); assert.equal(a[0].fondo, undefined);
  assert.equal(b[4].v, 'BETO\nPARQUEADERO\n6:00 AM A 6:00 PM\nPARQUEADERO\n6:00 PM A 6:00 AM'); assert.deepEqual([a.alto, b.alto], [48, 78]); assert.equal(b[5].v, 'BETO\nNO VINO');
});
test('por quincena: horario, día por día y resumen, solo con sus días', () => {
  const l = E.hojas({ ...datos, qui: 1 }); assert.deepEqual(l.map((h) => h.nombre), ['Horario', 'Día por día', 'Resumen']);
  const [, dia, res] = l; assert.equal(dia.filas.length, 15); assert.equal(dia.filas[0][0].v, 'Viernes 1'); assert.equal(dia.filas[0][1].v, 'Ana'); assert.equal(dia.filas[0][col(dia, 'Parqueadero 6 pm a 6 am')].v, 'FALTA');
  assert.equal(dia.filas[3][col(dia, 'Descansan')].v, 'Ana'); assert.match(dia.filas[5][col(dia, 'No están')].v, /^Beto \(falt/); assert.equal(res.filas[0][col(res, 'Turnos')].v, 2);
});
test('el de la bomba sale solo como Celador, y el celador del parqueadero como Parqueadero', () => {
  const c = (dia, puesto, x) => t('b', dia, { como: 'celador', puesto, ...x }), agenda = [c('2027-01-01', 'bomba'), c('2027-01-02', 'bomba', NOCHE), c('2027-01-03', 'parqueadero', NOCHE), t('b', '2027-01-04', { inicia: '14:00', termina: '22:30' })];
  const [q, dia] = E.hojas({ ...datos, qui: 1, agenda });
  assert.deepEqual(q.filas[2].slice(0, 4).map((x) => x.v.slice(5)), ['CELADOR\n6:00 AM A 6:00 PM', 'CELADOR\n6:00 PM A 6:00 AM', 'PARQUEADERO\n6:00 PM A 6:00 AM', 'PARQUEADERO\n2:00 PM A 10:30 PM']);
  assert.deepEqual(dia.columnas.slice(1, 5).map((x) => x.t), ['Parqueadero 6 am a 6 pm', 'Celador 6 am a 6 pm', 'Parqueadero 6 pm a 6 am', 'Celador 6 pm a 6 am']);
  assert.equal(dia.filas[2][3].v, 'Beto'); assert(X.libro([q]).length > 3000);
});
test('festivos de Colombia', () => {
  for (const d of ['2027-01-11', '2027-03-25', '2027-03-26', '2026-12-25', '2026-11-16']) assert(E.festivo(d), d);
  assert(!E.festivo('2027-01-06'));
});
test('el libro se arma', () => assert(X.libro(E.hojas(datos)).length > 5000));
