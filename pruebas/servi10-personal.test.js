// node --test pruebas/servi10-personal.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../js/servi10/personal.js');

const bombero = { id: 'b', tipo: 'bombero', activo: true };
const viejo = { id: 'v', activo: true }; // sin instalar el 85: no trae tipo
const gerente = { id: 'g', tipo: 'gerente', activo: true };
const retirado = { id: 'r', tipo: 'bombero', activo: false };
const todos = [bombero, viejo, gerente, retirado];
const ids = (l) => l.map((b) => b.id);
const casillas = (o) => (id, f) => o[id + f];

test('los gerentes van de primeros y los demás no cambian de orden', () => {
  assert.deepEqual(ids(P.gerentesPrimero(todos)), ['g', 'b', 'v', 'r']);
  assert.deepEqual(ids(todos), ['b', 'v', 'g', 'r']);
});

test('los turnos son solo para bomberos activos', () => {
  assert.deepEqual(ids(P.paraTurnos(todos)), ['b', 'v']);
});

test('el gerente no sale en el cuadro, ni con vacaciones registradas', () => {
  assert.deepEqual(ids(P.enCuadro(todos, ['1'], casillas({}))), ['b', 'v']);
  assert.deepEqual(ids(P.enCuadro(todos, ['1'], casillas({ g1: { novedad: 'VAC' }, r1: { turno_id: 't' } }))), ['b', 'v', 'r']);
});

test('si antes era bombero, los días que trabajó se siguen viendo', () => {
  assert.deepEqual(ids(P.enCuadro(todos, ['1'], casillas({ g1: { turno_id: 't' } }))), ['b', 'v', 'g']);
});

test('en la nómina del gerente solo cuentan las ausencias', () => {
  const turno = { turno_id: 't', novedad: null, tramos: [] };
  assert.equal(P.casillaNomina(gerente, turno), null);
  assert.equal(P.casillaNomina(gerente, { novedad: 'DES' }), null);
  for (const n of ['VAC', 'INC', 'PER', 'NR']) assert.equal(P.casillaNomina(gerente, { novedad: n }).novedad, n);
  assert.equal(P.casillaNomina(bombero, turno), turno);
  assert.equal(P.casillaNomina(viejo, turno), turno);
  assert.equal(P.casillaNomina(bombero, undefined), null);
});
