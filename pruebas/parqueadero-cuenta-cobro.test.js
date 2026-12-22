const test = require('node:test'), assert = require('node:assert/strict');
const Q = require('../js/parqueadero/cuenta-cobro.js');
const HOY = '2026-12-22', m = (placa, empresa, vence, x = {}) => ({ placa, empresa, vence, valor_mes: 350000, ...x });
const val = (x) => x.valor_mes;

test('agrupa por empresa solo lo que se debe y suma los meses', () => {
  const l = Q.porEmpresa([m('AAA111', 'Uno SAS', '2026-10-22', { tel_cliente: '3001112233' }), m('BBB222', ' Uno SAS ', '2026-12-10', { nit: '900', tel_cliente: '3001112233' }),
    m('CCC333', 'Uno SAS', '2027-01-10'), m('DDD444', 'Dos', '2026-12-22'), m('EEE555', 'Tres', '2026-12-01', { valor_mes: 900000 }), m('FFF666', 'Cuatro', null)], HOY, val);
  assert.deepEqual(l.map((e) => [e.empresa, e.total]), [['Uno SAS', 1050000], ['Tres', 900000]]);
  assert.deepEqual(l[0].placas.map((p) => [p.desde, p.meses, p.total]), [['2026-10-22', 2, 700000], ['2026-12-10', 1, 350000]]);
  assert.deepEqual([l[0].nit, l[0].telefonos], ['900', ['3001112233']]);
});
test('una placa sin valor del mes se avisa y no entra en la suma', () => {
  const [e] = Q.porEmpresa([m('AAA111', 'Uno', '2026-12-01', { valor_mes: null }), m('BBB222', 'Uno', '2026-12-01')], HOY, val);
  assert.equal(e.sinValor.length, 1); assert.equal(e.placas.length, 1); assert.equal(e.total, 350000);
});
test('el mensaje trae cada placa y el total; el archivo lleva la empresa y la fecha', () => {
  const [e] = Q.porEmpresa([m('AAA111', 'Ágape & Cía', '2026-12-01')], HOY, val), t = Q.mensaje(e, HOY);
  assert.match(t, /Hola, Ágape & Cía/); assert.match(t, /1 mes, \$ 350\.000 \(venció el 01\/12\/2026\)/); assert.match(t, /Total por pagar: \$ 350\.000/);
  assert.equal(Q.nombre(e, HOY), 'Estado-de-cuenta-Agape-Cia-22-12-2026.pdf');
});
