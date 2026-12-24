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
  assert.equal(p.length, 21); assert(p.every((x) => x.persona)); revisar(p);
  const k = cuenta(p); assert(['a', 'b', 'c', 'd'].every((i) => k[i] === 3 || k[i] === 4)); assert(['x', 'y', 'z'].every((i) => k[i] === 2 || k[i] === 3));
  const noches = p.filter((x) => x.horario === N && x.como === 'empleado').reduce((o, x) => (o[x.persona] = (o[x.persona] || 0) + 1, o), {});
  assert(Object.values(noches).every((n) => n <= 3), JSON.stringify(noches));
});
test('el celador entre semana solo va de noche', () => { for (const x of R.proponer({ ...base, personas: [c('x')] })) if (x.persona) assert.equal(x.horario, N); });
test('cada noche pide uno en el parqueadero y uno en la bomba', () => {
  const p = R.proponer({ ...base, personas: [e('a')] });
  for (const d of dias) assert.deepEqual(p.filter((x) => x.dia === d && x.noche).map((x) => x.puesto || x.como).sort(), ['bomba', 'empleado']);
  assert.equal(p.filter((x) => x.como === 'celador' && !x.persona).length, 7);
});
test('si ya hay un celador en el parqueadero, esa noche solo falta la bomba; de día tampoco se pone un empleado con él', () => {
  const agenda = [{ ...turno('x', dias[0], N, 'celador'), puesto: 'parqueadero' }, { ...turno('y', dias[1], D, 'celador'), puesto: 'parqueadero' }];
  const p = R.proponer({ ...base, agenda, personas: [c('x'), c('y')] });
  assert.deepEqual(p.filter((x) => x.dia === dias[0]).map((x) => x.puesto || x.horario.id), ['D', 'bomba']); assert.equal(p.filter((x) => x.dia === dias[1]).length, 2);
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
  const n = R.proponer({ ...base, personas: [c('x')] });
  for (const i of ['x']) { const l = n.filter((x) => x.persona === i).map((x) => dias.indexOf(x.dia)); assert(!l.some((d) => [1, 2, 3].every((k) => l.includes(d + k)))); }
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
  const fijos = [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos: [6], desde: dias[0] }];
  const gente = [e('pedro'), e('a'), e('b'), c('x'), c('y'), c('z')];
  const p = R.proponer({ ...base, personas: gente, fijos }), suyos = p.filter((x) => x.persona === 'pedro');
  assert.deepEqual(suyos.map((x) => x.dia), dias.filter((_, i) => i !== 5)); // solo descansa el sábado
  assert(suyos.every((x) => x.horario === D));
  const h = seguidas(4, gente, { fijos }); assert.equal(h.a, h.b); assert(h.pedro > h.a, JSON.stringify(h));
  assert.deepEqual(R.descansos({ ...base, personas: gente, plan: p, hoy: dias[0], fijos }).filter((x) => x.persona === 'pedro').map((x) => x.dia), [dias[5]]);
});
test('al fijo no se le ponen otros turnos aunque falte gente', () => {
  const fijos = [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos: [6], desde: dias[0] }];
  assert(R.proponer({ ...base, personas: [e('pedro')], fijos }).every((x) => x.persona !== 'pedro' || (x.horario === D && x.dia !== dias[5])));
});
test('quien tiene los dos puestos ayuda a emparejar', () => {
  const h = seguidas(4, [e('a'), e('b'), e('c'), { ...e('m'), celador: true }, { ...e('n'), celador: true }, c('x')]);
  assert(dif(h, ['a', 'b', 'c', 'm', 'n', 'x']) <= 12, JSON.stringify(h));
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
  const { ag, r } = quincenas([['2027-01', 1], ['2027-01', 2], ['2027-02', 1], ['2027-02', 2]], equipo, fijoP([6]));
  for (const { ds, p, des } of r) {
    const k = cuenta(p); assert(dif(Object.fromEntries(ids6.map((i) => [i, k[i]])), ids6) <= 2, JSON.stringify(k)); // hasta 2: una quincena compensa la otra
    assert(p.filter((x) => x.persona === 'pedro').every((x) => x.horario === D && x.como === 'empleado'));
    assert.deepEqual(des.filter((x) => x.persona === 'pedro').map((x) => x.dia), ds.filter((d) => R.fijoDescansa(fijoP([6])[0], d)));
    for (const q of equipo) { const libre = des.filter((x) => x.persona === q.id).length; assert(libre >= 2, q.id); assert.equal(libre + (k[q.id] || 0), ds.length); }
  }
  for (const m of ['2027-01', '2027-02']) { const h = {}; ag.filter((a) => a.dia.startsWith(m)).forEach((a) => { h[a.persona] = (h[a.persona] || 0) + 1; }); assert(dif(h, ids6) <= 1, JSON.stringify(h)); }
});
test('quincena: rotan entre día, noche y bomba', () => {
  const { ag } = quincenas([['2027-01', 1], ['2027-01', 2]], equipo, fijoP([7]));
  for (const [n, f] of [['noche', (a) => a.como === 'empleado' && a.horario_id === 'N'], ['B', (a) => a.puesto === 'bomba']]) {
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
const conFijo = (primero) => [{ persona: 'pedro', horario_id: 'D', como: 'empleado', puesto: null, descansos: [primero], desde: '2027-01-01' }];
const quin = (personas, fijos, agenda = []) => R.proponer({ ...base, libres: 2, dias: QUI('2027-01', 1), personas, fijos, agenda, especial: T.especial });
const limpio = (p) => {
  for (const id of new Set(p.map((x) => x.persona).filter(Boolean))) {
    const m = p.filter((x) => x.persona === id), n = new Set(m.filter((x) => x.noche).map((x) => x.dia));
    for (const a of m) for (const b of m) if (a !== b) assert(!R.cruza([a.r[0] - 720, a.r[1] + 720], b.r));
    for (const d of n) assert(![1, 2, 3].every((k) => n.has(mas(d, k))), id);
  }
};
test('5 personas, el fijo alternando sábado y domingo: todo cubierto y todos descansan', () => {
  for (const [fijo, turnosFijo] of [[conFijo(6), 13], [conFijo(7), 13]]) {
    const p = quin([e('pedro'), ...ids6.slice(0, 4).map(dos)], fijo), k = cuenta(p); limpio(p);
    assert.equal(p.length, 51); assert(p.every((x) => x.persona)); // 15 días × 3 y 6 días con uno más
    assert.equal(k.pedro, turnosFijo); assert(ids6.slice(0, 4).every((i) => k[i] <= 10), JSON.stringify(k));
    assert.deepEqual(p.filter((x) => x.dia === '2027-01-11' && x.horario === D).map((x) => x.puesto || x.como).sort(), ['bomba', 'empleado']); // festivo
    assert.equal(p.filter((x) => x.dia === '2027-01-05').length, 3);
  }
});
test('las noches de la quincena anterior cuentan para las 3 seguidas', () => {
  const antes = ['2026-12-29', '2026-12-30', '2026-12-31'].map((d) => turno('a', d, N));
  const p = quin([dos('a'), dos('b'), dos('c'), dos('d'), dos('f')], [], antes);
  assert(!p.some((x) => x.persona === 'a' && x.dia === '2027-01-01'));
});
test('el fijo descansa un solo día por semana y alterna sábado y domingo, sin importar quincena, mes ni año', () => {
  const semana = (d) => Math.floor((Date.parse(d + 'T00:00:00Z') / 864e5 + 3) / 7), dia = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
  for (const primero of [6, 7]) for (const desde of ['2026-12-28', '2026-12-31', '2027-01-02', '2027-01-03']) {
    const f = { descansos: [primero], desde }, l = [...Array(800)].map((_, i) => mas(desde, i)).filter((d) => R.fijoDescansa(f, d));
    assert(l.every((d) => [0, 6].includes(dia(d))));
    for (let i = 1; i < l.length; i++) { assert.equal(semana(l[i]) - semana(l[i - 1]), 1, l[i]); assert.notEqual(dia(l[i]), dia(l[i - 1]), l[i]); }
    if (desde < '2027-01-02') assert.equal(l[0], primero === 6 ? '2027-01-02' : '2027-01-03');
  }
});
test('turnos fijos guardados con la regla de antes también alternan', () => {
  const l = (descansos, cuantos) => QUI('2027-01', 1).filter((d) => R.fijoDescansa({ descansos, cuantos, desde: '2027-01-01' }, d));
  for (const [d, c] of [[[6, 7], 2], [[6, 7], null], [[6, 7], 0], [[3], null], [[1, 2, 3, 4, 5, 6, 7], 4], [[6], null]]) assert.deepEqual(l(d, c), ['2027-01-02', '2027-01-10']);
  assert.deepEqual(l([7], null), ['2027-01-03', '2027-01-09']);
});
test('5 personas, varios meses seguidos: todo cubierto, el fijo alterna y los demás quedan parejos', () => {
  const gente = [e('pedro'), ...ids6.slice(0, 4).map(dos)], fijos = conFijo(6), ag = [], libres = [];
  for (const [mes, q] of [['2027-01', 1], ['2027-01', 2], ['2027-02', 1], ['2027-02', 2], ['2027-03', 1], ['2027-03', 2]]) {
    const ds = QUI(mes, q), agenda = ag.filter((a) => a.dia >= mas(ds[0], -35)), p = R.proponer({ ...base, libres: 2, dias: ds, agenda, personas: gente, fijos, especial: T.especial });
    limpio(p); assert(p.every((x) => x.persona), `${mes} ${q}`);
    libres.push(...R.descansos({ dias: ds, personas: gente, agenda, plan: p, hoy: ds[0], libres: 2, fijos, todos: true }).filter((x) => x.persona === 'pedro').map((x) => x.dia));
    p.forEach((x) => ag.push({ ...turno(x.persona, x.dia, x.horario, x.como), puesto: x.puesto }));
  }
  assert.deepEqual(libres, [...Array(90)].map((_, i) => mas('2027-01-01', i)).filter((d) => R.fijoDescansa(fijos[0], d))); assert.equal(libres.length, 13);
  for (const m of ['2027-01', '2027-02', '2027-03']) { const h = {}; ag.filter((a) => a.dia.startsWith(m)).forEach((a) => { h[a.persona] = (h[a.persona] || 0) + 1; }); assert(dif(h, ids6.slice(0, 4)) <= 1, JSON.stringify(h)); }
});

test('la asignación nunca deja dos personas en el mismo puesto, tampoco con turnos ya puestos', () => {
  const gente = [e('pedro'), ...ids6.slice(0, 4).map(dos)], ds = QUI('2027-01', 1), H8 = { id: 'M', nombre: 'Mañana', inicia: '06:00', termina: '14:00' };
  const ya = [{ ...turno('a', '2027-01-04', N, 'celador'), puesto: 'parqueadero' }, { ...turno('b', '2027-01-05', D, 'celador'), puesto: 'parqueadero' }, turno('c', '2027-01-06', D), turno('d', '2027-01-07', H8)];
  for (const [agenda, horarios] of [[[], [D, N]], [ya, [D, N]], [[], [H8, D, N]]]) {
    const p = R.proponer({ ...base, horarios, libres: 2, dias: ds, personas: gente, fijos: conFijo(6), agenda, especial: T.especial });
    const va = [...agenda, ...p.filter((x) => x.persona).map((x) => ({ ...turno(x.persona, x.dia, x.horario, x.como), puesto: x.puesto }))];
    for (const d of ds) assert.deepEqual(T.sobran(va, d), [], d);
    if (!agenda.length) for (const d of ds) assert.deepEqual(T.faltan(va, d), [], d);
  }
});

/* ---------- La pantalla solo ofrece turnos, Descanso y Borrar; lo viejo se sigue leyendo ---------- */
const leer = (f) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', f), 'utf8');
test('Horarios ya no ofrece permiso, vacaciones, falta ni detalle', () => {
  const app = leer('js/parqueadero/app.js'), html = leer('parqueadero.html');
  const paleta = app.slice(app.indexOf('const pintarPaleta'), app.indexOf('const COLS_R'));
  assert.deepEqual([...paleta.matchAll(/\bb\('(\w+)'/g)].map((x) => x[1]), ['D', 'N', 'C1', 'C2', 'C4', 'L', 'borrar']);
  assert(!/data-rango|Vacaciones o permisos/.test(html + app)); assert(!/value="(vacaciones|permiso)"|name="falto/.test(app));
});
test('los días viejos de vacaciones, permiso, incapacidad y falta se siguen leyendo', () => {
  const a = [['vacaciones', 'V'], ['permiso', 'P'], ['incapacidad', 'I']].map(([tipo, c], i) => [{ persona: 'a', dia: dias[i], tipo, como: 'empleado' }, c]);
  a.push([{ ...turno('a', dias[3], D), falto: true }, 'F']);
  for (const [x, c] of a) assert.equal(T.codigo(x), c);
  const r = T.resumen(T.indice(a.map((x) => x[0])), 'a', dias); assert.equal(r.novedades, 4); assert.equal(r.turnos, 0);
});
test('el SQL 87 no borra nada al instalarse y la página lo llama con los mismos datos', () => {
  const sql = leer('supabase/87-parqueadero-descanso-alternado.sql'), app = leer('js/parqueadero/app.js');
  const firma = sql.match(/function web\.parq_fijo_guardar\((p_persona[^)]*)\)/)[1].split(',').map((x) => x.trim().split(' ')[0]).sort();
  for (const m of app.matchAll(/\{ (p_persona: p\.id, p_horario: (?:null|id)[^}]*) \}/g)) assert.deepEqual([...m[1].matchAll(/\b(p_\w+):/g)].map((x) => x[1]).sort(), firma);
  assert(!/drop table|truncate|delete from web\.parq_agenda/i.test(sql.replace(/create or replace function[\s\S]*?\$\$;/g, '')));
});
