const test = require('node:test'), assert = require('node:assert');
const A = require('../js/servi10/asignar.js');

const tr = (...p) => p.map(([desde, hasta]) => ({ desde, hasta }));
const TURNOS = [
  { id: 't1', codigo: '1', tramos: tr(['04:00', '12:00']) },
  { id: 't2', codigo: '2', tramos: tr(['14:00', '22:00']) },
  { id: 't3', codigo: '3', tramos: tr(['06:00', '14:00']) },
  { id: 't4', codigo: '4', tramos: tr(['10:00', '14:00'], ['16:00', '20:00']) },
  { id: 't5', codigo: '5', tramos: tr(['12:00', '20:00']) },
  { id: 't6', codigo: '6', tramos: tr(['05:00', '13:00']) },
  { id: 't8', codigo: '8', tramos: tr(['12:00', '22:00']) },
  { id: 't7', codigo: '7', tramos: tr(['05:00', '14:00']) },
];
const NOC = { t1: 2, t2: 3, t3: 0, t4: 1, t5: 1, t6: 1, t7: 1, t8: 3 };
const porId = Object.fromEntries(TURNOS.map((t) => [t.id, t]));
const sumar = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const rango = (a, n) => Array.from({ length: n }, (_, i) => sumar(a, i));
const dow = (f) => new Date(f + 'T00:00:00Z').getUTCDay();
const P = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));

const correr = ({ dias, fijas = {}, ayer = {}, racha = {}, festivos = [], vuelta = 0, personas = P, domingosAntes = () => [], turnos = TURNOS, fijo = {} }) => A.asignar({
  dias, personas, turnos, fijo: (id) => fijo[id] || null, noc: (t) => NOC[t.id], vuelta, domingosAntes,
  libre: (id, f) => !fijas[id + '|' + f],
  desYa: (id) => dias.filter((f) => fijas[id + '|' + f] === 'DES').length,
  ayer: (id) => ayer[id] || null, racha: (id) => racha[id] || 0,
  domingo: (f) => dow(f) === 0, domFest: (f) => dow(f) === 0 || festivos.includes(f),
});

const revisar = (r, dias, personas = P, fijas = {}) => {
  const res = {};
  personas.forEach((p) => { res[p.id] = { h: 0, noc: 0, des: 0, t7: 0 }; });
  dias.forEach((f, i) => {
    personas.forEach((p) => {
      const v = fijas[p.id + '|' + f] || r.plan[p.id + '|' + f];
      if (v === 'DES') res[p.id].des++;
      const t = porId[v]; if (!t) return;
      if (t.id === 't7') res[p.id].t7++;
      res[p.id].h += t.tramos.reduce((h,x) => h + parseInt(x.hasta) - parseInt(x.desde), 0);
      res[p.id].noc += NOC[t.id];
      if (i) { const ay = porId[r.plan[p.id + '|' + dias[i - 1]]]; if (ay) assert(A.descansoEntre(ay.tramos, t.tramos) >= 480, `${p.id} ${f} doblete`); }
    });
  });
  return res;
};
const huecosDia = (r, f, personas = P) => {
  const segs = [];
  personas.forEach((p) => { const t = porId[r.plan[p.id + '|' + f]]; if (t) t.tramos.forEach((x) => { const a = Number(x.desde.slice(0, 2)) * 60, z = Number(x.hasta.slice(0, 2)) * 60; segs.push([a, z]); }); });
  return A.cobertura(segs);
};

test('quincena de 15 días, 6 bomberos: 105 h y 2 descansos cada uno, cobertura completa', () => {
  const dias = rango('2026-12-01', 15), r = correr({ dias, festivos: ['2026-12-08'] });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.h, 105); assert.equal(x.des, 2); assert.equal(x.t7, 1); });
  dias.forEach((f) => {
    const act = P.filter((p) => porId[r.plan[p.id + '|' + f]]).length;
    assert.equal(act >= (dow(f) === 0 || f === '2026-12-08' ? 4 : 5), true, f);
    assert.deepEqual(huecosDia(r, f), [], f);
  });
  // Los dos domingos descansan dos, y no son los mismos
  const [d1, d2] = ['2026-12-06', '2026-12-13'].map((f) => P.filter((p) => r.plan[p.id + '|' + f] === 'DES').map((p) => p.id));
  assert.equal(d1.length, 2); assert.equal(d2.length, 2);
  assert(!d1.some((id) => d2.includes(id)), 'se rotan');
  P.forEach((p) => assert(maxRacha(r, dias, p.id) <= 7, p.id));
  const nocs = Object.values(res).map((x) => x.noc);
  assert(Math.max(...nocs) - Math.min(...nocs) <= 3, 'nocturnas parejas: ' + nocs);
});

