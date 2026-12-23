const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../js/remisiones/reportes.js');
const X = require('../js/parqueadero/excel.js');
const C = require('../js/remisiones/calculos.js');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const salida = (id, x = {}) => ({ id, conductor: 'c1', conductor_nombre: 'Conductor Uno', placa: 'AAA111', km_sugerido: 1000, km_inicial: 1000, km_final: 1080, km_salto: 0,
  salio_en: '2026-12-10T12:00:00Z', volvio_en: '2026-12-10T20:00:00Z', estado: 'cerrada', cerrada_por: 'c1', nota_cierre: '', ...x });
const rem = (id, x = {}) => ({ id, numero: Number(id.slice(1)) + 100, salida_id: 's1', conductor: 'c1', conductor_nombre: 'Conductor Uno', placa: 'AAA111', cliente: 'Cliente A', cliente_id: 'a',
  items: [{ servicio: 'Agua', cantidad: 7.5, unidad: 'm³' }], entregado_en: '2026-12-10T15:00:00Z', estado: 'vigente', estado_facturacion: 'pendiente', observaciones: '', ...x });
const VEH = [{ placa: 'AAA111', descripcion: 'Uno', km: 1080, activo: true, mant_cada_km: 5000, mant_ultimo_km: 0 }, { placa: 'BBB222', descripcion: 'Dos', km: 50, activo: true }];
const DIC = { desde: '2026-12-01', hasta: '2026-12-31' };
const armar = (d, f = {}) => R.calcular({ salidas: [], remisiones: [], vehiculos: VEH, clientes: [{ id: 'a', nombre: 'Cliente A' }], abiertas: [], ...d }, { ...DIC, ...f });

test('código provisional: PROV- y las cuatro primeras letras del UUID, igual que el servidor', () => {
  assert.equal(R.codigoProvisional('7f3a9c10-0000-4000-8000-000000000000'), 'PROV-7F3A');
  assert.match(R.codigoProvisional(crypto.randomUUID()), /^PROV-[0-9A-F]{4}$/);
  const sql = leer('supabase/72-remisiones-reportes.sql');
  assert.ok(sql.includes(`'PROV-' || upper(left(replace(p_id::text, '-', ''), n))`) && sql.includes('array[4, 6, 8, 12, 32]'));
});

test('saltos de km: negativo, más de 50 sin explicar o más de 300 en una salida; un vehículo puede tener sus topes', () => {
  const tipos = (x, t) => C.alertasKm(salida('s1', x), t).map((a) => [a.tipo, a.km]);
  assert.deepEqual(tipos({}), []);
  assert.deepEqual(tipos({ km_salto: 50 }), []);
  assert.deepEqual(tipos({ km_salto: 51 }), [['salto', 51]]);
  assert.deepEqual(tipos({ km_salto: -1 }), [['menos', -1]]);
  assert.deepEqual(tipos({ km_salto: null }), []); // el carro no tenía km conocido
  assert.deepEqual(tipos({ km_final: 1301 }), [['recorrido', 301]]);
  assert.deepEqual(C.topes({ km_salto: 80 }, { tope_salida_km: 900 }), { salto: 80, salida: 900 });
  assert.deepEqual(C.topes({}, { tope_salto_km: 0 }), { salto: 0, salida: 300 });
  assert.deepEqual(tipos({ km_final: 1801 }, C.topes({}, { tope_salida_km: 900 })), []);
});

test('los ajustes de la página y del SQL son los mismos', () => {
  const sql = leer('supabase/77-remisiones-en-vivo.sql').match(/select '(\{"km_salto".*?\})'::jsonb/)[1];
  assert.deepEqual(C.AJUSTES, JSON.parse(sql));
});

