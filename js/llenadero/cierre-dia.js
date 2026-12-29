/* Servisol Group · Llenadero: Turno → Cierre del día (supabase/94). Solo administradores y gerentes.
   Suma el efectivo de los turnos de un día y lo que cobraron administradores y gerentes: queda en $ 0 cuando todo está consignado.
   Las transferencias y los créditos no entran: esa plata no está en la caja. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  // d: lo que devuelve llen_cierre_dia. otros: ajustes del administrador, sobrantes y gastos que pasaron el efectivo
  const cuentas = (d) => {
    const todo = [...d.turnos, ...d.jefes], s = (k) => todo.reduce((t, x) => t + Number(x[k] || 0), 0);
    const r = { efectivo: s('efectivo'), gastos: s('gastos'), consignado: s('consignado'), falta: s('falta'), abiertos: d.turnos.filter((t) => !t.cerrado).length };
    return { ...r, otros: r.falta - (r.efectivo - r.gastos - r.consignado) };
  };

  const crear = () => {
    const { $, $$, esc, num, soloNum, plata, hora, cuando } = raiz.Zona;
    let ctx = null, sub = 'turno', dia = null, datos = null, error = '', en = 0, vez = 0, intento = null; // dia null = hoy
    const hoy = () => raiz.SCMeter.todayStr(), elDia = () => dia || hoy();
    const cargar = async () => {
      const d = elDia(), mio = ++vez; en = Date.now();
      try { const r = await ctx.rpc('llen_cierre_dia', { p_dia: d }); if (mio !== vez) return; datos = r; error = ''; }
      catch (e) { if (mio !== vez) return; error = ctx.textoError(e); }
      pintarDia();
    };
    const mover = (n) => { const x = new Date(Date.parse(elDia() + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); dia = x >= hoy() ? null : x; datos = null; error = ''; pintarDia(); cargar(); };
    const linea = (a, b) => `<div class="cuenta-l"><span>${a}</span><b>${b}</b></div>`, menos = (n) => (n < 0 ? '− ' : '') + plata(Math.abs(n));
    const insignia = (x, abierto) => x.falta > 0 ? `<span class="badge badge--${abierto ? 'co' : 'mal'}">Falta ${plata(x.falta)}</span>` : `<span class="badge badge--ok">${abierto ? 'Abierto' : 'En $ 0'}</span>`;
    const pintarDia = () => {
      const d = elDia(), f = new Date(d + 'T12:00:00Z').toLocaleDateString('es-CO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
      $('#dia-t').textContent = d === hoy() ? `Hoy · ${f}` : f.charAt(0).toUpperCase() + f.slice(1);
      $('#dia-sig').disabled = d === hoy();
      const x = datos?.dia === d ? datos : null, c = $('#dia-cuerpo');
      if (!x) { c.innerHTML = `<p class="vacio">${esc(error || 'Cargando…')}</p>`; return; }
      const k = cuentas(x), nada = !x.turnos.length && !x.jefes.length;
      c.innerHTML = nada ? '<p class="vacio">No hubo turnos ese día.</p>' : `${error ? `<div class="alerta alerta--mal">${esc(error)}</div>` : ''}<div class="tarjeta">
          ${linea('Efectivo del día', plata(k.efectivo))}${linea('Gastos', menos(-k.gastos))}${linea('Consignado', menos(-k.consignado))}${k.otros ? linea('Ajustes y diferencias', menos(k.otros)) : ''}
          <div class="cuadre cuadre--${k.falta ? 'amb' : 'ok'}"><div><b>${k.falta ? `Falta consignar ${plata(k.falta)}` : 'El día está en $ 0'}</b>${k.abiertos ? `<p>${k.abiertos === 1 ? 'Hay un turno abierto' : `Hay ${k.abiertos} turnos abiertos`}: el valor todavía puede cambiar.</p>` : ''}</div></div></div>
        ${x.turnos.length ? `<h2 class="t-sec">Turnos</h2><div class="tarjeta lista">${x.turnos.map((t) => {
          const cuerpo = `<span class="fila__d"><b>${esc(t.nombre)}</b><small>${hora(t.abierto_en)} a ${t.cerrado_en ? hora(t.cerrado_en) : 'ahora'} · efectivo ${plata(t.efectivo)}${t.gastos ? ` · gastos ${plata(t.gastos)}` : ''}</small>${t.motivo ? `<small>${esc(t.motivo)}</small>` : ''}</span><span class="fila__v"><b>${plata(t.consignado)}</b>${insignia(t, !t.cerrado)}</span>`;
          return t.cerrado ? `<button type="button" class="fila fila--btn" data-dia-turno="${esc(t.id)}">${cuerpo}</button>` : `<div class="fila">${cuerpo}</div>`; }).join('')}</div>` : ''}
        ${x.jefes.length ? `<h2 class="t-sec">Administradores y gerentes <small>efectivo que recibieron ellos</small></h2><div class="tarjeta lista">${x.jefes.map((j) => `<div class="fila fila--caja"><div class="fila__d"><b>${esc(j.nombre)}</b><small>Recibió ${plata(j.efectivo)}</small></div><div class="fila__v"><b>${plata(j.consignado)}</b>${insignia(j)}</div>
          ${j.guardados.map((g) => `<div class="dia-guardado"><small>Caja fuerte · ${esc(cuando(g.creado_en))} · ${plata(g.valor)}</small>${j.yo || ctx.admin() ? `<button type="button" class="enlace" data-dia-anular="${esc(g.id)}">Anular</button>` : ''}</div>`).join('')}
          ${j.yo && j.falta > 0 ? '<button type="button" class="btn btn--pet btn--bloque" data-dia-guardar>Consignar</button>' : ''}</div>`).join('')}</div>` : ''}`;
    };
    // Lo del administrador o gerente: va a la caja fuerte y no toca la caja de ningún turno
    const guardar = () => {
      const j = datos?.jefes.find((y) => y.yo), d = elDia(); if (!j) return;
      const id = intento || (intento = raiz.crypto.randomUUID());
      const { f } = ctx.abrir(`<h2 id="dlg-t">Consignar</h2><p>El efectivo que usted recibió ese día va a la caja fuerte.</p><label for="dg-v">¿Cuánto consigna?</label><input id="dg-v" class="campo campo--num" inputmode="numeric" autocomplete="off" value="${num(j.falta)}">${ctx.pie('Consignar')}`, async () => {
        const v = Number(soloNum($('#dg-v').value) || 0); if (v <= 0) throw new Error('VALOR_NO_VALIDO');
        try { await ctx.rpc('llen_guardar_efectivo', { p_id: id, p_dia: d, p_valor: v }); }
        catch (e) { if (/network|fetch|timeout|abort|load failed/i.test(e?.message || '')) throw new Error('CIERRE_SIN_RESPUESTA'); intento = null; throw e; }
        intento = null; ctx.avisar('Consignación guardada.', 'ok'); cargar();
      }, true);
      f.addEventListener('input', () => { const i = $('#dg-v'), v = soloNum(i.value).slice(0, 9); i.value = v ? num(v) : ''; });
    };
    const anular = (id) => ctx.abrir(`<h2 id="dlg-t">¿Anular esta consignación?</h2><p>La plata vuelve a quedar por consignar.</p><label for="dg-m">Motivo</label><input id="dg-m" class="campo" autocomplete="off" maxlength="150">${ctx.pie('Anular')}`, async () => {
      const m = $('#dg-m').value.trim(); if (m.length < 3) throw new Error('FALTA_MOTIVO');
      await ctx.rpc('llen_guardado_anular', { p_id: id, p_motivo: m }); ctx.avisar('Consignación anulada.', 'ok'); cargar();
    }, true);

    const pintar = () => {
      if (!ctx?.jefe()) return;
      $('[data-vista="turno"]').dataset.sub = sub;
      $$('#t-sub button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sub === sub)));
      if (sub !== 'dia') return;
      pintarDia();
      if (navigator.onLine && Date.now() - en > 20000) cargar();
    };
    const iniciar = (c) => {
      ctx = c;
      if (!ctx.jefe()) { $('#t-sub').remove(); $('#t-dia').remove(); return; } // el empleado no tiene ni los botones
      $('#t-sub').hidden = false;
      $('#t-sub').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) { sub = b.dataset.sub; en = 0; pintar(); } });
      $('#dia-ant').addEventListener('click', () => mover(-1)); $('#dia-sig').addEventListener('click', () => mover(1));
      $('#dia-cuerpo').addEventListener('click', (e) => {
        const t = e.target.closest('[data-dia-turno]'), a = e.target.closest('[data-dia-anular]');
        if (t) ctx.verTurno(t.dataset.diaTurno, t); else if (a) anular(a.dataset.diaAnular); else if (e.target.closest('[data-dia-guardar]')) guardar();
      });
    };
    return { iniciar, pintar };
  };
  if (nodo) module.exports = { cuentas }; else raiz.LlenCierreDia = { ...crear(), cuentas };
})(typeof window !== 'undefined' ? window : globalThis);