test('es determinista', () => {
  const dias = rango('2026-12-16', 15);
  assert.deepEqual(correr({ dias }).plan, correr({ dias }).plan);
});

test('quincena de 16 días: 3 descansos y nadie pasa de 105 h', () => {
  const dias = rango('2026-12-16', 16), r = correr({ dias });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.des, 3); assert.equal(x.h, 105); });
});

test('respeta novedades y descansos ya pintados', () => {
  const dias = rango('2026-12-01', 15);
  const fijas = { 'a|2026-12-02': 'VAC', 'a|2026-12-03': 'VAC', 'b|2026-12-05': 'DES', 'c|2026-12-10': 'INC' };
  const r = correr({ dias, fijas });
  Object.keys(fijas).forEach((key) => assert.equal(r.plan[key], undefined, key));
  const res = revisar(r, dias, P, fijas);
  Object.values(res).forEach((x) => assert.equal(x.des, 2));
  assert.equal(r.sinDes.length, 0);
});

test('anti-doblete con el día anterior a la quincena', () => {
  const dias = rango('2026-12-16', 15);
  const ayer = { b: porId.t2.tramos, c: porId.t2.tramos, a: porId.t1.tramos };
  const r = correr({ dias, ayer });
  ['b', 'c'].forEach((id) => assert(!['t1', 't6'].includes(r.plan[id + '|2026-12-16']), id));
  revisar(r, dias);
});

test('con alguien en vacaciones toda la quincena, los otros cinco tienen 3 descansos y 105 h', () => {
  const dias = rango('2026-12-01', 15), fijas = {};
  dias.forEach((f) => { fijas['f|' + f] = 'VAC'; });
  const r = correr({ dias, fijas });
  const res = revisar(r, dias, P, fijas);
  ['a', 'b', 'c', 'd', 'e'].forEach((id) => { assert.equal(res[id].des, 3, id); assert.equal(res[id].h, 105, id); });
  dias.forEach((f) => assert(P.filter((p) => porId[r.plan[p.id + '|' + f]]).length >= (dow(f) === 0 ? 3 : 4), f));
});

test('cobertura: avisa franjas exactas', () => {
  assert.deepEqual(A.cobertura([[360, 720], [360, 1320], [720, 1320]]).map((x) => [x.a, x.z, x.hay]), [[240, 360, 0]]);
  const r = A.cobertura([[240, 720], [360, 720], [840, 1320], [840, 1320]]);
  assert.deepEqual(r.map((x) => [x.a, x.z, x.hay]), [[720, 840, 0]]);
  assert.deepEqual(A.cobertura([[240, 720], [360, 840], [840, 1320]]), [], 'uno solo no es un error');
  assert.deepEqual(A.cobertura([[240, 1320], [240, 1320], [240, 1320], [600, 660]]).map((x) => [x.a, x.z, x.hay]), [[600, 660, 4]]);
});

// Incluir la racha del último día igual que el panel.
const maxRacha = (r, dias, id, fijas = {}, previa = 0) => {
  let run = previa, max = 0;
  dias.forEach((f) => { const v = fijas[id + '|' + f] || r.plan[id + '|' + f]; if (porId[v]) run++; else { max = Math.max(max, run); run = 0; } });
  return Math.max(max, run);
};
test('enero 2027 (4 domingos y festivos): 105 h, 2 descansos, dos personas libres en cada uno y nadie más de 8 días seguidos', () => {
  const dias = rango('2027-01-01', 15), r = correr({ dias, festivos: ['2027-01-01', '2027-01-11'], vuelta: 2027 * 24 });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.h, 105); assert.equal(x.des, 2); assert.equal(x.t7, 1); });
  P.forEach((p) => assert(maxRacha(r, dias, p.id) <= 8, p.id + ' ' + maxRacha(r, dias, p.id)));
  for (const cuantos of [5, 6]) for (const fijo of [{}, { b: 't3' }]) {
    const personas = P.slice(0, cuantos), x = correr({ dias, personas, fijo, festivos: ['2027-01-01', '2027-01-11'], vuelta: 2027 * 24 });
    ['2027-01-01', '2027-01-03', '2027-01-10', '2027-01-11'].forEach((f) => assert.equal(personas.filter((p) => x.plan[p.id + '|' + f] === 'DES').length, 2, f));
  }
  dias.forEach((f) => assert.deepEqual(huecosDia(r, f), [], f));
});
test('quien viene de muchos días seguidos descansa pronto', () => {
  const dias = rango('2027-01-16', 16), racha = { a: 6, b: 5, c: 4, d: 3, e: 2, f: 1 };
  const r = correr({ dias, racha });
  // Entre más cansado llega, antes descansa: nadie pasa de 8 días seguidos antes de su primer descanso
  P.forEach(({ id }) => { const i = dias.findIndex((f) => r.plan[id + '|' + f] === 'DES'); assert(i >= 0 && racha[id] + i <= 8, id + ' ' + (racha[id] + i)); });
});

