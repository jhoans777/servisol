/* Servisol Group · Llenadero · Reportes → Pagos recientes: lo que han pagado las empresas a crédito en los últimos 90 días.
   - Solo administrador y gerente del llenadero (en Supabase la tabla solo la leen ellos, supabase/55).
   - Se consulta al abrir la sección, nunca en la lectura de cada 20 s. Aquí solo se mira: registrar y anular sigue en Clientes → Empresas.
   - Los pagos anulados se ven tachados y no suman. */
(function (global) {
  'use strict';
  const DIAS = 90, POR_PAGINA = 10;
  const COLS = 'id,numero,fecha_pago,empresa,placas,tipo,metodo,referencia,nota,valor_total,estado,motivo_anulacion,detalle,soporte';
  const COLS_ANT = 'id,fecha_pago,empresa,metodo,referencia,nota,valor,estado,motivo_anulacion,soporte';
  const masDias = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  // Usar el saldo a favor y las notas de ajuste no son plata nueva: se ven, pero no suman
  const interno = (p) => p.metodo === 'Saldo a favor' || p.metodo === 'Nota de ajuste';
  // Cuánto entró hoy, en los últimos 7 días y en el mes, por fecha de pago: { hoy: { total, cuantos }, semana, mes }
  const resumen = (pagos, hoy) => {
    const desde = (f) => { const l = pagos.filter((p) => p.estado === 'activo' && !interno(p) && p.fecha_pago >= f && p.fecha_pago <= hoy); return { total: l.reduce((a, p) => a + Number(p.valor_total), 0), cuantos: l.length }; };
    return { hoy: desde(hoy), semana: desde(masDias(hoy, -6)), mes: desde(hoy.slice(0, 8) + '01') };
  };
  // El más reciente primero; del mismo día, el último registrado
  const ordenar = (pagos) => [...pagos].sort((a, b) => b.fecha_pago.localeCompare(a.fecha_pago) || (b.numero ?? 1e15) - (a.numero ?? 1e15));

  let ctx = null, pagos = null, error = '', pagina = 0, vez = 0;
  const pintar = () => {
    const { $, esc, plata, plural, hoyStr, sinTildes } = global.Zona, V = global.LlenPagoViajes, placaDe = global.LlenCapacidad.placaDisplay, el = $('#rep-pagos-cuerpo');
    const poner = (h) => { if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; } };
    const mal = error && `<div class="alerta alerta--mal">${esc(error)}<button type="button" class="enlace" data-rp-otra>Intentar de nuevo</button></div>`;
    if (!pagos) return poner(mal || '<p class="vacio">Cargando…</p>');
    const hoy = hoyStr(), r = resumen(pagos, hoy), cifra = (n) => String(n).padStart(4, '0'), fecha = global.LlenCuenta.fecha;
    const kpi = (t, x) => `<div class="kpi"><small>${t}</small><b>${plata(x.total)}</b><em>${plural(x.cuantos, 'pago', 'pagos')}</em></div>`;
    const dia = (f) => (f === hoy ? 'Hoy, ' : f === masDias(hoy, -1) ? 'Ayer, ' : '') + fecha(f);
    const q = sinTildes($('#rp-buscar').value).trim(), junto = (t) => sinTildes(t).replace(/[^a-z0-9]/g, '');
    const ls = pagos.filter((p) => !q || sinTildes(`${p.empresa} ${p.numero ? cifra(p.numero) : 'saldo a favor'} ${fecha(p.fecha_pago)} ${p.metodo} ${p.referencia || ''}`).includes(q) || (junto(q) && p.placas.some((x) => junto(x).includes(junto(q)))));
    const paginas = Math.max(1, Math.ceil(ls.length / POR_PAGINA)); pagina = Math.min(pagina, paginas - 1);
    const a = pagina * POR_PAGINA, ver = ls.slice(a, a + POR_PAGINA);
    const fila = (p) => {
      const anulado = p.estado === 'anulado', n = p.detalle?.length || 0;
      return `<div class="fila emp-pago${anulado ? ' emp-pago--anulado' : ''}"><div class="fila__d"><b>${esc(p.empresa)}${anulado ? ' <span class="badge badge--mal">Anulado</span>' : !p.numero ? ' <span class="badge badge--ok">Saldo a favor</span>' : interno(p) ? ' <span class="badge badge--co">No es plata nueva</span>' : p.tipo === 'abono' ? ' <span class="badge badge--cr">Abono</span>' : ''}</b>
          <small>${dia(p.fecha_pago)} · ${esc(p.metodo)}${p.referencia ? ' · Ref. ' + esc(p.referencia) : ''}${p.numero ? ` · No. ${cifra(p.numero)}` : ''}</small>
          <small>${n ? `${plural(n, 'viaje', 'viajes')} ${V.diasDe(p.detalle)} · ` : ''}${p.placas.map((x) => esc(placaDe(x))).join(', ')}</small>
          ${p.nota ? `<small>${esc(p.nota)}</small>` : ''}${anulado ? `<small class="emp-motivo">Motivo: ${esc(p.motivo_anulacion)}</small>` : ''}</div>
        <div class="fila__v"><b>${plata(p.valor_total)}</b></div>
        <div class="emp-pago__acc">${anulado || interno(p) ? '' : global.LlenSoporte.boton(p.numero ? 'pago' : 'anticipo', p.id, p.soporte, true)}<button type="button" class="cli-btn" data-rp-comp="${esc(p.id)}" aria-label="Comprobante de ${esc(p.empresa)}">Comprobante</button></div></div>`;
    };
    poner(`${mal || ''}<div class="kpis rp-kpis">${kpi('Hoy', r.hoy)}${kpi('Últimos 7 días', r.semana)}${kpi('Este mes', r.mes)}</div>
      ${ver.length ? `<div class="lista">${ver.map(fila).join('')}</div>` : `<p class="vacio">${pagos.length ? 'Ningún pago coincide.' : `No hay pagos en los últimos ${DIAS} días.`}</p>`}
      ${paginas > 1 ? `<div class="inf-pag-nav"><button type="button" class="btn btn--claro btn--chico" data-rp-pag="-1"${pagina ? '' : ' disabled'}>← Más nuevos</button><span>${a + 1} a ${a + ver.length} de ${ls.length}</span><button type="button" class="btn btn--claro btn--chico" data-rp-pag="1"${pagina < paginas - 1 ? '' : ' disabled'}>Más viejos →</button></div>` : ''}`);
  };
  const abrir = async () => {
    const mio = ++vez; error = ''; pintar();
    try {
      const desde = (q) => q.gte('fecha_pago', masDias(global.Zona.hoyStr(), -DIAS));
      const [r, a] = await Promise.all([ctx.traerTodo('llen_pagos_credito', 'fecha_pago', desde, COLS), ctx.traerTodo('llen_anticipos', 'fecha_pago', desde, COLS_ANT)]);
      if (mio === vez) pagos = ordenar([...r, ...a.map((x) => ({ ...x, numero: null, placas: [], tipo: 'anticipo', detalle: [], valor_total: x.valor }))]);
    } catch (e) { console.warn('[Llenadero] pagos recientes:', e); if (mio === vez) error = pagos ? 'Sin conexión con el servidor: estos son los últimos pagos que se vieron.' : 'No se pudieron traer los pagos. Revise la conexión.'; }
    if (mio === vez) pintar();
  };
  const iniciar = (c) => {
    ctx = c;
    const { $ } = global.Zona;
    $('#rp-buscar').addEventListener('input', () => { pagina = 0; pintar(); });
    $('#rep-pagos').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.rpPag) { pagina += Number(b.dataset.rpPag); pintar(); }
      else if (b.dataset.rpComp) global.LlenEmpresas.comprobante(b.dataset.rpComp, b);
      else if (b.dataset.rpOtra != null) abrir();
    });
    document.addEventListener('soporte-puesto', (e) => { const p = pagos?.find((x) => String(x.id) === e.detail.id && (x.numero ? 'pago' : 'anticipo') === e.detail.tipo); if (p) { p.soporte = e.detail.ruta; pintar(); } });
  };
  global.LlenPagosRecientes = { iniciar, abrir, pintar, resumen, ordenar };
})(globalThis);
