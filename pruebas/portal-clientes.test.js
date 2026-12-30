// Portal de Clientes: lo que no se puede dañar sin darse cuenta. Se corre con: node --test pruebas/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sql = leer('supabase/100-portal-clientes.sql'), fn = leer('supabase/functions/portal/index.ts'), cli = leer('js/clientes/app.js'), pan = leer('js/portal/app.js');

test('el mismo usuario en la función, el panel y la entrada del cliente', () => {
  const sacar = (t) => eval('(' + t.match(/const normalUsuario = (.+?;) };|const normalUsuario = (.+);/)[0].replace('const normalUsuario = ', '').replace(/;$/, '').replace('(v: unknown)', '(v)') + ')');
  global.texto = (v, n) => String(v ?? '').trim().slice(0, n);
  for (const f of [fn, cli, pan].map(sacar)) for (const [a, b] of [['900.123.456-7', '9001234567'], [' 1010 101 ', '1010101'], ['Contador.Demo', 'contador.demo']]) assert.equal(f(a), b);
  delete global.texto;
  const dom = (t) => t.match(/DOMINIO = '([^']+)'/)[1];
  assert.equal(dom(fn), dom(cli)); assert.ok(!leer('js/supabase.js').includes(dom(cli)), 'distinto al del personal');
});

