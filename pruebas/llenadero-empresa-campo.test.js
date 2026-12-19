const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/llenadero/empresa-campo.js');
const E = globalThis.LlenEmpresaCampo;
const ls = E.unicas(['Concretec', 'CONCRETEC ', 'Aguas del Río S.A.S.', 'Andina', 'Particular', '', null, 'Minas de Cartagena', 'ABC']);

test('cada empresa sale una vez, sin Particular', () => assert.deepEqual(ls, ['ABC', 'Aguas del Río S.A.S.', 'Andina', 'Concretec', 'Minas de Cartagena']));
test('la misma con otras mayúsculas, tildes, puntos o espacios', () => {
  assert.equal(E.igual(' concretec ', ls), 'Concretec');
  assert.equal(E.igual('aguas del rio sas', ls), 'Aguas del Río S.A.S.');
  assert.equal(E.igual('Concretek', ls), '');
});
test('detecta la parecida, y no confunde las distintas', () => {
  assert.equal(E.parecida('Concretek', ls), 'Concretec');
  assert.equal(E.parecida('Conrcetec', ls), 'Concretec');
  assert.equal(E.parecida('Minas', ls), 'Minas de Cartagena');
  assert.equal(E.parecida('ABD', ls), '');
  assert.equal(E.parecida('Transportes Norte', ls), '');
});
test('teléfono: celular, fijo y +57; rechaza incompletos, letras y dos a la vez', () => {
  ['300 123 4567', '3001234567', '+57 300 123 4567', '573001234567', '(605) 123-4567', '6641234', '+1 305 555 0100'].forEach((t) => assert.ok(E.telefonoOk(t), t));
  ['', '300 123', '30012345678', '+57 300 123', '300 123 4567 ext 2', '300 123 4567 / 301 123 4567', 'abc'].forEach((t) => assert.ok(!E.telefonoOk(t), t));
});
test('buscar por teléfono, con o sin espacios y con o sin +57', () => {
  ['3001234', '300 123', '4567', '+57 300', '+573001234567'].forEach((q) => assert.ok(E.tieneTelefono('300 123 4567', q), q));
  assert.ok(E.tieneTelefono('+57 300 123 4567', '3001234567'));
  ['30', 'abc300', '999', ''].forEach((q) => assert.ok(!E.tieneTelefono('300 123 4567', q), q));
  assert.ok(!E.tieneTelefono('', '300'));
});
