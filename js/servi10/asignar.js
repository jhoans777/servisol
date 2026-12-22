/* Servisol Group · EDS Servi 10: asignación automática del cuadro de la quincena.
   Solo propone; quien guarda es app.js. Reglas (acordadas 2026-12-17; domingos y turno 8, 2026-12-22):
   - 2 descansos (DES) por bombero en la quincena, contando los que ya estén pintados.
   - Domingos (día liviano): descansan 2, si quedan al menos 3 trabajando. Se rotan: nadie descansa dos
     domingos seguidos, y va primero quien menos ha descansado en los domingos anteriores.
   - Entre semana descansa máximo 1 por día y quedan al menos 4 trabajando (con 7 disponibles, hasta 2).
   - En una quincena de 16 días, el último trabajan todos, salvo que sea domingo.
   - Turnos de 8 h: 1 (4-12), 2 (2-10 p. m.), 3 (6-2), 4 partido (solo domingos), 5 (12-8), 6 (5-1).
   - El 8 (12-22, contingencia) solo se usa entre semana cuando trabajan 4, para que nadie quede solo.
     Los domingos nunca. Entre más descansos caigan en domingo, menos turnos 8. Se reparten parejos.
   - Meta 105 h: a quien no le toque ningún 8 se le cambia un turno 3 por el 7 (5 a. m. a 2 p. m., 9 h),
     en días distintos (uno por día). Quien ya tiene un 8 no lleva 7: así no junta jornadas largas.
   - No se tocan VAC, INC, NR, PER ni DES ya pintados.
   - Entre un turno y el siguiente pasan al menos 8 h (no 1 ni 6 ni 7 después del 2 o del 8).
   - Reparte parejo las horas nocturnas y va rotando los turnos. Todo es determinista: con los
     mismos datos sale el mismo cuadro, y la rotación corre una posición cada quincena. */
