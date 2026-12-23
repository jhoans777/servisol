/* Servisol Group · EDS Servi 10 · Inventario de la bodega de lubricantes
   (supabase/63-servi10-inventario.sql y 64-servi10-inventario-precios.sql)
   - El stock nunca se escribe: sale de sumar los movimientos no anulados.
   - Los movimientos no se borran: se anulan con motivo.
   - Cada movimiento trae copia del costo y del precio de ese momento: las ganancias viejas no cambian.
   - La parte de cálculo (arriba) no toca la página: se prueba con Node (pruebas/servi10-inventario.test.js).
   - La pantalla la arranca js/servi10/app.js con window.S10Inv.iniciar(...). */
(function (raiz) {
  'use strict';

  /* =========================================================
     CÁLCULO (puro)
     ========================================================= */
  const TIPOS = { entrada: 'Entrada', salida: 'Salida', ajuste: 'Ajuste' };
  const CATEGORIAS_PRODUCTO = ['Lubricantes', 'Bebidas'];   // las únicas que acepta web.s10_inv_productos
  // En pantalla 'Lubricantes' se llama "Productos": ahí también van aditivos, refrigerantes y urea
  const catTxt = (c) => (c === 'Bebidas' ? c : 'Productos');
  // Lo que sale de la bodega se cuenta como vendido ('Pasa a isla/vitrina' queda solo por si hay registros viejos)
  const COMERCIALES = ['Venta', 'Pasa a isla/vitrina'];   // generan ingreso
  const PERDIDAS = ['Uso interno', 'Merma/dañado'];       // se pierden a costo
  const MOTIVOS = { entrada: ['Compra'], salida: ['Venta', ...PERDIDAS] };
  const n0 = (v) => Number(v) || 0;

  // Lo que suma o resta un movimiento al stock
  const signo = (m) => (m.tipo === 'salida' ? -Math.abs(m.cantidad) : n0(m.cantidad));
  const vale = (m) => !m.anulado;

  // Stock de un producto con los movimientos no anulados; con `hasta` solo cuenta hasta ese día (incluido)
  const stock = (movs, productoId, hasta = null) => movs.reduce((s, m) =>
    (vale(m) && m.producto_id === productoId && (!hasta || m.fecha <= hasta) ? s + signo(m) : s), 0);
  const stocks = (movs) => {
    const r = new Map();
    for (const m of movs) if (vale(m)) r.set(m.producto_id, (r.get(m.producto_id) || 0) + signo(m));
    return r;
  };
  const estado = (cant, minimo = 0) => (cant <= 0 ? 'agotado' : minimo > 0 && cant <= minimo ? 'bajo' : 'ok');
  const diferenciaConteo = (actual, contado) => n0(contado) - n0(actual);

  // Ganancia por unidad y margen sobre la venta (null si no hay precio: no se divide por 0)
  const gananciaUnidad = (precio, costo) => n0(precio) - n0(costo);
  const pct = (parte, total) => (n0(total) > 0 ? (n0(parte) / n0(total)) * 100 : null);
  const margen = (precio, costo) => pct(gananciaUnidad(precio, costo), precio);

  // Valor de un movimiento con su copia de costo y precio:
  // total = lo que mueve en plata; ganancia = solo en salidas (comerciales: venta - costo; pérdidas: - costo)
  const valorMov = (m) => {
    const c = Math.abs(n0(m.cantidad)), costo = n0(m.costo_unitario), precio = n0(m.precio_venta);
    if (m.tipo === 'salida' && COMERCIALES.includes(m.motivo)) return { total: c * precio, ganancia: c * (precio - costo) };
    if (m.tipo === 'salida' && PERDIDAS.includes(m.motivo)) return { total: c * costo, ganancia: -c * costo };
    if (m.tipo === 'ajuste') return { total: n0(m.cantidad) * costo, ganancia: null };
    return { total: c * costo, ganancia: null };
  };

  // Días de un rango 'AAAA-MM-DD' (incluye los dos extremos)
  const dias = (desde, hasta) => {
    const out = []; const [a, m, d] = desde.split('-').map(Number);
    for (let t = Date.UTC(a, m - 1, d); ; t += 864e5) {
      const f = new Date(t).toISOString().slice(0, 10);
      if (f > hasta || out.length > 400) break; out.push(f);
    }
    return out;
  };
  const finMes = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();
  // Quincena en la que cae una fecha: 1-15 o 16-fin de mes
  const quincena = (fecha) => {
    const [a, m, d] = fecha.split('-').map(Number), mm = String(m).padStart(2, '0');
    return d <= 15 ? { desde: `${a}-${mm}-01`, hasta: `${a}-${mm}-15` } : { desde: `${a}-${mm}-16`, hasta: `${a}-${mm}-${finMes(a, m)}` };
  };
  // Mes 'AAAA-MM' (o una fecha) → rango completo
  const mes = (am) => { const [a, m] = am.split('-').map(Number), mm = String(m).padStart(2, '0'); return { desde: `${a}-${mm}-01`, hasta: `${a}-${mm}-${finMes(a, m)}` }; };

  // Saldo de un rango por producto: inicial + entradas - salidas ± ajustes = final,
  // y el neto de cada día del rango (el primer día siempre está, aunque no haya movimientos).
  const resumenRango = (productos, movs, desde, hasta) => {
    const lista = dias(desde, hasta);
    return productos.map((p) => {
      const r = { producto: p, inicial: 0, entradas: 0, salidas: 0, ajustes: 0, final: 0, diario: Object.fromEntries(lista.map((f) => [f, 0])) };
      for (const m of movs) {
        if (!vale(m) || m.producto_id !== p.id || m.fecha > hasta) continue;
        if (m.fecha < desde) { r.inicial += signo(m); continue; }
        if (m.tipo === 'entrada') r.entradas += m.cantidad;
        else if (m.tipo === 'salida') r.salidas += Math.abs(m.cantidad);
        else r.ajustes += m.cantidad;
        r.diario[m.fecha] += signo(m);
      }
      r.final = r.inicial + r.entradas - r.salidas + r.ajustes;
      return r;
    });
  };

  // Ganancias de un rango (normalmente un mes), por producto y en total, con la copia de cada movimiento.
  // Compras = entradas a costo (aparte: no es el costo de lo vendido).
  const vacioMes = () => ({ udsVenta: 0, udsIsla: 0, uds: 0, ingresosVenta: 0, ingresosIsla: 0, ingresos: 0, costoVendido: 0,
    gananciaBruta: 0, margen: null, udsPerdida: 0, perdida: 0, gananciaNeta: 0, udsCompras: 0, compras: 0 });
  const resumenMes = (productos, movs, desde, hasta) => {
    const por = new Map(), total = vacioMes();
    for (const m of movs) {
      if (!vale(m) || m.fecha < desde || m.fecha > hasta) continue;
      const c = Math.abs(n0(m.cantidad)), costo = n0(m.costo_unitario), precio = n0(m.precio_venta);
      if (!por.has(m.producto_id)) por.set(m.producto_id, vacioMes());
      for (const r of [por.get(m.producto_id), total]) {
        if (m.tipo === 'entrada') { r.udsCompras += c; r.compras += c * costo; }
        else if (m.tipo === 'salida' && COMERCIALES.includes(m.motivo)) {
          const isla = m.motivo !== 'Venta';
          r[isla ? 'udsIsla' : 'udsVenta'] += c; r[isla ? 'ingresosIsla' : 'ingresosVenta'] += c * precio;
          r.uds += c; r.ingresos += c * precio; r.costoVendido += c * costo;
        } else if (m.tipo === 'salida' && PERDIDAS.includes(m.motivo)) { r.udsPerdida += c; r.perdida += c * costo; }
      }
    }
    const cerrar = (r) => { r.gananciaBruta = r.ingresos - r.costoVendido; r.margen = pct(r.gananciaBruta, r.ingresos); r.gananciaNeta = r.gananciaBruta - r.perdida; return r; };
    cerrar(total);
    const filas = productos.filter((p) => por.has(p.id)).map((p) => ({ producto: p, ...cerrar(por.get(p.id)) }))
      .sort((a, b) => b.gananciaBruta - a.gananciaBruta || b.ingresos - a.ingresos);
    return { filas, total };
  };

  const calculo = { TIPOS, MOTIVOS, COMERCIALES, PERDIDAS, signo, stock, stocks, estado, diferenciaConteo,
    gananciaUnidad, margen, pct, valorMov, dias, quincena, mes, resumenRango, resumenMes };
  if (typeof module !== 'undefined' && module.exports) { module.exports = calculo; return; }

  /* =========================================================
     PANTALLA
     ========================================================= */
  const Z = raiz.Zona;
  const { $, $$, esc, num, plata, soloNum, plural, sinTildes, avisar } = Z;
  const ESTADOS = [['todos', 'Todos'], ['agotados', 'Agotados'], ['bajo', 'Stock bajo'], ['con', 'Con stock'], ['inactivos', 'Inactivos']];
  const ETQ = { agotado: 'Agotado', bajo: 'Stock bajo', ok: 'Con stock' };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  let sb = null, rpc = null, abrir = null, pie = null, caja = null;
  let productos = [], movs = [], saldo = new Map(), sub = 'existencias', cargado = false, errorCarga = '';
  const filtro = { q: '', cat: CATEGORIAS_PRODUCTO[0], est: 'todos', desde: '', hasta: '', tipo: '', motivo: '', prod: '', mes: '' };

  const fechaTxt = (f) => { const [a, m, d] = f.split('-'); return `${Number(d)}/${m}/${a}`; };
  const mesTxt = (am) => { const [a, m] = am.split('-').map(Number); return `${MESES[m - 1]} ${a}`; };
  const nombreDe = (id) => productos.find((p) => p.id === id)?.nombre || '—';
  const cant = (n) => (n < 0 ? '−' : '') + num(Math.abs(n));
  const pesos = (n) => (n < 0 ? '−' : '') + plata(Math.abs(n));
  const pctTxt = (v) => (v === null ? '—' : `${v.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);
  const neg = (v) => (v !== null && v < 0 ? ' inv-neg' : '');

  // Trae todo en páginas de 1.000 (el servidor no entrega más de eso de una vez)
  const todo = async (tabla, orden) => {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from(tabla).select('*').order(orden[0], { ascending: orden[1] }).order('id').range(i, i + 999);
      if (error) throw error;
      out.push(...data); if (data.length < 1000) return out;
    }
  };
  const cargar = async () => {
    if (!sb) return false;
    try {
      const [p, m] = await Promise.all([todo('s10_inv_productos', ['nombre', true]), todo('s10_inv_movimientos', ['fecha', false])]);
      productos = p; movs = m; saldo = stocks(movs); cargado = true; errorCarga = '';
      return true;
    } catch (e) {
      errorCarga = Z.sinInstalar(e) ? 'Falta instalar el inventario en Supabase (archivos 63 y 64).' : 'No se pudo cargar el inventario. Revise la conexión.';
      return false;
    } finally { pintar(); }
  };

  /* ---------- Armado de la sección (una sola vez) ---------- */
  const armar = () => {
    caja.innerHTML = `
      <p class="estado" id="inv-falla" role="alert" hidden></p>
      <div class="kpis inv-kpis" id="inv-kpis"></div>
      <div class="barra inv-barra">
        <div class="seg seg--tres" role="group" aria-label="Qué ver">
          <button type="button" data-inv-sub="existencias" aria-pressed="true">Existencias</button>
          <button type="button" data-inv-sub="movimientos" aria-pressed="false">Movimientos</button>
          <button type="button" data-inv-sub="mensual" aria-pressed="false">Mensual</button>
        </div>
        <button type="button" class="btn btn--pet btn--chico" data-inv-elegir="entrada">Ingresar</button>
        <button type="button" class="btn btn--rojo btn--chico" data-inv-elegir="salida">Vender</button>
        <button type="button" class="btn btn--claro btn--chico" data-inv-nuevo>+ Producto</button>
        <button type="button" class="btn btn--claro btn--chico" data-inv-excel>Exportar Excel</button>
      </div>
      <div data-inv-parte="existencias">
        <div class="buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
          <input id="inv-q" placeholder="Buscar producto" autocomplete="off" aria-label="Buscar producto"></div>
        <div class="inv-filtros">
          <div class="seg" role="group" aria-label="Categoría">${CATEGORIAS_PRODUCTO.map((c) => `<button type="button" data-inv-cat="${c}">${catTxt(c)}</button>`).join('')}</div>
          <select id="inv-est" class="campo" aria-label="Estado">${ESTADOS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        </div>
        <div class="tarjeta lista" id="inv-lista"></div>
      </div>
      <div data-inv-parte="movimientos" hidden>
        <div class="inv-filtros inv-filtros--5">
          <div><label for="inv-desde">Desde</label><input id="inv-desde" type="date" class="campo"></div>
          <div><label for="inv-hasta">Hasta</label><input id="inv-hasta" type="date" class="campo"></div>
          <div><label for="inv-tipo">Tipo</label><select id="inv-tipo" class="campo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
          <div><label for="inv-motivo">Motivo</label><select id="inv-motivo" class="campo"></select></div>
          <div><label for="inv-prod">Producto</label><select id="inv-prod" class="campo"></select></div>
        </div>
        <div class="tarjeta lista" id="inv-movs"></div>
      </div>
      <div data-inv-parte="mensual" hidden>
        <div class="inv-filtros"><div><label for="inv-mes">Mes</label><input id="inv-mes" type="month" class="campo"></div></div>
        <div class="kpis inv-kpis inv-kpis--mes" id="inv-mes-kpis"></div>
        <div class="tarjeta inv-tabla-caja" id="inv-mes-tabla"></div>
      </div>`;
    const hoy = Z.hoyStr();
    filtro.desde = quincena(hoy).desde; filtro.hasta = hoy; filtro.mes = hoy.slice(0, 7);
    $('#inv-desde').value = filtro.desde; $('#inv-hasta').value = filtro.hasta; $('#inv-mes').value = filtro.mes;

    caja.addEventListener('input', (e) => {
      const k = { 'inv-q': 'q', 'inv-est': 'est', 'inv-desde': 'desde', 'inv-hasta': 'hasta',
        'inv-tipo': 'tipo', 'inv-motivo': 'motivo', 'inv-prod': 'prod', 'inv-mes': 'mes' }[e.target.id];
      if (!k) return;
      filtro[k] = e.target.value; pintar();
    });
    caja.addEventListener('click', (e) => {
      const s = e.target.closest('[data-inv-sub]');
      if (s) { sub = s.dataset.invSub; return pintar(); }
      const c = e.target.closest('[data-inv-cat]');
      if (c) { filtro.cat = c.dataset.invCat; return pintar(); }
      if (e.target.closest('[data-inv-nuevo]')) return fichaProducto(null);
      if (e.target.closest('[data-inv-excel]')) return ventanaExcel();
      const el = e.target.closest('[data-inv-elegir]');
      if (el) return elegir(el.dataset.invElegir);
      const a = e.target.closest('[data-inv-acc]');
      if (a) {
        const p = productos.find((x) => x.id === a.dataset.id); if (!p) return;
        const k = a.dataset.invAcc;
        if (k === 'editar') fichaProducto(p); else if (k === 'contar') fichaConteo(p); else fichaMov(p, k);
        return;
      }
      const an = e.target.closest('[data-inv-anular]');
      if (an) fichaAnular(movs.find((m) => m.id === an.dataset.invAnular));
    });
  };

  /* ---------- Pintar ---------- */
  const kpi = (t, v, extra = '', cls = '') => `<div class="kpi${cls}"><small>${t}</small><b>${v}</b>${extra ? `<em>${extra}</em>` : ''}</div>`;
  const pintar = () => {
    if (!caja) return;
    const f = $('#inv-falla'); f.textContent = errorCarga; f.hidden = !errorCarga;
    $$('[data-inv-sub]', caja).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.invSub === sub)));
    $$('[data-inv-parte]', caja).forEach((p) => { p.hidden = p.dataset.invParte !== sub; });

    // KPIs (productos activos; valor con el costo y precio actuales)
    const act = productos.filter((p) => p.activo);
    let uds = 0, vCosto = 0, vVenta = 0, agot = 0, bajo = 0;
    for (const p of act) {
      const s = saldo.get(p.id) || 0, e = estado(s, p.stock_minimo), u = Math.max(0, s);
      uds += u; vCosto += u * n0(p.costo_unitario); vVenta += u * n0(p.precio_venta);
      if (e === 'agotado') agot++; else if (e === 'bajo') bajo++;
    }
    $('#inv-kpis').innerHTML = kpi('Productos que se venden', num(act.length), `${plural(uds, 'unidad', 'unidades')} en bodega`)
      + kpi('Valor a costo', plata(vCosto)) + kpi('Valor a venta', plata(vVenta), vVenta ? `Ganaría ${pesos(vVenta - vCosto)}` : '')
      + kpi('Agotados', String(agot), '', agot ? ' inv-kpi--mal' : '') + kpi('Stock bajo', String(bajo), '', bajo ? ' inv-kpi--ojo' : '');

    // Selects que dependen de los datos
    $$('[data-inv-cat]', caja).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.invCat === filtro.cat)));
    $('#inv-est').value = filtro.est;
    $('#inv-prod').innerHTML = `<option value="">Todos</option>${productos.map((p) => `<option value="${p.id}"${p.id === filtro.prod ? ' selected' : ''}>${esc(p.nombre)}</option>`).join('')}`;
    const mots = [...new Set([...MOTIVOS.entrada, ...MOTIVOS.salida, 'Conteo físico', ...movs.map((m) => m.motivo)])];
    $('#inv-motivo').innerHTML = `<option value="">Todos</option>${mots.map((m) => `<option${m === filtro.motivo ? ' selected' : ''}>${esc(m)}</option>`).join('')}`;

    if (sub === 'existencias') pintarExistencias(); else if (sub === 'movimientos') pintarMovs(); else pintarMes();
  };

  const pintarExistencias = () => {
    const q = sinTildes(filtro.q.trim().toLowerCase());
    const lista = productos.filter((p) => {
      const s = saldo.get(p.id) || 0, e = estado(s, p.stock_minimo);
      if (filtro.est === 'inactivos') { if (p.activo) return false; } else if (!p.activo) return false;
      if (filtro.est === 'agotados' && e !== 'agotado') return false;
      if (filtro.est === 'bajo' && e !== 'bajo') return false;
      if (filtro.est === 'con' && s <= 0) return false;
      if (catTxt(p.categoria) !== catTxt(filtro.cat)) return false;
      return !q || sinTildes(`${p.nombre} ${catTxt(p.categoria)} ${p.presentacion}`.toLowerCase()).includes(q);
    });
    const el = $('#inv-lista');
    if (!cargado && !errorCarga) { el.innerHTML = '<p class="vacio">Cargando…</p>'; return; }
    if (!lista.length) { el.innerHTML = `<p class="vacio">${productos.length ? 'Ningún producto con ese filtro.' : 'Todavía no hay productos. Toque «+ Producto».'}</p>`; return; }
    el.innerHTML = lista.map((p) => {
      const s = saldo.get(p.id) || 0, e = estado(s, p.stock_minimo);
      const det = [catTxt(p.categoria), p.presentacion].filter(Boolean).map(esc).join(' · ');
      const mg = margen(p.precio_venta, p.costo_unitario), gu = gananciaUnidad(p.precio_venta, p.costo_unitario);
      const precios = p.costo_unitario || p.precio_venta
        ? `<div class="inv-valores">
            <div><small>Compra</small><b>${plata(n0(p.costo_unitario))}</b></div>
            <div class="inv-valores__v"><small>Venta</small><b>${plata(n0(p.precio_venta))}</b></div>
            <div class="inv-valores__g${neg(gu)}"><small>Gana</small><b>${pesos(gu)}</b><em>${pctTxt(mg)}</em></div>
          </div>`
        : '<div class="inv-valores inv-valores--sin">Sin costo ni precio (Editar)</div>';
      return `<div class="inv-fila inv-fila--prod">
        <div class="inv-fila__d"><b>${esc(p.nombre)}</b>${det ? `<small>${det}</small>` : ''}${p.activo ? '' : '<small>Inactivo</small>'}</div>
        <div class="inv-fila__s inv--${e}"><b>${cant(s)}</b><small>${ETQ[e]}${p.stock_minimo ? ` · mín. ${num(p.stock_minimo)}` : ''}</small></div>
        ${precios}
        <div class="inv-acc">
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="entrada" data-id="${p.id}">+ Ingresar</button>
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="salida" data-id="${p.id}"${s > 0 ? '' : ' disabled'}>Vender</button>
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="contar" data-id="${p.id}">Contar</button>
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="editar" data-id="${p.id}">Editar</button>
        </div>
      </div>`;
    }).join('');
  };

  const pintarMovs = () => {
    const lista = movs.filter((m) => (!filtro.desde || m.fecha >= filtro.desde) && (!filtro.hasta || m.fecha <= filtro.hasta)
      && (!filtro.tipo || m.tipo === filtro.tipo) && (!filtro.motivo || m.motivo === filtro.motivo) && (!filtro.prod || m.producto_id === filtro.prod));
    const el = $('#inv-movs');
    if (!lista.length) { el.innerHTML = '<p class="vacio">No hay movimientos con ese filtro.</p>'; return; }
    el.innerHTML = lista.map((m) => {
      const v = valorMov(m);
      return `<div class="inv-fila inv-mov${m.anulado ? ' inv-mov--anulado' : ''}">
        <div class="inv-fila__d"><b>${esc(nombreDe(m.producto_id))}</b>
          <small>${fechaTxt(m.fecha)} · <span class="inv-tag inv-tag--${m.tipo}">${TIPOS[m.tipo]}</span> · ${esc(m.motivo)}</small>
          <small class="inv-precios">Costo ${plata(n0(m.costo_unitario))} · Venta ${plata(n0(m.precio_venta))} · Total ${pesos(v.total)}${v.ganancia === null ? '' : ` · <span class="${neg(v.ganancia).trim()}">Ganancia ${pesos(v.ganancia)}</span>`}</small>
          ${m.nota ? `<small>${esc(m.nota)}</small>` : ''}
          ${m.anulado ? `<small class="inv-anulado">Anulado: ${esc(m.motivo_anulacion || '')}</small>` : ''}</div>
        <div class="inv-fila__s"><b>${signo(m) > 0 ? '+' : ''}${cant(signo(m))}</b></div>
        <div class="inv-acc">${m.anulado ? '' : `<button type="button" class="btn btn--claro btn--chico" data-inv-anular="${m.id}">Anular</button>`}</div>
      </div>`;
    }).join('') + `<p class="vacio">${plural(lista.length, 'movimiento', 'movimientos')}</p>`;
  };

  const pintarMes = () => {
    const am = filtro.mes || Z.hoyStr().slice(0, 7), r = mes(am), { filas, total: t } = resumenMes(productos, movs, r.desde, r.hasta);
    $('#inv-mes-kpis').innerHTML =
      kpi('Ventas', plata(t.ingresos), t.ingresosIsla ? `Venta ${plata(t.ingresosVenta)} · Isla/vitrina ${plata(t.ingresosIsla)}` : plural(t.uds, 'unidad vendida', 'unidades vendidas'))
      + kpi('Costo de lo vendido', plata(t.costoVendido), plural(t.uds, 'unidad', 'unidades'))
      + kpi('Ganancia bruta', pesos(t.gananciaBruta), '', neg(t.gananciaBruta))
      + kpi('Margen', pctTxt(t.margen), 'sobre la venta', neg(t.margen))
      + kpi('Uso interno / merma', plata(t.perdida), plural(t.udsPerdida, 'unidad', 'unidades'))
      + kpi('Ganancia neta', pesos(t.gananciaNeta), 'bruta − uso/merma', neg(t.gananciaNeta))
      + kpi('Compras del mes', plata(t.compras), plural(t.udsCompras, 'unidad', 'unidades'));
    const el = $('#inv-mes-tabla');
    if (!filas.length) { el.innerHTML = `<p class="vacio">Sin movimientos en ${mesTxt(am)}.</p>`; return; }
    el.innerHTML = `<table class="inv-tabla"><thead><tr><th>Producto</th><th>Uds</th><th>Ingresos</th><th>Costo</th><th>Ganancia</th><th>Margen</th><th>Uso/merma</th><th>Neta</th><th>Compras</th></tr></thead><tbody>
      ${filas.map((f) => `<tr><td>${esc(f.producto.nombre)}</td><td>${num(f.uds)}</td><td>${plata(f.ingresos)}</td><td>${plata(f.costoVendido)}</td>
        <td class="${neg(f.gananciaBruta).trim()}">${pesos(f.gananciaBruta)}</td><td class="${neg(f.margen).trim()}">${pctTxt(f.margen)}</td>
        <td>${plata(f.perdida)}</td><td class="${neg(f.gananciaNeta).trim()}">${pesos(f.gananciaNeta)}</td><td>${plata(f.compras)}</td></tr>`).join('')}
      </tbody></table>`;
  };

  /* ---------- Ventanas ---------- */
  const campo = (id, t, v, extra = '') => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}></div>`;
  const plataCampo = (id, t, v) => campo(id, t, v ? num(v) : '', 'inputmode="numeric" data-plata placeholder="$ 0"');
  const listo = async (txt) => { await cargar(); avisar(txt, 'ok'); };

  const fichaProducto = (p) => {
    const x = p || { activo: true, stock_minimo: 0, categoria: filtro.cat };
    const { f } = abrir(`<h2 id="dlg-t">${p ? esc(p.nombre) : 'Nuevo producto'}</h2>
      ${campo('ip-nombre', 'Nombre', x.nombre, 'maxlength="80"')}
      <div class="g2">
        <div><label for="ip-cat">Categoría</label><select id="ip-cat" class="campo" required>${CATEGORIAS_PRODUCTO.map((c) =>
          `<option value="${c}"${c === (CATEGORIAS_PRODUCTO.includes(x.categoria) ? x.categoria : CATEGORIAS_PRODUCTO[0]) ? ' selected' : ''}>${catTxt(c)}</option>`).join('')}</select></div>
        ${campo('ip-pres', 'Presentación <small>(opcional)</small>', x.presentacion, 'maxlength="40" placeholder="Ej. Cuarto, galón"')}
      </div>
      <div class="g2">
        ${plataCampo('ip-costo', 'Costo de compra (unidad)', x.costo_unitario)}
        ${plataCampo('ip-precio', 'Precio de venta (unidad)', x.precio_venta)}
      </div>
      <p class="inv-dif" id="ip-gana" aria-live="polite"></p>
      ${campo('ip-min', 'Stock mínimo <small>(avisa "Stock bajo"; 0 = sin aviso)</small>', String(x.stock_minimo ?? 0), 'inputmode="numeric" maxlength="5" data-solo-num')}
      <label for="ip-nota">Nota <small>(opcional)</small></label>
      <textarea id="ip-nota" class="campo" maxlength="300" rows="2">${esc(x.nota || '')}</textarea>
      ${p ? `<label class="marca"><input type="checkbox" id="ip-inactivo"${x.activo ? '' : ' checked'}><span>Ya no se maneja (inactivo)</span></label>` : ''}
      <p class="inv-nota">${p ? 'Cambiar el costo o el precio no cambia las ganancias ya registradas.' : 'El stock arranca en 0. Use «+ Entrada» o «Contar» para cargar lo que hay en bodega.'}</p>
      ${pie(p ? 'Guardar cambios' : 'Agregar')}`, async (g) => {
      const v = (id) => $(id, g).value.trim();
      await rpc('s10_inv_guardar_producto', { p: { id: p?.id ?? null, nombre: v('#ip-nombre'), categoria: v('#ip-cat'), presentacion: v('#ip-pres'),
        stock_minimo: v('#ip-min') || '0', costo_unitario: soloNum(v('#ip-costo')), precio_venta: soloNum(v('#ip-precio')),
        nota: v('#ip-nota'), activo: !($('#ip-inactivo', g)?.checked) } });
      await listo(p ? 'Cambios guardados.' : 'Producto agregado.');
    });
    const gana = () => {
      const c = n0(soloNum($('#ip-costo', f).value)), pr = n0(soloNum($('#ip-precio', f).value)), el = $('#ip-gana', f);
      if (!pr) { el.textContent = ''; el.className = 'inv-dif'; return; }
      const g = gananciaUnidad(pr, c);
      el.textContent = `Gana ${pesos(g)} por unidad · margen ${pctTxt(margen(pr, c))}`;
      el.className = 'inv-dif' + (g < 0 ? ' inv-dif--mal' : ' inv-dif--ok');
    };
    $('#ip-costo', f).addEventListener('input', gana); $('#ip-precio', f).addEventListener('input', gana); gana();
  };

  const fichaMov = (p, tipo) => {
    const s = saldo.get(p.id) || 0, hoy = Z.hoyStr(), entra = tipo === 'entrada';
    const { f } = abrir(`<h2 id="dlg-t">${entra ? 'Ingresar' : 'Vender'} · ${esc(p.nombre)}</h2>
      <p class="inv-nota">En bodega: <b>${cant(s)}</b></p>
      <div class="g2">
        ${campo('im-cant', 'Cantidad', '', 'inputmode="numeric" maxlength="5" data-solo-num')}
        ${campo('im-fecha', 'Fecha', hoy, `type="date" max="${hoy}"`)}
      </div>
      ${entra ? '' : `<label for="im-motivo">Sale por</label>
      <select id="im-motivo" class="campo">${MOTIVOS.salida.map((m) => `<option>${m}</option>`).join('')}</select>`}
      ${entra ? plataCampo('im-costo', 'Costo de compra (unidad)', p.costo_unitario) : `<div data-precio>${plataCampo('im-precio', 'Precio de venta (unidad)', p.precio_venta)}</div>`}
      <p class="inv-dif" id="im-total" aria-live="polite"></p>
      <label for="im-nota">Nota <small>(opcional)</small></label>
      <input id="im-nota" class="campo" maxlength="300" autocomplete="off">
      ${pie(entra ? 'Ingresar a bodega' : 'Registrar')}`, async (g) => {
      const c = Number($('#im-cant', g).value || 0), mot = entra ? 'Compra' : $('#im-motivo', g).value;
      if (!c) throw new Error('CANTIDAD_NO_VALIDA');
      if (!entra && c > s) throw new Error('STOCK_INSUFICIENTE');
      const d = { producto_id: p.id, tipo, cantidad: String(c), fecha: $('#im-fecha', g).value, motivo: mot, nota: $('#im-nota', g).value.trim() };
      if (entra) d.costo_unitario = soloNum($('#im-costo', g).value) || '0';
      else if (COMERCIALES.includes(mot)) d.precio_venta = soloNum($('#im-precio', g).value) || '0';
      await rpc('s10_inv_registrar_mov', { p: d });
      await listo(entra ? 'Ingreso registrado.' : mot === 'Venta' ? 'Venta registrada.' : 'Salida registrada.');
    }, true);
    const total = () => {
      const c = n0($('#im-cant', f).value), mot = entra ? 'Compra' : $('#im-motivo', f).value, el = $('#im-total', f);
      if (!entra) $('[data-precio]', f).hidden = !COMERCIALES.includes(mot);
      if (!c) { el.textContent = ''; return; }
      const m = { tipo, motivo: mot, cantidad: c, costo_unitario: entra ? n0(soloNum($('#im-costo', f).value)) : n0(p.costo_unitario),
        precio_venta: entra ? 0 : n0(soloNum($('#im-precio', f).value)) };
      const v = valorMov(m);
      el.textContent = `Total ${pesos(v.total)}${v.ganancia === null ? '' : ` · ${v.ganancia < 0 ? 'Pérdida' : 'Ganancia'} ${pesos(Math.abs(v.ganancia))}`}`;
      el.className = 'inv-dif' + (v.ganancia !== null && v.ganancia < 0 ? ' inv-dif--mal' : '');
    };
    f.addEventListener('input', total); f.addEventListener('change', total); total();
    $('#im-cant', f).focus();
  };

  // Ingresar / Vender desde arriba: primero se escoge el producto
  const elegir = (tipo) => {
    const entra = tipo === 'entrada';
    const lista = productos.filter((p) => p.activo && (entra || (saldo.get(p.id) || 0) > 0));
    const { f } = abrir(`<h2 id="dlg-t">${entra ? 'Ingresar a bodega' : 'Vender'}: ¿qué producto?</h2>
      <div class="buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
        <input id="ie-q" placeholder="Buscar producto" autocomplete="off" aria-label="Buscar producto"></div>
      <div class="inv-elegir" id="ie-lista"></div>
      ${lista.length ? '' : `<p class="vacio">${entra ? 'No hay productos activos. Cree uno con «+ Producto».' : 'No hay productos con unidades en bodega.'}</p>`}
      <p class="estado" role="alert"></p>
      <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cancelar</button></div>`, async () => false);
    const pintarL = () => {
      const q = sinTildes($('#ie-q', f).value.trim().toLowerCase());
      $('#ie-lista', f).innerHTML = lista.filter((p) => !q || sinTildes(`${p.nombre} ${p.categoria}`.toLowerCase()).includes(q)).map((p) =>
        `<button type="button" class="inv-elegir__op" data-ie="${p.id}"><span>${esc(p.nombre)}</span><small>${cant(saldo.get(p.id) || 0)} en bodega${!entra && p.precio_venta ? ` · ${plata(p.precio_venta)}` : ''}</small></button>`).join('');
    };
    $('#ie-q', f).addEventListener('input', pintarL);
    $('#ie-lista', f).addEventListener('click', (e) => { const b = e.target.closest('[data-ie]'); if (b) fichaMov(productos.find((x) => x.id === b.dataset.ie), tipo); });
    pintarL(); $('#ie-q', f).focus();
  };

  const fichaConteo = (p) => {
    const s = saldo.get(p.id) || 0, hoy = Z.hoyStr();
    const { f } = abrir(`<h2 id="dlg-t">Contar · ${esc(p.nombre)}</h2>
      <p class="inv-nota">Según el sistema hay <b>${cant(s)}</b>. Escriba lo que contó en bodega: si no cuadra, se guarda un ajuste por la diferencia.</p>
      <div class="g2">
        ${campo('ic-cant', 'Contado', '', 'inputmode="numeric" maxlength="5" data-solo-num')}
        ${campo('ic-fecha', 'Fecha', hoy, `type="date" max="${hoy}"`)}
      </div>
      <p class="inv-dif" id="ic-dif" aria-live="polite"></p>
      <label for="ic-nota">Nota <small>(opcional)</small></label>
      <input id="ic-nota" class="campo" maxlength="300" autocomplete="off">
      ${pie('Guardar conteo')}`, async (g) => {
      const v = $('#ic-cant', g).value;
      if (v === '') throw new Error('CANTIDAD_NO_VALIDA');
      const dif = await rpc('s10_inv_conteo', { p_producto: p.id, p_contado: Number(v), p_fecha: $('#ic-fecha', g).value || null, p_nota: $('#ic-nota', g).value.trim() });
      await listo(dif ? `Conteo guardado: ajuste de ${dif > 0 ? '+' : ''}${cant(dif)}.` : 'Conteo cuadra: no hubo ajuste.');
    }, true);
    $('#ic-cant', f).addEventListener('input', (e) => {
      const el = $('#ic-dif', f);
      if (e.target.value === '') { el.textContent = ''; el.className = 'inv-dif'; return; }
      const d = diferenciaConteo(s, e.target.value);
      el.textContent = d ? `Diferencia: ${d > 0 ? '+' : ''}${cant(d)}` : 'Cuadra con el sistema.';
      el.className = 'inv-dif' + (d ? ' inv-dif--mal' : ' inv-dif--ok');
    });
    $('#ic-cant', f).focus();
  };

  const fichaAnular = (m) => {
    if (!m) return;
    abrir(`<h2 id="dlg-t">¿Anular este movimiento?</h2>
      <p>${TIPOS[m.tipo]} de <b>${cant(Math.abs(m.cantidad))}</b> · ${esc(nombreDe(m.producto_id))} · ${fechaTxt(m.fecha)}</p>
      <p class="inv-nota">No se borra: queda en la lista como anulado y deja de contar en el stock y en las ganancias.</p>
      <label for="ia-motivo">Motivo</label><input id="ia-motivo" class="campo" maxlength="200" autocomplete="off">
      ${pie('Anular')}`, async (g) => {
      const t = $('#ia-motivo', g).value.trim();
      if (t.length < 3) throw new Error('FALTA_MOTIVO');
      await rpc('s10_inv_anular_mov', { p_id: m.id, p_motivo: t });
      await listo('Movimiento anulado.');
    }, true);
  };

  /* ---------- Excel (3 hojas) ---------- */
  const ventanaExcel = () => {
    const q = quincena(Z.hoyStr());
    abrir(`<h2 id="dlg-t">Exportar inventario a Excel</h2>
      <p class="inv-nota">Por defecto, la quincena actual. Hoja 1: saldo por producto con columnas por día y valores. Hoja 2: ganancias del mes en que empieza el rango. Hoja 3: movimientos.</p>
      <div class="g2">
        ${campo('ix-desde', 'Desde', q.desde, 'type="date"')}
        ${campo('ix-hasta', 'Hasta', q.hasta, 'type="date"')}
      </div>
      ${pie('Descargar')}`, async (g) => {
      const d = $('#ix-desde', g).value, h = $('#ix-hasta', g).value;
      if (!d || !h || d > h) throw new Error('FALTA_FECHA');
      if (dias(d, h).length > 62) throw new Error('RANGO_LARGO');
      excel(d, h);
    }, true);
  };
  const pctX = (v) => (v === null ? '' : Math.round(v));
  const excel = (desde, hasta) => {
    const X = raiz.ParqExcel; if (!X) return avisar('No se pudo preparar el Excel.', 'mal');
    const lista = dias(desde, hasta);
    const enRango = new Set(movs.filter((m) => m.fecha >= desde && m.fecha <= hasta).map((m) => m.producto_id));
    const prods = productos.filter((p) => p.activo || enRango.has(p.id) || stock(movs, p.id, hasta) !== 0);
    const res = resumenRango(prods, movs, desde, hasta);
    const resumen = {
      nombre: 'Resumen', titulo: `EDS Servi 10 · Inventario de lubricantes · ${fechaTxt(desde)} a ${fechaTxt(hasta)}`, filtro: true,
      columnas: [{ t: 'Producto', ancho: 30 }, { t: 'Categoría', ancho: 16 }, { t: 'Presentación', ancho: 14 },
        { t: 'Stock inicial', tipo: 'num', ancho: 12 }, { t: 'Entradas', tipo: 'num', ancho: 10 }, { t: 'Salidas', tipo: 'num', ancho: 10 },
        { t: 'Ajustes', tipo: 'num', ancho: 10 }, { t: 'Stock final', tipo: 'num', ancho: 11 },
        ...lista.map((f) => ({ t: `${Number(f.slice(8))}/${f.slice(5, 7)}`, tipo: 'num', ancho: 7 })),
        { t: 'Compra', tipo: 'plata', ancho: 12 }, { t: 'Venta', tipo: 'plata', ancho: 12 }, { t: 'Ganancia/u', tipo: 'plata', ancho: 12 },
        { t: 'Margen %', tipo: 'num', ancho: 10 }, { t: 'Valor stock a costo', tipo: 'plata', ancho: 16 }, { t: 'Valor stock a venta', tipo: 'plata', ancho: 16 }],
      filas: res.map((r) => {
        const p = r.producto, c = n0(p.costo_unitario), v = n0(p.precio_venta), u = Math.max(0, r.final);
        return [p.nombre, catTxt(p.categoria), p.presentacion, r.inicial, r.entradas, r.salidas, r.ajustes, { v: r.final, negrita: true },
          ...lista.map((f) => r.diario[f] || ''), c, v, gananciaUnidad(v, c), pctX(margen(v, c)), u * c, u * v];
      }),
    };
    const am = desde.slice(0, 7), rm = mes(am), men = resumenMes(productos, movs, rm.desde, rm.hasta);
    const filaMes = (nombre, r, negrita = false) => [negrita ? { v: nombre, negrita } : nombre, r.uds, r.ingresos, r.costoVendido, r.gananciaBruta,
      pctX(r.margen), r.perdida, r.gananciaNeta, r.compras];
    const mensual = {
      nombre: 'Mensual', titulo: `Ganancias de ${mesTxt(am)}`, filtro: true,
      columnas: [{ t: 'Producto', ancho: 30 }, { t: 'Uds salidas', tipo: 'num', ancho: 11 }, { t: 'Ingresos', tipo: 'plata', ancho: 14 },
        { t: 'Costo vendido', tipo: 'plata', ancho: 14 }, { t: 'Ganancia bruta', tipo: 'plata', ancho: 14 }, { t: 'Margen %', tipo: 'num', ancho: 10 },
        { t: 'Uso interno/merma', tipo: 'plata', ancho: 16 }, { t: 'Ganancia neta', tipo: 'plata', ancho: 14 }, { t: 'Compras', tipo: 'plata', ancho: 14 }],
      filas: [...men.filas.map((f) => filaMes(f.producto.nombre, f)), [], filaMes('TOTAL', men.total, true)],
    };
    const detalle = {
      nombre: 'Movimientos', filtro: true,
      columnas: [{ t: 'Fecha', tipo: 'fecha', ancho: 11 }, { t: 'Producto', ancho: 30 }, { t: 'Tipo', ancho: 10 }, { t: 'Motivo', ancho: 20 },
        { t: 'Cantidad', tipo: 'num', ancho: 10 }, { t: 'Costo', tipo: 'plata', ancho: 12 }, { t: 'Venta', tipo: 'plata', ancho: 12 },
        { t: 'Total', tipo: 'plata', ancho: 14 }, { t: 'Ganancia', tipo: 'plata', ancho: 14 }, { t: 'Nota', ancho: 30 }, { t: 'Anulado', ancho: 9 }, { t: 'Motivo anulación', ancho: 30 }],
      filas: movs.filter((m) => m.fecha >= desde && m.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.creado_en.localeCompare(b.creado_en))
        .map((m) => { const v = valorMov(m); return [m.fecha, nombreDe(m.producto_id), TIPOS[m.tipo], m.motivo, signo(m), n0(m.costo_unitario), n0(m.precio_venta),
          v.total, v.ganancia ?? '', m.nota, m.anulado ? 'Sí' : '', m.motivo_anulacion || '']; }),
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([X.libro([resumen, mensual, detalle])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `servi10-inventario-${desde}-a-${hasta}.xlsx`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  /* ---------- Lo que usa app.js ---------- */
  const iniciar = (o) => {
    sb = o.sb; rpc = o.rpc; abrir = o.abrir; pie = o.pie;
    caja = $('#inventario'); if (!caja) return;
    armar(); pintar();
  };
  raiz.S10Inv = { ...calculo, iniciar, cargar, pintar };
})(typeof window !== 'undefined' ? window : globalThis);
