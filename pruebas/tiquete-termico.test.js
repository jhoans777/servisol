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
const tiene = (t, lista) => { for (const x of lista) assert.ok(t.includes(x), x); };
const consig = { sede: 'parqueadero', codigo: 'CON-PARQ-000057', turno: 41, franja: 'dia', fecha: '2026-12-21T19:05:00Z', responsable: 'Juan Pérez Gómez', cedula: '1000000001',
  valor: 300000, saldoAnterior: 0, base: 50000, esperado: 520000, previo: 100000, queda: 120000, medio: 'Buzón / Caja fuerte', comprobante: '99123', estado: 'pendiente', nota: 'Billetes de 50 mil' };
const cierreBase = { sede: 'llenadero', turno: 12, abrio: 'Ana López', abiertoEn: '2026-12-21T11:00:00Z', cerro: 'Ana López', cerradoEn: '2026-12-21T23:10:00Z',
  efectivo: 450000, transferencias: 120000, credito: 800000, gastos: 50000 };

test('anchos: 58 mm = 32 letras, 80 mm = 42 letras; el ancho del punto se puede cambiar', () => {
  assert.strictEqual(T.ANCHO_MM, 58);
  assert.strictEqual(T.anchoDe(58), 32);
  assert.strictEqual(T.anchoDe(80), 42);
  assert.strictEqual(T.ancho(80), 80);
  assert.ok(T.texto([{ raya: true }]).split('\n')[0].length === 42, 'usa el ancho configurado');
  assert.strictEqual(T.ancho(70), 80, 'un ancho que no existe no cambia nada');
  assert.strictEqual(T.ancho(58), 58);
});

test('tiquete de consignación: todo lo que debe llevar', () => {
  const l = T.consignacion(consig), t = T.texto(l);
  tiene(t, ['SERVISOL GROUP', 'PARQUEADERO', 'CON-PARQ-000057', 'N.° 41 · Dia', '21 dic 2026', '2:05', 'Juan Pérez Gómez', '1000000001', '$ 50.000', 'Efectivo esperado', '$ 520.000',
    'Consignado previo', '$ 100.000', 'CONSIGNADO AHORA', '$ 300.000', 'Saldo pendiente', '$ 120.000', 'Buzón / Caja fuerte', '99123', 'Billetes de 50 mil', 'PENDIENTE DE VERIFICAR', 'Entrega', 'Recibe', 'No es factura de venta']);
  assert.ok(!t.includes('COPIA'), 'la original no dice copia');
  assert.ok(!t.includes('turnos anteriores'), 'sin saldo viejo no habla de turnos anteriores');
  const grande = l.find((x) => x.t === '$ 300.000');
  assert.ok(grande.g && grande.n, 'lo consignado va grande y en negrita');
  assert.ok(T.texto(T.consignacion({ ...consig, sede: 'llenadero' })).includes('LLENADERO DE AGUA'));
  cabe(l);
});

test('consigna el turno y además abona a turnos anteriores: sale el desglose', () => {
  const l = T.consignacion({ ...consig, valor: 350000, saldoAnterior: 50000, saldoAntes: 80000, saldoQueda: 30000,
    abonos: [{ turno: 38, franja: 'noche', abierto_en: '2026-12-20T23:00:00Z', valor: 50000 }] }), t = T.texto(l);
  tiene(t, ['$ 350.000', 'De este turno', '$ 300.000', 'De turnos anteriores', 'N.° 38 · Noche', 'Saldo anterior']);
  assert.match(t, /Saldo anterior\s+\$ 30\.000/);
  cabe(l);
});

test('solo saldo anterior: no inventa cuentas de un turno', () => {
  const l = T.consignacion({ sede: 'llenadero', codigo: 'CON-LLEN-000003', fecha: consig.fecha, responsable: 'Ana López', valor: 40000, saldoAnterior: 40000, saldoAntes: 40000, saldoQueda: 0,
    abonos: [{ turno: 5, abierto_en: '2026-12-20T13:00:00Z', valor: 40000 }], medio: 'Banco' }), t = T.texto(l);
  assert.ok(!t.includes('Efectivo esperado') && !t.includes('Saldo pendiente'));
  assert.match(t, /Saldo anterior\s+\$ 0/);
  cabe(l);
});

