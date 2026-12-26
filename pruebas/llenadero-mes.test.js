// Ejecutar: node --test pruebas/llenadero-mes.test.js
const test = require('node:test');
const assert = require('node:assert');
const { fotos, revision, hojas, porRevisar, porDia } = require('../js/llenadero/mes.js');
const E = require('../js/parqueadero/excel.js');
const k = (o) => ({ id: 'K1', numero: 45, codigo: 'CON-LLEN-000045', valor: 850000, creado_en: '2026-12-23T03:30:00Z', nombre: 'Luis: el/bueno', medio: 'Banco', estado: 'pendiente', anulado: false, soporte: 'consignaciones/K1-a.webp', ...o });
const p = (o) => ({ tipo: 'pago', id: 7, numero: 12, fecha: '2026-12-22', empresa: 'Obras del Norte', metodo: 'Nequi', valor: 90000, estado: 'activo', viajes: 2, clase: 'viajes', interno: false, soporte: null, ...o });
const h = (o) => ({ antes: 100, efectivo: 900000, gastos: 50000, consignado: 850000, otros: 0, falta: 100, quien: [{ nombre: 'Luis', valor: 100 }], turnos_abiertos: 0, consignaciones: [k()], pagos: [p()], ...o });

test('el nombre de la foto dice fecha de Colombia, número, quién y cuánto, sin signos que Windows no acepta', () => {
  assert.deepEqual(fotos(h()), [{ ruta: 'consignaciones/K1-a.webp', nombre: '2026-12-22 - C-0045 - Luis el bueno - $850.000.webp' }]);
});
test('no guarda las anuladas, no repite una misma foto y separa nombres iguales', () => {
  const l = fotos(h({ consignaciones: [k(), k({ soporte: 'consignaciones/b.jpg' }), k({ anulado: true, soporte: 'x.webp' })], pagos: [p({ soporte: 'pagos/7.webp' }), p({ tipo: 'anticipo', numero: null, soporte: 'pagos/7.webp' })] }));
  assert.deepEqual(l.map((x) => x.nombre), ['2026-12-22 - C-0045 - Luis el bueno - $850.000.webp', '2026-12-22 - C-0045 - Luis el bueno - $850.000 (2).jpg', '2026-12-22 - P-0012 - Obras del Norte - $90.000.webp']);
});
test('la lista para cerrar dice qué falta', () => {
  assert.deepEqual(revision(h({ consignaciones: [k({ soporte: null })] })).map(([ok]) => ok), [true, false, true, false, false]);
  assert.ok(revision(h({ consignaciones: [k({ estado: 'confirmada' })], falta: 0 })).every(([ok]) => ok));
});
test('las transferencias y los descuadres avisan, pero no trancan el cierre del mes', () => {
  const tr = (o) => ({ id: 'D1', fecha: '2027-01-03', valor: 80000, estado: null, exige: true, ...o });
  const rv = { transferencias: [tr(), tr({ id: 'D2', estado: 'llego' }), tr({ id: 'D3', estado: 'no_llego', fecha: '2027-01-05' }), tr({ id: 'D4', exige: false })], descuadres: [{ dif: 12, motivo: '', solo: false }, { dif: -2, motivo: 'No sé', solo: false }, { dif: 3, motivo: '', solo: true }] };
  assert.deepEqual(porRevisar(rv.transferencias).map((t) => t.id), ['D1']);
  assert.deepEqual(porDia(rv.transferencias).map(([f, l]) => [f, l.length]), [['2027-01-05', 1], ['2027-01-03', 3]]);
  const bien = h({ consignaciones: [k({ estado: 'confirmada' })], falta: 0 }), r = revision(bien, rv).slice(5);
  assert.deepEqual(r.map(([ok, t]) => [ok, t]), [[false, '1 transferencia por revisar'], [false, '1 transferencia no llegó al banco'], [false, '3 turnos con descuadre del medidor (1 sin motivo)']]);
  assert.ok(r.every(([, , exige]) => !exige));
  assert.ok(revision(bien, { transferencias: [], descuadres: [] }).every(([ok]) => ok));
});
test('el Excel suma solo lo que vale: ni anuladas ni saldo a favor usado', () => {
  const [a, b] = hojas(h({ consignaciones: [k(), k({ anulado: true, estado: 'anulada', motivo: 'Error' })], pagos: [p(), p({ interno: true, metodo: 'Saldo a favor' }), p({ estado: 'anulado', motivo: 'Rebotó' })] }), 'Diciembre de 2026');
  assert.equal(a.filas.at(-1)[5].v, 850000); assert.equal(b.filas.at(-1)[6].v, 90000);
  assert.ok(E.libro([a, b]).length > 1000);
});
