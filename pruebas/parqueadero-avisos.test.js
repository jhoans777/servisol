'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const A = require('../js/parqueadero/avisos.js'), C = require('../js/parqueadero/cobro.js');
const lee = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const m = (placa, vence, x = {}) => ({ placa, vence, dia_pago: vence ? Number(vence.slice(8)) : null, ...x });

test('avisos: separa lo que debe, lo de hoy y lo de 5 días o menos', () => {
  const g = A.clasificar([m('AAA111', '2026-03-10'), m('BBB222', '2026-03-09'), m('CCC333', '2026-02-10'), m('DDD444', '2026-03-15'), m('EEE555', '2026-03-16'), m('FFF666', null), m('GGG777', '2026-03-11')], '2026-03-10', C.estadoMes);
  const p = (l) => l.map((x) => x.m.placa);
  assert.deepEqual([p(g.deben), p(g.hoy), p(g.pronto)], [['CCC333', 'BBB222'], ['AAA111'], ['GGG777', 'DDD444']]);
  assert.equal(A.cuantos(g), 5);
  assert.equal(A.cuantos(A.clasificar(undefined, '2026-03-10', C.estadoMes)), 0);
});

test('avisos: dice qué falta para encenderlos en este equipo', () => {
  const w = (x = {}) => ({ isSecureContext: true, PushManager: 1, Notification: { permission: 'default' }, matchMedia: () => ({ matches: false }), navigator: { userAgent: 'Android', serviceWorker: 1 }, ...x });
  assert.equal(A.impide(w()), '');
  assert.equal(A.impide(w({ isSecureContext: false })), 'candado');
  assert.equal(A.impide(w({ navigator: { userAgent: 'iPhone', serviceWorker: 1 } })), 'inicio');
  assert.equal(A.impide(w({ navigator: { userAgent: 'iPhone', serviceWorker: 1, standalone: true } })), '');
  assert.equal(A.impide(w({ Notification: { permission: 'denied' } })), 'bloqueado');
  const viejo = w(); delete viejo.PushManager; assert.equal(A.impide(viejo), 'navegador');
});

test('avisos: el SQL usa los mismos 5 días y la página solo llama funciones que existen', () => {
  const sql = lee('supabase/80-parqueadero-avisos.sql');
  assert.match(sql, new RegExp(`vence = p_dia \\+ ${A.DIAS}\\)`));
  for (const n of new Set((lee('js/parqueadero/avisos.js') + lee('js/parqueadero/app.js') + lee('supabase/functions/avisos/index.ts')).match(/parq_avisos_\w+/g))) assert.ok(sql.includes(`function web.${n}(`), n);
});

test('avisos: la función no lleva claves escritas y el aviso no trae placas ni plata', () => {
  const f = lee('supabase/functions/avisos/index.ts');
  assert.doesNotMatch(f, /sb_secret|eyJ|PRIVATE KEY/);
  assert.doesNotMatch(f, /placa|empresa|valor_mes/);
});
