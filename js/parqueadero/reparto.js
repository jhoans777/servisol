/* Servisol Group · Parqueadero: reparto automático de la semana.
   Solo propone; quien guarda es el gerente o el administrador (app.js). Reglas:
   - Llena únicamente lo que está sin cubrir. No cambia lo que ya está puesto.
   - No pone a quien ese día ya tiene algo (turno, libre, permiso, vacaciones o incapacidad).
   - Entre un turno y otro de la misma persona pasan al menos 12 horas.
   - Nadie pasa de (7 - días de descanso) turnos en la semana.
   - Reparte parejo: primero la cantidad de turnos, después las noches. */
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

  /* dias: los 7 de la semana. agenda: esa semana y las de alrededor. ahora: minutos seguidos (los turnos que ya empezaron no se tocan).
     Devuelve los espacios por cubrir: { dia, como, horario, persona } (persona null si no alcanza la gente) */
  const proponer = ({ dias, horarios, personas, agenda, ahora, libres = 1 }) => {
    const activas = personas.filter((p) => p.activa), activa = new Set(activas.map((p) => p.id));
    const tope = 7 - libres;
    const vale = (a) => a.tipo === 'turno' && !a.falto && a.inicia && (activa.has(a.persona) || rango(a, a.dia)[0] < ahora);
    const puestos = agenda.filter(vale).map((a) => ({ ...a, r: rango(a, a.dia) }));
    const ocupado = new Set(agenda.map((a) => a.persona + a.dia));
    const antes = {}; // turnos de las semanas pasadas, solo para desempatar
    puestos.forEach((a) => { if (a.dia < dias[0]) antes[a.persona] = (antes[a.persona] || 0) + 1; });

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
    const pozo = (como) => activas.filter((p) => (como === 'celador' ? p.celador : p.empleado));

    const intento = (rnd) => {
      const suyos = {}, dia = new Set(ocupado), cuenta = {}, noches = {};
      puestos.forEach((a) => {
        (suyos[a.persona] = suyos[a.persona] || []).push(a.r);
        if (dias.includes(a.dia)) { cuenta[a.persona] = (cuenta[a.persona] || 0) + 1; if (a.r[1] % 1440 && deNoche(a)) noches[a.persona] = (noches[a.persona] || 0) + 1; }
      });
      let faltan = 0;
      const plan = espacios.map((e) => {
        const c = pozo(e.como).filter((p) => !dia.has(p.id + e.dia) && (cuenta[p.id] || 0) < tope
          && !(suyos[p.id] || []).some((r) => cruza([r[0] - DESCANSO, r[1] + DESCANSO], e.r)));
        // Quien también es empleado se deja de último para celador
        const peso = (p) => (cuenta[p.id] || 0) * 10 + (e.noche ? (noches[p.id] || 0) * 2 : 0) + (antes[p.id] || 0) * 0.01
          + (e.como === 'celador' && p.empleado ? 25 : 0) + (rnd ? rnd() * 14 : 0);
        let el = null, menor = Infinity;
        for (const p of c) { const w = peso(p); if (w < menor) { menor = w; el = p; } }
        if (!el) { faltan++; return { ...e, persona: null }; }
        dia.add(el.id + e.dia); cuenta[el.id] = (cuenta[el.id] || 0) + 1; if (e.noche) noches[el.id] = (noches[el.id] || 0) + 1;
        (suyos[el.id] = suyos[el.id] || []).push(e.r);
        return { ...e, persona: el.id };
      });
      const suma = (o, n) => activas.reduce((x, p) => x + (o[p.id] || 0) ** 2 * n, 0);
      const pasado = activas.reduce((x, p) => x + (cuenta[p.id] || 0) * (antes[p.id] || 0), 0);
      return { plan, puntos: faltan * 1e5 + suma(cuenta, 10) + suma(noches, 3) + pasado * 0.01 };
    };
    let mejor = intento(null); const rnd = azar(7);
    for (let i = 0; i < 400; i++) { const x = intento(rnd); if (x.puntos < mejor.puntos) mejor = x; }
    return mejor.plan;
  };

  /* Días de descanso obligatorio que le faltan a cada persona. Se escogen entre los que le quedan sin nada,
     sin juntar a todos el mismo día y ojalá no después de una noche. hoy: los días pasados vacíos ya cuentan. */
  const descansos = ({ dias, personas, agenda, plan, hoy, libres = 1 }) => {
    const r = [], porDia = {}, esta = agenda.filter((a) => dias.includes(a.dia));
    esta.forEach((a) => { if (a.tipo === 'libre') porDia[a.dia] = (porDia[a.dia] || 0) + 1; });
    const trabajo = (id) => [...agenda.filter((a) => a.persona === id && a.tipo === 'turno').map((a) => ({ dia: a.dia, noche: deNoche(a) })), ...plan.filter((e) => e.persona === id)];
    for (const p of personas.filter((x) => x.activa)) {
      const t = trabajo(p.id), suyos = esta.filter((a) => a.persona === p.id), vacio = (d) => !suyos.some((a) => a.dia === d) && !t.some((x) => x.dia === d);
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
