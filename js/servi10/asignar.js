/* Servisol Group · EDS Servi 10: asignación automática del cuadro de la quincena.
   Solo propone; quien guarda es app.js. Reglas (acordadas 2026-12-17):
   - La quincena se planea sobre 15 días. Si tiene 16 (día 31), ese día extra trabajan todos los
     disponibles y no lleva descansos nuevos: así nadie pasa de 2 descansos.
   - 2 descansos (DES) por bombero, contando los que ya estén pintados.
   - Cada día se buscan al menos 5 activos. Los días que sobran sin descanso (los "de 6 activos")
     se ponen primero en domingos y festivos, para que todos trabajen los mismos domingos.
     Si con 5 no alcanza para dar los 2 descansos (p. ej. alguien en vacaciones), se baja a 4.
    - Turnos de 8 h: 1 (4-12), 2 (2-10 p. m.), 3 (6-2), 4 partido (solo domingos), 5 (12-8), 6 (5-1).
    - Solo con cuatro trabajando, el 8 (12-22) reemplaza al 5 para cerrar acompañados.
   - Meta 105 h: a cada bombero uno de sus turnos 3 se le cambia por el 7 (5 a. m. a 2 p. m., 9 h),
     en días distintos (uno por día) y nunca al día siguiente de un turno 2.
   - No se tocan VAC, INC, NR, PER ni DES ya pintados.
   - Entre un turno y el siguiente pasan al menos 8 h (no 1 ni 6 ni 7 después del 2 o del 8).
   - Reparte parejo las horas nocturnas y va rotando los turnos. Todo es determinista: con los
     mismos datos sale el mismo cuadro, y la rotación corre una posición cada quincena. */