(() => {
  'use strict';
  const MAX_HORAS = 110, MAX_RACHA = 6;
  const MINIMO = 4, MINIMO_DOM = 3, DES_DOM = 2, DES_META = 2, DIAS_META = 15, DESCANSO_MIN = 480;
  // Cuánto pesa cada cosa al escoger los descansos (racha: por el 7.º día seguido,
  // el 8.º, el 9.º…). Ajustado simulando 2027 y 2028 completos con 5 y 6 bomberos.
  const PESO = { domingo: 400, seguidos: 800, cola: 25, racha: [20, 60, 1500, 4000] };
  // Horario de la estación y bomberos mínimos por franja (minutos desde las 0 h)
  const ABRE = 240, DOS_DESDE = 360, CIERRA = 1320;

  const aMin = (h) => { const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };
  const durTramo = (t) => { let m = aMin(t.hasta) - aMin(t.desde); if (m < 0) m += 1440; return m; };
  const inicio = (tr) => Math.min(...tr.map((t) => aMin(t.desde)));
  const fin = (tr) => Math.max(...tr.map((t) => aMin(t.desde) + durTramo(t)));
  // Minutos de descanso entre el turno de ayer y el de hoy
  const descansoEntre = (ayer, hoy) => 1440 + inicio(hoy) - fin(ayer);
  const firma = (tr) => (tr || []).map((t) => `${String(t.desde).slice(0, 5)}-${String(t.hasta).slice(0, 5)}`).join(',');
  // Los turnos que usa la asignación, reconocidos por su horario (no por el código)
  const FIRMAS = { 1: '04:00-12:00', 2: '14:00-22:00', 3: '06:00-14:00', 4: '10:00-14:00,16:00-20:00', 5: '12:00-20:00', 6: '05:00-13:00', 7: '05:00-14:00', 8: '12:00-22:00' };
  const NOMBRES = { 1: '4 a. m. a 12 m.', 2: '2 p. m. a 10 p. m.', 3: '6 a. m. a 2 p. m.', 4: 'partido 10 a. m. a 2 p. m. y 4 p. m. a 8 p. m.', 5: '12 m. a 8 p. m.', 6: '5 a. m. a 1 p. m.', 7: '5 a. m. a 2 p. m.', 8: '12 m. a 10 p. m. (contingencia)' };
  const reconocer = (turnos) => {
    const T = {}, faltan = [];
    Object.entries(FIRMAS).forEach(([k, f]) => {
      const c = turnos.filter((t) => firma(t.tramos) === f);
      T[k] = c.find((t) => t.activo !== false) || c[0] || null;
    });
    [1, 2, 3, 5, 7].forEach((k) => { if (!T[k]) faltan.push(NOMBRES[k]); });
    if (T[8]?.activo === false) T[8] = null;
    if (!T[4]) T[4] = T[5]; // sin partido, el domingo usa el de medio día
    if (!T[6]) T[6] = T[3];
    return { T, faltan };
  };

  // Turnos del día según cuántos trabajan
  const plantilla = (n, domingo, T) => {
    if (n <= 0) return [];
    if (n === 1) return [T[1]];
    if (n === 2) return [T[1], T[2]];
    if (n === 3) return [T[1], domingo ? T[5] : T[3], T[2]];
    if (n === 4 && domingo) return [T[1], T[3], T[2], T[2]]; // dos en la mañana y dos en la tarde
    if (n === 4) return [T[1], T[3], T[8], T[2]];
    if (n === 5) return [T[1], T[3], domingo ? T[4] : T[5], T[2], T[2]];
    // Con seis activos, incluso el domingo, el partido excedería los tres puestos.
    return [T[1], T[6], T[3], T[5], T[2], T[2]];

  };

  // Escoge n posiciones repartidas parejo entre las de una lista
  const repartidos = (lista, n) => {
    if (n >= lista.length) return lista.slice();
    return Array.from({ length: n }, (_, j) => lista[Math.floor((j + 0.5) * lista.length / n)]);
  };

  /* datos:
     dias: fechas 'AAAA-MM-DD' de la quincena, en orden
     personas: [{ id }] en el orden base (por nombre)
     libre(id, fecha): true si la casilla se puede llenar (sin VAC/INC/NR/PER/DES y dentro de su contrato)
     desYa(id): descansos ya pintados en la quincena
     ayer(id): tramos del turno del día antes de la quincena (o null)
     racha(id): días seguidos trabajados justo antes de la quincena
     domingosAntes(id): domingos anteriores (fechas) en que descansó, para rotarlos
     domingo(f), domFest(f): booleanos
     turnos: lista de turnos { id, tramos, activo }; noc(turno): horas nocturnas
     vuelta: número que corre la rotación (p. ej. cuántas quincenas van) */
  const asignar = (d) => {
    const { T, faltan } = reconocer(d.turnos);
    if (faltan.length) return { error: 'FALTAN_TURNOS', faltan };
    const n = d.personas.length, vuelta = ((d.vuelta || 0) % (n || 1) + n) % (n || 1);
    const rot = d.personas.slice(vuelta).concat(d.personas.slice(0, vuelta));
    // Primero descansa quien viene trabajando más días seguidos
    const orden = rot.map((p, i) => ({ p, i, r: d.racha(p.id) || 0 })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.p);
    const plan = {}, k = (id, f) => id + '|' + f;
    const esDes = (id, f) => plan[k(id, f)] === 'DES';

    /* ---------- 1. Descansos ----------
       Cada bombero tiene sus combinaciones posibles de días, con un costo; se escoge una por bombero de modo
       que ningún día pase de su cupo y el costo total sea el menor. */
    const meta = d.dias.slice(0, DIAS_META);
    const L = d.dias.filter((f, i) => i < DIAS_META || d.domingo(f)); // días en que puede caer un descanso
    const cuantosLibres = (f) => d.personas.filter((p) => d.libre(p.id, f)).length;
    const yaDes = (f) => d.personas.filter((p) => d.esDescanso?.(p.id, f)).length;
    const cupos = L.map((f) => {
      const hay = cuantosLibres(f);
      return d.domingo(f) ? Math.max(0, Math.min(DES_DOM - yaDes(f), hay - MINIMO_DOM)) : hay >= 7 ? 2 : hay > MINIMO ? 1 : 0;
    });
    // Sin días programables (VAC, INC, PER o NR todo el período) no se deben descansos.
    const disponibles = orden.filter((p) => L.some((f) => d.libre(p.id, f)));
    const falta = new Map(disponibles.map((p) => [p.id, Math.max(0, DES_META - (d.desYa(p.id) || 0))]));
    const trabajaDia = (id, f) => d.libre(id, f) && !esDes(id, f);
    const entre = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
    const costoDes = (id, mios, debe) => {
      let c = 1000 * (debe - mios.length), run = d.racha(id) || 0;
      d.dias.forEach((f) => { if (mios.includes(f) || !d.libre(id, f)) run = 0; else if (++run > MAX_RACHA) c += PESO.racha[Math.min(run - MAX_RACHA, PESO.racha.length) - 1]; });
      c += PESO.cola * Math.max(0, run - 2); // no terminar cansado: la quincena que sigue también tiene que poder descansar
      const antes = d.domingosAntes?.(id) || [], doms = [...antes, ...mios.filter(d.domingo)].sort();
      mios.forEach((f, i) => {
        if (d.domingo(f)) c += 6 * antes.length - PESO.domingo;
        else if (d.domFest(f)) c += 10;
        if (i) c += 3 * Math.max(0, 4 - entre(mios[i - 1], f));
      });
      doms.forEach((f, i) => { if (i && mios.includes(f) && entre(doms[i - 1], f) === 7) c += PESO.seguidos; }); // dos domingos seguidos
      return c;
    };
    const opciones = disponibles.map(({ id }) => {
      const debe = falta.get(id), ls = [], puede = L.filter((f, i) => cupos[i] && d.libre(id, f));
      const generar = (desde, mios) => {
        ls.push({ mios, coste: costoDes(id, mios, debe), suma: mios.reduce((t, f) => t + 4 ** L.indexOf(f), 0), pos: mios.map((f) => L.indexOf(f)) });
        if (mios.length < debe) for (let i = desde; i < puede.length; i++) generar(i + 1, [...mios, puede[i]]);
      };
      generar(0, []);
      return { id, ls: ls.sort((a, b) => a.coste - b.coste) };
    });
    // De un bombero al siguiente se guarda, por cada ocupación de los días, solo la forma más barata
    const HAZ = 2500; // tope de caminos vivos, para que responda rápido
    let vivos = new Map([[0, { coste: 0, previo: null, id: null, mios: [] }]]);
    for (const { id, ls } of opciones) {
      const sig = new Map();
      for (const [usado, v] of vivos) for (const o of ls) {
        if (o.pos.some((i) => ((usado >>> (2 * i)) & 3) >= cupos[i])) continue;
        const clave = usado + o.suma, coste = v.coste + o.coste, ya = sig.get(clave);
        if (!ya || coste < ya.coste) sig.set(clave, { coste, previo: v, id, mios: o.mios });
      }
      vivos = sig.size > HAZ ? new Map([...sig].sort((a, b) => a[1].coste - b[1].coste).slice(0, HAZ)) : sig;
    }
    let mejor = null;
    for (const v of vivos.values()) if (!mejor || v.coste < mejor.coste) mejor = v;
    for (let v = mejor; v?.previo; v = v.previo) {
      v.mios.forEach((f) => { plan[k(v.id, f)] = 'DES'; });
      falta.set(v.id, falta.get(v.id) - v.mios.length);
    }
    // Con 2 descansos no siempre se puede evitar una racha de 7 días (meses de 31, o si alguien llega cansado):
    // se deja la más corta posible y el cuadro lo avisa, en vez de dejar la quincena sin asignar.

    const activos = (f) => d.personas.filter((p) => trabajaDia(p.id, f)).length;
    const deCuatro = d.dias.filter((f) => !d.domingo(f) && activos(f) === 4).length; // días que llevan un turno 8
    if (deCuatro && d.personas.length === 6 && meta.every((f) => cuantosLibres(f) + yaDes(f) === 6)) return { error: 'DESCANSOS' };
    if (deCuatro && !T[8]) return { error: 'FALTA_T8' };
    if (d.dias.some((f) => activos(f) < (d.domingo(f) ? MINIMO_DOM : MINIMO))) return { error: 'PERSONAL' };

    /* ---------- 2a. Día del turno 7 de cada bombero ----------
       Meta 105 h: un turno 7 (5 a. m. a 2 p. m., 9 h) por bombero en lugar de un turno 3, cada uno en un
       día distinto y repartidos en la quincena. Cubre lo del 3 y una hora más, de 5 a 6 a. m.
       Si hay turnos 8, se decide al final (2c): solo para quien no tenga ninguno. */
    const diaT7 = new Map(), deT7 = new Map(); // fecha -> bombero, bombero -> fecha
    const opcionesT7 = (id, j) => {
      const ideal = (j + 0.5) * L.length / orden.length;
      return L.filter((f, i) => trabajaDia(id, f) && plantilla(d.personas.filter((p) => trabajaDia(p.id, f)).length, d.domingo(f), T).includes(T[3])
          && (i || !d.ayer(id) || descansoEntre(d.ayer(id), T[7].tramos) >= DESCANSO_MIN))
        .sort((a, b) => Math.abs(L.indexOf(a) - ideal) - Math.abs(L.indexOf(b) - ideal) || (a < b ? -1 : 1));
    };
    const intentarT7 = (id, vistos) => {
      for (const f of opcionesT7(id, orden.findIndex((p) => p.id === id))) {
        if (vistos.has(f)) continue;
        vistos.add(f);
        const otro = diaT7.get(f);
        if (!otro || intentarT7(otro, vistos)) { diaT7.set(f, id); deT7.set(id, f); return true; }
      }
      return false;
    };
    if (!deCuatro) orden.forEach((p) => { intentarT7(p.id, new Set()); });

    /* ---------- 2b. Turnos de cada día ---------- */
    const noc = {}, cnt = {}, previo = {};
    d.personas.forEach((p) => { noc[p.id] = 0; cnt[p.id] = {}; previo[p.id] = d.ayer(p.id) || null; });
    const nocT = new Map(Object.values(T).filter(Boolean).map(t => [t, d.noc(t) || 0]));
    const maxOchos = {}, tope = MAX_HORAS + 8 * Math.max(0, d.dias.length - DIAS_META);
    let parejo = Math.ceil(deCuatro / disponibles.length); // turnos 8 por persona, repartidos parejo
    for (const { id } of orden) {
      const base = d.dias.filter(f => trabajaDia(id,f)).length * 8 + Number(deT7.has(id));
      maxOchos[id] = Math.floor((tope - base) / 2);
      if (base > tope) return { error: 'HORAS' };
    }
    let hoy = null;
    const costo = (id, t) => {
      if (t === T[8] && (cnt[id][t.id] || 0) >= Math.min(maxOchos[id], parejo)) return Infinity;
      const a = previo[id], suyo = deT7.get(id) === hoy;
      if ((t === T[7]) !== suyo) return Infinity; // el 7 es solo para quien le toca ese día, y a él solo el 7
      const manana = deT7.has(id) && deT7.get(id) === d.dias[d.dias.indexOf(hoy) + 1];
      let c = (noc[id] + nocT.get(t)) ** 2 + 0.6 * (cnt[id][t.id] || 0);
      if (a) { const x = descansoEntre(a, t.tramos); if (x < DESCANSO_MIN) return Infinity; if (x < 720) c += 1; }
      if (manana && descansoEntre(t.tramos, T[7].tramos) < DESCANSO_MIN) return Infinity; // la víspera de su turno 7, no el 2
      return c;
    };
    // Probar primero el reparto más equilibrado. Si agota los cupos de T8,
    // retroceder un día. Solo los cierres y cupos afectan la factibilidad futura.
    const fallidos = new Set();
    const repartirDia = dia => {
      if (dia === d.dias.length) return true;
      const f = d.dias[dia];
      const estado = dia + ':' + orden.map(({id}) =>
        Number(previo[id] && fin(previo[id]) === 1320) + '/' + (cnt[id][T[8]?.id] || 0)).join(',');
      if (fallidos.has(estado)) return false;
      const gente = orden.filter((p) => d.libre(p.id, f) && !esDes(p.id, f)).map((p) => p.id);
      hoy = f;
      if (gente.length > 6 || gente.length < 3) return false;
      const roles = plantilla(gente.length, d.domingo(f), T);
      const conT7 = diaT7.get(f);
      if (diaT7.has(f) && gente.includes(conT7) && roles.includes(T[3])) roles[roles.indexOf(T[3])] = T[7];
      else if (diaT7.has(f)) return false;
      // Mejor reparto de los turnos del día (prueba todas las combinaciones; con 6 son 720)
      const candidatos = new Map();
      const usado = new Array(roles.length).fill(false), actual = [];
      const buscar = (i, acum) => {
        if (i === gente.length) {
          const clave = actual.map(t => t === T[8] ? '8' : t === T[2] ? '2' : '-').join('');
          if (!candidatos.has(clave) || acum < candidatos.get(clave).coste)
            candidatos.set(clave, { coste: acum, turnos: actual.slice() });
          return;
        }
        const vistos = new Set();
        roles.forEach((t, j) => {
          if (usado[j] || vistos.has(t.id)) return;
          vistos.add(t.id);
          const c = costo(gente[i], t); if (c === Infinity) return;
          usado[j] = true; actual.push(t); buscar(i + 1, acum + c); actual.pop(); usado[j] = false;
        });
      };
      buscar(0, 0);
      const anterior = { ...previo };
      for (const opcion of [...candidatos.values()].sort((a,b) => a.coste - b.coste)) {
        orden.forEach(({id}) => { previo[id] = null; });
        gente.forEach((id,i) => {
          const t = opcion.turnos[i];
          plan[k(id,f)] = t.id;
          noc[id] += nocT.get(t);
          cnt[id][t.id] = (cnt[id][t.id] || 0) + 1;
          previo[id] = t.tramos;
        });
        if (repartirDia(dia + 1)) return true;
        gente.forEach((id,i) => {
          const t = opcion.turnos[i];
          noc[id] -= nocT.get(t);
          cnt[id][t.id]--;
          delete plan[k(id,f)];
        });
        Object.assign(previo, anterior);
      }
      fallidos.add(estado);
      return false;
    };
    if (n > 6 && d.dias.some(f => orden.filter(p => trabajaDia(p.id,f)).length > 6))
      return { error: 'CAPACIDAD', fecha: d.dias.find(f => orden.filter(p => trabajaDia(p.id,f)).length > 6) };
    let listo = repartirDia(0);
    while (!listo && parejo < Math.max(...Object.values(maxOchos)) && parejo < deCuatro) { parejo++; fallidos.clear(); listo = repartirDia(0); }
    if (!listo) return { error: 'SIN_REPARTO' };

    /* ---------- 2c. Con turnos 8: el 7 solo para quien no tuvo ninguno ---------- */
    if (deCuatro) {
      const con7 = new Set(), tramosDe = new Map(d.turnos.map((t) => [t.id, t.tramos]));
      orden.filter(({ id }) => !cnt[id][T[8].id]).forEach(({ id }) => {
        const f = d.dias.find((g, i) => {
          if (plan[k(id, g)] !== T[3].id || con7.has(g)) return false;
          const a = i ? tramosDe.get(plan[k(id, d.dias[i - 1])]) : d.ayer(id);
          return !a || descansoEntre(a, T[7].tramos) >= DESCANSO_MIN;
        });
        if (f) { plan[k(id, f)] = T[7].id; con7.add(f); }
      });
    }
    // Solo se avisa de quien trabaja casi toda la quincena y quedó sin ninguna jornada que complete las 105 h
    const jornadas = (id) => d.dias.filter((f) => plan[k(id, f)] && plan[k(id, f)] !== 'DES').length;
    const sinT7 = orden.filter((p) => jornadas(p.id) >= 10 && !d.dias.some((f) => [T[7].id, T[8]?.id].includes(plan[k(p.id, f)]))).map((p) => p.id);

    const sinDes = [...falta.entries()].filter(([, x]) => x > 0).map(([id, x]) => ({ id, faltan: x }));
    return { plan, sinDes, sinT7 };
  };

  /* Revisa la cobertura de un día: tramos [desde, hasta) en minutos de ese día.
     domingo: ese día basta un bombero en toda la jornada (día liviano).
     Devuelve los pedazos con déficit de 15 minutos o más, o cualquier exceso: { a, z, hay, pide } */
  const cobertura = (tramos, domingo = false) => {
    const c = new Array(1440).fill(0);
    tramos.forEach(([a, z]) => { for (let m = Math.max(0, a); m < Math.min(1440, z); m++) c[m]++; });
    const pide = (m) => (domingo || m < DOS_DESDE ? 1 : 2);
    const out = []; let cur = null;
    for (let m = ABRE; m <= CIERRA; m++) {
      const malo = m < CIERRA && (c[m] < pide(m) || c[m] > 3);
      const clave = malo ? c[m] + '|' + pide(m) : null;
      if (cur && clave !== cur.clave) { if (cur.hay > 3 || cur.z - cur.a >= 15) out.push(cur); cur = null; }
      if (malo) { if (!cur) cur = { a: m, z: m + 1, hay: c[m], pide: pide(m), clave }; else cur.z = m + 1; }
    }
    return out.map(({ a, z, hay, pide: p }) => ({ a, z, hay, pide: p }));
  };

  /* Color de un turno según su hora, como un día: amanecer naranja, mañana amarilla, tarde azul y cada vez
     más oscuro hacia la noche. Si dos entran a la misma hora, el que sale más tarde va más adelante.
     Devuelve { c: fondo, tx: letra que se lee sobre ese fondo }. */
  const CIELO = [[0, '#0b1535'], [3, '#0b1535'], [4, '#f2701d'], [5, '#fb9a2c'], [6, '#ffd633'], [11.5, '#fff0b0'], [12, '#7cc4f8'], [13.5, '#2456b0'], [18, '#142d6b'], [22, '#0b1535'], [48, '#0b1535']];
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const colorHora = (tramos) => {
    if (!tramos?.length) return { c: '#6b7280', tx: '#ffffff' };
    const a = inicio(tramos) / 60, x = a + Math.max(0, fin(tramos) / 60 - a - 8) * 0.6;
    const i = Math.max(1, CIELO.findIndex(([h]) => h >= x)), [h0, c0] = CIELO[i - 1], [h1, c1] = CIELO[i];
    const p = (x - h0) / (h1 - h0), z = rgb(c1), m = rgb(c0).map((v, j) => Math.round(v + (z[j] - v) * p));
    const lin = m.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    const luz = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    return { c: '#' + m.map((v) => v.toString(16).padStart(2, '0')).join(''), tx: luz > 0.18 ? '#1c1917' : '#ffffff' };
  };

  const api = { colorHora, MAX_HORAS, MAX_RACHA, asignar, cobertura, descansoEntre, plantilla, reconocer, firma, DESCANSO_MIN, DES_META, DIAS_META, MINIMO, MINIMO_DOM };
  if (typeof module !== 'undefined') module.exports = api; else window.S10Asignar = api;
})();
