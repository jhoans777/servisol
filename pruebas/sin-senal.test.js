// Ejecutar: node --test pruebas/sin-senal.test.js
// Llenadero y Parqueadero sin internet: orden, repetidos, turnos (84), bloqueos y copia para abrir sin señal
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r/g, '');
class Almacen { getItem(k) { return this[k] ?? null; } setItem(k, v) { this[k] = String(v); } removeItem(k) { delete this[k]; } }
Object.defineProperty(globalThis, 'localStorage', { value: new Almacen(), configurable: true }); // sin IndexedDB, la cola usa localStorage
const S = require('../js/sin-senal.js');
const llen = leer('js/llenadero/app.js'), parq = leer('js/parqueadero/app.js'), sql = leer('supabase/86-sin-senal.sql');
const op = (k, t, n, x = {}) => ({ k, t, n, ...x });

test('Llenadero sube placas → despachos → gastos; Parqueadero, entradas → salidas', () => {
  const l = [op('1', 'gasto', 1), op('2', 'desp', 2), op('3', 'placa', 3), op('4', 'desp', 4), op('5', 'gasto', 5), op('6', 'placa', 6)];
  assert.deepEqual(S.ordenar(l).map((x) => x.k), ['3', '6', '2', '4', '1', '5']);
  // Parqueadero: el carro que sale y vuelve a entrar en el mismo corte sube en ese orden
  assert.deepEqual(S.ordenar([op('4', 'salida', 4), op('2', 'salida', 2), op('1', 'entrada', 1), op('3', 'entrada', 3)]).map((x) => x.k), ['1', '2', '3', '4']);
  assert.equal(l[0].k, '1', 'no cambia la lista original');
});

test('un registro retenido no tranca a los demás, pero sí lo que depende de él', () => {
  const e = op('1', 'entrada', 1, { id: 'a', error: 'no' }), s = op('2', 'salida', 2, { id: 'a' }), otro = op('3', 'salida', 3, { id: 'b' });
  assert.equal(S.siguiente([e, s, otro]).k, '3');
  assert.equal(S.siguiente([e, s]), null);
  assert.equal(S.siguiente([{ ...e, error: null }, s]).k, '1');
});

test('sin red, servidor caído o sesión vencida no es un rechazo: el registro se queda en la cola', () => {
  for (const e of [new Error('Failed to fetch'), new Error('timeout'), { code: 'PGRST303', message: 'JWT expired' }, { code: '42501', message: 'permission denied' }, { code: '57014' }, { code: '08006' }]) assert.ok(!S.rechazo(e), JSON.stringify(e));
  for (const e of [{ code: 'P0001', message: 'YA_SALIO' }, { code: '23505' }, { code: '42501', message: 'new row violates row-level security policy' }]) assert.ok(S.rechazo(e), JSON.stringify(e));
  assert.ok(S.sesionVencida({ code: 'PGRST303' }) && S.sesionVencida({ message: 'JWT expired' }) && !S.sesionVencida(new Error('timeout')));
});

test('hora real de Colombia, identificador único y código OFF-XXXX sin repetir', () => {
  assert.equal(S.ahora(Date.parse('2026-12-25T03:05:09Z')), '2026-12-24T22:05:09.000-05:00');
  assert.equal(Date.parse(S.ahora(1766600000123)), 1766600000123);
  const u = new Set(Array.from({ length: 500 }, S.uuid)); assert.equal(u.size, 500);
  for (let i = 0; i < 200; i++) assert.match(S.codigo(), /^OFF-[A-HJ-NP-Z2-9]{4}$/);
});

