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

const correr = ({ dias, fijas = {}, ayer = {}, racha = {}, festivos = [], vuelta = 0, personas = P }) => A.asignar({
  dias, personas, turnos: TURNOS, noc: (t) => NOC[t.id], vuelta,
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
      if (t.id === 't4') assert.equal(dow(f), 0, 'partido solo domingo');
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
    assert(act >= 5, f);
    assert.deepEqual(huecosDia(r, f), [], f);
    assert.equal(P.filter((p) => r.plan[p.id + '|' + f] === 't1').length, 1, 'un solo turno 1');
  });
  // Con 13 jornadas y rachas de hasta seis, los DES caen en los días 2–7 y 9–14.
  const desDomFest = ['2026-12-06', '2026-12-08', '2026-12-13'].reduce((t, f) => t + P.filter((p) => r.plan[p.id + '|' + f] === 'DES').length, 0);
  assert(desDomFest === 2, 'descansos en domingo o festivo: ' + desDomFest);
  P.forEach((p) => assert(maxRacha(r, dias, p.id) <= 6, p.id));
  const nocs = Object.values(res).map((x) => x.noc);
  assert(Math.max(...nocs) - Math.min(...nocs) <= 3, 'nocturnas parejas: ' + nocs);
});

test('es determinista', () => {
  const dias = rango('2026-12-16', 15);
  assert.deepEqual(correr({ dias }).plan, correr({ dias }).plan);
});

test('quincena de 16 días: el 31 trabajan todos y nadie pasa de 2 descansos', () => {
  const dias = rango('2026-12-16', 16), r = correr({ dias });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.des, 2); assert.equal(x.h, 113); assert.equal(x.t7, 1); });
  assert(P.every((p) => r.plan[p.id + '|2026-12-31'] !== 'DES'));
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

test('con alguien en vacaciones toda la quincena, los demás igual tienen sus 2 descansos', () => {
  const dias = rango('2026-12-01', 15), fijas = {};
  dias.forEach((f) => { fijas['f|' + f] = 'VAC'; });
  const r = correr({ dias, fijas });
  const res = revisar(r, dias, P, fijas);
  ['a', 'b', 'c', 'd', 'e'].forEach((id) => assert.equal(res[id].des, 2, id));
  dias.forEach((f) => assert(P.filter((p) => porId[r.plan[p.id + '|' + f]]).length >= 4, f));
});

test('cobertura: avisa franjas exactas', () => {
  assert.deepEqual(A.cobertura([[360, 720], [360, 1320], [720, 1320]]).map((x) => [x.a, x.z, x.hay]), [[240, 360, 0]]);
  const r = A.cobertura([[240, 720], [360, 720], [840, 1320], [840, 1320]]);
  assert.deepEqual(r.map((x) => [x.a, x.z, x.hay]), [[720, 840, 0]]);
  const s = A.cobertura([[240, 720], [360, 840], [840, 1320]]);
  assert.deepEqual(s.map((x) => [x.a, x.z, x.hay]), [[720, 1320, 1]]);
});

// Incluir la racha del último día igual que el panel.
const maxRacha = (r, dias, id, fijas = {}, previa = 0) => {
  let run = previa, max = 0;
  dias.forEach((f) => { const v = fijas[id + '|' + f] || r.plan[id + '|' + f]; if (porId[v]) run++; else { max = Math.max(max, run); run = 0; } });
  return Math.max(max, run);
};
test('enero 2027 (4 domingos y festivos): nadie trabaja 7 días seguidos', () => {
  const dias = rango('2027-01-01', 15), r = correr({ dias, festivos: ['2027-01-01', '2027-01-11'], vuelta: 2027 * 24 });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.h, 105); assert.equal(x.des, 2); assert.equal(x.t7, 1); });
  P.forEach((p) => assert(maxRacha(r, dias, p.id) <= 6, p.id + ' ' + maxRacha(r, dias, p.id)));
  dias.forEach((f) => assert.deepEqual(huecosDia(r, f), [], f));
});
test('quien viene de muchos días seguidos descansa pronto', () => {
  const dias = rango('2027-01-16', 16), racha = { a: 6, b: 5, c: 4, d: 3, e: 2, f: 1 };
  const r = correr({ dias, racha });
  // El día 16 extra no permite limitar la racha final con solo dos descansos.
  P.forEach(({id}, i) => assert.equal(r.plan[id + '|' + dias[i]], 'DES'));
  assert.equal(r.plan['a|2027-01-16'], 'DES');
});

