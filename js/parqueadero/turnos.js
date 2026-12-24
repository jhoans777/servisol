/* Servisol Group · Parqueadero: códigos del horario, cuentas del mes y avisos. Solo calcula; guarda app.js.
   Cada código es lo mismo que ya guarda parq_agenda (no hay columnas nuevas):
     D  empleado, 6 a. m. a 6 p. m.        N  empleado, 6 p. m. a 6 a. m.
     C1 celador con puesto "parqueadero"   C2 celador con puesto "bomba" (el que lee Servi 10)
     C3 y C4: los mismos, de 6 a. m. a 6 p. m.
     Cada día se necesitan D, N y C2: de noche, uno en el parqueadero y uno en la bomba. Sábados, domingos y festivos, también C4.
     En cada puesto (parqueadero o bomba) va una sola persona a la vez, sea empleado o celador: C1 reemplaza a N, y C3 a D.
     L  libre
     Solo para leer lo ya guardado (la página ya no los pone): V vacaciones · P permiso · I incapacidad ·
     F  el turno que tenía, marcado "falto" (Nómina no lo cuenta)
     X  cualquier otro turno (los viejos de otra duración)
   Una persona puede tener dos turnos distintos el mismo día (columna "orden": 1 y 2): cuentan como 2.
   Las horas van completas al día en que empieza el turno: no se parten a medianoche ni se calculan recargos. */
