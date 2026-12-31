const test = require('node:test'), assert = require('node:assert');
const R = require('../js/parqueadero/respaldo.js');
const p = (id, empresa, placa, dia, x = {}) => ({ id, empresa, placa, creado_en: `2026-11-${dia}T10:00:00-05:00`, foto: `pagos/${id}.jpg`, ...x });

test('nombre: caracteres de Windows, espacios y puntos', () => {
  assert.equal(R.nombreBase('  Cargas / del: "Norte"  S.A.S. ', 'ABC123', '2026-11'), 'Cargas del Norte S.A.S - ABC123 - 2026-11');
  assert.equal(R.nombreBase('a\\b*c?d<e>f|g', 'ABC123', '2026-11'), 'a b c d e f g - ABC123 - 2026-11');
  for (const v of ['', '  ', null, '...', '???']) assert.equal(R.nombreBase(v, 'ABC123', '2026-11'), 'Particular - ABC123 - 2026-11');
});
test('dos pagos de la misma placa: _2 y _3, siempre en el mismo orden', () => {
  const l = [p('c', 'Norte', 'ABC123', 20), p('a', 'Norte', 'ABC123', '05'), p('b', 'NORTE', 'ABC123', 10), p('d', 'Norte', 'XYZ999', '01')];
  const n = R.nombrar(l, '2026-11');
  assert.deepEqual([n.get('a'), n.get('b'), n.get('c'), n.get('d')], ['Norte - ABC123 - 2026-11', 'NORTE - ABC123 - 2026-11_2', 'Norte - ABC123 - 2026-11_3', 'Norte - XYZ999 - 2026-11']);
  assert.deepEqual([...R.nombrar([...l].reverse(), '2026-11')].sort(), [...n].sort());
});
test('no vuelve a usar el nombre de un pago ya archivado', () => {
  const n = R.nombrar([p('a', 'Norte', 'ABC123', '05', { foto: null, comprobante_ruta_drive: '2026-11/Norte - ABC123 - 2026-11.webp' }), p('b', 'Norte', 'ABC123', 10)], '2026-11');
  assert.deepEqual([...n], [['b', 'Norte - ABC123 - 2026-11_2']]);
});
test('peso y extensión', () => {
  assert.deepEqual([R.peso(145408), R.peso(10), R.peso(1.5 * 1024 * 1024)], ['142 KB', '1 KB', '1,5 MB']);
  assert.deepEqual(['image/webp', 'image/jpeg', 'image/png'].map(R.extDe), ['webp', 'jpg', 'png']);
});
test('guardar solo: únicamente lo que falta, cambió o ya no está', () => {
  const l = [p('a', 'Norte', 'ABC123', '05'), p('b', 'Sur', 'XYZ999', 10), p('c', 'Este', 'QQQ111', 11, { foto: null })], n = R.nombrar(l, '2026-11');
  const hechos = { a: { foto: 'pagos/a.jpg', nombre: 'Norte - ABC123 - 2026-11.webp' }, b: { foto: 'pagos/b.jpg', nombre: 'Sur - XYZ999 - 2026-11.jpg' } }, hay = new Set(Object.values(hechos).map((x) => x.nombre.toLowerCase()));
  const q = (pagos = l, h = hechos, c = hay) => R.porGuardar(pagos, n, h, c).map((x) => x.id);
  assert.deepEqual(q(), []); assert.deepEqual(q(l, {}), ['a', 'b']); assert.deepEqual(q(l, hechos, new Set()), ['a', 'b']);
  assert.deepEqual(q([{ ...l[0], foto: 'pagos/a-2.webp' }, l[1]]), ['a']);
});
