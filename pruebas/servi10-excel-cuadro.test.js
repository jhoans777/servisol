const test = require('node:test');
const assert = require('node:assert');
const { hoja, horas, fechaDia } = require('../js/servi10/excel-cuadro.js');
const X = require('../js/parqueadero/excel.js');

const H = { 2: [{ desde: '14:00', hasta: '22:00' }], 4: [{ desde: '10:00', hasta: '14:00' }, { desde: '16:00', hasta: '20:00' }], 7: [{ desde: '05:00', hasta: '14:00' }] };
const t = (codigo) => ({ codigo, tipo: 'turno', tramos: H[codigo] }), n = (codigo) => ({ codigo, tipo: 'novedad' });
const datos = {
  periodo: '16 al 18 de enero de 2027',
  dias: [{ ...fechaDia('2027-01-16'), sombra: false }, { ...fechaDia('2027-01-17'), sombra: true }, { ...fechaDia('2027-01-18'), sombra: false }],
  filas: [{ nombre: 'Ana', celdas: [t('7'), n('DES'), null] }, { nombre: 'Luis', celdas: [n('VAC'), t('2'), t('4')] }],
  novedades: [{ codigo: 'DES', texto: 'Descanso' }],
};

test('cada casilla conserva su turno y solo usa blanco, negro y grises, con el descanso en amarillo', () => {
  const h = hoja(datos);
  assert.deepEqual(h.filas[0].map((c) => c.v), ['Ana', '7', 'DES', '']);
  assert.deepEqual(h.filas[1].map((c) => c.v), ['Luis', 'VAC', '2', '4']);
  const colores = JSON.stringify(h).match(/#[0-9a-f]{6}/gi);
  assert.ok(colores.length);
  assert.equal(h.filas[0][2].fondo, '#ffff00');
  assert.equal(h.filas[1][1].fondo, undefined, 'las vacaciones no van en amarillo');
  colores.filter((c) => c !== '#ffff00').forEach((c) => assert.ok(c.slice(1, 3) === c.slice(3, 5) && c.slice(3, 5) === c.slice(5, 7), c));
});

test('encabezado: el día completo y abajo la fecha corta', () => {
  assert.deepEqual(hoja(datos).columnas.slice(1).map((c) => c.t), ['Sábado\n16 ene', 'Domingo\n17 ene', 'Lunes\n18 ene']);
  assert.deepEqual(fechaDia('2027-01-01'), { dia: 'Viernes', fecha: '1 ene' });
});

test('la hora va debajo del turno; el partido lleva dos renglones y el descanso ninguno', () => {
  const h = hoja(datos);
  assert.equal(h.filas[0][1].debajo, '5am–2pm');
  assert.equal(h.filas[1][3].debajo, '10am–2pm\n4pm–8pm');
  assert.equal(h.filas[0][2].debajo, undefined);
  assert.equal(horas([{ desde: '04:00:00', hasta: '12:00:00' }, { desde: '13:30', hasta: '00:00' }]), '4am–12m\n1:30pm–12am');
});

test('el domingo va con sombra y el descanso se distingue de ella', () => {
  const h = hoja(datos);
  assert.ok(h.columnas[2].fondo && !h.columnas[1].fondo);
  assert.equal(h.filas[1][2].fondo, h.columnas[2].fondo);
  assert.notEqual(h.filas[0][2].fondo, h.columnas[2].fondo);
});

test('todas las casillas llevan borde y la hora sale en el archivo', () => {
  const h = hoja(datos);
  [...h.columnas, ...h.filas[0], ...h.filas[1]].forEach((c) => assert.ok(c.cuadro));
  const s = Buffer.from(X.libro([h])).toString('utf8');
  assert.match(s, /<borders count="4">/);
  assert.match(s, /<left style="thin"><color rgb="FF7F7F7F"\/><\/left>/);
  assert.match(s, />7<\/t><\/r><r>.*?>\n5am–2pm<\/t>/);
});

test('el nombre tiene espacio y, si es largo, baja de renglón en vez de encogerse', () => {
  const h = hoja(datos);
  assert.ok(h.columnas[0].ancho >= 30);
  assert.ok(h.filas[0][0].ajusta && !h.filas[0][0].encoge);
});
