/* Servisol Group · Parqueadero: el Excel de turnos, con los colores y la leyenda del de Servi 10.
   Hojas: 1.ª quincena, 2.ª quincena, el mes completo y los códigos. Solo arma las hojas; excel.js hace el archivo.
   Las horas van completas al día en que empieza el turno, igual que en el cuadro de la página (turnos.js). */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const T = nodo ? require('./turnos.js') : raiz.ParqTurnos;
  const LET = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], ROJO = { fondo: '#fde8e8', letra: '#7a1016' };
  const N = '#16252b', B = '#ffffff';
  // código → [texto en la casilla, qué es, fondo, letra]
  const COD = {
    D: ['D', 'Día', '#f6c343', N], N: ['N', 'Noche', '#1f3b73', B], C1: ['Cel P', 'Celador del parqueadero', '#4a90d9', B], C2: ['Cel B', 'Celador de la bomba (Servi 10)', '#e0762f', B],
    L: ['L', 'Descanso', '#e3e8ea', N], V: ['V', 'Vacaciones', '#2e9e64', B], P: ['P', 'Permiso', '#7e22ce', B], F: ['F', 'Falta / No vino', '#c5161d', B], I: ['Inc', 'Incapacidad', '#a86c3a', B], X: ['', 'Otro turno', '#14878c', B],
  };
  const DOBLE = ['#5b3a8c', B]; // dos turnos el mismo día
  const letra = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;

  // Festivos de Colombia: los mismos del cuadro de Servi 10 (Ley 51 de 1983: varios pasan al lunes)
  const guardados = {};
  const festivos = (anio) => {
    if (guardados[anio]) return guardados[anio];
    const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
      h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const f2 = (x, y) => `${anio}-${String(x).padStart(2, '0')}-${String(y).padStart(2, '0')}`, mas = T.masDias, lunes = (s) => mas(s, (7 - letra(s)) % 7);
    const pascua = f2(Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
    return (guardados[anio] = new Set([f2(1, 1), f2(5, 1), f2(7, 20), f2(8, 7), f2(12, 8), f2(12, 25), mas(pascua, -3), mas(pascua, -2), mas(pascua, 43), mas(pascua, 64), mas(pascua, 71),
      ...[[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([x, y]) => lunes(f2(x, y)))]));
  };
  const festivo = (d) => festivos(Number(d.slice(0, 4))).has(d), domFest = (d) => letra(d) === 6 || festivo(d);

  /* gente: [{ id, nombre, fijo }] (fijo: nombre de su turno fijo o ''). horarios: el catálogo. textoHoras(h): "6 a. m. a 6 p. m." cuenta(a): si ese turno cubre */
  const hojas = ({ mes, titulo, gente, agenda, horarios, textoHoras, cuenta }) => {
    const idx = T.indice(agenda), todos = T.diasDe(mes), pinta = (c, v) => ({ v: v ?? COD[c][0], fondo: COD[c][2], letra: COD[c][3], negrita: true });
    const casilla = (a) => {
      const l = T.todos(a); if (!l.length) return '';
      const t = (x) => (T.codigo(x) === 'X' ? x.horario : COD[T.codigo(x)][0]);
      return l.length > 1 ? { v: l.map(t).join(' + '), fondo: DOBLE[0], letra: DOBLE[1], negrita: true } : pinta(T.codigo(l[0]), t(l[0]));
    };
    const usa = new Set(agenda.filter((a) => todos.includes(a.dia)).map(T.codigo));
    const turnos = ['D', 'N', 'C1', 'C2', ...(usa.has('X') ? ['X'] : [])], nov = ['L', 'V', 'P', 'F', ...(usa.has('I') ? ['I'] : [])];
    const n = (t, ancho = 10) => ({ t, tipo: 'decimal', ancho });
    const cuadro = (nombre, sub, dias) => {
      const colN = 8, arriba = [Object.assign([], { 0: { v: 'Turnos', negrita: true }, [colN]: { v: 'Novedades', negrita: true } })];
      for (let i = 0; i < Math.max(turnos.length, nov.length); i++) {
        const f = [], t = turnos[i], v = nov[i];
        if (t) { f[0] = pinta(t, COD[t][0] ? `${COD[t][0]} · ${COD[t][1]}` : COD[t][1]); f[1] = T.CODIGOS[t] ? `${textoHoras(T.CODIGOS[t])} (12 h)` : 'Ver la hoja Códigos'; }
        if (v) { f[colN] = pinta(v); f[colN + 1] = COD[v][1]; }
        arriba.push(f);
      }
      return {
        nombre, titulo: `${titulo} · ${sub}`, arriba,
        columnas: [{ t: 'Nombre', ancho: 36 }, ...dias.map((d) => ({ t: `${LET[letra(d)]} ${Number(d.slice(8))}${festivo(d) ? ' F' : ''}`, ancho: 9, ...(domFest(d) ? ROJO : {}) })),
          n('Horas'), n('Turnos'), n('De día'), n('De noche'), n('Celador'), n('Dom/Festivo', 12), n('Descansos', 11), n('Vacaciones', 11), n('Permisos'), n('Faltas'), n('Incapacidad', 12)],
        filas: [...gente.map((p) => {
          const r = T.resumen(idx, p.id, dias), df = dias.filter(domFest).reduce((t, d) => t + T.todos(idx.get(T.clave(p.id, d))).filter(T.trabaja).length, 0);
          return [p.fijo ? `${p.nombre} (fijo: ${p.fijo})` : p.nombre, ...dias.map((d) => casilla(idx.get(T.clave(p.id, d)))), { v: r.horas, negrita: true }, r.turnos, r.D, r.N, r.C, df, r.L, r.V, r.P, r.F, r.I];
        }), ['Cobertura (4 por día)', ...dias.map((d) => { const f = T.faltan(agenda, d, cuenta); return f.length ? { v: f.length > 1 ? `Faltan ${f.length}` : `F. ${COD[f[0]][0]}`, ...ROJO, negrita: true } : { v: 'OK', centro: true }; })]],
      };
    };
    const fin = todos.length;
    return [cuadro('1 al 15', '1 al 15', todos.slice(0, 15)), cuadro(`16 al ${fin}`, `16 al ${fin}`, todos.slice(15)), cuadro('Mes', 'mes completo', todos),
      { nombre: 'Códigos', columnas: [{ t: 'Código', ancho: 12 }, { t: 'Qué es', ancho: 32 }, { t: 'Horario', ancho: 26 }, n('Horas')],
        filas: [...['D', 'N', 'C1', 'C2'].map((c) => [pinta(c), COD[c][1], textoHoras(T.CODIGOS[c]), 12]),
          ...horarios.filter((h) => !['D', 'N', 'C1'].some((c) => T.horarioDe(horarios, c)?.id === h.id)).map((h) => [pinta('X', h.nombre), 'Otro turno', textoHoras(h), T.horas({ ...h, tipo: 'turno' })]),
          ...['L', 'V', 'P', 'F', 'I'].map((c) => [pinta(c), COD[c][1]])] }];
  };

  const api = { hojas, festivo, domFest };
  if (nodo) module.exports = api; else raiz.ParqExcelTurnos = api;
})(typeof window !== 'undefined' ? window : globalThis);
