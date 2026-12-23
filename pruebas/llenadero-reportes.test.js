// Ejecutar: node --test pruebas/llenadero-reportes.test.js
// Precios, cuadre del medidor, crédito pagado/pendiente y nombres de los Excel del Llenadero
const test = require('node:test');
const assert = require('node:assert');
globalThis.APP_CONFIG = { app: { empresa: 'Servisol Group' }, tarifas: { umbralM3: 4, tarifaMenor: 10000, tarifaMayor: 8000 } };
require('../js/llenadero/medidor.js');
require('../js/llenadero/reportes.js');
const P = require('../js/llenadero/precios.js');
const M = globalThis.SCMeter, R = globalThis.SCReports;
const t = (f, h) => Date.parse(`${f}T${h}:00-05:00`);
let n = 0;
const desp = (x) => ({ id: 'D' + ++n, numero: n, fecha: '2026-12-17', ts: t('2026-12-17', '10:00'), turnoId: 'A', placa: 'ABC-123', emp: 'Concretec', ec: 'Ana', modo: 'Contado', medio: 'Efectivo', valor: 0, operador: 'Olga', pago: null, ...x });

test('crédito: precio de la empresa; sin precio, 8.000', () => {
  const precios = { concretec: { nombre: 'Concretec', precio: 7000 }, vial: { nombre: 'Vial', precio: 8000 } };
  const v = (empresa) => P.valor(10, { modo: 'Crédito', empresa, precios });
  assert.equal(v('Concretec'), 70000);
  assert.equal(v('  CONCRETEC '), 70000, 'mayúsculas y espacios');
  assert.equal(v('Vial'), 80000);
  assert.equal(v('Nueva'), 80000);
  assert.equal(P.valor(2, { modo: 'Crédito', empresa: 'Nueva', precios }), 16000, 'crédito no usa la tarifa por cantidad');
});

test('contado: menos de 4 m³ a 10.000; desde 4 m³ exactos a 8.000', () => {
  const v = (m3) => P.valor(m3, { modo: 'Contado', empresa: 'Concretec', precios: { concretec: { precio: 7000 } } });
  assert.deepEqual([v(3), v(4), v(5)], [30000, 32000, 40000]);
});

test('precios guardados con la clave vieja (sin tildes) siguen sirviendo y no se duplican', () => {
  const viejo = { 'vias bolivar': { nombre: 'Vías Bolívar', precio: 7000 } };
  assert.equal(P.deEmpresa(viejo, 'vías bolívar'), 7000);
  assert.deepEqual(P.conPrecio(viejo, 'Vías Bolívar', 7500), { 'vías bolívar': { nombre: 'Vías Bolívar', precio: 7500 } });
  assert.deepEqual(P.conPrecio(viejo, 'Vías Bolívar', null), {});
});

const estado = {
  turno: null, gastos: [],
  disp: [desp({ ini: 800, fin: 890, m3: 90, modo: 'Crédito', valor: 630000, pago: 'P1' }), desp({ turnoId: 'B', ts: t('2026-12-17', '15:00'), emp: 'CONCRETEC ', ini: 900, fin: 1000, m3: 100, modo: 'Crédito', valor: 700000 }),
    desp({ turnoId: 'hist-1', emp: 'Particular', ec: 'Particular', placa: 'XYZ-1', ini: 0, fin: 0, m3: 50, valor: 400000 })],
  cierres: [{ turnoId: 'B', fecha: '2026-12-17', ini: 900, last: 1000, abiertoEn: 2, operador: 'Pedro' }, { turnoId: 'A', fecha: '2026-12-16', ini: 800, last: 900, abiertoEn: 1, operador: 'Olga' },
    { turnoId: 'hist-1', fecha: '2026-12-17', ini: null, last: null, abiertoEn: 3 }],
};

test('un día con dos turnos se cuadra turno por turno y la carga histórica no cuenta', () => {
  const q = R.resolve(estado, { type: 'dia', day: '2026-12-17' }).cuadre;
  assert.deepEqual(q.filas.map((f) => [f.turno.id, f.desc, f.gap]), [['A', 10, 0], ['B', 0, 0]]);
  assert.equal(q.desc, 10);
});

test('mes, rango y empresa no llevan cuadre', () => {
  for (const f of [{ type: 'mes', month: '2026-12' }, { type: 'rango', from: '2026-12-01', to: '2026-12-31' }, { type: 'dia', day: '2026-12-17', empresa: 'Concretec' }]) {
    const r = R.resolve(estado, f);
    assert.equal(r.cuadre, null); assert.doesNotMatch(R.whatsapp(r), /escuadre|medidor/);
  }
});

test('crédito pagado y pendiente, y una empresa escrita de dos formas es una sola', () => {
  const c = R.cifras(R.resolve(estado, { type: 'mes', month: '2026-12', empresa: 'concretec' }, { pagos: [{ empresa_norm: 'concretec', valor_total: 630000 }, { empresa_norm: 'otra', valor_total: 5 }] }));
  assert.deepEqual([c.viajes, c.credito, c.pagado, c.pendiente, c.recaudo, c.gastos, c.neta], [2, 1330000, 630000, 700000, 630000, null, null]);
});

