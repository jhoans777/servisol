/* Servisol · EDS Servi 10 · Hoja «Horario» del Excel: el cuadro que se entrega a los bomberos, en blanco y grises.
   Recibe los datos ya leídos y devuelve la hoja para ParqExcel.libro (js/parqueadero/excel.js).
   dias: [{ dia: 'Mié', num: 16, sombra: true|false }] (sombra = domingo o festivo)
   filas: [{ nombre, celdas: [{ codigo, tipo: 'turno'|'novedad' } | null] }]
   turnos: [{ codigo, horario }] y novedades: [{ codigo, texto }] son la leyenda de abajo. */
(function (raiz) {
  'use strict';
  const SUAVE = '#f2f2f2', DESCANSO = '#d9d9d9', NEGRO = '#000000', GRIS = '#737373';
  const hoja = ({ periodo, dias, filas, turnos, novedades }) => {
    const sombra = (d) => (d.sombra ? { fondo: SUAVE } : {});
    const celda = (c, d) => {
      const base = { v: c ? c.codigo : '', centro: true, linea: true, ...sombra(d) };
      if (!c || c.tipo !== 'novedad') return base;
      return c.codigo === 'DES' ? { ...base, fondo: DESCANSO, negrita: true } : { ...base, letra: GRIS };
    };
    const colN = Math.max(8, dias.length - 5); // columna de las novedades en la leyenda
    const leyenda = [];
    for (let i = 0; i < Math.max(turnos.length, novedades.length); i++) {
      const f = ['', ''], t = turnos[i], n = novedades[i];
      if (t) { f[0] = { v: `Turno ${t.codigo}`, negrita: true }; f[1] = t.horario; }
      if (n) { while (f.length < colN) f.push(''); f[colN] = { v: n.codigo, negrita: true }; f[colN + 1] = n.texto; }
      leyenda.push(Object.assign(f, { alto: 16 }));
    }
    return {
      nombre: 'Horario', titulo: 'Horario de turnos', arriba: [[{ v: `EDS Servi 10 · ${periodo}`, letra: GRIS }]],
      alto: 32, fijaNombre: true, imprime: true,
      columnas: [{ t: 'Nombre', ancho: 24, letra: NEGRO, centro: false, linea: true },
        ...dias.map((d) => ({ t: `${d.dia}\n${d.num}`, ancho: 6.5, tipo: 'decimal', letra: NEGRO, ajusta: true, linea: true, ...sombra(d) }))],
      filas: [...filas.map((b) => [{ v: b.nombre, negrita: true, linea: true, encoge: true }, ...b.celdas.map((c, i) => celda(c, dias[i]))]),
        Object.assign([], { alto: 16 }),
        ...(leyenda.length ? [Object.assign([{ v: 'Horas de cada turno', negrita: true }], { alto: 16 })] : []), ...leyenda],
    };
  };
  const api = { hoja };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.S10ExcelCuadro = api;
})(typeof window !== 'undefined' ? window : globalThis);
