/* Servisol Group · Parqueadero: reparto automático de la semana o de la quincena.
   Solo propone; quien guarda es el gerente o el administrador (app.js). Reglas:
   - Llena únicamente lo que está sin cubrir. No cambia lo que ya está puesto.
   - No pone a quien ese día ya tiene algo (turno, libre, permiso, vacaciones o incapacidad).
   - Entre un turno y otro de la misma persona pasan al menos 12 horas.
   - Todos descansan los días pedidos (libres). En la quincena, además, nadie pasa de 6 turnos de lunes a domingo ni de 6 días seguidos.
   - Todos quedan con las mismas horas: lo que una semana no se puede partir exacto se compensa en las siguientes del mismo mes.
     Los días de vacaciones, permiso o incapacidad no se recuperan.
   - Todos rotan: se reparten parejo el día, la noche, cada puesto de celador y los domingos, contando lo que hicieron antes.
   - Quien tiene turno fijo hace el suyo (trabaja más) y no entra en ese reparto ni rota. */
(() => {
  'use strict';
  const DESCANSO = 720; // minutos entre turnos
  const NOCHE_CELADOR = ['18:00', '06:00'];
  const PUESTOS = ['parqueadero', 'bomba']; // los dos celadores obligatorios de cada noche
  const puestoDe = (a) => a.puesto || 'parqueadero';
  const enMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const numDia = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
  // Desde y hasta, en minutos seguidos: así la noche que pasa al otro día se compara bien
  const rango = (x, dia) => { const b = numDia(dia) * 1440, i = enMin(x.inicia), f = enMin(x.termina); return [b + i, b + (f > i ? f : f + 1440)]; };
  const deNoche = (h) => enMin(h.termina) <= enMin(h.inicia);
  const esDeCelador = (h) => h.inicia === NOCHE_CELADOR[0] && h.termina === NOCHE_CELADOR[1];
  /* Al celador se le puede poner de día a mano, pero automáticamente solo cubre la noche: se usa el turno de 6 p. m. a 6 a. m.; si no existe, otro que pase la medianoche */
  const turnosDe = (horarios, como) => {
    if (como === 'celador') { const n = horarios.filter(deNoche), x = n.filter(esDeCelador); return x.length ? x : n; }
    return horarios.filter((h) => !/^celador/i.test(h.nombre));
  };
  const huecos = (desde, fin, tramos) => {
    const r = []; let hasta = desde;
    for (const [i, f] of [...tramos].sort((x, y) => x[0] - y[0])) { if (i > hasta && hasta < fin) r.push([hasta, Math.min(i, fin)]); hasta = Math.max(hasta, f); }
    if (hasta < fin) r.push([hasta, fin]);
    return r;
  };
  const cruza = (a, b) => a[0] < b[1] && b[0] < a[1];

  // Azar con semilla: con los mismos datos siempre propone lo mismo
  const azar = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  const FUERA = ['vacaciones', 'permiso', 'incapacidad'];
  const tam = (r) => (r[1] - r[0]) / 720; // en turnos de 12 horas
  const diaSem = (d) => (numDia(d) + 3) % 7 + 1; // 1 = lunes … 7 = domingo
  const fijoEse = (f, dia) => f && (!f.desde || f.desde <= dia);
  const claseDe = (e) => (e.como === 'celador' ? puestoDe(e) : deNoche(e.horario?.inicia ? e.horario : e) ? 'noche' : 'dia');
  const CLASES = ['dia', 'noche', ...PUESTOS, 'domingo'];
  const comparten = (p, q) => (p.empleado && q.empleado) || (p.celador && q.celador);

  /* Cuánto lleva cada quien por encima (+) o por debajo (-) de sus compañeros en las semanas anteriores, en turnos de 12 horas.
     Se compara por día disponible: quien estuvo de vacaciones, o todavía no trabajaba aquí, no queda debiendo. Máximo un turno por semana.
     Cuentan las semanas del mismo mes (el mes de una semana es el de su jueves); las de antes solo desempatan.
     En la quincena se compara lo que va del mes, todo junto: así cuenta también quien descansó en una semana partida. */
  const ventaja = ({ dias, agenda, personas }) => {
    const sem = {}, v = {}, mesDe = (lunes) => new Date((lunes + 3) * 864e5).toISOString().slice(0, 7), larga = dias.length > 7, este = larga ? dias[0].slice(0, 7) : mesDe(numDia(dias[0])), max = larga ? 2 : 1, desde = {}, cuantos = {};
    if (larga) for (const a of agenda) { if (!desde[a.persona] || a.dia < desde[a.persona]) desde[a.persona] = a.dia; if (a.dia < dias[0]) (cuantos[a.dia.slice(0, 7)] = cuantos[a.dia.slice(0, 7)] || new Set()).add(a.dia); }
    for (const a of agenda) {
      if (a.dia >= dias[0]) continue;
      const l = larga ? a.dia.slice(0, 7) : numDia(a.dia) - diaSem(a.dia) + 1, x = ((sem[l] = sem[l] || {})[a.persona] = sem[l][a.persona] || { h: 0, fuera: new Set() });
      if (a.tipo === 'turno' && a.inicia) x.h += tam(rango(a, a.dia)); // la falta también cuenta: no se repone con otro turno
      else if (FUERA.includes(a.tipo)) x.fuera.add(a.dia);
    }
    for (const [l, x] of Object.entries(sem)) for (const p of personas) {
      if (!x[p.id]?.h) continue;
      const g = personas.filter((q) => x[q.id]?.h && comparten(p, q)), disp = (q) => Math.max(1, (larga ? [...cuantos[l]].filter((d) => d >= desde[q.id]).length : 7) - x[q.id].fuera.size);
      const de = x[p.id].h - g.reduce((t, q) => t + x[q.id].h, 0) / g.reduce((t, q) => t + disp(q), 0) * disp(p);
      v[p.id] = (v[p.id] || 0) + de * ((larga ? l : mesDe(Number(l))) === este ? 1 : 0.1);
    }
    for (const k of Object.keys(v)) v[k] = Math.max(-max, Math.min(max, v[k]));
    return v;
  };
  /* Rotación: cuánto hizo cada quien de cada clase de turno (y domingos) antes de estos días, frente a sus compañeros */
  const hechos = ({ dias, agenda, personas }) => {
    const c = Object.fromEntries(personas.map((p) => [p.id, Object.fromEntries(CLASES.map((k) => [k, 0]))])), hizo = new Set();
    for (const a of agenda) if (a.dia < dias[0] && a.tipo === 'turno' && a.inicia && c[a.persona]) { hizo.add(a.persona); c[a.persona][claseDe(a)]++; if (diaSem(a.dia) === 7) c[a.persona].domingo++; }
    const r = {};
    for (const p of personas) r[p.id] = Object.fromEntries(CLASES.map((k) => {
      const g = personas.filter((q) => hizo.has(q.id) && comparten(p, q)); if (!hizo.has(p.id)) return [k, 0];
      return [k, Math.max(-2, Math.min(2, c[p.id][k] - g.reduce((t, q) => t + c[q.id][k], 0) / g.length))];
    }));
    return r;
  };

  /* dias: los 7 de la semana o los de la quincena. agenda: esa semana y las de alrededor. ahora: minutos seguidos (los turnos que ya empezaron no se tocan).
     fijos: { persona, horario_id, como, puesto, descansos (1 = lunes), desde }. cerrado(persona, dia): días que no se pueden tocar.
     Devuelve los espacios por cubrir: { dia, como, horario, persona } (persona null si no alcanza la gente) */
  const proponer = ({ dias, horarios, personas, agenda, ahora, libres = 1, fijos = [], cerrado = () => false }) => {
    const activas = personas.filter((p) => p.activa), activa = new Set(activas.map((p) => p.id));
    const fijo = Object.fromEntries(fijos.filter((f) => activa.has(f.persona) && f.desde <= dias[dias.length - 1]).map((f) => [f.persona, f]));
    const tope = dias.length - libres, larga = dias.length > 7;
    const vale = (a) => a.tipo === 'turno' && !a.falto && a.inicia && (activa.has(a.persona) || rango(a, a.dia)[0] < ahora);
    const puestos = agenda.filter(vale).map((a) => ({ ...a, r: rango(a, a.dia) }));
    const ocupado = new Set(agenda.map((a) => a.persona + a.dia));
    for (const p of activas) for (const d of dias) if (cerrado(p.id, d)) ocupado.add(p.id + d);

    const espacios = [];
    // Celadores: dos por noche, uno del parqueadero y uno de la bomba (cada puesto se cubre aparte)
    for (const dia of dias) for (const [como, puesto] of [['empleado', null], ...PUESTOS.map((x) => ['celador', x])]) {
      const mismo = (a) => a.como === como && (!puesto || puestoDe(a) === puesto);
      const tramos = puestos.filter(mismo).map((a) => a.r);
      const hs = [...turnosDe(horarios, como)].sort((x, y) => enMin(x.inicia) - enMin(y.inicia));
      for (const h of como === 'celador' ? hs.slice(0, 1) : hs) {
        const r = rango(h, dia), t2 = tramos.concat(espacios.filter(mismo).map((e) => e.r));
        if (r[0] > ahora && huecos(r[0], r[1], t2).length) espacios.push({ dia, como, horario: h, r, noche: deNoche(h), ...(puesto ? { puesto } : {}) });
      }
    }

    const base = {}; // lo que cada quien ya tiene puesto
    const de = (id) => (base[id] = base[id] || { rs: [], n: 0, h: 0, dias: [], cl: Object.fromEntries(CLASES.map((k) => [k, 0])) });
    activas.forEach((p) => de(p.id));
    puestos.forEach((a) => { const b = de(a.persona); b.rs.push(a.r); b.dias.push(numDia(a.dia)); if (dias.includes(a.dia)) { b.n++; b.h += tam(a.r); b.cl[claseDe(a)]++; if (diaSem(a.dia) === 7) b.cl.domingo++; } });
    const lejos = (rs, r) => !rs.some((x) => cruza([x[0] - DESCANSO, x[1] + DESCANSO], r));

    // Primero el turno fijo de cada quien, si ese día está vacío
    const puesta = espacios.map((e) => {
      const p = activas.find((x) => { const f = fijo[x.id]; return fijoEse(f, e.dia) && f.horario_id === e.horario.id && f.como === e.como && (f.puesto || null) === (e.puesto || null)
        && !f.descansos.includes(diaSem(e.dia)) && !ocupado.has(x.id + e.dia) && lejos(de(x.id).rs, e.r); });
      if (!p) return null;
      ocupado.add(p.id + e.dia); de(p.id).rs.push(e.r); return p.id;
    });
    const abiertos = espacios.map((_, i) => i).filter((i) => !puesta[i]);
    // El fijo no cubre otros turnos; quien no lo es puede cubrir todo lo de su puesto
    const parejos = activas.filter((p) => !fijo[p.id]);
    const cabe = abiertos.map((i) => { const e = espacios[i]; return activas.filter((p) => (e.como === 'celador' ? p.celador : p.empleado) && !fijoEse(fijo[p.id], e.dia) && !ocupado.has(p.id + e.dia) && lejos(de(p.id).rs, e.r)); });

    // Con cuántas horas arranca cada quien: lo de esta semana, lo que lleva de más o de menos y lo que habría hecho en sus días de ausencia
    const extra = ventaja({ dias, agenda, personas: parejos }), arranca = {}, antes = hechos({ dias, agenda, personas: parejos });
    const fuera = (p) => new Set(agenda.filter((a) => a.persona === p.id && dias.includes(a.dia) && FUERA.includes(a.tipo)).map((a) => a.dia)).size;
    for (const p of activas) {
      const g = parejos.filter((q) => comparten(p, q)), n = fuera(p);
      const hay = g.reduce((t, q) => t + de(q.id).h, 0) + abiertos.reduce((t, i) => t + (p[espacios[i].como] ? tam(espacios[i].r) : 0), 0);
      arranca[p.id] = de(p.id).h + (extra[p.id] || 0) + (n && n < dias.length ? n * hay / Math.max(1, g.reduce((t, q) => t + dias.length - fuera(q), 0)) : 0);
    }

    // quien[k]: a quién le toca el espacio abiertos[k]
    const suyos = (quien, id) => { const l = []; for (let k = 0; k < quien.length; k++) if (quien[k] === id) l.push(k); return l; };
    const info = abiertos.map((i) => { const e = espacios[i]; return { t: tam(e.r), clase: claseDe(e), dom: diaSem(e.dia) === 7, d: numDia(e.dia), sem: numDia(e.dia) - diaSem(e.dia), r: e.r }; });
    const PESO = { dia: 3, noche: 3, parqueadero: 3, bomba: 3, domingo: 2 };
    const costo = (id, ks) => {
      const c = { ...de(id).cl }, v = antes[id]; let h = arranca[id];
      for (const k of ks) { h += info[k].t; c[info[k].clase]++; if (info[k].dom) c.domingo++; }
      let t = 100 * h * h;
      for (const k of CLASES) t += PESO[k] * (c[k] + (v ? v[k] : 0)) ** 2;
      return t;
    };
    // En la quincena: máximo 6 turnos de lunes a domingo y 6 días seguidos, contando los días de al lado
    const descansa = (id, ks) => {
      const d = new Set([...de(id).dias, ...ks.map((k) => info[k].d)]);
      for (const k of ks) {
        let n = 0; for (let i = 1; i <= 7; i++) if (d.has(info[k].sem + i)) n++;
        if (n > 6) return false;
        let i = info[k].d, f = i; while (d.has(i - 1)) i--; while (d.has(f + 1)) f++;
        if (f - i >= 6) return false;
      }
      return true;
    };
    const bien = (id, ks) => {
      if (de(id).n + ks.length > tope) return false;
      for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
        const a = info[ks[i]], b = info[ks[j]];
        if (a.d === b.d || cruza([a.r[0] - DESCANSO, a.r[1] + DESCANSO], b.r)) return false;
      }
      return !larga || descansa(id, ks);
    };
    const total = (quien) => quien.filter((x) => !x).length * 1e6 + activas.reduce((t, p) => t + costo(p.id, suyos(quien, p.id)), 0);

    const intento = (rnd) => {
      const ks = Object.fromEntries(activas.map((p) => [p.id, []]));
      const quien = abiertos.map((_, k) => {
        let el = null, menor = Infinity;
        for (const p of cabe[k]) {
          if (!bien(p.id, [...ks[p.id], k])) continue;
          const w = costo(p.id, [...ks[p.id], k]) - costo(p.id, ks[p.id]) + (rnd ? rnd() * 300 : 0);
          if (w < menor) { menor = w; el = p.id; }
        }
        if (el) ks[el].push(k);
        return el;
      });
      return { quien, puntos: total(quien) };
    };
    // Mejora: pasa un turno a otra persona o cambia dos entre sí mientras las horas queden más parejas
    const mejorar = (x) => {
      const q = x.quien, puede = cabe.map((l) => new Set(l.map((p) => p.id)));
      for (let sigue = true, vueltas = 0; sigue && vueltas < 60; vueltas++) {
        sigue = false;
        for (let k = 0; k < q.length; k++) {
          for (const p of cabe[k]) {
            const a = q[k]; if (p.id === a) continue;
            const la = a ? suyos(q, a) : [], lb = suyos(q, p.id), nb = [...lb, k];
            if (!bien(p.id, nb)) continue;
            if (!a || costo(a, la.filter((i) => i !== k)) + costo(p.id, nb) < costo(a, la) + costo(p.id, lb) - 1e-6) { q[k] = p.id; sigue = true; }
          }
          for (let j = k + 1; j < q.length; j++) {
            const a = q[k], b = q[j]; if (a === b || (b && !puede[k].has(b)) || (a && !puede[j].has(a))) continue;
            const la = a ? suyos(q, a) : [], lb = b ? suyos(q, b) : [], na = [...la.filter((i) => i !== k), j], nb = [...lb.filter((i) => i !== j), k];
            if ((a && !bien(a, na)) || (b && !bien(b, nb))) continue;
            const c = (id, l) => (id ? costo(id, l) : 0);
            if (c(a, na) + c(b, nb) < c(a, la) + c(b, lb) - 1e-6) { q[k] = b; q[j] = a; sigue = true; }
          }
        }
      }
      return { quien: q, puntos: total(q) };
    };
    const rnd = azar(7), l = [intento(null)];
    for (let i = 0; i < (larga ? 120 : 250); i++) l.push(intento(rnd));
    const mejor = l.sort((x, y) => x.puntos - y.puntos).slice(0, larga ? 6 : 15).map(mejorar).sort((x, y) => x.puntos - y.puntos)[0];
    abiertos.forEach((i, k) => { puesta[i] = mejor.quien[k]; });
    return espacios.map((e, i) => ({ ...e, persona: puesta[i] || null }));
  };

  /* Días de descanso obligatorio que le faltan a cada persona. Se escogen entre los que le quedan sin nada,
     sin juntar a todos el mismo día y ojalá no después de una noche. todos: marca todo día en que no trabaja (así se arma la quincena). hoy: los días pasados vacíos ya cuentan. */
  const descansos = ({ dias, personas, agenda, plan, hoy, libres = 1, fijos = [], todos = false, cerrado = () => false }) => {
    const r = [], porDia = {}, esta = agenda.filter((a) => dias.includes(a.dia));
    esta.forEach((a) => { if (a.tipo === 'libre') porDia[a.dia] = (porDia[a.dia] || 0) + 1; });
    const trabajo = (id) => [...agenda.filter((a) => a.persona === id && a.tipo === 'turno').map((a) => ({ dia: a.dia, noche: deNoche(a) })), ...plan.filter((e) => e.persona === id)];
    for (const p of personas.filter((x) => x.activa)) {
      const t = trabajo(p.id), suyos = esta.filter((a) => a.persona === p.id), vacio = (d) => !suyos.some((a) => a.dia === d) && !t.some((x) => x.dia === d);
      const f = fijos.find((x) => x.persona === p.id);
      if (todos) {
        for (const d of dias) if (d >= hoy && vacio(d) && !cerrado(p.id, d)) r.push({ persona: p.id, dia: d, como: p.empleado ? 'empleado' : 'celador' });
        continue;
      }
      if (fijoEse(f, dias[dias.length - 1])) { // el fijo descansa en sus días de siempre
        for (const d of dias) if (d >= hoy && fijoEse(f, d) && f.descansos.includes(diaSem(d)) && vacio(d)) { r.push({ persona: p.id, dia: d, como: f.como }); porDia[d] = (porDia[d] || 0) + 1; }
        continue;
      }
      let faltan = libres - suyos.filter((a) => a.tipo !== 'turno').length - dias.filter((d) => d < hoy && vacio(d)).length;
      const peso = (d) => (porDia[d] || 0) + (t.some((x) => x.noche && numDia(x.dia) === numDia(d) - 1) ? 10 : 0);
      for (const d of dias.filter((x) => x >= hoy && vacio(x)).sort((a, b) => peso(a) - peso(b) || (a < b ? -1 : 1))) {
        if (faltan-- <= 0) break;
        r.push({ persona: p.id, dia: d, como: p.empleado ? 'empleado' : 'celador' }); porDia[d] = (porDia[d] || 0) + 1;
      }
    }
    return r;
  };

  const api = { PUESTOS, puestoDe, proponer, descansos, turnosDe, rango, cruza, huecos, enMin, deNoche, DESCANSO, NOCHE_CELADOR };
  if (typeof module !== 'undefined') module.exports = api; else window.ParqReparto = api;
})();
