// Ejecutar: node --test pruebas/llenadero-pagos-recientes.test.js
const test = require('node:test');
const assert = require('node:assert');
require('../js/llenadero/pagos-recientes.js');
const { resumen, ordenar } = globalThis.LlenPagosRecientes;
const p = (numero, fecha_pago, valor_total, estado = 'activo') => ({ numero, fecha_pago, valor_total, estado });

test('suma por fecha de pago y no cuenta los anulados', () => {
  const l = [p(1, '2026-12-22', 100), p(2, '2026-12-22', '50'), p(3, '2026-12-16', 10), p(4, '2026-12-15', 5), p(5, '2026-12-01', 3), p(6, '2026-11-30', 7), p(7, '2026-12-22', 900, 'anulado')];
  assert.deepEqual(resumen(l, '2026-12-22'), { hoy: { total: 150, cuantos: 2 }, semana: { total: 160, cuantos: 3 }, mes: { total: 168, cuantos: 5 } });
});
test('los 7 días pasan de un mes a otro', () => {
  const r = resumen([p(1, '2026-12-27', 10), p(2, '2026-12-26', 20)], '2027-01-02');
  assert.deepEqual([r.semana.total, r.mes.total], [10, 0]);
});
test('el más reciente va primero', () => {
  assert.deepEqual(ordenar([p(1, '2026-12-20', 1), p(3, '2026-12-19', 1), p(2, '2026-12-20', 1)]).map((x) => x.numero), [2, 1, 3]);
});
