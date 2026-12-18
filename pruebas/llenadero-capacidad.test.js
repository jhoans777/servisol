// Ejecutar: node --test pruebas/llenadero-capacidad.test.js
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/llenadero/capacidad.js');
const cerca = (a, b, msg, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} (${a} ≠ ${b})`);

test('normalización de placa', () => {
  assert.equal(C.normPlaca('abc-123'), 'ABC123');
  assert.equal(C.normPlaca(' abc 123 '), 'ABC123');
  assert.equal(C.normPlaca('Abc–12d'), 'ABC12D', 'guiones raros y minúsculas');
  assert.equal(C.normPlaca(null), '');
  assert.equal(C.placaDisplay('abc123'), 'ABC 123');
  assert.equal(C.placaDisplay('ABC-12D'), 'ABC 12D', 'moto');
  assert.equal(C.placaDisplay('ab'), 'AB');
  assert.equal(C.normPlaca('ABC-123'), C.normPlaca('abc 123'), 'misma clave con o sin guion');
});

test('fórmula cilíndrica: redondo exacto', () => {
  // 200 × 200 × 600 cm → π/4 × 2 × 2 × 6 = 6π
  cerca(C.volumenM3(200, 200, 600), 6 * Math.PI);
  assert.equal(C.fmtM3(C.volumenM3(200, 200, 600)), '18,85 m³');
  cerca(C.volumenM3(100, 100, 100), Math.PI / 4, 'un metro de diámetro y uno de largo');
});

test('fórmula cilíndrica: ovalado / achatado', () => {
  // 150 alto × 220 ancho × 500 largo → π/4 × 1,5 × 2,2 × 5
  cerca(C.volumenM3(150, 220, 500), (Math.PI / 4) * 1.5 * 2.2 * 5);
  assert.equal(C.fmtM3(C.volumenM3(150, 220, 500)), '12,96 m³');
  cerca(C.volumenM3(150, 220, 500), C.volumenM3(220, 150, 500), 'alto y ancho se pueden intercambiar');
  cerca(C.volumenM3('180,5', '180.5', '400'), (Math.PI / 4) * 1.805 * 1.805 * 4, 'acepta decimales con coma o punto');
});

test('conversión cm → m³ y litros', () => {
  assert.equal(C.litros(1), 1000);
  assert.equal(C.litros(6.35), 6350);
  assert.equal(C.litros(C.volumenM3(200, 200, 600)), 18850);
  assert.equal(C.fmtLitros(18.8496), '18.850 L');
  assert.equal(C.fmtLitros(0.5), '500 L');
  assert.equal(C.litros(null), null);
  assert.equal(C.fmtNum(1234.5), '1.234,50');
  assert.equal(C.fmtCm(180), '180');
  assert.equal(C.fmtCm(180.5), '180,5');
});

test('comparación calculado vs. recomendado', () => {
  const calc = 6.35;
  const co = C.comparar(calc, 6.35);
  assert.equal(co.estado, 'coincide');
  assert.equal(co.texto, 'Coincide con el cálculo');
  assert.equal(C.comparar(calc, 6.36).estado, 'coincide', 'diferencia de 0,01 cuenta como igual');
  assert.equal(C.comparar(6.3456, 6.35).estado, 'coincide', 'el recomendado redondeado coincide');

  const aj = C.comparar(calc, 6.0);
  assert.equal(aj.estado, 'ajustado');
  cerca(aj.diff, -0.35, 'diferencia', 1e-9);
  assert.equal(aj.texto, 'Ajustado (-0,35 m³ / -5,5%)');

  const su = C.comparar(calc, 7);
  assert.equal(su.estado, 'supera');
  assert.equal(su.texto, 'Supera el calculado (+0,65 m³) — revisa las medidas o el valor');

  assert.equal(C.comparar(calc, '').estado, null, 'sin recomendado no hay comparación');
  assert.equal(C.comparar(null, 5).estado, null, 'sin calculado no hay comparación');
  assert.equal(C.comparar(calc, '6,0').estado, 'ajustado', 'recomendado con coma');
});

test('rechazo de valores ≤ 0 o no numéricos', () => {
  for (const malo of ['', '0', '-5', 'abc', '1.2.3', '12cm', null, undefined, 0, -1, NaN, Infinity]) {
    assert.equal(C.leerMedida(malo), null, `rechaza ${String(malo)}`);
  }
  assert.equal(C.volumenM3(0, 200, 600), null);
  assert.equal(C.volumenM3(200, -1, 600), null);
  assert.equal(C.volumenM3(200, 200, 'x'), null);
  const v = C.validarMedidas({ alto: '180', ancho: '0', largo: '' });
  assert.equal(v.ok, false);
  assert.deepEqual(Object.keys(v.errores).sort(), ['ancho', 'largo']);
  assert.deepEqual(v.valores, { alto: 180 });
  assert.equal(C.validarMedidas({ alto: '180', ancho: '200,5', largo: '600' }).ok, true);
});

test('alertas suaves de unidad', () => {
  const ok = { alto: 180, ancho: 200, largo: 600 };
  assert.deepEqual(C.alertasUnidad(ok, C.volumenM3(180, 200, 600)), [], 'medidas normales: sin alertas');

  const metros = { alto: 1.8, ancho: 2, largo: 6 };
  const a = C.alertasUnidad(metros, C.volumenM3(1.8, 2, 6));
  assert.equal(a.length, 2, 'medidas en metros: avisa por medidas y por volumen');
  assert.match(a[0], /Alto, Ancho, Largo/);
  assert.match(a[0], /centímetros/);

  const enorme = C.alertasUnidad({ alto: 250, ancho: 250, largo: 2000 }, C.volumenM3(250, 250, 2000));
  assert.equal(enorme.length, 2, 'largo > 1500 cm y volumen > 50 m³');
  assert.match(enorme[0], /^Largo/);

  assert.equal(C.alertasUnidad({ alto: 60, ancho: 60, largo: 100 }, C.volumenM3(60, 60, 100)).length, 1, 'volumen < 0,5 m³');
  assert.deepEqual(C.alertasUnidad({ alto: 20, ancho: 1500, largo: 300 }, 7), [], 'los límites exactos no avisan');
});
