'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { repartir } = require('../js/barra.js');

test('barra del celular: el administrador ve los 4 principales y el resto en «Más»', () => {
  const r = repartir(['inicio', 'web', 'llenadero', 'parqueadero', 'remisiones', 'nomina', 'servi10', 'portal', 'usuarios'], true);
  assert.deepEqual(r.arriba, ['inicio', 'servi10', 'remisiones', 'llenadero']); assert.deepEqual(r.mas, ['parqueadero', 'nomina', 'usuarios', 'portal', 'web']);
});

test('barra del celular: con pocos permisos salen todos y no hay «Más» vacío ni con uno solo', () => {
  assert.deepEqual(repartir(['inicio', 'parqueadero', 'usuarios']), { arriba: ['inicio', 'parqueadero', 'usuarios'], mas: [] });
  assert.deepEqual(repartir(['inicio', 'llenadero', 'parqueadero', 'remisiones', 'usuarios']).mas, []);
  assert.deepEqual(repartir(['inicio', 'llenadero', 'parqueadero', 'remisiones', 'nomina', 'usuarios']).mas, ['nomina', 'usuarios']);
});

test('barra del celular: solo cambia en celular y todas las páginas del personal la cargan', () => {
  const c = leer('css/barra.css'), fuera = c.slice(0, c.indexOf('@media (max-width:700px)')).replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.equal(fuera, '.bm,.bm__menu,.adm .bm__tema{display:none}', 'en el computador no cambia nada'); assert.match(c, /@media print\{\.adm\{display:none!important\}/);
  for (const p of ['entregas', 'llenadero', 'nomina', 'parqueadero', 'portal', 'servi10', 'usuarios']) {
    const h = leer(p + '.html'); assert.match([...h.matchAll(/<link rel="stylesheet" href="css\/[^"]+">/g)].at(-1)[0], /css\/barra\.css/, p); assert.ok(h.indexOf('js/barra.js') < h.indexOf('js/zona.js') && h.includes('js/barra.js'), p);
  }
});