test('entrega repetida: avisa en la misma salida o en 30 minutos; el servicio o la cantidad distinta no', () => {
  const ya = [rem('r1', { entregado_en: '2026-12-10T15:00:00Z' })], a = Date.parse('2026-12-10T15:12:00Z'), n = { cliente: ' cliente  A', salida: 'otra', items: [{ servicio: 'AGUA', cantidad: 7.5 }] };
  assert.equal(C.repetida(n, ya, a), 12);
  assert.equal(C.repetida(n, ya, a + 36e5), null);
  assert.equal(C.repetida({ ...n, salida: 's1' }, ya, a + 36e5), 72);
  assert.equal(C.repetida({ ...n, items: [{ servicio: 'Agua', cantidad: 8 }] }, ya, a), null);
  assert.equal(C.repetida(n, [{ ...ya[0], estado: 'anulada' }], a), null);
});

test('En vivo: cada carro con su estado, y las alertas graves primero', () => {
  const ahora = Date.parse('2026-12-10T20:00:00Z'), ab = salida('s1', { estado: 'abierta', km_final: null, volvio_en: null });
  const vivo = (x = {}) => C.enVivo({ vehiculos: [...VEH, { placa: 'CCC333', km: 1, activo: true, en_mantenimiento: true }, { placa: 'DDD444', km: 1, activo: false }], abiertas: [ab], ultimas: [], remisiones: [], revisar_remisiones: [], revisar_salidas: [], km: [], ...x }, {}, ahora);
  const e = vivo({ remisiones: [rem('r1')] });
  assert.deepEqual(e.tarjetas.map((t) => [t.v.placa, t.clase]), [['AAA111', 'ruta'], ['CCC333', 'taller'], ['BBB222', 'base'], ['DDD444', 'inactivo']]);
  assert.deepEqual([e.tarjetas[0].viajes, e.tarjetas[0].hoy, e.tarjetas[0].lleva], [1, 1, '8 h']);
  assert.deepEqual(e.alertas.map((a) => a.tipo), ['demora']); // 5 horas desde la última entrega
  assert.deepEqual(vivo({ remisiones: [rem('r1', { entregado_en: '2026-12-10T17:00:00Z' })] }).alertas, []);
  const g = vivo({ abiertas: [{ ...ab, salio_en: '2026-12-08T12:00:00Z' }], km: [salida('s2', { km_salto: 400 })] }).alertas;
  assert.deepEqual(g.map((a) => [a.tipo, a.nivel]), [['abierta', 'mal'], ['km', 'mal']]);
});

test('mantenimiento: sin configurar, al día, próximo y vencido', () => {
  const m = (km) => R.mantenimiento({ km, mant_cada_km: 5000, mant_ultimo_km: 10000 });
  assert.equal(R.mantenimiento({ km: 10 }).estado, 'sin');
  assert.deepEqual(m(12000), { estado: 'al_dia', faltan: 3000, toca: 15000 });
  assert.equal(m(14499).estado, 'al_dia'); assert.equal(m(14500).estado, 'proximo');
  assert.equal(m(15000).estado, 'vencido'); assert.equal(m(15200).faltan, -200);
});

test('nunca se mezclan unidades; los decimales suman bien', () => {
  const l = [rem('r1', { items: [{ cantidad: 0.1, unidad: 'm³' }, { cantidad: 200, unidad: 'gal' }] }), rem('r2', { items: [{ cantidad: 0.2, unidad: 'm³' }, { cantidad: 50, unidad: 'Gal' }, { cantidad: 30, unidad: 'kg' }] })];
  assert.deepEqual(R.unidades(l), [{ unidad: 'm³', total: 0.3 }, { unidad: 'gal', total: 250 }, { unidad: 'kg', total: 30 }]);
  const r = armar({ salidas: [salida('s1')], remisiones: l });
  assert.equal(r.clientes[0].unidades.length, 3);
});

test('salida con 0 remisiones: cuenta sus km y queda como sin entregas', () => {
  const r = armar({ salidas: [salida('s1'), salida('s2', { km_final: 1020, nota_cierre: 'El cliente canceló' }), salida('s3', { estado: 'anulada' }), salida('s4', { estado: 'abierta', km_final: null, volvio_en: null })],
    remisiones: [rem('r1'), rem('r2', { salida_id: 's2', estado: 'anulada' })] });
  assert.deepEqual([r.salidas.length, r.km, r.sinEntregas.map((s) => s.id), r.anuladas.length, r.salidasAnuladas.length], [3, 100, ['s2'], 1, 1]);
});