test('la sesión del cliente va aparte y su página nunca dice qué empresa es', () => {
  assert.match(cli, /storageKey: 'servisol-clientes'/);
  assert.deepEqual([...cli.matchAll(/\.rpc\('(\w+)'(, \{[^}]*\})?/g)].map((m) => m[1] + (m[2] || '')), ['portal_inicio', 'portal_mis_pagos, { p_modulo: m }', 'portal_cuenta, { p_modulo: m, p_ver: c.ver, p_saltar: mas ? c.filas.length : 0 }', 'portal_tiquete, { p_id: id }', 'portal_reportar_pago, { p_id: p.id, p_modulo: p.m, p: { valor: String(valor), fecha: d.fecha, medio: d.medio, referencia: d.referencia.trim() }', 'portal_cancelar_pago, { p_id: b.dataset.cancelar }']);
  assert.ok(!/(?<!storage)\.from\(/.test(cli), 'no lee tablas');
});

test('la contraseña temporal no se guarda, no se anota y no va en un enlace', () => {
  assert.ok(!/console\.\w+\([^)]*clave/i.test(fn + pan + cli)); assert.ok(!/wa\.me[^`]*clave/i.test(pan));
  assert.ok(!/(local|session)Storage/.test(pan + cli));
  assert.ok(!/p_clave|password/i.test(sql.replace(/--.*/g, '')), 'la base nunca recibe una contraseña');
});

test('todas las funciones de la 100 fijan la ruta, y las de crear o suspender son solo para el servidor', () => {
  const f = [...sql.matchAll(/create or replace function web\.(\w+)\([\s\S]*?as \$/g)];
  assert.ok(f.length > 15); for (const [t, n] of f) assert.match(t, /set search_path = ''/, n);
  assert.ok(!/drop table|truncate/i.test(sql.replace(/--.*/g, '')));
});

test('«Portal» es solo para gerentes y solo lo da el administrador', () => {
  assert.match(leer('supabase/functions/usuarios/index.ts'), /SOLO_GERENTES = \['nomina', 'servi10', 'portal'\]/);
  assert.match(leer('js/usuarios.js'), /SOLO_ADMIN = \['nomina', 'servi10', 'portal'\]/); assert.match(leer('js/sesion.js'), /\['nomina', 'servi10', 'portal'\]\.includes\(m\.id\)/);
});

test('el cliente con un solo módulo lo ve directo; con dos escoge, sin «Todo»', () => {
  assert.ok(!/cual = 'todo'|modulo: 'todo'/.test(cli)); assert.match(cli, /seg\.hidden = ms\.length < 2/); assert.match(cli, /cual = ms\[0\]\?\.modulo/);
});

test('el módulo se llama «Servicios» en todo lo que se lee (por dentro sigue siendo entregas)', () => {
  for (const f of ['entregas.html', 'remisiones.html', 'manifest.json', 'js/zona.js', 'js/sesion.js', 'js/usuarios.js', 'js/portal/app.js', 'js/clientes/app.js', 'js/llenadero/app.js', 'js/nomina/calculo.js', ...fs.readdirSync(path.join(__dirname, '../js/remisiones')).map((x) => 'js/remisiones/' + x)])
    assert.deepEqual(leer(f).match(/.{0,20}(?<![A-Za-z])Entregas(?![A-Za-z]).{0,20}|(una|la|las|esa|esta) servicios?\b/g), null, f);
  assert.match(leer('manifest.json'), /"start_url": "\.\/entregas\.html"/, 'la app ya instalada sigue abriendo');
});

test('fase 2: el estado de cada servicio o viaje', () => {
  const PC = require('../js/portal/cuenta.js'), e = (x) => PC.estado(x, '2026-12-30')?.[0];
  assert.equal(e({ fecha: '2026-12-01' }), undefined, 'sin revisar no dice nada de plata');
  for (const [x, r] of [[{ valor: null, saldo: 0 }, 'Precio por confirmar'], [{ valor: 100, saldo: 0 }, 'Pagado'], [{ valor: 100, saldo: 100, vence: '2026-12-29' }, 'Vencido'], [{ valor: 100, saldo: 100, vence: '2026-12-30' }, 'Por pagar'], [{ valor: 100, saldo: 100, vence: null }, 'Por pagar'], [{ valor: 100000, saldo: 40000 }, 'Faltan $ 40.000']]) assert.equal(e(x), r);
  assert.equal(PC.fecha('2026-12-01'), '1 dic 2026');
  assert.ok(!/<script/.test(PC.fila('llenadero', 'todo', { fecha: '2026-12-01', placa: '<script>', m3: 8 })));
  assert.match(PC.fila('entregas', 'todo', { id: 'a', numero: 5, fecha: '2026-12-01', items: [] }, true), /^<button[^>]+data-servicio/); assert.match(PC.fila('entregas', 'todo', { id: 'a', numero: 5, items: [] }), /^<div/);
});

test('fase 2: la plata sale del servidor solo con la cuenta revisada, y no se ven notas internas', () => {
  const s2 = leer('supabase/102-portal-cuentas.sql').replace(/--.*/g, '');
  assert.match(s2, /if not p_plata and p_ver <> 'todo' then raise exception 'EN_REVISION'/); assert.match(s2, /si boolean := web\.portal_revisada\(v\)/);
  assert.ok(!/\bnota\b(?!',)|motivo|registrado_por|\blat\b|vale\b/.test(s2.slice(s2.indexOf('function web.portal_cuenta_de'), s2.indexOf('function web.portal_revisar'))));
  const f = [...s2.matchAll(/create or replace function web\.(\w+)\([\s\S]*?as \$/g)]; assert.equal(f.length, 10); for (const [t, n] of f) assert.match(t, /set search_path = ''/, n);
  assert.ok(!/drop table|truncate|delete from/i.test(s2)); assert.match(pan, /p_debe: d\.resumen\.debe/, 'aprueba lo que tiene en pantalla');
});

test('fase 3: la plata que escribe el cliente se lee bien o no se lee', () => {
  const { leerPlata, sello } = require('../js/portal/cuenta.js');
  for (const [a, b] of [['1.250.000', 1250000], ['$ 80.000', 80000], ['5000', 5000], ['1.5', null], ['1,5', null], ['0', null], ['-20', null], ['12.34', null], ['', null], ['99.999.999.999', null]]) assert.equal(leerPlata(a), b, a);
  assert.match(sello('anulado'), /Anulado/);
});

test('fase 3: el cliente solo reporta; aprobar pasa por las funciones de siempre y bloquea la fila', () => {
  const s3 = leer('supabase/103-portal-pagos.sql').replace(/--.*/g, ''), f = [...s3.matchAll(/create or replace function web\.(\w+)\([\s\S]*?as \$/g)];
  assert.equal(f.length, 11); for (const [t, n] of f) assert.match(t, /set search_path = ''/, n);
  const ap = s3.slice(s3.indexOf('function web.portal_aprobar_pago'), s3.indexOf('function web.portal_rechazar_pago'));
  assert.match(ap, /for update/); assert.match(ap, /web\.rem_guardar_pago\(/); assert.match(ap, /web\.llen_registrar_pago\(/); assert.ok(!/insert into web\.(rem|llen)_/.test(s3));
  assert.ok(!/portal_aprobar|portal_rechazar/.test(cli)); assert.ok(!/drop table|truncate|delete from/i.test(s3)); assert.ok(!/for (update|delete|all) to/.test(s3), 'nadie cambia ni borra un comprobante');
});

test('«Ingresar» también sirve para clientes, con la misma cuenta y la sesión aparte', () => {
  const s = leer('js/sesion.js'); assert.match(s, /storageKey: 'servisol-clientes'/); assert.match(cli, /storageKey: 'servisol-clientes'/);
  const d = /'(clientes\.servisol\.com\.co)'/; assert.equal(s.match(d)[1], cli.match(d)[1]); assert.equal(s.match(d)[1], leer('supabase/functions/portal/index.ts').match(d)[1]);
  assert.ok(!/(localStorage|sessionStorage)\.setItem/.test(s.slice(s.indexOf('const entrarCliente'), s.indexOf('/* ---------- 2.'))), 'la contraseña no se guarda');
});
