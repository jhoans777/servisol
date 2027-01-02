// Ejecutar: node --test pruebas/llenadero-recibos-carpeta.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../js/llenadero/recibos-carpeta.js');
const v = { id: 'Da', numero: 7, fecha: '2027-01-02', placa: 'ABC-123', empresa: 'Empresa / Ejemplo', conductor: 'Persona', m3: 10, valor: 80000, operador: 'Operador', vale: '', creado_en: '2027-01-02T11:00:00Z' };
const una = (r = {}, foto) => C.reunir([{ ...v, ...r }], [], [], new Map(foto ? [['Da', foto]] : []))[0];

test('una carpeta por mes y por día, con número, placa y empresa', () => {
  assert.deepEqual(C.nombres(una({}, 'ventas/a.jpg')), { mes: '2027-01', dia: '02-01-2027', recibo: 'Recibo 0007 - ABC-123 - Empresa Ejemplo.jpg', foto: 'Recibo 0007 - ABC-123 - Empresa Ejemplo foto.jpg' });
});
test('la carga histórica, lo que no tiene número y las fotos que solo están en Drive no entran', () => {
  assert.equal(C.reunir([{ ...v, id: 'hd1' }, { ...v, numero: null }], [], [], new Map()).length, 0);
  assert.equal(una({}, 'drive:Llenadero/x.jpg').foto, null);
});
test('pagos de crédito: solo activos y con foto', () => {
  const p = { id: 1, numero: 3, empresa: 'Ejemplo', estado: 'activo', fecha_pago: '2027-01-02', soporte: 'pagos/1.jpg' };
  const l = C.reunir([], [], [p, { ...p, estado: 'anulado' }, { ...p, soporte: null }], new Map());
  assert.equal(l.length, 1); assert.deepEqual(C.nombres(l[0]), { mes: '2027-01', dia: '02-01-2027', recibo: null, foto: 'Pago 0003 - Ejemplo foto.jpg' });
});
test('solo se escribe lo que falta o cambió', () => {
  const x = una({}, 'ventas/a.jpg'), n = C.nombres(x), hay = new Set([n.recibo, n.foto].map((t) => t.toLowerCase())), antes = { huella: C.huella(x), url: x.foto };
  const p = (y, h = hay, a = antes) => { const r = C.pendiente(y, h, a); return [!!r.recibo, !!r.foto]; };
  assert.deepEqual(p(x), [false, false]);
  assert.deepEqual(p(x, new Set()), [true, true], 'si lo borran de la carpeta, vuelve');
  assert.deepEqual(p(una({ m3: 9 }, 'ventas/a.jpg')), [true, false], 'corrigieron los m³');
  assert.deepEqual(p(una({}, 'ventas/b.jpg')), [false, true], 'cambiaron la foto');
  assert.deepEqual(p(una()), [false, false], 'la foto que ya salió de Supabase no se toca');
});
test('un despacho anulado cambia de nombre y se hace otra vez', () => {
  const x = C.reunir([], [{ despacho: v }], [], new Map())[0];
  assert.match(C.nombres(x).recibo, / ANULADO\.jpg$/); assert.notEqual(C.huella(x), C.huella(una()));
});
