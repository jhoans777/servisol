// node --test pruebas/servi10-inventario.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../js/servi10/inventario.js');

const A = 'aceite', B = 'grasa';
const movs = [
  { producto_id: A, fecha: '2027-01-01', tipo: 'entrada', cantidad: 24, anulado: false },
  { producto_id: A, fecha: '2027-01-03', tipo: 'salida', cantidad: 6, anulado: false },
  { producto_id: A, fecha: '2027-01-03', tipo: 'salida', cantidad: 10, anulado: true },   // anulada: no cuenta
  { producto_id: A, fecha: '2027-01-16', tipo: 'ajuste', cantidad: -2, anulado: false },
  { producto_id: B, fecha: '2026-12-20', tipo: 'entrada', cantidad: 5, anulado: false },
  { producto_id: B, fecha: '2027-01-01', tipo: 'salida', cantidad: 5, anulado: false },
];

test('stock desde movimientos, sin los anulados', () => {
  assert.equal(I.stock(movs, A), 16);
  assert.equal(I.stock(movs, A, '2027-01-15'), 18);
  assert.equal(I.stock(movs, B), 0);
  assert.equal(I.stocks(movs).get(A), 16);
});

test('signo: salida resta, ajuste conserva el signo', () => {
  assert.equal(I.signo({ tipo: 'salida', cantidad: 3 }), -3);
  assert.equal(I.signo({ tipo: 'ajuste', cantidad: -4 }), -4);
  assert.equal(I.signo({ tipo: 'entrada', cantidad: 7 }), 7);
});

test('estado agotado / bajo / ok', () => {
  assert.equal(I.estado(0, 5), 'agotado');
  assert.equal(I.estado(-1, 0), 'agotado');
  assert.equal(I.estado(5, 5), 'bajo');
  assert.equal(I.estado(6, 5), 'ok');
  assert.equal(I.estado(1, 0), 'ok');
});

test('diferencia de conteo', () => {
  assert.equal(I.diferenciaConteo(16, 14), -2);
  assert.equal(I.diferenciaConteo(16, 16), 0);
  assert.equal(I.diferenciaConteo(0, 3), 3);
});

test('saldo de la quincena incluye el día 1', () => {
  const q = I.quincena('2027-01-09');
  assert.deepEqual(q, { desde: '2027-01-01', hasta: '2027-01-15' });
  const [a, b] = I.resumenRango([{ id: A }, { id: B }], movs, q.desde, q.hasta);
  assert.equal(Object.keys(a.diario)[0], '2027-01-01');
  assert.equal(Object.keys(a.diario).length, 15);
  assert.equal(a.inicial, 0); assert.equal(a.entradas, 24); assert.equal(a.salidas, 6); assert.equal(a.ajustes, 0); assert.equal(a.final, 18);
  assert.equal(a.diario['2027-01-01'], 24); assert.equal(a.diario['2027-01-03'], -6);
  // la grasa entró antes del rango: stock inicial 5 y sale el día 1
  assert.equal(b.inicial, 5); assert.equal(b.salidas, 5); assert.equal(b.final, 0); assert.equal(b.diario['2027-01-01'], -5);
});

test('segunda quincena hasta fin de mes y saldo encadenado', () => {
  assert.deepEqual(I.quincena('2027-02-20'), { desde: '2027-02-16', hasta: '2027-02-28' });
  const [a] = I.resumenRango([{ id: A }], movs, '2027-01-16', '2027-01-31');
  assert.equal(a.inicial, 18); assert.equal(a.ajustes, -2); assert.equal(a.final, 16);
  assert.equal(Object.keys(a.diario).length, 16);
});
