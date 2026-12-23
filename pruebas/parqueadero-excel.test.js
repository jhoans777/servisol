const test = require('node:test');
const assert = require('node:assert');
const X = require('../js/parqueadero/excel.js');

test('nombres de columna', () => {
  assert.deepStrictEqual([0, 25, 26, 27, 51, 52, 701, 702].map(X.col), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('fechas de Excel', () => {
  assert.strictEqual(X.serial('1900-03-01', 'fecha'), 61);
  assert.strictEqual(X.serial('2026-12-11', 'fecha'), 46367);
  assert.strictEqual(X.serial(Date.UTC(2026, 11, 11, 12), 'fechahora'), 46367.5);
});

test('arma un zip válido con sus hojas y escapa el texto', () => {
  const b = X.libro([
    { nombre: 'Resumen', titulo: 'Prueba', columnas: [{ t: 'Concepto' }, { t: 'Valor', tipo: 'plata' }], filas: [['Total', 1000], [], ['Por', 'Ana']] },
    { nombre: 'Placas/raras?', filtro: true, columnas: [{ t: 'Placa' }, { t: 'Vence', tipo: 'fecha' }], filas: [['<b>&"', '2026-12-11'], ['X', null]] },
  ]);
  const t = Buffer.from(b).toString('latin1');
  assert.strictEqual(t.slice(0, 4), 'PK\u0003\u0004');
  assert.ok(t.includes('PK\u0005\u0006'));
  for (const n of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(t.includes(n), n);
  assert.ok(t.includes('&lt;b&gt;&amp;&quot;'));
  assert.ok(!t.includes('<b>&"'));
  assert.ok(t.includes('name="Placas raras "'));
  assert.ok(t.includes('<v>46367</v>'));
  assert.ok(t.includes('<autoFilter ref="A1:B3"/>'));
  assert.ok(t.includes('>Ana<'));
});

test('lo que recibió cada jefe: una fila por nombre y el total', () => {
  const h = X.hojaRecibido([{ nombre: 'Gina', carros: 2, carros_efectivo: 5000, meses_transferencia: 9, efectivo: 5000, transferencia: 9 }, { nombre: 'Aldo', carros_efectivo: 1000, efectivo: 1000 }], 'diciembre 2026');
  const i = h.columnas.findIndex((c) => c.t === 'TOTAL EFECTIVO');
  assert.deepEqual(h.filas.map((f) => f[i]?.v ?? f[i]), [5000, 1000, 6000]); assert.ok(!h.columnas.some((c) => /Abonos/.test(c.t)));
  assert.ok(X.libro([h, X.hojaRecibido([], 'enero')]).length > 1000);
});
