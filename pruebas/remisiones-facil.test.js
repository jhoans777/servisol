// Ejecutar: node --test pruebas/remisiones-facil.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../js/remisiones/calculos.js');
const Q = require('../js/remisiones/cola.js');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('kilometraje: el decimal del tablero no se pega al número', () => {
  const k = (t) => C.kmEscrito(t).n;
  assert.deepEqual(['84215', '84.215', '84215,3', '84.215,3', '84215.3', '84.215.', '84,215', '842.153'].map(k), ['84215', '84215', '84215', '84215', '84215', '84215', '84215', '842153']);
  assert.equal(C.kmEscrito('84.215,').decimal, true); assert.equal(C.kmEscrito('84.').decimal, false); assert.equal(k(''), '');
});

test('kilometraje raro: menos que antes o muchísimo más; propone quitar la última cifra si así cabe', () => {
  assert.equal(C.kmRaro(84215, 84210, 50), null); assert.equal(C.kmRaro(500, 0, 50), null, 'carro sin km conocido');
  assert.deepEqual(C.kmRaro(842153, 84210, 50), { dif: 757943, tal: 84215 });
  assert.deepEqual(C.kmRaro(84200, 84210, 50), { dif: -10, tal: null });
});

test('cantidad: acepta la unidad, avisa si es otra y explica las cuentas', () => {
  assert.deepEqual([['40'], ['7,5'], ['1.200'], ['40 m3', 'm³'], ['40m³', 'm³'], ['30 galones', 'Gal']].map((x) => C.cantidad(...x).n), [40, 7.5, 1200, 40, 40, 30]);
  assert.match(C.cantidad('40 galones', 'm³').falta, /se mide en m³/); assert.match(C.cantidad('8x5').falta, /40/);
  for (const x of ['', '0', 'abc', '-4', '1,2,3']) assert.ok(C.cantidad(x).falta, x);
});

test('cantidad rara: manda el tope del jefe, luego lo asignado y luego lo que suele entregar', () => {
  const r = (n) => ({ estado: 'vigente', items: [{ servicio: 'Agua', cantidad: n }] });
  assert.equal(C.cantidadNormal('agua', 50, []), 50); assert.equal(C.cantidadNormal('agua', 50, [], 80), 80); assert.equal(C.cantidadNormal('agua', null, [], 40), 80);
  assert.equal(C.cantidadNormal('Agua', null, [r(5), r(8)]), null); assert.equal(C.cantidadNormal('Agua', null, [r(5), r(8), r(10)]), 30);
});

const HOY = '2026-12-10', ahora = Date.parse('2026-12-10T20:00:00Z');
const sal = { id: 's1', conductor: 'c1', conductor_nombre: 'Uno', placa: 'AAA111', km_inicial: 10, km_final: null, km_salto: 0, salio_en: '2026-12-10T12:00:00Z', estado: 'abierta' };
const rem = (id, x = {}) => ({ id, salida_id: 's1', placa: 'AAA111', cliente: 'Cliente ' + id, items: [], entregado_en: '2026-12-10T18:00:00Z', ...x });
const as = (id, x = {}) => ({ id, conductor: 'c1', placa: null, estado: 'pendiente', fecha: HOY, cliente: id, ...x });
const vivo = (x) => C.enVivo({ vehiculos: [{ placa: 'AAA111', km: 10, activo: true }, { placa: 'BBB222', km: 5, activo: true }], abiertas: [sal], ultimas: [], remisiones: [rem('r1')], revisar_remisiones: [], revisar_salidas: [], km: [], ...x }, {}, ahora);

test('En vivo: avance de lo asignado, para dónde va y el recorrido en orden', () => {
  const e = vivo({ asignaciones: [as('a1', { estado: 'entregada', remision_id: 'r1' }), as('a2'), as('a3', { estado: 'en_curso' }), as('a4', { conductor: null, placa: 'AAA111' }), as('a5', { conductor: 'otro' }), as('a6', { fecha: '2026-12-11' }), as('a7', { estado: 'entregada', remision_id: 'de-otra' })],
    problemas: [{ id: 'p1', salida_id: 's1', hecho_en: '2026-12-10T15:00:00Z', fallas: ['Llanta'], lat: 10, lng: -75 }] }), t = e.tarjetas[0];
  assert.deepEqual([t.plan.hechas, t.plan.total, t.plan.faltan[0].id], [1, 4, 'a3']);
  assert.deepEqual(t.camino.map((x) => x.tipo), ['salio', 'problema', 'entrega']);
  assert.equal(t.lugar.en, '2026-12-10T15:00:00Z'); assert.deepEqual(e.resumen, { hechas: 1, faltan: 4 });
});

