/* Servisol Group · EDS Servi 10: asignación automática del cuadro de la quincena.
   Solo propone; quien guarda es app.js. Trabaja con los turnos que estén activos, sean los que sean: no hay
   horarios escritos aquí. Reglas (acordadas 2026-12-17 y 2026-12-22):
   - Nadie pasa de 105 horas en la quincena ni hace turnos de más de 10 h (pedido 2026-12-31).
   - Descansos (DES), contando los ya pintados: los que hagan falta para eso. Son 2 en 15 días y 3 en 16. Con 5 bomberos
     o menos, los que rotan descansan uno más si hay turnos de 9 o 10 h en la mañana y en la tarde: así hay dos a toda hora.
   - Domingos y festivos: descansan 2 si hay 5 o más (pedido 2026-12-31: así se pagan menos recargos). Los descansos
     van primero a esos días. Se rotan: nadie descansa dos domingos seguidos, y va primero quien menos ha descansado
     en los domingos y festivos anteriores.
   - Entre semana descansa máximo 1 por día (con 7 disponibles, hasta 2).
   - No se tocan VAC, INC, NR, PER ni DES ya pintados.
   - Entre un turno y el siguiente pasan al menos 8 h.
   - Quien tiene turno fijo trabaja siempre en ese (sus descansos sí rotan); los demás se acomodan alrededor.
     Si con ese no llega a las 105, un día hace otro más largo que lo contenga; si se pasa, los días que haga falta
     hace uno más corto que quepa en el suyo.
   - Nunca dejar una hora sin nadie ni con más de 3 (son tres puestos), si los turnos lo permiten. Lo ideal son 2;
     puede quedar 1 y no es un error.
   - Cada bombero completa sus horas (105) sin pasarse. Las jornadas de más de 8 h y los
     turnos partidos entre semana se usan solo si hacen falta.
   - Reparte parejo las horas nocturnas y varía los turnos. Todo es determinista: con los mismos datos sale el
     mismo cuadro. */