test('una entrega después de medianoche no deja la salida como sin entregas', () => {
  const s = salida('s1', { salio_en: '2027-01-01T03:00:00Z', volvio_en: '2027-01-01T08:00:00Z' }); // 31 dic, 10 p. m. en Colombia
  const r = armar({ salidas: [s], remisiones: [rem('r1', { entregado_en: '2027-01-01T06:00:00Z' })] });
  assert.deepEqual([r.salidas.length, r.remisiones.length, r.sinEntregas.length], [1, 0, 0]);
});

test('las cerradas tarde no inflan las horas del conductor', () => {
  const r = armar({ salidas: [salida('s1'), salida('s2', { cerrada_por: 'jefe', volvio_en: '2026-12-10T18:00:00Z' }), salida('s3', { volvio_en: '2026-12-12T20:00:00Z' })], abiertas: [salida('s9', { estado: 'abierta' })] });
  const c = r.conductores[0];
  assert.deepEqual([c.horas, c.tarde, c.salidas, c.abiertas], [8, 2, 3, 1]);
});

test('filtros por vehículo, conductor y cliente', () => {
  const d = { salidas: [salida('s1'), salida('s2', { placa: 'BBB222', conductor: 'c2', conductor_nombre: 'Conductor Dos', km_final: 1010 })],
    remisiones: [rem('r1'), rem('r2', { salida_id: 's2', placa: 'BBB222', conductor: 'c2', cliente: 'Cliente  B', cliente_id: null })] };
  assert.equal(armar(d).vehiculos.length, 2);
  assert.deepEqual([armar(d, { placa: 'BBB222' }).km, armar(d, { conductor: 'c1' }).remisiones.length], [10, 1]);
  const b = armar(d, { cliente: 'n:cliente b' }); // remisión vieja sin cliente enlazado
  assert.deepEqual([b.km, b.remisiones.length, b.clientes.length], [10, 1, 1]);
});

test('períodos: semana de lunes a domingo y mes completo', () => {
  assert.deepEqual(R.periodo('semana', '2026-12-20'), { desde: '2026-12-14', hasta: '2026-12-20' });
  assert.deepEqual(R.periodo('semana', '2026-12-21'), { desde: '2026-12-21', hasta: '2026-12-27' });
  assert.deepEqual(R.periodo('mes', '2028-02'), { desde: '2028-02-01', hasta: '2028-02-29' });
  assert.deepEqual(R.periodo('rango', '2026-12-05', '2026-12-01'), { desde: '2026-12-01', hasta: '2026-12-05' });
});

const texto = (h) => Buffer.from(X.libro(h)).toString('utf8');
test('Excel: el decimal es opcional y 7,5 sale como 7.5; lo entero sigue igual', () => {
  const t = texto([{ nombre: 'A', columnas: [{ t: 'n', tipo: 'num' }, { t: 'd', tipo: 'decimal' }], filas: [[7.5, 7.5]] }]);
  assert.ok(t.includes('<c r="A2" s="5"><v>7.5</v></c>'), 'num conserva su formato entero');
  assert.ok(t.includes('<c r="B2" s="0"><v>7.5</v></c>'), 'decimal usa el formato General');
  assert.ok(t.includes('<cellXfs count="7">'), 'no se agregan estilos a los libros del Parqueadero');
});

