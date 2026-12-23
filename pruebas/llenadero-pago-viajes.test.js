const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../js/llenadero/pago-viajes.js');
const viajes = [
  { id: 'a', fecha: '2026-12-20', placa: 'AAA-111', valor: 50 }, { id: 'b', fecha: '2026-12-21', placa: 'AAA-111', valor: '60' },
  { id: 'c', fecha: '2026-12-21', placa: 'BBB-222', valor: 70 }, { id: 'd', fecha: '2026-12-22', placa: 'BBB-222', valor: 80 }];
const ids = (l) => l.map((v) => v.id).join('');

test('los botones de fechas', () => {
  assert.deepEqual(V.rango('hoy', '2026-12-22'), ['2026-12-22', '2026-12-22']);
  assert.deepEqual(V.rango('ayer', '2027-01-01'), ['2026-12-31', '2026-12-31']);
  assert.deepEqual(V.rango('semana', '2026-12-22'), ['2026-12-21', '2026-12-22']); // martes: desde el lunes
  assert.deepEqual(V.rango('semana', '2026-12-20'), ['2026-12-14', '2026-12-20']); // domingo: la semana que termina
});
test('por fechas solo entran los viajes de esos días', () => {
  assert.equal(ids(V.grupo(viajes, { tipo: 'fechas', desde: '2026-12-21', hasta: '2026-12-21' })), 'bc');
  assert.equal(ids(V.grupo(viajes, { tipo: 'fechas', desde: '2026-12-20', hasta: '2026-12-21' })), 'abc');
  assert.equal(ids(V.grupo(viajes, { tipo: 'fechas', desde: '', hasta: '' })), '');
});
test('todo y por placas', () => {
  assert.equal(ids(V.grupo(viajes, { tipo: 'todo' })), 'abcd');
  assert.equal(ids(V.grupo(viajes, { tipo: 'placas', placas: new Set(['BBB222']) }, (p) => p.replace('-', ''))), 'cd');
  assert.equal(ids(V.grupo(viajes, { tipo: 'placas', placas: new Set() })), '');
});
test('la suma y los días en palabras', () => {
  assert.equal(V.suma(viajes), 260);
  assert.equal(V.diasDe([viajes[1], viajes[2]]), 'del 21/12/2026');
  assert.equal(V.diasDe([viajes[3], viajes[0]]), 'del 20/12/2026 al 22/12/2026');
  assert.equal(V.diasDe([]), '');
});
test('un abono cubre primero los viajes más viejos', () => {
  const l = [{ id: 'a', valor: 50 }, { id: 'b', valor: 60, abonado: 10 }, { id: 'c', valor: 70 }];
  assert.equal(V.suma(l), 170);
  assert.deepEqual(V.repartir(l, 50), { completos: 1, parte: null });
  assert.deepEqual(V.repartir(l, 80), { completos: 1, parte: { viaje: l[1], paga: 30, debe: 20 } });
  assert.deepEqual(V.repartir(l, 20), { completos: 0, parte: { viaje: l[0], paga: 20, debe: 30 } });
  assert.deepEqual(V.repartir(l, 170), { completos: 3, parte: null });
});

test('estado de cuenta de un día: solo esos viajes, sumados por placa y sin lo abonado', () => {
  const P = require('../js/llenadero/pago-viajes.js'), igual = require('node:assert/strict');
  const l = [{ fecha: '2026-12-21', placa: 'AAA-111', m3: 6, valor: 42000 }, { fecha: '2026-12-22', placa: 'AAA-111', m3: 12, valor: 84000, abonado: 4000 },
    { fecha: '2026-12-22', placa: 'BBB-222', m3: 6, valor: 42000 }, { fecha: '2026-12-22', placa: 'AAA-111', m3: 12, valor: 84000 }, { fecha: '2026-12-23', placa: 'AAA-111', m3: 12, valor: 84000 }];
  const dia = P.grupo(l, { tipo: 'fechas', desde: '2026-12-22', hasta: '2026-12-22' });
  igual.deepEqual(P.porPlaca(dia), [{ placa: 'AAA-111', viajes: 2, m3: 24, valor: 164000 }, { placa: 'BBB-222', viajes: 1, m3: 6, valor: 42000 }]);
  igual.equal(P.suma(dia), 206000);
});
