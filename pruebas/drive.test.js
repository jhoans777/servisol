// node --test pruebas/drive.test.js · Google Drive automático: nombres, recibo como imagen, avisos y la función armada al día
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const R = path.join(__dirname, '..'), leer = (f) => fs.readFileSync(path.join(R, f), 'utf8').replace(/\r\n/g, '\n');
const TT = require('../js/tiquete-termico.js'), QR = require('../js/qr.js'), C = require('../js/remisiones/carpeta.js'), D = require('../js/drive/estado.js');
const P = require('../supabase/functions/drive/piezas.js')(TT, QR, JSON.parse(leer('supabase/functions/drive/letras.json')));
const r = { id: '11111111-2222-4333-8444-555555555555', numero: 7, estado: 'vigente', cliente: 'Peña / Ñáñez: S.A.S.', direccion: 'Calle 1', ciudad: 'Aguazul', conductor_nombre: 'Conductor Uno', placa: 'AAA111', items: [{ servicio: 'Agua', cantidad: 10, unidad: 'm³' }], observaciones: '', salio_en: '2027-01-01T02:00:00Z', entregado_en: '2027-01-01T04:30:00Z', recibe_nombre: 'Persona', recibe_cedula: '1', firma_url: 'x', foto_entrega_url: 'y' };

test('index.ts está armado con lo último de la página: si falla, corra node supabase/functions/drive/armar.mjs', async () => {
  const { armar } = await import(pathToFileURL(path.join(R, 'supabase/functions/drive/armar.mjs')).href);
  assert.equal(leer('supabase/functions/drive/index.ts'), armar());
});
test('los nombres son los mismos de la carpeta del computador, con la fecha de Colombia', () => {
  for (const x of [r, { ...r, estado: 'anulada' }, { ...r, cliente: 'a'.repeat(80) + '.' }]) {
    const n = C.nombres(x), w = { modulo: 'servicios', fecha: x.entregado_en, datos: x };
    assert.equal(P.mesDe(w), n.mes); assert.equal(P.nombre({ ...w, tipo: 'recibo' }) + '.jpg', n.recibo); assert.equal(P.nombre({ ...w, tipo: 'foto' }) + '.jpg', n.foto);
  }
  assert.equal(P.nombre({ modulo: 'parqueadero', tipo: 'foto', fecha: r.entregado_en, datos: { empresa: 'Transportes: Uno', placa: 'ABC123' } }), 'Transportes Uno - ABC123 - 2026-12');
});
test('Llenadero: una carpeta para las transferencias y otra para los pagos de crédito', () => {
  const w = (datos) => ({ modulo: 'llenadero', tipo: 'foto', fecha: '2026-12-31T17:00:00Z', datos }), v = w({ clase: 'venta', empresa: 'Obras: Norte', placa: 'ABC-123', valor: 64000 });
  assert.equal(`${P.carpetaDe(v)}/${P.nombre(v)}`, '26-12/Transferencias/31-12 Obras Norte - ABC123 - $ 64.000');
  const p = w({ clase: 'pago', empresa: 'Obras', numero: 5, valor: 1500000 }), f = w({ clase: 'favor', empresa: 'Obras', valor: 900 });
  assert.equal(`${P.carpetaDe(p)}/${P.nombre(p)}`, '26-12/Pagos de crédito/31-12 Obras - Pago 5 - $ 1.500.000'); assert.equal(P.nombre(f), '31-12 Obras - Saldo a favor - $ 900');
  assert.equal(P.carpetaDe({ modulo: 'parqueadero', fecha: r.entregado_en }), P.mesDe({ modulo: 'parqueadero', fecha: r.entregado_en }));
});
test('el recibo es un PNG completo, sin la firma registrada, y no se daña con letras raras', async () => {
  for (const [x, a, ancho] of [[r, {}, 32 * 20 + 56], [{ ...r, cliente: '客户 😀 Ñ', observaciones: 'x'.repeat(300) }, { papel_mm: 80, tiquete_ascii: true, tiquete_qr: false }, 42 * 20 + 56]]) {
    const b = Buffer.from(await P.recibo(x, a)); assert.equal(b.subarray(1, 4).toString(), 'PNG'); assert.equal(b.readUInt32BE(16), ancho);
    const h = b.readUInt32BE(20), n = b.readUInt32BE(33); assert.equal(zlib.inflateSync(b.subarray(41, 41 + n)).length, (ancho / 2 + 1) * h); assert.equal(b.subarray(-8, -4).toString(), 'IEND');
  }
  assert.ok(!P.renglones(r, {}).some((x) => x.firma)); assert.ok(TT.texto(P.renglones(r, {})).includes('AAA-111'));
});
test('aviso cuando deja de subir, y callado cuando va bien', () => {
  const ya = Date.now(), e = { alguna_vez: true, conectado: true, subidos: 5, revisado_en: new Date(ya).toISOString() };
  assert.equal(D.problema(e, ya), ''); assert.equal(D.problema(null), ''); assert.equal(D.problema({ alguna_vez: false, conectado: false }), '');
  assert.match(D.problema({ ...e, conectado: false }, ya), /desconectó/); assert.match(D.problema({ ...e, error: 'El Drive está lleno' }, ya), /lleno/); assert.match(D.problema(e, ya + 4 * 3600e3), /3 horas/); assert.match(D.problema({ ...e, con_error: 2 }, ya), /2 archivos/);
  assert.equal(D.listo({ ...e, subidos: 0 }), false); assert.equal(D.listo({ ...e, conectado: false }), true, 'aunque se corte no vuelve a duplicar en el computador');
});
test('la función no guarda claves escritas y solo pide el permiso de sus archivos', () => {
  const f = leer('supabase/functions/drive/base.ts'); assert.ok(!/GOCSPX|apps\.googleusercontent/.test(f + leer('supabase/functions/drive/index.ts')));
  assert.deepEqual(f.match(/auth\/drive[.\w]*/g), ['auth/drive.file']);
});
