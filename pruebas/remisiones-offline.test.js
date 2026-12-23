// Ejecutar: node --test pruebas/remisiones-offline.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Q = require('../js/remisiones/cola.js');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const op = (k, t, d, x = {}) => ({ k, t, d, ...x });

test('orden de envío: lo que falla no tranca lo que no depende de eso', () => {
  const l = [op('1', 'salir', { id: 's1' }, { error: 'no' }), op('2', 'remision', { id: 'r1', salida: 's1' }), op('3', 'evidencia', { remision: 'r1' }), op('4', 'volver', { id: 's1' }), op('5', 'remision', { id: 'r2', salida: 's2' })];
  assert.equal(Q.siguiente(l).k, '5');
  assert.equal(Q.siguiente(l.slice(0, 4)), null);
  assert.equal(Q.siguiente(l.map((x) => ({ ...x, error: null }))).k, '1');
  assert.equal(Q.siguiente([op('1', 'remision', { id: 'r1', salida: 's1' }, { error: 'x' }), op('2', 'volver', { id: 's1' })]).k, '2', 'una remisión trancada no impide terminar el día');
});

test('nunca se puede descartar una entrega: solo una salida vacía', () => {
  const s = op('1', 'salir', { id: 's1' }), r = op('2', 'remision', { id: 'r1', salida: 's1' });
  assert.equal(Q.puedeDescartar(s, [s]), true);
  assert.equal(Q.puedeDescartar(s, [s, r]), false);
  for (const t of ['remision', 'volver', 'evidencia', 'falla', 'correccion']) assert.equal(Q.puedeDescartar(op('1', t, { id: 'x' }), []), false, t);
  assert.ok(!Q.menor(r));
});

test('sin red o con la sesión vencida no es un rechazo: se guarda para después', () => {
  assert.ok(Q.rechazo({ code: 'P0001' }) && Q.rechazo({ code: '23505' }));
  for (const e of [new Error('network'), new Error('timeout'), { code: 'PGRST303' }, { code: '42501' }, { message: 'Failed to fetch' }]) assert.ok(!Q.rechazo(e));
  assert.ok(Q.sesionVencida({ code: 'PGRST303' }) && Q.sesionVencida({ message: 'JWT expired' }) && !Q.sesionVencida(new Error('network')));
});

test('el servidor acepta lo hecho sin señal: la página manda p_sin_senal y los datos de la salida', () => {
  const app = leer('js/remisiones/app.js'), sql = leer('supabase/77-remisiones-en-vivo.sql');
  assert.equal(app.match(/p_sin_senal: !!tarde/g).length, 2);
  assert.ok(app.includes('p_salida_datos: d.datos'));
  for (const m of ['conflicto_vehiculo', 'salida_cerrada_antes', 'vehiculo_no_disponible', 'conductor_con_otra_salida', 'km_distinto']) assert.ok(sql.includes(`'${m}'`), m);
});

test('la copia para abrir sin señal tiene todos los archivos de la página, y solo cubre Remisiones', () => {
  const html = leer('entregas.html'), sw = leer('sw.js'), lista = sw.match(/const ARCHIVOS = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g).map((x) => x.slice(1, -1));
  for (const f of lista) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
  for (const [, f] of html.matchAll(/(?:src|href)="((?!https?:|index\.html)[^"#]+)"/g)) assert.ok(lista.includes(f), `falta ${f} en sw.js`);
  assert.ok(lista.includes('js/vendor/jspdf-3.0.4.js') && leer('js/remisiones/tiquete.js').includes('js/vendor/jspdf-3.0.4.js'));
  assert.ok(leer('js/remisiones/app.js').includes("register('sw.js', { scope: './entregas.html' })"));
  assert.ok(leer('remisiones.html').includes("location.replace('entregas.html' + location.search + location.hash)"), 'la dirección vieja lleva a la nueva');
});

test('las otras páginas entran igual que antes: el modo sin señal es opcional', () => {
  const z = leer('js/zona.js');
  assert.equal(z.match(/o\.sinSenal &&/g).length, 2);
  for (const f of ['js/llenadero/app.js', 'js/parqueadero/app.js', 'js/nomina/app.js', 'js/servi10/app.js', 'js/usuarios.js']) assert.ok(!leer(f).includes('sinSenal'), f);
});