test('la cola queda en el equipo aunque se cierre la página, y cada persona envía solo lo suyo', async () => {
  const a = S.crear('prueba'); await a.abrir('ana');
  const hoy = Date.now; Date.now = () => hoy() + 36e5; await a.poner({ t: 'reloj' }); Date.now = hoy; await a.poner({ t: 'despues' });
  assert.deepEqual(a.lista().map((x) => x.t), ['reloj', 'despues'], 'si atrasan el reloj, el orden sigue');
  const z = S.crear('prueba'); await z.abrir('ana'); await z.poner({ t: 'ultimo' }); assert.equal(z.lista().at(-1).t, 'ultimo'); assert.ok(z.lista().at(-1).n > z.lista()[1].n);
  await a.releer(); for (const x of [...a.lista()]) await a.quitar(x.k);
  await a.poner({ t: 'gasto', d: { id: 'g1' }, origen: 'turno' }); await a.poner({ t: 'placa', d: { placa: 'ABC-123' }, origen: 'turno' });
  assert.deepEqual(a.lista().map((x) => x.t).sort(), ['gasto', 'placa']);
  for (const x of a.lista()) { assert.match(x.k, /^[0-9a-f-]{36}$/); assert.equal(x.usuario, 'ana'); assert.match(x.hecho, /-05:00$/); }
  const b = S.crear('prueba'); await b.abrir('ana'); assert.equal(b.lista().length, 2, 'abrir otra vez no pierde nada');
  await b.cambiar(b.lista()[0].k, { error: 'no' }); assert.equal(b.lista().filter((x) => x.error).length, 1, 'el rechazado sigue ahí');
  await a.releer(); assert.equal(a.lista().filter((x) => x.error).length, 1);
  await b.quitar(b.lista()[0].k); await a.releer(); assert.equal(a.lista().length, 1, 'lo que envió una pestaña no lo repite la otra');
  const c = S.crear('prueba'); await c.abrir('beto'); assert.equal(c.lista().length, 0);
});

/* ---------- Copia para abrir sin señal ---------- */
const resp = (u) => ({ ok: true, status: 200, u, headers: { 'x-de': u }, blob: async () => u });
const trabajador = (archivo, scope, { red = (u) => resp(u), viejas = [] } = {}) => {
  const copias = new Map(viejas.map((k) => [k, new Map()])), ev = {}, pedidos = [];
  const self = { registration: { scope: 'https://x.test/' + scope }, location: { origin: 'https://x.test' }, clients: { claim: async () => {} }, skipWaiting: async () => {}, addEventListener: (t, f) => { (ev[t] ||= []).push(f); } };
  const cx = { self, URL, Set, Map, Promise, setTimeout: (f, n) => { const t = setTimeout(f, n); t.unref?.(); return t; }, console, navigator: { onLine: true }, Response, fetch: async (u) => { const d = u.url || u; pedidos.push(d); return red(d); },
    caches: { keys: async () => [...copias.keys()], delete: async (k) => copias.delete(k), open: async (k) => { if (!copias.has(k)) copias.set(k, new Map()); const m = copias.get(k); return { put: async (u, r) => m.set(u, r), match: async (u) => m.get(String(u).split('?')[0]) }; } } };
  cx.importScripts = (f) => vm.runInContext(leer(f), cx); vm.createContext(cx); vm.runInContext(leer(archivo), cx);
  const lanzar = async (t, e = {}) => { let r; const esperas = []; for (const f of ev[t] || []) f({ ...e, waitUntil: (p) => esperas.push(p), respondWith: (p) => { r = p; } }); await Promise.all(esperas); return r && await r; };
  return { copias, ev, pedidos, lanzar, cx };
};
const lista = (n) => { const t = trabajador('sw.js', 'x'); return vm.runInContext(`PAGINAS['${n}']`, t.cx); };