test('trabaja con los turnos que haya: quitando o agregando, nunca se niega', () => {
  const con = (...ids) => TURNOS.filter((t) => ids.includes(t.id));
  const nuevo = { id: 't9', tramos: tr(['04:00', '10:00'], ['16:00', '20:00']) };
  porId.t9 = nuevo; NOC.t9 = 3;
  const dias = rango('2027-01-01', 15);
  const casos = [['sin el 8', con('t1', 't2', 't3', 't4', 't5', 't6', 't7')], ['sin el 8 y con el 9', [...con('t1', 't2', 't3', 't4', 't5', 't6', 't7'), nuevo]],
    ['solo tres', con('t1', 't2', 't3')], ['solo dos', con('t3', 't2')], ['uno', con('t3')]];
  for (const cuantos of [3, 5, 7]) for (const [nombre, turnos] of casos) {
    const personas = [...P, { id: 'g' }].slice(0, cuantos), r = correr({ dias, personas, turnos });
    assert(!r.error, nombre);
    const ids = new Set(turnos.map((t) => t.id));
    personas.forEach((p) => {
      const v = dias.map((f) => r.plan[p.id + '|' + f]);
      assert(v.every((x) => x === 'DES' || ids.has(x)), nombre + ': solo turnos existentes');
      assert.equal(v.filter((x) => x === 'DES').length, 2, nombre);
    });
    Object.values(revisar(r, dias, personas)).forEach((x) => assert(x.h >= 104 && x.h <= 110, `${nombre} ${cuantos}: ${x.h} h`));
    if (cuantos === 5 && ids.has('t1') && ids.has('t2')) dias.forEach((f) => assert.deepEqual(huecosDia(r, f, personas), [], `${nombre} ${f}`));
  }
});
test('turno fijo: siempre el suyo, con sus descansos, y los demás se acomodan', () => {
  const dias = rango('2027-01-01', 15), personas = P.slice(0, 5), turnos = TURNOS.filter((t) => t.id !== 't8');
  const r = correr({ dias, personas, turnos, fijo: { b: 't3' } });
  const v = dias.map((f) => r.plan['b|' + f]);
  assert.equal(v.filter((x) => x === 'DES').length, 2);
  // Un solo día hace el 7 (contiene al 3 y tiene una hora más) para llegar a 105
  assert(v.every((x) => ['DES', 't3', 't7'].includes(x)), v.join()); assert.equal(v.filter((x) => x === 't7').length, 1);
  dias.forEach((f) => assert.deepEqual(huecosDia(r, f, personas), [], f));
  Object.values(revisar(r, dias, personas)).forEach((x) => { assert(x.h >= 104 && x.h <= 105, x.h); assert.equal(x.des, 2); });
  // Si el turno fijo ya no se usa, esa persona vuelve a rotar
  const s = correr({ dias, personas, turnos, fijo: { b: 't8' } });
  assert(new Set(dias.map((f) => s.plan['b|' + f])).size > 2);
});
test('con turnos de 9 h y uno corto, nadie queda solo entre semana aunque haya una persona fija', () => {
  const nuevos = [['n1', '13:00', '22:00'], ['n2', '04:00', '13:00'], ['n3', '16:00', '22:00']].map(([id, a, b]) => ({ id, tramos: tr([a, b]) }));
  nuevos.forEach((t, i) => { porId[t.id] = t; NOC[t.id] = [3, 2, 3][i]; });
  const dias = rango('2027-01-01', 15), personas = P.slice(0, 5), turnos = [...TURNOS.filter((t) => t.id !== 't8'), ...nuevos];
  for (let vuelta = 0; vuelta < 4; vuelta++) for (const fijo of [{}, { b: 't3' }]) {
    const r = correr({ dias, personas, turnos, fijo, vuelta });
    Object.entries(revisar(r, dias, personas)).forEach(([id, x]) => { assert.equal(x.h, 105); assert.equal(x.des, fijo[id] ? 2 : 3); });
    let solo = 0;
    dias.filter((f) => dow(f)).forEach((f) => { for (let h = 6; h < 22; h++) solo += personas.filter((p) => porId[r.plan[p.id + '|' + f]]?.tramos.some((x) => parseInt(x.desde) <= h && h < parseInt(x.hasta))).length === 1; });
    assert(solo <= 2, 'horas con uno solo: ' + solo);
    // Domingo: descansan dos y aun así no queda ninguna hora sin nadie
    dias.filter((f) => !dow(f)).forEach((f) => {
      assert.equal(personas.filter((p) => r.plan[p.id + '|' + f] === 'DES').length, 2, f);
      assert.deepEqual(huecosDia(r, f, personas), [], f);
    });
  }
});
test('fijo en un turno de 9 h: queda en 105, con algunos días de 8 h que empiezan igual', () => {
  const nuevos = [['n1', '13:00', '22:00'], ['n2', '04:00', '13:00']].map(([id, a, b]) => ({ id, tramos: tr([a, b]) }));
  nuevos.forEach((t, i) => { porId[t.id] = t; NOC[t.id] = [3, 2][i]; });
  for (const cuantos of [5, 6]) for (const [ini, n] of [['2027-01-01', 15], ['2027-01-16', 16]]) {
    const dias = rango(ini, n), personas = P.slice(0, cuantos), r = correr({ dias, personas, turnos: [...TURNOS.filter((t) => t.id !== 't8'), ...nuevos], fijo: { b: 'n2' } });
    const v = dias.map((f) => r.plan['b|' + f]), veces = (x) => v.filter((y) => y === x).length;
    assert.deepEqual([veces('n2'), veces('t1'), veces('DES')], [9, 3, n - 12], v.join());
    Object.values(revisar(r, dias, personas)).forEach((x) => assert(x.h >= 104 && x.h <= 105, String(x.h)));
  }
});
test('no usa turnos de más de 10 horas', () => {
  const largo = { id: 'tx', tramos: tr(['04:00', '16:00']) }, dias = rango('2027-01-01', 15);
  assert(!Object.values(correr({ dias, turnos: [...TURNOS, largo] }).plan).includes('tx'));
  assert.deepEqual([13, 15, 16].map(A.descansosMeta), [[2, 2], [2, 3], [3, 4]]);
});
test('no usa turnos inactivos ni eliminados, y avisa si no queda ninguno', () => {
  const dias = rango('2027-01-01', 15), turnos = TURNOS.map((t) => (t.id === 't8' ? { ...t, eliminado: true } : t.id === 't5' ? { ...t, activo: false } : t));
  const v = Object.values(correr({ dias, turnos }).plan);
  assert(!v.includes('t8') && !v.includes('t5'));
  assert.equal(correr({ dias, turnos: TURNOS.map((t) => ({ ...t, activo: false })) }).error, 'SIN_TURNOS');
});

