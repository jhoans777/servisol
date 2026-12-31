/* Servisol Group · Llenadero: pestaña Reportes, y en Turno el Excel, el WhatsApp y el último turno cerrado.
   - Mes y reportes (solo administrador y gerente): cifras y gráfico de 15 días, 1 mes o 1 año, y Excel mensual, diario y por rango.
   - Cuentas del mes (solo administrador y gerente): mes.js.
   - Pagos recientes (solo administrador y gerente): pagos-recientes.js.
   - Turnos y facturas (todos): ventas por fecha, turnos anteriores y carga histórica (solo administrador y gerente).
     El operador solo recibe de Supabase el turno abierto y los que él abrió o cerró.
   - Los campos (fechas, empresa, buscador) están fijos en llenadero.html: la actualización de cada 20 s solo cambia los resultados.
   - Las cifras de Mes y reportes las suma Supabase (llen_estadisticas_periodo, supabase/56). Se piden al abrir la pestaña y al cambiar
     de período o de empresa; la deuda, al abrir. Nunca en la lectura de cada 20 s. El operador nunca las pide. */
window.LlenInformes = (() => {
  'use strict';
  const M = window.SCMeter, R = window.SCReports, Carpeta = window.LlenCarpeta, Pagos = window.LlenPagosRecientes;
  const { $, $$, esc, soloNum, plural, cargarScript, sinTildes } = window.Zona;
  const LIB_XLSX = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js';
  const plata = (n) => (n < 0 ? '− ' : '') + '$ ' + M.num(Math.abs(n));
  const POR_PAGINA = 10;
  const COLS_PAGO = 'numero,fecha_pago,empresa_norm,empresa,placas,metodo,referencia,valor_total';
  const COLS_TURNO = 'id,fecha,ini,fin,abierto_en,cerrado_en,operador,reg:resumen->reg,total:resumen->total,desc:resumen->desc,cerro:resumen->>operador';

  let ctx = null; // lo pasa app.js: { sb, S, jefe, yo, avisar, ic, hora, badgePago, botonRem, traerTodo, tiene, leerPeriodo, leerDia, leerTurnos, irA, visible }
  let parte = 'turnos';                       // 'mes' | 'cuentas' | 'turnos' | 'pagos'
  let modo = 'mes', mes = '', anio = '', fin15 = ''; // '15d' | 'mes' | 'anio', y en qué período está cada uno
  let medida = 'm3', orden12 = { col: 'periodo', baja: false };
  let est = null, vezEst = 0, deuda = null;   // est: { datos, cargando, error, viejo }
  const vistos = new Map();                   // períodos ya consultados en esta sesión
  let vezFac = 0, facCargando = false;
  let cierres = null, pagina = 0;
  const S = () => ctx.S();
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
  const poner = (el, h) => { if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; } }; // si nada cambió, no toca la pantalla
  const kpi = (t, v, e, clase = '') => `<div class="kpi ${clase}"><small>${t}</small><b>${v}</b><em>${e}</em></div>`;
  const nombreMes = (m) => { const t = new Date(m + '-15T12:00:00-05:00').toLocaleDateString('es-CO', { timeZone: 'America/Bogota', month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const otroDia = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const otroMes = (m, n) => { const [a, b] = m.split('-').map(Number), d = new Date(Date.UTC(a, b - 1 + n, 1)); return d.toISOString().slice(0, 7); };

  /* ---------- Datos frescos para un reporte ---------- */
  const leerPagos = (p) => ctx.traerTodo('llen_recaudo', 'fecha_pago', (q) => q.eq('estado', 'activo').gte('fecha_pago', p.from).lte('fecha_pago', p.to), COLS_PAGO);
  const leerRecibido = async (desde, hasta) => { const r = await ctx.sb().rpc('llen_recibido_jefes', { p_desde: desde, p_hasta: hasta }); if (r.error) throw r.error; return r.data || []; };
  const errorPagos = (e) => (/42P01|PGRST205|42703/.test(e?.code || '') ? 'Falta ejecutar supabase/76-llenadero-control.sql para ver el recaudo de crédito.' : 'No se pudo consultar el recaudo de crédito.');
  // → el reporte ya armado, o null si no hay datos. Siempre intenta leer del servidor antes; si algo no llegó, lo dice en res.aviso
  const VIEJO = 'Sin conexión con el servidor: se usaron los datos que ya estaban en este equipo.';
  const armar = async (f) => {
    if (f.type === 'turno') {
      let viejo = false;
      try { await ctx.leerTurnos([f.id]); } catch (e) { console.warn('[Llenadero] turno:', e); viejo = true; }
      const s = S(), c = s.cierres.find((x) => x.turnoId === f.id), turno = s.turno?.id === f.id ? s.turno : c && R.deCierre(c);
      if (!turno || (viejo && !s.disp.some((d) => d.turnoId === f.id))) { ctx.avisar('No se pudo traer ese turno. Revise la conexión e intente de nuevo.', 'mal'); return null; }
      return Object.assign(R.resolve(s, { type: 'turno', turno }), { aviso: viejo ? VIEJO : '' });
    }
    const p = R.periodo(f), avisos = [];
    try { await (f.type === 'dia' ? ctx.leerDia(p.from) : ctx.leerPeriodo(p.from, p.to)); }
    catch (e) {
      console.warn('[Llenadero] reporte:', e);
      if (!ctx.tiene(p.from, p.to)) { ctx.avisar('No se pudieron traer esas fechas. Revise la conexión e intente de nuevo.', 'mal'); return null; }
      avisos.push(VIEJO);
    }
    let pagos = null, recibido = null;
    if (ctx.jefe()) { try { pagos = await leerPagos(p); } catch (e) { console.warn('[Llenadero] pagos:', e); avisos.push(errorPagos(e)); } }
    // Con una empresa escogida, lo recibido sale solo de sus viajes
    if (ctx.jefe() && !f.empresa) { try { recibido = await leerRecibido(p.from, p.to); } catch (e) { console.warn('[Llenadero] recibido:', e); avisos.push('Lo que recibió cada jefe no incluye los pagos de crédito: no se pudieron consultar.'); } }
    return Object.assign(R.resolve(S(), f, { pagos, recibido }), { aviso: avisos.join(' ') });
  };

  const bajar = async (b, hacer) => {
    if (b.getAttribute('aria-busy')) return;
    ocupado(b, true);
    try {
      await Carpeta.autorizar(); // va primero: el navegador solo pregunta justo después del toque
      const lib = cargarScript(LIB_XLSX, 'XLSX').catch(() => null); // si no carga, reportes.js arma un CSV
      const res = await hacer(); await lib;
      if (!res) return;
      const a = R.archivo(res, ctx.yo().nombre), t = await Carpeta.guardar(a.file, res.from.slice(0, 7));
      ctx.avisar([res.aviso, a.csv && 'No se pudo cargar Excel, salió en CSV.', t].filter(Boolean).join(' '), res.aviso ? 'mal' : 'ok'); pintarCarpeta();
    } catch (e) { console.warn('[Llenadero] excel:', e); ctx.avisar('No se pudo hacer el archivo. Intente de nuevo.', 'mal'); }
    finally { ocupado(b, false); }
  };

  /* ---------- Ventana de un resumen: ver, enviar por WhatsApp y descargar ---------- */
  const dRes = $('#dlg-resumen');
  let abierto = null;
  const abrirResumen = (res, titulo, f) => {
    abierto = res;
    // Turno cerrado con caja (65): su tirilla de cierre se puede volver a imprimir, como copia
    const idCierre = f?.type === 'turno' && f.id && ctx.tieneCierre?.(f.id) ? f.id : '';
    $('#rs-cierre').hidden = !idCierre; $('#rs-cierre').dataset.id = idCierre;
    $('#rs-t').textContent = titulo; $('#rs-sub').textContent = res.label; $('#rs-pre').textContent = R.whatsapp(res);
    $('#rs-facturas').hidden = res.filter.type !== 'turno' || !res.disp.length;
    if (!dRes.open) dRes.showModal();
    $('#rs-pre').scrollTop = 0;
  };
  const verResumen = async (f, titulo, b) => {
    if (b?.getAttribute('aria-busy')) return;
    if (b) ocupado(b, true);
    try { const res = await armar(f); if (res) { abrirResumen(res, titulo, f); if (res.aviso) ctx.avisar(res.aviso, 'mal'); } } finally { if (b) ocupado(b, false); }
  };
  const enviarWa = (texto) => {
    navigator.clipboard?.writeText(texto).catch(() => {});
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  };

  /* ---------- Pestaña Turno ---------- */
  const ultimo = () => S().cierres.find((c) => !String(c.turnoId).startsWith('hist-')); // la carga histórica no es un turno de verdad
  const resTurno = () => R.resolve(S(), { type: 'turno', turno: S().turno });
  const pintarTurno = () => {
    const s = S(), u = ultimo();
    $('#t-enviar').hidden = !s.turno || !!s.turno.admin; // el registro de administración no es un turno
    if (s.turno) { const t = R.whatsapp(resTurno()), p = $('#t-previa'); if (p.textContent !== t) p.textContent = t; }
    $('#t-ultimo').hidden = !u;
    if (u) $('#t-ultimo-d').textContent = `${M.dateLabel(M.dateFromTs(u.cerradoEn))} a las ${ctx.hora(u.cerradoEn)} · ${u.operador}`;
  };
  const abrirCerrado = (id, b) => verResumen({ type: 'turno', id }, 'Turno cerrado', b);

  /* ---------- Mes y reportes ---------- */
  const empresaMes = () => $('#rm-empresa').value;
  const pintarEmpresas = () => {
    const m = new Map();
    [...S().plates.map((p) => p.empresa), ...(deuda || []).map((e) => e.empresa), ...[...vistos.values()].flatMap((d) => d.resumen_empresas.map((e) => e.empresa)), ...S().disp.map((d) => d.emp)].forEach((e) => { const n = M.normEmpresa(e); if (n && !m.has(n)) m.set(n, e); });
    const h = '<option value="">Todas las empresas</option>' + [...m.values()].sort((a, b) => a.localeCompare(b)).map((e) => `<option>${esc(e)}</option>`).join('');
    const sel = $('#rm-empresa'), antes = M.normEmpresa(sel.value);
    if (sel.dataset.h === h) return;
    poner(sel, h);
    if (antes) sel.value = m.get(antes) || '';
  };
  const COLS12 = [['periodo', 'Mes'], ['despachos', 'Viajes', 1], ['m3', 'm³'], ['ventas', 'Ventas'], ['contado', 'Contado', 1], ['credito_pagado', 'Crédito pagado', 1], ['credito_pendiente', 'Crédito pendiente', 1],
    ['recaudo_pagos', 'Recaudo'], ['gastos', 'Gastos', 1], ['caja_neta', 'Caja neta']]; // 1 = en el celular no se muestra (el recaudo solo se ve allí al filtrar una empresa)
  const ventas = R.ventas, valorDe = (x) => (medida === 'm3' ? Number(x.m3) : ventas(x));
  const corto = (n) => (medida === 'm3' ? M.num(n) : n >= 1e6 ? `${(n / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : n >= 1e3 ? `${M.num(Math.round(n / 1e3))} mil` : M.num(n));
  const refer = () => (modo === '15d' ? fin15 : modo === 'anio' ? `${anio}-01-01` : `${mes}-01`);
  const soloMes = (p) => nombreMes(p.slice(0, 7)).split(' ')[0];
  const corta = (f) => new Date(f + 'T12:00:00-05:00').toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short' }).replace('.', '');
  const tituloPer = () => (modo === '15d' ? `${corta(otroDia(fin15, -14))} – ${corta(fin15)} ${fin15.slice(0, 4)}` : modo === 'anio' ? anio : nombreMes(mes));
  const nombrePer = (p) => (modo === 'anio' ? soloMes(p) : M.dateLabel(p));

  const cargarEst = async () => {
    const mio = ++vezEst, norm = M.normEmpresa(empresaMes()), args = { p_modo: modo, p_referencia: refer(), p_empresa_norm: norm || null }, k = JSON.stringify(args);
    const d = est = { datos: vistos.get(k) || null, cargando: true, error: '', viejo: false }; // lo ya visto se muestra mientras llega lo nuevo
    pintarMes();
    let datos = null, falla = null;
    const [de, a] = modo === '15d' ? [otroDia(fin15, -14), fin15] : modo === 'anio' ? [`${anio}-01-01`, `${anio}-12-31`] : [`${mes}-01`, otroDia(`${otroMes(mes, 1)}-01`, -1)];
    const quien = norm ? null : leerRecibido(de, a).catch((e) => { console.warn('[Llenadero] recibido:', e); return null; });
    try { const r = await ctx.sb().rpc('llen_estadisticas_periodo', args); if (r.error) throw r.error; datos = { ...r.data, recibido: await quien }; }
    catch (e) { console.warn('[Llenadero] estadísticas:', e); falla = e; }
    if (mio !== vezEst) return;
    d.cargando = false;
    if (datos) { vistos.set(k, datos); d.datos = datos; }
    else if (/PGRST202|42883/.test(falla?.code || '')) { d.datos = null; d.error = 'Falta ejecutar supabase/56-llenadero-estadisticas.sql en Supabase para ver estas cifras.'; }
    else if (falla?.code === '42501') { d.datos = null; d.error = 'Solo el administrador o el gerente del llenadero pueden ver estas cifras.'; }
    else if (d.datos) d.viejo = true;
    else d.error = 'No se pudieron traer estas cifras. Revise la conexión.';
    if (ctx.visible() && parte === 'mes') pintarMes();
  };
  const cargarDeuda = async () => {
    try { const r = await ctx.sb().rpc('llen_resumen_empresas', {}); if (r.error) throw r.error; deuda = r.data || []; }
    catch (e) { console.warn('[Llenadero] deuda:', e); deuda = null; }
    if (ctx.visible() && parte === 'mes') pintarMes();
  };
  const abrirMes = () => { cargarEst(); cargarDeuda(); };
  const cambiarMes = (m) => { if (!/^\d{4}-\d{2}$/.test(m) || m > M.todayStr().slice(0, 7) || m < '2020-01' || m === mes) { pintarMes(); return; } mes = m; cargarEst(); };
  const mover = (n) => {
    const hoy = M.todayStr();
    if (modo === 'mes') return cambiarMes(otroMes(mes, n));
    if (modo === 'anio') { const a = String(Number(anio) + n); if (a < '2020' || a > hoy.slice(0, 4)) return; anio = a; }
    else { const f = otroDia(fin15, n * 15); if (f < '2020-01-15') return; fin15 = f > hoy ? hoy : f; }
    cargarEst();
  };

  const grafico = (d, mejor) => {
    const max = Math.max(1, ...d.series.map(valorDe)), hoy = M.todayStr(), ahora = modo === 'anio' ? hoy.slice(0, 7) : hoy;
    return `<div class="graf graf--mes${modo === 'anio' ? ' graf--anio' : ''}" role="img" aria-label="${medida === 'm3' ? 'Metros cúbicos' : 'Ventas en pesos'} por ${modo === 'anio' ? 'mes' : 'día'}, ${esc(tituloPer())}">${d.series.map((x) => {
      const v = valorDe(x), n = Number(x.periodo.slice(8)), es = x === mejor, ir = modo === 'anio' && x.periodo.slice(0, 7) <= hoy.slice(0, 7);
      const clase = [es && 'mejor', x.periodo.startsWith(ahora) && 'ahora'].filter(Boolean).join(' ');
      return `<div class="${clase}"${ir ? ` data-rm-ir="${x.periodo.slice(0, 7)}"` : ''} title="${esc(nombrePer(x.periodo))}: ${M.num(x.m3)} m³ · ${plata(ventas(x))} · ${plural(Number(x.despachos), 'viaje', 'viajes')}"><i style="height:${Math.round((v / max) * 100)}%">${v ? `<span>${corto(v)}</span>` : ''}</i><small${modo !== 'mes' || n === 1 || n % 5 === 0 ? '' : ' class="graf__no"'}>${modo === 'anio' ? soloMes(x.periodo).slice(0, 3) : n}</small></div>`;
    }).join('')}</div>`;
  };
  const tabla12 = (d, emp, mejor) => {
    const cols = emp ? COLS12.filter(([c]) => c !== 'gastos' && c !== 'caja_neta') : COLS12.map((c) => (c[0] === 'recaudo_pagos' ? [...c, 1] : c)), hoy = M.todayStr().slice(0, 7), { col, baja } = orden12;
    const val = (x, c) => (c === 'ventas' ? ventas(x) : c === 'periodo' ? x.periodo : Number(x[c]));
    const ver = (x, c) => (c === 'm3' || c === 'despachos' ? M.num(val(x, c)) : plata(val(x, c))), cl = (m) => `n${m ? ' inf-mas' : ''}`;
    const filas = [...d.series].sort((a, b) => { const p = val(a, col), q = val(b, col); return (p < q ? -1 : p > q ? 1 : 0) * (baja ? -1 : 1) || a.periodo.localeCompare(b.periodo); });
    return `<div class="panel"><h2>Mes por mes <small>Toque un mes para ver sus días</small></h2><div class="tabla-env"><table class="tabla inf-12"><thead><tr>${cols.map(([c, t, m]) => `<th class="${c === 'periodo' ? '' : cl(m)}"${c === col ? ` aria-sort="${baja ? 'descending' : 'ascending'}"` : ''}><button type="button" data-rm-orden="${c}">${t}<i aria-hidden="true">${c === col ? (baja ? '↓' : '↑') : ''}</i></button></th>`).join('')}</tr></thead>
      <tbody>${filas.map((x) => { const m = x.periodo.slice(0, 7), futuro = m > hoy; return `<tr class="${futuro ? 'futuro' : x === mejor ? 'mejor' : ''}"${futuro ? '' : ` data-rm-ir="${m}"`}>${cols.map(([c, , q]) => (c === 'periodo' ? `<th scope="row">${futuro ? soloMes(x.periodo) : `<button type="button" class="enlace">${soloMes(x.periodo)}</button>`}</th>` : `<td class="${cl(q)}">${ver(x, c)}</td>`)).join('')}</tr>`; }).join('')}</tbody>
      <tfoot><tr>${cols.map(([c, , m]) => (c === 'periodo' ? '<th scope="row">Total</th>' : `<td class="${cl(m)}">${ver(d.totales, c)}</td>`)).join('')}</tr></tfoot></table></div></div>`;
  };
  const detalles = (d) => {
    const t = d.totales, { placas, operadores } = d.resumen_placas_operadores; if (!Number(t.despachos)) return '';
    const fila = (a, b, m3, v) => `<div class="fila"><div class="fila__d"><b>${esc(a)}</b><small>${b}</small></div><div class="fila__v"><b>${M.num(m3)} m³</b><small>${plata(v)}</small></div></div>`;
    const bloque = (nom, n, ls) => `<details class="inf-previa"><summary>${nom} <small>${n > ls.length ? `las ${ls.length} con más m³, de ${M.num(n)}` : ls.length}</small></summary><div class="lista">${ls.join('')}</div></details>`;
    const viajes = (n) => plural(Number(n), 'viaje', 'viajes');
    return `<div class="panel inf-det"><h2>Quién cargó más <small>${esc(tituloPer())}</small></h2>
      ${bloque('Empresas', Number(t.empresas), d.resumen_empresas.map((e) => fila(e.empresa, [viajes(e.viajes), Number(e.contado) && `contado ${plata(e.contado)}`, Number(e.credito_pagado) && `crédito pagado ${plata(e.credito_pagado)}`, Number(e.credito_pendiente) && `pendiente ${plata(e.credito_pendiente)}`].filter(Boolean).join(' · '), e.m3, ventas(e))))}
      ${bloque('Placas', Number(t.placas), placas.map((p) => fila(p.placa, `${esc(p.empresa)} · ${viajes(p.viajes)}${p.capacidad_m3 ? ` · tanque de ${Number(p.capacidad_m3).toLocaleString('es-CO')} m³` : ''}`, p.m3, p.valor)))}
      ${bloque('Operadores', operadores.length, operadores.map((o) => fila(o.operador, viajes(o.viajes), o.m3, o.valor)))}</div>`;
  };
  // Lo que cada administrador o gerente recibió por fuera de la caja de los turnos
  const recibieron = (d) => {
    if (!d.recibido) return '<p class="inf-nota">No se pudo consultar cuánto recibió cada administrador o gerente.</p>';
    if (!d.recibido.length) return '';
    return `<div class="panel"><h2>Recibieron administradores y gerentes <small>${esc(tituloPer())}</small></h2><p class="inf-nota">No está en la caja de los turnos.</p><div class="lista">${d.recibido.map(R.delJefe).map((q) => `<div class="fila"><div class="fila__d"><b>${esc(q.nombre)}</b>
      <small>Transferencias ${plata(q.tr)} · Crédito vendido ${plata(q.cr)}</small>${q.pagosEf || q.pagosBanco ? `<small>Pagos de crédito que registró: ${q.pagosEf ? `efectivo ${plata(q.pagosEf)}` : ''}${q.pagosEf && q.pagosBanco ? ' · ' : ''}${q.pagosBanco ? `banco ${plata(q.pagosBanco)}` : ''}</small>` : ''}</div>
      <div class="fila__v"><b>${plata(q.enMano)}</b><small>en efectivo</small></div></div>`).join('')}</div></div>`;
  };
  const pintarMes = () => {
    const hoy = M.todayStr(), inp = $('#rm-mes');
    if (document.activeElement !== inp) inp.value = mes;
    inp.max = hoy.slice(0, 7); inp.hidden = modo !== 'mes';
    $$('[data-rm-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rmModo === modo)));
    $('#rm-titulo').textContent = tituloPer();
    const [ini, fin, que] = modo === '15d' ? [fin15 < '2020-01-30', fin15 >= hoy, '15 días'] : modo === 'anio' ? [anio <= '2020', anio >= hoy.slice(0, 4), 'Año'] : [mes <= '2020-01', mes >= hoy.slice(0, 7), 'Mes'];
    $('#rm-ant').disabled = ini; $('#rm-sig').disabled = fin;
    $('#rm-ant').setAttribute('aria-label', `${que} anterior${modo === '15d' ? 'es' : ''}`); $('#rm-sig').setAttribute('aria-label', `${que} siguiente${modo === '15d' ? 's' : ''}`);
    $('#rd-dia').max = $('#rr-desde').max = $('#rr-hasta').max = hoy;
    pintarEmpresas();
    const emp = empresaMes(), norm = M.normEmpresa(emp);
    $$('[data-rm-emp]').forEach((e) => { e.hidden = !emp; e.textContent = emp ? `Solo ${emp}` : ''; });
    $('#rd-mes').textContent = nombreMes(mes);
    const d = est?.datos;
    if (!d) return poner($('#rm-cuerpo'), est?.error ? `<div class="alerta alerta--mal">${esc(est.error)}<button type="button" class="enlace" data-rm-otra>Intentar de nuevo</button></div>` : '<p class="vacio">Cargando…</p>');
    const t = d.totales, mejor = R.mejorPeriodo(d.series, medida), per = esc(tituloPer());
    const ls = (deuda || []).filter((e) => !norm || e.empresa_norm === norm), debe = ls.reduce((a, e) => a + (Number(e.saldo_pendiente) || 0), 0), deben = ls.filter((e) => Number(e.saldo_pendiente) > 0).length;
    poner($('#rm-cuerpo'), `${est.viejo ? '<div class="alerta">Sin conexión con el servidor: estas son las últimas cifras que se vieron de este período.</div>' : ''}
      <div class="kpis inf-kpis">
        ${kpi('Agua despachada', `${M.num(t.m3)} m³`, plural(Number(t.despachos), 'viaje', 'viajes'), 'kpi--os')}
        ${kpi('Contado', plata(t.contado), `Efectivo ${M.num(t.contado - t.transferencia)} · Transf. ${M.num(t.transferencia)}`)}
        ${kpi('Crédito vendido', plata(Number(t.credito_pagado) + Number(t.credito_pendiente)), `<span class="inf-pag">Pagado ${plata(t.credito_pagado)}</span><span class="inf-pen">Pendiente ${plata(t.credito_pendiente)}</span>`)}
        ${kpi('Recaudo de crédito real', plata(t.recaudo_pagos), 'Pagos recibidos en el período, por fecha de pago')}
        ${emp ? '' : kpi('Gastos', plata(t.gastos), 'Por fecha del gasto') + kpi('Caja neta', plata(t.caja_neta), 'Contado + Recaudo − Gastos', 'inf-neta')}
      </div>
      ${emp ? '<p class="inf-nota">Los gastos y la caja neta son de todo el Llenadero: se ven con “Todas las empresas”.</p>' : ''}
      ${emp ? '' : recibieron(d)}
      <div class="inf-deuda"><span>${norm ? `Deuda de ${esc(emp)} hoy` : 'Deuda total hoy'}<small>${deuda ? `De todas las fechas${norm ? '' : ` · ${plural(deben, 'empresa debe', 'empresas deben')}`}` : ''}</small></span><b>${deuda ? plata(debe) : est.cargando ? '…' : 'No disponible'}</b></div>
      <div class="panel"><div class="inf-cab"><h2>${medida === 'm3' ? 'm³' : 'Ventas'} por ${modo === 'anio' ? 'mes' : 'día'} <small>${per}</small></h2>
        <div class="seg inf-medida" role="group" aria-label="Qué mostrar"><button type="button" data-rm-medida="m3" aria-pressed="${medida === 'm3'}" aria-label="Metros cúbicos">m³</button><button type="button" data-rm-medida="valor" aria-pressed="${medida !== 'm3'}" aria-label="Ventas en pesos">$</button></div></div>
        ${mejor ? `<p class="inf-mejor">Mejor ${modo === 'anio' ? 'mes' : 'día'}: <b>${esc(modo === 'anio' ? soloMes(mejor.periodo).toLowerCase() : M.dateLabel(mejor.periodo))}</b> — ${M.num(mejor.m3)} m³ / ${plata(ventas(mejor))}</p>` : '<p class="inf-mejor">Sin ventas en este período.</p>'}
        ${grafico(d, mejor)}${medida === 'm3' ? '' : '<p class="inf-nota">Ventas = contado + crédito, por fecha de despacho.</p>'}</div>
      ${modo === 'anio' ? tabla12(d, emp, mejor) : ''}${detalles(d)}`);
  };
  const pintarCarpeta = () => {
    if (!ctx.jefe()) return;
    const hay = Carpeta.disponible(), n = Carpeta.nombre();
    $('#rd-carpeta').hidden = !hay; if (!hay) return;
    $('#rd-elegir span').textContent = n ? 'Cambiar carpeta' : 'Elegir carpeta de Excel';
    $('#rd-quitar').hidden = !n;
    $('#rd-donde').textContent = n ? `Los Excel se guardan en ${n}/AAAA-MM${Carpeta.lista() ? '' : '. Chrome le pedirá permiso al descargar'}.` : 'Sin carpeta, quedan en Descargas.';
  };
  const filtro = (type) => ({ type, empresa: empresaMes(), month: mes, day: $('#rd-dia').value, from: $('#rr-desde').value, to: $('#rr-hasta').value });
  const revisar = (type) => {
    const els = type === 'dia' ? ['#rd-dia'] : type === 'rango' ? ['#rr-desde', '#rr-hasta'] : [];
    const malo = els.map((s) => $(s)).find((e) => !e.value || e.value < '2020-01-01' || e.value > M.todayStr());
    if (malo) { ctx.avisar('Elija una fecha válida, de 2020 hasta hoy.', 'mal'); malo.focus(); }
    return !malo;
  };

  /* ---------- Facturas por fecha ---------- */
  const diaFacturas = () => $('#rf-dia').value || M.todayStr();
  const grupos = () => window.LlenComprobantes.agrupar(S().disp.filter((d) => !d.entrega), diaFacturas(), M.normEmpresa);
  const cargarFacturas = async () => {
    const mio = ++vezFac, f = diaFacturas(); facCargando = true; pintarFacturas();
    let mal = false;
    try { await ctx.leerPeriodo(f, f); } catch (e) { console.warn('[Llenadero] facturas:', e); mal = !ctx.tiene(f, f); }
    if (mio !== vezFac) return;
    facCargando = mal ? 'mal' : false; pintarFacturas();
  };
  const pintarFacturas = () => {
    const el = $('#rf-lista'), f = diaFacturas();
    $('#rf-dia').max = M.todayStr();
    if (facCargando && !ctx.tiene(f, f)) return poner(el, facCargando === 'mal' ? '<div class="alerta alerta--mal">No se pudo traer ese día.<button type="button" class="enlace" data-rf-otra>Intentar de nuevo</button></div>' : '<p class="vacio">Cargando ese día…</p>');
    const gs = grupos();
    if (!gs.length) return poner(el, '<p class="vacio">No hay ventas ese día.</p>');
    const ventas = gs.flatMap((g) => g.lista).sort((a, b) => b.ts - a.ts), det = $('.rem-dia', el), cerrado = det && !det.open;
    poner(el, `<div class="lista">${gs.map((g) => `<div class="fila"><div class="fila__d"><b>${esc(g.nombre)}</b><small>${plural(g.lista.length, 'viaje', 'viajes')} · ${M.num(g.m3)} m³ · ${g.credito ? `debe ${plata(g.credito)}` : 'pagado'}</small></div>
        <div class="fila__v"><b>${plata(g.total)}</b></div>
        <div class="fila__acc"><button type="button" class="inf-btn" data-fac="${esc(g.clave)}" aria-label="PDF del día de ${esc(g.nombre)}">${ctx.ic('hoja')}<span>PDF del día</span></button></div></div>`).join('')}</div>
      <details class="rem-dia"${cerrado ? '' : ' open'}><summary>Factura de cada venta <small>${ventas.length}</small></summary><div class="lista">${ventas.map((d) => `<div class="fila"><span class="chapa">${esc(d.placa)}</span>
        <div class="fila__d"><b>${esc(d.ec || d.emp)}</b><small>${ctx.hora(d.ts)} · ${M.num(d.m3)} m³ · ${ctx.badgePago(d)}</small></div><div class="fila__acc">${window.LlenFotos.boton(d)}${ctx.botonRem(d)}</div></div>`).join('')}</div></details>`);
  };

  /* ---------- Turnos anteriores ---------- */
  const deMemoria = () => S().cierres.map((c) => ({ id: c.turnoId, fecha: c.fecha, cerradoEn: c.cerradoEn, operador: c.operador, reg: c.resumen.reg, total: c.resumen.total, desc: c.resumen.desc }));
  const cargarCierres = async () => {
    try {
      const r = await ctx.traerTodo('llen_turnos', 'cerrado_en', (q) => q.not('cerrado_en', 'is', null), COLS_TURNO);
      cierres = r.map((t) => ({ id: t.id, fecha: t.fecha, cerradoEn: Date.parse(t.cerrado_en), operador: t.cerro || t.operador || 'Sin registrar', reg: t.reg, total: t.total, desc: t.desc })).reverse();
    } catch (e) { console.warn('[Llenadero] turnos anteriores:', e); cierres = null; }
    if (ctx.visible()) pintarCierres();
  };
  const orden = (c) => (c.hist ? Date.parse(c.fecha + 'T23:59:00-05:00') : c.cerradoEn); // la carga histórica va en su fecha, no en la que se guardó
  const pintarCierres = () => {
    const todos = cierres || deMemoria(), q = sinTildes($('#ra-buscar').value).trim(), f = $('#ra-fecha').value;
    $('#ra-quitar').hidden = !f; $('#ra-fecha').max = M.todayStr();
    const ls = todos.map((c) => ({ ...c, cierre: M.dateFromTs(c.cerradoEn), hist: String(c.id).startsWith('hist-') }))
      .sort((x, y) => orden(y) - orden(x)).filter((c) => (!f || c.fecha === f || (!c.hist && c.cierre === f)) && (!q || sinTildes(`${c.operador} ${M.dateLabel(c.fecha)} ${c.fecha.split('-').reverse().join('/')} ${c.reg ?? ''}`).includes(q)));
    const paginas = Math.max(1, Math.ceil(ls.length / POR_PAGINA)); pagina = Math.min(pagina, paginas - 1);
    const a = pagina * POR_PAGINA, ver = ls.slice(a, a + POR_PAGINA);
    poner($('#ra-lista'), ver.length ? `<div class="lista">${ver.map((c) => `<div class="fila"><div class="fila__d"><b>${esc(M.dateLabel(c.fecha))}</b><small>${esc(c.operador)}${c.hist ? '' : ` · cerrado ${c.cierre === c.fecha ? '' : esc(M.dateLabel(c.cierre)) + ' '}${ctx.hora(c.cerradoEn)}${c.desc != null ? ` · descuadre ${M.signed(c.desc)} m³` : ''}`}</small></div>
        <div class="fila__v"><b>${c.reg != null ? M.num(c.reg) + ' m³' : ''}</b><small>${c.total != null ? `${plata(c.total)} contado` : ''}</small></div>
        <div class="fila__acc"><button type="button" class="inf-btn" data-ra-ver="${esc(c.id)}" aria-label="Ver el turno del ${esc(M.dateLabel(c.fecha))}"><span>Ver</span></button></div></div>`).join('')}</div>
      ${paginas > 1 ? `<div class="inf-pag-nav"><button type="button" class="btn btn--claro btn--chico" data-ra-pag="-1"${pagina ? '' : ' disabled'}>← Más nuevos</button><span>${a + 1} a ${a + ver.length} de ${ls.length}</span><button type="button" class="btn btn--claro btn--chico" data-ra-pag="1"${pagina < paginas - 1 ? '' : ' disabled'}>Más viejos →</button></div>` : ''}`
      : `<p class="vacio">${todos.length ? 'Ningún turno coincide.' : 'Todavía no hay turnos cerrados.'}</p>`);
  };

  /* ---------- Carga histórica (administrador y gerente): escribir → revisar → guardar ---------- */
  const dHis = $('#dlg-historico'), fHis = $('#form-historico');
  let porGuardar = null;
  const decirHis = (t) => { $('.estado', fHis).textContent = t; };
  const diaAntes = (f) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
  const filaHis = () => `<tr>
    <td><input type="time" class="campo" data-c="hora" value="12:00" aria-label="Hora"></td>
    <td><input class="campo chapa-campo" data-c="placa" maxlength="7" autocapitalize="characters" placeholder="Placa" aria-label="Placa"></td>
    <td><input class="campo" data-c="empresa" maxlength="80" placeholder="Particular" aria-label="Cliente o empresa"></td>
    <td><input class="campo" inputmode="numeric" data-c="m3" placeholder="m³" aria-label="Metros cúbicos"></td>
    <td><input class="campo" inputmode="numeric" data-c="valor" placeholder="Valor" aria-label="Valor"></td>
    <td><select class="campo" data-c="pago" aria-label="Pago"><option value="Efectivo">Efectivo</option><option value="Transferencia">Transferencia</option><option value="Crédito">Crédito</option></select></td>
    <td><input class="campo" data-c="vale" maxlength="120" placeholder="Opcional" aria-label="Vale"></td>
    <td><button type="button" class="enlace enlace--rojo" data-quitar aria-label="Quitar fila">✕</button></td></tr>`;
  const pasoHis = (revisar) => {
    $('#ch-paso1').hidden = revisar; $('#ch-paso2').hidden = !revisar; decirHis('');
    if (!revisar) porGuardar = null;
  };
  const abrirHistorico = () => {
    const max = diaAntes(M.todayStr());
    $('#ch-fecha').max = $('#ch-fecha').value = max; $('#ch-filas').innerHTML = filaHis(); pasoHis(false); dHis.showModal();
  };
  const leerHis = () => $$('tr', $('#ch-filas')).map((tr, i) => {
    const g = (c) => $(`[data-c="${c}"]`, tr).value.trim(), pago = g('pago'), m3 = /^\d{1,4}$/.test(g('m3')) ? Number(g('m3')) : 0;
    const f = { hora: g('hora') || '12:00', placa: g('placa').replace(/[^A-Za-z0-9]/g, '').toUpperCase(), empresa: g('empresa') || 'Particular', m3, valor: Number(soloNum(g('valor'))) || 0,
      modo: pago === 'Crédito' ? 'Crédito' : 'Contado', medio: pago === 'Transferencia' ? 'Transferencia' : 'Efectivo', vale: g('vale') };
    return { n: i + 1, f, falta: [!f.placa && 'placa', !(m3 > 0) && 'm³ (número entero)'].filter(Boolean) };
  });
  const revisarHis = () => {
    const fecha = $('#ch-fecha').value;
    if (!fecha || fecha >= M.todayStr()) return decirHis('Elija una fecha anterior a hoy.');
    const todas = leerHis(), buenas = todas.filter((x) => !x.falta.length), malas = todas.filter((x) => x.falta.length), cero = buenas.filter((x) => !x.f.valor);
    if (!buenas.length) return decirHis('Agregue al menos una fila con placa y m³ (número entero).');
    const suma = (modo) => buenas.filter((x) => x.f.modo === modo).reduce((a, x) => a + x.f.valor, 0);
    porGuardar = { fecha, filas: buenas.map((x) => x.f) };
    pasoHis(true); porGuardar = { fecha, filas: buenas.map((x) => x.f) };
    $('#ch-revisa').innerHTML = `<p><b>${plural(buenas.length, 'venta', 'ventas')}</b> del ${esc(M.dateLabel(fecha))} · contado ${plata(suma('Contado'))} · crédito ${plata(suma('Crédito'))}${suma('Crédito') ? ' (queda como deuda en Empresas)' : ''}</p>
      ${malas.length ? `<div class="alerta alerta--mal"><b>${malas.length === 1 ? '1 fila se descarta' : `${malas.length} filas se descartan`}:</b> ${malas.map((x) => `fila ${x.n} sin ${x.falta.join(' ni ')}`).join('; ')}.</div>` : ''}
      ${cero.length ? `<div class="alerta"><b>${cero.length === 1 ? '1 venta entra en $ 0' : `${cero.length} ventas entran en $ 0`}:</b> ${cero.map((x) => `${esc(x.f.placa)} (fila ${x.n})`).join(', ')}.</div>` : ''}
      <div class="tabla-env"><table class="tabla"><thead><tr><th>Hora</th><th>Placa</th><th>Cliente</th><th>Pago</th><th class="n">m³</th><th class="n">Valor</th></tr></thead><tbody>${buenas.map(({ f }) => `<tr><td>${esc(f.hora)}</td><td>${esc(f.placa)}</td><td>${esc(f.empresa)}</td><td>${f.modo === 'Crédito' ? 'Crédito' : f.medio}</td><td class="n">${f.m3}</td><td class="n">${plata(f.valor)}</td></tr>`).join('')}</tbody></table></div>
      <div class="alerta"><b>Revise bien:</b> después de guardar no se pueden corregir ni borrar, ni siquiera como administrador.</div>`;
    $('#ch-guardar').textContent = `Guardar ${plural(buenas.length, 'venta', 'ventas')}`; $('#ch-guardar').focus();
  };
  const guardarHis = async () => {
    const b = $('#ch-guardar'), x = porGuardar; if (!x || b.getAttribute('aria-busy')) return;
    if (!navigator.onLine) return decirHis('Para guardar necesita conexión.');
    ocupado(b, true); decirHis('');
    try {
      const { error } = await ctx.sb().rpc('llen_cargar_historico', { p_fecha: x.fecha, p_filas: x.filas });
      if (error) throw error;
      dHis.close(); ctx.avisar(`${plural(x.filas.length, 'venta guardada', 'ventas guardadas')} en el ${M.dateLabel(x.fecha)}.`, 'ok');
      $('#rf-dia').value = x.fecha;
      cargarFacturas(); cargarCierres();
    } catch (e) {
      console.warn('[Llenadero] histórica:', e);
      const red = !e?.code && /fetch|network|load failed|timeout|abort/i.test(String(e?.message));
      decirHis(/permiso|denied|403/i.test(e?.message || '') ? 'No tiene permiso para esto.' : red ? 'No llegó la confirmación del servidor. Cierre y revise ese día en Facturas por fecha antes de guardar otra vez.' : 'No se pudo guardar. Revise los datos.');
    } finally { ocupado(b, false); }
  };

  /* ---------- Pestaña Reportes ---------- */
  const pintar = () => {
    if (parte === 'mes') return pintarMes();
    if (parte === 'pagos') return Pagos.pintar();
    if (parte === 'cuentas') return window.LlenMes.pintar();
    pintarFacturas(); pintarCierres();
  };
  const irParte = (p) => {
    parte = ctx.jefe() ? p : 'turnos';
    $$('[data-rep-parte]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.repParte === parte)));
    if ($('#rep-mes')) $('#rep-mes').hidden = parte !== 'mes';
    if ($('#rep-pagos')) $('#rep-pagos').hidden = parte !== 'pagos';
    if ($('#rep-cuentas')) $('#rep-cuentas').hidden = parte !== 'cuentas';
    $('#rep-turnos').hidden = parte !== 'turnos';
    if (parte === 'mes') { pintarCarpeta(); abrirMes(); } else if (parte === 'cuentas') window.LlenMes.abrir(); else if (parte === 'pagos') Pagos.abrir(); else { cargarFacturas(); cargarCierres(); pintarCierres(); }
  };
  const alAbrir = () => irParte(parte);
  const verFacturas = (dia) => { $('#rf-dia').value = dia; parte = 'turnos'; ctx.irA('reportes'); };

  const iniciar = async (c) => {
    ctx = c;
    const hoy = M.todayStr(); mes = hoy.slice(0, 7); anio = hoy.slice(0, 4); fin15 = hoy;
    $('#rf-dia').value = hoy;
    // Turno
    $('#t-wa').addEventListener('click', () => { if (S().turno) enviarWa(R.whatsapp(resTurno())); });
    $('#t-xlsx').addEventListener('click', (e) => { const t = S().turno; if (t) bajar(e.currentTarget, () => armar({ type: 'turno', id: t.id })); });
    $('#t-ultimo').addEventListener('click', (e) => { const u = ultimo(); if (u) abrirCerrado(u.turnoId, e.currentTarget); });
    // Ventana del resumen
    $('#rs-wa').addEventListener('click', () => { if (abierto) enviarWa($('#rs-pre').textContent); });
    $('#rs-xlsx').addEventListener('click', (e) => { const r = abierto; if (r) bajar(e.currentTarget, async () => r); });
    $('#rs-cierre').addEventListener('click', (e) => { const id = e.currentTarget.dataset.id; if (id) ctx.imprimirCierre(id, true); });
    $('#rs-facturas').addEventListener('click', () => { const r = abierto; dRes.close(); verFacturas(r.disp[r.disp.length - 1].fecha); });
    dRes.addEventListener('click', (e) => { if (e.target === dRes || e.target.closest('[data-cerrar]')) dRes.close(); });
    // Facturas y turnos anteriores
    $('#rf-dia').addEventListener('change', cargarFacturas);
    $('#ra-buscar').addEventListener('input', () => { pagina = 0; pintarCierres(); });
    $('#ra-fecha').addEventListener('change', () => { pagina = 0; pintarCierres(); });
    $('#ra-quitar').addEventListener('click', () => { $('#ra-fecha').value = ''; pagina = 0; pintarCierres(); });
    $('#rep-turnos').addEventListener('click', (e) => {
      const p = e.target.closest('[data-ra-pag]'), v = e.target.closest('[data-ra-ver]');
      if (p) { pagina += Number(p.dataset.raPag); return pintarCierres(); }
      if (v) return abrirCerrado(v.dataset.raVer, v);
      if (e.target.closest('[data-rf-otra]')) cargarFacturas();
    });

    // El operador no tiene ni los botones: se quitan de la página
    if (!ctx.jefe()) { ['#rep-partes', '#rep-mes', '#rep-pagos', '#rep-cuentas', '#ch-abrir'].forEach((s) => $(s).remove()); dHis.remove(); return; }
    parte = 'mes'; Pagos.iniciar(ctx); window.LlenMes.iniciar(ctx);
    $('#rep-partes').hidden = false; $('#ch-abrir').hidden = false;
    $('#rd-dia').value = $('#rr-hasta').value = hoy; $('#rr-desde').value = mes + '-01';
    $('#rep-partes').addEventListener('click', (e) => { const b = e.target.closest('[data-rep-parte]'); if (b) irParte(b.dataset.repParte); });
    $('#rm-ant').addEventListener('click', () => mover(-1));
    $('#rm-sig').addEventListener('click', () => mover(1));
    $('#rm-mes').addEventListener('change', (e) => cambiarMes(e.target.value));
    $('#rm-empresa').addEventListener('change', cargarEst);
    $('#rm-modo').addEventListener('click', (e) => { const b = e.target.closest('[data-rm-modo]'); if (b && b.dataset.rmModo !== modo) { modo = b.dataset.rmModo; cargarEst(); } });
    $('#rep-mes').addEventListener('click', (e) => {
      const x = e.target.closest('[data-rd-xlsx]'), w = e.target.closest('[data-rd-wa]');
      if (x && revisar(x.dataset.rdXlsx)) return bajar(x, () => armar(filtro(x.dataset.rdXlsx)));
      if (w && revisar(w.dataset.rdWa)) return verResumen(filtro(w.dataset.rdWa), 'Resumen para WhatsApp', w);
      if (e.target.closest('[data-rm-otra]')) return abrirMes();
      const med = e.target.closest('[data-rm-medida]'), ir = e.target.closest('[data-rm-ir]'), col = e.target.closest('[data-rm-orden]');
      if (med) { medida = med.dataset.rmMedida; pintarMes(); $(`[data-rm-medida="${medida}"]`).focus(); }
      if (col) {
        const c = col.dataset.rmOrden; orden12 = { col: c, baja: orden12.col === c ? !orden12.baja : c !== 'periodo' };
        pintarMes(); $(`[data-rm-orden="${c}"]`).focus();
      }
      if (ir) { modo = 'mes'; mes = ir.dataset.rmIr; cargarEst(); $('#rep-mes').scrollIntoView({ block: 'center' }); $('#rm-modo [aria-pressed=true]').focus({ preventScroll: true }); }
    });
    $('#rd-elegir').addEventListener('click', async () => {
      try { await Carpeta.elegir(); ctx.avisar(`Los Excel se guardarán en ${Carpeta.nombre()}.`, 'ok'); }
      catch (e) { if (e?.name !== 'AbortError') { console.warn('[Llenadero] carpeta:', e); ctx.avisar('No se pudo usar esa carpeta. Elija otra; mientras tanto, los Excel quedan en Descargas.', 'mal'); } }
      pintarCarpeta();
    });
    $('#rd-quitar').addEventListener('click', async () => { await Carpeta.quitar(); pintarCarpeta(); ctx.avisar('Los Excel vuelven a quedar en Descargas.'); });
    // Carga histórica
    $('#ch-abrir').addEventListener('click', abrirHistorico);
    $('#ch-volver').addEventListener('click', () => pasoHis(false));
    $('#ch-guardar').addEventListener('click', guardarHis);
    dHis.addEventListener('click', (e) => {
      if (e.target === dHis || e.target.closest('[data-cerrar]')) return dHis.close();
      if (e.target.closest('#ch-agregar')) return $('#ch-filas').insertAdjacentHTML('beforeend', filaHis());
      const q = e.target.closest('[data-quitar]');
      if (q && $$('tr', $('#ch-filas')).length > 1) q.closest('tr').remove();
    });
    fHis.addEventListener('submit', (e) => { e.preventDefault(); if (!porGuardar) revisarHis(); });
    await Carpeta.iniciar(); pintarCarpeta();
  };

  return { iniciar, pintar, pintarTurno, alAbrir, abrirCerrado, diaFacturas };
})();