(() => {
  'use strict';
  const MAX_HORAS = 105, MAX_TURNO = 10, MAX_RACHA = 6;
  const MINIMO = 4, META_HORAS = 105, JORNADAS = 13, DES_META = 2, DESCANSO_MIN = 480;
  // Cuánto pesa cada cosa al escoger los descansos (racha: por el 7.º día seguido,
  // el 8.º, el 9.º…). Ajustado simulando 2027 y 2028 completos con 5 y 6 bomberos.
  const PESO = { domingo: 400, seguidos: 800, cola: 25, racha: [20, 60, 1500, 4000] };
  /* Cuánto pesa cada cosa al repartir los turnos (por hora, salvo donde se dice):
     vacia: nadie en la estación · exceso: más de 3 · solo / soloDom / soloDomTarde: uno solo entre semana / domingo o festivo en la mañana / después de mediodía (Fijo: si alguien está fijo en la mañana) ·
     madruga: segunda persona antes de las 6 · corto / apurado: menos de 8 h / de 12 h entre turnos (cada vez) · falta / sobra: horas
     por debajo / por encima de la meta · pasa: por encima de 110 · larga: horas de más de 8, al cuadrado ·
     partido / partidoDom: cada turno partido · noche: horas nocturnas, al cuadrado · repite: mismo turno, al cuadrado */
  const COSTO = { vacia: 400, exceso: 300, solo: 60, soloDom: 6, soloDomTarde: 25, soloDomTardeFijo: 40, madruga: 6, corto: 5000, apurado: 30, falta: 60, sobra: 80, pasa: 200, larga: 20, partido: 30, partidoDom: 5, noche: 0.3, repite: 0.4 };
  // Horario de la estación y bomberos mínimos por franja (minutos desde las 0 h)
  const ABRE = 240, DOS_DESDE = 360, CIERRA = 1320;

  const aMin = (h) => { const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };
  const durTramo = (t) => { let m = aMin(t.hasta) - aMin(t.desde); if (m < 0) m += 1440; return m; };
  const inicio = (tr) => Math.min(...tr.map((t) => aMin(t.desde)));
  const fin = (tr) => Math.max(...tr.map((t) => aMin(t.desde) + durTramo(t)));
  // Minutos de descanso entre el turno de ayer y el de hoy
  const descansoEntre = (ayer, hoy) => 1440 + inicio(hoy) - fin(ayer);
  const usables = (turnos) => turnos.filter((t) => t.activo !== false && !t.eliminado && t.tramos?.length);
  const horasDe = (tr) => tr.reduce((s, t) => s + durTramo(t), 0) / 60;
  // Cuántos descansos van en una quincena de n días: lo mínimo y lo máximo
  const descansosMeta = (n) => [Math.max(DES_META, n - JORNADAS), Math.max(DES_META, n - JORNADAS + 1)];

  /* datos:
     dias: fechas 'AAAA-MM-DD' de la quincena, en orden
     personas: [{ id }] en el orden base (por nombre)
     libre(id, fecha): true si la casilla se puede llenar (sin VAC/INC/NR/PER/DES y dentro de su contrato)
     desYa(id): descansos ya pintados en la quincena
     ayer(id): tramos del turno del día antes de la quincena (o null)
     racha(id): días seguidos trabajados justo antes de la quincena
     fijo(id): id del turno fijo de esa persona, o null si rota (si ese turno ya no está activo, rota)
     domingosAntes(id): domingos y festivos anteriores (fechas) en que descansó, para rotarlos
     domingo(f), domFest(f): booleanos
     turnos: lista de turnos { id, tramos, activo, eliminado }; noc(turno): horas nocturnas
     Devuelve { plan: { 'id|fecha': turno o 'DES' }, sinDes, cortos: quienes no completan sus horas } o { error }.
     vuelta: número que corre la rotación (p. ej. cuántas quincenas van) */
  const asignar = (d) => {
    const todos = usables(d.turnos), cabe = todos.filter((t) => horasDe(t.tramos) <= MAX_TURNO), T = cabe.length ? cabe : todos;
    if (!T.length) return { error: 'SIN_TURNOS' };
    const n = d.personas.length, vuelta = ((d.vuelta || 0) % (n || 1) + n) % (n || 1);
    const rot = d.personas.slice(vuelta).concat(d.personas.slice(0, vuelta));
    // Primero descansa quien viene trabajando más días seguidos
    const orden = rot.map((p, i) => ({ p, i, r: d.racha(p.id) || 0 })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.p);
    const plan = {}, k = (id, f) => id + '|' + f;
    const esDes = (id, f) => plan[k(id, f)] === 'DES';

    let semilla = (d.vuelta || 0) * 2654435761 >>> 0;
    const azar = (m) => { semilla = (semilla + 0x6D2B79F5) >>> 0; let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * m; };

    /* ---------- 1. Descansos ----------
       Cada bombero tiene sus combinaciones posibles de días, con un costo; se escoge una por bombero de modo
       que ningún día pase de su cupo y el costo total sea el menor. */
    const L = d.dias;
    const cuantosLibres = (f) => d.personas.filter((p) => d.libre(p.id, f)).length;
    const yaDes = (f) => d.personas.filter((p) => d.esDescanso?.(p.id, f)).length;
    const cupos = L.map((f) => {
      const hay = cuantosLibres(f);
      return d.domFest(f) ? Math.max(0, Math.min(2 - yaDes(f), hay >= 5 ? 2 : hay >= 2 ? 1 : 0)) : hay >= 7 ? 2 : hay >= 2 ? 1 : 0;
    });
    // Sin días programables (VAC, INC, PER o NR todo el período) no se deben descansos.
    const disponibles = orden.filter((p) => L.some((f) => d.libre(p.id, f)));
    // Fijos que casi no cubren la tarde: menos de 4 h después de las 2 p. m.
    const turnoFijo = (id) => T.find((t) => t.id === d.fijo?.(id));
    const largo = (t) => t.tramos.length === 1 && horasDe(t.tramos) >= 9, [desMin, desMax] = descansosMeta(d.dias.length);
    const unoMas = disponibles.length <= 5 && T.some((t) => largo(t) && inicio(t.tramos) < 480) && T.some((t) => largo(t) && fin(t.tramos) >= CIERRA);
    const desDe = (id) => { const t = turnoFijo(id); return (t ? horasDe(t.tramos) >= 9 : unoMas) ? desMax : desMin; };
    const falta = new Map(disponibles.map((p) => [p.id, Math.max(0, desDe(p.id) - (d.desYa(p.id) || 0))]));
    const tardeDe = (t) => t.tramos.reduce((s, x) => { const a = aMin(x.desde); return s + Math.max(0, a + durTramo(x) - Math.max(a, 840)); }, 0);
    const deManana = disponibles.filter((p) => { const t = turnoFijo(p.id); return t && tardeDe(t) < 240; }).map((p) => p.id);
    const trabajaDia = (id, f) => d.libre(id, f) && !esDes(id, f);
    // Lo que se consulta miles de veces se calcula una sola vez
    const nDia = d.dias.map((f) => Math.round(Date.parse(f) / 864e5)), posDia = new Map(d.dias.map((f, i) => [f, i]));
    const domF = d.dias.map((f) => d.domFest(f)), esDom = d.dias.map((f) => d.domingo(f)), libresEn = d.dias.map(cuantosLibres);
    const ficha = new Map(disponibles.map(({ id }) => {
      const antes = d.domingosAntes?.(id) || [];
      // Si no alcanza para todos, el descanso de más es primero para el fijo de 9 h: sin él habría que recortarle casi todos los días
      return [id, { deuda: turnoFijo(id) && desDe(id) === desMax ? 1500 : 1000, racha: d.racha(id) || 0, libre: d.dias.map((f) => d.libre(id, f)), antes: antes.length, doms: antes.filter(d.domingo).map((f) => Math.round(Date.parse(f) / 864e5)) }];
    }));
    const costoDes = (id, mios, debe) => { // mios: descansos en orden de fecha
      const p = ficha.get(id), pos = mios.map((f) => posDia.get(f));
      let c = p.deuda * (debe - mios.length), run = p.racha, m = 0;
      for (let i = 0; i < nDia.length; i++) {
        const descansa = pos[m] === i; if (descansa) m++;
        if (descansa || !p.libre[i]) run = 0; else if (++run > MAX_RACHA) c += PESO.racha[Math.min(run - MAX_RACHA, PESO.racha.length) - 1];
      }
      c += PESO.cola * Math.max(0, run - 2); // no terminar cansado: la quincena que sigue también tiene que poder descansar
      let domAntes = null;
      pos.forEach((x, i) => {
        if (domF[x]) c += 6 * p.antes - PESO.domingo;
        else c += 100 * Math.max(0, MINIMO + 1 - libresEn[x]); // mejor el día en que hay más gente
        if (i) c += 3 * Math.max(0, 4 - (x - pos[i - 1]));
        if (esDom[x]) { // dos domingos seguidos
          if (domAntes === nDia[x] - 7 || p.doms.includes(nDia[x] - 7)) c += PESO.seguidos;
          domAntes = nDia[x];
        }
      });
      return c;
    };
    const OPCIONES = 300; // las formas más baratas de cada uno
    const opciones = disponibles.map(({ id }) => {
      const debe = falta.get(id), ls = [], puede = L.filter((f, i) => cupos[i] && d.libre(id, f));
      const generar = (desde, mios) => {
        const pos = mios.map((f) => L.indexOf(f));
        ls.push({ mios, coste: costoDes(id, mios, debe), suma: pos.reduce((t, i) => t + 4 ** i, 0), pos });
        if (mios.length < debe) for (let i = desde; i < puede.length; i++) generar(i + 1, [...mios, puede[i]]);
      };
      generar(0, []);
      ls.sort((a, b) => a.coste - b.coste);
      return { id, ls: [...ls.filter((o) => o.mios.length === debe).slice(0, OPCIONES), ...ls.filter((o) => o.mios.length < debe).slice(0, OPCIONES)] };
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
    /* Lo anterior no mira todas las formas posibles: se afina moviendo, agregando o cambiando descansos entre dos
       personas, y se guarda lo mejor que salga. */
    const sit = []; // por persona: { id, debe, mios, coste }
    for (let v = mejor; v?.previo; v = v.previo) sit.push({ id: v.id, debe: falta.get(v.id), mios: v.mios, coste: 0 });
    const usados = L.map((f) => sit.filter((x) => x.mios.includes(f)).length), orde = (m) => [...m].sort();
    let total = 0; sit.forEach((x) => { x.coste = costoDes(x.id, x.mios, x.debe); total += x.coste; });
    let optimo = { total, mios: sit.map((x) => x.mios) };
    const INTENTOS = sit.some((x) => x.debe) ? 30000 : 0;
    for (let v = 0; v < INTENTOS; v++) {
      const temp = 200 * 0.01 ** (v / INTENTOS), x = sit[Math.floor(azar(sit.length))], q = Math.floor(azar(L.length)), f = L[q];
      if (!cupos[q] || !x.debe || !ficha.get(x.id).libre[q] || x.mios.includes(f)) continue;
      const sale = x.mios.length < x.debe ? null : x.mios[Math.floor(azar(x.mios.length))], cambios = [[x, orde([...x.mios.filter((g) => g !== sale), f])]];
      if (usados[q] >= cupos[q]) { // el día está lleno: quien descansaba ahí toma el que se suelta
        const o = sit.filter((y) => y !== x && y.mios.includes(f)); if (!o.length || !sale) continue;
        const y = o[Math.floor(azar(o.length))]; if (y.mios.includes(sale) || !ficha.get(y.id).libre[posDia.get(sale)]) continue;
        cambios.push([y, orde([...y.mios.filter((g) => g !== f), sale])]);
      }
      const costes = cambios.map(([y, m]) => costoDes(y.id, m, y.debe)), dif = cambios.reduce((t, [y], n) => t + costes[n] - y.coste, 0);
      if (dif > 0 && azar(1) >= Math.exp(-dif / temp)) continue;
      cambios.forEach(([y, m], n) => {
        y.mios.forEach((g) => { usados[posDia.get(g)]--; }); m.forEach((g) => { usados[posDia.get(g)]++; });
        y.mios = m; y.coste = costes[n];
      });
      total += dif; if (total < optimo.total - 1e-9) optimo = { total, mios: sit.map((y) => y.mios) };
    }
    sit.forEach((x, n) => {
      optimo.mios[n].forEach((f) => { plan[k(x.id, f)] = 'DES'; });
      falta.set(x.id, x.debe - optimo.mios[n].length);
    });
    // Con 2 descansos no siempre se puede evitar una racha de 7 días (meses de 31, o si alguien llega cansado):
    // se deja la más corta posible y el cuadro lo avisa, en vez de dejar la quincena sin asignar.

    /* ---------- 2. Turnos ----------
       Se parte de un reparto cualquiera y se va cambiando una casilla, o intercambiando dos personas el mismo día,
       quedándose con lo que mejora. Al comienzo también acepta cambios algo peores para no quedarse atascado. */
    const gente = d.personas.filter((p) => d.dias.some((f) => trabajaDia(p.id, f)));
    const N = gente.length, D = d.dias.length, S = T.length, LIBRE = -1, PASO = 15, R = (CIERRA - ABRE) / PASO;
    // El descanso de más no es una deuda: solo se avisa si faltan los mínimos
    const sinDes = [...falta.entries()].map(([id, x]) => [id, x - (desDe(id) - desMin)]).filter(([, x]) => x > 0).map(([id, x]) => ({ id, faltan: x }));
    if (!N) return { plan, sinDes, cortos: [] };
    const horas = T.map((t) => horasDe(t.tramos)), noct = T.map((t) => d.noc(t) || 0), partido = T.map((t) => t.tramos.length > 1);
    const cubre = T.map((t) => Uint8Array.from({ length: R }, (_, r) => Number(t.tramos.some((x) => { const m = ABRE + r * PASO, a = aMin(x.desde); return a <= m && m + PASO <= a + durTramo(x); }))));
    const corto = T.map((a) => T.map((b) => { const x = descansoEntre(a.tramos, b.tramos); return x < DESCANSO_MIN ? COSTO.corto : x < 720 ? COSTO.apurado : 0; }));
    const cortoAyer = gente.map((p) => { const a = d.ayer(p.id); return T.map((b) => (a && descansoEntre(a, b.tramos) < DESCANSO_MIN ? COSTO.corto : 0)); });
    const dom = d.dias.map((f) => d.domingo(f)), liviano = d.dias.map((f) => d.domFest(f)); // liviano: domingo o festivo, descansan 2
    const jornadas = gente.map((p) => d.dias.filter((f) => trabajaDia(p.id, f)).length);
    const fijo = gente.map((p) => { const id = d.fijo?.(p.id); return id ? T.findIndex((t) => t.id === id) : -1; });
    const A = gente.map((p, i) => d.dias.map((f) => (!trabajaDia(p.id, f) ? LIBRE : fijo[i] >= 0 ? fijo[i] : Math.floor(azar(S)))));
    const metaDe = gente.map((p, i) => META_HORAS * Math.min(1, jornadas[i] / Math.max(1, D - desDe(p.id))));
    // Al fijo que no completa sus horas se le alarga un día, el de menos gente entre semana; al que se pasa se le acortan
    // algunos, los de más gente
    fijo.forEach((x, i) => {
      if (x < 0) return;
      const pide = metaDe[i] - horas[x] * jornadas[i], a = inicio(T[x].tramos), z = fin(T[x].tramos);
      const van = (j) => A.reduce((n, fila) => n + (fila[j] >= 0), 0);
      if (pide < -1e-9) {
        const cabeEn = T.map((t, y) => y).filter((y) => T[y].tramos.length === 1 && inicio(T[y].tramos) >= a && fin(T[y].tramos) <= z && horas[y] < horas[x])
          .sort((p, q) => horas[q] - horas[p] || inicio(T[p].tramos) - inicio(T[q].tramos));
        if (!cabeEn.length) return;
        const y = cabeEn[0], cuantos = Math.ceil(-pide / (horas[x] - horas[y]) - 1e-9);
        d.dias.map((_, j) => j).filter((j) => A[i][j] >= 0).sort((p, q) => liviano[p] - liviano[q] || van(q) - van(p) || p - q).slice(0, cuantos).forEach((j) => { A[i][j] = y; });
        return;
      }
      const y = T.findIndex((t) => t.tramos.length === 1 && inicio(t.tramos) <= a && fin(t.tramos) >= z && horasDe(t.tramos) > horas[x] && horasDe(t.tramos) - horas[x] <= pide + 1e-9);
      if (y < 0) return;
      const js = d.dias.map((_, j) => j).filter((j) => A[i][j] >= 0 && !liviano[j] && (j || !d.ayer(gente[i].id))).sort((p, q) => van(p) - van(q) || p - q);
      if (js.length) A[i][js[0]] = y;
    });
    const cuenta = d.dias.map((_, j) => { const c = new Int8Array(R); A.forEach((fila) => { if (fila[j] >= 0) cubre[fila[j]].forEach((v, r) => { c[r] += v; }); }); return c; });
    const soloTarde = deManana.length ? COSTO.soloDomTardeFijo : COSTO.soloDomTarde; // con un fijo en la mañana la tarde queda más floja
    const costoDia = (j, sale, entra) => { // sale y entra: turnos que se cambian (o LIBRE)
      const c = cuenta[j]; let t = 0;
      for (let r = 0; r < R; r++) {
        const n = c[r] - (sale >= 0 ? cubre[sale][r] : 0) + (entra >= 0 ? cubre[entra][r] : 0), temprano = r * PASO + ABRE < DOS_DESDE;
        if (!n) t += COSTO.vacia; else if (n > 3) t += COSTO.exceso * (n - 3);
        else if (temprano) t += COSTO.madruga * (n - 1); else if (n === 1) t += !liviano[j] ? COSTO.solo : r * PASO + ABRE < 720 ? COSTO.soloDom : soloTarde;
      }
      return t * PASO / 60;
    };
    const veces = new Int16Array(S);
    const costoPersona = (i) => {
      const fila = A[i]; let h = 0, noc = 0, t = 0; veces.fill(0);
      for (let j = 0; j < D; j++) {
        const x = fila[j]; if (x < 0) continue;
        h += horas[x]; noc += noct[x]; veces[x]++;
        if (horas[x] > 8) t += COSTO.larga * (horas[x] - 8) ** 2;
        if (partido[x]) t += dom[j] ? COSTO.partidoDom : COSTO.partido;
        if (!j) t += cortoAyer[i][x]; else if (fila[j - 1] >= 0) t += corto[fila[j - 1]][x];
      }
      const meta = metaDe[i], tope = meta;
      t += h < meta ? COSTO.falta * (meta - h) : COSTO.sobra * (h - meta);
      if (h > tope) t += COSTO.pasa * (h - tope);
      for (let x = 0; x < S; x++) t += COSTO.repite * veces[x] ** 2;
      return t + COSTO.noche * noc * noc;
    };
    const deDia = d.dias.map((_, j) => costoDia(j, LIBRE, LIBRE)), deP = gente.map((_, i) => costoPersona(i));
    // Prueba un cambio y lo deja si conviene (temp = 0: solo si mejora)
    const vale = (dif, temp) => dif < -1e-9 || (temp > 0 && azar(1) < Math.exp(-dif / temp));
    const cambiar = (i, j, x, temp) => {
      const y = A[i][j]; if (y < 0 || y === x || fijo[i] >= 0) return false;
      const cd = costoDia(j, y, x); A[i][j] = x; const cp = costoPersona(i);
      if (!vale(cd - deDia[j] + cp - deP[i], temp)) { A[i][j] = y; return false; }
      const c = cuenta[j]; for (let r = 0; r < R; r++) c[r] += cubre[x][r] - cubre[y][r];
      deDia[j] = cd; deP[i] = cp; return true;
    };
    const intercambiar = (i, o, j, temp) => {
      const x = A[i][j], y = A[o][j]; if (x < 0 || y < 0 || x === y || fijo[i] >= 0 || fijo[o] >= 0) return false;
      A[i][j] = y; A[o][j] = x; const ci = costoPersona(i), co = costoPersona(o);
      if (!vale(ci - deP[i] + co - deP[o], temp)) { A[i][j] = x; A[o][j] = y; return false; }
      deP[i] = ci; deP[o] = co; return true;
    };
    // Turno fijo: sus días alargados o recortados se pueden pasar a otro día suyo
    const mover = (i, j, o, temp) => {
      const x = A[i][j], y = A[i][o]; if (x < 0 || y < 0 || x === y) return false;
      const cj = costoDia(j, x, y), co = costoDia(o, y, x); A[i][j] = y; A[i][o] = x; const cp = costoPersona(i);
      if (!vale(cj - deDia[j] + co - deDia[o] + cp - deP[i], temp)) { A[i][j] = x; A[i][o] = y; return false; }
      for (let r = 0; r < R; r++) { const v = cubre[y][r] - cubre[x][r]; cuenta[j][r] += v; cuenta[o][r] -= v; }
      deDia[j] = cj; deDia[o] = co; deP[i] = cp; return true;
    };
    const VUELTAS = 90000, CALOR = 150, FRIO = 0.8;
    for (let v = 0; v < VUELTAS; v++) {
      const temp = CALOR * (FRIO / CALOR) ** (v / VUELTAS), i = Math.floor(azar(N)), j = Math.floor(azar(D));
      if (fijo[i] >= 0) mover(i, j, Math.floor(azar(D)), temp);
      else if (N > 1 && azar(1) < 0.5) intercambiar(i, (i + 1 + Math.floor(azar(N - 1))) % N, j, temp); else cambiar(i, j, Math.floor(azar(S)), temp);
    }
    for (let sigue = true; sigue;) { // remate: solo cambios que mejoran
      sigue = false;
      for (let j = 0; j < D; j++) for (let i = 0; i < N; i++) {
        if (fijo[i] >= 0) for (let o = j + 1; o < D; o++) if (mover(i, j, o, 0)) sigue = true;
        for (let x = 0; x < S; x++) if (cambiar(i, j, x, 0)) sigue = true;
        for (let o = i + 1; o < N; o++) if (intercambiar(i, o, j, 0)) sigue = true;
      }
    }
    gente.forEach((p, i) => d.dias.forEach((f, j) => { if (A[i][j] >= 0) plan[k(p.id, f)] = T[A[i][j]].id; }));
    const cortos = gente.map((p, i) => ({ id: p.id, horas: A[i].reduce((h, x) => h + (x >= 0 ? horas[x] : 0), 0), meta: Math.round(metaDe[i]) }))
      .filter((x, i) => jornadas[i] >= 10 && x.meta - x.horas > 1.5);
    return { plan, sinDes, cortos };
  };

  /* Revisa la cobertura de un día: tramos [desde, hasta) en minutos de ese día.
     Devuelve los pedazos de 15 minutos o más sin nadie, o con más de 3 a la vez: { a, z, hay } */
  const cobertura = (tramos) => {
    const c = new Array(1440).fill(0);
    tramos.forEach(([a, z]) => { for (let m = Math.max(0, a); m < Math.min(1440, z); m++) c[m]++; });
    const out = []; let cur = null;
    for (let m = ABRE; m <= CIERRA; m++) {
      const malo = m < CIERRA && (!c[m] || c[m] > 3);
      if (cur && (!malo || c[m] !== cur.hay)) { if (cur.hay > 3 || cur.z - cur.a >= 15) out.push(cur); cur = null; }
      if (malo) { if (!cur) cur = { a: m, z: m + 1, hay: c[m] }; else cur.z = m + 1; }
    }
    return out;
  };

  /* Color de cada turno, como un día: rojo del amanecer, naranja, amarillo, y después de mediodía celeste, azul y
     noche. Se reparten entre los turnos que haya, por orden de hora, para que dos vecinos no se parezcan: por eso
     el color de un turno puede cambiar al agregar o borrar otro. */
  const DIA = ['#a11d1d', '#f4511e', '#ffb59a', '#ffa000', '#ffe600', '#b4d335', '#fff4c7'];
  const NOCHE = ['#8fe0f7', '#0a7d8c', '#2457e6', '#1b1f5e'];
  const NOCHE_5 = ['#8fe0f7', '#0a7d8c', '#2457e6', '#a9b4ff', '#1b1f5e']; // el lila solo si hacen falta 5 o más
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const conLetra = (c) => {
    const lin = rgb(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return { c, tx: 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2] > 0.18 ? '#1c1917' : '#ffffff' };
  };
  const mezcla = (a, b, p) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * p).toString(16).padStart(2, '0')).join('');
  // Recibe los turnos [{ id, tramos }] y devuelve { id: { c: fondo, tx: letra que se lee encima } }
  const colores = (turnos) => {
    const out = {}, hora = (t) => { const a = inicio(t.tramos) / 60; return a + Math.max(0, fin(t.tramos) / 60 - a - 8) * 0.6; };
    const con = turnos.filter((t) => t.tramos?.length).map((t) => ({ id: t.id, a: inicio(t.tramos), h: hora(t) })).sort((x, y) => x.h - y.h || (String(x.id) < String(y.id) ? -1 : 1));
    [[DIA, con.filter((t) => t.a >= 180 && t.a < 720)], [NOCHE, con.filter((t) => t.a < 180 || t.a >= 720).sort((x, y) => (x.a < 180) - (y.a < 180))]].forEach(([base, ls]) => ls.forEach((t, i) => {
      const gama = base === NOCHE && ls.length > 4 ? NOCHE_5 : base, u = gama.length - 1, p = ls.length > 1 ? i * u / (ls.length - 1) : Math.floor(u / 2);
      // Si hay más turnos que colores, se usan tonos intermedios
      out[t.id] = conLetra(ls.length <= gama.length ? gama[Math.round(p)] : mezcla(gama[Math.floor(p)], gama[Math.ceil(p)], p % 1));
    }));
    turnos.forEach((t) => { out[t.id] ||= { c: '#6b7280', tx: '#ffffff' }; });
    return out;
  };

  const api = { colores, MAX_HORAS, MAX_RACHA, asignar, cobertura, descansoEntre, usables, DESCANSO_MIN, descansosMeta };
  if (typeof module !== 'undefined') module.exports = api; else window.S10Asignar = api;
})();