test('Excel del reporte: cantidades con decimales, facturación y anuladas', () => {
  const r = armar({ salidas: [salida('s1')], remisiones: [rem('r1', { codigo_provisional: 'PROV-7F3A', estado_facturacion: 'facturada', numero_factura: 'FE-9', fecha_factura: '2026-12-11' }),
    rem('r2', { estado: 'anulada', motivo: 'Repetida', anulada_por_nombre: 'Jefe Uno', anulada_en: '2026-12-11T15:00:00Z' })] });
  const h = R.hojas(r, 'Prueba'), t = texto(h);
  assert.deepEqual(h.map((x) => x.nombre), ['Resumen', 'Remisiones', 'Clientes', 'Vehículos', 'Conductores', 'Salidas', 'Anuladas', 'Revisiones', 'Vencimientos', 'Clientes inactivos', 'Auditoría']);
  for (const x of h) for (const f of x.filas) assert.ok(f.length <= x.columnas.length, x.nombre);
  assert.ok(/s="0"><v>7\.5<\/v>/.test(t));
  for (const x of ['PROV-7F3A', 'FE-9', 'Repetida', 'Jefe Uno', 'Facturada']) assert.ok(t.includes(x), x);
});

test('la página conoce todos los códigos de error de los SQL y el conductor no recibe Reportes ni Ajustes', () => {
  const app = leer('js/remisiones/app.js');
  const codigos = new Set([...(leer('supabase/17-remisiones.sql') + fs.readdirSync(path.join(__dirname, '../supabase')).filter((f) => /^\d+-remisiones.*\.sql$/.test(f)).map((f) => leer('supabase/' + f)).join('')).matchAll(/raise exception '([A-Z_]+)'/g)].map((m) => m[1]));
  for (const c of codigos) if (c !== 'ESTADO_NO_VALIDO') assert.ok(app.includes(`${c}:`), c); // ese no lo puede mandar la página
  assert.ok(app.includes(": [['viaje', 'Mi día'], ['historial', 'Mis remisiones']], ic)"));
});

test('período anterior: el mismo largo, y si el mes va por la mitad, los mismos días', () => {
  assert.deepEqual(R.anterior('mes', R.periodo('mes', '2026-12-01'), '2026-12-23'), { desde: '2026-11-01', hasta: '2026-11-23' });
  assert.deepEqual(R.anterior('mes', R.periodo('mes', '2026-11-05'), '2026-12-23'), { desde: '2026-10-01', hasta: '2026-10-31' });
  assert.deepEqual(R.anterior('mes', R.periodo('mes', '2026-03-31'), '2026-03-31'), { desde: '2026-02-01', hasta: '2026-02-28' });
  assert.deepEqual(R.anterior('dia', R.periodo('dia', '2026-12-23'), '2026-12-23'), { desde: '2026-12-22', hasta: '2026-12-22' });
  assert.deepEqual(R.periodo('siete', '2026-12-23'), { desde: '2026-12-17', hasta: '2026-12-23' });
  assert.deepEqual(R.anterior('siete', R.periodo('siete', '2026-12-23'), '2026-12-23'), { desde: '2026-12-10', hasta: '2026-12-16' });
  assert.deepEqual(R.anterior('semana', R.periodo('semana', '2026-12-23'), '2026-12-23'), { desde: '2026-12-14', hasta: '2026-12-16' });
});

test('vencimientos: vencido, crítico, próximo y al día; al renovar cuenta el nuevo', () => {
  const v = (f, a) => C.vencimiento(f, '2026-12-23', a);
  assert.deepEqual(['2026-12-22', '2026-12-23', '2026-12-30', '2026-12-31', '2027-01-22', '2027-01-23'].map((f) => v(f).estado), ['vencido', 'critico', 'critico', 'proximo', 'proximo', 'al_dia']);
  assert.equal(v('2027-01-22', { dias_aviso: 10 }).estado, 'al_dia');
  const d = (id, f, x = {}) => ({ id, placa: 'AAA111', tipo: 'soat', fecha_vencimiento: f, ...x });
  assert.deepEqual(C.vigentes([d('1', '2026-01-01'), d('2', '2027-01-01'), d('3', '2028-01-01', { anulado: true }), d('4', '2026-05-01', { tipo: 'poliza', nombre: 'Carga' }), d('5', '2026-06-01', { tipo: 'poliza', nombre: 'Civil' })]).map((x) => x.id), ['2', '4', '5']);
});

