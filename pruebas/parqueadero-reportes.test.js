// Ejecutar: node --test pruebas/parqueadero-reportes.test.js
// Reportes del Parqueadero: períodos, comparación, mejor día (sin mensualidades) y Excel
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const R = require('../js/parqueadero/reportes.js'), X = require('../js/parqueadero/excel.js');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const d = (dia, diarios = 0, pagaron = 0, x = {}) => ({ d: dia, diarios, pagaron, meses: 0, meses_n: 0, entraron: pagaron, gastos: 0, pico: 0, pico_m: 0, pico_en: null, ...x });
const fechas = (p) => [p.desde, p.hasta, p.antes.desde, p.antes.hasta];

test('mes en curso: se compara con el anterior hasta el mismo día; uno cerrado, completo', () => {
  assert.deepEqual(fechas(R.periodo({ modo: 'mes', mes: '2027-06' }, '2027-06-18')), ['2027-06-01', '2027-06-18', '2027-05-01', '2027-05-18']);
  assert.deepEqual(fechas(R.periodo({ modo: 'mes', mes: '2027-05' }, '2027-06-18')), ['2027-05-01', '2027-05-31', '2027-04-01', '2027-04-30']);
  assert.deepEqual(fechas(R.periodo({ modo: 'mes', mes: '2027-01' }, '2027-06-18')).slice(2), ['2026-12-01', '2026-12-31']);
  assert.equal(R.periodo({ modo: 'mes', mes: '2027-03' }, '2027-03-30').antes.hasta, '2027-02-28', 'febrero no tiene 30');
  assert.equal(R.periodo({ modo: 'mes', mes: '2027-04' }, '2027-04-30').antes.hasta, '2027-03-31', 'el último día se compara con el mes completo');
  assert.equal(R.finMes('2028-02'), '2028-02-29');
});
test('30 días y rango: se comparan con los mismos días justo antes', () => {
  const t = R.periodo({ modo: '30' }, '2027-03-10'); assert.equal(R.entre(t.desde, t.hasta), 30);
  assert.deepEqual(fechas(t), ['2027-02-09', '2027-03-10', '2027-01-10', '2027-02-08']);
  assert.deepEqual(fechas(R.periodo({ modo: 'rango', desde: '2027-01-15', hasta: '2027-02-15' }, '2027-03-10')), ['2027-01-15', '2027-02-15', '2026-12-14', '2027-01-14']);
  assert.equal(R.periodo({ modo: 'rango', desde: '2027-03-01', hasta: '2027-03-31' }, '2027-03-10').hasta, '2027-03-10', 'no pasa de hoy');
  for (const [desde, hasta] of [['', '2027-01-01'], ['2027-02-02', '2027-02-01'], ['2027-04-01', '2027-04-02'], ['2025-01-01', '2027-01-01']]) assert.ok(R.periodo({ modo: 'rango', desde, hasta }, '2027-03-10').error, desde);
});
test('el cambio no se inventa si antes no se usaba la app o no hubo ventas', () => {
  assert.equal(R.cambio(120, 100, '2027-01-01', '2026-12-10'), 20); assert.equal(R.cambio(80, 100, '2027-01-01', '2026-12-10'), -20);
  assert.equal(R.cambio(120, 100, '2026-12-01', '2026-12-10'), null); assert.equal(R.cambio(120, 0, '2027-01-01', '2026-12-10'), null); assert.equal(R.cambio(1, 1, '2027-01-01', null), null);
});
test('el mejor día se mide con los carros diarios: un pago grande de mensualidades no lo gana', () => {
  const l = [d('2027-01-04', 300, 3), d('2027-01-05', 100, 9, { meses: 9000 }), d('2027-01-06', 300, 2), d('2027-01-07')];
  assert.deepEqual(R.mejores(l, 'diarios').map((x) => x.d.slice(8)), ['06', '04', '05']); // empate: la más reciente; sin ventas no sale
  assert.equal(R.mejores(l, 'pagaron')[0].d, '2027-01-05'); assert.equal(R.total(l), 9700);
});
test('promedio por día de la semana y la más floja: sin hoy ni los días antes de la app', () => {
  const l = [d('2027-01-01', 0), d('2027-01-08', 200, 10), d('2027-01-15', 400, 20), d('2027-01-14', 50, 1), d('2027-01-22', 0)]; // los viernes 1, 8, 15 y 22
  const s = R.porSemana(l, '2027-01-22', '2027-01-05'), v = s.find((x) => x.s === 5);
  assert.deepEqual([v.n, v.diarios, v.pagaron], [2, 300, 15]); assert.deepEqual(s.map((x) => x.s), [1, 2, 3, 4, 5, 6, 0]); assert.equal(s[0].n, 0);
  assert.equal(R.floja(l, 'diarios', '2027-01-22', '2027-01-05').d, '2027-01-14'); assert.equal(R.floja(l.slice(4), 'diarios', '2027-01-22', null), null);
});
test('por mes suma diarios y mensualidades', () => {
  assert.deepEqual(R.porMes([d('2026-12-31', 5), d('2027-01-01', 7, 1, { meses: 3 }), d('2027-01-02', 1)]).map((x) => [x.mes, x.total]), [['2026-12', 5], ['2027-01', 11]]);
});
test('Excel: cuatro hojas y los totales cuadran', () => {
  const dias = [d('2027-01-04', 300, 3, { gastos: 40, pico: 5, pico_m: 2, pico_en: '2027-01-05T00:00:00+00:00' }), d('2027-01-05', 100, 1, { meses: 900, meses_n: 2 })];
  const h = R.hojas({ dias, p: { curso: true }, meses: R.porMes(dias), hoy: '2027-01-06', primero: '2026-12-10', titulo: 'enero 2027', por: 'Ana', sacado: 'hoy', pared: (t) => Date.parse(t) - 5 * 3600e3 });
  assert.deepEqual(h.map((x) => x.nombre), ['Resumen', 'Día por día', 'Días de la semana', 'Por mes']); assert.equal(h[0].filas[0][1].v, 1300); assert.equal(h[3].filas[0][1], 1300);
  for (const x of h) for (const f of x.filas) assert.ok(f.length <= x.columnas.length, x.nombre);
  assert.equal(h[1].filas.reduce((t, f) => t + f[2], 0), 1300); assert.equal(h[1].filas[0][11], 2);
  const txt = Buffer.from(X.libro(h)).toString('utf8'); assert.ok(txt.startsWith('PK') && txt.includes('Mejor fecha: Lunes 4 de enero') && !txt.includes('NaN') && !txt.includes('undefined'));
});
test('solo jefes: el servidor revisa el permiso y la página quita la pestaña a los empleados', () => {
  const sql = leer('supabase/89-parqueadero-reportes.sql'), app = leer('js/parqueadero/app.js');
  assert.match(sql, /if not web\.es_jefe\('parqueadero'\) then raise exception 'SIN_PERMISO'/); assert.ok(!/\b(insert into|update web|delete from|drop table)\b/i.test(sql));
  assert.match(app, /\(jefe \? \[\['horario', 'Horarios'\], \['reportes', 'Reportes'\]/); assert.match(app, /if \(jefe\) reportes\.eventos\(\); else \$\('\[data-vista=reportes\]'\)\.remove\(\)/);
});