// Validar la cobertura efectiva en cada hora, además de los avisos del módulo.
for (const nov of ['', 'VAC', 'PER', 'INC', 'NR']) test('15 días con ' + (nov ? 'cinco disponibles, ' + nov : 'seis disponibles') + ', todos los inicios de semana', () => {
  for (let i = 0; i < 7; i++) {
    const dias = rango(sumar('2026-12-01', i), 15);
    const fijas = nov ? Object.fromEntries(dias.map(f => ['f|' + f, nov])) : {};
    const r = correr({ dias, fijas, vuelta: i, ayer: { a: porId.t8.tramos, b: porId.t2.tramos } });
    assert(!r.error, r.error);
    assert.deepEqual(r.sinDes, [], 'Sin descansos pendientes: ' + nov);
    const res = revisar(r, dias, P, fijas), activos = P.slice(0, nov ? 5 : 6);
    for (const {id} of activos) {
      const fila = dias.map(f => r.plan[id + '|' + f]);
      assert.equal(res[id].des, nov ? 3 : 2);
      assert(res[id].h >= 104 && res[id].h <= 105, id + ' ' + res[id].h);
      assert(maxRacha(r, dias, id) <= 8, id + ' ' + maxRacha(r, dias, id));
      if (id === 'a' || id === 'b') assert(!['t1','t6','t7'].includes(fila[0]));
    }
    let solo = 0;
    for (const f of dias) {
      if (nov) assert.equal(r.plan['f|' + f], undefined);
      const ts = activos.map(p => porId[r.plan[p.id + '|' + f]]).filter(Boolean);
      assert.deepEqual(huecosDia(r,f), []);
      for (let h = 6; h < 22; h++) if (dow(f) && ts.filter(t => t.tramos.some(x => parseInt(x.desde) <= h && h < parseInt(x.hasta))).length === 1) solo++;
    }
    assert(solo <= (nov ? 24 : 2), 'horas con uno solo entre semana: ' + solo);
  }
});
// Un trimestre seguido, cada quincena con lo que dejó la anterior
for (const cuantos of [5, 6]) test(`domingos rotados quincena tras quincena con ${cuantos} bomberos`, () => {
  const personas = P.slice(0, cuantos), todo = {}, hechos = Object.fromEntries(personas.map((p) => [p.id, 0]));
  const des = (id, f) => todo[id + '|' + f] === 'DES';
  let vuelta = 2027 * 24, domingos = 0, conDescanso = 0;
  [['2027-01-01', 15], ['2027-01-16', 16], ['2027-02-01', 15], ['2027-02-16', 13], ['2027-03-01', 15], ['2027-03-16', 16]].forEach(([a, n]) => {
    const dias = rango(a, n), ant = sumar(a, -1), racha = {}, ayer = {};
    personas.forEach(({ id }) => {
      racha[id] = 0; for (let f = ant; racha[id] < 7 && todo[id + '|' + f] && !des(id, f); f = sumar(f, -1)) racha[id]++;
      ayer[id] = porId[todo[id + '|' + ant]]?.tramos;
    });
    const r = correr({ dias, personas, racha, ayer, vuelta: vuelta++, domingosAntes: (id) => rango(sumar(a, -35), 35).filter((f) => dow(f) === 0 && des(id, f)) });
    assert(!r.error, a + ' ' + r.error);
    Object.assign(todo, r.plan);
    dias.filter((f) => dow(f) === 0).forEach((f) => {
      const quienes = personas.filter((p) => des(p.id, f));
      domingos++; conDescanso += quienes.length > 0;
      assert(quienes.length <= 2, f);
      quienes.forEach(({ id }) => { hechos[id]++; assert(!des(id, sumar(f, -7)), id + ' descansa dos domingos seguidos: ' + f); });
    });
  });
  assert(conDescanso >= domingos - 1, `${conDescanso} de ${domingos} domingos con descanso`);
  const v = Object.values(hechos); assert(Math.min(...v) >= 2 && Math.max(...v) - Math.min(...v) <= 3, 'parejo: ' + v);
});
test('si la racha no se puede evitar, deja la más corta en vez de no asignar', () => {
  const dias = rango('2026-12-01', 15), r = correr({ dias, racha: { a: 6 } });
  assert(!r.error); assert(maxRacha(r, dias, 'a', {}, 6) <= 8);
});
const NOVEDADES = ['#e7e5e4', '#16a34a', '#be185d', '#525252', '#7e22ce']; // DES, VAC, INC, NR y PER en app.js
test('colores: temprano cálidos, tarde fríos, legibles y bien distintos entre sí y de las novedades', () => {
  const todos = [...TURNOS, ...[['x9', '13:00', '22:00'], ['x10', '04:00', '13:00'], ['x11', '16:00', '22:00']].map(([id, a, b]) => ({ id, tramos: tr([a, b]) }))];
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const lin = (c) => rgb(c).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const luz = (c) => lin(c).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const lab = (c) => {
    const [r, g, b] = lin(c), f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(luz(c)), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const dist = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
  for (const ls of [todos, TURNOS, todos.filter((t) => t.id !== 't8')]) {
    const k = A.colores(ls);
    ls.forEach((t) => {
      const [r, , b] = rgb(k[t.id].c), temprano = parseInt(t.tramos[0].desde) < 12;
      assert(temprano ? r > b : b > r, t.id);
      const [x, y] = [luz(k[t.id].c), luz(k[t.id].tx)].sort((p, q) => q - p);
      assert((x + 0.05) / (y + 0.05) >= 4.5, t.id + ' legible');
      ls.forEach((o) => { if (o.id > t.id) assert(dist(k[t.id].c, k[o.id].c) >= 28, `${t.id} y ${o.id}: ${dist(k[t.id].c, k[o.id].c).toFixed(0)}`); });
      NOVEDADES.forEach((n) => assert(dist(k[t.id].c, n) >= 20, `${t.id} y ${n}: ${dist(k[t.id].c, n).toFixed(0)}`));
    });
  }
  // Con más turnos que colores siguen siendo todos distintos
  const muchos = Array.from({ length: 12 }, (_, i) => ({ id: 'm' + i, tramos: tr([`04:${10 + i}`, '12:00']) }));
  assert.equal(new Set(Object.values(A.colores(muchos)).map((x) => x.c)).size, 12);
});
