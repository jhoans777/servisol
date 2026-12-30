// Ejecutar: node --test pruebas/turnos-caja.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../js/turnos-caja.js');

const en = (t) => Date.parse(t + ':00-05:00'); // hora de Colombia
const sql = fs.readFileSync(path.join(__dirname, '../supabase/71-turnos-obligatorios-saldos.sql'), 'utf8');
const plata = (n) => '$ ' + Number(n).toLocaleString('es-CO');

test('parqueadero: Día 6 a 18 cierra a las 20:00 (01:00 UTC) y Noche 18 a 6 cierra a las 8:00 (13:00 UTC)', () => {
  const dia = C.franja(en('2026-12-22T06:00'));
  assert.deepStrictEqual(dia, { franja: 'dia', fin: en('2026-12-22T18:00'), vence: en('2026-12-22T20:00') });
  assert.strictEqual(new Date(dia.vence).toISOString(), '2026-12-23T01:00:00.000Z');
  assert.strictEqual(C.franja(en('2026-12-22T17:59')).franja, 'dia');
  const noche = C.franja(en('2026-12-22T18:00'));
  assert.deepStrictEqual(noche, { franja: 'noche', fin: en('2026-12-23T06:00'), vence: en('2026-12-23T08:00') });
  assert.strictEqual(new Date(noche.vence).toISOString(), '2026-12-23T13:00:00.000Z');
  assert.deepStrictEqual(C.franja(en('2026-12-23T05:59')), noche, 'la madrugada es la misma noche');
  assert.strictEqual(C.franja(en('2026-12-31T23:00')).vence, en('2027-01-01T08:00'), 'cambio de año');
});

test('llenadero: se cierra en la medianoche que sigue (05:00 UTC)', () => {
  assert.strictEqual(new Date(C.vence('llenadero', en('2026-12-22T07:30'))).toISOString(), '2026-12-23T05:00:00.000Z');
  assert.strictEqual(C.vence('llenadero', en('2026-12-22T23:59')), en('2026-12-23T00:00'));
  assert.strictEqual(C.vence('llenadero', en('2026-12-23T00:00')), en('2026-12-24T00:00'));
  assert.strictEqual(C.vence('parqueadero', en('2026-12-22T07:30')), en('2026-12-22T20:00'));
});

test('consignar plata (parcial): no más de lo que hay y con destino', () => {
  const b = { pendiente: 100000, medio: 'Banco' };
  assert.strictEqual(C.revisar({ ...b, valor: 40000 }), '');
  assert.strictEqual(C.revisar({ ...b, valor: 0 }), 'VALOR_NO_VALIDO');
  assert.strictEqual(C.revisar({ ...b, valor: 100001 }), 'CONSIGNACION_MAYOR pendiente=100000');
  assert.strictEqual(C.revisar({ ...b, valor: 40000, medio: 'Otro' }), 'FALTA_DESTINO');
});

test('hacer cierre: en $ 0 cierra; con plata sin consignar pide la razón', () => {
  const b = { cerrar: true, pendiente: 100000 };
  assert.strictEqual(C.revisar({ cerrar: true, pendiente: 0 }), '');
  assert.strictEqual(C.revisar(b), 'FALTA_MOTIVO');
  assert.strictEqual(C.revisar({ ...b, motivo: ' a ' }), 'FALTA_MOTIVO');
  assert.strictEqual(C.revisar({ ...b, motivo: 'Se prestó para un repuesto' }), '');
  assert.strictEqual(C.revisar({ cerrar: true, pendiente: -5000 }), 'FALTA_MOTIVO');
});

test('aviso del cierre: lo que falta, o los gastos que pasaron el efectivo', () => {
  assert.strictEqual(C.diferencia(0, plata), null);
  assert.strictEqual(C.diferencia(100000, plata).titulo, 'Falta consignar $ 100.000');
  const g = C.diferencia(-50000, plata);
  assert.strictEqual(g.titulo, 'Los gastos pasaron el efectivo por $ 50.000');
  assert.ok(!/sobra/i.test(g.titulo + g.texto));
});

test('un solo botón de hacer cierre en cada página; consignar, solo en el Llenadero', () => {
  for (const p of ['llenadero', 'parqueadero']) {
    const h = fs.readFileSync(path.join(__dirname, `../${p}.html`), 'utf8');
    assert.strictEqual((h.match(/>Consignar</g) || []).length, p === 'llenadero' ? 1 : 0, p);
    assert.strictEqual(h.match(/>Hacer cierre</g).length, 1, p);
    assert.ok(!/Consignar y cerrar|Consignar plata/.test(h), p);
  }
});

test('cierre del día: suma turnos y jefes, y queda en $ 0 al consignar todo', () => {
  const { cuentas } = require('../js/llenadero/cierre-dia.js');
  const t = { efectivo: 800000, gastos: 70000, consignado: 300000, falta: 430000, cerrado: false }, j = { efectivo: 50000, consignado: 0, falta: 50000 };
  assert.deepStrictEqual(cuentas({ turnos: [t], jefes: [j] }), { efectivo: 850000, gastos: 70000, consignado: 300000, falta: 480000, abiertos: 1, otros: 0 });
  assert.strictEqual(cuentas({ turnos: [{ ...t, consignado: 730000, falta: 0, cerrado: true }], jefes: [{ ...j, consignado: 50000, falta: 0 }] }).falta, 0);
  assert.strictEqual(cuentas({ turnos: [{ efectivo: 32000, gastos: 82000, consignado: 0, falta: 0, cerrado: true }], jefes: [] }).otros, 50000, 'los gastos de más no bajan lo de otros');
});

test('saldo de turnos anteriores: aparte del turno actual y sin pasarse', () => {
  const b = { pendiente: 0, saldoDebe: 30000, medio: 'Corresponsal' };
  assert.strictEqual(C.revisar({ ...b, saldo: 30000 }), '');
  assert.strictEqual(C.revisar({ ...b, saldo: 30001 }), 'SALDO_MAYOR saldo=30000');
  assert.strictEqual(C.textoPendiente(30000, 120000, plata), 'Pendiente turnos anteriores: $ 30.000 + Turno actual: $ 120.000');
  assert.strictEqual(C.textoPendiente(30000, null, plata), 'Pendiente turnos anteriores: $ 30.000');
  assert.strictEqual(C.textoPendiente(0, 120000, plata), '');
  assert.match(C.textoError({ message: 'SALDO_MAYOR saldo=30000' }, plata), /\$ 30\.000/);
  assert.match(C.textoError({ message: 'CONSIGNA_SIN_RESPUESTA' }, plata), /NO imprima/);
  assert.strictEqual(C.textoError({ message: 'OTRO' }, plata), null);
});

test('la página y el SQL 71 usan los mismos destinos y los mismos códigos de error', () => {
  for (const m of C.MEDIOS) assert.ok(sql.includes(`'${m}'`), m);
  for (const e of Object.keys(C.ERRORES).filter((x) => x !== 'FALTA_RAZON')) assert.ok(sql.includes(e), e);
});

test('el SQL 71 no borra registros de plata ni descuenta del sueldo', () => {
  assert.ok(!/delete\s+from\s+web\.(parq|llen)_(consignaciones|turnos|gastos|despachos)/i.test(sql));
  assert.ok(!/web\.nom_/i.test(sql), 'no toca Nómina');
});
