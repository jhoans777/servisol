'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const almacen = () => { const o = {}; Object.defineProperties(o, { getItem: { value: (k) => o[k] ?? null }, setItem: { value: (k, v) => { o[k] = String(v); } }, removeItem: { value: (k) => { delete o[k]; } } }); return o; };
// Corre js/supabase.js con un navegador de mentira
const pc = ({ celular = false } = {}) => {
  const window = {}, localStorage = almacen(), sessionStorage = almacen();
  new Function('window', 'localStorage', 'sessionStorage', 'navigator', 'matchMedia', leer('js/supabase.js'))(window, localStorage, sessionStorage, { userAgent: celular ? 'Android Mobile' : 'Windows NT' }, () => ({ matches: !celular }));
  return { P: window.SERVISOL_SUPA.pc, localStorage, sessionStorage };
};

test('computador: la sesión del empleado termina al cerrar el navegador; la de los demás sigue', async () => {
  const x = pc(); x.P.entro('empleado'); assert.equal(await x.P.vencida(), false, 'con el navegador abierto sigue');
  x.sessionStorage.removeItem('llen_viva'); assert.equal(await x.P.vencida(), true);
  for (const rol of ['gerente', 'admin']) { x.P.entro(rol); x.sessionStorage.removeItem('llen_viva'); assert.equal(await x.P.vencida(), false, rol); }
});

test('celular: al empleado sí se le mantiene la sesión', async () => {
  const x = pc({ celular: true }); x.P.entro('empleado'); x.sessionStorage.removeItem('llen_viva'); assert.equal(await x.P.vencida(), false);
});

test('al salir no queda la sesión en el equipo aunque falle internet', async () => {
  const x = pc(); x.localStorage.setItem('sb-abc-auth-token', '1'); x.localStorage.setItem('firma_1', 'M'); x.localStorage.setItem('otra', '1'); x.P.entro('empleado');
  await x.P.olvidar({ auth: { signOut: async () => { throw new Error('network'); } } }); assert.deepEqual(Object.keys(x.localStorage), ['otra']);
});
