const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../js/remisiones/reportes.js');
const X = require('../js/parqueadero/excel.js');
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

test('el buscador entiende el número oficial y el provisional', () => {
  assert.deepEqual(R.buscado('prov-7f3a'), { numero: null, codigo: 'PROV-7F3A' });
  assert.deepEqual(R.buscado(' No. 87 '), { numero: 87, codigo: null });
  assert.deepEqual(R.buscado('4352'), { numero: 4352, codigo: 'PROV-4352' }); // puede ser cualquiera de los dos
  assert.deepEqual(R.buscado('PROV-4352'), { numero: null, codigo: 'PROV-4352' });
  for (const malo of ['', 'hola', 'PROV-', 'x),or(1']) assert.equal(R.buscado(malo), null, malo);
});

test('saltos de km: negativo, más de 1.500 o un recorrido demasiado largo', () => {
  const tipos = (x) => R.alertasKm(salida('s1', x)).map((a) => [a.tipo, a.km]);
  assert.deepEqual(tipos({}), []);
  assert.deepEqual(tipos({ km_salto: 1500 }), []);
  assert.deepEqual(tipos({ km_salto: 1501 }), [['salto', 1501]]);
  assert.deepEqual(tipos({ km_salto: -1 }), [['menos', -1]]);
  assert.deepEqual(tipos({ km_salto: null }), []); // el carro no tenía km conocido
  assert.deepEqual(tipos({ km_final: 9000 }), [['recorrido', 8000]]);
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
  assert.deepEqual(h.map((x) => x.nombre), ['Resumen', 'Remisiones', 'Clientes', 'Vehículos', 'Conductores', 'Salidas', 'Anuladas']);
  for (const x of h) for (const f of x.filas) assert.ok(f.length <= x.columnas.length, x.nombre);
  assert.ok(/s="0"><v>7\.5<\/v>/.test(t));
  for (const x of ['PROV-7F3A', 'FE-9', 'Repetida', 'Jefe Uno', 'Facturada']) assert.ok(t.includes(x), x);
});

test('la página conoce todos los códigos de error de los SQL y el conductor no recibe Reportes ni Ajustes', () => {
  const app = leer('js/remisiones/app.js');
  const codigos = new Set([...(leer('supabase/17-remisiones.sql') + leer('supabase/72-remisiones-reportes.sql')).matchAll(/raise exception '([A-Z_]+)'/g)].map((m) => m[1]));
  for (const c of codigos) if (c !== 'ESTADO_NO_VALIDO') assert.ok(app.includes(`${c}:`), c); // ese no lo puede mandar la página
  assert.ok(app.includes("...(jefe ? [['reportes', 'Reportes'], ['ajustes', 'Ajustes']] : [])"));
});