(() => {
  'use strict';
  const CODIGOS = {
    D: { nombre: 'Día', inicia: '06:00', termina: '18:00', como: 'empleado' },
    N: { nombre: 'Noche', inicia: '18:00', termina: '06:00', como: 'empleado' },
    C1: { nombre: 'Celador parqueadero', inicia: '18:00', termina: '06:00', como: 'celador', puesto: 'parqueadero' },
    C2: { nombre: 'Celador bomba', inicia: '18:00', termina: '06:00', como: 'celador', puesto: 'bomba' },
    C3: { nombre: 'Celador parqueadero de día', inicia: '06:00', termina: '18:00', como: 'celador', puesto: 'parqueadero' },
    C4: { nombre: 'Celador bomba de día', inicia: '06:00', termina: '18:00', como: 'celador', puesto: 'bomba' },
    L: { nombre: 'Descanso', tipo: 'libre' },
    V: { nombre: 'Vacaciones', tipo: 'vacaciones' },
    P: { nombre: 'Permiso', tipo: 'permiso' },
    F: { nombre: 'Falta / No vino' },
    I: { nombre: 'Incapacidad', tipo: 'incapacidad' },
  };
  const PUESTOS = ['D', 'N', 'C2'], TURNOS = ['D', 'N', 'C1', 'C2', 'C3', 'C4'], DE_DIA = ['C3', 'C4'];
  const DE_TIPO = { libre: 'L', vacaciones: 'V', permiso: 'P', incapacidad: 'I' };
  const enMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const tramo = (a) => { const i = enMin(a.inicia), f = enMin(a.termina); return [i, f > i ? f : f + 1440]; };
  const masDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const lunesDe = (d) => masDias(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const diasDe = (mes) => { const [a, m] = mes.split('-').map(Number); return [...Array(new Date(Date.UTC(a, m, 0)).getUTCDate())].map((_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`); };
  // Los lunes de las semanas que hacen falta para esos días, con la víspera (para ver de dónde sale quien entra el primer día)
  const semanasDe = (dias) => [...new Set([masDias(dias[0], -1), ...dias].map(lunesDe))];

  // Festivos de Colombia: los mismos del cuadro de Servi 10 (Ley 51 de 1983: varios pasan al lunes)
  const letra = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7, guardados = {};
  const festivos = (anio) => {
    if (guardados[anio]) return guardados[anio];
    const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
      h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const f2 = (x, y) => `${anio}-${String(x).padStart(2, '0')}-${String(y).padStart(2, '0')}`, mas = masDias, lunes = (s) => mas(s, (7 - letra(s)) % 7);
    const pascua = f2(Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
    return (guardados[anio] = new Set([f2(1, 1), f2(5, 1), f2(7, 20), f2(8, 7), f2(12, 8), f2(12, 25), mas(pascua, -3), mas(pascua, -2), mas(pascua, 43), mas(pascua, 64), mas(pascua, 71),
      ...[[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([x, y]) => lunes(f2(x, y)))]));
  };
  const festivo = (d) => festivos(Number(d.slice(0, 4))).has(d);
  // Días con otra persona de día, en la bomba: sábados, domingos, festivos, 24 y 31 de diciembre.
  // La regla empezó el 23 de diciembre de 2026: lo de antes no se marca como incompleto
  const especial = (d) => d >= '2026-12-23' && (letra(d) >= 5 || festivo(d) || /-12-(24|31)$/.test(d));
  const puestosDe = (d) => (especial(d) ? ['D', 'C4', 'N', 'C2'] : PUESTOS);

  const codigo = (a) => {
    if (!a) return '';
    if (a.tipo !== 'turno') return DE_TIPO[a.tipo] || '';
    if (a.falto) return 'F';
    const es = (c) => a.inicia === CODIGOS[c].inicia && a.termina === CODIGOS[c].termina;
    if (a.como === 'celador') return es('D') ? (a.puesto === 'bomba' ? 'C4' : 'C3') : a.puesto === 'bomba' ? 'C2' : 'C1';
    return es('D') ? 'D' : es('N') ? 'N' : 'X';
  };
  const trabaja = (a) => a?.tipo === 'turno' && !a.falto;
  const horas = (a) => { if (!trabaja(a)) return 0; const [i, f] = tramo(a); return (f - i) / 60; };
  const clave = (persona, dia) => `${persona}|${dia}`;
  // persona|día → su turno. Si ese día tiene dos, el segundo queda en .otro
  const indice = (agenda) => {
    const m = new Map();
    for (const a of agenda) { const k = clave(a.persona, a.dia), ya = m.get(k); m.set(k, !ya ? a : (a.orden || 1) < (ya.orden || 1) ? { ...a, otro: ya } : { ...ya, otro: a }); }
    return m;
  };
  const todos = (a) => !a ? [] : a.otro ? [a, a.otro] : [a]; // los turnos de una casilla

  // El turno del catálogo que usa cada código (por las horas, no por el nombre)
  const horarioDe = (horarios, c) => {
    const x = CODIGOS[c]; if (!x?.inicia) return null;
    const l = horarios.filter((h) => h.inicia === x.inicia && h.termina === x.termina), cel = l.filter((h) => /^celador/i.test(h.nombre)), otros = l.filter((h) => !cel.includes(h));
    return (x.como === 'celador' ? cel[0] || otros[0] : otros[0]) || null;
  };

  const resumen = (idx, persona, dias) => {
    const r = { D: 0, N: 0, C: 0, X: 0, turnos: 0, horas: 0, L: 0, V: 0, P: 0, F: 0, I: 0 };
    for (const d of dias) {
      for (const a of todos(idx.get(clave(persona, d)))) {
        r[codigo(a)[0]]++;
        if (trabaja(a)) { r.turnos++; r.horas += horas(a); }
      }
    }
    r.novedades = r.V + r.P + r.F + r.I;
    return r;
  };

  // Qué puestos quedan sin cubrir (completos) ese día. Sirve también con los turnos viejos: Mañana + Tarde cubren el día
  const faltan = (agenda, dia, cuenta = () => true) => {
    const cerca = [-1, 0, 1].map((n) => [masDias(dia, n), n * 1440]);
    const t = agenda.filter((a) => trabaja(a) && cerca.some(([d]) => d === a.dia) && cuenta(a))
      .map((a) => { const s = cerca.find(([d]) => d === a.dia)[1]; return { a, r: tramo(a).map((x) => x + s) }; }).sort((x, y) => x.r[0] - y.r[0]);
    return puestosDe(dia).filter((c) => {
      const x = CODIGOS[c], [ini, fin] = tramo(x); let hasta = ini;
      for (const { a, r } of t) if (((a.como === x.como && (!x.puesto || (a.puesto || 'parqueadero') === x.puesto)) || (c === 'N' && codigo(a) === 'C1') || (c === 'D' && codigo(a) === 'C3')) && r[0] <= hasta) hasta = Math.max(hasta, r[1]);
      return hasta < fin;
    });
  };

  /* Una sola persona por puesto a la vez. lugar: dónde está. juntos: los turnos de otras personas en el mismo puesto que se cruzan con ese.
     Antes del 23 de diciembre de 2026 sí iban empleado y celador juntos: ahí solo cuenta el mismo turno repetido */
  const lugar = (a) => (a.como === 'celador' ? a.puesto || 'parqueadero' : 'parqueadero');
  const DESDE = '2026-12-23', corre = (a) => { const b = Math.round(Date.parse(a.dia + 'T00:00:00Z') / 6e4); return tramo(a).map((x) => x + b); };
  const juntos = (agenda, a, cuenta = () => true) => {
    if (!trabaja(a)) return [];
    const [i, f] = corre(a), c = codigo(a);
    return agenda.filter((b) => b.persona !== a.persona && trabaja(b) && cuenta(b) && Math.abs(Date.parse(b.dia) - Date.parse(a.dia)) <= 864e5
      && (a.dia < DESDE ? b.dia === a.dia && TURNOS.includes(c) && codigo(b) === c : lugar(b) === lugar(a) && corre(b)[0] < f && i < corre(b)[1]));
  };
  // Los que sobran ese día: [{ lugar, noche, personas }], uno por puesto y jornada
  const sobran = (agenda, dia, cuenta = () => true) => {
    const m = new Map(); if (dia < DESDE) return [];
    for (const a of agenda) if (a.dia === dia && trabaja(a) && cuenta(a)) {
      const l = juntos(agenda, a, cuenta); if (!l.length) continue;
      const noche = tramo(a)[1] > 1440, k = lugar(a) + noche, x = m.get(k) || { lugar: lugar(a), noche, personas: [] };
      x.personas = [...new Set([...x.personas, a.persona, ...l.map((b) => b.persona)])]; m.set(k, x);
    }
    return [...m.values()];
  };

  const MUCHAS = 'Más de 3 noches seguidas';
  const MISMA_HORA = 'Los dos turnos de ese día son a la misma hora';
  // Avisos que no impiden guardar: Map persona|día → [textos]
  const avisos = (agenda, dias, nombre, cuenta = () => true) => {
    const m = new Map(), idx = indice(agenda), poner = (k, t) => m.set(k, [...(m.get(k) || []), t]);
    const l = agenda.filter((a) => trabaja(a) && dias.includes(a.dia) && cuenta(a));
    for (const a of l) {
      const otros = [...new Set(juntos(agenda, a, cuenta).map((b) => nombre(b.persona)))];
      if (otros.length) poner(clave(a.persona, a.dia), `Hay más de una persona en ${lugar(a) === 'bomba' ? 'la bomba' : 'el parqueadero'} a la misma hora: también ${otros.join(' y ')}`);
      const k = clave(a.persona, a.dia), par = todos(idx.get(k)).filter(trabaja).map(tramo);
      if (par.length === 2 && !m.get(k)?.includes(MISMA_HORA) && par[0][0] < par[1][1] && par[1][0] < par[0][1]) poner(k, MISMA_HORA);
      const v = todos(idx.get(clave(a.persona, masDias(a.dia, -1)))).find((x) => trabaja(x) && tramo(x)[1] - 1440 >= tramo(a)[0]);
      const noche = (d) => todos(idx.get(clave(a.persona, d))).some((x) => trabaja(x) && tramo(x)[1] > 1440);
      if (tramo(a)[1] > 1440 && [1, 2, 3].every((n) => noche(masDias(a.dia, -n))) && !m.get(k)?.includes(MUCHAS)) poner(k, MUCHAS);
      if (v) {
        poner(clave(a.persona, a.dia), 'Sin descanso: sale de turno y entra enseguida');
        if (dias.includes(v.dia)) poner(clave(v.persona, v.dia), 'Sin descanso: al salir entra otra vez a turno');
      }
    }
    return m;
  };

  const api = { CODIGOS, PUESTOS, TURNOS, DE_DIA, puestosDe, especial, festivo, codigo, trabaja, horas, clave, indice, todos, tramo, horarioDe, resumen, faltan, lugar, juntos, sobran, avisos, masDias, lunesDe, diasDe, semanasDe };
  if (typeof module !== 'undefined') module.exports = api; else window.ParqTurnos = api;
})();
