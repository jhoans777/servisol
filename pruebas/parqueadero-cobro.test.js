// Ejecutar: node --test pruebas/parqueadero-cobro.test.js
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/parqueadero/cobro.js');
const H = 3600e3;
const total = (ms, hora = 2000) => C.calcular(0, ms, 20000, hora).total;

test('cobro por horas y por días', () => {
  assert.equal(total(0), 2000, 'lo mínimo es una hora');
  assert.equal(total(H), 2000);
  assert.equal(total(H + 1000), 4000, 'la hora empezada cuenta completa');
  assert.equal(total(3 * H + 20 * 60e3), 8000);
  assert.equal(total(9 * H), 18000);
  assert.equal(total(10 * H - 1000, 1500), 15000, 'antes de 10 horas, por horas');
  assert.equal(total(10 * H, 1500), 20000, 'desde las 10 horas, el día');
  assert.equal(total(10 * H, null), 20000, 'el día no necesita el valor de la hora');
  assert.equal(total(34 * H - 1000, 1500), 35000);
  assert.equal(total(34 * H, 1500), 40000, 'un día y 10 horas son dos días');
  assert.equal(total(9 * H, 3000), 20000, 'las horas no pasan de un día');
  assert.equal(total(24 * H - 1000), 20000);
  assert.equal(total(24 * H), 20000);
  assert.equal(total(29 * H), 30000);
  assert.equal(total(24 * H + 15 * H), 40000);
  assert.equal(total(48 * H), 40000);
  assert.equal(total(-5 * H), 2000, 'reloj del celular atrasado');
});
test('sin valor de la hora no se inventa un total', () => {
  assert.equal(total(3 * H, null), null);
  assert.equal(total(48 * H, null), 40000);
});
test('placas', () => {
  assert.equal(C.normalizar(' abc-123 '), 'ABC123');
  assert.equal(C.normalizar('r/40457'), 'R40457');
  ['ABC123', 'ABC12D', 'R40457', 'S21069', 'RS50561'].forEach((p) => assert.ok(C.comun(p), p));
  ['AB', 'ABC12', 'SVNV161', ''].forEach((p) => assert.ok(!C.comun(p), p));
  assert.equal(C.mostrar('ABC123'), 'ABC-123');
  assert.equal(C.mostrar('R40457'), 'R-40457');
});
test('tiempo', () => {
  assert.equal(C.tiempo(29 * H), '1 día y 5 h');
  assert.equal(C.tiempo(2 * H + 10 * 60e3), '2 h 10 min');
});
