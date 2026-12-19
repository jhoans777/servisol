/* Servisol Group · Llenadero · Clientes → "+ Nuevo cliente" (una sola ventana para Empresas, Placas (Crédito) y Contado).
   - Solo administrador y gerente: app.js no la inicia para el operador, y Supabase rechaza crear empresas o precios (RLS y 58).
   - Crédito con empresa que ya existe, y Contado: guardan la placa como siempre (cola de app.js; sirve sin señal).
   - Crédito con "+ Nueva empresa": el servidor crea empresa, precio opcional y placa en un solo paso (web.llen_nuevo_cliente). */
window.LlenNuevo = (() => {
  'use strict';
  const { $, $$, esc, soloNum, ocupado, rpc, errores } = window.Zona;
  const P = window.LlenPlacas, E = window.LlenEmpresaCampo, C = window.LlenCapacidad, M = window.SCMeter, Precios = window.LlenPrecios;
  const plata = (n) => `$${M.num(n)}`;
  const NUEVA = '+', clave = (nombre) => 'e:' + nombre; // valor de cada opción de la lista
  const mensaje = errores({
    SIN_PERMISO: 'Solo el administrador o el gerente del llenadero crean empresas.',
    PLACA_EXISTE: 'Esa placa ya está registrada. Búsquela en la lista para editarla.', PLACA_NO_VALIDA: 'Escriba la placa completa (ej. ABC-123).',
    EMPRESA_EXISTE: 'Esa empresa ya existe. Elíjala de la lista.', EMPRESA_NO_VALIDA: 'Revise el nombre de la empresa.',
    CORREO_NO_VALIDO: 'Revise el correo.', TELEFONO_NO_VALIDO: 'Revise el teléfono.', PRECIO_NO_VALIDO: 'Revise el precio por m³.',
  }, { etiqueta: 'Llenadero', instalar: 'Falta ejecutar supabase/58-llenadero-telefono-clientes.sql en Supabase y recargar.',
    sinRed: 'No llegó la confirmación del servidor. Revise si la empresa ya aparece antes de guardar otra vez.' });

  const dlg = $('#dlg-nuevo'), f = $('#form-nuevo'), campo = (k) => $('#nc-' + k);
  let ctx = null;      // lo pasa app.js: { sb, S, avisar, cargarClientes, guardarPlaca, recargar }
  let modo = 'credito', cargando = false;
  const decir = (t) => { $('.estado', f).textContent = t || ''; };
  const falla = (k, t) => { campo(k).setAttribute('aria-invalid', 'true'); decir(t); campo(k).focus(); };
  const elegida = () => { const v = campo('empresa').value; return v.startsWith('e:') ? v.slice(2) : ''; };
  const nombre = () => campo('nombre').value.replace(/\s+/g, ' ').trim();

  /* ---------- Placa ---------- */
  const placaDe = (placa) => { const n = C.normPlaca(placa); return ctx.S().plates.find((p) => C.normPlaca(p.placa) === n); };
  const avisoPlaca = () => {
    const placa = campo('placa').value, n = C.normPlaca(placa), el = $('#nc-placa-nota'), ya = n.length >= 5 && placaDe(placa);
    const tanque = n.length >= 5 && ctx.S().contado.find((x) => x.activo && x.norm === n);
    el.className = 'ec-pista' + (ya ? ' ec-pista--mal' : '');
    el.textContent = ya ? `Esa placa ya está registrada ${ya.modo === 'credito' ? 'a crédito' : 'en solo contado'}: ${ya.empresa}. Búsquela en la lista para editarla.`
      : tanque && modo === 'credito' ? 'Esa placa está en Contado con su capacidad. Al guardar queda a crédito.' : '';
    return ya;
  };

  /* ---------- Empresa ---------- */
  const pintarLista = () => {
    const sel = campo('empresa'), antes = sel.value, ls = P.empresasCredito();
    sel.innerHTML = `<option value="" disabled>${cargando ? 'Cargando empresas…' : 'Elija la empresa'}</option><option value="${NUEVA}">+ Nueva empresa</option>`
      + (ls.length ? `<optgroup label="Empresas a crédito">${ls.map((x) => `<option value="${esc(clave(x))}">${esc(x)}</option>`).join('')}</optgroup>` : '');
    sel.value = antes; if (sel.selectedIndex < 0) sel.value = '';
  };
  const pintarEmpresa = () => {
    const e = elegida(), s = ctx.S(), info = $('#nc-info');
    $('#nc-nueva').hidden = campo('empresa').value !== NUEVA; info.hidden = !e;
    if (!e) return;
    const fila = (t, v) => `<div><dt>${t}</dt><dd>${v}</dd></div>`;
    const contacto = (v, que) => (!s.clientesListo ? '<span class="cli-no">Cargando…</span>' : v ? esc(v)
      : `<span class="cli-no">Sin registrar</span><button type="button" class="enlace" data-nc-editar aria-label="Agregar ${que} de ${esc(e)}">Agregar</button>`);
    const propio = Precios.deEmpresa(s.precios, e);
    info.innerHTML = fila('Correo', contacto(P.correoEmpresa(e), 'el correo')) + fila('Teléfono', contacto(P.telefonoEmpresa(e), 'el teléfono'))
      + fila('Precio', `${plata(propio || Precios.SIN_PRECIO)}/m³${propio ? '' : ' <small>sin precio propio</small>'}`);
  };
  // La misma empresa no se crea dos veces; si solo se parece, avisa y deja seguir
  const avisoNombre = () => {
    const t = nombre(), ls = P.empresasCredito(), ya = t ? E.igual(t, ls) : '', se = t && !ya ? E.parecida(t, ls) : '', el = $('#nc-nombre-nota');
    el.className = 'ec-pista' + (ya ? ' ec-pista--mal' : '');
    el.innerHTML = ya || se ? `${ya ? `<b>${esc(ya)}</b> ya existe.` : `Se parece a <b>${esc(se)}</b>. ¿Es la misma?`} <button type="button" class="enlace" data-nc-usar="${esc(ya || se)}">Elegirla de la lista</button>` : '';
    return ya;
  };
  const ponerModo = (m) => {
    modo = m;
    $$('[data-nc-modo]', f).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ncModo === m)));
    $('#nc-credito').hidden = m !== 'credito'; $('#nc-contado').hidden = m !== 'contado';
    avisoPlaca(); decir('');
  };
  // Llegaron datos nuevos (o se editó el contacto desde aquí): no toca lo que la persona ya escribió
  const alActualizar = () => { if (dlg.open) { pintarLista(); pintarEmpresa(); avisoPlaca(); if (nombre()) avisoNombre(); } };

  const abrir = () => {
    f.reset(); $$('[aria-invalid]', f).forEach((x) => x.removeAttribute('aria-invalid'));
    $('#nc-nombre-nota').textContent = '';
    cargando = true; campo('empresa').value = ''; pintarLista(); pintarEmpresa();
    ponerModo(P.cuenta() === 'contado' ? 'contado' : 'credito');
    dlg.showModal(); campo('placa').focus();
    // Correos, teléfonos y la lista completa (también empresas que solo tienen despachos viejos)
    Promise.allSettled([ctx.cargarClientes(), window.LlenEmpresas.asegurar()]).then(() => { cargando = false; alActualizar(); });
  };

  /* ---------- Guardar ---------- */
  const guardar = async (ev) => {
    ev.preventDefault();
    const b = $('[type=submit]', f); if (b.getAttribute('aria-busy')) return;
    decir('');
    const placa = M.normPlate(campo('placa').value);
    if (C.normPlaca(placa).length < 5) return falla('placa', 'Escriba la placa completa (ej. ABC-123).');
    if (avisoPlaca()) return falla('placa', 'Esa placa ya está registrada.');
    const nueva = modo === 'credito' && campo('empresa').value === NUEVA;
    if (modo === 'credito' && !nueva && !elegida()) return falla('empresa', 'Elija la empresa, o "+ Nueva empresa".');

    if (!nueva) {
      const empresa = modo === 'credito' ? elegida() : campo('dueno').value.replace(/\s+/g, ' ').trim() || 'Particular';
      const subida = ctx.guardarPlaca({ placa, empresa, color: '', vol: null, modo, tarifa_m3: Precios.SIN_PRECIO });
      dlg.close();
      ctx.avisar(modo === 'credito' ? `Placa ${placa} registrada a crédito en ${empresa}.` : `Placa ${placa} registrada en solo contado.`, 'ok');
      P.alCrear(modo, false);
      await subida; P.alAbrir(); // ya en el servidor: se cuenta en la lista de Empresas
      return;
    }

    const empresa = nombre(), correo = campo('correo').value.trim(), tel = campo('tel').value.replace(/\s+/g, ' ').trim(), precio = Number(soloNum(campo('precio').value)) || null;
    if (empresa.length < 2 || P.esParticular(empresa)) return falla('nombre', 'Escriba el nombre de la empresa.');
    const ya = avisoNombre(); if (ya) return falla('nombre', `${ya} ya existe. Elíjala de la lista.`);
    if (!P.CORREO.test(correo)) return falla('correo', correo ? 'Escriba un solo correo completo, ej. pagos@empresa.com' : 'Escriba el correo de la empresa.');
    if (!E.telefonoOk(tel)) return falla('tel', tel ? 'Escriba un solo teléfono completo, ej. 300 123 4567 o +57 605 123 4567' : 'Escriba el teléfono de la empresa.');
    if (!navigator.onLine) return decir('Para crear una empresa necesita conexión.');
    ocupado(b, true);
    try {
      await rpc(ctx.sb(), 'llen_nuevo_cliente', { p_placa: placa, p_empresa: empresa, p_correo: correo, p_telefono: tel, p_precio: precio }, 25000);
      dlg.close();
      ctx.avisar(`Empresa ${empresa} creada con la placa ${placa}.`, 'ok');
      await ctx.recargar(); P.alCrear('credito', true);
    } catch (e) {
      decir(mensaje(e));
      // Otra persona pudo crearla mientras tanto, o se perdió solo la respuesta: se vuelve a leer para mostrar lo que hay
      if (/EXISTE|fetch|network|timeout|abort/i.test(String(e?.message))) ctx.recargar().then(alActualizar).catch(() => {});
    } finally { ocupado(b, false); }
  };

  const iniciar = (c) => {
    ctx = c;
    $('#p-nuevo').addEventListener('click', abrir);
    f.addEventListener('submit', guardar);
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || e.target.closest('[data-cerrar]')) return dlg.close();
      const m = e.target.closest('[data-nc-modo]'); if (m) return ponerModo(m.dataset.ncModo);
      if (e.target.closest('[data-nc-editar]')) return P.editarContacto(elegida());
      const u = e.target.closest('[data-nc-usar]');
      if (u) { campo('empresa').value = clave(u.dataset.ncUsar); decir(''); pintarEmpresa(); campo('empresa').focus(); }
    });
    f.addEventListener('input', (e) => {
      e.target.removeAttribute('aria-invalid'); decir('');
      const k = e.target.id;
      if (k === 'nc-placa') { e.target.value = M.normPlate(e.target.value); avisoPlaca(); }
      else if (k === 'nc-empresa') { pintarEmpresa(); if (e.target.value === NUEVA) campo('nombre').focus(); }
      else if (k === 'nc-nombre') avisoNombre();
      else if (k === 'nc-precio') { const v = soloNum(e.target.value).replace(/^0+/, '').slice(0, 7); e.target.value = v ? M.num(v) : ''; }
    });
  };
  return { iniciar, alActualizar };
})();
