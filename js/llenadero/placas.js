/* Servisol Group · Llenadero · Placas y capacidad del tanque
   - Pestaña "Placas": Crédito (primero, por defecto) | Contado, nunca mezclados.
   - Modal reutilizable "Registrar / Editar capacidad" (tanque cilíndrico, 3 medidas en cm).
   - Tarjeta informativa en el despacho y bloque "Capacidad del tanque" en el editor de crédito.
   Permisos (la seguridad real está en Supabase: supabase/44-llenadero-capacidad-tanques.sql):
     Crédito → todos ven; solo administrador y gerente del llenadero registran o editan.
     Contado → todos ven, crean y editan; solo administrador y gerente desactivan o reactivan.
   Registrar capacidad nunca bloquea un despacho ni cambia la lectura del medidor. */
(() => {
  'use strict';
  const C = window.LlenCapacidad;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));

  let ctx = null;                 // lo pasa app.js: { sb, S, jefe, avisar, preguntar, recargar, abrirVehiculo }
  const ui = { cuenta: 'credito', filtro: 'todas', inactivas: false };
  let M = null;                   // modal abierto: { tipo, placa, id, nuevo, recTocado }
  let editorPlaca = null;         // placa de crédito abierta en el editor de vehículo

  /* ---------- Datos ---------- */
  const S = () => ctx.S();
  const jefe = () => ctx.jefe();
  const lista = () => !!S().capacidadLista;
  const creditoDe = (norm) => S().plates.find((p) => p.modo === 'credito' && C.normPlaca(p.placa) === norm) || null;
  const contadoDe = (norm) => S().contado.find((x) => x.norm === norm) || null;
  const placaVer = (p) => C.placaDisplay(p);

  /* ---------- Piezas de HTML ---------- */
  const IC_TANQUE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="7" width="19" height="10" rx="5"/><path d="M7.5 7v10M16.5 7v10"/></svg>';
  const chapa = (txt, clase = '') => `<span class="cap-chapa ${clase}">${esc(placaVer(txt))}</span>`;
  const badge = (cap) => {
    const r = C.comparar(cap.calc, cap.rec);
    if (r.estado === 'coincide') return '<span class="cap-badge cap-badge--ok">Coincide con el cálculo</span>';
    if (r.estado === 'ajustado') return `<span class="cap-badge cap-badge--aj">${esc(r.texto)}</span>`;
    if (r.estado === 'supera') return `<span class="cap-badge cap-badge--sup">⚠ Supera el calculado (+${C.fmtNum(r.diff)} m³)</span>`;
    return '';
  };
  const medidas = (cap) => `${C.fmtCm(cap.alto)} × ${C.fmtCm(cap.ancho)} × ${C.fmtCm(cap.largo)} cm`;
  const bloqueCap = (cap) => cap ? `
    <div class="cap-val">
      <div class="cap-val__rec"><small>Recomendado</small><b>${C.fmtNum(cap.rec)}<i> m³</i></b><span>${C.fmtLitros(cap.rec)}</span></div>
      <div class="cap-val__calc"><small>Calculado</small><b>${C.fmtM3(cap.calc)}</b>${badge(cap)}</div>
    </div>
    <div class="cap-med"><span>Alto × Ancho × Largo</span>${medidas(cap)}</div>`
    : `<div class="cap-sin">${IC_TANQUE}<span>Sin capacidad registrada</span></div>`;

  /* =========================================================
     Pestaña Placas
     ========================================================= */
  const pintarVista = () => {
    if (!ctx) return;
    const s = S(), q = C.normPlaca($('#p-buscar').value), qt = $('#p-buscar').value.trim().toLowerCase();
    const credito = ui.cuenta === 'credito';
    $('#p-buscar').placeholder = credito ? 'Buscar placa o cliente' : 'Buscar placa o nota';
    document.querySelectorAll('[data-cuenta]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cuenta === ui.cuenta)));
    $('#p-filtro').hidden = !credito;
    $('#p-flot').hidden = !credito;
    $('#p-contado-acc').hidden = credito;
    const cont = $('#placas');

    if (!lista()) {
      cont.innerHTML = `<div class="cap-vacio">${IC_TANQUE}<b>Falta activar la capacidad de tanques</b><span>${jefe() ? 'Ejecute supabase/44-llenadero-capacidad-tanques.sql en Supabase y recargue.' : 'Avísele al administrador.'}</span></div>` +
        (credito ? tarjetasCredito(s.plates.filter((p) => p.modo === 'credito'), q, qt) : '');
      return;
    }

    if (credito) {
      const todas = s.plates.filter((p) => p.modo === 'credito');
      const con = todas.filter((p) => p.cap).length;
      document.querySelectorAll('[data-filtro]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.filtro === ui.filtro));
        const n = { todas: todas.length, con, sin: todas.length - con }[b.dataset.filtro];
        b.innerHTML = `${{ todas: 'Todas', con: 'Con capacidad', sin: 'Sin capacidad' }[b.dataset.filtro]} <small>${n}</small>`;
      });
      const ls = todas.filter((p) => ui.filtro === 'todas' || (ui.filtro === 'con') === !!p.cap);
      cont.innerHTML = tarjetasCredito(ls, q, qt, todas.length);
      return;
    }

    // Contado
    const activas = s.contado.filter((x) => x.activo), inactivas = s.contado.filter((x) => !x.activo);
    const filtrar = (x) => !q || x.norm.includes(q) || (x.nota || '').toLowerCase().includes(qt);
    const ls = (ui.inactivas && jefe() ? inactivas : activas).filter(filtrar);
    let h = '';
    if (!s.contado.length) {
      h = `<div class="cap-vacio">${IC_TANQUE}<b>Aún no hay placas de contado</b><span>Registre la capacidad del tanque de los carros que pagan de contado para tener el valor a la mano al despachar.</span></div>`;
    } else if (!ls.length) h = `<p class="vacio">${q ? 'Ninguna placa coincide.' : 'No hay placas en esta lista.'}</p>`;
    else h = ls.map(tarjetaContado).join('');
    if (jefe() && inactivas.length) {
      h += `<button type="button" class="enlace cap-inactivas" data-ver-inactivas>${ui.inactivas ? '← Volver a las activas' : `Ver desactivadas (${inactivas.length})`}</button>`;
    }
    // Autorizadas de "solo contado" de la lista de vehículos (se editan como antes; su capacidad va arriba)
    const solo = s.plates.filter((p) => p.modo === 'contado' && (!q || C.normPlaca(p.placa).includes(q) || p.empresa.toLowerCase().includes(qt)));
    if (solo.length) {
      h += `<details class="cap-solo"><summary>Vehículos autorizados de solo contado <small>${solo.length}</small></summary>
        <div class="lista">${solo.map((p) => `<button type="button" class="fila cap-solo__f" data-vehiculo="${esc(p.placa)}"><span class="chapa">${esc(p.placa)}</span><div class="fila__d"><b>${esc(p.empresa)}</b><small>Datos del vehículo</small></div></button>`).join('')}</div></details>`;
    }
    cont.innerHTML = h;
  };

  const mesActual = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 7);
  const tarjetasCredito = (ls, q, qt, total = ls.length) => {
    const f = ls.filter((p) => !q || C.normPlaca(p.placa).includes(q) || p.empresa.toLowerCase().includes(qt));
    if (!f.length) return `<p class="vacio">${total ? 'Ninguna placa coincide.' : 'Aún no hay placas a crédito. Use "Agregar placa".'}</p>`;
    const m3Mes = {};
    if (jefe()) { const mes = mesActual(); S().disp.forEach((d) => { if (String(d.fecha).startsWith(mes)) m3Mes[d.placa] = (m3Mes[d.placa] || 0) + d.m3; }); }
    return f.map((p) => `
      <article class="cap-card">
        <div class="cap-card__top">
          ${chapa(p.placa)}
          <div class="cap-card__q"><b>${esc(p.empresa)}</b><small>Crédito${jefe() && m3Mes[p.placa] ? ` · ${m3Mes[p.placa]} m³ este mes` : ''}${p.pend ? ' · <span class="pendiente">por subir</span>' : ''}</small></div>
          <button type="button" class="cap-ico" data-vehiculo="${esc(p.placa)}" aria-label="Datos del vehículo ${esc(p.placa)}" title="Datos del vehículo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg></button>
        </div>
        ${lista() ? bloqueCap(p.cap) : ''}
        ${lista() && jefe() ? `<button type="button" class="btn ${p.cap ? 'btn--claro' : 'btn--pet'} btn--chico cap-card__btn" data-cap-credito="${esc(p.placa)}">${p.cap ? 'Editar capacidad' : '+ Registrar capacidad'}</button>` : ''}
      </article>`).join('');
  };
  const tarjetaContado = (x) => `
    <article class="cap-card${x.activo ? '' : ' cap-card--off'}">
      <div class="cap-card__top">
        ${chapa(x.display || x.norm)}
        <div class="cap-card__q"><b>${esc(x.nota || 'Contado')}</b><small>${x.activo ? 'Contado' : 'Desactivada'}</small></div>
      </div>
      ${bloqueCap(x.cap)}
      ${x.activo ? `<button type="button" class="btn btn--claro btn--chico cap-card__btn" data-cap-contado="${esc(x.id)}">Editar</button>`
        : jefe() ? `<button type="button" class="btn btn--pet btn--chico cap-card__btn" data-cap-reactivar="${esc(x.id)}">Reactivar</button>` : ''}
    </article>`;

  /* =========================================================
     Tarjeta en el despacho (informativa, nunca obliga)
     ========================================================= */
  const tarjetaDespacho = (placaTexto, pCredito) => {
    if (!ctx || !lista()) return '';
    const norm = C.normPlaca(placaTexto);
    if (norm.length < 5) return '';
    const info = (cap, boton) => {
      const cmp = C.comparar(cap.calc, cap.rec);
      return `<div class="cap-info">${IC_TANQUE}<div class="cap-info__d"><b>Recomendado: ${C.fmtM3(cap.rec)} (${C.fmtLitros(cap.rec)})</b>
        <small>${cmp.estado === 'coincide' ? 'Tanque cilíndrico · coincide con el cálculo' : `Calculado: ${C.fmtM3(cap.calc)}`}</small></div>${boton}</div>`;
    };
    if (pCredito && pCredito.modo === 'credito') {
      if (pCredito.cap) return info(pCredito.cap, jefe() ? `<button type="button" class="enlace" data-cap-credito="${esc(pCredito.placa)}">Editar capacidad</button>` : '');
      return jefe() ? `<button type="button" class="enlace cap-reg" data-cap-credito="${esc(pCredito.placa)}">+ Registrar capacidad del tanque</button>` : '';
    }
    if (creditoDe(norm)) return '';
    const x = contadoDe(norm);
    if (x && x.activo) return info(x.cap, `<button type="button" class="enlace" data-cap-contado="${esc(x.id)}">Ver / editar</button>`);
    if (x) return '';
    return `<button type="button" class="enlace cap-reg" data-cap-nueva="${esc(norm)}">+ Registrar capacidad del tanque</button>`;
  };

  /* ---------- Bloque dentro del editor de un vehículo a crédito ---------- */
  const pintarBloqueEditor = () => {
    const el = $('#fp-capacidad'); if (!el) return;
    const p = editorPlaca && S().plates.find((x) => x.placa === editorPlaca);
    if (!p || p.modo !== 'credito' || !lista()) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `<div class="cap-ed"><div class="cap-ed__t"><span class="etq">Capacidad del tanque</span>
        ${jefe() ? `<button type="button" class="enlace" data-cap-credito="${esc(p.placa)}">${p.cap ? 'Editar capacidad' : '+ Registrar capacidad'}</button>` : ''}</div>
      ${p.cap ? `<div class="cap-ed__v"><b>${C.fmtM3(p.cap.rec)}</b><small>Recomendado · ${C.fmtLitros(p.cap.rec)}</small></div>
        <div class="cap-ed__s">Calculado ${C.fmtM3(p.cap.calc)} · ${medidas(p.cap)}</div>${badge(p.cap)}`
      : '<div class="cap-ed__s">Sin registrar</div>'}</div>`;
  };
  const bloqueEditor = (placa) => { editorPlaca = placa || null; pintarBloqueEditor(); };

  /* =========================================================
     Modal Registrar / Editar capacidad
     ========================================================= */
  const dlg = () => $('#dlg-cap'), form = () => $('#form-cap');
  const campo = (k) => $('#cap-' + k);
  const estado = (t) => { $('.estado', form()).textContent = t || ''; };
  const valRec = (n) => (n == null ? '' : String(C.redondear(n, 2)).replace('.', ','));

  const svgTanque = (m, activo) => {
    const a = C.leerMedida(m.alto), b = C.leerMedida(m.ancho), l = C.leerMedida(m.largo);
    // Vista trasera: elipse que sigue la forma real (redondo u ovalado)
    const r = a && b ? a / b : 1, ry = Math.max(22, Math.min(44, 44 * Math.min(1, r))), rx = Math.max(22, Math.min(44, 44 / Math.max(1, r)));
    const cx = 92, cy = 70;
    // Vista lateral: cápsula del mismo alto, largo proporcional
    const largoPx = l && a ? Math.max(110, Math.min(186, 2 * ry * (l / a))) : 160;
    const x0 = 168, h = 2 * ry, y0 = cy - ry;
    const t = (v) => (v == null ? '' : C.fmtCm(v) + ' cm');
    const on = (k) => (activo === k ? ' cap-on' : '');
    return `
      <text x="${cx}" y="12" class="cap-svg__t">Vista trasera</text>
      <text x="${x0 + largoPx / 2}" y="12" class="cap-svg__t">Vista lateral</text>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" class="cap-svg__f"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx * 0.55}" ry="${ry * 0.55}" class="cap-svg__in"/>
      <g class="cap-l${on('alto')}"><path d="M${cx - rx - 12} ${cy - ry}v${h}M${cx - rx - 16} ${cy - ry}h8M${cx - rx - 16} ${cy + ry}h8"/>
        <text x="${cx - rx - 18}" y="${cy}" text-anchor="middle" transform="rotate(-90 ${cx - rx - 18} ${cy})">${a ? t(a) : 'Alto'}</text></g>
      <g class="cap-l${on('ancho')}"><path d="M${cx - rx} ${cy + ry + 12}h${2 * rx}M${cx - rx} ${cy + ry + 8}v8M${cx + rx} ${cy + ry + 8}v8"/>
        <text x="${cx}" y="${cy + ry + 27}" text-anchor="middle">${b ? t(b) : 'Ancho'}</text></g>
      <rect x="${x0}" y="${y0}" width="${largoPx}" height="${h}" rx="${Math.min(ry, 26)}" class="cap-svg__f"/>
      <path d="M${x0 + largoPx * 0.33} ${y0}v${h}M${x0 + largoPx * 0.66} ${y0}v${h}" class="cap-svg__in"/>
      <g class="cap-l${on('alto')}"><path d="M${x0 + largoPx + 10} ${y0}v${h}M${x0 + largoPx + 6} ${y0}h8M${x0 + largoPx + 6} ${y0 + h}h8"/></g>
      <g class="cap-l${on('largo')}"><path d="M${x0} ${y0 + h + 12}h${largoPx}M${x0} ${y0 + h + 8}v8M${x0 + largoPx} ${y0 + h + 8}v8"/>
        <text x="${x0 + largoPx / 2}" y="${y0 + h + 27}" text-anchor="middle">${l ? t(l) : 'Largo'}</text></g>`;
  };

  const leerForm = () => ({ alto: campo('alto').value, ancho: campo('ancho').value, largo: campo('largo').value });
  let ladoActivo = null;
  const recalcular = () => {
    if (!M) return;
    const m = leerForm(), calc = C.volumenM3(m.alto, m.ancho, m.largo);
    $('#cap-svg').innerHTML = svgTanque(m, ladoActivo);
    // Registro nuevo: el recomendado sigue al calculado hasta que lo escriban a mano
    if (M.nuevo && !M.recTocado) campo('rec').value = calc == null ? '' : valRec(calc);
    $('#cap-calc').textContent = calc == null ? '—' : C.fmtM3(calc);
    $('#cap-calc-l').textContent = calc == null ? 'Escriba las 3 medidas' : C.fmtLitros(calc);
    const rec = C.leerMedida(campo('rec').value);
    $('#cap-rec-l').textContent = rec == null ? '' : C.fmtLitros(rec);
    const cmp = C.comparar(calc, rec);
    $('#cap-usar').hidden = !(calc != null && cmp.estado && cmp.estado !== 'coincide');
    $('#cap-badge').innerHTML = cmp.estado === 'coincide' ? '<span class="cap-badge cap-badge--ok">✓ Coincide con el cálculo</span>'
      : cmp.estado === 'ajustado' ? `<span class="cap-badge cap-badge--aj">${esc(cmp.texto)}</span>`
      : cmp.estado === 'supera' ? `<div class="alerta cap-supera">⚠ ${esc(cmp.texto)}</div>` : '';
    const al = calc == null ? [] : C.alertasUnidad(m, calc);
    $('#cap-alertas').innerHTML = al.map((t) => `<div class="alerta alerta--info">${esc(t)}</div>`).join('');
  };

  const abrirModal = (o) => {
    if (!lista()) return ctx.avisar('Falta instalar 44-llenadero-capacidad-tanques.sql en Supabase.', 'mal');
    const cap = o.cap || null;
    M = { tipo: o.tipo, placa: o.placa || null, id: o.id || null, nuevo: !cap, recTocado: !!cap, nuevaPlaca: !!o.nuevaPlaca };
    const contado = o.tipo === 'contado';
    $('#cap-t').textContent = cap ? 'Editar capacidad' : 'Registrar capacidad';
    $('#cap-etq').textContent = `${contado ? 'Contado' : 'Crédito'} · Tanque cilíndrico`;
    $('#cap-placa-ver').innerHTML = o.nuevaPlaca ? '' : chapa(o.display || o.placa, 'cap-chapa--g');
    $('#cap-placa').hidden = !o.nuevaPlaca;
    $('#cap-placa').value = o.nuevaPlaca ? placaVer(o.placa || '') : '';
    $('#cap-nota-c').hidden = !contado;
    campo('nota').value = o.nota || '';
    campo('alto').value = cap ? valRec(cap.alto) : '';
    campo('ancho').value = cap ? valRec(cap.ancho) : '';
    campo('largo').value = cap ? valRec(cap.largo) : '';
    campo('rec').value = cap ? valRec(cap.rec) : '';
    ['alto', 'ancho', 'largo', 'rec'].forEach((k) => campo(k).removeAttribute('aria-invalid'));
    $('#cap-desactivar').hidden = !(contado && cap && jefe());
    $('[type=submit]', form()).textContent = cap ? 'Guardar cambios' : 'Guardar capacidad';
    ladoActivo = null; estado(''); recalcular();
    dlg().showModal();
    (o.nuevaPlaca && !o.placa ? $('#cap-placa') : campo('alto')).focus();
  };

  const abrirCredito = (placa) => {
    const p = S().plates.find((x) => x.placa === placa);
    if (!p) return;
    if (!jefe()) return ctx.avisar('Solo el administrador o el gerente del llenadero registran la capacidad de las placas a crédito.', 'mal');
    abrirModal({ tipo: 'credito', placa: p.placa, cap: p.cap });
  };
  const abrirContado = (id) => {
    const x = S().contado.find((r) => r.id === id); if (!x) return;
    abrirModal({ tipo: 'contado', id: x.id, placa: x.norm, display: x.display, nota: x.nota, cap: x.cap });
  };
  const nuevoContado = (norm = '') => {
    const n = C.normPlaca(norm);
    if (n.length >= 5 && creditoDe(n)) return abrirCredito(creditoDe(n).placa);
    const x = n.length >= 5 && contadoDe(n);
    if (x && x.activo) return abrirContado(x.id);
    abrirModal({ tipo: 'contado', placa: n, nuevaPlaca: true });
  };

  const mensajeError = (e) => {
    const m = `${e?.message || ''} ${e?.hint || ''}`;
    if (/SOLO_JEFE_CAPACIDAD/.test(m)) return 'Solo el administrador o el gerente del llenadero registran la capacidad de las placas a crédito.';
    if (/SOLO_JEFE_DESACTIVAR/.test(m)) return 'Solo el administrador o el gerente del llenadero desactivan o reactivan placas.';
    if (/PLACA_INACTIVA/.test(m)) return 'Esa placa está desactivada. Un gerente puede reactivarla.';
    if (/PLACA_DE_CREDITO/.test(m)) return 'Esa placa es de crédito: su capacidad se registra en Placas → Crédito.';
    if (/CAPACIDAD_SOLO_CREDITO/.test(m)) return 'Esa placa ya no está a crédito. Registre su capacidad en Contado.';
    if (e?.code === '23505') return 'Esa placa ya tiene capacidad registrada en Contado (puede estar desactivada).';
    if (e?.code === '42P01' || e?.code === '42703' || e?.code === 'PGRST204' || e?.code === 'PGRST205') return 'Falta instalar 44-llenadero-capacidad-tanques.sql en Supabase.';
    if (e?.code === '42501') return 'No tiene permiso para este cambio.';
    return 'No se pudo guardar. Revise su conexión e intente de nuevo.';
  };

  const guardar = async (ev) => {
    ev.preventDefault();
    if (!M) return;
    const btn = $('[type=submit]', form());
    if (btn.getAttribute('aria-busy')) return;
    const v = C.validarMedidas(leerForm());
    ['alto', 'ancho', 'largo'].forEach((k) => campo(k).toggleAttribute('aria-invalid', !!v.errores[k]));
    if (!v.ok) { estado(Object.values(v.errores)[0]); campo(Object.keys(v.errores)[0]).focus(); return; }
    const calc = C.volumenM3(v.valores.alto, v.valores.ancho, v.valores.largo);
    const recTxt = campo('rec').value.trim(), rec = recTxt ? C.leerMedida(recTxt) : C.redondear(calc, 2);
    campo('rec').toggleAttribute('aria-invalid', rec == null);
    if (rec == null) { estado('Recomendado: escriba un número mayor que 0 (en m³).'); campo('rec').focus(); return; }
    if (!navigator.onLine) { estado('Para guardar la capacidad necesita conexión. Lo escrito en el despacho no se pierde.'); return; }
    const datos = { alto_cm: v.valores.alto, ancho_cm: v.valores.ancho, largo_cm: v.valores.largo, capacidad_recomendada_m3: C.redondear(rec, 2) };
    const sb = ctx.sb();
    let r;
    ocupado(btn, true); estado('');
    try {
      if (M.tipo === 'credito') {
        r = await sb.from('llen_placas').update(datos).eq('placa', M.placa).select('placa');
        if (!r.error && !r.data?.length) { estado('Esta placa todavía no ha subido al servidor. Espere la señal e intente de nuevo.'); return; }
      } else {
        const nota = campo('nota').value.trim() || null;
        if (M.nuevaPlaca) {
          const norm = C.normPlaca($('#cap-placa').value);
          if (norm.length < 5 || norm.length > 7) { estado('Escriba la placa completa (ej. ABC 123).'); $('#cap-placa').focus(); return; }
          if (creditoDe(norm)) { estado('Esa placa es de crédito: su capacidad se registra en Placas → Crédito.'); return; }
          const ya = contadoDe(norm);
          if (ya) { estado(ya.activo ? 'Esa placa ya está registrada en Contado. Búsquela para editarla.' : 'Esa placa está desactivada. Un gerente puede reactivarla.'); return; }
          r = await sb.from('llenadero_placas_contado').insert({ placa_normalizada: norm, placa_display: placaVer(norm), nota_corta: nota, ...datos }).select('id');
        } else {
          r = await sb.from('llenadero_placas_contado').update({ nota_corta: nota, ...datos }).eq('id', M.id).select('id');
          if (!r.error && !r.data?.length) r = { error: { code: '42501', message: 'sin filas' } };
        }
      }
      if (r.error) throw r.error;
      const placa = placaVer(M.nuevaPlaca ? $('#cap-placa').value : M.placa);
      dlg().close();
      ctx.avisar(`Capacidad de ${placa} guardada: ${C.fmtM3(datos.capacidad_recomendada_m3)}.`, 'ok');
      await ctx.recargar();
    } catch (e) {
      console.warn('[Llenadero] capacidad:', e);
      estado(mensajeError(e));
    } finally { ocupado(btn, false); }
  };

  const cambiarActivo = async (id, activo) => {
    const x = S().contado.find((r) => r.id === id); if (!x || !jefe()) return;
    if (!activo && !(await ctx.preguntar(`¿Desactivar ${placaVer(x.norm)}?`, 'Deja de aparecer en Contado y en el despacho. No se borra: un gerente puede reactivarla.', 'Desactivar'))) return;
    if (!navigator.onLine) return ctx.avisar('Para este cambio necesita conexión.', 'mal');
    const { data, error } = await ctx.sb().from('llenadero_placas_contado').update({ activo }).eq('id', id).select('id');
    if (error || !data?.length) return ctx.avisar(error ? mensajeError(error) : 'No tiene permiso para este cambio.', 'mal');
    ctx.avisar(activo ? `${placaVer(x.norm)} reactivada.` : `${placaVer(x.norm)} desactivada.`, 'ok');
    await ctx.recargar();
  };

  /* ---------- Eventos ---------- */
  const iniciar = (c) => {
    ctx = c;
    const d = dlg(), f = form();
    $('#p-cuenta').addEventListener('click', (e) => { const b = e.target.closest('[data-cuenta]'); if (b) { ui.cuenta = b.dataset.cuenta; ui.inactivas = false; pintarVista(); } });
    $('#p-filtro').addEventListener('click', (e) => { const b = e.target.closest('[data-filtro]'); if (b) { ui.filtro = b.dataset.filtro; pintarVista(); } });
    $('#p-buscar').addEventListener('input', pintarVista);
    $('#placas').addEventListener('click', (e) => {
      const v = e.target.closest('[data-vehiculo]'); if (v) return ctx.abrirVehiculo(v.dataset.vehiculo);
      if (e.target.closest('[data-ver-inactivas]')) { ui.inactivas = !ui.inactivas; return pintarVista(); }
      const ra = e.target.closest('[data-cap-reactivar]'); if (ra) return cambiarActivo(ra.dataset.capReactivar, true);
    });
    // Botones de capacidad en cualquier parte (pestaña, despacho y editor del vehículo)
    document.addEventListener('click', (e) => {
      const cr = e.target.closest('[data-cap-credito]'); if (cr) return abrirCredito(cr.dataset.capCredito);
      const co = e.target.closest('[data-cap-contado]'); if (co) return abrirContado(co.dataset.capContado);
      const nu = e.target.closest('#vistas [data-cap-nueva]'); if (nu) return nuevoContado(nu.dataset.capNueva);
    });

    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-cerrar]')) d.close(); });
    d.addEventListener('close', () => { M = null; });
    f.addEventListener('submit', guardar);
    f.addEventListener('input', (e) => {
      const id = e.target.id;
      if (id === 'cap-placa') { const p = e.target.selectionStart === e.target.value.length; e.target.value = placaVer(e.target.value).slice(0, 8); if (p) e.target.setSelectionRange(e.target.value.length, e.target.value.length); return; }
      if (['cap-alto', 'cap-ancho', 'cap-largo', 'cap-rec'].includes(id)) {
        e.target.value = e.target.value.replace(/[^\d.,]/g, '');
        e.target.removeAttribute('aria-invalid');
        if (id === 'cap-rec') M.recTocado = true;
        recalcular();
      }
    });
    f.addEventListener('focusin', (e) => { const l = e.target.dataset?.lado; if (l) { ladoActivo = l; recalcular(); } });
    f.addEventListener('focusout', (e) => { if (e.target.dataset?.lado) { ladoActivo = null; recalcular(); } });
    $('#cap-usar').addEventListener('click', () => {
      const m = leerForm(), calc = C.volumenM3(m.alto, m.ancho, m.largo); if (calc == null) return;
      campo('rec').value = valRec(calc); if (M.nuevo) M.recTocado = false; recalcular();
    });
    $('#cap-desactivar').addEventListener('click', async () => { if (!M?.id) return; const id = M.id; d.close(); await cambiarActivo(id, false); });
  };

  // Tras recargar los datos: refresca el bloque del editor si está abierto
  const alActualizar = () => { if ($('#dlg-placa')?.open) pintarBloqueEditor(); };

  window.LlenPlacas = { iniciar, pintarVista, tarjetaDespacho, bloqueEditor, alActualizar };
})();