test('por facturar: antigüedad por tramos y sin mezclar clientes', () => {
  const dias = (n) => new Date(Date.parse('2026-12-23T17:00:00Z') - n * 864e5).toISOString(), l = C.cartera([0, 15, 16, 30, 31, 60, 61].map((n, i) => rem('r' + i, { entregado_en: dias(n), valor: i ? 1000.5 : null })), '2026-12-23');
  assert.deepEqual([l.length, l[0].tramos, l[0].dias, l[0].valor, l[0].sinPrecio], [1, [2, 2, 2, 1], 61, 6003, 1]);
  assert.equal(C.cartera([rem('r1'), rem('r2', { cliente_id: 'b', cliente: 'B' })], '2026-12-23').length, 2);
});

test('ganancia: el gasto de una salida se reparte entre sus entregas, y km por galón', () => {
  const x = { salidas: [salida('s1'), salida('s2', { placa: 'BBB222' })], remisiones: [rem('r1'), rem('r2', { cliente_id: 'b', cliente: 'B' })],
    finanzas: [{ remision_id: 'r1', subtotal_calculado: 100000 }, { remision_id: 'r2', subtotal_calculado: 50000 }], gastos: [{ placa: 'AAA111', categoria: 'combustible', monto: 30000, galones: 10, salida_id: 's1' }, { placa: 'AAA111', categoria: 'mantenimiento', monto: 20000 }] };
  const p = C.rentabilidad(x), v = p.vehiculos.find((y) => y.placa === 'AAA111');
  assert.deepEqual([p.total.ingresos, p.total.gastos, p.total.margen, p.total.sinRepartir, p.total.sinPrecio], [150000, 50000, 100000, 20000, 0]);
  assert.deepEqual([v.kmGalon, v.ingresoKm, v.gastoKm, v.margenKm], [8, 1875, 625, 1250]);
  assert.deepEqual(p.clientes.map((c) => [c.cliente, c.gastos, c.margen]), [['Cliente A', 15000, 85000], ['B', 15000, 35000]]);
  assert.equal(C.kmPorGalon(80, 0), null);
  const r = armar({ ...x, preoperacionales: [], correcciones: [] }, { cliente: 'b' });
  assert.deepEqual([r.plata.total.ingresos, r.plata.total.gastos], [50000, 15000]);
  assert.equal(armar({}).plata, null, 'sin datos de plata (gerente) no se calcula nada');
  const h = R.hojas(armar(x), 'P'); assert.ok(h.some((y) => y.nombre === 'Ganancia') && h.some((y) => y.nombre === 'Gastos')); X.libro(h);
  assert.ok(!R.hojas(armar({}), 'P').some((y) => ['Ganancia', 'Gastos', 'Viajes'].includes(y.nombre)));
});

test('clientes que dejaron de pedir: días, cada cuánto pedían', () => {
  const cl = [{ id: 'a', nombre: 'A', activo: true }, { id: 'b', nombre: 'B', activo: true }, { id: 'c', nombre: 'C', activo: true }], ac = [{ cliente_id: 'a', primera: '2026-10-01T15:00:00Z', ultima: '2026-10-31T15:00:00Z', entregas: 4 }, { cliente_id: 'b', primera: '2026-12-20T15:00:00Z', ultima: '2026-12-20T15:00:00Z', entregas: 1 }];
  assert.deepEqual(C.inactivos(cl, ac, '2026-12-23').map((c) => [c.nombre, c.dias, c.cada]), [['A', 53, 10]]);
  assert.equal(C.inactivos(cl, ac, '2026-12-23', 60).length, 0);
});

test('auditoría: dice qué cambió, sin datos internos', () => {
  assert.deepEqual(R.cambios({ antes: { id: 1, precio: 10, activo: true, cliente_id: 'x' }, despues: { id: 1, precio: 20, activo: false, cliente_id: 'y' } }), [['precio', '10', '20'], ['activo', 'sí', 'no']]);
  assert.deepEqual(R.cambios({ antes: null, despues: { a: 1 } }), []);
});