(() => {
  'use strict';
  const MAX_HORAS = 110, MAX_RACHA = 6;
  const MINIMO = 5, DES_META = 2, DIAS_META = 15, DESCANSO_MIN = 480;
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
    if (n === 3) return [T[1], T[3], T[2]];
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

    /* ---------- 1. Descansos ---------- */
    const L = d.dias.slice(0, DIAS_META);
    const nuevos = {}; L.forEach((f) => { nuevos[f] = 0; });
    const activos = (f) => d.personas.filter((p) => d.libre(p.id, f)).length - nuevos[f];
    // Sin días programables (VAC, INC, PER o NR todo el período) no se deben descansos.
    const disponibles = orden.filter(p => L.some(f => d.libre(p.id, f)));
    const falta = new Map(disponibles.map((p) => [p.id, Math.max(0, DES_META - (d.desYa(p.id) || 0))]));
    const pend = () => [...falta.values()].reduce((t, x) => t + x, 0);
    const cupo = (f, piso) => Math.max(0, activos(f) - piso);
    const ponerDes = (id, f) => { plan[k(id, f)] = 'DES'; nuevos[f]++; falta.set(id, falta.get(id) - 1); };
    // Días seguidos que lleva trabajando cada uno al empezar cada día
    const racha = new Map(orden.map((p) => [p.id, d.racha(p.id) || 0]));
    // a) Día por día. Los domingos y festivos solo llevan descanso si no queda cupo en los demás días.
    //    Cuántos descansan cada día se reparte parejo; descansa primero quien lleva más días seguidos.
    const total0 = pend(), comunes0 = L.filter((f) => !d.domFest(f)).reduce((t, f) => t + cupo(f, MINIMO), 0);
    let acum = 0, puestos = 0;
    L.forEach((f, i) => {
      const cap = cupo(f, MINIMO), quedan = L.slice(i + 1);
      const despues = quedan.reduce((t, g) => t + cupo(g, MINIMO), 0);
      const despuesComunes = quedan.filter((g) => !d.domFest(g)).reduce((t, g) => t + cupo(g, MINIMO), 0);
      const cand = orden.filter((p) => falta.get(p.id) > 0 && d.libre(p.id, f) && !esDes(p.id, f)).map((p) => p.id);
      // los que ya no aguantan otro día (llevan 6) o a los que no les alcanzan los días que quedan
      const libresQuedan = (id) => quedan.filter((g) => d.libre(id, g)).length;
      const urge = (id) => racha.get(id) >= 6 || falta.get(id) > libresQuedan(id);
      let toca;
      if (d.domFest(f)) toca = Math.max(0, pend() - despuesComunes);
      else { acum += comunes0 ? total0 * cap / comunes0 : 0; toca = Math.round(acum - 1e-9) - puestos; }
      // Plazo: quien lleva r días seguidos debe descansar a más tardar en 6 - r días. Si los días que vienen
      // no alcanzan para todos los plazos, descansan hoy los que no caben. Un día común cuenta solo los días
      // comunes que vienen (mejor descansar hoy que en domingo); un domingo cuenta todos (si toca descansar
      // en domingo o festivo, que sea lo más tarde posible).
      let plazo = 0;
      for (let h = 0; h < 7 && i + h < L.length; h++) {
        const deben = cand.filter((id) => i + 6 - racha.get(id) <= i + h).length;
        const hay = L.slice(i + 1, i + h + 1).filter((g) => d.domFest(f) || !d.domFest(g)).reduce((t, g) => t + cupo(g, MINIMO), 0);
        plazo = Math.max(plazo, deben - hay);
      }
      toca = Math.max(toca, plazo, cand.filter(urge).length, pend() - despues);
      toca = Math.min(toca, cap, cand.length);
      cand.sort((x, y) => (urge(y) - urge(x)) || (racha.get(y) - racha.get(x)) || (falta.get(y) - falta.get(x)));
      cand.slice(0, Math.max(0, toca)).forEach((id) => { ponerDes(id, f); if (!d.domFest(f)) puestos++; });
      orden.forEach((p) => { racha.set(p.id, esDes(p.id, f) || !d.libre(p.id, f) ? 0 : racha.get(p.id) + 1); });
    });
    // b) Si aún falta (p. ej. alguien de vacaciones deja pocos días con gente de sobra), se baja a 4 activos ese día
    orden.forEach((p) => {
      while (falta.get(p.id) > 0) {
        let mejor = null, largo = -1;
        L.forEach((f) => {
          if (!d.libre(p.id, f) || esDes(p.id, f) || !cupo(f, MINIMO - 1)) return;
          let n = 0; for (let g = L.indexOf(f) - 1; g >= 0 && d.libre(p.id, L[g]) && !esDes(p.id, L[g]); g--) n++;
          if (n > largo) { largo = n; mejor = f; }
        });
        if (!mejor) break;
        ponerDes(p.id, mejor);
      }
    });

    /* ---------- 1b. Ajuste: nadie más de 6 días seguidos ----------
       Mueve o intercambia descansos mientras mejore: primero las rachas de 7 o más días (contando
       los que venía trabajando antes de la quincena), después los descansos en domingo o festivo
       y los descansos muy pegados. */
    const desDe = (id) => L.filter((f) => esDes(id, f));
    const puntaje = (id) => {
      let run = d.racha(id) || 0, s = 0;
      L.forEach((f) => { if (esDes(id, f) || !d.libre(id, f)) { run = 0; } else if (++run > MAX_RACHA) s += 100; });
      const mios = desDe(id);
      mios.forEach((f, i) => { if (d.domFest(f)) s += 6; if (i) { const x = (Date.parse(f) - Date.parse(mios[i - 1])) / 864e5; if (x < 3) s += 3 - x; } });
      return s;
    };
    const cabe = (f) => activos(f) - MINIMO > 0;
    const mover = (id, de, a) => { delete plan[k(id, de)]; nuevos[de]--; plan[k(id, a)] = 'DES'; nuevos[a]++; };
    for (let vueltas = 0, mejoro = true; mejoro && vueltas < 300; vueltas++) {
      mejoro = false;
      for (const p of orden) {
        const antes = puntaje(p.id);
        if (!antes) continue;
        for (const x of desDe(p.id).filter((f) => nuevos[f] !== undefined && plan[k(p.id, f)] === 'DES')) {
          // a) pasar el descanso a un día con cupo
          for (const y of L) {
            if (y === x || esDes(p.id, y) || !d.libre(p.id, y) || !cabe(y)) continue;
            mover(p.id, x, y);
            if (puntaje(p.id) < antes) { mejoro = true; break; }
            mover(p.id, y, x);
          }
          if (mejoro) break;
          // b) cambiar el día de descanso con otro bombero
          for (const o of orden) {
            if (o === p) continue;
            const ao = puntaje(o.id);
            for (const y of desDe(o.id)) {
              if (y === x || esDes(p.id, y) || esDes(o.id, x) || !d.libre(p.id, y) || !d.libre(o.id, x)) continue;
              delete plan[k(p.id, x)]; delete plan[k(o.id, y)]; plan[k(p.id, y)] = 'DES'; plan[k(o.id, x)] = 'DES';
              if (puntaje(p.id) + puntaje(o.id) < antes + ao) { mejoro = true; break; }
              delete plan[k(p.id, y)]; delete plan[k(o.id, x)]; plan[k(p.id, x)] = 'DES'; plan[k(o.id, y)] = 'DES';
            }
            if (mejoro) break;
          }
          if (mejoro) break;
        }
        if (mejoro) break;
      }
    }

    // Si la heurística deja una racha larga, buscar pares de descansos compatibles.
    // Los bits indican fechas ya ocupadas por un descanso nuevo. No mover novedades.
    const trabajaDia = (id, f) => d.libre(id, f) && !esDes(id, f);
    const validaRacha = (id, libres) => {
      let r = d.racha(id) || 0;
      return L.every((f, i) => {
        r = d.libre(id, f) && !(libres & (1 << i)) ? r + 1 : 0;
        return r <= MAX_RACHA;
      });
    };
    const mascara = id => L.reduce((m, f, i) => esDes(id, f) ? m | (1 << i) : m, 0);
    if (L.length === DIAS_META && disponibles.some(p => !validaRacha(p.id, mascara(p.id)) || falta.get(p.id))) {
      const opciones = disponibles.map(({ id }) => {
        const cantidad = Math.max(0, DES_META - d.desYa(id));
        const pares = [];
        const generar = (desde, quedan, mask, coste) => {
          if (!quedan) {
            if (validaRacha(id, mask)) pares.push({ mask, coste });
            return;
          }
          for (let i = desde; i < L.length; i++) {
            if (d.libre(id, L[i])) generar(i + 1, quedan - 1, mask | (1 << i),
              coste + (d.domFest(L[i]) ? 10 : 0) + (esDes(id, L[i]) ? 0 : 1));
          }
        };
        generar(0, cantidad, 0, 0);
        return { id, pares: pares.sort((a,b) => a.coste - b.coste) };
      }).sort((a,b) => a.pares.length - b.pares.length);
      const elegidos = new Map();
      const resolver = piso => {
        const fallos = new Set();
        const bloqueados = L.reduce((m,f,i) => activos(f) + nuevos[f] <= piso ? m | (1 << i) : m, 0);
        const buscar = (j, usados) => {
          if (j === opciones.length) return true;
          const clave = j * 32768 + usados;
          if (fallos.has(clave)) return false;
          const { id, pares } = opciones[j];
          for (const { mask } of pares) {
            if (!(mask & usados) && buscar(j + 1, usados | mask)) {
              elegidos.set(id, mask);
              return true;
            }
          }
          fallos.add(clave);
          return false;
        };
        return buscar(0, bloqueados);
      };
      if (resolver(5) || (disponibles.length <= 5 || L.some(f => activos(f) + nuevos[f] < 6)) && resolver(4)) {
        elegidos.forEach((mask,id) => {
          desDe(id).forEach(f => { delete plan[k(id,f)]; nuevos[f]--; });
          falta.set(id, Math.max(0, DES_META - d.desYa(id)));
          L.forEach((f,i) => { if (mask & (1 << i)) ponerDes(id,f); });
        });
      } else if (d.dias.length === DIAS_META) return { error: 'RACHA' };
    }
    const contingencia = L.some(f => activos(f) === 4);
    if (contingencia && d.personas.length === 6 && L.every(f => activos(f) + nuevos[f] +
      orden.filter(p => d.esDescanso?.(p.id, f)).length === 6)) return { error: 'DESCANSOS' };
    if (contingencia && !T[8]) return { error: 'FALTA_T8' };
    if (L.some(f => activos(f) < 4)) return { error: 'PERSONAL' };

    /* ---------- 2a. Día del turno 7 de cada bombero ----------
       Meta 105 h: un turno 7 (5 a. m. a 2 p. m., 9 h) por bombero en lugar de un turno 3, cada uno en un
       día distinto y repartidos en la quincena. Cubre lo del 3 y una hora más, de 5 a 6 a. m.. */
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
    orden.forEach((p) => { intentarT7(p.id, new Set()); });

    /* ---------- 2b. Turnos de cada día ---------- */
    const noc = {}, cnt = {}, previo = {};
    d.personas.forEach((p) => { noc[p.id] = 0; cnt[p.id] = {}; previo[p.id] = d.ayer(p.id) || null; });
    const nocT = new Map(Object.values(T).filter(Boolean).map(t => [t, d.noc(t) || 0]));
    const maxOchos = {};
    for (const { id } of orden) {
      const base = L.filter(f => trabajaDia(id,f)).length * 8 + Number(deT7.has(id));
      maxOchos[id] = Math.floor((MAX_HORAS - base) / 2);
      if (base > MAX_HORAS) return { error: 'HORAS' };
    }
    let hoy = null;
    const costo = (id, t) => {
      if (t === T[8] && (cnt[id][t.id] || 0) >= maxOchos[id]) return Infinity;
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
      if (gente.length > 6 || gente.length < 4 || (gente.length === 4 && !T[8])) return false;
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
    if (!repartirDia(0)) return { error: 'SIN_REPARTO' };
    const trabaja = (id) => d.dias.some((f) => plan[k(id, f)] && plan[k(id, f)] !== 'DES');
    const sinT7 = orden.filter((p) => trabaja(p.id) && !d.dias.some((f) => plan[k(p.id, f)] === T[7].id)).map((p) => p.id);

    const sinDes = [...falta.entries()].filter(([, x]) => x > 0).map(([id, x]) => ({ id, faltan: x }));
    return { plan, sinDes, sinT7 };
  };

  /* Revisa la cobertura de un día: tramos [desde, hasta) en minutos de ese día.
     Devuelve los pedazos con déficit de 15 minutos o más, o cualquier exceso: { a, z, hay, pide } */
  const cobertura = (tramos) => {
    const c = new Array(1440).fill(0);
    tramos.forEach(([a, z]) => { for (let m = Math.max(0, a); m < Math.min(1440, z); m++) c[m]++; });
    const pide = (m) => (m < DOS_DESDE ? 1 : 2);
    const out = []; let cur = null;
    for (let m = ABRE; m <= CIERRA; m++) {
      const malo = m < CIERRA && (c[m] < pide(m) || c[m] > 3);
      const clave = malo ? c[m] + '|' + pide(m) : null;
      if (cur && clave !== cur.clave) { if (cur.hay > 3 || cur.z - cur.a >= 15) out.push(cur); cur = null; }
      if (malo) { if (!cur) cur = { a: m, z: m + 1, hay: c[m], pide: pide(m), clave }; else cur.z = m + 1; }
    }
    return out.map(({ a, z, hay, pide: p }) => ({ a, z, hay, pide: p }));
  };

  const api = { MAX_HORAS, MAX_RACHA, asignar, cobertura, descansoEntre, plantilla, reconocer, firma, DESCANSO_MIN, DES_META, DIAS_META, MINIMO };
  if (typeof module !== 'undefined') module.exports = api; else window.S10Asignar = api;
})();
