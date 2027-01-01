// Pagos y préstamos de Servi 10 (js/servi10/pagos.js): sueldo, cuotas, lo que se debe, el mensaje y el comprobante.
const test = require('node:test'), assert = require('node:assert');
const P = require('../js/servi10/pagos.js'), N = require('../js/nomina/calculo.js');
const Q1 = { anio: 2027, mes: 1, quincena: 1 }, Q2 = { anio: 2027, mes: 1, quincena: 2 };
const R = { bombero_id: 'a', salud: 40000, pension: 40000, otros_desc: 5000, total_desc: 85000, total_pagos: 1000000, neto: 915000 };
const pr = (mas) => ({ id: 'p', bombero_id: 'a', concepto: 'Moto', activo: true, cuota: 60000, saldo: 100000, fecha: '2027-01-10', ...mas });

test('el bombero gana el mínimo de Parámetros y el gerente lo de su ficha', () => {
  assert.equal(P.sueldoMes({ tipo: 'bombero', salario: 1750905 }, { smmlv: 1927746 }), 1927746);
  assert.equal(P.sueldoMes({ tipo: 'gerente', salario: 2626357 }, { smmlv: 1927746 }), 2626357);
  assert.equal(P.sueldoMes({ tipo: 'bombero', salario: 1 }, null), 0);
});
test('la cuota se descuenta una vez, y la última no pasa del saldo', () => {
  const r = P.conPrestamos(R, P.cuotas([pr()], 'a', Q1));
  assert.equal(r.prestamo, 60000); assert.equal(r.neto, 855000); assert.equal(r.prestamos[0].saldo, 40000);
  assert.equal(P.conPrestamos(r, P.cuotas([pr()], 'a', Q1)).neto, 855000); // repetirlo no descuenta doble
  assert.equal(P.cuotas([pr({ saldo: 40000 })], 'a', Q1)[0].valor, 40000);
  assert.equal(P.conPrestamos(r, []).neto, 915000);
});
test('no se descuenta antes de la fecha del préstamo, ni a otro, ni si ya terminó', () => {
  assert.equal(P.cuotas([pr({ fecha: '2027-01-16' })], 'a', Q1).length, 0);
  assert.equal(P.cuotas([pr({ fecha: '2027-01-16' })], 'a', Q2).length, 1);
  assert.equal(P.cuotas([pr(), pr({ activo: false })], 'b', Q1).length, 0);
  assert.equal(P.cuotas([pr({ activo: false })], 'a', Q1).length, 0);
});
test('lo que se debe: desde enero de 2027, según ingreso, retiro y pagos hechos', () => {
  const b = { id: 'a', activo: true, fecha_ingreso: '2026-01-01' }, pago = { bombero_id: 'a', ...Q1 };
  assert.equal(P.debe(b, [], '2027-01-14').length, 0);
  assert.equal(P.debe(b, [], '2027-01-15').length, 1);
  assert.equal(P.debe(b, [pago], '2027-01-30').length, 1);
  assert.equal(P.debe(b, [pago], '2027-02-28').length, 3); // 30 ene, 15 feb y 28 feb
  assert.equal(P.debe({ ...b, fecha_ingreso: '2027-02-01' }, [], '2027-02-15').length, 1);
  assert.equal(P.debe({ ...b, fecha_ingreso: null, creado_en: '2027-02-03T10:00:00Z' }, [], '2027-02-15').length, 1);
  assert.equal(P.debe({ ...b, activo: false, retiro: '2027-01-20' }, [], '2027-03-30').length, 2);
  assert.equal(P.debe({ ...b, activo: false, retiro: null }, [], '2027-03-30').length, 0);
});
test('estados: al día, pendiente, se le debe y pagado', () => {
  const b = { id: 'a', activo: true, fecha_ingreso: '2026-01-01' }, t = (hoy, pagado = false) => N.textoEstado({ pagado, debe: P.debe(b, [], hoy) }, N.fechaPago(Q1), hoy);
  assert.equal(t('2027-01-10'), 'Al día'); assert.equal(t('2027-01-15'), 'Pendiente'); assert.equal(t('2027-01-29'), 'Pendiente');
  assert.equal(t('2027-01-30'), 'Se le debe 1 quincena'); assert.equal(t('2027-01-30', true), 'Pagado');
});
test('la carpeta: Servi 10 / mes / empleado, con nombres que Windows acepta', () => {
  assert.deepEqual(P.ruta('Yenifer Julio Batista', Q1), ['Servi 10', '2027-01', 'Yenifer Julio Batista']);
  assert.deepEqual(P.ruta(' Ana: "La/Mona"  Ruiz. ', { anio: 2026, mes: 12, quincena: 2 }, '123'), ['Servi 10', '2026-12', 'Ana LaMona Ruiz 123']);
  assert.deepEqual(P.ruta('Ana', Q1, '', 'SERVI 10'), ['2027-01', 'Ana']);
});
test('el mensaje lleva cada renglón, el neto y el lugar del enlace', () => {
  const c = { nombre: 'Ana Prueba', tipo: 'servi10', renglones: [['Sueldo (15 días)', 963873, false], ['Dominical y festivo nocturno (5 h)', 52783, false], ['Salud', 40666, true]], neto: 975990 };
  const m = N.mensaje({ pagado: true, nombre: 'Ana Prueba', fecha_pago: '2027-01-15', metodo_pago: 'Nequi', debe: [] }, c, Q1, '2027-01-15');
  for (const t of ['Hola, Ana Prueba.', '1 al 15 de enero de 2027 ya fue pagada', 'Dominical y festivo nocturno (5 h): $ 52.783', '- Salud: $ 40.666', 'NETO PAGADO: $ 975.990', N.ADJUNTO, 'EDS Servi 10']) assert(m.includes(t), t);
});
