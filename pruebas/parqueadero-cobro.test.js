// Ejecutar: node --test pruebas/parqueadero-cobro.test.js
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/parqueadero/cobro.js');
const H = 3600e3;
const total = (ms, hora = 2000) => C.calcular(0, ms, 20000, hora).total;

test('cobro por horas y por días', () => {
  assert.equal(total(0), 2000, 'lo mínimo es una hora');
  assert.equal(total(H), 2000);
  assert.equal(total(H + 15 * 60e3), 2000, '15 minutos de tolerancia');
  assert.equal(total(H + 15 * 60e3 + 1000), 4000, 'pasada la tolerancia, la hora empezada cuenta completa');
  assert.equal(total(2 * H + 15 * 60e3), 4000, '2 h 15 min son 2 horas');
  assert.equal(total(2 * H + 16 * 60e3), 6000, '2 h 16 min son 3 horas');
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
  assert.equal(total(24 * H + 15 * 60e3), 20000, 'un día y 15 minutos es un día');
  assert.equal(total(24 * H + 16 * 60e3), 22000);
  assert.equal(total(24 * H + 15 * H), 40000);
  assert.equal(total(48 * H), 40000);
  assert.equal(total(-5 * H), 2000, 'reloj del celular atrasado');
});
test('mensualidades: meses y estado', () => {
  assert.equal(C.masMeses('2027-01-31', 1, 31), '2027-02-28');
  assert.equal(C.masMeses('2027-02-28', 1, 31), '2027-03-31', 'vuelve a su día');
  assert.equal(C.masMeses('2026-12-15', 1), '2027-01-15');
  assert.equal(C.masMeses('2028-02-29', 12, 29), '2029-02-28');
  const e = (vence, hoy, x = {}) => { const r = C.estadoMes({ vence, ...x }, hoy); return `${r.k} ${r.meses}`; };
  assert.equal(e(null, '2026-12-11'), 'sin 0');
  assert.equal(e('2027-01-02', '2026-12-11'), 'ok 0');
  assert.equal(e('2026-12-16', '2026-12-11'), 'amb 0');
  assert.equal(e('2026-12-11', '2026-12-11'), 'amb 0', 'el día del pago todavía no debe');
  assert.equal(e('2026-12-10', '2026-12-11'), 'mal 1');
  assert.equal(e('2026-11-11', '2026-12-11'), 'mal 1');
  assert.equal(e('2026-11-10', '2026-12-11'), 'mal 2');
  assert.equal(e('2026-12-10', '2026-12-11', { plazo: '2026-12-11' }), 'plazo 1');
  assert.equal(e('2026-12-10', '2026-12-11', { plazo: '2026-12-10' }), 'mal 1');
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
test('objetos: días completos, mínimo uno', () => {
  for (const [h, v] of [[0, 5000], [23, 5000], [24, 5000], [24.25, 5000], [24.3, 10000], [25, 10000], [49, 15000]]) assert.equal(C.cuenta('objeto', 0, h * H, 5000, null).total, v, h + ' h');
  assert.equal(C.cuenta('moto', 0, 3 * H, 8000, 1000).total, 3000);
});
test('qué vehículo parece', () => {
  assert.equal(C.parece('R40457'), 'trailer'); assert.equal(C.parece('ABC12D'), 'moto'); assert.equal(C.parece('ABC123'), null);
  assert.equal(C.mostrar('OBJ0001'), 'OBJ-0001');
});
