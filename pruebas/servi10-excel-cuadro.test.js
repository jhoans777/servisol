const test = require('node:test');
const assert = require('node:assert');
const { hoja } = require('../js/servi10/excel-cuadro.js');
const X = require('../js/parqueadero/excel.js');

const t = (codigo) => ({ codigo, tipo: 'turno' }), n = (codigo) => ({ codigo, tipo: 'novedad' });
const datos = {
  periodo: '16 al 18 de enero de 2027',
  dias: [{ dia: 'Sáb', num: 16, sombra: false }, { dia: 'Dom', num: 17, sombra: true }, { dia: 'Lun', num: 18, sombra: false }],
  filas: [{ nombre: 'Ana', celdas: [t('7'), n('DES'), null] }, { nombre: 'Luis', celdas: [n('VAC'), t('2'), t('2')] }],
  turnos: [{ codigo: '2', horario: '2 p. m. a 10 p. m.' }, { codigo: '7', horario: '5 a. m. a 2 p. m.' }],
  novedades: [{ codigo: 'DES', texto: 'Descanso' }],
};

test('cada casilla conserva su turno y solo usa blanco, negro y grises', () => {
  const h = hoja(datos);
  assert.deepEqual(h.filas[0].map((c) => c.v), ['Ana', '7', 'DES', '']);
  assert.deepEqual(h.filas[1].map((c) => c.v), ['Luis', 'VAC', '2', '2']);
  const colores = JSON.stringify(h).match(/#[0-9a-f]{6}/gi);
  assert.ok(colores.length);
  colores.forEach((c) => assert.ok(c.slice(1, 3) === c.slice(3, 5) && c.slice(3, 5) === c.slice(5, 7), c));
});

test('el domingo va con sombra y el descanso se distingue de ella', () => {
  const h = hoja(datos);
  assert.ok(h.columnas[2].fondo && !h.columnas[1].fondo);
  assert.equal(h.filas[1][2].fondo, h.columnas[2].fondo);
  assert.notEqual(h.filas[0][2].fondo, h.columnas[2].fondo);
});

test('la leyenda trae las horas de los turnos y las novedades', () => {
  const s = JSON.stringify(hoja(datos).filas);
  ['Turno 2', '5 a. m. a 2 p. m.', 'Descanso'].forEach((x) => assert.ok(s.includes(x), x));
});

test('el libro guarda los turnos como número y pone la línea gris', () => {
  const s = Buffer.from(X.libro([hoja(datos)])).toString('utf8');
  assert.match(s, /<c r="B6" s="\d+"><v>7<\/v><\/c>/);
  assert.match(s, /<borders count="4">/);
  assert.match(s, /orientation="landscape"/);
});
