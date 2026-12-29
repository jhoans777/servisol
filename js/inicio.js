/* Servisol Group · Tablero «Inicio» del administrador.
   Lo carga js/sesion.js SOLO cuando entra un administrador. Todos los números llegan ya calculados de
   web.inicio_resumen (supabase/66), que vuelve a revisar que sea administrador: aquí no se aplican tarifas y la única suma es el total
   de contado del Parqueadero: la caja de los turnos más lo que cobró administración (supabase/84).
   Lo único aparte es quién está en la estación (Servi 10): sale del cuadro de turnos, que el administrador puede leer. */
(function (raiz) {
  'use strict';
  const TZ = 'America/Bogota';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hay = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
  const num = (n) => (Number(n) < 0 ? '-' : '') + String(Math.round(Math.abs(Number(n)))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const plata = (n) => (Number(n) < 0 ? '-$ ' : '$ ') + num(Math.abs(Number(n)));
  const plural = (n, uno, varios) => `${num(n)} ${Number(n) === 1 ? uno : varios}`;
  const dos = (n) => String(n).padStart(2, '0');

  /* ---------- Fechas: siempre de Colombia, 'AAAA-MM-DD' ---------- */
  const hoyCo = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
  const horaCo = (t) => new Date(t).toLocaleTimeString('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const fecha = (f) => { const [a, m, d] = f.split('-').map(Number); return `${d} ${MESES[m - 1].slice(0, 3)} ${a}`; };
  const momento = (t) => { const f = hoyCo(new Date(t).getTime()); return `${f === hoyCo() ? 'hoy' : fecha(f)}, ${horaCo(t)}`; };
  const finDeMes = (ym) => { const [a, m] = ym.split('-').map(Number); return `${ym}-${dos(new Date(Date.UTC(a, m, 0)).getUTCDate())}`; };
  const nombreMes = (ym) => { const [a, m] = ym.split('-').map(Number); return `${MESES[m - 1][0].toUpperCase()}${MESES[m - 1].slice(1)} ${a}`; };
  const ultimosMeses = (hoy, n = 24) => {
    const [a, m] = hoy.split('-').map(Number);
    return Array.from({ length: n }, (_, i) => { const t = a * 12 + (m - 1) - i; return `${Math.floor(t / 12)}-${dos((t % 12) + 1)}`; });
  };
  const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && !Number.isNaN(Date.parse(f + 'T00:00:00Z')) && new Date(f + 'T00:00:00Z').toISOString().startsWith(f);
  // f: {modo: dia|mes|rango, dia, mes, desde, hasta}. Vacío = hoy o este mes: si la página queda abierta de un día para otro, cambia sola
  const rango = (f, hoy) => {
    if (f.modo === 'mes') { const ym = f.mes || hoy.slice(0, 7), fin = finDeMes(ym); return { desde: `${ym}-01`, hasta: fin > hoy ? hoy : fin, texto: nombreMes(ym) }; }
    if (f.modo === 'rango') {
      if (!esFecha(f.desde) || !esFecha(f.hasta)) return { error: 'Escoja las dos fechas.' };
      if (f.desde > f.hasta) return { error: 'La fecha «desde» debe ser antes que la fecha «hasta».' };
      if (f.hasta > hoy) return { error: 'La fecha «hasta» no puede ser después de hoy.' };
      if (f.desde < '2020-01-01') return { error: 'Escoja una fecha desde 2020.' };
      if ((Date.parse(f.hasta) - Date.parse(f.desde)) / 864e5 > 1100) return { error: 'Escoja un rango de máximo 3 años.' };
      return { desde: f.desde, hasta: f.hasta, texto: `${fecha(f.desde)} a ${fecha(f.hasta)}` };
    }
    const d = f.dia || hoy;
    if (!esFecha(d)) return { error: 'Escoja la fecha.' };
    if (d > hoy) return { error: 'Escoja hoy o un día anterior.' };
    return { desde: d, hasta: d, texto: d === hoy ? 'Hoy' : fecha(d) };
  };

  /* ---------- Piezas ---------- */
  const SIN = '<span class="sin">Sin datos</span>';
  const insignia = (t) => `<span class="fijo">${esc(t)}</span>`;
  const V = (n, f = num) => (hay(n) ? f(n) : SIN);
  const cifra = (t, v, nota = '') => `<div class="cifra"><dt>${t}</dt><dd>${v}${nota ? `<small>${nota}</small>` : ''}</dd></div>`;
  const cifras = (texto, ...c) => `<p class="tab__per">${esc(texto)}</p><dl class="cifras">${c.join('')}</dl>`;
  // Renglón que NO depende del filtro: lleva siempre su insignia
  const fila = (t, marca, v, nota = '', tono = '') => `<div class="ren${tono ? ` ren--${tono}` : ''}"><dt>${t} ${insignia(marca)}</dt><dd>${v}${nota ? `<small>${nota}</small>` : ''}</dd></div>`;
  const filas = (...f) => `<dl class="rens">${f.join('')}</dl>`;
  const VIVO = 'Tiempo real', F30 = 'Fijo 30 días', QNA = 'Quincena actual', TOTAL = 'Acumulado total';

  /* ---------- Servi 10: quién está en la estación ----------
     x: { cuadro: filas de s10_cuadro con su bombero, celadores: s10_celadores_bomba }. Misma regla que «En turno ahora» (inicio_personal, supabase/66).
     Un turno que pasa de medianoche sigue contando al otro día; en un turno partido, el rato del medio no cuenta. */
  const enEstacion = ({ cuadro, celadores }, ahora) => {
    const ms = (dia, h) => Date.parse(`${dia}T${h.slice(0, 5)}:00-05:00`), out = new Map();
    const ver = (nombre, dia, a, b, celador) => {
      const ini = ms(dia, a), fin = ms(dia, b) + (b.slice(0, 5) <= a.slice(0, 5) ? 864e5 : 0);
      if (ahora >= ini && ahora < fin && !out.has(nombre)) out.set(nombre, { nombre, hasta: fin, celador });
    };
    for (const c of cuadro) if (c.turno_id && c.s10_bomberos?.activo) for (const t of c.tramos || []) ver(c.s10_bomberos.nombre, c.fecha, t.desde, t.hasta, false);
    for (const c of celadores) if (!c.falto) ver(c.nombre, c.dia, c.inicia, c.termina, true);
    return [...out.values()].sort((a, b) => a.celador - b.celador || a.nombre.localeCompare(b.nombre, 'es'));
  };
  const hoyPuesto = (x, ahora) => { const h = hoyCo(ahora); return x.cuadro.some((c) => c.fecha === h && c.turno_id); };
  const leerEstacion = async (sb) => {
    const ayer = hoyCo(Date.now() - 864e5), manana = hoyCo(Date.now() + 864e5); // hasta mañana, por si la página queda abierta
    const [a, b] = await Promise.all([
      sb.from('s10_cuadro').select('fecha,turno_id,tramos,s10_bomberos(nombre,activo)').gte('fecha', ayer).lte('fecha', manana),
      sb.rpc('s10_celadores_bomba', { p_desde: ayer, p_hasta: manana })]);
    if (a.error || b.error) throw a.error || b.error;
    return { cuadro: a.data, celadores: b.data || [] };
  };

  /* ---------- Tarjetas: cada una recibe su parte del resumen y el texto del período ---------- */
  const CUERPO = {
    llenadero: (d, per) => {
      const t = d.turno, m = d.medidor;
      return cifras(per,
        cifra('Agua vendida', `${V(d.m3)} m³`, plural(d.despachos, 'despacho', 'despachos')),
        cifra('Contado', V(d.contado, plata), `${V(d.contado_m3)} m³`),
        cifra('Crédito', V(d.credito, plata), `${V(d.credito_m3)} m³`),
        cifra('Abonos a créditos', V(d.abonos, plata), 'recibidos'))
      + filas(
        fila('Deuda de créditos', TOTAL, V(d.deuda, plata)),
        fila('Vendido', F30, V(d.vendido_30, plata)),
        fila('Turno abierto', VIVO, t ? esc(t.operador) : 'Ninguno', t ? `${t.de_ayer ? '<b>Tiene ventas de días anteriores: falta cerrarlo.</b> ' : ''}Desde ${momento(t.abierto_en)}` : '', t?.de_ayer ? 'ojo' : ''),
        fila('Efectivo por consignar', VIVO, t ? V(t.por_consignar, plata) : SIN, t && !hay(t.por_consignar) ? 'Falta instalar las consignaciones' : ''),
        fila('Cierres por revisar', VIVO, V(d.cierres_revisar), !hay(d.cierres_revisar) ? 'Falta instalar las consignaciones' : Number(d.saldo_cerrados) > 0 ? `Turnos cerrados que deben ${plata(d.saldo_cerrados)} por consignar` : 'Ningún turno cerrado debe plata', Number(d.cierres_revisar) > 0 ? 'ojo' : ''),
        fila('Medidor contra despachado', 'Último turno cerrado', m ? (Number(m.diferencia) === 0 ? 'Cuadra' : `${Number(m.diferencia) > 0 ? '+' : ''}${num(m.diferencia)} m³`) : SIN,
          m ? `Medidor ${num(m.medidor)} · despachado ${num(m.despachado)} m³` : '', m && Number(m.diferencia) !== 0 ? 'ojo' : ''));
    },
    parqueadero: (d, per) => cifras(per,
        ...(d.administracion ? [cifra('Contado en total', V(Number(d.efectivo_periodo) + Number(d.administracion.efectivo), plata), 'turnos más administración')] : []),
        cifra(d.administracion ? 'Caja de turnos' : 'Contado que debió quedar', V(d.efectivo_periodo, plata), 'efectivo cobrado menos gastos'),
        ...(d.administracion ? [cifra('Administración / Gerencia', V(d.administracion.efectivo, plata), `efectivo · ${plural(d.administracion.carros, 'carro diario', 'carros diarios')}${[['transferencia', 'transferencia'], ['tarjeta', 'tarjeta']].filter(([k]) => Number(d.administracion[k])).map(([k, t]) => ` · ${t} ${plata(d.administracion[k])}`).join('')}`)] : []),
        cifra('Pagaron los mensuales', V(d.mensuales_valor, plata), plural(d.mensuales_placas, 'vehículo', 'vehículos')))
      + filas(
        fila('Carros adentro', VIVO, V(d.adentro)),
        fila('Debe haber en caja', 'Turno abierto', d.turno ? V(d.turno.debe_haber, plata) : 'Sin turno', d.turno ? `${esc(d.turno.nombre)} · desde ${momento(d.turno.abierto_en)}` : '')),
    remisiones: (d, per) => cifras(per, cifra('Viajes hechos', V(d.viajes)))
      + filas(fila('Conductores activos', VIVO, V(d.conductores))),
    // Une dos partes del resumen (personal y nómina): si falla una, la otra se muestra
    personal: (d, per, r) => {
      const e = d.ok ? d.en_turno : null, q = r.nomina || {}, nov = d.ok ? d.novedades : null;
      const estado = !q.ok ? SIN : q.con_deuda > 0 ? `Se deben ${plural(q.quincenas_debidas, 'quincena', 'quincenas')}` : q.pendientes > 0 ? `${plural(q.pendientes, 'pendiente', 'pendientes')}` : 'Al día';
      return `<div class="tab__dos"><div>${filas(
        fila('En turno ahora', VIVO, e ? num(e.total) : SIN),
        ...(e ? [['Llenadero', e.llenadero, 'han despachado hoy'], ['Parqueadero', e.parqueadero, 'con celadores'], ['En ruta', e.ruta, ''], ['Servi 10', e.servi10, 'programados']]
          .map(([t, n, x]) => `<div class="ren ren--sub"><dt>${t}${x ? ` <small>${x}</small>` : ''}</dt><dd>${num(n)}</dd></div>`) : []),
        fila('Empleados', VIVO, d.ok ? num(d.nomina + d.bomberos) : SIN, d.ok ? `${num(d.nomina)} en nómina general · ${num(d.bomberos)} en Servi 10` : ''))}</div>
      <div>${filas(
        fila('Total a pagar', QNA, V(q.total, plata), q.ok ? `Nómina general · ya pagado ${plata(q.pagado)}${q.sin_valor ? ` · <b>${plural(q.sin_valor, 'persona', 'personas')} sin valor todavía</b>` : ''}` : ''),
        fila('Total Servi 10', QNA, hay(q.bomberos_total) ? plata(q.bomberos_total) : SIN, q.ok && !hay(q.bomberos_total) ? 'Aparece al cerrar la quincena de Servi 10' : ''),
        fila('Estado de pagos', VIVO, estado, q.ok ? `${num(q.al_dia)} al día · ${num(q.pendientes)} pendientes · ${plural(q.con_deuda, 'persona', 'personas')} con quincenas debidas` : '', q.con_deuda > 0 ? 'mal' : q.pendientes > 0 ? 'ojo' : ''),
        fila('Próximo pago', QNA, q.proximo_pago ? fecha(q.proximo_pago) : SIN),
        fila('Novedades', VIVO, nov ? num(nov.vacaciones + nov.incapacidades) : SIN, nov ? `${num(nov.vacaciones)} en vacaciones · ${plural(nov.incapacidades, 'incapacidad', 'incapacidades')}` : ''))}</div></div>`;
    },
    servi10: (d, per, r) => {
      const x = r.estacion, l = x ? enEstacion(x, Date.now()) : [];
      return `<div class="turno"><p class="turno__t">En la estación ahora ${insignia(VIVO)}</p>${!x ? `<p class="tab__nota">${SIN}</p>`
        : l.length ? `<ul class="turno__l">${l.map((p) => `<li><b>${esc(p.nombre)}</b><small>${p.celador ? 'Celador · ' : ''}hasta las ${horaCo(p.hasta)}</small></li>`).join('')}</ul>` : ''}${!x ? '' : !hoyPuesto(x, Date.now()) ? '<p class="tab__nota">Los bomberos no tienen turnos puestos hoy en el cuadro.</p>' : l.length ? '' : '<p class="tab__nota">No hay nadie en turno a esta hora.</p>'}
        <a class="recuerda__ir" href="servi10.html#cuadro">Ver cuadro →</a></div>`
        + filas(fila('Bomberos activos', VIVO, V(d.bomberos)));
    },
    usuarios: (d) => filas(
      fila('Cuentas activas', VIVO, V(d.activas), `${plural(d.admin, 'administrador', 'administradores')} · ${plural(d.gerente, 'gerente', 'gerentes')} · ${plural(d.empleado, 'empleado', 'empleados')}`),
      fila('Cuentas bloqueadas', VIVO, V(d.bloqueadas))),
  };
  const TARJETAS = [
    { id: 'servi10', ic: 'servi10', titulo: 'EDS Servi 10', href: 'servi10.html' },
    { id: 'llenadero', ic: 'llenadero', titulo: 'Llenadero de agua', href: 'llenadero.html', ancha: true },
    { id: 'parqueadero', ic: 'parqueadero', titulo: 'Parqueadero', href: 'parqueadero.html' },
    { id: 'personal', ic: 'nomina', titulo: 'Empleados y nómina', href: 'nomina.html', ancha: true },
    { id: 'remisiones', ic: 'remisiones', titulo: 'Entregas', href: 'entregas.html' },
    { id: 'usuarios', ic: 'usuarios', titulo: 'Usuarios', href: 'usuarios.html' },
  ];
  // r: respuesta de la base, o null mientras carga
  const cuerpo = (id, r, per) => {
    if (!r) return '<p class="tab__nota">Cargando…</p>';
    const d = r[id] || {};
    if (!d.ok && !(id === 'personal' && r.nomina?.ok)) return `<p class="tab__nota">${SIN} Este módulo no se pudo calcular.</p>`;
    return CUERPO[id](d, per, r);
  };
  const errorTexto = (e) => {
    const t = `${e?.code || ''} ${e?.message || ''}`;
    if (/PGRST202|42883|Could not find the function/i.test(t)) return 'Falta instalar en Supabase el archivo 66-inicio-resumen-visitas.sql.';
    if (/SIN_PERMISO|42501/.test(t)) return 'Este tablero es solo para administradores.';
    if (/PGRST30|JWT/i.test(t)) return 'La sesión se venció. Cierre sesión y vuelva a entrar.';
    return 'No se pudo conectar. Revise el internet y toque Actualizar.';
  };

  /* ---------- Pantalla ---------- */
  // op: {sb: () => cliente, ic: (nombre) => svg}. Devuelve {abrir, cerrar}
  const montar = (el, op) => {
    const $ = (s) => el.querySelector(s);
    const f = { modo: 'dia', dia: '', mes: '', desde: '', hasta: '' };
    let turno = 0, datos = null, textoDatos = '', pedidoEn = 0, vivo = true;
    el.innerHTML = `
      <div class="filtro">
        <div class="filtro__modos" role="group" aria-label="Período">
          ${[['dia', 'Día'], ['mes', 'Mes'], ['rango', 'Rango']].map(([k, t]) => `<button type="button" data-modo="${k}" aria-pressed="${k === 'dia'}">${t}</button>`).join('')}
        </div>
        <div class="filtro__campos">
          <label data-de="dia"><span class="solo-lector">Día</span><input type="date" data-c="dia"></label>
          <label data-de="mes" hidden><span class="solo-lector">Mes</span><select data-c="mes"></select></label>
          <label data-de="rango" hidden>Desde <input type="date" data-c="desde"></label>
          <label data-de="rango" hidden>Hasta <input type="date" data-c="hasta"></label>
        </div>
        <button type="button" class="filtro__act" data-actualizar>Actualizar</button>
        <span class="filtro__hora" role="status" data-hora></span>
      </div>
      <p class="filtro__error" role="alert" data-error hidden></p>
      <div class="tablero">${TARJETAS.map((t) => `
        <article class="tab${t.ancha ? ' tab--ancha' : ''}" aria-labelledby="tab-${t.id}">
          <header><span class="mod__ic">${op.ic(t.ic)}</span><h2 id="tab-${t.id}">${t.titulo}</h2>
            <a class="tab__ir" href="${t.href}" aria-label="Abrir ${t.titulo}">Abrir →</a></header>
          <div class="tab__cuerpo" data-cuerpo="${t.id}"></div>
        </article>`).join('')}</div>`;

    const pintar = () => TARJETAS.forEach((t) => { $(`[data-cuerpo="${t.id}"]`).innerHTML = cuerpo(t.id, datos, textoDatos); });
    const fallo = (t) => { const e = $('[data-error]'); e.textContent = t || ''; e.hidden = !t; };
    const campos = () => {
      const hoy = hoyCo(), mes = $('[data-c="mes"]');
      const ms = ultimosMeses(hoy);
      if (mes.options[0]?.value !== ms[0]) mes.innerHTML = ms.map((m) => `<option value="${m}">${nombreMes(m)}</option>`).join('');
      mes.value = f.mes || ms[0];
      ['dia', 'desde', 'hasta'].forEach((k) => { $(`[data-c="${k}"]`).max = hoy; });
      $('[data-c="dia"]').value = f.dia || hoy; $('[data-c="desde"]').value = f.desde; $('[data-c="hasta"]').value = f.hasta;
      el.querySelectorAll('[data-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === f.modo)));
      el.querySelectorAll('[data-de]').forEach((l) => { l.hidden = l.dataset.de !== f.modo; });
    };
    const cargar = async () => {
      const mio = ++turno, r = rango(f, hoyCo()), hora = $('[data-hora]'), btn = $('[data-actualizar]');
      if (r.error) { fallo(r.error); btn.removeAttribute('aria-busy'); hora.textContent = ''; return; }
      fallo(''); btn.setAttribute('aria-busy', 'true'); hora.textContent = 'Cargando…';
      // Si cambió el período, no se dejan a la vista números de otras fechas
      if (!datos || datos.desde !== r.desde || datos.hasta !== r.hasta) { datos = null; pintar(); }
      pedidoEn = Date.now();
      try {
        const sb = await op.sb();
        const [{ data, error }, estacion] = await Promise.all([sb.rpc('inicio_resumen', { p_desde: r.desde, p_hasta: r.hasta }),
          leerEstacion(sb).catch((e) => { console.warn('[Inicio] turnos de Servi 10', e); return null; })]); // si falla, lo demás se ve igual
        if (mio !== turno || !vivo) return;
        if (error) throw error;
        datos = { ...data, estacion }; textoDatos = r.texto; pintar();
        hora.textContent = `Actualizado a las ${horaCo(data.generado_en)}`;
      } catch (e) {
        if (mio !== turno || !vivo) return;
        fallo(errorTexto(e));
        hora.textContent = datos ? `Se ven los datos de las ${horaCo(datos.generado_en)}` : '';
        if (!datos) el.querySelectorAll('[data-cuerpo]').forEach((c) => { c.innerHTML = `<p class="tab__nota">${SIN}</p>`; });
      } finally { if (mio === turno) btn.removeAttribute('aria-busy'); }
    };

    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-actualizar]')) return cargar();
      const b = e.target.closest('[data-modo]'); if (!b || b.dataset.modo === f.modo) return;
      f.modo = b.dataset.modo;
      if (f.modo === 'rango' && !f.desde) { const hoy = hoyCo(); f.desde = hoy.slice(0, 8) + '01'; f.hasta = hoy; }
      campos(); cargar();
    });
    el.addEventListener('change', (e) => {
      const c = e.target.closest('[data-c]'); if (!c) return;
      const k = c.dataset.c, hoy = hoyCo();
      f[k] = (k === 'dia' && c.value === hoy) || (k === 'mes' && c.value === hoy.slice(0, 7)) ? '' : c.value;
      if (k === 'dia' && !c.value) campos(); // borró la fecha: vuelve a hoy
      cargar();
    });
    // Al volver a la pestaña se actualiza solo (si el Inicio está a la vista y ya pasaron unos segundos)
    const alVolver = () => {
      if (document.visibilityState !== 'visible' || el.closest('[hidden]') || Date.now() - pedidoEn < 10000) return;
      campos(); cargar();
    };
    document.addEventListener('visibilitychange', alVolver);
    // Los turnos cambian con la hora aunque nadie toque nada
    const reloj = setInterval(() => { if (datos?.estacion && !el.closest('[hidden]')) $('[data-cuerpo="servi10"]').innerHTML = cuerpo('servi10', datos, textoDatos); }, 60000);
    campos(); pintar();
    return {
      abrir: () => { campos(); cargar(); },
      cerrar: () => { vivo = false; turno++; clearInterval(reloj); document.removeEventListener('visibilitychange', alVolver); },
    };
  };

  const I = { montar, rango, cuerpo, hoyCo, fecha, plata, num, ultimosMeses, errorTexto, enEstacion };
  if (typeof module !== 'undefined' && module.exports) module.exports = I;
  else raiz.SERVISOL_INICIO = I;
})(typeof window !== 'undefined' ? window : globalThis);