test('turno 7: uno por bombero, en días distintos, en lugar de un turno 3 y nunca después de un turno 2', () => {
  [['2026-12-01', 15, ['2026-12-08']], ['2027-01-01', 15, ['2027-01-01', '2027-01-11']], ['2027-01-16', 16, []], ['2027-02-01', 15, []]].forEach(([a, n, festivos]) => {
    const dias = rango(a, n), r = correr({ dias, festivos });
    const t7 = dias.flatMap((f) => P.filter((p) => r.plan[p.id + '|' + f] === 't7').map((p) => [p.id, f]));
    assert.equal(t7.length, 6, a);
    assert.deepEqual([...new Set(t7.map(([id]) => id))].sort(), ['a', 'b', 'c', 'd', 'e', 'f'], a);
    assert.equal(new Set(t7.map(([, f]) => f)).size, 6, a + ': un turno 7 por día');
    t7.forEach(([id, f]) => {
      assert.notEqual(r.plan[id + '|' + sumar(f, -1)], 't2', id + ' ' + f);
      assert(!P.some((p) => r.plan[p.id + '|' + f] === 't3'), f + ': el 7 reemplaza al 3 de ese día');
      assert.deepEqual(huecosDia(r, f), [], f);
    });
    assert.equal(r.sinT7.length, 0);
  });
});
test('sin el turno 7 creado, avisa', () => {
  const r = A.asignar({ dias: rango('2027-01-01', 15), personas: P, turnos: TURNOS.filter((t) => t.id !== 't7'), noc: () => 0, libre: () => true, desYa: () => 0, ayer: () => null, racha: () => 0, domingo: () => false, domFest: () => false });
  assert.equal(r.error, 'FALTAN_TURNOS'); assert.deepEqual(r.faltan, ['5 a. m. a 2 p. m.']);
});

// Validar la cobertura efectiva en cada hora, además de los avisos del módulo.
test('15 días con seis o cinco disponibles, todos los inicios de semana y novedades', () => {
  for (let i = 0; i < 7; i++) for (const nov of ['', 'VAC', 'PER', 'INC', 'NR']) {
    const dias = rango(sumar('2026-12-01', i), 15);
    const fijas = nov ? Object.fromEntries(dias.map(f => ['f|' + f, nov])) : {};
    const r = correr({ dias, fijas, vuelta: i, ayer: { a: porId.t8.tramos, b: porId.t2.tramos } });
    assert(!r.error, r.error);
    assert.deepEqual(r.sinDes, [], 'Sin descansos pendientes: ' + nov);
    assert.deepEqual(r.sinT7, [], 'Sin turnos largos pendientes: ' + nov);
    const res = revisar(r, dias, P, fijas);
    const activos = P.slice(0, nov ? 5 : 6);
    for (const {id} of activos) {
      const fila = dias.map(f => r.plan[id + '|' + f]);
      assert.equal(res[id].h, nov ? 109 : 105);
      assert.equal(res[id].des, 2);
      assert.equal(res[id].t7, 1);
      assert.equal(fila.filter(v => v === 't8').length, nov ? 2 : 0);
      assert(maxRacha(r, dias, id) <= 6);
      if (id === 'a' || id === 'b') assert(!['t1','t6','t7'].includes(fila[0]));
    }
    let cuatro = 0;
    for (const f of dias) {
      if (nov) assert.equal(r.plan['f|' + f], undefined);
      const ts = activos.map(p => porId[r.plan[p.id + '|' + f]]).filter(Boolean);
      assert.equal(ts.filter(t => t.id === 't8').length, Number(ts.length === 4));
      if (ts.length === 4) cuatro++;
      assert.deepEqual(huecosDia(r,f), []);
      for (let h = 4; h < 22; h++) {
        const n = ts.filter(t => t.tramos.some(x => parseInt(x.desde) <= h && h < parseInt(x.hasta))).length;
        assert(n >= (h < 6 ? 1 : 2) && n <= 3);
      }
    }
    assert.equal(cuatro, nov ? 10 : 0);
  }
});
test('no confunde el antiguo 8 Día con el de contingencia', () => {
  const antiguo = {id:'dia',codigo:'8',tramos:tr(['07:00','16:00'])};
  assert.equal(A.reconocer([antiguo]).T[8], null);
});
test('no guarda una racha imposible con dos descansos en 15 días', () => {
  assert.equal(correr({dias:rango('2026-12-01',15),racha:{a:6}}).error,'RACHA');
});
