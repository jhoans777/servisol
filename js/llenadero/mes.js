/* Servisol Group · Llenadero · Reportes → Cuentas del mes (solo gerente y administrador; supabase/76):
   - La cuenta del efectivo: lo que faltaba de antes + efectivo − gastos − consignado = lo que falta, y quién lo tiene.
   - Consignaciones (con foto, y confirmar varias a la vez) y pagos de crédito del mes.
   - Guardar el mes en la carpeta del computador: un Excel de dos hojas y las fotos.
   - Ventas anuladas, cambios, medidor, cartera por antigüedad y cierre del mes.
   Se consulta al abrir y al cambiar algo, nunca en la lectura de cada 20 s. */
(function (raiz) {
  'use strict';
  /* ---------- Sin pantalla (pruebas/llenadero-mes.test.js) ---------- */
  const num = (n) => Number(n || 0).toLocaleString('es-CO').replace(/ /g, ' ');
  const limpiar = (t) => String(t ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '');
  const ext = (ruta) => /\.(\w+)$/.exec(ruta || '')?.[1] || 'webp';
  const dia = (t) => (/^\d{4}-\d{2}-\d{2}$/.test(t) ? t : new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }));
  const dos = (n) => String(n).padStart(4, '0');
  // "2026-12-22 - C-0045 - Luis - $850.000.webp". Las anuladas no se guardan. Una foto puede servir para el pago y lo que sobró
  const fotos = (h) => {
    const l = [...h.consignaciones.filter((k) => !k.anulado && k.soporte).map((k) => [k.soporte, `${dia(k.creado_en)} - C-${dos(k.numero)} - ${limpiar(k.nombre)} - $${num(k.valor)}`]),
      ...h.pagos.filter((p) => p.estado === 'activo' && p.soporte).map((p) => [p.soporte, `${p.fecha} - ${p.tipo === 'pago' ? `P-${dos(p.numero)}` : 'Saldo a favor'} - ${limpiar(p.empresa)} - $${num(p.valor)}`])];
    const rutas = new Set(), nombres = new Set(), out = [];
    for (const [ruta, base] of l) {
      if (rutas.has(ruta)) continue; rutas.add(ruta);
      let n = base; for (let i = 2; nombres.has(n.toLowerCase()); i++) n = `${base} (${i})`;
      nombres.add(n.toLowerCase()); out.push({ ruta, nombre: `${n}.${ext(ruta)}` });
    }
    return out;
  };
  const ESTADO = { pendiente: 'Por verificar', confirmada: 'Confirmada', con_diferencia: 'Con diferencia', anulada: 'Anulada' };
  const queEs = (p) => (p.tipo === 'anticipo' ? 'Saldo a favor' : p.metodo === 'Nota de ajuste' ? 'Nota de ajuste' : `${p.clase === 'abono' ? 'Abono a ' : ''}${p.viajes} ${p.viajes === 1 ? 'viaje' : 'viajes'}`);
  const porRevisar = (l) => l.filter((t) => !t.estado && t.exige);
  // Transferencias y medidor (supabase/91): avisan, no trancan el cierre del mes
  const revisionMes = (rv, n) => {
    const falta = porRevisar(rv.transferencias).length, no = rv.transferencias.filter((t) => t.estado === 'no_llego').length, d = rv.descuadres.length, sin = rv.descuadres.filter((x) => !x.solo && !x.motivo).length;
    return [[!falta, falta ? `${n(falta, 'transferencia', 'transferencias')} por revisar` : 'Transferencias revisadas'], ...(no ? [[false, `${n(no, 'transferencia no llegó', 'transferencias no llegaron')} al banco`]] : []),
      [!d, d ? `${n(d, 'turno', 'turnos')} con descuadre del medidor${sin ? ` (${sin} sin motivo)` : ''}` : 'El medidor cuadró en todos los turnos']];
  };
  // Las transferencias por día, la más nueva primero
  const porDia = (l) => { const m = new Map(); for (const t of l) { if (!m.has(t.fecha)) m.set(t.fecha, []); m.get(t.fecha).push(t); } return [...m].sort(([a], [b]) => (a < b ? 1 : -1)); };
  // Lo que hay que mirar antes de cerrar el mes: [listo, texto]
  const sinFoto = (k) => !k.soporte && !/Caja fuerte/.test(k.medio || ''); // la caja fuerte no da comprobante
  const revision = (h, rv = null) => {
    const vivas = h.consignaciones.filter((k) => !k.anulado), pend = vivas.filter((k) => k.estado === 'pendiente').length, sin = vivas.filter(sinFoto).length, dif = vivas.filter((k) => k.estado === 'con_diferencia').length;
    const n = (x, uno, varios) => `${x} ${x === 1 ? uno : varios}`;
    return [[!h.turnos_abiertos, h.turnos_abiertos ? n(h.turnos_abiertos, 'turno sin cerrar', 'turnos sin cerrar') : 'Todos los turnos están cerrados', true],
      [!pend, pend ? `${n(pend, 'consignación', 'consignaciones')} por confirmar` : 'Consignaciones confirmadas', true],
      [!dif, dif ? `${n(dif, 'consignación', 'consignaciones')} con diferencia` : 'Ninguna consignación con diferencia'],
      [!sin, sin ? `${n(sin, 'consignación', 'consignaciones')} sin foto` : 'No falta ninguna foto'],
      [!(h.falta > 0), h.falta > 0 ? `Faltan $ ${num(h.falta)} por consignar` : 'No falta efectivo por consignar'],
      ...(rv ? revisionMes(rv, n) : [])];
  };
  // Las dos hojas del Excel (para ParqExcel.libro)
  const hojas = (h, titulo) => {
    const vivas = h.consignaciones.filter((k) => !k.anulado), pagos = h.pagos.filter((p) => p.estado === 'activo' && !p.interno);
    const total = (l) => l.reduce((a, x) => a + Number(x.valor), 0), hay = (r) => (r ? 'Sí' : 'No');
    const cuenta = [['Faltaba de antes', h.antes], ['+ Efectivo recibido', h.efectivo], ['− Gastos', -h.gastos], ['− Consignado', -h.consignado], ...(h.otros ? [['Ajustes y sobrantes', h.otros]] : []), ['= Falta por consignar', h.falta]];
    return [{ nombre: 'Consignaciones', titulo: `Llenadero · Consignaciones de ${titulo}`, filtro: true,
      arriba: [...cuenta.map(([a, b]) => [{ v: a, negrita: a[0] === '=' }, { v: `${b < 0 ? '− ' : ''}$ ${num(Math.abs(b))}`, negrita: a[0] === '=' }]), ...h.quien.map((q) => [`   Lo tiene ${q.nombre}`, `$ ${num(q.valor)}`]),
        ...(h.administracion_quien || []).map((q) => [`Aparte recibió ${q.nombre}`, `Efectivo $ ${num(Number(q.efectivo) + Number(q.pagos_efectivo))}`, `Transferencias $ ${num(q.transferencia)}`, `Crédito vendido $ ${num(q.credito)}`])],
      columnas: [{ t: 'Número', ancho: 24 }, { t: 'Fecha', ancho: 18, tipo: 'fechahora' }, { t: 'Quién', ancho: 24 }, { t: 'A dónde', ancho: 21 }, { t: 'Comprobante', ancho: 16 }, { t: 'Valor', ancho: 15, tipo: 'plata' }, { t: 'Estado', ancho: 15 }, { t: 'Foto', ancho: 8 }, { t: 'Nota', ancho: 34 }],
      filas: [...h.consignaciones.map((k) => [k.codigo, Date.parse(k.creado_en) - 5 * 36e5, k.nombre, k.medio, k.comprobante, k.anulado ? 0 : Number(k.valor), ESTADO[k.estado], hay(k.soporte), [k.nota, k.observacion, k.anulado && `Anulada: ${k.motivo} ($ ${num(k.valor)})`].filter(Boolean).join(' · ')]),
        [{ v: 'TOTAL', negrita: true }, '', '', '', '', { v: total(vivas), negrita: true }, '', '', '']] },
    { nombre: 'Pagos de crédito', titulo: `Llenadero · Pagos de crédito de ${titulo}`, filtro: true,
      columnas: [{ t: 'Número', ancho: 12 }, { t: 'Fecha', ancho: 12, tipo: 'fecha' }, { t: 'Empresa', ancho: 30 }, { t: 'Cómo pagaron', ancho: 17 }, { t: 'Referencia', ancho: 20 }, { t: 'Qué pagó', ancho: 20 }, { t: 'Valor', ancho: 15, tipo: 'plata' }, { t: 'Foto', ancho: 8 }, { t: 'Nota', ancho: 34 }],
      filas: [...h.pagos.map((p) => { const vale = p.estado === 'activo' && !p.interno; return [p.numero ? dos(p.numero) : '', p.fecha, p.empresa, p.metodo, p.referencia || '', queEs(p), vale ? Number(p.valor) : 0, hay(p.soporte),
          [p.nota, p.estado !== 'activo' && `Anulado: ${p.motivo} ($ ${num(p.valor)})`, p.interno && p.estado === 'activo' && `No es plata nueva ($ ${num(p.valor)})`].filter(Boolean).join(' · ')]; }),
        [{ v: 'TOTAL', negrita: true }, '', '', '', '', '', { v: total(pagos), negrita: true }, '', '']] }];
  };
  const puros = { fotos, revision, hojas, queEs, limpiar, porRevisar, porDia };
  if (typeof module !== 'undefined' && module.exports) { module.exports = puros; return; }

  /* ---------- Pantalla ---------- */
  const { $, $$, esc, plata, plural, cuando, ocupado, rpc, errores, hoyStr } = raiz.Zona, Carpeta = raiz.LlenCarpeta, Foto = raiz.LlenSoporte, fecha = (f) => raiz.LlenCuenta.fecha(f);
  const mensaje = errores({ SIN_PERMISO: 'No tiene permiso para esto.', SOLO_ADMIN: 'Solo un administrador cierra o reabre el mes.', FALTA_MOTIVO: 'Escriba el motivo.',
    MES_SIN_TERMINAR: 'El mes se puede cerrar desde el mediodía del día 1 del mes siguiente.', MES_CON_TURNO: 'Hay un turno de ese mes sin cerrar.', NO_ES_TRANSFERENCIA: 'Esa venta ya no es por transferencia: la anularon o le cambiaron el pago.', MES_POR_VERIFICAR: 'Faltan consignaciones por confirmar.', FECHA_NO_VALIDA: 'Escoja un mes válido.' },
  { etiqueta: 'Llenadero', instalar: 'Falta instalar en Supabase los archivos 76 y 91.' });
  const { abrir: ventana, pie } = raiz.Zona.ventana(mensaje);
  let ctx = null, mes = '', h = null, rv = null, rvMal = '', verTodas = false, cartera = null, error = '', cargando = false, vez = 0, marcadas = new Set();
  const nombreMes = (m = mes) => { const t = new Date(m + '-15T12:00:00-05:00').toLocaleDateString('es-CO', { timeZone: 'America/Bogota', month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const otro = (n) => { const [a, b] = mes.split('-').map(Number); return new Date(Date.UTC(a, b - 1 + n, 1)).toISOString().slice(0, 7); };
  const admin = () => ctx.yo().rol === 'admin';

  const cargar = async () => {
    const mio = ++vez, cual = mes; cargando = true; error = ''; pintar();
    try {
      let mal = '';
      const [a, b, c] = await Promise.all([rpc(ctx.sb(), 'llen_hoja_mes', { p_mes: cual + '-01' }, 25000), rpc(ctx.sb(), 'llen_cartera', {}, 25000),
        rpc(ctx.sb(), 'llen_revision_mes', { p_mes: cual + '-01' }, 25000).catch((e) => { mal = mensaje(e); return null; })]); // si esto falla, las cuentas se ven igual
      if (mio === vez) { h = a; cartera = b; rv = c; rvMal = mal; marcadas = new Set([...marcadas].filter((id) => a.consignaciones.some((k) => k.id === id && k.estado === 'pendiente'))); }
    } catch (e) { if (mio === vez) error = mensaje(e); }
    finally { if (mio === vez) { cargando = false; pintar(); } }
  };
  const ir = (m) => { if (!/^\d{4}-\d{2}$/.test(m) || m > hoyStr().slice(0, 7) || m < '2020-01') return pintar(); if (m !== mes) { mes = m; h = null; rv = null; rvMal = ''; verTodas = false; marcadas.clear(); cargar(); } };

  const kpi = (t, v, e = '', c = '') => `<div class="kpi ${c}"><small>${t}</small><b>${v}</b>${e ? `<em>${e}</em>` : ''}</div>`;
  const INS = { pendiente: 'co', confirmada: 'ok', con_diferencia: 'mal', anulada: 'mal' };
  const filaConsig = (k) => `<tr class="${k.anulado ? 'm-anulada' : ''}">
      <td class="m-chk">${admin() && k.estado === 'pendiente' ? `<input type="checkbox" data-m-marca="${esc(k.id)}"${marcadas.has(k.id) ? ' checked' : ''} aria-label="Escoger ${esc(k.codigo)}">` : ''}</td>
      <td><b>${fecha(dia(k.creado_en))}</b><small>C-${dos(k.numero)}</small></td><td>${esc(k.nombre)}<small>${esc([k.medio, k.comprobante].filter(Boolean).join(' · '))}</small>${k.anulado ? `<small>Anulada: ${esc(k.motivo)}</small>` : k.observacion ? `<small>${esc(k.observacion)}</small>` : ''}</td>
      <td class="n"><b>${plata(k.valor)}</b></td><td class="m-est">${k.anulado ? '' : Foto.boton('consignacion', k.id, k.soporte, !sinFoto(k))}<span class="badge badge--${INS[k.estado]}">${ESTADO[k.estado]}</span></td></tr>`;
  const filaPago = (p) => `<tr class="${p.estado !== 'activo' ? 'm-anulada' : ''}">
      <td><b>${fecha(p.fecha)}</b><small>${p.numero ? `No. ${dos(p.numero)}` : 'Saldo a favor'}</small></td><td>${esc(p.empresa)}<small>${esc([p.metodo, p.referencia].filter(Boolean).join(' · '))}</small>${p.estado !== 'activo' ? `<small>Anulado: ${esc(p.motivo)}</small>` : p.nota ? `<small>${esc(p.nota)}</small>` : ''}</td>
      <td>${esc(queEs(p))}${p.interno ? '<small>No es plata nueva</small>' : ''}</td><td class="n"><b>${plata(p.valor)}</b></td><td class="m-est">${p.estado !== 'activo' || p.interno ? '' : Foto.boton(p.tipo, p.id, p.soporte, true)}</td></tr>`;

  // Qué cambió, en palabras
  const NOMBRES = { valor: 'valor', m3: 'm³', placa: 'placa', empresa: 'empresa', modo: 'pago', medio: 'medio', vale: 'vale', ini: 'medidor al empezar', fin: 'medidor al terminar' };
  const cambio = (c) => {
    const a = c.antes || {}, b = c.despues || {}, ver = (k, v) => (v == null || v === '' ? 'vacío' : k === 'valor' ? plata(v) : esc(v));
    const l = c.antes && c.despues ? Object.keys(NOMBRES).filter((k) => k in a && k in b && a[k] !== b[k]).map((k) => `${NOMBRES[k]}: ${ver(k, a[k])} → ${ver(k, b[k])}`) : [];
    const de = b.placa || a.placa ? `${b.placa || a.placa}${b.numero || a.numero ? ` No. ${dos(b.numero || a.numero)}` : ''}${b.empresa || a.empresa ? ` · ${b.empresa || a.empresa}` : ''}` : c.referencia;
    const t = c.accion.charAt(0).toUpperCase() + c.accion.slice(1);
    return `<div class="fila"><div class="fila__d"><b>${esc(t)}</b><small>${esc(cuando(c.cuando))} · ${esc(c.quien)}${de ? ' · ' + esc(de) : ''}</small>${l.length ? `<small>${l.join(' · ')}</small>` : ''}${c.motivo ? `<small>Motivo: ${esc(c.motivo)}</small>` : c.accion === 'menos de la tarifa' ? '<small class="pendiente">Sin motivo</small>' : ''}</div></div>`;
  };
  const bloque = (t, n, cuerpo, vacio) => `<details class="inf-previa"><summary>${t} <small>${n}</small></summary><div class="lista">${cuerpo || `<p class="vacio">${vacio}</p>`}</div></details>`;

  /* ---------- Transferencias y descuadres (supabase/91) ---------- */
  const ESTADO_T = { llego: ['ok', 'Sí llegó'], no_llego: ['mal', 'No llegó'] };
  const filaTransfer = (t) => {
    const [c, txt] = ESTADO_T[t.estado] || (t.exige ? ['co', 'Por revisar'] : ['tr', 'De antes']), pl = esc(t.placa), ds = (e) => `data-m-tr="${esc(t.id)}" data-estado="${e}"`;
    return `<div class="fila m-tr"><span class="chapa">${pl}</span><div class="fila__d"><b>${esc(t.empresa)}</b><small>${esc(cuando(t.en))} · ${esc(t.por)}${t.numero ? ` · No. ${dos(t.numero)}` : ''}</small>${t.estado ? `<small>Revisó ${esc(t.reviso)}</small>` : ''}</div>
      <div class="fila__v"><b>${plata(t.valor)}</b><span class="badge badge--${c}">${txt}</span></div>
      <div class="m-tr__acc">${t.estado ? `<button type="button" class="enlace" ${ds('')} aria-label="Volver a revisar ${pl}">Deshacer</button>` : `<button type="button" class="btn btn--claro btn--chico" ${ds('no_llego')} aria-label="${pl}: no llegó">No llegó</button><button type="button" class="btn btn--pet btn--chico" ${ds('llego')} aria-label="${pl}: sí llegó">Sí llegó</button>`}</div></div>`;
  };
  const htmlTransfer = () => {
    if (!rv) return rvMal ? `<div class="alerta alerta--mal">Transferencias y medidor: ${esc(rvMal)}</div>` : '';
    const l = rv.transferencias, falta = porRevisar(l), no = l.filter((t) => t.estado === 'no_llego'), a = rv.atrasadas, s = (x) => x.reduce((q, t) => q + Number(t.valor), 0), ver = verTodas ? l : falta;
    return `<div class="tarjeta"><div class="inf-cab"><h2>Transferencias</h2>${l.length ? `<button type="button" class="enlace" data-m-tr-ver>${verTodas ? 'Ver solo las que faltan' : `Ver las ${l.length} del mes`}</button>` : ''}</div>
      ${a?.n ? `<div class="alerta">Hay ${plural(a.n, 'transferencia', 'transferencias')} de meses anteriores sin revisar, por ${plata(a.valor)}. <button type="button" class="enlace" data-m-tr-mes="${esc(a.desde.slice(0, 7))}">Ver ${esc(nombreMes(a.desde.slice(0, 7)).toLowerCase())}</button></div>` : ''}
      <p class="inf-nota">${!l.length ? 'No hubo ventas por transferencia este mes.' : `${falta.length ? `${falta.length === 1 ? 'Falta 1' : `Faltan ${falta.length}`} por revisar, por ${plata(s(falta))}. Busque el comprobante en el grupo y la plata en el banco.` : 'No falta ninguna por revisar.'}${no.length ? ` ${no.length === 1 ? 'No llegó 1' : `No llegaron ${no.length}`}, por ${plata(s(no))}.` : ''}`}</p>
      ${porDia(ver).map(([f, x]) => `<h3 class="m-dia">${fecha(f)} <small>${plural(x.length, 'pago', 'pagos')} por ${plata(s(x))}</small></h3><div class="lista">${x.map(filaTransfer).join('')}</div>`).join('')}</div>`;
  };
  const htmlDescuadres = () => {
    if (!rv) return '';
    const l = rv.descuadres, suma = (f) => l.filter(f).reduce((a, x) => a + Math.abs(Number(x.dif)), 0), mas = suma((x) => x.dif > 0), menos = suma((x) => x.dif < 0), precio = raiz.LlenPrecios.SIN_PRECIO;
    return `<div class="tarjeta"><h2>Descuadres del medidor</h2>
      <p class="inf-nota">${!l.length ? 'El medidor cuadró en todos los turnos cerrados.' : [mas && `Salieron ${num(mas)} m³ sin anotar: unos ${plata(mas * precio)}, a ${plata(precio)} por m³.`, menos && `Se anotaron ${num(menos)} m³ más de los que marcó el medidor.`].filter(Boolean).join(' ')}</p>
      ${l.length ? `<div class="lista">${l.map((x) => `<div class="fila"><div class="fila__d"><b>${fecha(x.fecha)} · ${esc(x.nombre)}</b><small>Medidor de ${num(x.ini)} a ${num(x.fin)} · anotó ${num(x.m3)} m³${x.solo ? ' · se cerró solo' : ''}</small>
        <small${x.motivo ? '' : ' class="pendiente"'}>${x.motivo ? `Motivo: ${esc(x.motivo)}` : 'Sin motivo'}</small></div><div class="fila__v"><b class="m-mal">${x.dif > 0 ? '+' : '−'}${num(Math.abs(x.dif))} m³</b>${x.dif > 0 ? `<small>${plata(x.dif * precio)}</small>` : ''}</div></div>`).join('')}</div>` : ''}</div>`;
  };
  const htmlCartera = () => {
    if (!cartera) return '';
    const l = cartera.filter((e) => Number(e.saldo) > 0), s = (k) => l.reduce((a, e) => a + Number(e[k]), 0), favor = cartera.reduce((a, e) => a + Number(e.favor), 0);
    const celda = (v, c = '') => `<td class="n ${c}">${Number(v) ? plata(v) : '—'}</td>`;
    return `<div class="tarjeta"><h2>Quién debe y hace cuánto</h2><p class="inf-nota">Lo que deben hoy, según la fecha de cada viaje.${favor ? ` Además hay ${plata(favor)} a favor de clientes.` : ''}</p>
      ${l.length ? `<div class="tabla-env"><table class="tabla m-cart"><thead><tr><th>Empresa</th><th class="n">Hasta 15 días</th><th class="n">16 a 30 días</th><th class="n">Más de 30</th><th class="n">Total</th></tr></thead>
        <tbody>${l.map((e) => `<tr><th scope="row">${esc(e.empresa)}<small>desde ${fecha(e.desde)}${Number(e.favor) ? ` · ${plata(e.favor)} a favor` : ''}</small></th>${celda(e.d0)}${celda(e.d15, Number(e.d15) ? 'm-ojo' : '')}${celda(e.d30, Number(e.d30) ? 'm-mal' : '')}<td class="n"><b>${plata(e.saldo)}</b></td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Total</th>${celda(s('d0'))}${celda(s('d15'))}${celda(s('d30'))}<td class="n"><b>${plata(s('saldo'))}</b></td></tr></tfoot></table></div>` : '<p class="vacio">Ninguna empresa debe.</p>'}</div>`;
  };
  const htmlCierre = () => {
    const actual = mes >= hoyStr().slice(0, 7);
    if (h.cierre) return `<div class="tarjeta"><h2>Mes cerrado</h2><p class="inf-nota">Lo cerró ${esc(h.cierre.nombre)}, ${esc(cuando(h.cierre.cuando))}. Sus ventas, gastos y pagos ya no cambian.${h.cartera != null ? ` Al cerrar, las empresas debían ${plata(h.cartera)} de viajes hasta ese mes.` : ''} Para corregir una deuda, haga una nota de ajuste en Clientes → Empresas.</p>${admin() ? '<button type="button" class="enlace" data-m-reabrir>Reabrir el mes</button>' : ''}</div>`;
    const rev = revision(h, rv), listo = rev.every(([ok, , exige]) => ok || !exige);
    return `<div class="tarjeta"><h2>${actual ? 'Cómo va el mes' : 'Cerrar el mes'}</h2><ul class="m-rev">${rev.map(([ok, t]) => `<li class="${ok ? 'ok' : 'falta'}">${ctx.ic(ok ? 'ok' : 'alerta')}<span>${esc(t)}</span></li>`).join('')}</ul>
      ${actual ? '<p class="inf-nota">Se puede cerrar desde el mediodía del día 1 del mes siguiente.</p>' : admin() ? `<button type="button" class="btn btn--pet" data-m-cerrar${listo ? '' : ' disabled'}>Cerrar ${esc(nombreMes())}</button>${listo ? '' : '<p class="inf-nota">Primero cierre los turnos y confirme las consignaciones.</p>'}` : '<p class="inf-nota">Lo cierra un administrador.</p>'}</div>`;
  };
  const html = () => {
    const falla = error ? `<div class="alerta alerta--mal">${esc(error)}<button type="button" class="enlace" data-m-otra>Intentar de nuevo</button></div>` : '';
    if (!h) return falla || '<p class="vacio">Cargando…</p>';
    const vivas = h.consignaciones.filter((k) => !k.anulado), pend = admin() ? h.consignaciones.filter((k) => k.estado === 'pendiente') : [], suma = (l) => l.reduce((a, x) => a + Number(x.valor), 0), quien = h.quien.map((q) => `${esc(q.nombre)} ${plata(q.valor)}`).join(' · ');
    return `${falla}${h.cierre ? '<div class="alerta alerta--ok">Mes cerrado.</div>' : ''}
      <div class="kpis inf-kpis m-kpis">${kpi('Faltaba de antes', plata(h.antes))}${kpi('+ Efectivo', plata(h.efectivo), 'Ventas de contado de los turnos')}${kpi('− Gastos', plata(h.gastos))}${kpi('− Consignado', plata(h.consignado), plural(vivas.length, 'consignación', 'consignaciones'))}
        ${kpi('Falta por consignar', plata(h.falta), quien ? `Lo tiene: ${quien}` : 'Nadie debe plata', h.falta > 0 ? 'emp-kpi--debe' : 'emp-kpi--ok')}</div>
      ${h.otros ? `<p class="inf-nota">La cuenta incluye ${h.otros < 0 ? '− ' : ''}${plata(Math.abs(h.otros))} de ajustes de saldo o sobrantes.</p>` : ''}${h.administracion ? `<p class="inf-nota">Administración cobró aparte ${plata(h.administracion)} en efectivo: no está en la caja de los turnos.</p>` : ''}
      ${(h.administracion_quien || []).length ? `<div class="tarjeta"><h2>Recibieron administradores y gerentes</h2><div class="lista">${h.administracion_quien.map((q) => `<div class="fila"><div class="fila__d"><b>${esc(q.nombre)}</b><small>Transferencias ${plata(q.transferencia)} · Crédito vendido ${plata(q.credito)}${Number(q.pagos_banco) ? ` · Pagos de crédito por banco ${plata(q.pagos_banco)}` : ''}</small></div><div class="fila__v"><b>${plata(Number(q.efectivo) + Number(q.pagos_efectivo))}</b><small>en efectivo</small></div></div>`).join('')}</div></div>` : ''}
      ${htmlTransfer()}${htmlDescuadres()}
      <div class="tarjeta"><div class="inf-cab"><h2>Consignaciones</h2>${pend.length > 1 ? `<button type="button" class="enlace" data-m-todas>${marcadas.size === pend.length ? 'Quitar todas' : `Escoger las ${pend.length} por verificar`}</button>` : ''}</div>
        ${h.consignaciones.length ? `<div class="tabla-env"><table class="tabla m-tabla"><thead><tr><th></th><th>Fecha</th><th>Quién y a dónde</th><th class="n">Valor</th><th>Foto y estado</th></tr></thead><tbody>${h.consignaciones.map(filaConsig).join('')}</tbody><tfoot><tr><td></td><th colspan="2">Total consignado</th><td class="n"><b>${plata(suma(vivas))}</b></td><td></td></tr></tfoot></table></div>` : '<p class="vacio">No hay consignaciones este mes.</p>'}
        ${pend.length ? `<button type="button" class="btn btn--pet m-conf" data-m-confirmar${marcadas.size ? '' : ' disabled'}>Confirmar escogidas${marcadas.size ? ` (${marcadas.size})` : ''}</button>` : ''}</div>
      <div class="tarjeta"><h2>Pagos de crédito</h2>
        ${h.pagos.length ? `<div class="tabla-env"><table class="tabla m-tabla"><thead><tr><th>Fecha</th><th>Empresa</th><th>Qué pagó</th><th class="n">Valor</th><th>Foto</th></tr></thead><tbody>${h.pagos.map(filaPago).join('')}</tbody><tfoot><tr><th colspan="3">Total recibido</th><td class="n"><b>${plata(h.cobrado)}</b></td><td></td></tr></tfoot></table></div>` : '<p class="vacio">No hay pagos de empresas este mes.</p>'}</div>
      ${htmlCierre()}${htmlCartera()}
      <div class="tarjeta"><h2>Para revisar</h2>
        ${bloque('Ventas anuladas', h.anulados.length, h.anulados.map((a) => `<div class="fila"><span class="chapa tachado">${esc(a.placa)}</span><div class="fila__d"><b class="tachado">${esc(a.empresa)} · ${esc(a.modo)}</b><small>${fecha(a.fecha)}${a.numero ? ` · No. ${dos(a.numero)}` : ''} · vendió ${esc(a.vendio)}</small><small>${esc(a.motivo)} · anuló ${esc(a.anulo)}</small></div><div class="fila__v"><b class="tachado">${plata(a.valor)}</b><small>${esc(a.m3)} m³</small></div></div>`).join(''), 'No se anuló ninguna venta.')}
        ${bloque('Medidor distinto entre turnos', h.medidor.length, h.medidor.map((x) => { const dif = x.abrio - x.cerro - (x.administracion || 0); return `<div class="fila"><div class="fila__d"><b>${fecha(x.fecha)} · ${esc(x.nombre)}</b><small>Cerró en ${num(x.cerro)} y abrió en ${num(x.abrio)}${x.administracion ? `. Administración despachó ${num(x.administracion)} m³ entre los dos` : ''}</small></div><div class="fila__v"><b>${dif > 0 ? '+' : '−'}${num(Math.abs(dif))} m³</b></div></div>`; }).join(''), 'Todos los turnos abrieron donde cerró el anterior.')}
        ${bloque('Cambios y permisos', h.cambios.length, h.cambios.map(cambio).join(''), 'No hubo cambios.')}</div>`;
  };
  let ultimo = '';
  const pintar = () => {
    if (!ctx) return;
    const inp = $('#mc-mes'); if (document.activeElement !== inp) inp.value = mes; inp.max = hoyStr().slice(0, 7);
    $('#mc-titulo').textContent = nombreMes(); $('#mc-sig').disabled = mes >= hoyStr().slice(0, 7); $('#mc-ant').disabled = mes <= '2020-01';
    const b = $('#mc-guardar'), pc = Carpeta.disponible(), n = Carpeta.nombre();
    b.disabled = !h; $('span', b).textContent = pc ? 'Guardar mes en la carpeta' : 'Descargar Excel del mes';
    $('#mc-donde').textContent = pc ? (n ? `Queda en ${n}/${mes}: el Excel y las fotos.` : 'Le pide escoger la carpeta la primera vez.') : 'Las fotos se guardan en carpeta desde un computador con Chrome o Edge.';
    const t = html(); $('#mc-cuerpo').setAttribute('aria-busy', String(cargando)); if (t !== ultimo) { ultimo = t; $('#mc-cuerpo').innerHTML = t; }
  };

  /* ---------- Guardar en la carpeta: el Excel y las fotos que falten ---------- */
  const guardar = async () => {
    const b = $('#mc-guardar'), est = $('#mc-estado'); if (!h || b.getAttribute('aria-busy')) return;
    const decir = (t, mal) => { est.hidden = !t; est.textContent = t; est.className = `alerta${mal ? ' alerta--mal' : ' alerta--ok'}`; };
    if (Carpeta.disponible() && !Carpeta.nombre()) { try { await Carpeta.elegir(); } catch (e) { if (e?.name !== 'AbortError') decir('No se pudo usar esa carpeta. Escoja otra.', true); return; } }
    ocupado(b, true); decir('');
    try {
      await Carpeta.autorizar(); await cargar();
      if (error || !h) return decir('No se pudieron traer las cuentas. Revise la conexión.', true);
      const cual = mes, file = new File([raiz.ParqExcel.libro(hojas(h, nombreMes()))], `Consignaciones ${cual}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const txt = await Carpeta.guardar(file, cual), conCarpeta = Carpeta.lista(), l = conCarpeta ? fotos(h) : [];
      let nuevas = 0, fallas = 0;
      for (const [i, x] of l.entries()) {
        decir(`Guardando foto ${i + 1} de ${l.length}…`);
        try { if (await Carpeta.falta(cual, 'Comprobantes', x.nombre)) { await Carpeta.escribirEn(cual, 'Comprobantes', x.nombre, await Foto.bajar(x.ruta)); nuevas++; } }
        catch (e) { console.warn('[Llenadero] foto:', x.nombre, e); fallas++; }
      }
      decir([`${txt}.`, conCarpeta && (l.length ? `${plural(l.length - fallas, 'foto', 'fotos')} en la carpeta${nuevas ? ` (${nuevas} ${nuevas === 1 ? 'nueva' : 'nuevas'})` : ''}.` : 'Este mes no tiene fotos.'), fallas && `${plural(fallas, 'foto no se pudo guardar', 'fotos no se pudieron guardar')}: toque otra vez.`].filter(Boolean).join(' '), !!fallas || /No se pudo/.test(txt));
    } catch (e) { console.warn('[Llenadero] guardar mes:', e); decir('No se pudo guardar el mes. Intente de nuevo.', true); }
    finally { ocupado(b, false); pintar(); }
  };
  const hacer = async (b, fn, listo) => {
    ocupado(b, true);
    try { await fn(); ctx.avisar(listo, 'ok'); await cargar(); } catch (e) { ctx.avisar(mensaje(e), 'mal'); } finally { ocupado(b, false); }
  };

  const iniciar = (c) => { // { sb, yo, avisar, ic, preguntar, alConfirmar }
    ctx = c; mes = hoyStr().slice(0, 7);
    $('#mc-ant').addEventListener('click', () => ir(otro(-1))); $('#mc-sig').addEventListener('click', () => ir(otro(1)));
    $('#mc-mes').addEventListener('change', (e) => ir(e.target.value)); $('#mc-guardar').addEventListener('click', guardar);
    $('#mc-cuerpo').addEventListener('change', (e) => { const id = e.target.dataset.mMarca; if (!id) return; if (e.target.checked) marcadas.add(id); else marcadas.delete(id); pintar(); $(`[data-m-marca="${CSS.escape(id)}"]`)?.focus(); });
    $('#mc-cuerpo').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.mOtra != null) return cargar();
      if (d.mTrVer != null) { verTodas = !verTodas; return pintar(); }
      if (d.mTrMes) return ir(d.mTrMes);
      if (d.mTr != null) {
        const t = rv?.transferencias.find((x) => x.id === d.mTr), est = d.estado || null; if (!t || b.getAttribute('aria-busy')) return;
        ocupado(b, true);
        try { await rpc(ctx.sb(), 'llen_transferencia_revisar', { p_id: t.id, p_estado: est }, 20000); t.estado = est; t.reviso = est ? ctx.yo().nombre : ''; ctx.avisar(est === 'llego' ? 'Marcada: sí llegó.' : est ? 'Marcada: no llegó.' : 'Vuelve a quedar por revisar.', 'ok'); pintar(); }
        catch (err) { ctx.avisar(mensaje(err), 'mal'); cargar(); }
        finally { ocupado(b, false); }
        return;
      }
      if (d.mTodas != null) { const p = h.consignaciones.filter((k) => k.estado === 'pendiente'); marcadas = new Set(marcadas.size === p.length ? [] : p.map((k) => k.id)); return pintar(); }
      if (d.mConfirmar != null) {
        const l = h.consignaciones.filter((k) => marcadas.has(k.id)), sin = l.filter(sinFoto).length;
        if (!(await ctx.preguntar(`¿Confirmar ${plural(l.length, 'consignación', 'consignaciones')}?`, `Suman ${plata(l.reduce((a, k) => a + Number(k.valor), 0))}. Confirme solo si ya vio esa plata en el banco o en la caja.${sin ? ` Ojo: ${plural(sin, 'no tiene', 'no tienen')} foto.` : ''}`, 'Confirmar'))) return;
        return hacer(b, async () => { await rpc(ctx.sb(), 'llen_confirmar_varias', { p_ids: l.map((k) => k.id) }, 30000); marcadas.clear(); ctx.alConfirmar(); }, 'Consignaciones confirmadas.');
      }
      if (d.mCerrar != null) {
        const ojo = revision(h, rv).filter(([ok]) => !ok).map(([, t]) => t);
        if (await ctx.preguntar(`¿Cerrar ${nombreMes()}?`, `Las ventas, los gastos y los pagos de ese mes ya no se podrán cambiar.${ojo.length ? ` Queda pendiente: ${ojo.join('; ')}.` : ''}`, 'Cerrar mes')) return hacer(b, () => rpc(ctx.sb(), 'llen_cerrar_mes', { p_mes: mes + '-01' }, 30000), 'Mes cerrado.');
      }
      if (d.mReabrir != null) ventana(`<h2 id="dlg-t">Reabrir ${esc(nombreMes())}</h2><p>Se podrá volver a cambiar. Queda anotado quién lo reabrió.</p><label for="mr-m">Motivo</label><input id="mr-m" class="campo" autocomplete="off" maxlength="200">${pie('Reabrir')}`, async () => {
        await rpc(ctx.sb(), 'llen_reabrir_mes', { p_mes: mes + '-01', p_motivo: $('#mr-m').value }, 20000); ctx.avisar('Mes reabierto.', 'ok'); cargar();
      }, true);
    });
    document.addEventListener('soporte-puesto', (e) => { const { tipo, id, ruta } = e.detail, x = (tipo === 'consignacion' ? h?.consignaciones : h?.pagos.filter((p) => p.tipo === tipo))?.find((y) => String(y.id) === id); if (x) { x.soporte = ruta; pintar(); } });
  };
  raiz.LlenMes = { ...puros, iniciar, abrir: cargar, pintar };
})(typeof window !== 'undefined' ? window : globalThis);