test('todo consignado deja el saldo en $ 0; el sobrante se dice sin negativos', () => {
  assert.match(T.texto(T.consignacion({ ...consig, valor: 420000, queda: 0 })), /Saldo pendiente\s+\$ 0/);
  assert.match(T.texto(T.consignacion({ ...consig, valor: 425000, queda: -5000 })), /Sobrante\s+\$ 5\.000/);
});

test('cierre con gastos por encima del efectivo: no sale como sobrante', () => {
  const b = { ...cierreBase, saldo: true, efectivo: 50000, gastos: 80000 };
  const a = T.texto(T.cierre({ ...b, pendiente: -30000, consignado: 0, consignaciones: [] }));
  assert.match(a, /GASTOS SOBRE EL EFECTIVO/); assert.match(a, /\$ 30\.000/); assert.ok(!/SOBRANTE|SALDO PENDIENTE/.test(a));
  // Además consignó 10.000 que no eran del turno
  const m = T.texto(T.cierre({ ...b, pendiente: -40000, consignado: 10000, consignaciones: [{ numero: 1, valor: 10000, foto: { queda: -40000 } }] }));
  assert.match(m, /GASTOS SOBRE EL EFECTIVO[^S]*\$ 30\.000[^S]*SOBRANTE[^G]*\$ 10\.000/);
  // Consignó de más, sin gastos de más: sigue siendo sobrante
  const s = T.texto(T.cierre({ ...b, gastos: 0, pendiente: -5000, consignado: 55000, consignaciones: [{ numero: 1, valor: 55000, foto: { queda: -5000 } }] }));
  assert.match(s, /SOBRANTE/); assert.ok(!s.includes('GASTOS SOBRE'));
});

test('estados de la consignación: confirmada, con diferencia y anulada', () => {
  assert.ok(T.texto(T.consignacion({ ...consig, estado: 'confirmada' })).includes('CONFIRMADA'));
  tiene(T.texto(T.consignacion({ ...consig, estado: 'con_diferencia', observacion: 'Faltaron 2 mil' })), ['CON DIFERENCIA', 'Faltaron 2 mil']);
  const t = T.texto(T.consignacion({ ...consig, estado: 'anulada', anulado: true, motivo: 'Se contó mal', copia: true }));
  assert.ok(t.includes('ANULADA') && t.includes('Se contó mal') && !t.includes('PENDIENTE DE VERIFICAR'));
});

test('cierre del llenadero: medidor contra m³ y saldo que queda', () => {
  const l = T.cierre({ ...cierreBase, saldo: true, base: 30000, pendiente: 10000, motivo: 'Vuelto mal dado', administracion: 20000,
    consignaciones: [{ numero: 12, codigo: 'CON-LLEN-000012', valor: 340000, saldo_anterior: 40000 }, { numero: 13, codigo: 'CON-LLEN-000013', valor: 90000 }, { numero: 14, codigo: 'CON-LLEN-000014', valor: 999, anulado: true }],
    lecturas: { ini: 1200, fin: 1290, m3: 85, descuadre: 5 } });
  const t = T.texto(l);
  tiene(t, ['CIERRE DE TURNO', 'Lectura inicial', '1.200', '1.290', 'Marco el medidor', '90 m3', 'Agua despachada', '85 m3', 'Diferencia', '+5 m3', 'Cobro administracion', 'CON-LLEN-000012', 'SALDO PENDIENTE', '$ 10.000', 'Vuelto mal dado']);
  assert.match(t, /Efectivo esperado\s+\$ 400\.000/);
  assert.match(t, /Total consignado\s+\$ 390\.000/, 'lo que pagó de turnos anteriores no cuenta para este');
  assert.ok(!t.includes('CON-LLEN-000014'), 'la anulada no sale');
  assert.ok(!/Contado|Faltan/.test(t));
  cabe(l);
});

