/* Servisol Group · Parqueadero: códigos del horario, cuentas del mes y avisos. Solo calcula; guarda app.js.
   Cada código es lo mismo que ya guarda parq_agenda (no hay columnas nuevas):
     D  empleado, 6 a. m. a 6 p. m.        N  empleado, 6 p. m. a 6 a. m.
     C1 celador con puesto "parqueadero"   C2 celador con puesto "bomba" (el que lee Servi 10)
     L  libre · V vacaciones · P permiso · I incapacidad (solo lo ya guardado)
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
    L: { nombre: 'Descanso', tipo: 'libre' },
    V: { nombre: 'Vacaciones', tipo: 'vacaciones' },
    P: { nombre: 'Permiso', tipo: 'permiso' },
    F: { nombre: 'Falta / No vino' },
    I: { nombre: 'Incapacidad', tipo: 'incapacidad' },
  };
  const PUESTOS = ['D', 'N', 'C1', 'C2']; // los 4 que deben quedar cubiertos cada día
  const DE_TIPO = { libre: 'L', vacaciones: 'V', permiso: 'P', incapacidad: 'I' };
  const enMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const tramo = (a) => { const i = enMin(a.inicia), f = enMin(a.termina); return [i, f > i ? f : f + 1440]; };
  const masDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const lunesDe = (d) => masDias(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const diasDe = (mes) => { const [a, m] = mes.split('-').map(Number); return [...Array(new Date(Date.UTC(a, m, 0)).getUTCDate())].map((_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`); };
  // Los lunes de las semanas que hacen falta para esos días, con la víspera (para ver de dónde sale quien entra el primer día)
  const semanasDe = (dias) => [...new Set([masDias(dias[0], -1), ...dias].map(lunesDe))];

  const codigo = (a) => {
    if (!a) return '';
    if (a.tipo !== 'turno') return DE_TIPO[a.tipo] || '';
    if (a.falto) return 'F';
    if (a.como === 'celador') return a.puesto === 'bomba' ? 'C2' : 'C1';
    const es = (c) => a.inicia === CODIGOS[c].inicia && a.termina === CODIGOS[c].termina;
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
    return PUESTOS.filter((c) => {
      const x = CODIGOS[c], [ini, fin] = tramo(x); let hasta = ini;
      for (const { a, r } of t) if (a.como === x.como && (!x.puesto || (a.puesto || 'parqueadero') === x.puesto) && r[0] <= hasta) hasta = Math.max(hasta, r[1]);
      return hasta < fin;
    });
  };

  const MISMA_HORA = 'Los dos turnos de ese día son a la misma hora';
  // Avisos que no impiden guardar: Map persona|día → [textos]
  const avisos = (agenda, dias, nombre, cuenta = () => true) => {
    const m = new Map(), idx = indice(agenda), poner = (k, t) => m.set(k, [...(m.get(k) || []), t]);
    const l = agenda.filter((a) => trabaja(a) && dias.includes(a.dia) && cuenta(a));
    for (const a of l) {
      const c = codigo(a);
      const otros = PUESTOS.includes(c) ? l.filter((b) => b !== a && b.dia === a.dia && codigo(b) === c) : [];
      if (otros.length) poner(clave(a.persona, a.dia), `${CODIGOS[c].nombre} repetido: también ${otros.map((b) => nombre(b.persona)).join(' y ')}`);
      const k = clave(a.persona, a.dia), par = todos(idx.get(k)).filter(trabaja).map(tramo);
      if (par.length === 2 && !m.get(k)?.includes(MISMA_HORA) && par[0][0] < par[1][1] && par[1][0] < par[0][1]) poner(k, MISMA_HORA);
      const v = todos(idx.get(clave(a.persona, masDias(a.dia, -1)))).find((x) => trabaja(x) && tramo(x)[1] - 1440 >= tramo(a)[0]);
      if (v) {
        poner(clave(a.persona, a.dia), 'Sin descanso: sale de turno y entra enseguida');
        if (dias.includes(v.dia)) poner(clave(v.persona, v.dia), 'Sin descanso: al salir entra otra vez a turno');
      }
    }
    return m;
  };

  const api = { CODIGOS, PUESTOS, codigo, trabaja, horas, clave, indice, todos, tramo, horarioDe, resumen, faltan, avisos, masDias, lunesDe, diasDe, semanasDe };
  if (typeof module !== 'undefined') module.exports = api; else window.ParqTurnos = api;
})();
