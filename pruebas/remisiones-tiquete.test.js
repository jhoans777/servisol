// Ejecutar: node --test pruebas/remisiones-tiquete.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/tiquete-termico.js');
const I = require('../js/impresora.js');
const Q = require('../js/qr.js');

const d = { numero: 4352, provisional: 'PROV-7F3A', fecha: '2026-12-21T19:05:00Z', salida: '2026-12-21T12:00:00Z', cliente: 'Constructora Ñandú de la Peña y Compañía S.A.S.', direccion: 'Vía Mamonal kilómetro 9, bodega 14', ciudad: 'Cartagena',
  conductor: 'Conductor de Prueba Uno', placa: 'AAA-111', km: 84210, items: [{ servicio: 'Suministro de agua', cantidad: 7.5, unidad: 'm³' }, { servicio: 'Recolección de residuos líquidos especiales', cantidad: 1200, unidad: 'galones' }],
  observaciones: 'Entrega a 30° en la garita', qr: 'https://ejemplo.test/remisiones.html?v=7f3a9c10-0000-4000-8000-000000000000' };
const texto = (x, w = 32) => T.texto(T.remision({ ...d, ...x }), w);

test('58 mm: ningún renglón pasa de 32 letras; en 80 mm, de 42', () => {
  for (const x of [{}, { copia: true, anulada: true }, { numero: null }, { observaciones: 'X'.repeat(300) }, { lineas: ['R'.repeat(64)] }]) for (const w of [32, 42]) for (const l of texto(x, w).split('\n')) assert.ok(l.length <= w, l);
});

test('lleva todo lo de la remisión y la hora de Colombia', () => {
  const t = texto();
  for (const x of ['SERVICOM INDUSTRIALES S.A.S.', 'NIT 900.614.330-6', 'SERVICIO', 'No. 4352', 'Provisional PROV-7F3A', '21 dic 2026', '2:05', '7:00', 'Obra: Vía Mamonal', 'AAA-111', '84.210', '7,5 m³', '1.200 galones', 'garita', 'Nombre:', 'C.C.:', 'No es factura de venta']) assert.ok(t.includes(x), x);
  assert.ok(!/COPIA|ANULADA|\$/.test(t));
  assert.ok(T.html(T.remision(d)).includes('<svg'));
});

test('sin señal sale el código provisional y se aclara que falta el oficial', () => {
  const t = texto({ numero: null }).replace(/\s+/g, ' ');
  assert.ok(t.includes('PROV-7F3A') && t.includes('el oficial se asigna al enviarse') && !t.includes('No. '));
});

test('al reimprimir dice *** COPIA ***; el encabezado se puede cambiar', () => {
  assert.ok(texto({ copia: true }).includes('*** COPIA ***'));
  assert.ok(texto({ lineas: ['Otra razón', 'NIT 1'] }).includes('Otra razón'));
  assert.ok(!texto({ firmada: true }).includes('Recibe (firma)'));
});

test('letra sencilla: sin tildes, ñ, ³ ni °, y sigue cabiendo', () => {
  const l = T.sencillo(T.remision({ ...d, copia: true })), t = T.texto(l, 32);
  assert.ok(/^[\x20-\x7e\n]*$/.test(t));
  for (const x of ['SERVICIO', 'Nandu de la Pena', '7,5 m3', '30o', '*** COPIA ***']) assert.ok(t.includes(x), x);
  assert.ok(t.split('\n').every((x) => x.length <= 32));
  assert.ok(l.some((x) => x.qr === d.qr), 'el QR se conserva');
});