test('cierre del parqueadero: franja, dos personas, tarjeta, y cierre automático', () => {
  const l = T.cierre({ ...cierreBase, sede: 'parqueadero', franja: 'noche', participantes: ['Ana López', 'Luis Díaz'], credito: undefined, tarjeta: 30000, cerro: 'Cierre automático',
    consignaciones: [], pendiente: 400000, saldo: true });
  const t = T.texto(l, 42);
  tiene(t, ['N.° 12 · Noche', 'Ana López, Luis Díaz', 'Tarjeta', 'Automatico', 'Ninguna', '$ 400.000']);
  assert.ok(!t.includes('Credito') && !t.includes('Lectura'));
  cabe(l);
});

test('si después del cierre se anula una consignación, la copia lo dice', () => {
  const t = T.texto(T.cierre({ ...cierreBase, saldo: true, pendiente: 0, consignado: 400000, consignaciones: [{ numero: 1, valor: 300000 }, { numero: 2, valor: 100000, anulado: true }], copia: true }));
  assert.match(t, /Anulada despues\s+\$ 100\.000/);
  assert.match(t, /Total consignado\s+\$ 400\.000/);
});

test('cierres de antes (con conteo): se siguen pudiendo reimprimir', () => {
  const f = T.texto(T.cierre({ ...cierreBase, consignaciones: [], contado: 390000, motivo: 'Vuelto mal dado' }));
  tiene(f, ['Faltan $ 10.000', 'Motivo: Vuelto mal dado', 'Ninguna']);
  const p = T.texto(T.cierre({ ...cierreBase, consignaciones: [{ numero: 20, valor: 150000 }], contado: 250000 }));
  assert.match(p, /Pendiente mano\s+\$ 250\.000/);
  assert.ok(p.includes('Cuadra exacto') && p.includes('#000020'));
  assert.strictEqual(T.diferencia(0, 0, 0), 'Cuadra exacto');
  assert.strictEqual(T.diferencia(0, 0, 5000), 'Todo consignado');
  assert.strictEqual(T.diferencia(10, 15, 0), 'Sobran $ 5');
});

test('la reimpresión lleva la marca COPIA', () => {
  assert.ok(T.texto(T.consignacion({ ...consig, copia: true })).includes('*** COPIA ***'));
  assert.ok(T.texto(T.cierre({ ...cierreBase, consignaciones: [], pendiente: 0, saldo: true, copia: true })).includes('*** COPIA ***'));
});

test('remisión del Llenadero en 80 mm: datos, firma y nombres', () => {
  const d = { numero: '000123', fecha: '28/12/2026', entrega: '2:35 p. m.', salida: '', senor: 'Empresa de Ejemplo con un nombre bastante largo S.A.S.', ciudad: 'Cartagena', conductor: 'Conductor de Ejemplo con Nombre Muy Largo', placa: 'ABC123',
    m3: 10, valor: 80000, descripcion: 'Suministro de agua', observaciones: 'Vale 456', despacho: 'Ana Ejemplo' };
  const l = T.despacho(d), t = T.texto(l, 42);
  tiene(t, ['SERVICOM INDUSTRIALES S.A.S.', 'NIT 900.614.330-6', 'No. 000123', 'ABC123', '10 m³', '$ 80.000', 'Vale 456', 'Despachado por: Ana Ejemplo', 'Recibido por']);
  assert.ok(t.split('\n').every((x) => x.length <= 42), 'cabe en 80 mm');
  assert.ok(!t.includes('Hora salida'), 'la hora vacía no sale');
  const suya = T.despacho({ ...d, firma: { trazos: 'M0 0L9 9', nombre: 'Ana Ejemplo' } });
  assert.strictEqual(suya.filter((x) => x.firma).length, 1);
  assert.ok(T.texto(suya, 42).includes('Despachado por: Ana Ejemplo'));
  const otra = T.texto(T.despacho({ ...d, firma: { trazos: 'M0 0L9 9', nombre: 'Luis Jefe' } }), 42);
  tiene(otra, ['Ana Ejemplo', 'Firma: Luis Jefe']);
  assert.ok(!otra.includes('Despachado por: Luis'), 'el que firma no queda como el que despachó');
  assert.ok(T.texto(T.despacho({ ...d, numero: '' }), 42).includes('No. pendiente'));
});
