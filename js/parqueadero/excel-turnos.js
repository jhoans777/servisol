/* Servisol Group · Parqueadero: el Excel de turnos, para mostrárselo a los empleados: la hoja del horario tiene un día por columna y cada cuadro dice
   el nombre, el puesto y de qué hora a qué hora es; los descansos van en amarillo (el formato que usa la empresa).
   Solo hay dos puestos: Parqueadero y Celador (el de la bomba). Un celador que estaba en el parqueadero (diciembre de 2026) sale como Parqueadero.
   Por quincena: el horario, «Día por día» (quién está en cada puesto) y el resumen. Por mes: un horario por quincena, y lo demás del mes completo.
   Solo arma las hojas; excel.js hace el archivo.
   Se cuentan turnos, no horas: cada uno va completo al día en que empieza, igual que en el cuadro de la página (turnos.js). */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const T = nodo ? require('./turnos.js') : raiz.ParqTurnos;
  const LARGO = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'], ROJO = { fondo: '#fde8e8', letra: '#7a1016' };
  const N = '#16252b';
  // código → [texto del cuadro, nombre de la novedad, fondo, letra]. A los turnos se les pone la hora debajo
  const COD = {
    D: ['Parqueadero', '', '#ffe08a', N], N: ['Parqueadero', '', '#a9bdee', N], C2: ['Celador', '', '#fbc9a4', N], C4: ['Celador', '', '#ffd3d8', N],
    L: ['Descansa', 'Día de descanso', '#eceff0', '#5b6a70'], V: ['Vacaciones', 'Vacaciones', '#b5dfa0', N], P: ['Permiso', 'Permiso', '#dfc8f5', N], F: ['No vino', 'Faltó al turno', '#c5161d', '#ffffff'], I: ['Incapacidad', 'Incapacidad', '#dcc3ab', N], X: ['', 'Otro turno', '#e8dfb0', N],
  };
  const cod = (a) => { const c = T.codigo(a); return { C1: 'N', C3: 'D' }[c] || c; };
  const hora = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`; };
  const horas = (h) => `${hora(h.inicia)} a ${hora(h.termina)}`;
  const puestoY = (c, sep = ' ') => COD[c][0] + sep + horas(T.CODIGOS[c]); // "Celador 6 pm a 6 am"
  const letra = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;

  const { festivo } = T, domFest = (d) => letra(d) === 6 || festivo(d);

  /* gente: [{ id, nombre, fijo }] (fijo: nombre de su turno fijo o ''). horarios: el catálogo. cuenta(a): si ese turno cubre.
     qui: 1 o 2 para una sola quincena; 0 para el mes */
  const hojas = ({ mes, qui = 0, titulo, gente, agenda, cuenta }) => {
    const idx = T.indice(agenda), todos = T.diasDe(mes), fin = todos.length;
    const texto = (x, sep = '\n', hs = horas) => { const c = cod(x); return (c === 'X' ? (T.lugar(x) === 'bomba' ? 'Celador' : 'Parqueadero') : COD[c][0]) + (T.trabaja(x) ? sep + hs(x) : ''); };
    const de = (p, d) => T.todos(idx.get(T.clave(p.id, d)));
    const n = (t, ancho = 9) => ({ t, tipo: 'decimal', ancho }), num = (v, negrita) => ({ v, centro: true, negrita });
    const NOV = [['V', 'Vacaciones', 11], ['P', 'Permisos', 10], ['F', 'Faltas', 9], ['I', 'Incapacidad', 12]];
    const hoja = (nombre, sub, x) => ({ nombre, titulo: `${titulo} · ${sub}`, imprime: true, ...x, columnas: x.columnas.map((c) => ({ fondo: '#0b5d63', letra: '#ffffff', ...c })) }); // con color quedan centrados
    // Las novedades solo salen si alguien las tuvo
    const novedades = (dias) => NOV.filter(([c]) => gente.some((p) => T.resumen(idx, p.id, dias)[c]));

    // Los puestos que se piden esos días y los que alguien tenga
    const puestos = (dias) => ['D', 'C4', 'N', 'C2'].filter((c) => dias.some((d) => T.puestosDe(d).includes(c)) || agenda.some((a) => dias.includes(a.dia) && cod(a) === c));

    // El horario: un día por columna; en cada cuadro el nombre, el puesto y la hora
    const cuadro = (nombre, sub, dias) => {
      const reloj = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }, hs = (h) => `${reloj(h.inicia)} A ${reloj(h.termina)}`;
      const casilla = (p, d) => {
        const l = de(p, d), c = l.length ? cod(l[0]) : '', color = c === 'L' ? { fondo: '#ffff00' } : 'VPFI'.includes(c) && c ? { fondo: COD[c][2], letra: COD[c][3] } : {};
        const dice = !l.length ? 'Sin turno' : c === 'L' ? 'Descanso' : l.map((x) => texto(x, '\n', hs)).join('\n');
        return { v: `${p.nombre}\n${dice}`.toUpperCase(), ajusta: true, borde: true, centro: false, ...color };
      };
      const ancho = Math.max(19, ...gente.map((p) => p.nombre.length * 1.25 + 1)); // que el nombre quepa en un renglón
      return { nombre, titulo: `${titulo} · ${sub}`, imprime: true, alto: 18,
        columnas: dias.map((d) => ({ t: LARGO[letra(d)].toUpperCase(), ancho, fondo: '#8ea9db', letra: '#000000', borde: true })),
        filas: [dias.map((d) => ({ v: d.split('-').reverse().join('/'), borde: true, centro: true, negrita: true })),
          ...gente.map((p) => Object.assign(dias.map((d) => casilla(p, d)), dias.some((d) => de(p, d).length > 1) ? { alto: 78 } : { alto: 48 }))] }; // dos turnos el mismo día: cinco renglones
    };

    // Un renglón por día: quién está en cada puesto y quién descansa
    const porDia = (sub, dias) => {
      const PU = puestos(dias);
      const hay = (c) => gente.some((p) => dias.some((d) => de(p, d).some((a) => c.includes(cod(a))))), otros = hay(['X']), fuera = hay(['V', 'P', 'F', 'I']);
      return hoja('Día por día', sub, {
        columnas: [{ t: 'Fecha', ancho: 17 }, ...PU.map((c) => ({ t: puestoY(c), ancho: 27, fondo: COD[c][2], letra: COD[c][3] })), ...(otros ? [{ t: 'Otros turnos', ancho: 24 }] : []), { t: 'Descansan', ancho: 44, fondo: COD.L[2], letra: N }, ...(fuera ? [{ t: 'No están', ancho: 34 }] : [])],
        filas: dias.map((d) => {
          const falta = T.faltan(agenda, d, cuenta), con = (c) => gente.filter((p) => de(p, d).some((a) => cod(a) === c));
          const nota = (c, f) => con(c).map((p) => `${p.nombre} (${f(p, c)})`);
          return [{ v: `${LARGO[letra(d)]} ${Number(d.slice(8))}`, negrita: true, ajusta: true, ...(domFest(d) ? { ...ROJO, centro: false } : {}) },
            ...PU.map((c) => { const l = con(c).map((p) => p.nombre); return falta.includes(c) ? { v: [...l, 'FALTA'].join(', '), ...ROJO, negrita: true, ajusta: true } : { v: l.join(', '), centro: true, ajusta: true }; }),
            ...(otros ? [{ v: nota('X', (p) => de(p, d).filter((a) => cod(a) === 'X').map((a) => texto(a, ' ')).join(' y ')).join(', '), ajusta: true }] : []),
            { v: con('L').map((p) => p.nombre).join(', '), ajusta: true },
            ...(fuera ? [{ v: ['V', 'P', 'F', 'I'].flatMap((c) => nota(c, () => COD[c][1].toLowerCase())).join(', '), ajusta: true }] : [])];
        }),
      });
    };

    const resumen = (sub, dias) => {
      const nov = novedades(dias), l = (p) => dias.flatMap((d) => de(p, d).filter(T.trabaja).map((a) => [d, cod(a)]));
      return hoja('Resumen', sub, {
        alto: 22, columnas: [{ t: 'Nombre', ancho: 28 }, n('Turnos'), n('Descansos', 11), ...puestos(dias).map((c) => n(puestoY(c), 25)), n('Domingos y festivos', 20), ...nov.map(([, t, w]) => n(t, w))],
        filas: gente.map((p) => {
          const r = T.resumen(idx, p.id, dias), t = l(p), k = (c) => num(t.filter((x) => x[1] === c).length);
          return [{ v: p.fijo ? `${p.nombre} (fijo: ${p.fijo})` : p.nombre, negrita: true, encoge: true }, num(r.turnos, true), num(r.L), ...puestos(dias).map(k), num(t.filter(([d]) => domFest(d)).length), ...nov.map(([c]) => num(r[c]))];
        }),
      });
    };

    const Q = [['1 al 15', todos.slice(0, 15)], [`16 al ${fin}`, todos.slice(15)]];
    if (qui) { const [s, d] = Q[qui - 1]; return [cuadro('Horario', s, d), porDia(s, d), resumen(s, d)]; }
    return [...Q.map(([s, d]) => cuadro(s, s, d)), porDia('mes completo', todos), resumen('mes completo', todos)];
  };

  const api = { hojas, festivo, domFest };
  if (nodo) module.exports = api; else raiz.ParqExcelTurnos = api;
})(typeof window !== 'undefined' ? window : globalThis);
