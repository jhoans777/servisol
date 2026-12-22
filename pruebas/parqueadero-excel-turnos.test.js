const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../js/parqueadero/excel-turnos.js'), X = require('../js/parqueadero/excel.js');
const t = (persona, dia, x = {}) => ({ persona, dia, tipo: 'turno', como: 'empleado', inicia: '06:00', termina: '18:00', horario: 'Día', orden: 1, ...x });
const NOCHE = { inicia: '18:00', termina: '06:00', horario: 'Noche' };
const datos = { mes: '2027-01', titulo: 'Turnos de prueba', horarios: [{ id: 'D', nombre: 'Día', inicia: '06:00', termina: '18:00' }, { id: 'T', nombre: 'Tarde', inicia: '14:00', termina: '22:00' }],
  gente: [{ id: 'a', nombre: 'Ana', fijo: 'Día' }, { id: 'b', nombre: 'Beto', fijo: '' }], textoHoras: (h) => `${h.inicia} a ${h.termina}`, cuenta: () => true,
  agenda: [t('a', '2027-01-01'), t('a', '2027-01-03'), { persona: 'a', dia: '2027-01-04', tipo: 'libre' }, t('a', '2027-01-20'), t('b', '2027-01-02', NOCHE), t('b', '2027-01-05'), t('b', '2027-01-05', { ...NOCHE, orden: 2 }), t('b', '2027-01-06', { falto: true })] };
const col = (h, x) => h.columnas.findIndex((c) => c.t === x);
test('las horas de cada quincena suman las del mes', () => {
  const [q1, q2, mes, cod] = E.hojas(datos), h = (x, i) => x.filas[i][col(x, 'Horas')].v;
  assert.deepEqual([h(q1, 0), h(q2, 0), h(mes, 0)], [24, 12, 36]); assert.deepEqual([h(q1, 1), h(q2, 1), h(mes, 1)], [36, 0, 36]);
  assert.equal(q1.columnas.length - q2.columnas.length, -1); assert.equal(q2.nombre, '16 al 31'); assert(cod.filas.some((f) => f[0].v === 'Tarde' && f[3] === 8));
});
test('casillas con color, fijo, doble turno, falta y domingos', () => {
  const [q1] = E.hojas(datos), [a, b, pie] = q1.filas;
  assert.equal(a[0], 'Ana (fijo: Día)'); assert.equal(a[1].v, 'D'); assert.match(a[1].fondo, /^#/); assert.equal(a[4].v, 'L'); assert.equal(b[5].v, 'D + N'); assert.equal(b[6].v, 'F');
  assert.equal(a[col(q1, 'Dom/Festivo')], 2); // 1 de enero y domingo 3
  assert.equal(pie[1].v, 'Faltan 3'); assert.equal(q1.columnas[1].t, 'Vie 1 F'); assert(q1.columnas[3].fondo);
});
test('festivos de Colombia', () => {
  for (const d of ['2027-01-11', '2027-03-25', '2027-03-26', '2026-12-25', '2026-11-16']) assert(E.festivo(d), d);
  assert(!E.festivo('2027-01-06'));
});
test('el libro se arma', () => assert(X.libro(E.hojas(datos)).length > 5000));