test('sw.js: cada página tiene su copia con versión, completa y sin tocar las otras', async () => {
  assert.equal(lista('entregas.html').copia, 'servisol-remisiones-9', 'la copia de Entregas');
  for (const [p, copia] of [['llenadero.html', 'servisol-llenadero-'], ['parqueadero.html', 'servisol-parqueadero-']]) {
    const { archivos, copia: c } = lista(p); assert.match(c, new RegExp(`^${copia}\\d+$`));
    for (const f of archivos) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
    for (const [, f] of leer(p).matchAll(/(?:src|href)="((?!https?:|index\.html)[^"#?]+)"/g)) if (!/\.html$/.test(f)) assert.ok(archivos.includes(f), `falta ${f} en sw.js`);
    assert.ok(archivos.includes('js/turnos-caja.js') && archivos.includes('js/sin-senal.js') && archivos.includes('js/vendor/supabase-2.120.0.js'));
    const t = trabajador(p[0] === 'l' ? 'sw.js' : 'sw-avisos.js', p, { viejas: [copia + '0', 'servisol-remisiones-2', 'servisol-letras-1'] });
    await t.lanzar('install'); await t.lanzar('activate');
    assert.deepEqual([...t.copias.keys()].sort(), [c, 'servisol-letras-1', 'servisol-remisiones-2'].sort(), 'borra solo la vieja suya');
    assert.equal(t.copias.get(c).size, new Set(archivos).size);
  }
});

test('sw.js: con red usa lo nuevo, sin red abre la copia, y nunca toca Supabase', async () => {
  let hay = true;
  const t = trabajador('sw.js', 'llenadero.html', { red: (u) => { if (!hay) throw new TypeError('Failed to fetch'); return resp(u); } });
  await t.lanzar('install'); const nav = { method: 'GET', mode: 'navigate', url: 'https://x.test/llenadero.html?a=1' };
  t.pedidos.length = 0; assert.equal((await t.lanzar('fetch', { request: nav, resultingClientId: 'c' })).u, nav.url, 'con red, la publicada');
  hay = false; const r = await t.lanzar('fetch', { request: nav, resultingClientId: 'c' }); assert.equal(await r.text(), 'https://x.test/llenadero.html');
  assert.ok(await t.lanzar('fetch', { request: { method: 'GET', mode: 'no-cors', url: 'https://x.test/js/llenadero/app.js' }, clientId: 'c' }));
  for (const url of ['https://proyecto.supabase.co/rest/v1/llen_despachos', 'https://proyecto.supabase.co/rest/v1/rpc/llen_caja', 'https://proyecto.supabase.co/auth/v1/user']) assert.equal(await t.lanzar('fetch', { request: { method: 'GET', mode: 'cors', url } }), undefined, url);
  assert.equal(await t.lanzar('fetch', { request: { method: 'POST', url: 'https://x.test/x' } }), undefined);
});

test('los avisos del Parqueadero siguen, uno solo por aviso, y no dependen de la copia', async () => {
  const t = trabajador('sw-avisos.js', 'parqueadero.html', { red: () => ({ ok: false, status: 500 }) });
  await t.lanzar('install'); assert.equal(t.ev.push.length, 1); assert.equal(t.ev.notificationclick.length, 1);
  await assert.rejects(trabajador('sw.js', 'llenadero.html', { red: () => ({ ok: false, status: 500 }) }).lanzar('install'), 'en las otras, una copia incompleta no reemplaza a la buena');
});

test('Inicio, Servi 10, Nómina, Usuarios y las del Portal: aviso con «Reintentar», y las demás páginas no pasan por ahí', async () => {
  const t = trabajador('sw-internet.js', '', { red: () => { throw new TypeError('Failed to fetch'); } }), ir = (p) => t.lanzar('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://x.test/' + p } });
  for (const p of ['', 'index.html#hub', 'servi10.html', 'nomina.html', 'usuarios.html', 'portal.html', 'clientes.html', 'drive.html']) { const x = await (await ir(p)).text(); assert.ok(x.includes('Esta sección necesita internet.') && x.includes('Reintentar'), p); }
  for (const p of ['entregas.html', 'llenadero.html', 'parqueadero.html']) assert.equal(await ir(p), undefined, p);
  assert.equal(await t.lanzar('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://x.test/js/zona.js' } }), undefined);
  assert.ok(leer('js/zona.js').includes("register('sw-internet.js', { scope: './' })"));
});

/* ---------- Las dos páginas ---------- */
test('abren sin señal y mantienen la sesión; las demás no cambian', () => {
  assert.match(llen, /cache: 'llenp_', sinSenal: true, antesDeSalir: salir/); assert.match(parq, /cache: 'parq_', sinSenal: true, antesDeSalir: salir/);
  assert.ok(llen.includes("register('sw.js', { scope: './llenadero.html' })") && parq.includes("register('sw-avisos.js', { scope: './parqueadero.html' })"));
  for (const f of ['js/nomina/app.js', 'js/servi10/app.js', 'js/usuarios.js']) assert.ok(!leer(f).includes('sinSenal'), f);
});

// Se ejecuta la función de verdad de cada página, con una cola de mentira
const salirDe = (src, fin) => { const i = src.indexOf('  const salir = async () => {'); return src.slice(i, src.indexOf(fin, i) + fin.length); };
test('«Cerrar sesión» no se puede con algo por enviar, ni con red ni sin red', async () => {
  for (const [src, extra] of [[llen, 'const cola = () => Q.lista().filter((o) => !o.error), retenidos = () => Q.lista().filter((o) => o.error);'], [parq, "const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);"]]) {
    const probar = async (l, onLine, sube) => {
      const dicho = []; const Q = { releer: async () => {}, lista: () => l };
      const f = new Function('Q', 'yo', 'avisar', 'vaciar', 'navigator', `${extra}\n${salirDe(src, 'return !n;\n  };')}\nreturn salir;`)(Q, { id: 'x' }, (t) => dicho.push(t), async () => { if (sube) l.length = 0; }, { onLine });
      return [await f(), dicho];
    };
    let [r, d] = await probar([op('1', 'desp', 1)], false, false); assert.equal(r, false); assert.match(d[0], /No se puede cerrar la sesión/);
    [r] = await probar([op('1', 'desp', 1)], true, false); assert.equal(r, false);
    [r] = await probar([op('1', 'desp', 1, { error: 'no' })], true, false); assert.equal(r, false, 'lo rechazado también cuenta');
    [r, d] = await probar([op('1', 'desp', 1)], true, true); assert.equal(r, true, 'si alcanza a subir, sí cierra'); assert.equal(d.length, 0);
    [r] = await probar([], false, false); assert.equal(r, true);
  }
  assert.match(leer('js/zona.js'), /antesDeSalir/);
});

