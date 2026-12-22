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
test('cubrir va primero que los descansos; nunca 24 horas ni 4 noches', () => {
  const p = R.proponer({ ...base, libres: 2, personas: [e('a'), e('b')] }); revisar(p, 0);
  assert.equal(p.filter((x) => x.como === 'empleado' && !x.persona).length, 1); // con 2 personas, una de las 14
  const n = R.proponer({ ...base, personas: [c('x'), c('y')] });
  for (const i of ['x', 'y']) { const l = n.filter((x) => x.persona === i).map((x) => dias.indexOf(x.dia)); assert(!l.some((d) => [1, 2, 3].every((k) => l.includes(d + k)))); }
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

/* ---------- Mismas horas para todos, menos el fijo ---------- */
const mas = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// Arma varias semanas seguidas como lo haría el jefe: cada una se guarda antes de la siguiente
const seguidas = (n, personas, { fijos = [], agenda = [], desde = '2027-01-04' } = {}) => {
  const ag = [...agenda], horas = {};
  for (let w = 0; w < n; w++) {
    const ds = dias.map((_, i) => mas(desde, w * 7 + i)), cerca = ag.filter((a) => a.dia >= mas(ds[0], -35) && a.dia <= ds[6]);
    const p = R.proponer({ ...base, dias: ds, agenda: cerca, personas, fijos }); revisar(p);
    p.filter((x) => x.persona).forEach((x) => { ag.push({ ...turno(x.persona, x.dia, x.horario, x.como), puesto: x.puesto }); horas[x.persona] = (horas[x.persona] || 0) + 12; });
    assert(p.every((x) => x.persona), 'todo cubierto');
  }
  return horas;
};
const dif = (h, ids) => Math.max(...ids.map((i) => h[i] || 0)) - Math.min(...ids.map((i) => h[i] || 0));
test('en el mes, todos terminan con las mismas horas', () => {
  const gente = [e('a'), e('b'), e('c'), e('d'), c('x'), c('y'), c('z')];
  for (const [desde, n] of [['2027-01-04', 1], ['2027-01-04', 2], ['2027-01-04', 3], ['2027-01-04', 4], ['2027-02-01', 4], ['2027-03-29', 5]]) {
    const h = seguidas(n, gente, { desde });
    assert(dif(h, ['a', 'b', 'c', 'd']) <= (n % 2 ? 12 : 0), JSON.stringify(h)); assert(dif(h, ['x', 'y', 'z']) <= (n % 3 ? 12 : 0), JSON.stringify(h));
  }
  const h = seguidas(17, gente); assert(dif(h, ['a', 'b', 'c', 'd']) <= 24 && dif(h, ['x', 'y', 'z']) <= 24, JSON.stringify(h)); // cuatro meses seguidos no se van corriendo
});
test('el fijo hace su turno y trabaja más; los demás quedan iguales entre sí', () => {
  const fijos = [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos: [3], desde: dias[0] }];
  const gente = [e('pedro'), e('a'), e('b'), c('x'), c('y'), c('z')];
  const p = R.proponer({ ...base, personas: gente, fijos }), suyos = p.filter((x) => x.persona === 'pedro');
  assert.deepEqual(suyos.map((x) => x.dia), dias.filter((_, i) => i !== 2)); assert(suyos.every((x) => x.horario === D));
  const h = seguidas(4, gente, { fijos }); assert.equal(h.a, h.b); assert(h.pedro > h.a, JSON.stringify(h));
  assert.deepEqual(R.descansos({ ...base, personas: gente, plan: p, hoy: dias[0], fijos }).filter((x) => x.persona === 'pedro').map((x) => x.dia), [dias[2]]);
});
test('al fijo no se le ponen otros turnos aunque falte gente', () => {
  const fijos = [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos: [3], desde: dias[0] }];
  assert(R.proponer({ ...base, personas: [e('pedro')], fijos }).every((x) => x.persona !== 'pedro' || (x.horario === D && x.dia !== dias[2])));
});
test('quien tiene los dos puestos ayuda a emparejar', () => {
  const h = seguidas(4, [e('a'), e('b'), e('c'), { ...e('m'), celador: true }, c('x'), c('y'), c('z')]);
  assert(dif(h, ['a', 'b', 'c', 'm', 'x', 'y', 'z']) <= 12, JSON.stringify(h));
});
test('las vacaciones no se recuperan después', () => {
  const agenda = dias.slice(0, 7).map((dia) => ({ persona: 'a', dia: mas(dia, -7), tipo: 'vacaciones', como: 'empleado' }));
  ['b', 'c', 'd'].forEach((id, k) => [0, 2, 4, 6].forEach((i) => agenda.push(turno(id, mas(dias[i], -7), k ? N : D))));
  const k = cuenta(R.proponer({ ...base, agenda, personas: [e('a'), e('b'), e('c'), e('d')] })); assert(k.a <= 4, JSON.stringify(k));
});
test('quien trabajó de más la semana pasada, esta semana hace menos', () => {
  const agenda = [0, 1, 2, 3, 4].map((i) => turno('a', mas(dias[i], -7), D)).concat([0, 2, 4].flatMap((i) => [turno('b', mas(dias[i], -7), N), turno('c', mas(dias[i + 1], -7), N), turno('d', mas(dias[i], -7), D)]));
  const k = cuenta(R.proponer({ ...base, agenda, personas: [e('a'), e('b'), e('c'), e('d')] })); assert(k.a <= 3 && k.a <= Math.min(k.b, k.c, k.d), JSON.stringify(k));
});

