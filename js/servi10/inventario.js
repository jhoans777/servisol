/* Servisol Group · EDS Servi 10 · Inventario de la bodega de lubricantes (supabase/63-servi10-inventario.sql)
   - Solo cantidades. El stock nunca se escribe: sale de sumar los movimientos no anulados.
   - Los movimientos no se borran: se anulan con motivo.
   - La parte de cálculo (arriba) no toca la página: se prueba con Node (pruebas/servi10-inventario.test.js).
   - La pantalla la arranca js/servi10/app.js con window.S10Inv.iniciar(...). */
(function (raiz) {
  'use strict';

  /* =========================================================
     CÁLCULO (puro)
     ========================================================= */
  const TIPOS = { entrada: 'Entrada', salida: 'Salida', ajuste: 'Ajuste' };
  const MOTIVOS = {
    entrada: ['Compra', 'Devolución de isla/vitrina', 'Traslado desde otra bodega', 'Otro'],
    salida: ['Pasa a isla/vitrina', 'Venta', 'Uso interno', 'Merma/dañado', 'Otro'],
  };
  // Lo que suma o resta un movimiento al stock
  const signo = (m) => (m.tipo === 'salida' ? -Math.abs(m.cantidad) : Number(m.cantidad));
  const vale = (m) => !m.anulado;

  // Stock de un producto con los movimientos no anulados; con `hasta` solo cuenta hasta ese día (incluido)
  const stock = (movs, productoId, hasta = null) => movs.reduce((s, m) =>
    (vale(m) && m.producto_id === productoId && (!hasta || m.fecha <= hasta) ? s + signo(m) : s), 0);
  // Mapa id → stock de todos los productos
  const stocks = (movs) => {
    const r = new Map();
    for (const m of movs) if (vale(m)) r.set(m.producto_id, (r.get(m.producto_id) || 0) + signo(m));
    return r;
  };
  const estado = (cant, minimo = 0) => (cant <= 0 ? 'agotado' : minimo > 0 && cant <= minimo ? 'bajo' : 'ok');
  const diferenciaConteo = (actual, contado) => Number(contado) - Number(actual);

  // Días de un rango 'AAAA-MM-DD' (incluye los dos extremos)
  const dias = (desde, hasta) => {
    const out = []; const [a, m, d] = desde.split('-').map(Number);
    for (let t = Date.UTC(a, m - 1, d); ; t += 864e5) {
      const f = new Date(t).toISOString().slice(0, 10);
      if (f > hasta) break; out.push(f);
      if (out.length > 400) break; // por si acaso
    }
    return out;
  };
  // Quincena en la que cae una fecha: 1-15 o 16-fin de mes
  const quincena = (fecha) => {
    const [a, m, d] = fecha.split('-').map(Number), mm = String(m).padStart(2, '0');
    if (d <= 15) return { desde: `${a}-${mm}-01`, hasta: `${a}-${mm}-15` };
    const fin = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return { desde: `${a}-${mm}-16`, hasta: `${a}-${mm}-${fin}` };
  };

  // Saldo de un rango por producto: inicial (antes de `desde`) + entradas - salidas ± ajustes = final,
  // y el movimiento neto de cada día del rango (el primer día siempre está, aunque no haya movimientos).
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

  const calculo = { TIPOS, MOTIVOS, signo, stock, stocks, estado, diferenciaConteo, dias, quincena, resumenRango };
  if (typeof module !== 'undefined' && module.exports) { module.exports = calculo; return; }

  /* =========================================================
     PANTALLA
     ========================================================= */
  const Z = raiz.Zona;
  const { $, $$, esc, num, plural, sinTildes, avisar } = Z;
  const ESTADOS = [['todos', 'Todos'], ['agotados', 'Agotados'], ['bajo', 'Stock bajo'], ['con', 'Con stock'], ['inactivos', 'Inactivos']];
  const ETQ = { agotado: 'Agotado', bajo: 'Stock bajo', ok: 'Con stock' };

  let sb = null, rpc = null, abrir = null, pie = null, caja = null;
  let productos = [], movs = [], saldo = new Map(), sub = 'existencias', cargado = false, errorCarga = '';
  const filtro = { q: '', cat: '', est: 'todos', desde: '', hasta: '', tipo: '', prod: '' };

  const fechaTxt = (f) => { const [a, m, d] = f.split('-'); return `${Number(d)}/${m}/${a}`; };
  const nombreDe = (id) => productos.find((p) => p.id === id)?.nombre || '—';
  const cant = (n) => (n < 0 ? '−' : '') + num(Math.abs(n));
  const categorias = () => [...new Set(productos.map((p) => p.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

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
      errorCarga = Z.sinInstalar(e) ? 'Falta instalar el inventario en Supabase (archivo 63).' : 'No se pudo cargar el inventario. Revise la conexión.';
      return false;
    } finally { pintar(); }
  };

  /* ---------- Armado de la sección (una sola vez) ---------- */
  const armar = () => {
    caja.innerHTML = `
      <p class="estado" id="inv-falla" role="alert" hidden></p>
      <div class="kpis inv-kpis" id="inv-kpis"></div>
      <div class="barra inv-barra">
        <div class="seg" role="group" aria-label="Qué ver">
          <button type="button" data-inv-sub="existencias" aria-pressed="true">Existencias</button>
          <button type="button" data-inv-sub="movimientos" aria-pressed="false">Movimientos</button>
        </div>
        <button type="button" class="btn btn--claro btn--chico" data-inv-excel>Exportar Excel</button>
        <button type="button" class="btn btn--rojo btn--chico" data-inv-nuevo>+ Producto</button>
      </div>
      <div data-inv-parte="existencias">
        <div class="buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
          <input id="inv-q" placeholder="Buscar producto" autocomplete="off" aria-label="Buscar producto"></div>
        <div class="inv-filtros">
          <select id="inv-cat" class="campo" aria-label="Categoría"></select>
          <select id="inv-est" class="campo" aria-label="Estado">${ESTADOS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        </div>
        <div class="tarjeta lista" id="inv-lista"></div>
      </div>
      <div data-inv-parte="movimientos" hidden>
        <div class="inv-filtros inv-filtros--4">
          <div><label for="inv-desde">Desde</label><input id="inv-desde" type="date" class="campo"></div>
          <div><label for="inv-hasta">Hasta</label><input id="inv-hasta" type="date" class="campo"></div>
          <div><label for="inv-tipo">Tipo</label><select id="inv-tipo" class="campo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
          <div><label for="inv-prod">Producto</label><select id="inv-prod" class="campo"></select></div>
        </div>
        <div class="tarjeta lista" id="inv-movs"></div>
      </div>`;
    const q = quincena(Z.hoyStr()); filtro.desde = q.desde; filtro.hasta = Z.hoyStr();
    $('#inv-desde').value = filtro.desde; $('#inv-hasta').value = filtro.hasta;

    caja.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'inv-q') filtro.q = t.value;
      else if (t.id === 'inv-cat') filtro.cat = t.value;
      else if (t.id === 'inv-est') filtro.est = t.value;
      else if (t.id === 'inv-desde') filtro.desde = t.value;
      else if (t.id === 'inv-hasta') filtro.hasta = t.value;
      else if (t.id === 'inv-tipo') filtro.tipo = t.value;
      else if (t.id === 'inv-prod') filtro.prod = t.value;
      else return;
      pintar();
    });
    caja.addEventListener('click', (e) => {
      const s = e.target.closest('[data-inv-sub]');
      if (s) { sub = s.dataset.invSub; return pintar(); }
      if (e.target.closest('[data-inv-nuevo]')) return fichaProducto(null);
      if (e.target.closest('[data-inv-excel]')) return ventanaExcel();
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
  const pintar = () => {
    if (!caja) return;
    const f = $('#inv-falla'); f.textContent = errorCarga; f.hidden = !errorCarga;
    $$('[data-inv-sub]', caja).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.invSub === sub)));
    $$('[data-inv-parte]', caja).forEach((p) => { p.hidden = p.dataset.invParte !== sub; });

    // KPIs (sobre productos activos)
    const act = productos.filter((p) => p.activo);
    const est = act.map((p) => estado(saldo.get(p.id) || 0, p.stock_minimo));
    const unidades = act.reduce((s, p) => s + Math.max(0, saldo.get(p.id) || 0), 0);
    $('#inv-kpis').innerHTML = [
      ['Productos activos', num(act.length)], ['Unidades en bodega', num(unidades)],
      ['Agotados', String(est.filter((e) => e === 'agotado').length)], ['Stock bajo', String(est.filter((e) => e === 'bajo').length)],
    ].map(([t, v], i) => `<div class="kpi${i === 2 && v !== '0' ? ' inv-kpi--mal' : i === 3 && v !== '0' ? ' inv-kpi--ojo' : ''}"><small>${t}</small><b>${v}</b></div>`).join('');

    // Selects que dependen de los datos
    const cats = categorias(), sc = $('#inv-cat');
    sc.innerHTML = `<option value="">Todas las categorías</option>${cats.map((c) => `<option${c === filtro.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}`;
    if (filtro.cat && !cats.includes(filtro.cat)) filtro.cat = '';
    $('#inv-est').value = filtro.est;
    $('#inv-prod').innerHTML = `<option value="">Todos</option>${productos.map((p) => `<option value="${p.id}"${p.id === filtro.prod ? ' selected' : ''}>${esc(p.nombre)}</option>`).join('')}`;

    if (sub === 'existencias') pintarExistencias(); else pintarMovs();
  };

  const pintarExistencias = () => {
    const q = sinTildes(filtro.q.trim().toLowerCase());
    const lista = productos.filter((p) => {
      const s = saldo.get(p.id) || 0, e = estado(s, p.stock_minimo);
      if (filtro.est === 'inactivos') { if (p.activo) return false; }
      else if (!p.activo) return false;
      if (filtro.est === 'agotados' && e !== 'agotado') return false;
      if (filtro.est === 'bajo' && e !== 'bajo') return false;
      if (filtro.est === 'con' && s <= 0) return false;
      if (filtro.cat && p.categoria !== filtro.cat) return false;
      return !q || sinTildes(`${p.nombre} ${p.categoria} ${p.presentacion}`.toLowerCase()).includes(q);
    });
    const el = $('#inv-lista');
    if (!cargado && !errorCarga) { el.innerHTML = '<p class="vacio">Cargando…</p>'; return; }
    if (!lista.length) { el.innerHTML = `<p class="vacio">${productos.length ? 'Ningún producto con ese filtro.' : 'Todavía no hay productos. Toque «+ Producto».'}</p>`; return; }
    el.innerHTML = lista.map((p) => {
      const s = saldo.get(p.id) || 0, e = estado(s, p.stock_minimo);
      const det = [p.categoria, p.presentacion].filter(Boolean).map(esc).join(' · ');
      return `<div class="inv-fila">
        <div class="inv-fila__d"><b>${esc(p.nombre)}</b>${det ? `<small>${det}</small>` : ''}${p.activo ? '' : '<small>Inactivo</small>'}</div>
        <div class="inv-fila__s inv--${e}"><b>${cant(s)}</b><small>${ETQ[e]}${p.stock_minimo ? ` · mín. ${num(p.stock_minimo)}` : ''}</small></div>
        <div class="inv-acc">
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="entrada" data-id="${p.id}">+ Entrada</button>
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="salida" data-id="${p.id}"${s > 0 ? '' : ' disabled'}>− Salida</button>
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="contar" data-id="${p.id}">Contar</button>
          <button type="button" class="btn btn--claro btn--chico" data-inv-acc="editar" data-id="${p.id}">Editar</button>
        </div>
      </div>`;
    }).join('');
  };

  const pintarMovs = () => {
    const lista = movs.filter((m) => (!filtro.desde || m.fecha >= filtro.desde) && (!filtro.hasta || m.fecha <= filtro.hasta)
      && (!filtro.tipo || m.tipo === filtro.tipo) && (!filtro.prod || m.producto_id === filtro.prod));
    const el = $('#inv-movs');
    if (!lista.length) { el.innerHTML = '<p class="vacio">No hay movimientos con ese filtro.</p>'; return; }
    el.innerHTML = lista.map((m) => `<div class="inv-fila inv-mov${m.anulado ? ' inv-mov--anulado' : ''}">
        <div class="inv-fila__d"><b>${esc(nombreDe(m.producto_id))}</b>
          <small>${fechaTxt(m.fecha)} · <span class="inv-tag inv-tag--${m.tipo}">${TIPOS[m.tipo]}</span> · ${esc(m.motivo)}</small>
          ${m.nota ? `<small>${esc(m.nota)}</small>` : ''}
          ${m.anulado ? `<small class="inv-anulado">Anulado: ${esc(m.motivo_anulacion || '')}</small>` : ''}</div>
        <div class="inv-fila__s"><b>${signo(m) > 0 ? '+' : ''}${cant(signo(m))}</b></div>
        <div class="inv-acc">${m.anulado ? '' : `<button type="button" class="btn btn--claro btn--chico" data-inv-anular="${m.id}">Anular</button>`}</div>
      </div>`).join('') + `<p class="vacio">${plural(lista.length, 'movimiento', 'movimientos')}</p>`;
  };

  /* ---------- Ventanas ---------- */
  const campo = (id, t, v, extra = '') => `<div><label for="${id}">${t}</label><input id="${id}" class="campo" autocomplete="off" value="${esc(v ?? '')}" ${extra}></div>`;
  const listo = async (txt) => { await cargar(); avisar(txt, 'ok'); };

  const fichaProducto = (p) => {
    const x = p || { activo: true, stock_minimo: 0 };
    abrir(`<h2 id="dlg-t">${p ? esc(p.nombre) : 'Nuevo producto'}</h2>
      ${campo('ip-nombre', 'Nombre', x.nombre, 'maxlength="80"')}
      <div class="g2">
        ${campo('ip-cat', 'Categoría <small>(opcional)</small>', x.categoria, 'maxlength="40" list="ip-cats" placeholder="Ej. Aceite motor"')}
        ${campo('ip-pres', 'Presentación <small>(opcional)</small>', x.presentacion, 'maxlength="40" placeholder="Ej. Cuarto, galón"')}
      </div>
      <datalist id="ip-cats">${categorias().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      ${campo('ip-min', 'Stock mínimo <small>(avisa "Stock bajo" al llegar aquí; 0 = sin aviso)</small>', String(x.stock_minimo ?? 0), 'inputmode="numeric" maxlength="5" data-solo-num')}
      <label for="ip-nota">Nota <small>(opcional)</small></label>
      <textarea id="ip-nota" class="campo" maxlength="300" rows="2">${esc(x.nota || '')}</textarea>
      ${p ? `<label class="marca"><input type="checkbox" id="ip-inactivo"${x.activo ? '' : ' checked'}><span>Ya no se maneja (inactivo)</span></label>` : ''}
      ${p ? '' : '<p class="inv-nota">El stock arranca en 0. Use «+ Entrada» o «Contar» para cargar lo que hay en bodega.</p>'}
      ${pie(p ? 'Guardar cambios' : 'Agregar')}`, async (g) => {
      const v = (id) => $(id, g).value.trim();
      await rpc('s10_inv_guardar_producto', { p: { id: p?.id ?? null, nombre: v('#ip-nombre'), categoria: v('#ip-cat'), presentacion: v('#ip-pres'),
        stock_minimo: v('#ip-min') || '0', nota: v('#ip-nota'), activo: !($('#ip-inactivo', g)?.checked) } });
      await listo(p ? 'Cambios guardados.' : 'Producto agregado.');
    });
  };

  const fichaMov = (p, tipo) => {
    const s = saldo.get(p.id) || 0, hoy = Z.hoyStr();
    abrir(`<h2 id="dlg-t">${tipo === 'entrada' ? 'Entrada' : 'Salida'} · ${esc(p.nombre)}</h2>
      <p class="inv-nota">En bodega: <b>${cant(s)}</b></p>
      <div class="g2">
        ${campo('im-cant', 'Cantidad', '', 'inputmode="numeric" maxlength="5" data-solo-num')}
        ${campo('im-fecha', 'Fecha', hoy, `type="date" max="${hoy}"`)}
      </div>
      <label for="im-motivo">Motivo</label>
      <select id="im-motivo" class="campo">${MOTIVOS[tipo].map((m) => `<option>${m}</option>`).join('')}</select>
      <div data-otro hidden>${campo('im-otro', '¿Cuál?', '', 'maxlength="60"')}</div>
      <label for="im-nota">Nota <small>(opcional)</small></label>
      <input id="im-nota" class="campo" maxlength="300" autocomplete="off">
      ${pie(tipo === 'entrada' ? 'Registrar entrada' : 'Registrar salida')}`, async (g) => {
      const n = Number($('#im-cant', g).value || 0);
      if (!n) throw new Error('CANTIDAD_NO_VALIDA');
      if (tipo === 'salida' && n > s) throw new Error('STOCK_INSUFICIENTE');
      const mot = $('#im-motivo', g).value === 'Otro' ? $('#im-otro', g).value.trim() : $('#im-motivo', g).value;
      await rpc('s10_inv_registrar_mov', { p: { producto_id: p.id, tipo, cantidad: String(n), fecha: $('#im-fecha', g).value, motivo: mot, nota: $('#im-nota', g).value.trim() } });
      await listo(tipo === 'entrada' ? 'Entrada registrada.' : 'Salida registrada.');
    }, true);
    const dlg = $('#dlg');
    $('#im-motivo', dlg).addEventListener('change', (e) => { $('[data-otro]', dlg).hidden = e.target.value !== 'Otro'; });
    $('#im-cant', dlg).focus();
  };

  const fichaConteo = (p) => {
    const s = saldo.get(p.id) || 0, hoy = Z.hoyStr();
    abrir(`<h2 id="dlg-t">Contar · ${esc(p.nombre)}</h2>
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
    const dlg = $('#dlg');
    $('#ic-cant', dlg).addEventListener('input', (e) => {
      const el = $('#ic-dif', dlg);
      if (e.target.value === '') { el.textContent = ''; el.className = 'inv-dif'; return; }
      const d = diferenciaConteo(s, Number(e.target.value));
      el.textContent = d ? `Diferencia: ${d > 0 ? '+' : ''}${cant(d)}` : 'Cuadra con el sistema.';
      el.className = 'inv-dif' + (d ? ' inv-dif--mal' : ' inv-dif--ok');
    });
    $('#ic-cant', dlg).focus();
  };

  const fichaAnular = (m) => {
    if (!m) return;
    abrir(`<h2 id="dlg-t">¿Anular este movimiento?</h2>
      <p>${TIPOS[m.tipo]} de <b>${cant(Math.abs(m.cantidad))}</b> · ${esc(nombreDe(m.producto_id))} · ${fechaTxt(m.fecha)}</p>
      <p class="inv-nota">No se borra: queda en la lista como anulado y deja de contar en el stock.</p>
      <label for="ia-motivo">Motivo</label><input id="ia-motivo" class="campo" maxlength="200" autocomplete="off">
      ${pie('Anular')}`, async (g) => {
      const t = $('#ia-motivo', g).value.trim();
      if (t.length < 3) throw new Error('FALTA_MOTIVO');
      await rpc('s10_inv_anular_mov', { p_id: m.id, p_motivo: t });
      await listo('Movimiento anulado.');
    }, true);
  };

  /* ---------- Excel ---------- */
  const ventanaExcel = () => {
    const q = quincena(Z.hoyStr());
    abrir(`<h2 id="dlg-t">Exportar inventario a Excel</h2>
      <p class="inv-nota">Por defecto, la quincena actual. Hoja 1: saldo por producto con columnas por día. Hoja 2: movimientos.</p>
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
  const excel = (desde, hasta) => {
    const X = raiz.ParqExcel; if (!X) return avisar('No se pudo preparar el Excel.', 'mal');
    const lista = dias(desde, hasta);
    // Activos, y los inactivos que tengan stock o movimientos en el rango
    const enRango = new Set(movs.filter((m) => m.fecha >= desde && m.fecha <= hasta).map((m) => m.producto_id));
    const prods = productos.filter((p) => p.activo || enRango.has(p.id) || stock(movs, p.id, hasta) !== 0);
    const res = resumenRango(prods, movs, desde, hasta);
    const resumen = {
      nombre: 'Resumen', titulo: `EDS Servi 10 · Inventario de lubricantes · ${fechaTxt(desde)} a ${fechaTxt(hasta)}`, filtro: true,
      columnas: [{ t: 'Producto', ancho: 30 }, { t: 'Categoría', ancho: 16 }, { t: 'Presentación', ancho: 14 },
        { t: 'Stock inicial', tipo: 'num', ancho: 12 }, { t: 'Entradas', tipo: 'num', ancho: 10 }, { t: 'Salidas', tipo: 'num', ancho: 10 },
        { t: 'Ajustes', tipo: 'num', ancho: 10 }, { t: 'Stock final', tipo: 'num', ancho: 11 },
        ...lista.map((f) => ({ t: `${Number(f.slice(8))}/${f.slice(5, 7)}`, tipo: 'num', ancho: 7 }))],
      filas: res.map((r) => [r.producto.nombre, r.producto.categoria, r.producto.presentacion, r.inicial, r.entradas, r.salidas, r.ajustes,
        { v: r.final, negrita: true }, ...lista.map((f) => r.diario[f] || '')]),
    };
    const detalle = {
      nombre: 'Movimientos', filtro: true,
      columnas: [{ t: 'Fecha', tipo: 'fecha', ancho: 11 }, { t: 'Producto', ancho: 30 }, { t: 'Tipo', ancho: 10 }, { t: 'Cantidad', tipo: 'num', ancho: 10 },
        { t: 'Motivo', ancho: 24 }, { t: 'Nota', ancho: 30 }, { t: 'Anulado', ancho: 9 }, { t: 'Motivo anulación', ancho: 30 }],
      filas: movs.filter((m) => m.fecha >= desde && m.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.creado_en.localeCompare(b.creado_en))
        .map((m) => [m.fecha, nombreDe(m.producto_id), TIPOS[m.tipo], signo(m), m.motivo, m.nota, m.anulado ? 'Sí' : '', m.motivo_anulacion || '']),
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([X.libro([resumen, detalle])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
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
