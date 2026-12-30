// Ejecutar: node --test pruebas/parqueadero-recibo.test.js
const test = require('node:test');
const assert = require('node:assert');
const R = require('../js/parqueadero/recibo.js');

const base = { numero: 1234, placa: 'ABC123', vehiculo: 'mula', entrada_en: '2026-12-12T12:42:00Z', entrada_por_nombre: 'Juan Pérez Gómez' };

test('recibo de entrada', () => {
  const t = R.texto(R.entrada(base, { dia: 20000, hora: 2000 }));
  for (const x of ['Parqueadero', 'EDS SERVI10 S.A.S.', 'NIT 901.773.135-0', 'Cr 56 2810 Arroz Barato', 'Tel. 310 503 6080', 'RECIBO DE ENTRADA', 'N.° 001234', 'ABC-123', 'Mula', '7:42', 'Juan P.', '$20.000 el día', 'No es factura de venta']) assert.ok(t.includes(x), x);
  assert.ok(t.split('\n').every((l) => l.length <= R.ANCHO), 'cabe en 58 mm');
  assert.ok(!/toleran|15 min/i.test(t), 'la tolerancia no aparece');
});

test('recibo de entrada de un objeto', () => {
  const t = R.texto(R.entrada({ ...base, placa: 'OBJ0007', vehiculo: 'objeto', objeto: 'Carpa azul', nombre: 'Ana Ruiz' }, { dia: 5000 }));
  assert.ok(t.includes('Carpa azul') && t.includes('Ana Ruiz') && t.includes('$5.000 por día'));
});

test('recibo de pago con la cuenta', () => {
  const e = { ...base, salida_en: '2026-12-13T14:50:00Z', dias: 1, horas: 3, valor_dia: 20000, valor_hora: 2000, calculado: 26000, cobrado: 26000, medio: 'Efectivo', salida_por_nombre: 'Ana Ruiz' };
  const t = R.texto(R.pago(e));
  for (const x of ['RECIBO DE PAGO', '1 día x $20.000', '3 horas x $2.000', '$6.000', 'TOTAL', '$26.000', 'Efectivo', 'Ana R.']) assert.ok(t.includes(x), x);
  assert.ok(t.split('\n').every((l) => l.length <= R.ANCHO));
});

test('el recibo como mensaje de WhatsApp', () => {
  const e = { ...base, salida_en: '2026-12-13T14:50:00Z', dias: 1, horas: 3, valor_dia: 20000, valor_hora: 2000, calculado: 26000, cobrado: 26000, medio: 'Efectivo', salida_por_nombre: 'Ana Ruiz' };
  const t = R.mensaje(R.pago(e));
  for (const x of ['*EDS Servi 10*', '*N.° 001234*', '*ABC-123*', '1 día x $20.000: $20.000', '*TOTAL: $26.000*', 'Pagó con: Efectivo']) assert.ok(t.includes(x), x);
  assert.match(R.mensaje(R.entrada(base, { dia: 20000, hora: 2000 })), /Entró: 12 dic 2026 7:42/);
});

test('recibo de pago con otro valor y sin recibo de entrada', () => {
  const e = { ...base, salida_en: '2026-12-12T15:00:00Z', dias: 0, horas: 3, valor_dia: 20000, valor_hora: 2000, calculado: 6000, cobrado: 4000, corregido: true, medio: 'Transferencia', salida_por_nombre: 'Gerente', recibo_perdido: true, retira_nombre: 'Pedro Gil', retira_cedula: '1047000111' };
  const t = R.texto(R.pago(e));
  assert.ok(!t.includes('3 horas'), 'si se cambió el cobro, solo el total');
  assert.ok(t.includes('$4.000') && t.includes('Pedro Gil') && t.includes('C.C. 1047000111'));
});

test('el recibo lleva el logo de Servi 10 en el papel y en la pantalla, no el de Servicom', () => {
  const T = require('../js/tiquete-termico.js'), I = require('../js/impresora.js'), L = require('../js/parqueadero/logo-servi10.js'), S = require('../js/logo-termico.js');
  const e = { vehiculo: 'mula', placa: 'ABC123', numero: 7, entrada_en: '2026-12-12T07:42:00-05:00', entrada_por_nombre: 'Ana Ejemplo' }, l = require('../js/parqueadero/recibo.js').entrada(e, { dia: 20000, hora: 2000 });
  const b = Buffer.from(I.escpos(T.sencillo(l), 80)), i = b.indexOf(Buffer.from([0x1d, 0x76, 0x30, 0]));
  assert.equal(i, 8, 'va de primero'); assert.ok(b.subarray(i + 8).subarray(0, L.ancho / 8 * L.alto).equals(Buffer.from(L.puntos, 'base64')));
  const h = T.html(l); assert.ok(h.includes(L.png) && !h.includes(S.png)); assert.ok(!T.texto(T.sencillo(l), 42).includes('undefined'));
});