/* ---------- Quincena: todos rotan menos el fijo ---------- */
const QUI = (mes, q) => { const n = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5), 0)).getUTCDate(); return [...Array(n)].map((_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`).filter((d) => (+d.slice(8) <= 15) === (q === 1)); };
const dos = (id) => ({ ...e(id), celador: true }), ids6 = ['a', 'b', 'c', 'd', 'f', 'g'];
const equipo = [e('pedro'), ...ids6.map(dos)], fijoP = (descansos) => [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos, desde: '2027-01-01' }];
const quincenas = (lista, personas, fijos) => {
  const ag = [], r = [];
  for (const [mes, q] of lista) {
    const ds = QUI(mes, q), cerca = ag.filter((a) => a.dia >= mas(ds[0], -35)), p = R.proponer({ ...base, libres: 2, dias: ds, agenda: cerca, personas, fijos });
    assert(p.every((x) => x.persona), 'todo cubierto');
    p.forEach((x) => ag.push({ ...turno(x.persona, x.dia, x.horario, x.como), puesto: x.puesto }));
    r.push({ ds, p, des: R.descansos({ dias: ds, personas, agenda: cerca, plan: p, hoy: ds[0], libres: 2, fijos, todos: true }) });
  }
  return { ag, r };
};
test('quincena: todo cubierto, mismas horas, y el fijo solo en lo suyo', () => {
  const { ag, r } = quincenas([['2027-01', 1], ['2027-01', 2], ['2027-02', 1], ['2027-02', 2]], equipo, fijoP([6, 7]));
  for (const { ds, p, des } of r) {
    const k = cuenta(p); assert(dif(Object.fromEntries(ids6.map((i) => [i, k[i]])), ids6) <= 2, JSON.stringify(k)); // hasta 2: una quincena compensa la otra
    assert(p.filter((x) => x.persona === 'pedro').every((x) => x.horario === D && x.como === 'empleado' && ![0, 6].includes(new Date(x.dia + 'T12:00:00Z').getUTCDay())));
    for (const q of equipo) { const libre = des.filter((x) => x.persona === q.id).length; assert(libre >= 2, q.id); assert.equal(libre + (k[q.id] || 0), ds.length); }
  }
  for (const m of ['2027-01', '2027-02']) { const h = {}; ag.filter((a) => a.dia.startsWith(m)).forEach((a) => { h[a.persona] = (h[a.persona] || 0) + 1; }); assert(dif(h, ids6) <= 1, JSON.stringify(h)); }
});
test('quincena: rotan entre día, noche, celador del parqueadero y de la bomba', () => {
  const { ag } = quincenas([['2027-01', 1], ['2027-01', 2]], equipo, fijoP([7]));
  for (const [n, f] of [['noche', (a) => a.como === 'empleado' && a.horario_id === 'N'], ['P', (a) => a.puesto === 'parqueadero'], ['B', (a) => a.puesto === 'bomba']]) {
    const k = {}; ag.filter(f).forEach((a) => { k[a.persona] = (k[a.persona] || 0) + 1; }); assert(dif(k, ids6) <= 2, n + JSON.stringify(k));
  }
});
test('quincena con poca gente: nadie pasa de 6 turnos por semana ni de 6 días seguidos', () => {
  const p = R.proponer({ ...base, libres: 2, dias: QUI('2027-01', 2), personas: [e('a'), e('b'), c('x'), c('y')] });
  for (const id of ['a', 'b', 'x', 'y']) {
    const l = new Set(p.filter((x) => x.persona === id).map((x) => x.dia)); assert(l.size <= 14);
    for (const d of QUI('2027-01', 2)) assert([0, 1, 2, 3, 4, 5, 6].some((i) => !l.has(mas(d, i))));
  }
});
test('quincena: el último descanso cuenta con la quincena anterior', () => {
  const agenda = [11, 12, 13, 14, 15].map((d) => turno('a', `2027-01-${d}`, D)); // de lunes a viernes
  const p = R.proponer({ ...base, libres: 2, dias: QUI('2027-01', 2), agenda, personas: [e('a'), e('b'), e('c')] });
  assert(p.filter((x) => x.persona === 'a' && x.dia <= '2027-01-17').length <= 1);
});
test('lo cerrado no se toca', () => {
  const p = R.proponer({ ...base, dias: QUI('2027-01', 1), personas: [e('a'), e('b'), e('c')], cerrado: (id, d) => id === 'a' && d < '2027-01-06' });
  assert(!p.some((x) => x.persona === 'a' && x.dia < '2027-01-06'));
});

/* ---------- Reglas del 22 de diciembre: cubrir todo, 3 noches, celadores de día y descansos del fijo ---------- */
const T = require('../js/parqueadero/turnos.js');
const conFijo = (cuantos, descansos = [6, 7]) => [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos, cuantos, desde: '2026-01-01' }];
const quin = (personas, fijos, agenda = []) => R.proponer({ ...base, libres: 2, dias: QUI('2027-01', 1), personas, fijos, agenda, especial: T.especial });
const limpio = (p) => {
  for (const id of new Set(p.map((x) => x.persona).filter(Boolean))) {
    const m = p.filter((x) => x.persona === id), n = new Set(m.filter((x) => x.noche).map((x) => x.dia));
    for (const a of m) for (const b of m) if (a !== b) assert(!R.cruza([a.r[0] - 720, a.r[1] + 720], b.r));
    for (const d of n) assert(![1, 2, 3].every((k) => n.has(mas(d, k))), id);
  }
};
test('sábados, domingos y festivos: seis turnos; con 7 personas todo cubierto', () => {
  const p = quin([e('pedro'), ...ids6.map(dos)], conFijo(0)); limpio(p);
  assert.equal(p.length, 72); assert(p.every((x) => x.persona));
  assert.deepEqual(p.filter((x) => x.dia === '2027-01-11' && x.horario === D).map((x) => x.puesto || x.como).sort(), ['bomba', 'empleado', 'parqueadero']); // festivo
  assert.equal(p.filter((x) => x.dia === '2027-01-05').length, 4);
});
test('con 5 personas: el mínimo posible sin cubrir, y son celadores de día', () => {
  const p = quin([e('pedro'), ...ids6.slice(0, 4).map(dos)], conFijo(0)), h = p.filter((x) => !x.persona); limpio(p);
  assert.equal(h.length, 11); assert(h.every((x) => x.como === 'celador' && x.horario === D)); // 11: calculado aparte, probando todas las combinaciones
});
test('las noches de la quincena anterior cuentan para las 3 seguidas', () => {
  const antes = ['2026-12-29', '2026-12-30', '2026-12-31'].map((d) => turno('a', d, N));
  const p = quin([dos('a'), dos('b'), dos('c'), dos('d'), dos('f')], [], antes);
  assert(!p.some((x) => x.persona === 'a' && x.dia === '2027-01-01'));
});
test('descansos del fijo: los que se piden, en los días que puede y repartidos', () => {
  const l = (f, mes, q) => QUI(mes, q).filter((d) => R.fijoDescansa(f, d));
  assert.deepEqual(l({ descansos: [6, 7], cuantos: 2 }, '2027-01', 1), ['2027-01-03', '2027-01-10']); assert.equal(l({ descansos: [6, 7], cuantos: 0 }, '2027-01', 1).length, 0);
  assert.equal(l({ descansos: [7], cuantos: 4 }, '2027-01', 1).length, 2); assert.equal(l({ descansos: [6, 7], cuantos: null }, '2027-01', 1).length, 4); assert.equal(l({ descansos: [6, 7] }, '2027-01', 1).length, 4);
  for (const n of [1, 2, 3, 4]) assert.equal(l({ descansos: [1, 2, 3, 4, 5, 6, 7], cuantos: n }, '2027-02', 2).length, n);
  const p = quin([e('pedro'), ...ids6.map(dos)], conFijo(2)); assert.equal(p.filter((x) => x.persona === 'pedro').length, 13);
});
