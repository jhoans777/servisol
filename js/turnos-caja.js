/* Servisol Group · Caja de los turnos: consignar, consignar y cerrar, saldos y verificación (supabase/71).
   Lo usan igual el Llenadero y el Parqueadero. Va después de zona.js y tiquete-termico.js, y antes del app.js de cada página.
     const caja = TurnosCaja.crear({ punto, sb, abrir, pie, avisar, textoError, alCambiar, foto })
   foto (opcional, js/llenadero/soporte.js): pide la foto del comprobante al consignar. El Parqueadero no la usa.
   La página decide cuándo se ve; quién puede y cuánta plata es, lo decide siempre el servidor. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const MEDIOS = ['Buzón / Caja fuerte', 'Corresponsal', 'Banco', 'Entrega a encargado'];
  const H = 36e5, BOG = 5 * H; // Colombia no cambia de hora: siempre UTC − 5
  const FRANJAS = { dia: 'Día', noche: 'Noche' };

  /* ---------- Reglas (las mismas del servidor; se prueban en pruebas/turnos-caja.test.js) ---------- */
  // Franja del parqueadero de ese momento: Día 6 a 18 (cierra 20:00) y Noche 18 a 6 (cierra 8:00)
  const franja = (t) => {
    const l = new Date(t - BOG), h = l.getUTCHours(), dia = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) + BOG;
    const fin = dia + (h < 6 ? 6 : h < 18 ? 18 : 30) * H;
    return { franja: h >= 6 && h < 18 ? 'dia' : 'noche', fin, vence: fin + 2 * H };
  };
  // El del llenadero se cierra en la medianoche que sigue
  const vence = (punto, t) => { if (punto !== 'llenadero') return franja(t).vence; const d = 24 * H; return Math.floor((t - BOG) / d) * d + d + BOG; };
  // Qué le falta al formulario. Devuelve el código del error, o ''
  const revisar = ({ cerrar = false, pendiente = 0, valor = 0, saldo = 0, saldoDebe = 0, medio = '', motivo = '' }) => {
    if (valor == null || valor < 0 || saldo < 0) return 'VALOR_NO_VALIDO';
    if (saldo > saldoDebe) return `SALDO_MAYOR saldo=${saldoDebe}`;
    if (!cerrar) {
      if (valor + saldo <= 0) return 'VALOR_NO_VALIDO';
      if (valor > pendiente) return `CONSIGNACION_MAYOR pendiente=${pendiente}`;
    } else if (valor !== pendiente && String(motivo).trim().length < 3) return 'FALTA_MOTIVO';
    if (valor + saldo > 0 && !MEDIOS.includes(medio)) return 'FALTA_DESTINO';
    return '';
  };
  // «Pendiente turnos anteriores: $X + Turno actual: $Y»
  const textoPendiente = (anteriores, actual, plata) => !anteriores ? '' : `Pendiente turnos anteriores: ${plata(anteriores)}${actual == null ? '' : ` + Turno actual: ${plata(actual)}`}`;

  const ERRORES = {
    CONSIGNACION_REPETIDA: 'Esa consignación ya había quedado guardada con otro valor. Cierre y revise la lista antes de hacer otra.',
    NADA_PENDIENTE: 'No hay efectivo de este turno para consignar.',
    FALTA_DESTINO: 'Elija a dónde va la plata.',
    TURNO_LLENO: 'Este turno ya tiene 2 personas.',
    TURNO_VENCIDO: 'Su turno ya terminó. Consigne y ciérrelo. Para seguir registrando, abra el turno nuevo.',
    TURNO_CERRADO: 'Ese turno ya se cerró. Lo que faltó quedó en su saldo por consignar.',
    ADMIN_NO_ABRE: 'Los administradores y gerentes no abren turno: pueden registrar directamente.',
    FALTA_LECTURA: 'Falta la lectura final REAL del medidor.',
    LECTURA_MENOR: 'La lectura final no puede ser menor que la inicial.',
    YA_ANULADA: 'Esa consignación ya está anulada.',
  };
  const SIN_RED = 'No llegó respuesta del servidor: todavía NO imprima nada. Toque el botón otra vez; si ya había quedado guardada, no se duplica.';

  const crear = (o) => {
    const Z = raiz.Zona, TT = raiz.TiqueteTermico, { $, esc, soloNum, num, hora, cuando } = Z;
    const plata = Z.plata, menos = (n) => (n < 0 ? '− ' : '') + plata(Math.abs(n));
    const rpc = (nombre, datos) => Z.rpc(o.sb(), nombre, datos, 20000);
    const imprimir = (l) => { const I = raiz.ServisolImpresora; return I?.hayPuente() ? I.imprimir(TT.sencillo(l), { anchoMm: TT.ancho() }) : TT.imprimir(l); }; // en la app de Android, directo a la impresora
    const llen = o.punto === 'llenadero';
    let est = null, pidiendo = null, intento = null; // intento: el id de una consignación sin respuesta; se reusa para no duplicar

    const cargar = () => pidiendo || (pidiendo = (async () => {
      try { est = await rpc('turnos_estado', { p_punto: o.punto }); TT.ancho(est.ancho_mm); }
      catch (e) { if (Z.sinInstalar(e)) est = { sinInstalar: true }; else if (!est) est = null; }
      finally { pidiendo = null; }
      return est;
    })());

    const linea = (a, b) => `<div class="cuenta-l"><span>${a}</span><b>${b}</b></div>`;
    const turnoTxt = (t) => [t.numero != null ? `N.° ${t.numero}` : '', FRANJAS[t.franja] || ''].filter(Boolean).join(' · ');
    const INSIGNIA = { pendiente: ['co', 'Por verificar'], confirmada: ['ok', 'Confirmada'], con_diferencia: ['mal', 'Con diferencia'], anulada: ['mal', 'Anulada'] };
    const codigo = (k) => k.codigo || `N.° ${TT.numero(k.numero)}`;

    /* ---------- Tiquetes ---------- */
    // c: cuentas del turno; solo hace falta para las consignaciones de antes del 71, que no guardaron su foto
    const tiquete = (k, copia, c) => {
      const f = k.foto || (c ? (() => {
        const previo = (c.consignaciones || []).filter((x) => !x.anulado && x.numero < k.numero).reduce((s, x) => s + Number(x.valor), 0);
        return { neto: c.debe, previo, queda: c.debe - previo - k.valor };
      })() : {});
      return TT.consignacion({ sede: o.punto, codigo: codigo(k), turno: f.turno, franja: f.franja, fecha: k.creado_en, responsable: k.nombre, cedula: f.cedula,
        valor: k.valor, saldoAnterior: k.saldo_anterior, base: f.base, esperado: f.neto, previo: f.previo, queda: f.queda, saldoAntes: f.saldo_antes, saldoQueda: f.saldo_queda, abonos: f.abonos,
        medio: k.medio, comprobante: k.comprobante, estado: k.estado, observacion: k.observacion, nota: k.nota, anulado: k.anulado, motivo: k.motivo, copia });
    };
    // Uno o dos tiquetes ya guardados, cada uno con su botón: [{ nombre, lista }]
    const ver = (titulo, tiquetes, arriba = '') => {
      const { f } = o.abrir(`<h2 id="dlg-t">${titulo}</h2>${arriba}${tiquetes.map((t, i) => `${TT.html(t.lista)}<button type="button" class="btn btn--pet btn--bloque" data-tc-imp="${i}">Imprimir ${t.nombre}</button>`).join('')}
        <p class="estado" role="alert"></p><div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--claro" data-cerrar>Listo</button></div>`, null, true);
      f.addEventListener('click', (e) => { const b = e.target.closest('[data-tc-imp]'); if (b) imprimir(tiquetes[b.dataset.tcImp].lista); });
      return f;
    };

    const fila = (k, acciones = '') => {
      const [tono, txt] = INSIGNIA[k.estado] || INSIGNIA.pendiente;
      if (o.foto && !k.anulado) acciones = o.foto.boton('consignacion', k.id, k.soporte) + acciones;
      return `<div class="fila fila--caja"><div class="fila__d"><b${k.anulado ? ' class="tachado"' : ''}>${esc(codigo(k))}</b><small>${esc(cuando(k.creado_en))} · ${esc(k.nombre)}${k.medio ? ' · ' + esc(k.medio) : ''}${k.comprobante ? ' ' + esc(k.comprobante) : ''}</small>
          ${k.nota ? `<small>${esc(k.nota)}</small>` : ''}${Number(k.saldo_anterior) ? `<small>${plata(k.saldo_anterior)} son de turnos anteriores</small>` : ''}${k.anulado ? `<small>Anulada: ${esc(k.motivo)}</small>` : k.observacion ? `<small>${esc(k.observacion)}</small>` : ''}</div>
        <div class="fila__v"><b${k.anulado ? ' class="tachado"' : ''}>${plata(k.valor)}</b><span class="badge badge--${tono}">${txt}</span></div>
        ${acciones ? `<div class="fila__acc">${acciones}</div>` : ''}</div>`;
    };

    /* ---------- Consignar y cerrar ----------
       t: { id, pendiente, debe, consignado, base } del turno, o null si solo se paga saldo anterior.
       x (cerrar): { titulo, arriba, nota, funcion, datos, tiqueteCierre(turno), alGuardar(turno)?: lo que se muestra encima de los tiquetes } */
    const ventana = (t, x, aviso = '', previo = {}) => {
      const cerrar = !!x, debe = est?.saldo?.total || 0, id = intento || (intento = raiz.crypto.randomUUID()), pend = t ? Number(t.pendiente) : 0;
      let enDuda = false, foto = previo.foto || null, sinFoto = false; // sinFoto: ya se le avisó que falta
      const campo = (cual, rot, todo) => `<label for="tc-${cual}">${rot}</label><input id="tc-${cual}" class="campo campo--num" inputmode="numeric" autocomplete="off" value="${previo[cual] != null ? num(previo[cual]) : ''}">
        <button type="button" class="enlace" data-tc-todo="${cual}">Todo (${plata(todo)})</button>`;
      const { f } = o.abrir(`<h2 id="dlg-t">${cerrar ? x.titulo || 'Consignar y cerrar turno' : 'Consignar plata'}</h2>${x?.arriba || ''}
        ${t ? `${linea('Efectivo esperado', menos(t.debe))}${linea('Ya consignado', plata(t.consignado))}${t.base ? linea('Base: se queda en la caja', plata(t.base)) : ''}
          <div class="resultado"><div><small>Por consignar de este turno</small><b>${menos(pend)}</b></div></div>` : ''}
        ${debe ? `<div class="alerta">${esc(textoPendiente(debe, t ? pend : null, plata))}</div>` : ''}
        ${t && (pend > 0 || cerrar) ? campo('valor', '¿Cuánto consigna de este turno?', Math.max(0, pend)) : ''}
        ${debe ? campo('saldo', '¿Cuánto consigna de turnos anteriores?', debe) : ''}
        <div id="tc-dif" aria-live="polite"></div>
        <div id="tc-con-motivo" hidden><label for="tc-motivo">Motivo</label><input id="tc-motivo" class="campo" autocomplete="off" maxlength="150" placeholder="¿Por qué no es el valor completo?" value="${esc(previo.motivo || '')}"></div>
        <div id="tc-destino"><label for="tc-medio">¿A dónde va la plata?</label><select id="tc-medio" class="campo">${MEDIOS.map((m) => `<option${m === previo.medio ? ' selected' : ''}>${m}</option>`).join('')}</select>
          <label for="tc-comp">N.° de comprobante (opcional)</label><input id="tc-comp" class="campo" autocomplete="off" maxlength="60" value="${esc(previo.comprobante || '')}">
          <label for="tc-nota">Nota (opcional)</label><input id="tc-nota" class="campo" autocomplete="off" maxlength="200" value="${esc(previo.nota || '')}">${o.foto ? `<div id="tc-foto">${o.foto.campo('Foto del comprobante')}</div>` : ''}</div>
        ${x?.nota ? `<p class="nota">${x.nota}</p>` : ''}${o.pie(cerrar ? 'Consignar y cerrar' : 'Consignar')}`, async () => {
        x?.antes?.(f); // lo propio de cada puesto; si falta algo, avisa con un error
        const d = leer(), mal = revisar({ ...d, cerrar, pendiente: pend, saldoDebe: debe });
        if (d.escrito === '' && cerrar && pend !== 0) throw new Error('VALOR_NO_VALIDO');
        if (mal) throw new Error(mal);
        if (o.foto && !foto && !sinFoto && d.valor + d.saldo > 0) { sinFoto = true; throw new Error('FALTA_FOTO'); }
        let r;
        try {
          r = cerrar ? await rpc(x.funcion, { ...x.datos, p_id: t.id, p_consig: id, p_esperado: pend, p_valor: d.valor, p_saldo: d.saldo, p_medio: d.medio, p_comprobante: d.comprobante, p_nota: d.nota, p_motivo: d.motivo })
            : { consignacion: await rpc('turnos_consignar', { p_punto: o.punto, p_id: id, p_turno: t?.id || null, p_valor: d.valor, p_saldo: d.saldo, p_medio: d.medio, p_comprobante: d.comprobante, p_nota: d.nota }) };
        } catch (e) {
          if (/network|fetch|timeout|abort|load failed/i.test(e?.message || '')) { enDuda = true; throw new Error('CONSIGNA_SIN_RESPUESTA'); }
          enDuda = false; intento = null;
          if (/VALOR_CAMBIO/.test(e?.message)) { await o.alCambiar(true); if (await x.repetir(d)) return false; }
          throw e;
        }
        enDuda = false; intento = null;
        o.alCambiar(true); // se actualiza por detrás: el tiquete ya quedó guardado y sale de una vez
        const lista = [];
        if (r.consignacion) lista.push({ nombre: 'consignación', lista: tiquete(r.consignacion, false) });
        if (cerrar) lista.push({ nombre: 'cierre', lista: x.tiqueteCierre(r.turno) });
        ver(cerrar ? 'Turno cerrado' : 'Consignación guardada', lista, `${r.consignacion ? `<p>Imprima el tiquete y grápelo con la plata.</p>${!o.foto ? '' : foto ? '<p class="nota" data-tc-foto role="status">Subiendo la foto…</p>' : '<div class="alerta">Falta la foto del comprobante. Súbala desde la lista de consignaciones.</div>'}` : ''}${cerrar && x.alGuardar ? x.alGuardar(r.turno) : ''}`);
        if (r.consignacion && foto && o.foto) {
          const decir = (t) => { const e = $('[data-tc-foto]'); if (e) e.textContent = t; };
          o.foto.poner('consignacion', r.consignacion.id, foto).then(() => decir('Foto guardada.'), (e) => { const t = `La consignación sí quedó guardada. ${o.foto.mensaje(e)}`; decir(t); o.avisar(t, 'mal'); });
        }
        if (x?.alTerminar) $('#dlg').addEventListener('close', () => x.alTerminar(r), { once: true });
        return false;
      });
      const leer = () => {
        const n = (s) => { const i = $(s, f); return i ? soloNum(i.value) : ''; };
        return { escrito: n('#tc-valor'), valor: Number(n('#tc-valor') || 0), saldo: Number(n('#tc-saldo') || 0), medio: $('#tc-medio', f).value, comprobante: $('#tc-comp', f).value.trim(), nota: $('#tc-nota', f).value.trim(), foto, motivo: $('#tc-motivo', f).value.trim() };
      };
      const pintar = () => {
        const d = leer(), dif = d.valor - pend, hay = cerrar && d.escrito !== '' && dif !== 0;
        $('#tc-con-motivo', f).hidden = !hay; $('#tc-destino', f).hidden = cerrar && d.escrito !== '' && d.valor + d.saldo === 0;
        $('#tc-dif', f).innerHTML = !cerrar || d.escrito === '' ? '' : !dif ? `<div class="cuadre cuadre--ok"><div><b>${pend ? 'Consigna todo · queda en $ 0' : 'No queda nada por consignar'}</b></div></div>`
          : `<div class="cuadre cuadre--${dif < 0 ? 'mal' : 'amb'}"><div><b>${dif < 0 ? 'Faltan' : 'Sobran'} ${plata(Math.abs(dif))}</b><p>${dif < 0 ? 'Queda en su saldo por consignar, para revisar. No se descuenta del sueldo.' : 'Queda anotado para revisar.'} Escriba por qué.</p></div></div>`;
      };
      f.addEventListener('input', (e) => { if (e.target.matches('.campo--num')) { const v = soloNum(e.target.value).slice(0, 9); e.target.value = v ? num(v) : ''; } pintar(); });
      f.addEventListener('click', (e) => { const b = e.target.closest('[data-tc-todo]'); if (b) { $(`#tc-${b.dataset.tcTodo}`, f).value = num(b.dataset.tcTodo === 'valor' ? Math.max(0, pend) : debe); pintar(); } });
      if (cerrar && previo.valor == null && pend <= 0) $('#tc-valor', f).value = '0';
      if (aviso) $('.estado', f).textContent = aviso;
      x?.alAbrir?.(f);
      if (o.foto) { o.foto.activar($('#tc-foto', f), (b) => { foto = b; }); if (foto) { const m = $('[data-foto-m]', f); m.hidden = false; m.textContent = 'Foto lista.'; } }
      // Si se cierra sin saber si quedó, se vuelve a leer del servidor. Mientras no se pueda leer, el id se conserva: repetirla no la duplica
      f.closest('dialog').addEventListener('close', () => { if (enDuda) o.alCambiar(true).then((ok) => { if (ok) intento = null; }); }, { once: true });
      pintar();
    };
    const consignar = (t) => {
      if ((!t || Number(t.pendiente) <= 0) && !est?.saldo?.total) return o.avisar(ERRORES.NADA_PENDIENTE, 'mal');
      ventana(t, null);
    };

    /* ---------- Saldo de turnos anteriores ---------- */
    const bloqueSaldo = (actual) => {
      const s = est?.saldo; if (!s?.total) return '';
      return `<div class="tarjeta saldo-ant"><b>${esc(textoPendiente(s.total, actual, plata))}</b>${actual > 0 ? linea('En total por consignar', plata(s.total + actual)) : ''}
        ${s.turnos.map((t) => linea(`Turno ${esc(turnoTxt(t))} · ${esc(cuando(t.abierto_en))}`, plata(t.saldo))).join('')}
        <button type="button" class="btn btn--claro btn--bloque" data-tc-saldo>Consignar saldo anterior</button></div>`;
    };

    /* ---------- Administración: verificar, saldos, cierre forzado, base y papel ---------- */
    let panel = null;
    const abrirPanel = async (todas = false) => {
      try { panel = await rpc('turnos_revisar', { p_punto: o.punto, p_todas: todas }); await cargar(); } catch (e) { return o.avisar(o.textoError(e), 'mal'); }
      const adm = !!est?.admin, b = (que, id, t) => `<button type="button" class="enlace" data-tc="${que}" data-id="${esc(id)}">${t}</button>`;
      const acc = (k) => b('copia', k.id, 'Reimprimir') + (!adm || k.anulado ? '' : (k.estado !== 'confirmada' ? b('confirmada', k.id, 'Confirmar') : '') + b('con_diferencia', k.id, 'Con diferencia') + b('anulada', k.id, 'Anular'));
      const { f } = o.abrir(`<h2 id="dlg-t">Consignaciones y saldos</h2>
        <h3 class="t-sec">${todas ? 'Últimas consignaciones' : 'Por verificar'}</h3><div class="lista">${panel.consignaciones.map((k) => fila(k, acc(k))).join('') || '<p class="vacio">No hay consignaciones por verificar.</p>'}</div>
        <button type="button" class="enlace" data-tc="${todas ? 'pocas' : 'todas'}">${todas ? 'Ver solo las que faltan por verificar' : 'Ver también las verificadas'}</button>
        <h3 class="t-sec">Saldo por persona</h3><div class="lista">${panel.saldos.map((p) => `<div class="fila"><div class="fila__d"><b>${esc(p.nombre)}</b></div><div class="fila__v"><b>${plata(p.total)}</b></div></div>
          ${p.turnos.map((t) => `<div class="cuenta-l"><span>Turno ${esc(turnoTxt(t))} · ${esc(cuando(t.abierto_en))} ${adm ? b('ajustar', t.turno, 'Ajustar') : ''}</span><b>${plata(t.saldo)}</b></div>`).join('')}`).join('') || '<p class="vacio">Nadie debe plata por consignar.</p>'}</div>
        <h3 class="t-sec">Turnos sin cerrar</h3><div class="lista">${panel.turnos.map((t) => `<div class="fila fila--caja"><div class="fila__d"><b>${esc(t.nombre)}</b><small>Turno ${esc(turnoTxt(t))} · desde ${esc(cuando(t.abierto_en))}${t.estado === 'en_gracia' ? ' · ya terminó, falta cerrar' : ''}${t.vence_en ? ` · se cierra solo ${esc(cuando(t.vence_en).toLowerCase())}` : ''}</small></div>
          <div class="fila__v"><b>${menos(t.pendiente)}</b></div>${adm ? `<div class="fila__acc">${b('forzar', t.id, 'Forzar cierre')}</div>` : ''}</div>`).join('') || '<p class="vacio">No hay turnos abiertos.</p>'}</div>
        ${!adm ? '<p class="nota">Solo un administrador puede verificar, anular o ajustar.</p>' : `<h3 class="t-sec">Caja y papel</h3>${linea('Base que se queda en la caja', plata(est.base))}${linea('Ancho del papel', `${est.ancho_mm} mm`)}${b('config', '', 'Cambiar')}`}
        <p class="estado" role="alert"></p><div class="dlg__acc dlg__acc--uno"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, null);
      f.addEventListener('click', (e) => { const x = e.target.closest('[data-tc]'); if (x) accion(x, todas); });
    };
    const volver = async (todas, texto) => { await o.alCambiar(true); o.avisar(texto, 'ok'); await abrirPanel(todas); return false; };
    const accion = async (x, todas) => {
      const { tc, id } = x.dataset, k = panel.consignaciones.find((y) => y.id === id);
      const motivo = (rot) => `<label for="tc-m">${rot}</label><input id="tc-m" class="campo" autocomplete="off" maxlength="150">`, elMotivo = () => { const m = $('#tc-m').value.trim(); if (m.length < 3) throw new Error('FALTA_MOTIVO'); return m; };
      if (tc === 'copia') return imprimir(tiquete(k, true));
      if (tc === 'todas' || tc === 'pocas') return abrirPanel(tc === 'todas');
      if (tc === 'confirmada') {
        x.disabled = true;
        try { await rpc('turnos_verificar', { p_punto: o.punto, p_id: id, p_estado: tc }); await volver(todas, 'Consignación confirmada.'); } catch (e) { x.disabled = false; o.avisar(o.textoError(e), 'mal'); }
        return;
      }
      if (tc === 'con_diferencia' || tc === 'anulada') {
        const anula = tc === 'anulada';
        return o.abrir(`<h2 id="dlg-t">${anula ? 'Anular' : 'Marcar con diferencia'} ${esc(codigo(k))}</h2><p>${plata(k.valor)} · ${esc(k.nombre)}. ${anula ? 'No se borra: queda anulada y la plata vuelve a quedar por consignar.' : 'Queda para revisar. No cambia los valores del turno.'}</p>${motivo(anula ? 'Motivo' : 'Observación')}${o.pie(anula ? 'Anular' : 'Guardar')}`, async () => {
          await rpc('turnos_verificar', { p_punto: o.punto, p_id: id, p_estado: tc, p_nota: elMotivo() }); return volver(todas, anula ? 'Consignación anulada.' : 'Quedó con diferencia.');
        }, true);
      }
      if (tc === 'forzar') return o.abrir(`<h2 id="dlg-t">¿Forzar el cierre?</h2><p>El turno se cierra ya, con lo que tenga. Lo que falte por consignar queda en el saldo de la persona.${llen ? ' La lectura final se calcula con lo despachado.' : ''}</p>${motivo('Motivo')}${o.pie('Forzar cierre')}`, async () => {
        await rpc('turnos_forzar_cierre', { p_punto: o.punto, p_turno: id, p_motivo: elMotivo() }); return volver(todas, 'Turno cerrado.');
      }, true);
      const n = (s) => { const v = soloNum($(s).value); if (v === '') throw new Error('VALOR_NO_VALIDO'); return Number(v); };
      const conPuntos = (f) => f.addEventListener('input', (e) => { if (e.target.matches('.campo--num')) { const v = soloNum(e.target.value).slice(0, 9); e.target.value = v ? num(v) : ''; } });
      if (tc === 'ajustar') {
        const t = panel.saldos.flatMap((p) => p.turnos).find((y) => y.turno === id);
        const { f } = o.abrir(`<h2 id="dlg-t">Ajustar saldo</h2><p>Úselo cuando ya revisó la novedad. Hoy quedan ${plata(t.saldo)} por consignar de ese turno.</p><label for="tc-q">¿En cuánto debe quedar?</label><input id="tc-q" class="campo campo--num" inputmode="numeric" autocomplete="off" value="0">${motivo('Motivo')}${o.pie('Guardar')}`, async () => {
          await rpc('turnos_ajustar_saldo', { p_punto: o.punto, p_turno: id, p_queda: n('#tc-q'), p_motivo: elMotivo() }); return volver(todas, 'Saldo ajustado.');
        }, true); return conPuntos(f);
      }
      const { f } = o.abrir(`<h2 id="dlg-t">Caja y papel</h2><label for="tc-b">Base que se queda en la caja</label><input id="tc-b" class="campo campo--num" inputmode="numeric" autocomplete="off" value="${num(est.base)}"><p class="nota">Vale desde el próximo turno que se abra. No se consigna.</p>
        <label for="tc-a">Ancho del papel</label><select id="tc-a" class="campo">${[58, 80].map((a) => `<option value="${a}"${a === est.ancho_mm ? ' selected' : ''}>${a} mm</option>`).join('')}</select>${o.pie('Guardar')}`, async () => {
        await rpc('turnos_configurar', { p_punto: o.punto, p_base: n('#tc-b'), p_ancho: Number($('#tc-a').value) }); return volver(todas, 'Guardado.');
      }, true); conPuntos(f);
    };

    return { cargar, estado: () => est, consignar, cerrar: ventana, tiquete, ver, fila, bloqueSaldo, abrirPanel, codigo };
  };

  // Errores que traen un número. Devuelve el texto, o null si no es de aquí
  const textoError = (e, plata) => {
    const m = String(e?.message || '');
    if (m.includes('CONSIGNA_SIN_RESPUESTA')) return SIN_RED;
    let k = /CONSIGNACION_MAYOR pendiente=(-?\d+)/.exec(m); if (k) return `No puede consignar más de lo que falta de este turno: ${plata(k[1])}.`;
    k = /SALDO_MAYOR saldo=(\d+)/.exec(m); return k ? `No puede consignar más de lo que debe de turnos anteriores: ${plata(k[1])}.` : null;
  };

  const api = { MEDIOS, FRANJAS, ERRORES, franja, vence, revisar, textoPendiente, textoError, crear };
  if (nodo) module.exports = api; else raiz.TurnosCaja = api;
})(typeof window !== 'undefined' ? window : globalThis);
