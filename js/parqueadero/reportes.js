/* Servisol Group · Parqueadero: pestaña Reportes (solo administrador y gerente).
   Las cuentas por día las hace Supabase (web.parq_reporte, supabase/89). Aquí se suman por período, se comparan y se pintan.
   Un día: { d: 'AAAA-MM-DD', pagaron, diarios, meses_n, meses, entraron, gastos, pico, pico_m, pico_en }. Solo lee: no guarda nada. */
(function (raiz) {
  'use strict';
  /* ---------- Cuentas (sin pantalla) ---------- */
  const mas = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const entre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1; // días, contando los dos
  const masMes = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
  const finMes = (m) => mas(masMes(m, 1) + '-01', -1);
  const semana = (d) => new Date(d + 'T00:00:00Z').getUTCDay(); // 0 domingo
  const suma = (l, k) => l.reduce((t, x) => t + Number(x[k] || 0), 0);
  const total = (l) => suma(l, 'diarios') + suma(l, 'meses');
  const MAX = 366;

  /* Qué fechas se ven y contra cuáles se comparan. f: { modo: 'mes'|'30'|'rango', mes, desde, hasta }.
     El mes que va en curso se compara con el anterior hasta el mismo día; lo demás, con los mismos días justo antes. */
  const periodo = (f, hoy) => {
    if (f.modo === 'mes') {
      const m = f.mes, a = masMes(m, -1), curso = m === hoy.slice(0, 7), fin = curso ? hoy : finMes(m);
      const hasta = curso && a + hoy.slice(7) < finMes(a) && hoy !== finMes(m) ? a + hoy.slice(7) : finMes(a);
      return { desde: m + '-01', hasta: fin, curso, antes: { desde: a + '-01', hasta } };
    }
    const desde = f.modo === '30' ? mas(hoy, -29) : f.desde, hasta = f.modo === '30' ? hoy : f.hasta;
    if (!desde || !hasta) return { error: 'Escriba las dos fechas.' };
    if (desde > hasta) return { error: 'La fecha «Desde» va antes que «Hasta».' };
    if (desde > hoy) return { error: 'Esas fechas todavía no han llegado.' };
    const fin = hasta > hoy ? hoy : hasta, n = entre(desde, fin);
    if (n > MAX) return { error: 'Escoja máximo un año.' };
    return { desde, hasta: fin, curso: fin === hoy, antes: { desde: mas(desde, -n), hasta: mas(desde, -1) } };
  };
  const cortar = (l, a, b) => l.filter((x) => x.d >= a && x.d <= b);
  /* Días completos: ni hoy, que no ha terminado, ni los de antes de usar la app */
  const completos = (l, hoy, primero) => l.filter((x) => x.d < hoy && (!primero || x.d >= primero));
  /* Las mejores fechas; con el mismo valor, la más reciente */
  const mejores = (l, k, n = 5) => l.filter((x) => x[k] > 0).sort((a, b) => b[k] - a[k] || b.d.localeCompare(a.d)).slice(0, n);
  const floja = (l, k, hoy, primero) => { const c = completos(l, hoy, primero); return c.length < 2 ? null : c.reduce((m, x) => (x[k] < m[k] ? x : m)); };
  /* Promedio de cada día de la semana, de lunes a domingo; n: cuántos hubo */
  const porSemana = (l, hoy, primero) => [1, 2, 3, 4, 5, 6, 0].map((s) => {
    const c = completos(l, hoy, primero).filter((x) => semana(x.d) === s), p = (k) => (c.length ? suma(c, k) / c.length : 0);
    return { s, n: c.length, diarios: p('diarios'), pagaron: p('pagaron'), entraron: p('entraron') };
  });
  const porMes = (l) => [...l.reduce((m, x) => m.set(x.d.slice(0, 7), [...(m.get(x.d.slice(0, 7)) || []), x]), new Map())].map(([mes, d]) => ({ mes, dias: d, total: total(d) }));
  /* Cambio en %; null si no hay con qué comparar: el período de antes tiene días sin la app o no tuvo ventas */
  const cambio = (ahora, antes, desdeAntes, primero) => (!primero || desdeAntes < primero || !antes ? null : Math.round((ahora / antes - 1) * 100));

  /* ---------- Textos ---------- */
  const SEM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'], PLURAL = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
  const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const may = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const nMes = (m) => `${MES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
  const corta = (d) => `${Number(d.slice(8))} de ${MES[Number(d.slice(5, 7)) - 1]}`;
  const larga = (d) => `${may(SEM[semana(d)])} ${corta(d)}`;

  /* ---------- Excel ---------- */
  const hojas = ({ dias, p, meses, hoy, primero, titulo, por, sacado, pared }) => {
    const neg = (v) => ({ v, negrita: true }), pl = (t, ancho = 16) => ({ t, tipo: 'plata', ancho }), n = (t, ancho = 11) => ({ t, tipo: 'num', ancho });
    const mejor = mejores(dias, 'diarios', 1)[0], sem = porSemana(dias, hoy, primero), top = mejores(sem.map((x) => ({ ...x, d: String(x.s) })), 'diarios', 1)[0];
    return [
      { nombre: 'Resumen', titulo: `Parqueadero: ${titulo}`, columnas: [{ t: 'Concepto', ancho: 34 }, pl('Valor'), n('Cantidad')], filas: [
        [neg('Total vendido'), neg(total(dias))], ['Carros diarios que pagaron', suma(dias, 'diarios'), suma(dias, 'pagaron')], ['Mensualidades (caja y gerencia)', suma(dias, 'meses'), suma(dias, 'meses_n')],
        ['Carros que entraron', null, suma(dias, 'entraron')], ['Gastos (no están restados)', suma(dias, 'gastos')], [],
        ...(mejor ? [[`Mejor fecha: ${larga(mejor.d)}`, mejor.diarios, mejor.pagaron]] : []), ...(top ? [[`Mejor día en promedio: ${SEM[top.s]}`, Math.round(top.diarios), Math.round(top.pagaron)]] : []), [],
        ['El mejor día se mide con los carros diarios'], ...(p.curso ? [['El día de hoy todavía no termina']] : []), [`Sacado el ${sacado}`], [`Por ${por}`]] },
      { nombre: 'Día por día', filtro: true, columnas: [{ t: 'Fecha', tipo: 'fecha', ancho: 12 }, { t: 'Día', ancho: 12 }, pl('Total vendido'), pl('Carros diarios'), n('Pagaron'), pl('Mensualidades'), n('Pagos mens.', 12), n('Entraron'), pl('Gastos'),
        n('Pico adentro', 13), n('Pico diarios', 13), n('Pico mensuales', 15), { t: 'Hora del pico', tipo: 'fechahora', ancho: 17 }],
        filas: dias.map((x) => [x.d, may(SEM[semana(x.d)]), x.diarios + x.meses, x.diarios, x.pagaron, x.meses, x.meses_n, x.entraron, x.gastos, x.pico, x.pico - x.pico_m, x.pico_m, x.pico_en ? pared(x.pico_en) : null]) },
      { nombre: 'Días de la semana', titulo: 'Promedio de cada día de la semana', columnas: [{ t: 'Día', ancho: 14 }, n('Cuántos hubo', 14), pl('Carros diarios'), { t: 'Pagaron', tipo: 'decimal', ancho: 11 }, { t: 'Entraron', tipo: 'decimal', ancho: 11 }],
        filas: sem.map((x) => [may(SEM[x.s]), x.n, ...(x.n ? [Math.round(x.diarios), Math.round(x.pagaron * 10) / 10, Math.round(x.entraron * 10) / 10] : [])]) },
      { nombre: 'Por mes', titulo: 'Venta por mes', columnas: [{ t: 'Mes', ancho: 20 }, pl('Total vendido'), pl('Carros diarios'), n('Pagaron'), pl('Mensualidades'), n('Entraron'), pl('Gastos')],
        filas: meses.map((m) => [may(nMes(m.mes)), m.total, suma(m.dias, 'diarios'), suma(m.dias, 'pagaron'), suma(m.dias, 'meses'), suma(m.dias, 'entraron'), suma(m.dias, 'gastos')]) },
    ];
  };

  /* ---------- Pantalla ---------- */
  const crear = ({ rpc, Z, Excel, textoError, quien, visible }) => {
    const { $, $$, esc, num, hora, plural, avisar } = Z, plata = (n) => '$\u00a0' + num(n), hoyDe = () => Z.hoyStr();
    const f = { modo: 'mes', mes: hoyDe().slice(0, 7), desde: mas(hoyDe(), -29), hasta: hoyDe() };
    let ver = 'diarios', dia = null, anual = null, viejo = null, error = '', turno = 0; // anual: los últimos 12 meses; viejo: un período de más atrás
    const NOM = { diarios: 'plata', pagaron: 'carros que pagaron', entraron: 'carros que entraron' };
    const carros = (n) => plural(n, 'carro', 'carros'), valor = (v) => (ver === 'diarios' ? plata(Math.round(v)) : carros(Math.round(v)));
    // Los últimos 12 meses, desde que se usa la app
    const losMeses = () => porMes(anual.dias.filter((x) => x.d.slice(0, 7) >= (anual.primero || anual.hasta).slice(0, 7)));
    const iniAnual = () => masMes(hoyDe().slice(0, 7), -11) + '-01';
    // Los datos que cubren desde esa fecha, si ya están
    const datosDe = (p) => [anual, viejo].find((x) => x && x.desde <= p.antes.desde && x.hasta >= p.hasta) || null;

    const leer = async () => {
      const mio = ++turno, hoy = hoyDe(), p = periodo(f, hoy); if (p.error) return pintar();
      const ini = iniAnual(), pedir = async (a, b) => ({ ...await rpc('parq_reporte', { p_desde: a, p_hasta: b }), desde: a, hasta: b });
      try {
        const [x, y] = await Promise.all([pedir(ini, hoy), p.antes.desde < ini ? pedir(p.antes.desde, p.hasta) : null]);
        if (mio !== turno) return; // ya se pidió otra cosa
        anual = x; viejo = y; error = '';
      } catch (e) { if (mio !== turno) return; error = textoError(e); }
      if (visible()) pintar();
    };
    // Al cambiar de fechas solo se vuelve a leer si falta algo
    const cambiar = () => { dia = null; const p = periodo(f, hoyDe()); pintar(); if (!p.error && !datosDe(p)) leer(); };

    const detalle = (x) => {
      const pico = !x.pico ? 'Sin carros adentro' : `Hora pico: ${hora(x.pico_en)}, con ${carros(x.pico)} adentro (${num(x.pico - x.pico_m)} de pago diario y ${num(x.pico_m)} mensuales)`;
      return `<div class="rp-det"><div class="rp-cab"><b>${esc(larga(x.d))}</b><b>${plata(x.diarios + x.meses)}</b></div>
        <small>Carros diarios ${plata(x.diarios)} · Mensualidades ${plata(x.meses)} · Gastos ${plata(x.gastos)}</small>
        <small>${x.pagaron === 1 ? 'Pagó' : 'Pagaron'} ${carros(x.pagaron)} · Entraron ${num(x.entraron)}</small><small>${pico}</small></div>`;
    };
    const barra = (atr, activa, texto, alto, segs, pie, arriba = '') => `<button type="button" ${atr} aria-pressed="${activa}" aria-label="${esc(texto)}">${arriba ? `<span>${arriba}</span>` : ''}${segs.map(([c, v]) => (v > 0 ? `<i class="rp-${c}" style="height:${Math.max(1, Math.round(v * alto))}px"></i>` : '')).join('')}<span>${pie}</span></button>`;

    const pintar = () => {
      const hoy = hoyDe(), p = periodo(f, hoy), cu = $('#rp-cuerpo');
      $$('#rp-modo button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rpModo === f.modo)));
      $('#rp-mes-caja').hidden = f.modo !== 'mes'; $('#rp-rango').hidden = f.modo !== 'rango';
      const mes = $('#rp-mes'); if (document.activeElement !== mes) mes.value = f.mes; mes.max = hoy.slice(0, 7); $('#rp-desde').max = $('#rp-hasta').max = hoy;
      for (const k of ['desde', 'hasta']) { const c = $('#rp-' + k); if (document.activeElement !== c) c.value = f[k] || ''; }
      $('#rp-sig').disabled = f.mes >= hoy.slice(0, 7); $('#rp-ant').disabled = !!anual?.primero && f.mes <= anual.primero.slice(0, 7);
      const D = p.error ? null : datosDe(p); $('#rp-excel').disabled = !D;
      const aviso = error ? `<div class="alerta alerta--mal" role="alert">${esc(error)}${D ? ' Lo que ve puede estar atrasado.' : ''}</div>` : '';
      if (!D) { cu.innerHTML = aviso || `<p class="vacio">${esc(p.error || 'Cargando…')}</p>`; return; }

      const l = cortar(D.dias, p.desde, p.hasta), a = cortar(D.dias, p.antes.desde, p.antes.hasta), pr = D.primero, ch = cambio(total(l), total(a), p.antes.desde, pr);
      const contra = f.modo === 'mes' ? `${nMes(masMes(f.mes, -1))}${p.curso ? ` hasta el ${Number(p.antes.hasta.slice(8))}` : ''}` : `los ${num(l.length)} días de antes (${corta(p.antes.desde)} a ${corta(p.antes.hasta)})`;
      const kpi = (t, b, e) => `<div class="kpi"><small>${t}</small><b>${b}</b><em>${e}</em></div>`;
      const rango = f.modo === 'mes' ? may(nMes(f.mes)) : `${corta(p.desde)} a ${corta(p.hasta)}`;
      // Mejores fechas y días de la semana: con los carros diarios. Una empresa que paga varios meses juntos no hace mejor un día
      const top = mejores(l, ver), fl = floja(l, ver, hoy, pr), sem = porSemana(l, hoy, pr), conDatos = sem.filter((x) => x.n), mS = Math.max(0, ...sem.map((x) => x[ver])), ms = conDatos.find((x) => x[ver] === mS && mS > 0);
      if (!l.some((x) => x.d === dia)) dia = (top[0] || l[l.length - 1])?.d || null;
      const alto = (x) => (ver === 'diarios' ? x.diarios + x.meses : x[ver]), mD = Math.max(1, ...l.map(alto)), sel = l.find((x) => x.d === dia);
      const ms12 = losMeses(), mM = Math.max(1, ...ms12.map((x) => x.total)), mejorMes = ms12.reduce((m, x) => (x.total > (m?.total || 0) ? x : m), null);
      const M1 = (v) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : v ? `${num(Math.round(v / 1e3))} mil` : '');
      cu.innerHTML = `${aviso}
        <div class="tarjeta"><small class="rp-s">Total vendido · ${esc(rango)}</small><b class="rp-total">${plata(total(l))}</b>
          ${ch == null ? '<small class="rp-s">Todavía no hay un período anterior completo para comparar.</small>' : `<span class="badge badge--${ch < 0 ? 'mal' : 'ok'}">${ch < 0 ? '▼ Bajó' : ch ? '▲ Subió' : 'Igual:'} ${num(Math.abs(ch))} %</span> <small class="rp-en">frente a ${esc(contra)}: ${plata(total(a))}</small>`}</div>
        <div class="kpis">${kpi('Carros diarios', plata(suma(l, 'diarios')), `${carros(suma(l, 'pagaron'))} ${suma(l, 'pagaron') === 1 ? 'pagó' : 'pagaron'}`)}${kpi('Mensualidades', plata(suma(l, 'meses')), `${plural(suma(l, 'meses_n'), 'pago', 'pagos')}, caja y gerencia`)}${kpi('Carros que entraron', num(suma(l, 'entraron')), 'Diarios y mensuales')}${kpi('Gastos', plata(suma(l, 'gastos')), 'No están restados')}</div>
        <div class="seg seg--tres" role="group" aria-label="Medir por">${[['diarios', 'Plata'], ['pagaron', 'Pagaron'], ['entraron', 'Entraron']].map(([k, t]) => `<button type="button" data-rp-ver="${k}" aria-pressed="${k === ver}">${t}</button>`).join('')}</div>
        <div class="tarjeta"><div class="rp-cab"><h2>Mejor día de la semana</h2><small class="rp-s">promedio de ${NOM[ver]}</small></div>
          ${ms ? `<p class="rp-mejor"><b>Los ${PLURAL[ms.s]}</b>: ${valor(ms[ver])}${ver === 'diarios' ? ` y ${carros(Math.round(ms.pagaron))}` : ''} en promedio</p>` : '<p class="vacio">Aún no hay días completos en estas fechas.</p>'}
          ${ms ? `<div class="rp-sem">${sem.map((x) => `<div${x === ms ? ' class="mejor"' : ''}><span>${may(SEM[x.s])}</span><i><u style="width:${mS ? Math.round(x[ver] / mS * 100) : 0}%"></u></i><b>${x.n ? valor(x[ver]) : '–'}</b></div>`).join('')}</div>${Math.min(...sem.map((x) => x.n)) < 8 ? '<p class="nota">Son pocas semanas: con dos o tres meses el promedio es más confiable.</p>' : ''}` : ''}</div>
        <div class="tarjeta"><div class="rp-cab"><h2>Mejores fechas</h2><small class="rp-s">por ${NOM[ver]}</small></div>
          ${top.length ? `<div class="lista">${top.map((x, i) => `<button type="button" class="fila fila--btn" data-rp-dia="${x.d}"><span class="fila__d"><b>${i + 1}. ${esc(larga(x.d))}</b><small>${x.pagaron === 1 ? 'Pagó' : 'Pagaron'} ${carros(x.pagaron)} · Entraron ${num(x.entraron)}</small></span><span class="fila__v"><b>${ver === 'diarios' ? plata(x.diarios) : num(x[ver])}</b></span></button>`).join('')}</div>${fl ? `<p class="nota">La más floja: ${esc(larga(fl.d).toLowerCase())}, ${valor(fl[ver])}.</p>` : ''}` : '<p class="vacio">No hubo movimiento en estas fechas.</p>'}
          ${ver === 'diarios' ? '<p class="nota">Se mide con los carros diarios, sin mensualidades.</p>' : ''}</div>
        <div class="tarjeta" id="rp-dias"><div class="rp-cab"><h2>Día por día</h2><small class="rp-s">${ver === 'diarios' ? 'total vendido' : NOM[ver]}</small></div>
          ${ver === 'diarios' ? '<p class="rp-ley"><span><i class="rp-d"></i>Carros diarios</span><span><i class="rp-m"></i>Mensualidades</span></p>' : ''}
          <div class="rp-barras${l.length > 31 ? ' rp-barras--largo' : ''}">${l.map((x, i) => { const n = Number(x.d.slice(8)), rot = n === 1 && i ? MES[Number(x.d.slice(5, 7)) - 1].slice(0, 3) : i === 0 || n % 5 === 0 || x.d === dia ? n : '&nbsp;';
            return barra(`data-rp-dia="${x.d}"`, x.d === dia, `${larga(x.d)}: ${ver === 'diarios' ? plata(alto(x)) : carros(alto(x))}`, 100 / mD, ver === 'diarios' ? [['m', x.meses], ['d', x.diarios]] : [[ver === 'pagaron' ? 'd' : 'g', x[ver]]], rot); }).join('')}</div>
          <div aria-live="polite">${sel ? detalle(sel) : ''}</div>
          <p class="nota">La hora pico sale de las entradas y salidas registradas: si un carro se fue y nadie le dio salida, sigue contando adentro.</p></div>
        <div class="tarjeta"><div class="rp-cab"><h2>Venta por mes</h2><small class="rp-s">${mejorMes ? `el mejor: ${nMes(mejorMes.mes)}, ${plata(mejorMes.total)}` : ''}</small></div>
          <p class="rp-ley"><span><i class="rp-d"></i>Carros diarios</span><span><i class="rp-m"></i>Mensualidades</span></p>
          <div class="rp-barras rp-barras--mes">${ms12.map((x) => barra(`data-rp-mes="${x.mes}"`, f.modo === 'mes' && x.mes === f.mes, `${nMes(x.mes)}: ${plata(x.total)}`, 110 / mM, [['m', suma(x.dias, 'meses')], ['d', suma(x.dias, 'diarios')]], MES[Number(x.mes.slice(5)) - 1].slice(0, 3) + (x === mejorMes ? ' ★' : ''), M1(x.total) || '&nbsp;')).join('')}</div></div>`;
      const bm = $('.rp-barras--mes', cu); bm.scrollLeft = bm.scrollWidth; // en celular se ve primero lo más nuevo
    };

    const excel = () => {
      const hoy = hoyDe(), p = periodo(f, hoy), D = !p.error && datosDe(p); if (!D) return;
      const titulo = f.modo === 'mes' ? nMes(f.mes) : `${corta(p.desde)} de ${p.desde.slice(0, 4)} a ${corta(p.hasta)} de ${p.hasta.slice(0, 4)}`;
      try {
        const b = Excel.libro(hojas({ dias: cortar(D.dias, p.desde, p.hasta), p, meses: losMeses(), hoy, primero: D.primero, titulo, por: quien(), pared: (t) => Date.parse(t) - 5 * 3600e3,
          sacado: new Date().toLocaleString('es-CO', { ...Z.TZ, dateStyle: 'long', timeStyle: 'short' }) }));
        const url = URL.createObjectURL(new Blob([b], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        const e = Object.assign(document.createElement('a'), { href: url, download: `Reporte parqueadero ${titulo}.xlsx` });
        document.body.appendChild(e); e.click(); e.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); avisar('Excel descargado.', 'ok');
      } catch (e) { console.warn('[Parqueadero] Excel del reporte', e); avisar('No se pudo hacer el Excel. Intente de nuevo.', 'mal'); }
    };

    const eventos = () => {
      const v = $('[data-vista=reportes]');
      v.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
        if (d.rpModo) { f.modo = d.rpModo; return cambiar(); }
        if (b.id === 'rp-ant' || b.id === 'rp-sig') { f.mes = masMes(f.mes, b.id === 'rp-ant' ? -1 : 1); return cambiar(); }
        if (b.id === 'rp-excel') return excel();
        const foco = (s) => $(s, v)?.focus({ preventScroll: true });
        if (d.rpVer) { ver = d.rpVer; pintar(); return foco(`[data-rp-ver="${ver}"]`); }
        if (d.rpMes) { f.modo = 'mes'; f.mes = d.rpMes; cambiar(); return foco(`[data-rp-mes="${f.mes}"]`); }
        if (d.rpDia) {
          const deLista = b.classList.contains('fila'), x = $('.rp-barras', v).scrollLeft; dia = d.rpDia; pintar();
          $('.rp-barras', v).scrollLeft = x; foco(`.rp-barras [data-rp-dia="${dia}"]`);
          if (deLista) { $('#rp-dias').scrollIntoView({ block: 'center' }); $(`.rp-barras [data-rp-dia="${dia}"]`, v)?.scrollIntoView({ block: 'nearest', inline: 'center' }); }
        }
      });
      v.addEventListener('change', (e) => {
        if (e.target.id === 'rp-mes') { const m = e.target.value; if (/^20\d\d-\d\d$/.test(m) && m <= hoyDe().slice(0, 7)) { f.mes = m; cambiar(); } else e.target.value = f.mes; }
        else if (e.target.id === 'rp-desde' || e.target.id === 'rp-hasta') { f[e.target.id.slice(3)] = e.target.value; cambiar(); }
      });
    };
    return { eventos, pintar, leer };
  };

  const api = { mas, entre, masMes, finMes, semana, suma, total, periodo, cortar, completos, mejores, floja, porSemana, porMes, cambio, hojas, crear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ParqReportes = api;
})(typeof window !== 'undefined' ? window : globalThis);
