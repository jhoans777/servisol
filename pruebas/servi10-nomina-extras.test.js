// Horas extra y recargos de Servi 10: extra es solo lo que pase de 105 en la quincena. Usa el cálculo real de js/servi10/app.js.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const A = require('../js/servi10/asignar.js'), P = require('../js/servi10/pagos.js');
const src = fs.readFileSync(path.join(__dirname, '../js/servi10/app.js'), 'utf8').replace(/\r\n/g, '\n');
const corte = src.slice(src.indexOf('  // Días de mes comercial'), src.indexOf('  const listaNomina = '));
const V = { smmlv: 2100000, aux_transporte: 0, jornada_semanal: 42, nocturno_desde: 19, nocturno_hasta: 6, recargo_nocturno: 35, extra_diurna: 25, extra_nocturna: 75, dominical: 90, dominical_nocturno: 215, salud: 4, pension: 4 };
const FEST = ['2027-01-01', '2027-01-11'];
const liquidar = (turnos) => { // turnos: { día: [desde, hasta] }
  const dias = Array.from({ length: 15 }, (_, i) => '2027-01-' + String(i + 1).padStart(2, '0')), celdas = {};
  dias.forEach((f, i) => { const t = turnos[i + 1]; celdas['b|' + f] = t ? { fecha: f, turno_id: 'x', tramos: [{ desde: t[0], hasta: t[1] }] } : { fecha: f, novedad: 'DES' }; });
  const min = (h) => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
  const dep = {
    jornadaQ: (v) => Math.round(Number(v.jornada_semanal) * 250) / 100, domNoc: (v) => Number(v.dominical_nocturno ?? 215), window: { S10Asignar: A, S10Pagos: P }, celdas, nomNov: [], llave: (b, f) => b + '|' + f, rangoQ: () => ({ desde: dias[0], hasta: dias[14], dias }), vigentes: () => V,
    casillaNomina: (b, c) => c, esGerente: () => false, peso: Math.round, aMin: min, durTramo: (t) => (min(t.hasta) - min(t.desde) + 1440) % 1440,
    esDomFest: (f) => FEST.includes(f) || new Date(f).getUTCDay() === 0, diaSem: (f) => new Date(f).getUTCDay(), sumarDias: (f, n) => new Date(Date.parse(f) + n * 864e5).toISOString().slice(0, 10),
  };
  return new Function(...Object.keys(dep), corte + '\nreturn liquidar;')(...Object.values(dep))({ id: 'b', nombre: 'B', salario: 2100000 });
};
const repetir = (n, t, desde = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [desde + i, t]));

test('105 horas exactas: ninguna extra, aunque haya semanas de más de 42', () => {
  const r = liquidar({ ...repetir(12, ['06:00', '14:00']), 13: ['05:00', '14:00'] });
  assert.equal(r.horas, 105); assert.equal(r.h_ex_d, 0); assert.equal(r.ex_d, 0);
  assert.equal(r.h_noc, 1); // de 5 a 6 a. m.
});
test('106 horas: solo una extra, con su valor', () => {
  const r = liquidar({ ...repetir(11, ['06:00', '14:00']), 12: ['06:00', '15:00'], 13: ['06:00', '15:00'] });
  assert.equal(r.horas, 106); assert.equal(r.h_ex_d, 1);
  assert.equal(r.ex_d, 12500); // hora de 10.000 (2.100.000 / 210) más 25 %
});
test('lo que pasa de 105 de noche es hora extra con el mismo porcentaje, más su recargo nocturno', () => {
  const r = liquidar({ ...repetir(12, ['06:00', '14:00']), 13: ['06:00', '14:00'], 14: ['14:00', '22:00'] }); // 104 + 8
  assert.equal(r.horas, 112); assert.equal(r.h_ex_d, 7); assert.equal(r.h_noc, 3);
  assert.equal(r.ex_d, 87500); assert.equal(r.rec_noc, 10500); assert.equal(r.ex_n, undefined);
});
test('menos de 105 horas: sin extras y con los recargos de siempre', () => {
  const r = liquidar(repetir(6, ['14:00', '22:00'], 4)); // lunes 4 a sábado 9
  assert.equal(r.horas, 48); assert.equal(r.h_ex_d, 0); assert.equal(r.h_noc, 18); assert.equal(r.rec_noc, 63000); assert.equal(r.h_df, 0);
});
test('festivo de 2 a 10 p. m.: 5 h dominicales y 3 h dominicales nocturnas al 215 %, sin contarlas dos veces', () => {
  const r = liquidar({ 1: ['14:00', '22:00'] });
  assert.equal(r.h_df, 5); assert.equal(r.h_dn, 3); assert.equal(r.h_noc, 0);
  assert.equal(r.rec_df, 45000); // 5 × 10.000 × 90 %
  assert.equal(r.rec_dn, 34500); // 3 × 10.000 × 115 %: el otro 100 % ya va en el sueldo
  assert.equal(r.rec_noc, 0); assert.equal(r.devengado, r.sueldo + 45000 + 34500);
});
