const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../js/parqueadero/excel-turnos.js'), X = require('../js/parqueadero/excel.js');
const t = (persona, dia, x = {}) => ({ persona, dia, tipo: 'turno', como: 'empleado', inicia: '06:00', termina: '18:00', horario: 'Día', orden: 1, ...x });
const NOCHE = { inicia: '18:00', termina: '06:00', horario: 'Noche' };
const datos = { mes: '2027-01', titulo: 'Turnos de prueba', gente: [{ id: 'a', nombre: 'Ana', fijo: 'Día' }, { id: 'b', nombre: 'Beto', fijo: '' }], cuenta: () => true,
  agenda: [t('a', '2027-01-01'), t('a', '2027-01-03'), { persona: 'a', dia: '2027-01-04', tipo: 'libre' }, t('a', '2027-01-20'), t('b', '2027-01-02', NOCHE), t('b', '2027-01-05'), t('b', '2027-01-05', { ...NOCHE, orden: 2 }), t('b', '2027-01-06', { falto: true })] };
const col = (h, x) => h.columnas.findIndex((c) => c.t === x);
test('los turnos de cada quincena suman las del mes', () => {
  const [q1, q2, , res, mes] = E.hojas(datos), h = (x, i) => x.filas[i][col(x, 'Turnos')].v;
  assert.deepEqual([h(q1, 0), h(q2, 0), h(mes, 0), h(res, 0)], [2, 1, 3, 3]); assert.deepEqual([h(q1, 1), h(q2, 1), h(mes, 1), h(res, 1)], [3, 0, 3, 3]);
  assert.equal(q2.nombre, '16 al 31'); assert.equal(q2.columnas.filter((x) => /^(Lun|Mar|Mié|Jue|Vie|Sáb|Dom) /.test(x.t)).length, 16);
});
test('cada cuadro dice el puesto y la hora; color, fijo, doble turno, falta y domingos', () => {
  const [q1, q2, , res] = E.hojas(datos), [a, b, pie] = q1.filas;
  assert.equal(a[0].v, 'Ana (fijo)'); assert.equal(res.filas[0][0].v, 'Ana (fijo: Día)'); assert.equal(a[1].v, 'Parqueadero\n6 am a 6 pm'); assert.match(a[1].fondo, /^#/); assert.equal(a[4].v, 'Descansa'); assert.equal(b[5].v, 'Parqueadero\n6 am a 6 pm\nParqueadero\n6 pm a 6 am'); assert.deepEqual([a.alto, b.alto], [undefined, 66]); assert.equal(b[6].v, 'No vino');
  assert.equal(res.filas[0][col(res, 'Domingos y festivos')].v, 2); // 1 de enero y domingo 3
  assert.equal(pie[1].v, 'Faltan 3'); assert.equal(q1.columnas[1].t, 'Vie 1'); assert(q1.columnas[1].fondo === q1.columnas[3].fondo && q1.columnas[1].fondo !== q1.columnas[2].fondo);
  assert(col(q1, 'Faltas') > 0); assert.equal(col(q2, 'Faltas'), -1); assert.equal(col(q1, 'Vacaciones'), -1); // sin columnas en cero
});
test('por quincena: horario, día por día y resumen, solo con sus días', () => {
  const l = E.hojas({ ...datos, qui: 1 }); assert.deepEqual(l.map((h) => h.nombre), ['Horario', 'Día por día', 'Resumen']);
  const [, dia, res] = l; assert.equal(dia.filas.length, 15); assert.equal(dia.filas[0][0].v, 'Viernes 1'); assert.equal(dia.filas[0][1].v, 'Ana'); assert.equal(dia.filas[0][col(dia, 'Parqueadero 6 pm a 6 am')].v, 'FALTA');
  assert.equal(dia.filas[3][col(dia, 'Descansan')].v, 'Ana'); assert.match(dia.filas[5][col(dia, 'No están')].v, /^Beto \(falt/); assert.equal(res.filas[0][col(res, 'Turnos')].v, 2);
});
test('el de la bomba sale solo como Celador, y el celador del parqueadero como Parqueadero', () => {
  const c = (dia, puesto, x) => t('b', dia, { como: 'celador', puesto, ...x }), agenda = [c('2027-01-01', 'bomba'), c('2027-01-02', 'bomba', NOCHE), c('2027-01-03', 'parqueadero', NOCHE), t('b', '2027-01-04', { inicia: '14:00', termina: '22:30' })];
  const [q, dia] = E.hojas({ ...datos, qui: 1, agenda });
  assert.deepEqual(q.filas[1].slice(1, 5).map((x) => x.v), ['Celador\n6 am a 6 pm', 'Celador\n6 pm a 6 am', 'Parqueadero\n6 pm a 6 am', 'Parqueadero\n2 pm a 10:30 pm']);
  assert.deepEqual(dia.columnas.slice(1, 5).map((x) => x.t), ['Parqueadero 6 am a 6 pm', 'Celador 6 am a 6 pm', 'Parqueadero 6 pm a 6 am', 'Celador 6 pm a 6 am']);
  assert.equal(dia.filas[2][3].v, 'Beto'); assert(X.libro([q]).length > 3000);
});
test('festivos de Colombia', () => {
  for (const d of ['2027-01-11', '2027-03-25', '2027-03-26', '2026-12-25', '2026-11-16']) assert(E.festivo(d), d);
  assert(!E.festivo('2027-01-06'));
});
test('el libro se arma', () => assert(X.libro(E.hojas(datos)).length > 5000));
