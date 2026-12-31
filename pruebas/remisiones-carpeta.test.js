// Ejecutar: node --test pruebas/remisiones-carpeta.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../js/remisiones/carpeta.js');
const r = { id: 'a', numero: 5, cliente: 'Constructora Ejemplo', estado: 'vigente', entregado_en: '2027-01-01T03:00:00Z', items: [], foto_entrega_url: 'entregas/a/foto.jpg' };

test('carpeta año-mes y archivo día-mes, empresa y número, en hora de Colombia', () => {
  assert.deepEqual(C.nombres(r), { mes: '26-12', recibo: '31-12 Constructora Ejemplo - No. 5.jpg', foto: '31-12 Constructora Ejemplo - No. 5 foto.jpg' });
  assert.equal(C.nombres({ ...r, estado: 'anulada', foto_entrega_url: null }).recibo, '31-12 Constructora Ejemplo - No. 5 ANULADO.jpg');
  assert.equal(C.nombres({ ...r, foto_entrega_url: null }).foto, null);
});
test('dos servicios de la misma empresa el mismo día no se tapan', () => assert.notEqual(C.nombres(r).recibo, C.nombres({ ...r, numero: 6 }).recibo));
test('el nombre de la empresa sirve en Windows', () => {
  assert.equal(C.limpio('A/B: "Ñandú" <S.A.S.>'), 'A B Ñandú S.A.S');
  assert.equal(C.limpio('..\\..\\x'), '.. .. x'); assert.equal(C.limpio(' .. '), 'Sin nombre'); assert.ok(C.limpio('X'.repeat(80)).length <= 60);
});
test('solo se escribe lo que falta o cambió', () => {
  const n = C.nombres(r), hay = new Set([n.recibo, n.foto].map((x) => x.toLowerCase())), antes = { huella: C.huella(r), url: r.foto_entrega_url };
  const p = (x, h = hay, a = antes) => { const { recibo, foto } = C.pendiente(x, h, a); return [!!recibo, !!foto]; };
  assert.deepEqual(p(r), [false, false]);
  assert.deepEqual(p(r, new Set()), [true, true], 'si lo borran de la carpeta, vuelve');
  assert.deepEqual(p(r, hay, null), [true, true], 'otro computador o carpeta nueva');
  assert.deepEqual(p({ ...r, items: [{ cantidad: 9 }] }), [true, false], 'corrigieron la cantidad');
  assert.deepEqual(p({ ...r, cliente: 'Otra' }), [true, true]);
  assert.deepEqual(p({ ...r, foto_entrega_url: null }), [false, false], 'la foto que ya salió de Supabase no se toca');
});
test('una foto cuenta como guardada solo si es igual byte por byte', () => { const u = (...x) => new Uint8Array(x); assert.ok(C.iguales(u(1, 2), u(1, 2))); assert.ok(!C.iguales(u(1, 2), u(1, 3))); assert.ok(!C.iguales(u(1, 2), u(1))); });
