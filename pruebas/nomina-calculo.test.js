// Ejecutar: node --test pruebas/nomina-calculo.test.js
const test = require('node:test');
const assert = require('node:assert');
const N = require('../js/nomina/calculo.js');
const P = { auxilio_mensual: 249095, auxilio_tope: 3501810, salud_pct: 4, pension_pct: 4 };
const fijo = { tipo: 'fijo', nombre: 'Ana Pérez', salario: 1750905, auxilio: true, seguridad: true, prestamo: 0 };
const diario = { tipo: 'diario', nombre: 'Luis', dias: 7.5, tarifa_diaria: 60000, valor_diario: 70000, auxilio: true, seguridad: false };

test('fechas de pago: 15, 30 y fin de febrero', () => {
  assert.equal(N.fechaPago({ anio: 2026, mes: 12, quincena: 1 }), '2026-12-15');
  assert.equal(N.fechaPago({ anio: 2026, mes: 12, quincena: 2 }), '2026-12-30');
  assert.equal(N.fechaPago({ anio: 2027, mes: 2, quincena: 2 }), '2027-02-28');
  assert.equal(N.fechaPago({ anio: 2028, mes: 2, quincena: 2 }), '2028-02-29');
  assert.deepEqual(N.deFecha('2026-12-15'), { anio: 2026, mes: 12, quincena: 1 });
  assert.deepEqual(N.deFecha('2026-12-31'), { anio: 2026, mes: 12, quincena: 2 });
  assert.deepEqual(N.mover({ anio: 2026, mes: 12, quincena: 2 }, 1), { anio: 2027, mes: 1, quincena: 1 });
  assert.deepEqual(N.mover({ anio: 2027, mes: 1, quincena: 1 }, -1), { anio: 2026, mes: 12, quincena: 2 });
  assert.equal(N.maxDias({ anio: 2026, mes: 12, quincena: 2 }), 16);
});

test('estados: al día, pendiente y cuántas quincenas se deben', () => {
  const q30 = { anio: 2026, mes: 12, quincena: 2, pago: '2026-12-30', vence: '2027-01-15', neto: 1 };
  const q15 = { anio: 2027, mes: 1, quincena: 1, pago: '2027-01-15', vence: '2027-01-30', neto: 1 };
  const e = (pago, hoy, f = {}) => [N.textoEstado(f, pago, hoy), N.plazo(f, pago, hoy)];
  assert.deepEqual(e('2026-12-30', '2026-12-18'), ['Al día', 'Faltan 12 días']);
  assert.deepEqual(e('2026-12-15', '2026-12-18'), ['Al día', 'Sin pago registrado aquí']);
  assert.deepEqual(e('2026-12-30', '2026-12-30', { debe: [q30] }), ['Pendiente', 'Pagar hoy']);
  assert.deepEqual(e('2026-12-30', '2027-01-14', { debe: [q30] }), ['Pendiente', 'Pendiente hace 15 días']);
  assert.deepEqual(e('2027-01-15', '2027-01-05', { debe: [q30] }), ['Pendiente', 'Faltan 10 días']);
  assert.deepEqual(e('2027-01-15', '2027-01-15', { debe: [q30, q15] }), ['Se le deben 2 quincenas', 'Pagar hoy']);
  assert.deepEqual(e('2026-12-30', '2027-01-15', { debe: [q30, q15] }), ['Se le debe 1 quincena', 'Vencido hace 16 días']);
  assert.deepEqual(e('2027-01-15', '2027-01-16', { debe: [q15] }), ['Pendiente', 'Pendiente hace 1 día']);
  const pago = { debe: [q30, q15], pagado: true, fecha_pago: '2027-01-15' };
  assert.deepEqual(e('2027-01-15', '2027-01-15', pago), ['Pagado', 'Pagado el 15/01/2027']);
  assert.equal(N.deudas(pago, '2027-01-15').length, 1, 'sigue faltando la anterior');
});

test('cálculo: los mismos valores que dio el SQL', () => {
  assert.equal(N.calcular({ ...fijo, prestamo: 100000 }, P).neto, 829965);
  const c = N.calcular(diario, P);
  assert.deepEqual([c.subtotal, c.transporte, c.descuentos, c.neto], [525000, 62274, 0, 587274]);
  const s = N.calcular({ ...diario, seguridad: true }, P);
  assert.equal(s.descuentos, 42000, 'sobre los días, nunca sobre el transporte');
  assert.equal(N.calcular({ ...fijo, salario: 5000000 }, P).transporte, 0, 'pasa el tope');
  assert.ok(N.calcular({ ...fijo, salario: 5000000 }, { ...P, auxilio_tope: 0 }).transporte > 0, 'sin tope');
});

