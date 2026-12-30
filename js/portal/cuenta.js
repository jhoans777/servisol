/* Servisol Group · Portal: cómo se dibuja la cuenta de un cliente
   Lo usan la página del cliente (js/clientes/app.js) y «Revisar cuenta» (js/portal/app.js), para que el encargado
   apruebe exactamente lo que el cliente va a ver. Solo dibuja: las cifras vienen hechas del servidor (supabase/102). */
(function (raiz) {
  'use strict';
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  const plata = (n) => `$ ${Math.round(Number(n || 0)).toLocaleString('es-CO')}`;
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fecha = (f) => { const [a, m, d] = String(f || '').slice(0, 10).split('-').map(Number); return a && m && d ? `${d} ${MESES[m - 1]} ${a}` : ''; }; // sin pasar por la hora: no se corre un día
  const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const placa = (p) => String(p || '').replace(/^([A-Z]{3})(\w{3})$/, '$1-$2');
  const MEDIOS = { efectivo: 'Efectivo', transferencia: 'Transferencia', consignacion: 'Consignación', nequi: 'Nequi', 'Nota de ajuste': 'Ajuste' };
  const VISTAS = { entregas: [['todo', 'Todos'], ['debe', 'Por pagar'], ['abonos', 'Abonos']], llenadero: [['todo', 'Viajes'], ['debe', 'Por pagar'], ['abonos', 'Pagos']] };
  const VACIO = { entregas: { todo: 'Todavía no hay servicios.', debe: 'No tiene servicios por pagar.', abonos: 'Todavía no hay abonos.' }, llenadero: { todo: 'Todavía no hay viajes a crédito.', debe: 'No tiene viajes por pagar.', abonos: 'Todavía no hay pagos.' } };

  // [texto, color] o null si la cuenta no se muestra
  const estado = (x, dia = hoy()) => {
    if (!('valor' in x)) return null;
    if (x.valor == null) return ['Precio por confirmar', 'co'];
    if (Number(x.saldo) <= 0) return ['Pagado', 'ok'];
    if (x.vence && x.vence < dia) return ['Vencido', 'mal'];
    return [Number(x.saldo) < Number(x.valor) ? `Faltan ${plata(x.saldo)}` : 'Por pagar', 'cr'];
  };
  const cosas = (x) => (x.items || []).map((i) => `${i.servicio}: ${num(i.cantidad)} ${i.unidad || ''}`.trim()).join(' · ');
  const titulo = (m, x) => (m === 'llenadero' ? `${num(x.m3)} m³ · ${placa(x.placa)}` : !x.id ? 'Saldo anterior' : x.numero ? `Servicio No. ${x.numero}` : `Servicio ${x.provisional || ''}`.trim());
  const detalle = (m, x) => (m === 'llenadero' ? [fecha(x.fecha), x.numero && `Remisión ${x.numero}`] : [fecha(x.fecha), cosas(x)]).filter(Boolean).join(' · ');
  // tocar: los servicios abren su detalle (solo en la página del cliente)
  const fila = (m, ver, x, tocar = false, dia) => {
    if (ver === 'abonos') return `<div class="cta-f"><span><b>${esc(MEDIOS[x.medio] || x.medio)}</b><small>${esc([fecha(x.fecha), m === 'entregas' && x.numero && `Servicio No. ${x.numero}`, m === 'llenadero' && x.numero && `Recibo ${x.numero}`, x.referencia && `Ref. ${x.referencia}`].filter(Boolean).join(' · '))}</small></span><span class="cta-f__v"><b>${plata(x.valor)}</b></span></div>`;
    const e = estado(x, dia), abre = tocar && m === 'entregas' && x.id;
    return `<${abre ? `button type="button" data-servicio="${esc(x.id)}"` : 'div'} class="cta-f"><span><b>${esc(titulo(m, x))}</b><small>${esc(detalle(m, x))}</small></span><span class="cta-f__v">${x.valor != null ? `<b>${plata(x.valor)}</b>` : ''}${e ? `<span class="badge badge--${e[1]}">${esc(e[0])}</span>` : ''}${abre && !e ? '<span class="cta-f__ver">Ver</span>' : ''}</span></${abre ? 'button' : 'div'}>`;
  };
  const cifras = (r) => `<div class="cta-c"><div class="cta-c__debe"><small>Debe</small><b>${plata(r.debe)}</b></div>${Number(r.vencido) > 0 ? `<div class="cta-c__mal"><small>Vencido</small><b>${plata(r.vencido)}</b></div>` : ''}${Number(r.favor) > 0 ? `<div><small>Saldo a favor</small><b>${plata(r.favor)}</b></div>` : ''}</div>`;
  const pestanas = (m, ver) => `<div class="seg seg--tres" role="group" aria-label="Qué quiere ver">${VISTAS[m].map(([k, t]) => `<button type="button" data-ver-cta="${k}" aria-pressed="${k === ver}">${t}</button>`).join('')}</div>`;
  const lista = (m, ver, filas, mas, tocar) => (filas.length ? `<div class="cta-l">${filas.map((x) => fila(m, ver, x, tocar)).join('')}</div>` : `<p class="vacio">${VACIO[m][ver]}</p>`) + (mas ? '<button type="button" class="btn btn--claro btn--bloque" data-mas>Ver más</button>' : '');

  /* Pagos que reporta el cliente (supabase/103) */
  const PAGO = { revision: ['En revisión', 'co'], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'mal'], anulado: ['Anulado', 'mal'] };
  const sello = (e) => `<span class="badge badge--${(PAGO[e] || PAGO.revision)[1]}">${(PAGO[e] || PAGO.revision)[0]}</span>`;
  const medio = (m) => MEDIOS[m] || m;
  // "1.250.000", "$ 1250000" → 1250000. Con centavos o letras: null
  const leerPlata = (t) => { const s = String(t || '').replace(/[$\s]/g, ''); if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(s)) return null; const n = Number(s.replace(/\./g, '')); return n >= 1 && n <= 9999999999 ? n : null; };

  const api = { plata, num, fecha, placa, estado, titulo, cosas, fila, cifras, pestanas, lista, hoy, sello, medio, leerPlata };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.PortalCuenta = api;
})(typeof window !== 'undefined' ? window : globalThis);
