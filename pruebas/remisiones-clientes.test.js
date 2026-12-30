/* Aviso de crédito al asignar (js/remisiones/clientes.js). Se corre con: node --test pruebas/ */
const test = require('node:test'), A = require('node:assert/strict'), fs = require('fs'), path = require('path');
const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '../js/remisiones/clientes.js'), 'utf8'))(w);
const plata = (n) => '$' + n, av = (c) => w.RemClientes.avisoCredito(c && { tipo: 'credito', debe: 0, vencido: 0, cupo: null, esta: null, ...c }, plata);
test('no avisa si es de contado, si está al día o si no hay cliente', () => { A.equal(av(null), ''); A.equal(av({ tipo: 'contado', debe: 900, vencido: 900, cupo: 1 }), ''); A.equal(av({ debe: 100, cupo: 500, esta: 400 }), ''); A.equal(av({ debe: 100 }), ''); });
test('avisa lo vencido y el cupo', () => { A.equal(av({ debe: 100, vencido: 50 }), 'Tiene $50 vencidos.'); A.match(av({ debe: 600, cupo: 500 }), /Debe \$600 y su cupo es \$500/); A.match(av({ debe: 100, cupo: 500, esta: 401 }), /Con este servicio debería \$501/); });