test('sin pagos (operador) el recaudo no aparece como $ 0', () => {
  const r = R.resolve(estado, { type: 'dia', day: '2026-12-17' });
  assert.equal(R.cifras(r).recaudo, null); assert.doesNotMatch(R.whatsapp(r), /Recaudo|neta/);
});

test('fechas al revés se ordenan y un rango largo no se corta', () => {
  assert.deepEqual(R.periodo({ type: 'rango', from: '2026-12-31', to: '2026-12-01' }), { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(R.eachDate('2020-01-01', '2026-12-31').length, 2557);
});

test('nombres de archivo y hora de Bogotá', () => {
  const nom = (f, e) => R.nombre(R.resolve(estado, f, e), 'xlsx');
  assert.equal(nom({ type: 'mes', month: '2026-12' }), 'Llenadero_Mensual_2026-12.xlsx');
  assert.equal(nom({ type: 'dia', day: '2026-12-17' }), 'Llenadero_Diario_2026-12-17.xlsx');
  assert.equal(nom({ type: 'turno', turno: { id: 'B', fecha: '2026-12-17', ini: 900, end: 1000, cerradoEn: t('2026-12-17', '19:05') } }), 'Llenadero_Turno_2026-12-17_cierre_1905.xlsx');
  assert.equal(M.dateFromTs(Date.parse('2026-12-18T03:00:00Z')), '2026-12-17');
});

test('mejor mes: por m³ o por ventas, y ninguno si no hubo ventas', () => {
  const s = [[10, 0, 0, 90], [30, 5, 5, 5], [30, 0, 0, 10]].map(([m3, contado, credito_pagado, credito_pendiente], i) => ({ periodo: `2026-0${i + 1}-01`, m3, contado, credito_pagado, credito_pendiente }));
  assert.equal(R.mejorPeriodo(s, 'm3').periodo, '2026-02-01', 'en empate, el primero');
  assert.equal(R.mejorPeriodo(s, 'valor').periodo, '2026-01-01');
  assert.equal(R.mejorPeriodo([{ m3: 0, contado: 0, credito_pagado: 0, credito_pendiente: 0 }], 'm3'), null);
});

test('crédito con abono: lo abonado cuenta como pagado y el resto como pendiente', () => {
  const s = M.statsFor([desp({ m3: 10, modo: 'Crédito', valor: 80000, abonado: 30000 }), desp({ m3: 5, modo: 'Crédito', valor: 40000, pago: 'P', abonado: 40000 }), desp({ m3: 5, valor: 40000 })], []);
  assert.deepEqual([s.crVal, s.crPag, s.cartera], [120000, 70000, 50000]);
  assert.deepEqual(s.byPend, { Concretec: { 'ABC-123': 50000 } });
});

test('administración antes, entre y después de los turnos: no hay diferencia falsa y sale por nombre', () => {
  const x = (hora, turnoId, ini, fin, o) => desp({ ts: t('2026-12-17', hora), turnoId, ini, fin, m3: fin - ini, valor: 1000, ...o });
  const c = (turnoId, ini, last, hora) => ({ turnoId, fecha: '2026-12-17', ini, last, operador: 'Olga', abiertoEn: t('2026-12-17', hora), cerradoEn: t('2026-12-17', '20:00'), resumen: {} });
  const e = { gastos: [{ fecha: '2026-12-17', turnoId: 'A', valor: 100, ts: 1 }], turno: null, cierres: [c('hist-adm-20261217', null, null, '00:00'), c('A', 100, 130, '08:00'), c('B', 140, 150, '13:00')], disp: [
    x('07:00', 'hist-adm-20261217', 90, 100, { operador: 'Gina' }), x('09:00', 'A', 100, 120), x('10:00', 'A', 120, 130, { operador: 'Gina', porAdmin: true, medio: 'Transferencia' }),
    x('12:00', 'hist-adm-20261217', 130, 140, { operador: 'Gina', modo: 'Crédito' }), x('14:00', 'B', 140, 150), x('21:00', 'hist-adm-20261217', 150, 160, { operador: 'Aldo' })] };
  const r = R.resolve(e, { type: 'dia', day: '2026-12-17' });
  assert.deepEqual(r.cuadre.filas.map((f) => [f.turno.id, f.desc]), [['A', 0], ['B', 0]]); assert.equal(r.cuadre.desc, 0); assert.equal(r.cuadre.hasEnd, true);
  assert.deepEqual(r.recibido.map(R.delJefe).map((q) => [q.nombre, q.enMano, q.tr, q.cr]), [['Aldo', 1000, 0, 0], ['Gina', 1000, 1000, 1000]]);
  assert.equal(r.stats.admM3, 30); assert.equal(r.stats.efn, 1900, 'la caja de los turnos no lleva lo de administración'); assert.equal(r.stats.total, 5000);
  assert.match(R.whatsapp(r), /Gina: efectivo \$1\.000/);
  assert.equal(R.resolve(e, { type: 'turno', turno: R.deCierre(e.cierres[0]) }).cuadre, null, 'el registro de administración no se cuadra');
});