test('el logo va de primero, centrado y del mismo dibujo en el papel y en la pantalla', () => {
  const L = require('../js/logo-termico.js'), b = Buffer.from(I.escpos(T.remision(d), 80)), i = b.indexOf(Buffer.from([0x1d, 0x76, 0x30, 0]));
  assert.equal(L.ancho, 384, 'cabe en 58 y en 80 mm'); assert.equal(i, 8, 'antes que el texto'); assert.deepEqual([...b.slice(5, 8)], [0x1b, 0x61, 1]);
  assert.deepEqual([b.readUInt16LE(i + 4) * 8, b.readUInt16LE(i + 6)], [L.ancho, L.alto]);
  assert.ok(b.subarray(i + 8, i + 8 + L.ancho / 8 * L.alto).equals(Buffer.from(L.puntos, 'base64')));
  assert.ok(T.html(T.remision(d)).includes(L.png)); assert.ok(!T.html(T.cierre({ consignaciones: [] })).includes('r-logo'), 'el cierre sigue igual');
});

test('puente de la impresora: bytes ESC/POS, y si el puente falla usa el navegador', async () => {
  const b = I.escpos(T.remision(d)), j = I.trabajo(T.remision(d), 58);
  assert.deepEqual([...b.slice(0, 5)], [27, 64, 27, 116, 2]);
  assert.ok(Buffer.from(b).includes(Buffer.from([0xfc])), 'm³ en CP850');
  assert.ok(Buffer.from(b).includes(Buffer.from([0x1d, 0x76, 0x30, 0])), 'el QR va como dibujo');
  assert.deepEqual([j.version, j.anchoMm, j.letras, j.qr], [1, 58, 32, d.qr]);
  const va = []; I.registrar({ nombre: 'prueba', imprimir: (x) => { va.push(JSON.parse(x)); } });
  assert.equal(await I.imprimir(T.remision(d)), 'puente'); assert.equal(va[0].lineas[0].trim(), 'SERVICOM INDUSTRIALES S.A.S.');
  const antes = T.imprimir; let n = 0; T.imprimir = () => { n++; }; I.registrar({ imprimir: () => false });
  assert.equal(await I.imprimir(T.remision(d)), 'navegador'); assert.equal(n, 1); T.imprimir = antes; I.registrar(null);
});

test('impresora de 80 mm: la firma va como dibujo y al final corta el papel', () => {
  const lista = T.despacho({ numero: '0123', placa: 'ABC123', m3: 10, valor: 80000, firma: { trazos: 'M0 0L900 300M450 150', nombre: 'Ana Ejemplo' } });
  const b = Buffer.from(I.escpos(T.sencillo(lista), 80)), marca = Buffer.from([0x1d, 0x76, 0x30, 0, 48, 0, 96, 0]), i = b.indexOf(marca);
  assert.ok(i > 0, 'firma de 384 x 96 puntos');
  const img = b.subarray(i + 8, i + 8 + 48 * 96), punto = (x, y) => (img[y * 48 + (x >> 3)] >> (7 - (x & 7))) & 1;
  assert.ok(punto(192, 48) && !punto(300, 10), 'pinta el trazo y deja blanco lo demás');
  assert.deepEqual([...b.subarray(i + 8 + img.length, i + 11 + img.length)], [0x1b, 0x61, 0]);
  assert.deepEqual([...b.subarray(-4)], [0x1d, 0x56, 0x42, 0], 'corta');
  assert.notDeepEqual([...I.escpos(lista, 58).slice(-4)], [0x1d, 0x56, 0x42, 0], 'la de 58 mm no tiene cuchilla');
  assert.doesNotThrow(() => I.escpos([{ firma: 'dañada' }], 80));
});

test('QR: tamaño según el texto, las tres esquinas y límite claro', () => {
  assert.equal(Q.matriz('a').length, 21); assert.equal(Q.matriz(d.qr).length, 41 - 4 * (d.qr.length <= 84 ? 1 : 0) );
  const m = Q.matriz(d.qr), n = m.length;
  for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) assert.ok(m[y].slice(x, x + 7).every(Boolean) && !m[y + 1][x + 1] && m[y + 3][x + 3]);
  assert.throws(() => Q.matriz('x'.repeat(214)), /QR_MUY_LARGO/);
});