test('bono: junto, separado y salarial', () => {
  const b = { ...fijo, bono: 300000 };
  assert.equal(N.calcular(b, P).neto, 929965, 'por separado no entra');
  assert.equal(N.calcular({ ...b, bono_junto: true }, P).neto, 1079965);
  assert.equal(N.calcular({ ...b, bono_junto: true, con_bono: false }, P).neto, 929965, 'manda lo escogido al pagar');
  const s = N.calcular({ ...b, bono_junto: true, bono_salarial: true }, P);
  assert.deepEqual([s.salud, s.pension, s.neto], [41018, 41018, 1067965]);
  assert.ok(N.renglones(s, 'fijo').some(([x, v]) => x === 'Bono' && v === 150000));
});

test('lo pagado no se recalcula', () => {
  const snapshot = { neto: 1 };
  assert.equal(N.calcular({ ...fijo, pagado: true, snapshot }, { ...P, salud_pct: 10 }), snapshot);
});

test('qué impide pagar', () => {
  const f = (x) => N.falta(x, N.calcular(x, P));
  assert.equal(f(diario), '');
  assert.equal(f({ ...diario, valor_diario: null, tarifa_diaria: 0 }), 'Asignar valor diario');
  assert.equal(f({ ...diario, dias: 0 }), 'Faltan los días');
  assert.equal(f({ ...fijo, salario: 0 }), 'Falta el sueldo');
  assert.equal(f({ ...fijo, prestamo: 9000000 }), 'Los descuentos superan el pago');
});

test('mensajes, archivo y teléfono', () => {
  const q = { anio: 2026, mes: 12, quincena: 1 };
  const m = N.mensaje({ ...diario, debe: [{ pago: '2026-12-15', vence: '2026-12-18' }] }, N.calcular(diario, P), q, '2026-12-18');
  assert.match(m, /7,5 días × \$ 70\.000: \$ 525\.000/); assert.match(m, /Se le debe 1 quincena \(15\/12\/2026\)/); assert.doesNotMatch(m, /PAGADO|adjunta/);
  const pag = { ...fijo, pagado: true, fecha_pago: '2026-12-15', metodo_pago: 'Nequi' }; pag.snapshot = { ...N.calcular(fijo, P), tipo: 'fijo', nombre: 'Ana Pérez' };
  assert.match(N.mensaje(pag, pag.snapshot, q, '2026-12-18'), /NETO PAGADO: \$ 929\.965/);
  assert.equal(N.archivo('Ana  Pérez: "X"/..', q), 'Comprobante-Ana-Pérez-X-15-12-2026.pdf');
  assert.equal(N.telefono('310 501 7944'), '573105017944'); assert.equal(N.telefono('573105017944'), '573105017944');
});

test('puesto', () => {
  assert.equal(N.puesto({ puestos: ['parqueadero', 'celador'] }), 'Parqueadero, Celador');
  assert.equal(N.puesto({ puestos: [] }), 'Sin puesto');
  assert.equal(N.puesto({}), 'Sin puesto');
});

test('por turno: turnos reportados por su valor, sin nada de ley, y el ajuste con su nota', () => {
  const reporte = { turnos: 12, d: 2, n: 3, c1: 4, c2: 3, f: 1, lista: [] };
  const f = { tipo: 'por_turno', valor_turno: 80000, reporte, ajuste: 0, auxilio: true, seguridad: true, bono: 50000, con_bono: true, prestamo: 9000 };
  const c = N.calcular(f, P);
  assert.equal(`${N.cuentaTurnos(c)} = ${N.plata(c.subtotal)}`.replace(/\s/g, ' '), '12 turnos (D: 2, N: 3, C1: 4, C2: 3) × $ 80.000 = $ 960.000');
  assert.deepEqual([c.neto, c.transporte, c.salud, c.pension, c.bono, c.prestamo, c.descuentos], [960000, 0, 0, 0, 0, 0, 0]);
  assert.equal(N.falta(f, c), '');
  const menos = N.calcular({ ...f, ajuste: -50000, nota: 'Anticipo' }, P);
  assert.equal(menos.neto, 910000);
  assert.deepEqual(N.renglones(menos, 'por_turno')[1], ['Descuento: Anticipo', 50000, true]);
  assert.equal(N.calcular({ ...f, ajuste: 20000 }, P).neto, 980000);
  assert.equal(N.calcular({ ...f, valor_turno: 85000 }, P).neto, 1020000);
  assert.equal(N.calcular({ ...f, valor_turno: 85000, pagado: true, snapshot: c }, P).neto, 960000); // la foto no cambia
});
test('por turno: sin reporte no se inventan turnos', () => {
  const f = { tipo: 'por_turno', valor_turno: 80000, reporte: null, ajuste: 0 }, c = N.calcular(f, P);
  assert.deepEqual([c.turnos, c.neto, N.falta(f, c)], [0, 0, 'Falta enviar el reporte quincenal desde Parqueadero → Horarios']);
});
