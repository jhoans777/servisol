/* Servisol · EDS Servi 10 · Hoja «Horario» del Excel: el cuadro que se entrega a los bomberos, en blanco y grises, con los descansos en amarillo.
   Recibe los datos ya leídos y devuelve la hoja para ParqExcel.libro (js/parqueadero/excel.js).
   dias: [{ dia: 'Miércoles', fecha: '16 dic', sombra: true|false }] (sombra = domingo o festivo)
   filas: [{ nombre, celdas: [{ codigo, tipo: 'turno'|'novedad', tramos: [{ desde: '05:00', hasta: '14:00' }] } | null] }]
   Debajo del número del turno va su hora, pequeña y en gris. novedades: [{ codigo, texto }] es la leyenda de abajo. */
(function (raiz) {
  'use strict';
  const SUAVE = '#f2f2f2', DESCANSO = '#ffff00', NEGRO = '#000000', GRIS = '#737373';
  // '05:00' → 5am, '12:00' → 12m, '13:30' → 1:30pm
  const hora = (h) => {
    const [a, b] = String(h).split(':').map(Number), x = a % 24;
    return `${x % 12 || 12}${b ? `:${String(b).padStart(2, '0')}` : ''}${x === 12 && !b ? 'm' : x < 12 ? 'am' : 'pm'}`;
  };
  // Un renglón por tramo: el turno partido lleva dos
  const horas = (tramos) => (tramos || []).map((t) => `${hora(t.desde)}–${hora(t.hasta)}`).join('\n');
  const hoja = ({ periodo, dias, filas, novedades }) => {
    const sombra = (d) => (d.sombra ? { fondo: SUAVE } : {});
    const celda = (c, d) => {
      const base = { v: c ? c.codigo : '', centro: true, cuadro: true, ...sombra(d) };
      if (!c) return base;
      if (c.tipo !== 'novedad') return { ...base, ajusta: true, debajo: horas(c.tramos) };
      return c.codigo === 'DES' ? { ...base, fondo: DESCANSO, negrita: true } : { ...base, letra: GRIS };
    };
    const partido = filas.some((b) => b.celdas.some((c) => (c?.tramos || []).length > 1));
    return {
      nombre: 'Horario', titulo: 'Horario de turnos', arriba: [[{ v: `EDS Servi 10 · ${periodo}`, letra: GRIS }]],
      alto: 34, fijaNombre: true, imprime: true,
      columnas: [{ t: 'Nombre', ancho: 32, letra: NEGRO, centro: false, cuadro: true },
        ...dias.map((d) => ({ t: `${d.dia}\n${d.fecha}`, ancho: 10.5, letra: NEGRO, ajusta: true, cuadro: true, ...sombra(d) }))],
      filas: [...filas.map((b) => Object.assign([{ v: b.nombre, negrita: true, cuadro: true, ajusta: true }, ...b.celdas.map((c, i) => celda(c, dias[i]))], { alto: partido ? 42 : 34 })),
        ...(novedades.length ? [Object.assign([], { alto: 10 }), Object.assign([{ v: novedades.map((n) => `${n.codigo}: ${n.texto}`).join('   ·   '), letra: GRIS }], { alto: 16 })] : [])],
    };
  };
  // '2027-01-01' → { dia: 'Viernes', fecha: '1 ene' }
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'], MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fechaDia = (f) => ({ dia: DIAS[new Date(f + 'T00:00:00Z').getUTCDay()], fecha: `${+f.slice(8)} ${MESES[+f.slice(5, 7) - 1]}` });
  const api = { hoja, horas, fechaDia, DESCANSO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.S10ExcelCuadro = api;
})(typeof window !== 'undefined' ? window : globalThis);
