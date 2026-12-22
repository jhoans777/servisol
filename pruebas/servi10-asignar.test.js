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

const correr = ({ dias, fijas = {}, ayer = {}, racha = {}, festivos = [], vuelta = 0, personas = P, domingosAntes = () => [] }) => A.asignar({
  dias, personas, turnos: TURNOS, noc: (t) => NOC[t.id], vuelta, domingosAntes,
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
  return A.cobertura(segs, dow(f) === 0);
};

test('quincena de 15 días, 6 bomberos: 105 h y 2 descansos cada uno, cobertura completa', () => {
  const dias = rango('2026-12-01', 15), r = correr({ dias, festivos: ['2026-12-08'] });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.h, 105); assert.equal(x.des, 2); assert.equal(x.t7, 1); });
  dias.forEach((f) => {
    const act = P.filter((p) => porId[r.plan[p.id + '|' + f]]).length;
    assert.equal(act >= (dow(f) === 0 ? 4 : 5), true, f);
    assert.deepEqual(huecosDia(r, f), [], f);
    assert.equal(P.filter((p) => r.plan[p.id + '|' + f] === 't1').length, 1, 'un solo turno 1');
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
  dias.forEach((f) => assert(P.filter((p) => porId[r.plan[p.id + '|' + f]]).length >= (dow(f) === 0 ? 3 : 4), f));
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
test('enero 2027 (4 domingos y festivos): 105 h, 2 descansos y nadie más de 7 días seguidos', () => {
  const dias = rango('2027-01-01', 15), r = correr({ dias, festivos: ['2027-01-01', '2027-01-11'], vuelta: 2027 * 24 });
  const res = revisar(r, dias);
  Object.values(res).forEach((x) => { assert.equal(x.h, 105); assert.equal(x.des, 2); assert.equal(x.t7, 1); });
  P.forEach((p) => assert(maxRacha(r, dias, p.id) <= 7, p.id + ' ' + maxRacha(r, dias, p.id)));
  dias.forEach((f) => assert.deepEqual(huecosDia(r, f), [], f));
});
test('quien viene de muchos días seguidos descansa pronto', () => {
  const dias = rango('2027-01-16', 16), racha = { a: 6, b: 5, c: 4, d: 3, e: 2, f: 1 };
  const r = correr({ dias, racha });
  // Entre más cansado llega, antes descansa: nadie pasa de 8 días seguidos antes de su primer descanso
  P.forEach(({ id }) => { const i = dias.findIndex((f) => r.plan[id + '|' + f] === 'DES'); assert(i >= 0 && racha[id] + i <= 8, id + ' ' + (racha[id] + i)); });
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
for (const nov of ['', 'VAC', 'PER', 'INC', 'NR']) test('15 días con ' + (nov ? 'cinco disponibles, ' + nov : 'seis disponibles') + ', todos los inicios de semana', () => {
  for (let i = 0; i < 7; i++) {
    const dias = rango(sumar('2026-12-01', i), 15);
    const fijas = nov ? Object.fromEntries(dias.map(f => ['f|' + f, nov])) : {};
    const r = correr({ dias, fijas, vuelta: i, ayer: { a: porId.t8.tramos, b: porId.t2.tramos } });
    assert(!r.error, r.error);
    assert.deepEqual(r.sinDes, [], 'Sin descansos pendientes: ' + nov);
    const res = revisar(r, dias, P, fijas), activos = P.slice(0, nov ? 5 : 6);
    let ochos = 0;
    for (const {id} of activos) {
      const fila = dias.map(f => r.plan[id + '|' + f]), o = fila.filter(v => v === 't8').length;
      ochos += o;
      assert.equal(res[id].des, 2);
      assert(res[id].h >= 104 && res[id].h <= 108, id + ' ' + res[id].h);
      assert(o <= (nov ? 2 : 0), 'turnos 8 por persona: ' + o);
      assert(!(o && res[id].t7), 'nadie junta turno 8 y turno 7');
      assert(maxRacha(r, dias, id) <= 8, id + ' ' + maxRacha(r, dias, id));
      if (id === 'a' || id === 'b') assert(!['t1','t6','t7'].includes(fila[0]));
    }
    assert(ochos <= 8, 'antes eran 10 turnos 8: ' + ochos);
    for (const f of dias) {
      if (nov) assert.equal(r.plan['f|' + f], undefined);
      const ts = activos.map(p => porId[r.plan[p.id + '|' + f]]).filter(Boolean), dom = dow(f) === 0;
      assert.equal(ts.filter(t => t.id === 't8').length, Number(ts.length === 4 && !dom), f);
      assert.deepEqual(huecosDia(r,f), []);
      for (let h = 4; h < 22; h++) {
        const n = ts.filter(t => t.tramos.some(x => parseInt(x.desde) <= h && h < parseInt(x.hasta))).length;
        assert(n >= (h < 6 || dom ? 1 : 2) && n <= 3);
      }
    }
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
test('no confunde el antiguo 8 Día con el de contingencia', () => {
  const antiguo = {id:'dia',codigo:'8',tramos:tr(['07:00','16:00'])};
  assert.equal(A.reconocer([antiguo]).T[8], null);
});
test('si la racha no se puede evitar, deja la más corta en vez de no asignar', () => {
  const dias = rango('2026-12-01', 15), r = correr({ dias, racha: { a: 6 } });
  assert(!r.error); assert(maxRacha(r, dias, 'a', {}, 6) <= 8);
});
test('color según la hora: temprano cálido, tarde azul y cada vez más oscuro', () => {
  const k = (id) => A.colorHora(porId[id].tramos), rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  ['t1', 't6', 't7', 't3'].forEach((id) => { const [r, , b] = rgb(k(id).c); assert(r > b + 100, id); });
  const luz = ['t5', 't8', 't2'].map((id) => { const [r, g, b] = rgb(k(id).c); assert(b > r, id); return r + g + b; });
  assert(luz[0] > luz[1] && luz[1] > luz[2]);
  assert.equal(new Set(TURNOS.map((t) => k(t.id).c)).size, TURNOS.length);
  const lin = (c) => rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  TURNOS.forEach((t) => { const { c, tx } = k(t.id), [a, b] = [lin(c), lin(tx)].sort((x, y) => y - x); assert((a + 0.05) / (b + 0.05) >= 4.5, t.id + ' legible'); });
});