test('En vivo: avisa el carro cambiado, lo atrasado y la vuelta con los mismos km', () => {
  const tipos = (x) => vivo(x).alertas.map((a) => a.tipo);
  assert.deepEqual(tipos({ asignaciones: [as('a1', { placa: 'BBB222' })] }), ['otrocarro']);
  assert.deepEqual(tipos({ asignaciones: [as('a1', { placa: 'BBB222' }), as('a2', { placa: 'AAA111' })] }), [], 'con entregas en los dos carros es normal');
  assert.deepEqual(tipos({ asignaciones: [as('a1', { fecha: '2026-12-08' })] }), ['atrasadas']);
  const c = { ...sal, id: 's0', estado: 'cerrada', km_final: 10 };
  assert.deepEqual(tipos({ km: [{ ...c, entregas: 2 }] }), ['km']); assert.deepEqual(tipos({ km: [{ ...c, entregas: 0 }] }), []);
});

test('sin el archivo 81 instalado, En vivo sigue mostrando los carros', () => {
  assert.equal(vivo({}).tarjetas[0].plan.total, 0); assert.deepEqual(vivo({}).alertas, []);
});

test('sin señal: corregir el km de salida espera a la salida y nunca tranca una entrega', () => {
  const l = [{ k: '1', t: 'salir', d: { id: 's1' } }, { k: '2', t: 'kmsalida', d: { id: 's1' }, error: 'no' }, { k: '3', t: 'remision', d: { id: 'r1', salida: 's1' } }];
  assert.equal(Q.siguiente(l).k, '1'); assert.equal(Q.siguiente(l.slice(1)).k, '3');
  assert.equal(Q.puedeDescartar({ k: '4', t: 'problema', d: { id: 'p' } }, []), false);
});

test('avisos: todo lo que llaman la página y la función existe en el SQL 82, y ningún texto lleva al conductor o al cliente', () => {
  const sql = leer('supabase/82-remisiones-avisos.sql'), f = leer('supabase/functions/avisos/index.ts');
  for (const n of ['estado', 'encender', 'apagar', 'tomar', 'resultado', 'celular']) assert.ok(sql.includes(`function web.rem_avisos_${n}(`), n);
  assert.ok(f.includes("rpc('rem_avisos_tomar')") && f.includes('`${pre}_celular`'));
  for (const [, x] of sql.matchAll(/perform web\.rem_avisar\(([\s\S]*?)\);/g)) assert.ok(!/conductor|cliente|nota/.test(x), x);
  assert.ok(leer('sw.js').includes("addEventListener('push'"));
});

test('enlace de Google Maps: saca el enlace de lo que se pega y no acepta otras páginas', () => {
  assert.equal(C.enlaceMapa('  '), ''); assert.equal(C.enlaceMapa(undefined), '');
  assert.equal(C.enlaceMapa('Bodega Demo https://maps.app.goo.gl/AbC123?g_st=aw'), 'https://maps.app.goo.gl/AbC123?g_st=aw');
  for (const x of ['https://www.google.com/maps/place/Demo/@10.3,-75.4,17z', 'https://www.google.com.co/maps?q=10.3,-75.4', 'https://maps.google.com/?q=10.3,-75.4', 'https://goo.gl/maps/abc']) assert.equal(C.enlaceMapa(x), x);
  for (const x of ['Calle 5', 'javascript:alert(1)', 'https://ejemplo.test/maps', 'https://google.com.ejemplo.test/maps', 'https://maps.app.goo.gl.ejemplo.test/x']) assert.equal(C.enlaceMapa(x), null, x);
});

test('el conductor no escoge carro, no crea clientes ni pide correcciones: ni en la página ni en el SQL 96', () => {
  const app = leer('js/remisiones/app.js'), sql = leer('supabase/96-remisiones-solo-asignadas.sql');
  for (const x of ['data-carro', 'Cliente nuevo', 'data-pedir', 'data-anular-mia', 'Otra entrega']) assert.ok(!app.includes(x), x);
  for (const x of ['CARRO_NO_ASIGNADO', 'NO_ASIGNADA', 'FALTA_CARRO', 'TRABAJO_CERRADO']) assert.ok(sql.includes(`'${x}'`) && app.includes(`${x}:`), x);
  assert.ok(Q.menor({ t: 'correccion' }) && Q.menor({ t: 'cliente' }), 'lo que dejó la versión anterior no tranca la cola');
});

test('la razón del cambio de km sale en la alerta del jefe', () => {
  const s = { conductor_nombre: 'Uno', km_motivo: 'Salió y no se anotó' };
  assert.match(C.textoKm({ tipo: 'salto', km: 80 }, s), /80 km .*Dijo: «Salió y no se anotó»/); assert.match(C.textoKm({ tipo: 'menos', km: -5 }, s), /Dijo:/);
  assert.ok(!/Dijo/.test(C.textoKm({ tipo: 'salto', km: 80 }, { ...s, km_motivo: '' })));
});
