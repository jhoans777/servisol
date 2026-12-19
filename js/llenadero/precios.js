/* Servisol Group · Llenadero: cuánto se cobra por m³ y las ventanas para cambiarlo (Clientes; solo administrador y gerente).
   Regla de cobro (una sola, la usan la pantalla y lo que se guarda en llen_despachos.valor):
   - Crédito: el precio de la empresa (llen_config, clave 'precios'). Si la empresa no tiene, $ 8.000 por m³.
   - Contado: las tarifas por m³ (llen_config, clave 'tarifas'), según la cantidad.
   La tarifa guardada en cada placa (llen_placas.tarifa_m3) ya no cobra nada: solo sirve para avisar qué empresas venían con otro precio.
   Permisos: la seguridad real está en Supabase (llen_config solo la cambia administrador o gerente del llenadero). */
(function (global) {
  'use strict';
  const M = global.SCMeter;
  const SIN_PRECIO = 8000;

  /* El precio guardado de una empresa, o null. Los guardados antes pueden tener otra clave: se busca por el nombre */
  const deEmpresa = (precios, empresa) => {
    const n = M.normEmpresa(empresa); if (!n) return null;
    const x = precios?.[n] || Object.entries(precios || {}).find(([k, v]) => M.normEmpresa(v?.nombre || k) === n)?.[1];
    return Number(x?.precio) || null;
  };
  const porM3 = (precios, empresa) => deEmpresa(precios, empresa) || SIN_PRECIO;
  const valor = (m3, { modo, empresa, precios }) => (modo === 'Crédito' ? m3 * porM3(precios, empresa) : M.tarifa(m3));
  /* La lista con el precio cambiado (null lo quita), sin dejar dos entradas de la misma empresa */
  const conPrecio = (precios, empresa, precio) => {
    const n = M.normEmpresa(empresa), r = Object.fromEntries(Object.entries(precios || {}).filter(([k, v]) => M.normEmpresa(v?.nombre || k) !== n));
    if (precio) r[n] = { nombre: empresa, precio };
    return r;
  };

  /* ---------- Ventanas ---------- */
  const iniciar = (ctx) => { // { sb, S, avisar, guardado(clave, valor) }
    const { $, esc, soloNum, ponerEstado } = global.Zona;
    const plata = (n) => '$ ' + M.num(n), S = () => ctx.S();
    const ocupado = (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
    const dLista = $('#dlg-precios'), dUno = $('#dlg-precio'), fUno = $('#form-precio'), dTar = $('#dlg-tarifas'), fTar = $('#form-tarifas');
    let emp = '';

    // Empresas a crédito (por sus placas) más las que ya tengan precio guardado
    const empresas = () => {
      const m = new Map();
      S().plates.filter((p) => p.modo === 'credito').forEach((p) => {
        const n = M.normEmpresa(p.empresa), x = m.get(n) || { nombre: p.empresa, placas: 0, viejas: new Set() };
        x.placas++; x.viejas.add(p.tarifaM3); m.set(n, x);
      });
      Object.entries(S().precios).forEach(([k, v]) => { const n = M.normEmpresa(v?.nombre || k); if (!m.has(n)) m.set(n, { nombre: v?.nombre || k, placas: 0, viejas: new Set() }); });
      return [...m.values()].map((x) => ({ ...x, precio: deEmpresa(S().precios, x.nombre) }))
        .map((x) => ({ ...x, antes: x.precio ? [] : [...x.viejas].filter((t) => t !== SIN_PRECIO) })).sort((a, b) => a.nombre.localeCompare(b.nombre));
    };
    const pintarLista = () => {
      const q = M.normEmpresa($('#pl-buscar').value), todas = empresas(), ls = todas.filter((x) => M.normEmpresa(x.nombre).includes(q)), ojo = todas.filter((x) => x.antes.length).length;
      $('#pl-aviso').hidden = !ojo;
      $('#pl-aviso').textContent = ojo === 1 ? 'Hay 1 empresa sin precio guardado cuyas placas tenían otra tarifa. Revísela.' : `Hay ${ojo} empresas sin precio guardado cuyas placas tenían otra tarifa. Revíselas.`;
      $('#pl-lista').innerHTML = ls.map((x) => `<div class="fila"><div class="fila__d"><b>${esc(x.nombre)}</b><small>${x.placas === 1 ? '1 placa' : `${x.placas} placas`} a crédito${x.antes.length ? ` · <span class="pendiente">antes ${x.antes.map(plata).join(' y ')}</span>` : ''}</small></div>
        <div class="fila__v"><b>${plata(x.precio || SIN_PRECIO)}</b><small>${x.precio ? 'precio propio' : 'sin precio propio'}</small></div>
        <div class="fila__acc"><button type="button" data-precio="${esc(x.nombre)}" aria-label="Cambiar el precio de ${esc(x.nombre)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg></button></div></div>`).join('')
        || `<p class="vacio">${todas.length ? 'Ninguna empresa coincide.' : 'Aún no hay empresas a crédito.'}</p>`;
    };
    const nota = () => {
      const v = Number(soloNum($('#pe-precio').value));
      $('#pe-nota').textContent = v ? `Ejemplo: 18 m³ = ${plata(18 * v)}. No cambia las ventas ya guardadas.` : `Vacío: se cobra ${plata(SIN_PRECIO)} por m³.`;
    };
    const abrirUno = (e) => {
      emp = e; const p = deEmpresa(S().precios, e);
      $('#pe-t').textContent = `Precio para ${e}`; $('#pe-precio').value = p ? M.num(p) : '';
      ponerEstado(fUno, ''); nota(); dUno.showModal(); $('#pe-precio').select();
    };
    const abrirTarifas = () => {
      const t = S().tarifas;
      $('#ta-menor').value = t.tarifaMenor; $('#ta-mayor').value = t.tarifaMayor; $('#ta-umbral').value = t.umbralM3;
      etiquetas(); ponerEstado(fTar, ''); dTar.showModal(); $('#ta-menor').select();
    };
    const etiquetas = () => {
      const u = soloNum($('#ta-umbral').value) || '…';
      $('[for=ta-menor]').textContent = `Menos de ${u} m³ (por m³)`; $('[for=ta-mayor]').textContent = `Desde ${u} m³ (por m³)`;
    };
    const guardar = async (f, hacer, malo) => {
      const b = $('button[type=submit]', f); if (b.getAttribute('aria-busy')) return;
      if (!navigator.onLine) return ponerEstado(f, 'Para guardar necesita conexión.');
      ocupado(b, true); ponerEstado(f, '');
      try { await hacer(); } catch (e) { console.warn('[Llenadero] precios:', e); ponerEstado(f, malo); } finally { ocupado(b, false); }
    };
    const subir = async (clave, valor) => {
      const { error } = await ctx.sb().from('llen_config').upsert({ clave, valor, actualizado_en: new Date().toISOString() });
      if (error) throw error;
      ctx.guardado(clave, valor);
    };

    fUno.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Number(soloNum($('#pe-precio').value)) || null, cual = emp;
      guardar(fUno, async () => {
        // Se lee antes de guardar, por si otro jefe acaba de cambiar el de otra empresa
        const { data, error } = await ctx.sb().from('llen_config').select('valor').eq('clave', 'precios').maybeSingle();
        if (error) throw error;
        await subir('precios', conPrecio(data?.valor, cual, v));
        dUno.close(); if (dLista.open) pintarLista();
        ctx.avisar(v ? `${cual} paga ${plata(v)} por m³.` : `${cual} queda sin precio propio: ${plata(SIN_PRECIO)} por m³.`, 'ok');
      }, 'No se pudo guardar el precio. Intente de nuevo.');
    });
    fTar.addEventListener('submit', (e) => {
      e.preventDefault();
      const [menor, mayor, umbral] = ['#ta-menor', '#ta-mayor', '#ta-umbral'].map((s) => Number(soloNum($(s).value)));
      if (!menor || !mayor || !umbral) return ponerEstado(fTar, 'Complete las tres casillas con números.');
      guardar(fTar, async () => {
        await subir('tarifas', { umbralM3: umbral, tarifaMenor: menor, tarifaMayor: mayor });
        dTar.close(); ctx.avisar('Tarifas guardadas.', 'ok');
      }, 'No se pudieron guardar las tarifas. Intente de nuevo.');
    });
    $('#pe-precio').addEventListener('input', (e) => { const v = soloNum(e.target.value).replace(/^0+/, '').slice(0, 7); e.target.value = v ? M.num(v) : ''; nota(); });
    fTar.addEventListener('input', (e) => { e.target.value = soloNum(e.target.value); etiquetas(); });
    $('#pl-buscar').addEventListener('input', pintarLista);
    [dLista, dUno, dTar].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-cerrar]')) d.close(); }));
    $('#p-precios').addEventListener('click', (e) => {
      if (e.target.closest('[data-ver-precios]')) { $('#pl-buscar').value = ''; pintarLista(); dLista.showModal(); }
      if (e.target.closest('[data-ver-tarifas]')) abrirTarifas();
    });
    // El lápiz de la lista y "Cambiar precio" del despacho abren la misma ventana
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-precio]'); if (b) abrirUno(b.dataset.precio); });
  };

  const api = { SIN_PRECIO, deEmpresa, porM3, valor, conPrecio, iniciar };
  global.LlenPrecios = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
