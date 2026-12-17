const test = require('node:test'), assert = require('node:assert');
const R = require('../js/parqueadero/reparto.js');
const D = { id: 'D', nombre: 'Día', inicia: '06:00', termina: '18:00' }, N = { id: 'N', nombre: 'Noche', inicia: '18:00', termina: '06:00' };
const dias = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
const e = (id) => ({ id, nombre: id, activa: true, empleado: true, celador: false }), c = (id) => ({ id, nombre: id, activa: true, empleado: false, celador: true });
const turno = (persona, dia, h, como = 'empleado') => ({ persona, dia, como, tipo: 'turno', horario_id: h.id, inicia: h.inicia, termina: h.termina });
const base = { dias, horarios: [D, N], agenda: [], ahora: 0, libres: 1 };
const cuenta = (p) => p.reduce((o, x) => (x.persona && (o[x.persona] = (o[x.persona] || 0) + 1), o), {});
const revisar = (plan, libres = 1) => {
  for (const a of plan) for (const b of plan) if (a !== b && a.persona && a.persona === b.persona) assert(!R.cruza([a.r[0] - 720, a.r[1] + 720], b.r), `${a.persona} ${a.dia} ${b.dia}`);
  Object.values(cuenta(plan)).forEach((n) => assert(n <= 7 - libres));
};
test('4 empleados y 3 celadores: todo cubierto y parejo', () => {
  const p = R.proponer({ ...base, personas: [e('a'), e('b'), e('c'), e('d'), c('x'), c('y'), c('z')] });
  assert.equal(p.length, 28); assert(p.every((x) => x.persona)); revisar(p);
  const k = cuenta(p); assert(['a', 'b', 'c', 'd'].every((i) => k[i] === 3 || k[i] === 4)); assert(['x', 'y', 'z'].every((i) => k[i] === 4 || k[i] === 5));
  const noches = p.filter((x) => x.horario === N && x.como === 'empleado').reduce((o, x) => (o[x.persona] = (o[x.persona] || 0) + 1, o), {});
  assert(Object.values(noches).every((n) => n <= 3), JSON.stringify(noches));
});
test('el celador solo va de noche', () => { for (const x of R.proponer({ ...base, personas: [c('x')] })) if (x.persona) assert.equal(x.horario, N); });
test('sin celador, las 7 noches quedan pendientes en los dos puestos', () => assert.equal(R.proponer({ ...base, personas: [e('a')] }).filter((x) => x.como === 'celador' && !x.persona).length, 14));
test('cada noche pide un celador del parqueadero y uno de la bomba', () => {
  const p = R.proponer({ ...base, personas: [c('x'), c('y'), c('z')] }).filter((x) => x.como === 'celador');
  for (const d of dias) assert.deepEqual(p.filter((x) => x.dia === d).map((x) => x.puesto).sort(), ['bomba', 'parqueadero']);
  for (const d of dias) { const q = p.filter((x) => x.dia === d && x.persona); assert.equal(new Set(q.map((x) => x.persona)).size, q.length); }
});
test('si ya está el del parqueadero, solo falta el de la bomba', () => {
  const agenda = [{ ...turno('x', dias[0], N, 'celador'), puesto: 'parqueadero' }];
  const p = R.proponer({ ...base, agenda, personas: [c('x'), c('y')] }).filter((x) => x.como === 'celador' && x.dia === dias[0]);
  assert.deepEqual(p.map((x) => x.puesto), ['bomba']);
});
test('no toca vacaciones ni lo ya puesto', () => {
  const agenda = [...dias.map((dia) => ({ persona: 'a', dia, tipo: 'vacaciones', como: 'empleado' })), turno('b', dias[0], D)];
  const p = R.proponer({ ...base, agenda, personas: [e('a'), e('b'), e('c'), e('d')] }); revisar(p);
  assert(!p.some((x) => x.persona === 'a')); assert(!p.some((x) => x.dia === dias[0] && x.como === 'empleado' && x.horario === D));
});
test('respeta la noche del domingo anterior', () => {
  const p = R.proponer({ ...base, agenda: [turno('a', '2026-12-13', N)], personas: [e('a')] });
  assert.equal(p.find((x) => x.dia === dias[0] && x.horario === D).persona, null);
});
test('2 días libres; lo que no alcanza queda sin nadie', () => {
  const p = R.proponer({ ...base, libres: 2, personas: [e('a'), e('b')] }); revisar(p, 2);
  assert.equal(p.filter((x) => x.como === 'empleado' && !x.persona).length, 4);
});
test('no propone turnos que ya empezaron', () => {
  const p = R.proponer({ ...base, ahora: R.rango(D, dias[3])[0] + 60, personas: [e('a'), e('b')] });
  assert(p.every((x) => x.dia > dias[3] || (x.dia === dias[3] && x.horario === N)));
});
test('quien falló o fue bloqueado no cuenta como cubierto', () => {
  const p = R.proponer({ ...base, agenda: [{ ...turno('z', dias[0], D) }, { ...turno('a', dias[1], D), falto: true }], personas: [e('a'), e('b')] });
  assert(p.some((x) => x.dia === dias[0] && x.horario === D && x.como === 'empleado')); assert(p.some((x) => x.dia === dias[1] && x.horario === D && x.como === 'empleado'));
});
test('cada persona recibe su descanso, sin juntarlos ni chocar con turnos', () => {
  const personas = [e('a'), e('b'), e('c'), e('d'), c('x'), c('y'), c('z')], plan = R.proponer({ ...base, personas });
  const d = R.descansos({ ...base, personas, plan, hoy: dias[0] });
  assert.equal(d.length, 7); assert.equal(new Set(d.map((x) => x.persona)).size, 7);
  assert(!d.some((x) => plan.some((t) => t.persona === x.persona && t.dia === x.dia)));
  assert(Math.max(...dias.map((z) => d.filter((x) => x.dia === z).length)) <= 2);
});
test('quien ya tiene descanso o vacaciones no recibe otro', () => {
  const agenda = [{ persona: 'a', dia: dias[2], tipo: 'libre' }, { persona: 'b', dia: dias[4], tipo: 'vacaciones' }];
  assert.deepEqual(R.descansos({ ...base, agenda, plan: [], hoy: dias[0], personas: [e('a'), e('b'), e('c')] }).map((x) => x.persona), ['c']);
});
