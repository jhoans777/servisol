'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const T = require('../js/tiquete-termico.js'), I = require('../js/impresora.js'), R = require('../js/parqueadero/recibo.js');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const F = { trazos: 'M0 0L90 30', nombre: 'Ana Ejemplo Ruiz' };
const e = { vehiculo: 'mula', placa: 'ABC123', numero: 7, entrada_en: '2026-12-12T07:42:00-05:00', salida_en: '2026-12-13T07:50:00-05:00', entrada_por_nombre: F.nombre, salida_por_nombre: 'Luis Prueba', cobrado: 20000, medio: 'Efectivo' };

test('Parqueadero: la firma sale con el nombre de su dueño; sin firma queda la raya, y al WhatsApp no va', () => {
  const con = R.entrada(e, { dia: 20000 }, F), sin = R.entrada(e, { dia: 20000 }), otro = R.pago(e, F);
  assert.equal(con.filter((r) => r.firma === F.trazos).length, 1); assert.ok(T.texto(con, 42).includes('Registrado por: Ana Ejemplo Ruiz'));
  assert.ok(!sin.some((r) => r.firma)); assert.ok(T.texto(sin, 42).includes('Registrado por: Ana Ejemplo Ruiz') && T.texto(sin, 42).includes('______'));
  assert.ok(T.texto(otro, 42).includes('Firma: Ana Ejemplo Ruiz') && !T.texto(otro, 42).includes('Cobrado por: Ana'), 'quien reimprime no queda como quien cobró');
  assert.ok(!/_{5}|Registrado por|undefined/.test(R.mensaje(con))); assert.equal(R.mensaje(con), R.mensaje(sin));
});

test('Servicios: «Despachado por» lleva la firma y el cliente conserva su espacio', () => {
  const d = { numero: 1, fecha: e.entrada_en, cliente: 'X', conductor: F.nombre, placa: 'AAA-111', items: [{ servicio: 'Agua', cantidad: 1, unidad: 'm³' }], firma: F }, t = T.texto(T.remision(d), 32);
  assert.ok(t.includes('Despachado por: Ana Ejemplo') && t.includes('Recibe (firma)')); assert.ok(t.split('\n').every((x) => x.length <= 32));
  assert.ok(I.escpos(T.remision(d), 80).length > I.escpos(T.remision({ ...d, firma: null }), 80).length + 4000, 'va como dibujo a la impresora');
});

test('«Mi firma» está en todos los perfiles, también sin señal', () => {
  for (const p of ['entregas', 'llenadero', 'nomina', 'parqueadero', 'portal', 'servi10', 'usuarios']) assert.ok(leer(p + '.html').includes('js/firma.js'), p);
  for (const f of ['llenadero', 'nomina', 'parqueadero', 'portal', 'remisiones', 'servi10'].map((x) => `js/${x}/app.js`).concat('js/usuarios.js')) assert.match(leer(f), /Firma\?\.iniciar\(sb, yo\)/, f);
  assert.equal(leer('js/sesion.js').match(/data-firma>Mi firma/g).length, 2, 'administrador y personal en la página principal');
  assert.match(leer('js/zona.js'), /startsWith\('firma_'\)/, 'al salir se borra del aparato');
});

test('Parqueadero: el cierre dice cuánto efectivo se entrega, sin consignaciones; el del Llenadero no cambia', () => {
  const d = { sede: 'Parqueadero', turno: 1, abrio: 'Ana', abiertoEn: e.entrada_en, cerro: 'Ana', cerradoEn: e.salida_en, efectivo: 50000, transferencias: 0, tarjeta: 0, gastos: 8000 };
  const t = T.texto(T.cierre({ ...d, entrega: true }), 42);
  assert.match(t, /EFECTIVO PARA ENTREGAR/); assert.match(t, /\$ ?42\.000/); assert.doesNotMatch(t, /onsign|SALDO|undefined/);
  assert.match(T.texto(T.cierre({ ...d, efectivo: 3000, entrega: true, motivo: 'De la base' }), 42), /GASTOS SOBRE EL EFECTIVO[\s\S]*5\.000[\s\S]*De la base/);
  assert.match(T.texto(T.cierre({ ...d, sede: 'Llenadero', consignaciones: [], pendiente: 42000, saldo: true }), 42), /Consignaciones[\s\S]*SALDO PENDIENTE/);
  const p = leer('parqueadero.html') + leer('js/parqueadero/app.js');
  assert.doesNotMatch(p, /data-consignar|Por consignar|por verificar/); assert.match(p, /sinConsignar: true/); assert.match(p, /data-salieron="dia"/);
  assert.doesNotMatch(leer('js/llenadero/app.js'), /sinConsignar/);
});
