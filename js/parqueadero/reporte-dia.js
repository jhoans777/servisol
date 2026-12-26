/* Servisol Group · Parqueadero: el mensaje de WhatsApp con el reporte (sin pantalla).
   dia: lo manda el gerente o el administrador desde Cierre del día. turno: lo manda el empleado al cerrar, para el grupo.
   Las transferencias van una por una con su referencia, para buscarlas en el banco y en las fotos del grupo. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const C = nodo ? require('./cobro.js') : raiz.ParqCobro;
  const TZ = { timeZone: 'America/Bogota' };
  const plata = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(Number(n || 0)).toLocaleString('es-CO');
  const hora = (t) => new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');
  const total = (l) => l.reduce((s, x) => s + Number(x.valor || 0), 0);
  const ESTADO = { llego: '✅ llegó', no_llego: '❌ no llegó' };

  // x: { que, placa, carros, valor, en, referencia, foto, estado, repetida }
  const renglon = (x, conEstado) => `• ${hora(x.en)} ${C.mostrar(x.placa)}${x.carros > 1 ? ` y ${x.carros - 1} más` : ''} ${plata(x.valor)}${x.que === 'mes' ? ' (mensualidad)' : ''}`
    + `${x.referencia ? ` ref. ${x.referencia}` : x.foto ? ' con foto' : ' sin referencia'}${x.repetida ? ' ⚠️ repetida' : ''}${conEstado ? ` ${ESTADO[x.estado] || '⏳ por revisar'}` : ''}`;
  const transferencias = (l, conEstado) => !l.length ? ['No hubo transferencias.'] : [`*Transferencias: ${l.length} por ${plata(total(l))}*`, ...[...l].sort((a, b) => Date.parse(a.en) - Date.parse(b.en)).map((x) => renglon(x, conEstado))];

  /* turnos: [{ quien, franja, efectivo, transferencias, tarjeta, gastos, pendiente }]; admin: { efectivo, transferencias, tarjeta }; revisar: textos */
  const dia = ({ fecha, turnos, admin, transfer, revisar = [] }) => {
    const s = (k) => turnos.reduce((t, x) => t + Number(x[k] || 0), 0) + Number(admin?.[k] || 0);
    return [`*Parqueadero · ${fecha}*`, `Total cobrado: *${plata(s('efectivo') + s('transferencias') + s('tarjeta'))}*`,
      `Efectivo ${plata(s('efectivo'))} · Transferencia ${plata(s('transferencias'))}${s('tarjeta') ? ` · Tarjeta ${plata(s('tarjeta'))}` : ''}`, ...(s('gastos') ? [`Gastos ${plata(s('gastos'))}`] : []), '',
      ...turnos.map((t) => `${t.franja ? t.franja + ', ' : ''}${t.quien}: ${plata(Number(t.efectivo) + Number(t.transferencias) + Number(t.tarjeta || 0))}${t.pendiente > 0 ? ` (falta consignar ${plata(t.pendiente)})` : ''}`),
      ...(admin && Number(admin.efectivo) + Number(admin.transferencias) + Number(admin.tarjeta) ? [`Administración y gerencia: ${plata(Number(admin.efectivo) + Number(admin.transferencias) + Number(admin.tarjeta))}`] : []),
      '', ...transferencias(transfer, true), ...(revisar.length ? ['', '*Para revisar*', ...revisar.map((x) => `• ${x}`)] : [])].join('\n');
  };
  const turno = ({ nombre, quien, efectivo, transferencias: tr, tarjeta, gastos, consignado, pendiente, transfer }) => [`*Parqueadero · ${nombre}*`, quien,
    `Efectivo ${plata(efectivo)} · Transferencia ${plata(tr)}${Number(tarjeta) ? ` · Tarjeta ${plata(tarjeta)}` : ''}${Number(gastos) ? ` · Gastos ${plata(gastos)}` : ''}`,
    `Consignado ${plata(consignado)}${pendiente ? ` · ${pendiente > 0 ? 'Faltó' : 'Sobró'} ${plata(Math.abs(pendiente))}` : ''}`, '', ...transferencias(transfer, false)].join('\n');
  const enlace = (texto) => `https://wa.me/?text=${encodeURIComponent(texto)}`; // sin número: WhatsApp pregunta a qué chat o grupo

  const api = { dia, turno, enlace, total };
  if (nodo) module.exports = api; else raiz.ParqReporteDia = api;
})(typeof window !== 'undefined' ? window : globalThis);
