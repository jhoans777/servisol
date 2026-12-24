const test = require('node:test'), assert = require('node:assert/strict');
const T = require('../js/parqueadero/turnos.js');
const H = { D: ['06:00', '18:00', 'empleado'], N: ['18:00', '06:00', 'empleado'], C1: ['18:00', '06:00', 'celador', 'parqueadero'], C2: ['18:00', '06:00', 'celador', 'bomba'], M: ['06:00', '14:00', 'empleado'], T: ['14:00', '22:00', 'empleado'], O: ['22:00', '06:00', 'empleado'] };
const t = (persona, dia, c, x = {}) => ({ persona, dia: '2026-12-' + dia, tipo: 'turno', falto: false, inicia: H[c][0], termina: H[c][1], como: H[c][2], puesto: H[c][3] || null, ...x });
const f = (persona, dia, tipo) => ({ persona, dia: '2026-12-' + dia, tipo, como: 'empleado', falto: false });

test('cada casilla guardada da su código', () => {
  for (const c of ['D', 'N', 'C1', 'C2']) assert.equal(T.codigo(t('a', '01', c)), c);
  assert.equal(T.codigo(t('a', '01', 'M')), 'X');
  assert.equal(T.codigo(t('a', '01', 'C2', { puesto: null })), 'C1'); // celador viejo, sin puesto
  assert.equal(T.codigo(t('a', '01', 'D', { falto: true })), 'F');
  assert.deepEqual(['libre', 'vacaciones', 'permiso', 'incapacidad'].map((x) => T.codigo(f('a', '01', x))), ['L', 'V', 'P', 'I']);
  assert.equal(T.codigo(null), '');
});
test('resumen del mes: 12 h por turno, los viejos con sus horas, la falta no suma', () => {
  const ag = [t('a', '01', 'D'), t('a', '02', 'N'), t('a', '04', 'C1'), t('a', '05', 'C2'), t('a', '06', 'M'), t('a', '07', 'D', { falto: true }), f('a', '08', 'libre'), f('a', '09', 'permiso'), f('a', '10', 'vacaciones'), t('b', '01', 'D'), { ...t('a', '01', 'D'), dia: '2027-01-01' }];
  const r = T.resumen(T.indice(ag), 'a', T.diasDe('2026-12'));
  assert.deepEqual([r.D, r.N, r.C, r.X, r.turnos, r.horas, r.L, r.V, r.P, r.F, r.novedades], [1, 1, 2, 1, 5, 56, 1, 1, 1, 1, 3]);
});
test('puestos sin cubrir', () => {
  assert.deepEqual(T.faltan([], '2026-12-01'), ['D', 'N', 'C2']);
  const cuatro = ['D', 'N', 'C1', 'C2'].map((c, i) => t('p' + i, '01', c));
  assert.deepEqual(T.faltan(cuatro, '2026-12-01'), []);
  assert.deepEqual(T.faltan(cuatro.map((a, i) => i === 1 ? { ...a, falto: true } : a), '2026-12-01'), []); // el celador del parqueadero cubre esa noche
  assert.deepEqual(T.faltan(cuatro.map((a, i) => i === 1 || i === 2 ? { ...a, falto: true } : a), '2026-12-01'), ['N']);
  assert.deepEqual(T.faltan(cuatro, '2026-12-01', (a) => a.persona !== 'p3'), ['C2']); // ya no trabaja aquí
  assert.deepEqual(T.faltan(['M', 'T', 'O'].map((c, i) => t('p' + i, '01', c)), '2026-12-01'), ['C2']); // 3 turnos de 8 horas
  assert.deepEqual(T.faltan([t('a', '01', 'M')], '2026-12-01'), ['D', 'N', 'C2']);
});
test('avisos: puesto repetido y salir a las 6 para entrar a las 6', () => {
  const dias = T.diasDe('2026-12'), n = (x) => x.toUpperCase();
  const m = T.avisos([t('a', '01', 'D'), t('b', '01', 'D'), t('c', '01', 'C1'), t('d', '01', 'C2'), t('c', '02', 'D'), t('e', '05', 'N'), t('e', '06', 'N'), t('e', '07', 'D', { falto: true })], dias, n);
  assert.match(m.get('a|2026-12-01')[0], /más de una persona en el parqueadero.*también B/);
  assert.match(m.get('c|2026-12-02')[0], /Sin descanso/);
  assert.match(m.get('c|2026-12-01')[0], /Sin descanso/);
  assert.equal(m.size, 4); // ni C1 con C2, ni noche tras noche, ni la falta
});
test('la víspera del mes anterior también cuenta', () => {
  const m = T.avisos([{ ...t('a', '01', 'N'), dia: '2026-11-30' }, t('a', '01', 'D')], T.diasDe('2026-12'), String);
  assert.equal(m.size, 1);
});
test('meses, semanas y turno del catálogo', () => {
  assert.deepEqual(['2026-02', '2028-02', '2026-04', '2026-12'].map((m) => T.diasDe(m).length), [28, 29, 30, 31]);
  assert.deepEqual(T.semanasDe(T.diasDe('2027-02')), ['2027-01-25', '2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22']); // empieza en lunes: trae la víspera
  const hs = [{ id: 1, nombre: 'Celador', inicia: '18:00', termina: '06:00' }, { id: 2, nombre: 'Noche', inicia: '18:00', termina: '06:00' }, { id: 3, nombre: 'Mañana', inicia: '06:00', termina: '14:00' }];
  assert.deepEqual(['D', 'N', 'C1', 'C2'].map((c) => T.horarioDe(hs, c)?.id), [undefined, 2, 1, 1]);
  assert.equal(T.horarioDe(hs.slice(0, 1), 'N'), null); // el turno del celador no es la noche del parqueadero
});
test('dos turnos el mismo día cuentan 2, y una falta en uno no borra el otro', () => {
  const dias = T.diasDe('2026-12'), dos = [t('a', '03', 'C1', { orden: 2 }), t('a', '03', 'D', { orden: 1 })];
  const idx = T.indice(dos), a = idx.get('a|2026-12-03');
  assert.deepEqual(T.todos(a).map(T.codigo), ['D', 'C1']); // en orden, lleguen como lleguen
  const r = T.resumen(idx, 'a', dias);
  assert.deepEqual([r.D, r.C, r.turnos, r.horas], [1, 1, 2, 24]);
  const s = T.resumen(T.indice(dos.map((x) => x.orden === 1 ? { ...x, falto: true } : x)), 'a', dias);
  assert.deepEqual([s.F, s.turnos, s.horas], [1, 1, 12]);
  assert.equal(T.avisos(dos, dias, String).size, 0);
  assert.match(T.avisos([t('a', '03', 'N', { orden: 1 }), t('a', '03', 'C1', { orden: 2 })], dias, String).get('a|2026-12-03')[0], /misma hora/);
  assert.match(T.avisos([...dos, t('a', '04', 'D')], dias, String).get('a|2026-12-04')[0], /Sin descanso/);
});
test('sábados, domingos, festivos, 24 y 31 de diciembre: también uno de día en la bomba', () => {
  assert.deepEqual(['2026-12-20', '2026-12-24', '2026-12-25', '2026-12-26', '2027-01-11'].map((d) => T.puestosDe(d).length), [3, 4, 4, 4, 4]); // antes del 23 de diciembre no se pedía
  const dc = (puesto) => ({ ...t('a', '26', 'D'), como: 'celador', puesto });
  assert.deepEqual([dc('parqueadero'), dc('bomba')].map(T.codigo), ['C3', 'C4']); assert.deepEqual(T.faltan([dc('parqueadero')], '2026-12-26'), ['C4', 'N', 'C2']); // solo va uno: el celador del parqueadero reemplaza al empleado
  assert.equal(T.resumen(T.indice([dc('bomba')]), 'a', T.diasDe('2026-12')).C, 1);
});
test('avisa la cuarta noche seguida', () => {
  const m = T.avisos(['01', '02', '03', '04'].map((d) => t('a', d, 'N')), T.diasDe('2026-12'), String);
  assert.deepEqual([...m], [['a|2026-12-04', ['Más de 3 noches seguidas']]]);
});
test('en cada puesto va una sola persona a la vez, sea empleado o celador', () => {
  const dc = (p, puesto) => ({ ...t(p, '26', 'D'), como: 'celador', puesto }), junta = (...l) => T.sobran(l, '2026-12-26').map((x) => [x.lugar, x.noche, x.personas.sort().join('')]);
  assert.deepEqual(junta(t('a', '26', 'D'), t('b', '26', 'D')), [['parqueadero', false, 'ab']]);
  assert.deepEqual(junta(t('a', '26', 'N'), t('b', '26', 'C1')), [['parqueadero', true, 'ab']]);
  assert.deepEqual(junta(t('a', '26', 'D'), dc('b', 'parqueadero')), [['parqueadero', false, 'ab']]);
  assert.deepEqual(junta(t('a', '26', 'C2'), t('b', '26', 'C2')), [['bomba', true, 'ab']]);
  assert.deepEqual(junta(dc('a', 'bomba'), dc('b', 'bomba')), [['bomba', false, 'ab']]);
  assert.deepEqual(junta(t('a', '26', 'D'), t('b', '26', 'M')), [['parqueadero', false, 'ab']]); // de otra duración, pero se cruzan
  assert.deepEqual(junta(t('a', '26', 'D'), dc('b', 'bomba'), t('c', '26', 'N'), t('d', '26', 'C2'), t('e', '25', 'N')), []); // el día completo
  assert.deepEqual(junta(t('a', '26', 'D'), t('b', '26', 'D', { falto: true })), []);
  assert.deepEqual(T.sobran([t('a', '10', 'N'), t('b', '10', 'C1')], '2026-12-10'), []); // antes sí iban juntos
});
