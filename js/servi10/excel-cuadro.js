/* Servisol · EDS Servi 10 · Hoja «Horario» del Excel: el cuadro que se entrega a los bomberos, en blanco y grises.
   Recibe los datos ya leídos y devuelve la hoja para ParqExcel.libro (js/parqueadero/excel.js).
   dias: [{ dia: 'Mié', num: 16, sombra: true|false }] (sombra = domingo o festivo)
   filas: [{ nombre, celdas: [{ codigo, tipo: 'turno'|'novedad', tramos: [{ desde: '05:00', hasta: '14:00' }] } | null] }]
   Debajo del número del turno va su hora, pequeña y en gris. novedades: [{ codigo, texto }] es la leyenda de abajo. */
(function (raiz) {
  'use strict';
  const SUAVE = '#f2f2f2', DESCANSO = '#d9d9d9', NEGRO = '#000000', GRIS = '#737373';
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
      alto: 32, fijaNombre: true, imprime: true,
      columnas: [{ t: 'Nombre', ancho: 32, letra: NEGRO, centro: false, cuadro: true },
        ...dias.map((d) => ({ t: `${d.dia}\n${d.num}`, ancho: 8, letra: NEGRO, ajusta: true, cuadro: true, ...sombra(d) }))],
      filas: [...filas.map((b) => Object.assign([{ v: b.nombre, negrita: true, cuadro: true, ajusta: true }, ...b.celdas.map((c, i) => celda(c, dias[i]))], { alto: partido ? 42 : 34 })),
        ...(novedades.length ? [Object.assign([], { alto: 10 }), Object.assign([{ v: novedades.map((n) => `${n.codigo}: ${n.texto}`).join('   ·   '), letra: GRIS }], { alto: 16 })] : [])],
    };
  };
  const api = { hoja, horas };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.S10ExcelCuadro = api;
})(typeof window !== 'undefined' ? window : globalThis);
