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
  assert.deepEqual([...cli.matchAll(/\.rpc\('(\w+)'(, \{[^}]*\})?/g)].map((m) => m[1] + (m[2] || '')), ['portal_inicio', "portal_modulo, { p_modulo: m.modulo }"]);
  assert.ok(!/\.from\(/.test(cli), 'no lee tablas');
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
  assert.ok(!/'todo'|Todo'/.test(cli)); assert.match(cli, /seg\.hidden = ms\.length < 2/); assert.match(cli, /cual = ms\[0\]\?\.modulo/);
});

test('el módulo se llama «Servicios» en todo lo que se lee (por dentro sigue siendo entregas)', () => {
  for (const f of ['entregas.html', 'remisiones.html', 'manifest.json', 'js/zona.js', 'js/sesion.js', 'js/usuarios.js', 'js/portal/app.js', 'js/clientes/app.js', 'js/llenadero/app.js', 'js/nomina/calculo.js', ...fs.readdirSync(path.join(__dirname, '../js/remisiones')).map((x) => 'js/remisiones/' + x)])
    assert.deepEqual(leer(f).match(/.{0,20}(?<![A-Za-z])Entregas(?![A-Za-z]).{0,20}|(una|la|las|esa|esta) servicios?\b/g), null, f);
  assert.match(leer('manifest.json'), /"start_url": "\.\/entregas\.html"/, 'la app ya instalada sigue abriendo');
});
