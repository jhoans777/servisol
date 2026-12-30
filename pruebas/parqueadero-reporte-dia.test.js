// node --test pruebas/parqueadero-reporte-dia.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../js/parqueadero/reporte-dia.js');
const C = require('../js/parqueadero/cobro.js');

const transfer = [
  { que: 'carro', placa: 'ABC123', carros: 1, valor: 20000, en: '2027-01-05T15:30:00Z', referencia: '778812', estado: 'llego' },
  { que: 'mes', placa: 'CAS060', carros: 3, valor: 1050000, en: '2027-01-05T14:00:00Z', referencia: '', foto: 'pagos/x.webp', estado: null },
  { que: 'carro', placa: 'XYZ987', carros: 1, valor: 4000, en: '2027-01-05T16:00:00Z', referencia: '', estado: 'no_llego', repetida: true },
];

test('el reporte del día suma turnos y administración, y trae cada transferencia con su estado', () => {
  const t = R.dia({ fecha: 'Martes 5 de enero', transfer, revisar: ['Mañana falta gente en Horarios'], admin: { efectivo: 0, transferencias: 1050000, tarjeta: 0 },
    turnos: [{ quien: 'Ana', franja: 'Día', efectivo: 50000, transferencias: 24000, tarjeta: 0, gastos: 5000 }] });
  assert.match(t, /Total cobrado: \*\$1\.124\.000\*/);
  assert.match(t, /Día, Ana: \$74\.000$/m);
  assert.match(t, /Transferencias: 3 por \$1\.074\.000/);
  assert.match(t, /ABC-123 \$20\.000 ref\. 778812 ✅ llegó/);
  assert.match(t, /CAS-060 y 2 más \$1\.050\.000 \(mensualidad\) con foto ⏳ por revisar/);
  assert.match(t, /XYZ-987 \$4\.000 sin referencia ⚠️ repetida ❌ no llegó/);
  assert.ok(t.indexOf('CAS-060') < t.indexOf('ABC-123')); // por hora
  assert.match(t, /Para revisar\*\n• Mañana falta gente/);
});

test('el del turno dice cuánto efectivo se entrega, y no inventa transferencias', () => {
  const x = { nombre: 'Turno N.° 4 · Día', quien: 'Ana', efectivo: 50000, transferencias: 0, tarjeta: 0, gastos: 20000, transfer: [] };
  assert.match(R.turno(x), /Efectivo para entregar \$30\.000/);
  assert.match(R.turno({ ...x, gastos: 60000 }), /gastos pasaron el efectivo por \$10\.000/);
  assert.doesNotMatch(R.turno(x), /onsign/);
  assert.match(R.turno(x), /No hubo transferencias/);
  assert.match(R.enlace('a & b'), /^https:\/\/wa\.me\/\?text=a%20%26%20b$/);
});

test('placas parecidas: un solo error, no más', () => {
  for (const [a, b] of [['CAS060', 'CAS06O'], ['CAS060', 'CSA060'], ['CAS060', 'CAS0660'], ['CAS060', 'CAS06'], ['CAS060', 'BAS060']]) assert.ok(C.parecidas(a, b) && C.parecidas(b, a), a + ' ' + b);
  for (const [a, b] of [['CAS060', 'CAS060'], ['CAS060', 'CAS172'], ['CAS060', 'BAT060'], ['R4045', 'ABC123'], ['CAS', 'CAT']]) assert.ok(!C.parecidas(a, b), a + ' ' + b);
});

test('Horarios: el cuadro y el reporte de Nómina son de la quincena que se ve', () => {
  const a = require('fs').readFileSync(require('path').join(__dirname, '..', 'js/parqueadero/app.js'), 'utf8'), ok = require('node:assert').ok;
  ok(a.includes('const diasR = esQ ? dias : T.diasDe(mes)') && a.includes('const r = T.resumen(idx, p.id, diasR);'), 'no suma el mes en Quincena');
  ok(a.includes("const v = modoH === 'quincena' ? quiH") && a.includes('if (jefe) repSigue();') && !a.includes('repDeHoy'), 'el reporte no abre en la quincena de hoy');
});
