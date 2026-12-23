/* Servisol Group · Llenadero → Registrar pago: qué viajes se van a pagar (sin pantalla, se prueba con node).
   Un viaje es un despacho a crédito pendiente: { id, fecha: 'AAAA-MM-DD', placa, m3, valor, abonado }.
   Primero se escoge un grupo (todo, por fechas o por placas) y de ahí se puede quitar cualquiera. */
globalThis.LlenPagoViajes = (() => {
  'use strict';
  const sumar = (f, dias) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
  // Los botones de fechas. La semana va de lunes a hoy
  const rango = (cual, hoy) => {
    if (cual === 'ayer') { const a = sumar(hoy, -1); return [a, a]; }
    if (cual === 'semana') return [sumar(hoy, -((new Date(hoy + 'T12:00:00Z').getUTCDay() + 6) % 7)), hoy];
    return [hoy, hoy];
  };
  // q: { tipo: 'todo' | 'fechas' | 'placas', desde, hasta, placas: Set }. norm iguala la placa
  const grupo = (viajes, q, norm = (p) => p) => viajes.filter((v) => (q.tipo === 'fechas' ? !!q.desde && !!q.hasta && v.fecha >= q.desde && v.fecha <= q.hasta
    : q.tipo === 'placas' ? q.placas.has(norm(v.placa)) : true));
  const debe = (v) => (Number(v.valor) || 0) - (Number(v.abonado) || 0); // lo que falta por pagar de un viaje
  const suma = (l) => l.reduce((a, v) => a + debe(v), 0);
  // Si pagan una parte: cubre del viaje más viejo al más nuevo, igual que web.llen_pagar_viajes.
  // completos: cuántos viajes quedan pagados; parte: el que queda a medias { viaje, paga, debe }
  const repartir = (l, monto) => {
    let queda = monto, completos = 0, parte = null;
    for (const v of l) {
      if (queda <= 0) break;
      const d = debe(v), paga = Math.min(d, queda); queda -= paga;
      if (paga === d) completos++; else parte = { viaje: v, paga, debe: d - paga };
    }
    return { completos, parte };
  };
  const fecha = (f) => String(f || '').split('-').reverse().join('/');
  // "del 21/12/2026" o "del 18/12/2026 al 21/12/2026"
  const dias = (desde, hasta) => (!desde ? '' : desde === hasta || !hasta ? `del ${fecha(desde)}` : `del ${fecha(desde)} al ${fecha(hasta)}`);
  const diasDe = (l) => { const f = l.map((v) => v.fecha).sort(); return dias(f[0], f[f.length - 1]); };
  // El resumen por placa de los viajes escogidos, para el estado de cuenta de un día
  const porPlaca = (l) => {
    const m = new Map();
    for (const v of l) { const p = m.get(v.placa) || { placa: v.placa, viajes: 0, m3: 0, valor: 0 }; p.viajes++; p.m3 += Number(v.m3) || 0; p.valor += debe(v); m.set(v.placa, p); }
    return [...m.values()];
  };
  return { rango, grupo, porPlaca, debe, suma, repartir, dias, diasDe };
})();
if (typeof module !== 'undefined') module.exports = globalThis.LlenPagoViajes;
