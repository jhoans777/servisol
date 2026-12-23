/* Servisol Group · Parqueadero: el Excel de turnos, para leerlo sin explicación: cada casilla dice el turno con palabras.
   Por quincena: el horario, «Día por día» (quién está en cada puesto) y el resumen. Por mes: lo mismo con las dos quincenas y el mes completo.
   Solo arma las hojas; excel.js hace el archivo.
   Se cuentan turnos, no horas: cada uno va completo al día en que empieza, igual que en el cuadro de la página (turnos.js). */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const T = nodo ? require('./turnos.js') : raiz.ParqTurnos;
  const LET = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], LARGO = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'], ROJO = { fondo: '#fde8e8', letra: '#7a1016' };
  const N = '#16252b';
  // código → [texto en la casilla, qué es, fondo, letra]
  const COD = {
    D: ['Día', 'Empleado de día', '#ffe08a', N], N: ['Noche', 'Empleado de noche', '#a9bdee', N], C1: ['Celador P', 'Celador del parqueadero, de noche', '#bfeadf', N], C2: ['Celador B', 'Celador de la bomba (Servi 10), de noche', '#fbc9a4', N],
    C3: ['Cel. P día', 'Celador del parqueadero, de día', '#e6f3a8', N], C4: ['Cel. B día', 'Celador de la bomba (Servi 10), de día', '#ffd3d8', N],
    L: ['Descansa', 'Día de descanso', '#eceff0', '#5b6a70'], V: ['Vacaciones', 'Vacaciones', '#b5dfa0', N], P: ['Permiso', 'Permiso', '#dfc8f5', N], F: ['No vino', 'Faltó al turno', '#c5161d', '#ffffff'], I: ['Incapac.', 'Incapacidad', '#dcc3ab', N], X: ['', 'Otro turno', '#e8dfb0', N],
  };
  const letra = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;

  const { festivo } = T, domFest = (d) => letra(d) === 6 || festivo(d);

  /* gente: [{ id, nombre, fijo }] (fijo: nombre de su turno fijo o ''). horarios: el catálogo. textoHoras(h): "6 a. m. a 6 p. m." cuenta(a): si ese turno cubre.
     qui: 1 o 2 para una sola quincena; 0 para el mes */
  const hojas = ({ mes, qui = 0, titulo, gente, agenda, textoHoras, cuenta }) => {
    const idx = T.indice(agenda), todos = T.diasDe(mes), fin = todos.length;
    const pinta = (c, v) => ({ v: v ?? COD[c][0], fondo: COD[c][2], letra: COD[c][3], negrita: c !== 'L', encoge: true });
    const de = (p, d) => T.todos(idx.get(T.clave(p.id, d))), texto = (x) => (T.codigo(x) === 'X' ? x.horario : COD[T.codigo(x)][0]);
    const casilla = (l) => (!l.length ? '' : pinta(T.codigo(l[0]), l.map(texto).join(' + ')));
    const quien = (p) => (p.fijo ? `${p.nombre} (fijo)` : p.nombre), n = (t, ancho = 9) => ({ t, tipo: 'decimal', ancho }), num = (v, negrita) => ({ v, centro: true, negrita });
    const NOV = [['V', 'Vacaciones', 11], ['P', 'Permisos', 10], ['F', 'Faltas', 9], ['I', 'Incapacidad', 12]];
    const hoja = (nombre, sub, x) => ({ nombre, titulo: `${titulo} · ${sub}`, imprime: true, ...x, columnas: x.columnas.map((c) => ({ fondo: '#0b5d63', letra: '#ffffff', ...c })) }); // con color quedan centrados
    // Las novedades solo salen si alguien las tuvo
    const novedades = (dias) => NOV.filter(([c]) => gente.some((p) => T.resumen(idx, p.id, dias)[c]));

    // Los puestos que se piden esos días y los que alguien tenga
    const puestos = (dias) => ['D', 'C3', 'C4', 'N', 'C1', 'C2'].filter((c) => dias.some((d) => T.puestosDe(d).includes(c)) || agenda.some((a) => dias.includes(a.dia) && T.codigo(a) === c));

    const cuadro = (nombre, sub, dias) => {
      const usa = new Set(agenda.filter((a) => dias.includes(a.dia)).map(T.codigo)), nov = novedades(dias);
      const ley = puestos(dias).map((c) => [pinta(c), `${COD[c][1]}, ${textoHoras(T.CODIGOS[c])}`]);
      const ley2 = [...['L', 'V', 'P', 'F', 'I'].filter((c) => c === 'L' || usa.has(c)).map((c) => [pinta(c), COD[c][1]]), ...(usa.has('X') ? [[pinta('X', 'Otro'), 'Turno de otra duración']] : []), [{ v: 'Dom 1', ...ROJO, negrita: true }, 'Domingo o festivo']];
      const arriba = [];
      for (let i = 0; i < Math.max(ley.length, ley2.length); i++) { const f = []; if (ley[i]) [f[0], f[1]] = ley[i]; if (ley2[i]) [f[7], f[8]] = ley2[i]; arriba.push(f); }
      return hoja(nombre, sub, {
        arriba, alto: 22, fijaNombre: true,
        columnas: [{ t: 'Nombre', ancho: 24 }, ...dias.map((d) => ({ t: `${LET[letra(d)]} ${Number(d.slice(8))}`, ancho: 10, ...(domFest(d) ? ROJO : {}) })), n('Turnos'), n('Descansos', 11), ...nov.map(([, t, w]) => n(t, w))],
        filas: [...gente.map((p) => {
          const r = T.resumen(idx, p.id, dias);
          return [{ v: quien(p), negrita: true, encoge: true }, ...dias.map((d) => casilla(de(p, d))), num(r.turnos, true), num(r.L), ...nov.map(([c]) => num(r[c]))];
        }), [{ v: '¿Todo cubierto?', negrita: true, encoge: true }, ...dias.map((d) => { const f = T.faltan(agenda, d, cuenta).length; return f ? { v: `${f > 1 ? 'Faltan' : 'Falta'} ${f}`, ...ROJO, negrita: true } : { v: 'Sí', centro: true, letra: '#1d7a49', negrita: true }; })]],
      });
    };

    // Un renglón por día: quién está en cada puesto y quién descansa
    const porDia = (sub, dias) => {
      const PU = puestos(dias);
      const hay = (c) => gente.some((p) => dias.some((d) => de(p, d).some((a) => c.includes(T.codigo(a))))), otros = hay(['X']), fuera = hay(['V', 'P', 'F', 'I']);
      return hoja('Día por día', sub, {
        columnas: [{ t: 'Fecha', ancho: 17 }, ...PU.map((c) => ({ t: { D: 'Día', N: 'Noche', C1: 'Celador parqueadero (noche)', C2: 'Celador bomba (noche)', C3: 'Celador parqueadero (día)', C4: 'Celador bomba (día)' }[c], ancho: 27, fondo: COD[c][2], letra: COD[c][3] })), ...(otros ? [{ t: 'Otros turnos', ancho: 24 }] : []), { t: 'Descansan', ancho: 44, fondo: COD.L[2], letra: N }, ...(fuera ? [{ t: 'No están', ancho: 34 }] : [])],
        filas: dias.map((d) => {
          const falta = T.faltan(agenda, d, cuenta), con = (c) => gente.filter((p) => de(p, d).some((a) => T.codigo(a) === c));
          const nota = (c, f) => con(c).map((p) => `${p.nombre} (${f(p, c)})`);
          return [{ v: `${LARGO[letra(d)]} ${Number(d.slice(8))}`, negrita: true, ajusta: true, ...(domFest(d) ? { ...ROJO, centro: false } : {}) },
            ...PU.map((c) => { const l = con(c).map((p) => p.nombre); return falta.includes(c) ? { v: [...l, 'FALTA'].join(', '), ...ROJO, negrita: true, ajusta: true } : { v: l.join(', '), centro: true, ajusta: true }; }),
            ...(otros ? [{ v: nota('X', (p) => de(p, d).filter((a) => T.codigo(a) === 'X').map((a) => a.horario).join(' y ')).join(', '), ajusta: true }] : []),
            { v: con('L').map((p) => p.nombre).join(', '), ajusta: true },
            ...(fuera ? [{ v: ['V', 'P', 'F', 'I'].flatMap((c) => nota(c, () => COD[c][1].toLowerCase())).join(', '), ajusta: true }] : [])];
        }),
      });
    };

    const resumen = (sub, dias) => {
      const nov = novedades(dias), l = (p) => dias.flatMap((d) => de(p, d).filter(T.trabaja).map((a) => [d, T.codigo(a)]));
      return hoja('Resumen', sub, {
        alto: 22, columnas: [{ t: 'Nombre', ancho: 28 }, n('Turnos'), n('Descansos', 11), ...puestos(dias).map((c) => n(...{ D: ['Día'], N: ['Noche', 10], C1: ['Celador parqueadero', 21], C2: ['Celador bomba', 15], C3: ['Celador parqueadero de día', 27], C4: ['Celador bomba de día', 22] }[c])), n('Domingos y festivos', 20), ...nov.map(([, t, w]) => n(t, w))],
        filas: gente.map((p) => {
          const r = T.resumen(idx, p.id, dias), t = l(p), k = (c) => num(t.filter((x) => x[1] === c).length);
          return [{ v: p.fijo ? `${p.nombre} (fijo: ${p.fijo})` : p.nombre, negrita: true, encoge: true }, num(r.turnos, true), num(r.L), ...puestos(dias).map(k), num(t.filter(([d]) => domFest(d)).length), ...nov.map(([c]) => num(r[c]))];
        }),
      });
    };

    const Q = [['1 al 15', todos.slice(0, 15)], [`16 al ${fin}`, todos.slice(15)]];
    if (qui) { const [s, d] = Q[qui - 1]; return [cuadro('Horario', s, d), porDia(s, d), resumen(s, d)]; }
    return [...Q.map(([s, d]) => cuadro(s, s, d)), porDia('mes completo', todos), resumen('mes completo', todos), cuadro('Mes', 'mes completo', todos)];
  };

  const api = { hojas, festivo, domFest };
  if (nodo) module.exports = api; else raiz.ParqExcelTurnos = api;
})(typeof window !== 'undefined' ? window : globalThis);
