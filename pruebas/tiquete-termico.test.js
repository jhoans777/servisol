// Ejecutar: node --test pruebas/tiquete-termico.test.js
const test = require('node:test');
const assert = require('node:assert');
const T = require('../js/tiquete-termico.js');

const cabe = (lista) => {
  for (const [mm, w] of [[58, 32], [80, 42]]) {
    const t = T.texto(lista, T.anchoDe(mm));
    const larga = t.split('\n').find((l) => l.length > w);
    assert.ok(!larga, `cabe en ${mm} mm: "${larga}"`);
  }
};
const consig = { sede: 'Parqueadero', numero: 57, turno: 'Juan Pérez', fecha: '2026-12-21T19:05:00Z', entrega: 'Juan Pérez Gómez',
  valor: 300000, efectivoNeto: 520000, consignadoAntes: 100000, nota: 'Billetes de 50 mil' };
const cierreBase = { sede: 'Llenadero', turno: 'Turno 21 dic', abrio: 'Ana López', abiertoEn: '2026-12-21T11:00:00Z', cerro: 'Ana López', cerradoEn: '2026-12-21T23:10:00Z',
  efectivo: 450000, transferencias: 120000, credito: 800000, gastos: 50000 };

test('anchos: 58 mm = 32 letras, 80 mm = 42 letras', () => {
  assert.strictEqual(T.ANCHO_MM, 58);
  assert.strictEqual(T.anchoDe(58), 32);
  assert.strictEqual(T.anchoDe(80), 42);
});

test('tirilla de consignación', () => {
  const l = T.consignacion(consig), t = T.texto(l);
  for (const x of ['Servisol Group', 'Parqueadero', 'CONSIGNACION A CAJA', 'N.° 000057', 'Juan Pérez', '2:05', 'Juan P.', 'VALOR CONSIGNADO', '$ 300.000',
    'Efectivo neto', '$ 520.000', 'Consig. antes', '$ 100.000', 'Esta consignacion', 'Queda en mano', '$ 120.000', 'Billetes de 50 mil', 'Entrega', 'Recibe', 'No es factura de venta'])
    assert.ok(t.includes(x), x);
  assert.ok(!t.includes('COPIA'), 'la original no dice copia');
  cabe(l);
});

test('cierre con todo consignado: pendiente 0, contado 0, sin negativos', () => {
  const l = T.cierre({ ...cierreBase, consignaciones: [{ numero: 12, valor: 300000 }, { numero: 13, valor: 100000 }, { numero: 14, valor: 999, anulado: true }], contado: 0,
    lecturas: { ini: 1200, fin: 1290, m3: 90, descuadre: 0 } });
  const t = T.texto(l);
  for (const x of ['CIERRE DE TURNO', 'Lectura inicial', '1.200', '1.290', '90 m3', 'Efectivo neto', '$ 400.000', '#000012', '#000013', 'Total consignado', 'Pendiente mano', 'Contado mano', 'Todo consignado'])
    assert.ok(t.includes(x), x);
  assert.ok(!t.includes('#000014'), 'la anulada no sale');
  assert.ok(!/-\$|Faltan|Sobran/.test(t), 'sin saldos negativos');
  assert.match(t, /Pendiente mano\s+\$ 0/);
  cabe(l);
});

test('cierre con consignación parcial que cuadra', () => {
  const l = T.cierre({ ...cierreBase, consignaciones: [{ numero: 20, valor: 150000 }], contado: 250000 }), t = T.texto(l);
  assert.match(t, /Pendiente mano\s+\$ 250\.000/);
  assert.ok(t.includes('Cuadra exacto'));
  cabe(l);
});

test('cierre con faltante y con sobrante, con motivo', () => {
  const f = T.texto(T.cierre({ ...cierreBase, consignaciones: [], contado: 390000, motivo: 'Vuelto mal dado' }));
  assert.ok(f.includes('Faltan $ 10.000') && f.includes('Motivo: Vuelto mal dado') && f.includes('Ninguna'));
  const s = T.texto(T.cierre({ ...cierreBase, consignaciones: [], contado: 405000, motivo: 'Propina' }));
  assert.ok(s.includes('Sobran $ 5.000'));
  assert.strictEqual(T.diferencia(0, 0, 0), 'Cuadra exacto');
  assert.strictEqual(T.diferencia(0, 0, 5000), 'Todo consignado');
});

test('cierre del parqueadero (con tarjeta, sin lecturas) en 80 mm', () => {
  const l = T.cierre({ ...cierreBase, sede: 'Parqueadero', credito: undefined, tarjeta: 30000, consignaciones: [{ numero: 1, valor: 400000 }], pendiente: 0, contado: 0 });
  const t = T.texto(l, 42);
  assert.ok(t.includes('Tarjeta') && !t.includes('Credito') && !t.includes('Lectura'));
  cabe(l);
});

test('reimpresión lleva la marca COPIA', () => {
  assert.ok(T.texto(T.consignacion({ ...consig, copia: true })).includes('*** COPIA / REIMPRESION ***'));
  assert.ok(T.texto(T.cierre({ ...cierreBase, consignaciones: [], contado: 400000, copia: true })).includes('*** COPIA / REIMPRESION ***'));
});

test('consignación anulada dice ANULADA', () => {
  const t = T.texto(T.consignacion({ ...consig, anulado: true, motivo: 'Se contó mal', copia: true }));
  assert.ok(t.includes('ANULADA') && t.includes('Se contó mal'));
});
