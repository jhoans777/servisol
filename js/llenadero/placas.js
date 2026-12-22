/* Servisol Group · Llenadero · Clientes: correo, teléfono y capacidad del tanque
   - Pestaña "Clientes": Empresas (deuda y pagos: empresas.js, solo administrador y gerente; abre primero) | Placas (Crédito) | Contado.
     El operador no ve Empresas: abre en Placas (Crédito), solo para consultar.
   - Correo y teléfono: uno por empresa a crédito (web.llen_clientes). En contado, un correo por placa.
   - "+ Nuevo cliente" está en nuevo-cliente.js.
   - Modal reutilizable "Registrar / Editar capacidad" (tanque cilíndrico, 3 medidas en cm).
   - Tarjeta informativa en el despacho y bloque "Capacidad del tanque" en el editor de crédito.
   Permisos (la seguridad real está en Supabase: migraciones 44, 45 y 58):
     Correo y teléfono → todos los ven; solo administrador y gerente del llenadero los guardan o cambian.
     Crédito → todos ven; solo administrador y gerente del llenadero registran o editan.
     Contado → todos ven, crean y editan; solo administrador y gerente desactivan o reactivan.
   Registrar capacidad nunca bloquea un despacho ni cambia la lectura del medidor. */
(() => {
  'use strict';
  const C = window.LlenCapacidad;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));

  let ctx = null;                 // lo pasa app.js: { sb, S, jefe, avisar, preguntar, recargar, cargarClientes, abrirVehiculo }
  const ui = { cuenta: 'credito', inactivas: false, soloAbierto: false };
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
  const IC_LAPIZ = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>';

  /* ---------- Correos ---------- */
  const CORREO = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
  const esParticular = (e) => ['', 'particular'].includes(ctx.normCliente(e));
  const clienteDe = (empresa) => { const n = ctx.normCliente(empresa); return S().clientes.find((c) => c.norm === n) || null; };
  // Las empresas que ya existen: las guardadas, las de precio propio, las de las placas y las de ventas a crédito
  const nombresEmpresas = () => { const s = S(); return window.LlenEmpresaCampo.unicas([...s.clientes.map((c) => c.nombre), ...Object.values(s.precios).map((x) => x?.nombre),
    ...s.plates.map((p) => p.empresa), ...(jefe() ? window.LlenEmpresas.nombres() : []), ...s.disp.filter((d) => d.modo === 'Crédito').map((d) => d.emp)]); };
  // Para "Nuevo cliente": solo las de crédito, con el mismo nombre_norm de Supabase (mayúsculas y espacios no cuentan)
  const empresasCredito = () => {
    const s = S(), m = new Map();
    [...s.clientes.map((c) => c.nombre), ...window.LlenEmpresas.nombres(), ...s.plates.filter((p) => p.modo === 'credito').map((p) => p.empresa),
      ...Object.values(s.precios).map((x) => x?.nombre), ...s.disp.filter((d) => d.modo === 'Crédito').map((d) => d.emp)]
      .forEach((x) => { const n = ctx.normCliente(x); if (!esParticular(x) && !m.has(n)) m.set(n, String(x).replace(/\s+/g, ' ').trim()); });
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  };
  const correoEmpresa = (empresa) => (esParticular(empresa) ? '' : clienteDe(empresa)?.correo || '');
  const telefonoEmpresa = (empresa) => (esParticular(empresa) ? '' : clienteDe(empresa)?.telefono || '');

  /* =========================================================
     Pestaña Clientes (lista)
     ========================================================= */
  let intento = 0;
  // Trae correos y placas de contado la primera vez; si no hay señal, no insiste en cada repintada
  const pedirClientes = (alLlegar) => {
    if (S().clientesListo || Date.now() - intento < 15000) return;
    intento = Date.now();
    ctx.cargarClientes().then((ok) => { if (ok) alLlegar(); });
  };
  // Placas a crédito sin medidas: los m³ que casi siempre cargan, según el historial (migración 67). Si falta, no pasa nada.
  let usuales = null, intentoU = 0;
  const usualDe = (placa) => (usuales && usuales.get(C.normPlaca(placa))) || null;
  const pedirUsuales = (alLlegar) => {
    if (usuales || Date.now() - intentoU < 60000 || !navigator.onLine) return;
    intentoU = Date.now();
    ctx.sb().rpc('llen_recomendados').then(({ data, error }) => {
      if (error) return;
      usuales = new Map((data || []).map((x) => [x.placa, x]));
      if (usuales.size) alLlegar();
    }, () => {});
  };
  const usualTexto = (u) => `según el historial: ${u.veces} de ${u.viajes} viajes`;
  const vacio = (titulo, texto) => `<div class="cap-vacio">${IC_TANQUE}<b>${titulo}</b><span>${texto}</span></div>`;

  // Piezas de una fila: en el computador son columnas; en el celular se apilan
  const celdaCorreo = (correo, tel = '') => `<td class="cli-correo">${!S().clientesListo ? '<span class="cli-no">…</span>' : correo ? `<span title="${esc(correo)}">${esc(correo)}</span>` : '<span class="cli-no">Sin correo</span>'}${tel ? `<span class="cli-tel">${esc(tel)}</span>` : ''}</td>`;
  const celdaCap = (cap, falta = true, u = null) => {
    if (!cap && u) return `<td class="cli-cap"><span class="cli-cap__v" title="Recomendado ${usualTexto(u)}. Sin medidas del tanque"><b>${C.fmtM3(u.m3)}</b><span class="cap-badge cap-badge--aj">Según historial</span></span></td>`;
    if (!cap) return `<td class="cli-cap">${falta ? '<span class="cli-no">Sin calcular</span>' : ''}</td>`;
    const r = C.comparar(cap.calc, cap.rec);
    return `<td class="cli-cap"><span class="cli-cap__v" title="Calculado ${C.fmtM3(cap.calc)} · ${medidas(cap)}"><b>${C.fmtM3(cap.rec)}</b>${r.estado === 'ajustado' ? '<span class="cap-badge cap-badge--aj">Ajustado</span>' : r.estado === 'supera' ? '<span class="cap-badge cap-badge--sup">Supera el calculado</span>' : ''}</span></td>`;
  };
  const tabla = (titulos, filas) => `<table class="cli-tabla"><thead><tr>${titulos.map((t) => `<th scope="col">${t}</th>`).join('')}</tr></thead><tbody>${filas}</tbody></table>`;
  const boton = (dato, valor, texto, quien, icono = '') => `<button type="button" class="cli-btn" data-${dato}="${esc(valor)}" aria-label="${texto} ${esc(quien)}">${icono}<span>${texto}</span></button>`;

  const filaCredito = (p, m3) => `<tr>
      <td class="cli-placa">${chapa(p.placa)}</td>
      <td class="cli-nom"><b>${esc(p.empresa)}</b>${m3 || p.pend ? `<small>${m3 ? `${m3} m³ este mes` : ''}${p.pend ? ' <span class="pendiente">por subir</span>' : ''}</small>` : ''}</td>
      ${celdaCorreo(correoEmpresa(p.empresa), telefonoEmpresa(p.empresa))}${celdaCap(lista() ? p.cap : null, lista(), usualDe(p.placa))}
      ${jefe() ? `<td class="cli-acc">${boton('editar-credito', p.placa, 'Editar', p.placa, IC_LAPIZ)}</td>` : ''}</tr>`;
  const filaSinPlaca = (c) => `<tr>
      <td class="cli-placa"><span class="cli-sinplaca">Sin placa</span></td><td class="cli-nom"><b>${esc(c.nombre)}</b></td>${celdaCorreo(c.correo, c.telefono)}${celdaCap(null, false)}
      ${jefe() ? `<td class="cli-acc">${boton('editar-contacto', c.nombre, 'Editar', c.nombre, IC_LAPIZ)}</td>` : ''}</tr>`;
  const filaContado = (x) => `<tr${x.activo ? '' : ' class="cli-off"'}>
      <td class="cli-placa">${chapa(x.display || x.norm)}</td>
      <td class="cli-nom">${x.nota ? `<b>${esc(x.nota)}</b>` : '<span class="cli-no">Sin nota</span>'}${x.activo ? '' : '<small>Desactivada</small>'}</td>
      ${celdaCorreo(x.correo)}${celdaCap(x.cap)}
      <td class="cli-acc">${x.activo ? boton('editar-contado', x.id, 'Editar', x.display, IC_LAPIZ) + boton('cap-contado', x.id, 'Calcular capacidad', x.display) : jefe() ? boton('cap-reactivar', x.id, 'Reactivar', x.display) : ''}</td></tr>`;

  const pintarVista = () => {
    if (!ctx) return;
    pedirClientes(() => { if (ctx.visible()) pintarVista(); });
    pedirUsuales(() => { if (ctx.visible()) pintarVista(); });
    const s = S(), qt = $('#p-buscar').value.trim().toLowerCase(), q = C.normPlaca(qt);
    const credito = ui.cuenta === 'credito', cont = $('#placas');
    const tiene = (norm, ...textos) => !qt || (q && norm.includes(q)) || textos.some((t) => String(t || '').toLowerCase().includes(qt));
    const tieneTel = (tel) => window.LlenEmpresaCampo.tieneTelefono(tel, qt);
    const empresas = ui.cuenta === 'empresas', detalle = empresas && window.LlenEmpresas.enDetalle();
    $('#p-buscar').placeholder = credito || empresas ? 'Buscar empresa, placa, correo o teléfono' : 'Buscar placa, nota o correo';
    $('#p-buscar').closest('.buscar').hidden = detalle; $('#p-emp-filtro').hidden = !empresas || detalle;
    document.querySelectorAll('[data-cuenta]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cuenta === ui.cuenta)));
    if ($('#p-precios')) $('#p-precios').hidden = detalle;
    $('#p-contado-acc').hidden = credito || empresas;
    if (empresas) return window.LlenEmpresas.pintar(cont, qt, q);

    if (credito) {
      const todas = s.plates.filter((p) => p.modo === 'credito');
      const usadas = new Set(s.plates.map((p) => ctx.normCliente(p.empresa)));
      const sueltos = s.clientes.filter((c) => !usadas.has(c.norm)); // creadas, pero todavía sin placa
      const ls = todas.filter((p) => tiene(C.normPlaca(p.placa), p.empresa, correoEmpresa(p.empresa)) || tieneTel(telefonoEmpresa(p.empresa)));
      const ss = sueltos.filter((c) => tiene('', c.nombre, c.correo) || tieneTel(c.telefono));
      const m3Mes = {};
      if (jefe()) { const mes = mesActual(); s.disp.forEach((d) => { if (String(d.fecha).startsWith(mes)) m3Mes[d.placa] = (m3Mes[d.placa] || 0) + d.m3; }); }
      let h = '';
      if (s.clientesListo && !s.clientesOk && jefe()) h += '<div class="alerta">Para guardar correos falta ejecutar supabase/45-llenadero-clientes-correo.sql en Supabase y recargar.</div>';
      if (!lista() && jefe()) h += '<div class="alerta">Para calcular capacidades falta ejecutar supabase/44-llenadero-capacidad-tanques.sql en Supabase y recargar.</div>';
      if (ls.length || ss.length) h += tabla(['Placa', 'Empresa', 'Correo y teléfono', 'Capacidad', ...(jefe() ? ['Acciones'] : [])], ls.map((p) => filaCredito(p, m3Mes[p.placa])).join('') + ss.map(filaSinPlaca).join(''));
      else h += `<p class="vacio">${todas.length || sueltos.length ? 'Ningún cliente coincide.' : 'Aún no hay clientes a crédito.'}</p>`;
      cont.innerHTML = h;
      return;
    }

    // Contado
    if (!s.clientesListo) {
      cont.innerHTML = `<p class="vacio">${navigator.onLine ? 'Cargando placas de contado…' : 'Para ver las placas de contado necesita conexión.'}</p>`;
      return;
    }
    if (!s.contadoOk) {
      cont.innerHTML = vacio('Falta activar la capacidad de tanques', jefe() ? 'Ejecute supabase/44-llenadero-capacidad-tanques.sql en Supabase y recargue.' : 'Avísele al administrador.');
      return;
    }
    const activas = s.contado.filter((x) => x.activo), inactivas = s.contado.filter((x) => !x.activo);
    const ls = (ui.inactivas && jefe() ? inactivas : activas).filter((x) => tiene(x.norm, x.nota, x.correo));
    let h = '';
    if (!s.contado.length) h = vacio('Aún no hay placas de contado', 'Registre la capacidad del tanque de los carros que pagan de contado para tener el valor a la mano al despachar.');
    else if (!ls.length) h = `<p class="vacio">${qt ? 'Ninguna placa coincide.' : 'No hay placas en esta lista.'}</p>`;
    else h = tabla(['Placa', 'Nota corta', 'Correo electrónico', 'Capacidad', 'Acciones'], ls.map(filaContado).join(''));
    if (jefe() && inactivas.length) {
      h += `<button type="button" class="enlace cap-inactivas" data-ver-inactivas>${ui.inactivas ? '← Volver a las activas' : `Ver desactivadas (${inactivas.length})`}</button>`;
    }
    // Autorizadas de "solo contado" de la lista de vehículos (se editan como antes; su capacidad va arriba)
    const solo = s.plates.filter((p) => p.modo === 'contado' && (tiene(C.normPlaca(p.placa), p.empresa) || tieneTel(telefonoEmpresa(p.empresa))));
    if (solo.length) {
      // Si el dueño también es una empresa a crédito, desde aquí se puede editar su correo y su teléfono
      const aCredito = jefe() ? new Set(empresasCredito().map(ctx.normCliente)) : new Set();
      h += `<details class="cap-solo"${ui.soloAbierto ? ' open' : ''}><summary>Vehículos autorizados de solo contado <small>${solo.length}</small></summary>
        <div class="lista">${solo.map((p) => `<div class="cap-solo__c"><button type="button" class="fila cap-solo__f" data-vehiculo="${esc(p.placa)}"><span class="chapa">${esc(p.placa)}</span><div class="fila__d"><b>${esc(p.empresa)}</b><small>Datos del vehículo</small></div></button>${
          aCredito.has(ctx.normCliente(p.empresa)) ? boton('editar-contacto', p.empresa, 'Editar empresa', p.empresa, IC_LAPIZ) : ''}</div>`).join('')}</div></details>`;
    }
    cont.innerHTML = h;
  };

  // Al entrar a la pestaña: la deuda se consulta solo aquí, nunca en la lectura de cada 20 s
  const alAbrir = () => { if (ui.cuenta === 'empresas') window.LlenEmpresas.refrescar(); };
  const editarContacto = (empresa) => { if (jefe()) abrirCliente({ tipo: 'empresa', empresa, correo: correoEmpresa(empresa), telefono: telefonoEmpresa(empresa) }); };
  const mesActual = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 7);

  /* =========================================================
     Modal Editar empresa: correo y teléfono (solo jefe); en una placa de contado, correo y nota corta
     ========================================================= */
  let E = null; // abierto: { tipo: 'credito' | 'empresa' | 'contado', placa, id, empresa, correo, telefono, nota }
  const dlgCli = () => $('#dlg-cli'), formCli = () => $('#form-cli');
  const decirCli = (t) => { $('.estado', formCli()).textContent = t || ''; };
  const abrirCliente = (o) => {
    E = { correo: '', telefono: '', nota: '', empresa: '', ...o };
    const contado = E.tipo === 'contado', particular = E.tipo === 'credito' && esParticular(E.empresa);
    const puedeCorreo = jefe() && !particular && (contado ? S().contadoOk : S().clientesOk === true);
    $('#cl-t').textContent = contado ? 'Placa de contado' : E.empresa;
    $('#cl-placa').innerHTML = E.placa ? chapa(E.placa) : '';
    $('#cl-nota-c').hidden = !contado; $('#cl-nota').value = E.nota;
    $('#cl-correo-c').hidden = !puedeCorreo; $('#cl-correo').value = E.correo; $('#cl-correo').removeAttribute('aria-invalid');
    $('#cl-tel-c').hidden = !puedeCorreo || contado; $('#cl-tel').value = E.telefono; $('#cl-tel').removeAttribute('aria-invalid');
    $('#cl-aclara').textContent = contado ? 'Este correo es solo de esta placa.' : `Aplican a todas las placas de ${E.empresa}`;
    (contado ? $('#cl-correo-c') : $('#cl-tel-c')).append($('#cl-aclara'));
    const aviso = $('#cl-aviso');
    aviso.textContent = particular ? 'Para guardar correo y teléfono, primero escriba el nombre de la empresa en "Datos del vehículo".'
      : !jefe() || contado || puedeCorreo ? '' : S().clientesOk === false ? 'Para guardar correos falta ejecutar supabase/45-llenadero-clientes-correo.sql en Supabase.'
      : 'Todavía no se han cargado los correos. Revise la conexión y vuelva a abrir.';
    aviso.hidden = !aviso.textContent;
    const p = E.tipo === 'credito' && S().plates.find((x) => x.placa === E.placa), x = contado && S().contado.find((r) => r.id === E.id);
    const cap = p ? p.cap : x ? x.cap : null;
    $('#cl-cap').hidden = !((p && lista()) || x);
    $('#cl-cap-v').textContent = cap ? `${C.fmtM3(cap.rec)} recomendado` : 'Sin calcular';
    $('#cl-cap-b').textContent = cap ? 'Editar capacidad' : 'Calcular capacidad';
    $('#cl-vehiculo').hidden = !p;
    $('#cl-guardar').hidden = !puedeCorreo && !contado;
    decirCli('');
    dlgCli().showModal();
    (puedeCorreo ? $('#cl-correo') : contado ? $('#cl-nota') : $('#cl-cerrar')).focus();
  };
  const editarCredito = (placa) => { const p = S().plates.find((x) => x.placa === placa); if (p && jefe()) abrirCliente({ tipo: 'credito', placa, empresa: p.empresa, correo: correoEmpresa(p.empresa), telefono: telefonoEmpresa(p.empresa) }); };
  const editarContado = (id) => { const x = S().contado.find((r) => r.id === id); if (x) abrirCliente({ tipo: 'contado', id, placa: x.display || x.norm, nota: x.nota, correo: x.correo }); };

  const guardarCliente = async (ev) => {
    ev.preventDefault();
    const b = $('#cl-guardar'), o = E;
    if (!o || b.hidden || b.getAttribute('aria-busy')) return;
    const sb = ctx.sb(), conCorreo = !$('#cl-correo-c').hidden, correo = conCorreo ? $('#cl-correo').value.trim() : o.correo;
    const conTel = !$('#cl-tel-c').hidden, telefono = conTel ? $('#cl-tel').value.replace(/\s+/g, ' ').trim() : o.telefono;
    const empresa = clienteDe(o.empresa)?.nombre || o.empresa.replace(/\s+/g, ' ').trim();
    if (conCorreo && correo && !CORREO.test(correo)) {
      $('#cl-correo').setAttribute('aria-invalid', 'true'); decirCli('Escriba un solo correo completo, ej. pagos@empresa.com'); return $('#cl-correo').focus();
    }
    if (conTel && telefono && telefono !== o.telefono && !window.LlenEmpresaCampo.telefonoOk(telefono)) {
      $('#cl-tel').setAttribute('aria-invalid', 'true'); decirCli('Escriba un solo teléfono completo, ej. 300 123 4567 o +57 605 123 4567'); return $('#cl-tel').focus();
    }
    if (!navigator.onLine) return decirCli('Para guardar necesita conexión.');
    ocupado(b, true); decirCli('');
    try {
      let r = null;
      if (o.tipo === 'contado') {
        const cambios = { nota_corta: $('#cl-nota').value.trim() || null };
        if (conCorreo && correo !== o.correo) cambios.correo = correo || null; // el operador nunca manda este campo
        r = await sb.from('llenadero_placas_contado').update(cambios).eq('id', o.id).select('id');
      } else {
        // Solo se manda lo que cambió. Quitarlos deja la empresa en la lista, sin ese dato
        const cambios = { ...(correo !== o.correo ? { correo: correo || null } : {}), ...(telefono !== o.telefono ? { telefono: telefono || null } : {}) };
        if (Object.keys(cambios).length) r = await sb.from('llen_clientes').upsert({ nombre: empresa, activo: true, ...cambios }, { onConflict: 'nombre_norm' }).select('id');
      }
      if (r?.error) throw r.error;
      if (r && !r.data?.length) throw { code: '42501' };
      if (E === o) dlgCli().close();
      if (!r) return;
      ctx.avisar(o.tipo === 'contado' ? `${o.placa} actualizada.` : `Datos de ${empresa} guardados.`, 'ok');
      if (await ctx.cargarClientes(true)) { pintarVista(); window.LlenNuevo.alActualizar(); }
    } catch (e) {
      console.warn('[Llenadero] cliente:', e);
      decirCli(e?.code === '23502' ? 'Para dejar una empresa sin correo falta ejecutar supabase/57-llenadero-empresa-sin-correo.sql.'
        : e?.code === '23514' ? 'Revise el correo y el teléfono: alguno no tiene un formato válido.' : mensajeError(e, o.tipo === 'contado' ? '45-llenadero-clientes-correo.sql' : '58-llenadero-telefono-clientes.sql'));
    } finally { ocupado(b, false); }
  };

  /* =========================================================
     Tarjeta en el despacho (informativa, nunca obliga)
     ========================================================= */
  const tarjetaDespacho = (placaTexto, pCredito) => {
    if (!ctx) return '';
    const norm = C.normPlaca(placaTexto);
    if (norm.length < 5) return '';
    // Contado: la lista se pide una sola vez, al escribir la primera placa que no es de crédito
    if (!creditoDe(norm) && !S().clientesListo) { pedirClientes(() => $('#placa').dispatchEvent(new Event('clientes-listos'))); return ''; }
    if (!lista()) return '';
    const info = (cap, boton) => {
      const cmp = C.comparar(cap.calc, cap.rec);
      return `<div class="cap-info">${IC_TANQUE}<div class="cap-info__d"><b>Recomendado: ${C.fmtM3(cap.rec)} (${C.fmtLitros(cap.rec)})</b>
        <small>${cmp.estado === 'coincide' ? 'Tanque cilíndrico · coincide con el cálculo' : `Calculado: ${C.fmtM3(cap.calc)}`}</small></div>${boton}</div>`;
    };
    if (pCredito && pCredito.modo === 'credito') {
      if (pCredito.cap) return info(pCredito.cap, jefe() ? `<button type="button" class="enlace" data-cap-credito="${esc(pCredito.placa)}">Editar capacidad</button>` : '');
      pedirUsuales(() => $('#placa').dispatchEvent(new Event('clientes-listos')));
      const u = usualDe(pCredito.placa), reg = jefe() ? `<button type="button" class="enlace cap-reg" data-cap-credito="${esc(pCredito.placa)}">+ Registrar capacidad del tanque</button>` : '';
      return (u ? `<div class="cap-info">${IC_TANQUE}<div class="cap-info__d"><b>Recomendado: ${C.fmtM3(u.m3)} (${C.fmtLitros(u.m3)})</b><small>${usualTexto(u)[0].toUpperCase()}${usualTexto(u).slice(1)}</small></div></div>` : '') + reg;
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
      : `<div class="cap-ed__s">${usualDe(p.placa) ? `Recomendado ${C.fmtM3(usualDe(p.placa).m3)}, ${usualTexto(usualDe(p.placa))}` : 'Sin registrar'}</div>`}</div>`;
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

  const mensajeError = (e, sql = '44-llenadero-capacidad-tanques.sql') => {
    const m = `${e?.message || ''} ${e?.hint || ''}`;
    if (/SOLO_JEFE_CAPACIDAD/.test(m)) return 'Solo el administrador o el gerente del llenadero registran la capacidad de las placas a crédito.';
    if (/SOLO_JEFE_CORREO/.test(m)) return 'Solo el administrador o el gerente del llenadero guardan correos.';
    if (/SOLO_JEFE_DESACTIVAR/.test(m)) return 'Solo el administrador o el gerente del llenadero desactivan o reactivan placas.';
    if (/PLACA_INACTIVA/.test(m)) return 'Esa placa está desactivada. Un gerente puede reactivarla.';
    if (/PLACA_DE_CREDITO/.test(m)) return 'Esa placa es de crédito: su capacidad se registra en Clientes → Placas (Crédito).';
    if (/CAPACIDAD_SOLO_CREDITO/.test(m)) return 'Esa placa ya no está a crédito. Registre su capacidad en Contado.';
    if (e?.code === '23505') return 'Esa placa ya tiene capacidad registrada en Contado (puede estar desactivada).';
    if (e?.code === '42P01' || e?.code === '42703' || e?.code === 'PGRST204' || e?.code === 'PGRST205') return `Falta instalar ${sql} en Supabase.`;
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
          if (creditoDe(norm)) { estado('Esa placa es de crédito: su capacidad se registra en Clientes → Placas (Crédito).'); return; }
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
      const credito = M.tipo === 'credito';
      dlg().close();
      ctx.avisar(`Capacidad de ${placa} guardada: ${C.fmtM3(datos.capacidad_recomendada_m3)}.`, 'ok');
      await ctx.recargar(credito);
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
    await ctx.recargar(false);
  };

  /* ---------- Eventos ---------- */
  const iniciar = (c) => {
    ctx = c;
    const d = dlg(), f = form();
    if (jefe()) { ui.cuenta = 'empresas'; $('[data-cuenta=empresas]').hidden = false; }
    else { $('[data-cuenta=empresas]').remove(); $('#p-emp-filtro').replaceChildren(); $('#p-cuenta').classList.remove('seg--tres'); }
    $('#p-cuenta').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cuenta]'); if (!b) return;
      ui.cuenta = b.dataset.cuenta; ui.inactivas = false;
      if (ui.cuenta === 'empresas') window.LlenEmpresas.verLista();
      alAbrir(); pintarVista();
    });
    $('#p-buscar').addEventListener('input', pintarVista);
    $('#placas').addEventListener('toggle', (e) => { if (e.target.matches('.cap-solo')) ui.soloAbierto = e.target.open; }, true); // sigue abierta al repintar
    if (jefe()) $('#p-contado-acc .btn').classList.replace('btn--rojo', 'btn--claro'); // el botón principal es "+ Nuevo cliente"
    formCli().addEventListener('submit', guardarCliente);
    dlgCli().addEventListener('click', (e) => { if (e.target === dlgCli() || e.target.closest('[data-cerrar]')) dlgCli().close(); });
    dlgCli().addEventListener('close', () => { E = null; });
    $('#cl-cap-b').addEventListener('click', () => { const x = E; dlgCli().close(); if (x.tipo === 'contado') abrirContado(x.id); else abrirCredito(x.placa); });
    $('#cl-vehiculo').addEventListener('click', () => { const x = E; dlgCli().close(); ctx.abrirVehiculo(x.placa); });
    $('#placas').addEventListener('click', (e) => {
      const ec = e.target.closest('[data-editar-credito]'); if (ec) return editarCredito(ec.dataset.editarCredito);
      const ee = e.target.closest('[data-editar-contacto]'); if (ee) return editarContacto(ee.dataset.editarContacto);
      const eo = e.target.closest('[data-editar-contado]'); if (eo) return editarContado(eo.dataset.editarContado);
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

  // Al guardar un cliente nuevo: lo que se acaba de crear queda a la vista, en la sub-pestaña donde estaba
  const alCrear = (modo, empresaNueva) => {
    $('#p-buscar').value = '';
    if (modo === 'contado') { ui.soloAbierto = true; ui.inactivas = false; }
    if (empresaNueva) window.LlenEmpresas.verTodas();
    alAbrir(); pintarVista();
  };

  window.LlenPlacas = { iniciar, pintarVista, alAbrir, alCrear, cuenta: () => ui.cuenta, editarContacto, nombresEmpresas, empresasCredito, correoEmpresa, telefonoEmpresa, esParticular, CORREO, tarjetaDespacho, bloqueEditor, alActualizar };
})();