test('sin internet se bloquea lo que no se puede dejar en cola', () => {
  const sel = (s) => s.match(/SS\.bloquear\(\(\) => navigator\.onLine, ([\s\S]*?), avisar\)/)[1];
  for (const x of ['#cerrar-turno', '#t-consignar', '[data-tc-saldo]', '[data-tab="reportes"]', '[data-cuenta="empresas"]', '#form-pago', '[data-emp-pagar]', '#form-cli', '#t-xlsx', '#mc-guardar', '#form-anular']) assert.ok(sel(llen).includes(x), 'Llenadero ' + x);
  for (const x of ['[data-abrir-turno]', '[data-cerrar-turno]', '[data-revisar-caja]', '[data-pagar-mes]', '[data-mensual-nuevo]', '#m-pagar-varios', '[data-cr-abono]', '#form-gasto', '[data-otro]', '[data-cambiar-hora]', '#m-excel', '#form-tarifas']) assert.ok(sel(parq).includes(x), 'Parqueadero ' + x);
  for (const x of ['#form-despacho', '#form-gasto', '#form-placa', '#p-nuevo']) assert.ok(!sel(llen).split(',').some((y) => y.includes(x)), 'Llenadero sí deja ' + x);
  // Al tocar: avisa y no sigue; con red no estorba
  const ev = {}; globalThis.document = { addEventListener: (t, f) => { ev[t] = f; } }; let red = false; const dicho = [];
  S.bloquear(() => red, '#x', (t) => dicho.push(t)); const tocar = (da) => { let paro = false; ev.click({ target: { closest: () => (da ? {} : null) }, preventDefault() {}, stopImmediatePropagation() { paro = true; } }); return paro; };
  assert.equal(tocar(true), true); assert.match(dicho[0], /necesita internet/); assert.equal(tocar(false), false); red = true; assert.equal(tocar(true), false); delete globalThis.document;
});

test('avisos de la franja, con lo pendiente', () => {
  assert.ok(llen.includes('Sin internet — puede seguir registrando despachos, gastos y placas.'));
  assert.ok(parq.includes('Sin internet — modo contingencia. Use UN SOLO equipo en caseta mientras vuelve la señal.'));
  const s = leer('js/sin-senal.js'); assert.ok(s.includes('Pendientes por enviar: ') && s.includes('Enviar ahora'));
});

test('turnos del 84: el empleado registra en su turno y el gerente como administración', () => {
  assert.ok(llen.includes("origen: esAdmin && !S.turno?.mio ? 'administracion' : 'turno'") && parq.includes("origen: sinTurno() ? 'administracion' : 'turno', turno: sinTurno() ? null : D.turno.id"));
  assert.match(sql, /if v_origen = 'administracion' then\s+if not web\.es_jefe\('parqueadero'\) then raise exception 'SIN_TURNO'/);
  assert.match(sql, /if not web\.parq_es_parte\(t\.id\) then raise exception 'TURNO_DE_OTRO'/);
  const activo = sql.match(/function web\.parq_turno_activo\(\)[\s\S]*?\n\$\$;/)[0]; assert.ok(activo.includes("web.es_jefe('parqueadero')") && !activo.includes('web.es_admin()'));
});

test('SQL 86: no duplica, no descarta y no abre la tabla', () => {
  assert.match(sql, /\nbegin;/); assert.match(sql, /\ncommit;/); assert.ok(sql.includes('primary key (punto, id)') && sql.includes('pg_advisory_xact_lock') && sql.includes('on conflict (punto, id) do nothing'));
  assert.ok(!/delete from|truncate|drop table/i.test(sql)); assert.ok(sql.includes('revoke all on web.sin_senal from public, anon, authenticated'));
  for (const f of ['parq_sin_senal', 'llen_a_revision', 'sin_senal_lista', 'sin_senal_resolver']) assert.ok((llen + parq + leer('js/sin-senal.js')).includes(`'${f}'`), f);
  assert.ok(leer('supabase/LEEME.md').includes('86-sin-senal.sql'));
});
