/* Servisol Group · Parqueadero: reparto automático de la semana.
   Solo propone; quien guarda es el gerente o el administrador (app.js). Reglas:
   - Llena únicamente lo que está sin cubrir. No cambia lo que ya está puesto.
   - No pone a quien ese día ya tiene algo (turno, libre, permiso, vacaciones o incapacidad).
   - Entre un turno y otro de la misma persona pasan al menos 12 horas.
   - Nadie pasa de (7 - días de descanso) turnos en la semana.
   - Todos quedan con las mismas horas: lo que una semana no se puede partir exacto se compensa en las siguientes del mismo mes.
     Los días de vacaciones, permiso o incapacidad no se recuperan. Después se emparejan las noches.
   - Quien tiene turno fijo hace el suyo (trabaja más) y no entra en ese reparto. */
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
  const comparten = (p, q) => (p.empleado && q.empleado) || (p.celador && q.celador);

  /* Cuánto lleva cada quien por encima (+) o por debajo (-) de sus compañeros en las semanas anteriores, en turnos de 12 horas.
     Se compara por día disponible: quien estuvo de vacaciones, o todavía no trabajaba aquí, no queda debiendo. Máximo un turno por semana.
     Cuentan las semanas del mismo mes (el mes de una semana es el de su jueves); las de antes solo desempatan. */
  const ventaja = ({ dias, agenda, personas }) => {
    const sem = {}, v = {}, mesDe = (lunes) => new Date((lunes + 3) * 864e5).toISOString().slice(0, 7), este = mesDe(numDia(dias[0]));
    for (const a of agenda) {
      if (a.dia >= dias[0]) continue;
      const l = numDia(a.dia) - diaSem(a.dia) + 1, x = ((sem[l] = sem[l] || {})[a.persona] = sem[l][a.persona] || { h: 0, fuera: new Set() });
      if (a.tipo === 'turno' && a.inicia) x.h += tam(rango(a, a.dia)); // la falta también cuenta: no se repone con otro turno
      else if (FUERA.includes(a.tipo)) x.fuera.add(a.dia);
    }
    for (const [l, x] of Object.entries(sem)) for (const p of personas) {
      if (!x[p.id]?.h) continue;
      const g = personas.filter((q) => x[q.id]?.h && comparten(p, q)), disp = (q) => Math.max(1, 7 - x[q.id].fuera.size);
      const de = x[p.id].h - g.reduce((t, q) => t + x[q.id].h, 0) / g.reduce((t, q) => t + disp(q), 0) * disp(p);
      v[p.id] = (v[p.id] || 0) + de * (mesDe(Number(l)) === este ? 1 : 0.1);
    }
    for (const k of Object.keys(v)) v[k] = Math.max(-1, Math.min(1, v[k]));
    return v;
  };

  /* dias: los 7 de la semana. agenda: esa semana y las de alrededor. ahora: minutos seguidos (los turnos que ya empezaron no se tocan).
     fijos: { persona, horario_id, como, puesto, descansos (1 = lunes), desde }.
     Devuelve los espacios por cubrir: { dia, como, horario, persona } (persona null si no alcanza la gente) */
  const proponer = ({ dias, horarios, personas, agenda, ahora, libres = 1, fijos = [] }) => {
    const activas = personas.filter((p) => p.activa), activa = new Set(activas.map((p) => p.id));
    const fijo = Object.fromEntries(fijos.filter((f) => activa.has(f.persona) && f.desde <= dias[6]).map((f) => [f.persona, f]));
    const tope = 7 - libres;
    const vale = (a) => a.tipo === 'turno' && !a.falto && a.inicia && (activa.has(a.persona) || rango(a, a.dia)[0] < ahora);
    const puestos = agenda.filter(vale).map((a) => ({ ...a, r: rango(a, a.dia) }));
    const ocupado = new Set(agenda.map((a) => a.persona + a.dia));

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
    const de = (id) => (base[id] = base[id] || { rs: [], n: 0, h: 0, noches: 0 });
    activas.forEach((p) => de(p.id));
    puestos.forEach((a) => { const b = de(a.persona); b.rs.push(a.r); if (dias.includes(a.dia)) { b.n++; b.h += tam(a.r); if (deNoche(a)) b.noches++; } });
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
    const extra = ventaja({ dias, agenda, personas: parejos }), arranca = {};
    const fuera = (p) => new Set(agenda.filter((a) => a.persona === p.id && dias.includes(a.dia) && FUERA.includes(a.tipo)).map((a) => a.dia)).size;
    for (const p of activas) {
      const g = parejos.filter((q) => comparten(p, q)), n = fuera(p);
      const hay = g.reduce((t, q) => t + de(q.id).h, 0) + abiertos.reduce((t, i) => t + (p[espacios[i].como] ? tam(espacios[i].r) : 0), 0);
      arranca[p.id] = de(p.id).h + (extra[p.id] || 0) + (n && n < 7 ? n * hay / Math.max(1, g.reduce((t, q) => t + 7 - fuera(q), 0)) : 0);
    }

    // quien[k]: a quién le toca el espacio abiertos[k]
    const E = (k) => espacios[abiertos[k]];
    const suyos = (quien, id) => quien.reduce((l, x, k) => (x === id ? [...l, k] : l), []);
    const costo = (id, ks) => 100 * (arranca[id] + ks.reduce((t, k) => t + tam(E(k).r), 0)) ** 2 + 3 * (de(id).noches + ks.filter((k) => E(k).noche).length) ** 2;
    const bien = (id, ks) => de(id).n + ks.length <= tope && ks.every((a, i) => ks.every((b, j) => j <= i || (E(a).dia !== E(b).dia && lejos([E(a).r], E(b).r))));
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
    for (let i = 0; i < 250; i++) l.push(intento(rnd));
    const mejor = l.sort((x, y) => x.puntos - y.puntos).slice(0, 15).map(mejorar).sort((x, y) => x.puntos - y.puntos)[0];
    abiertos.forEach((i, k) => { puesta[i] = mejor.quien[k]; });
    return espacios.map((e, i) => ({ ...e, persona: puesta[i] || null }));
  };

  /* Días de descanso obligatorio que le faltan a cada persona. Se escogen entre los que le quedan sin nada,
     sin juntar a todos el mismo día y ojalá no después de una noche. hoy: los días pasados vacíos ya cuentan. */
  const descansos = ({ dias, personas, agenda, plan, hoy, libres = 1, fijos = [] }) => {
    const r = [], porDia = {}, esta = agenda.filter((a) => dias.includes(a.dia));
    esta.forEach((a) => { if (a.tipo === 'libre') porDia[a.dia] = (porDia[a.dia] || 0) + 1; });
    const trabajo = (id) => [...agenda.filter((a) => a.persona === id && a.tipo === 'turno').map((a) => ({ dia: a.dia, noche: deNoche(a) })), ...plan.filter((e) => e.persona === id)];
    for (const p of personas.filter((x) => x.activa)) {
      const t = trabajo(p.id), suyos = esta.filter((a) => a.persona === p.id), vacio = (d) => !suyos.some((a) => a.dia === d) && !t.some((x) => x.dia === d);
      const f = fijos.find((x) => x.persona === p.id);
      if (fijoEse(f, dias[6])) { // el fijo descansa en sus días de siempre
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
