/* Servisol Group · Caja de los turnos: consignar, hacer cierre, saldos y verificación (supabase/71).
   Lo usan igual el Llenadero y el Parqueadero. Va después de zona.js y tiquete-termico.js, y antes del app.js de cada página.
     const caja = TurnosCaja.crear({ punto, sb, abrir, pie, avisar, textoError, alCambiar, foto })
   foto (opcional, js/llenadero/soporte.js): pide la foto del comprobante al consignar. El Parqueadero no la usa.
   sinConsignar (Parqueadero): no se consigna ni se muestran saldos; al cerrar solo se dice cuánto efectivo se entrega.
     El servidor sigue igual: le llega MOTIVO_ENTREGA como razón y guarda sus cuentas, que en esa página no se ven.
   La página decide cuándo se ve; quién puede y cuánta plata es, lo decide siempre el servidor. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const MEDIOS = ['Buzón / Caja fuerte', 'Corresponsal', 'Banco', 'Entrega a encargado'];
  const CAJA_FUERTE = MEDIOS[0];
  const MOTIVO_ENTREGA = 'Efectivo para entregar';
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
  // Lo que se avisa al hacer el cierre con plata sin consignar. null: queda en $ 0.
  // Pendiente negativo: los gastos pasaron el efectivo. Eso no es un sobrante, es plata que puso alguien
  const diferencia = (pendiente, plata) => !pendiente ? null
    : pendiente < 0 ? { tono: 'amb', titulo: `Los gastos pasaron el efectivo por ${plata(-pendiente)}`, texto: 'Queda anotado para que administración lo revise. Escriba de dónde salió esa plata: si la puso usted o si salió de la base.' }
      : { tono: 'mal', titulo: `Falta consignar ${plata(pendiente)}`, texto: 'Consigne antes de cerrar. Si no tiene la plata, escriba la razón: queda en su saldo por consignar.' };
  // «Pendiente turnos anteriores: $X + Turno actual: $Y»
  const textoPendiente = (anteriores, actual, plata) => !anteriores ? '' : `Pendiente turnos anteriores: ${plata(anteriores)}${actual == null ? '' : ` + Turno actual: ${plata(actual)}`}`;

  const ERRORES = {
    CONSIGNACION_REPETIDA: 'Esa consignación ya había quedado guardada con otro valor. Cierre y revise la lista antes de hacer otra.',
    NADA_PENDIENTE: 'No hay efectivo de este turno para consignar.',
    FALTA_DESTINO: 'Elija a dónde va la plata.',
    FALTA_RAZON: 'Falta consignar: escriba la razón para poder cerrar.',
    TURNO_LLENO: 'Este turno ya tiene 2 personas.',
    TURNO_VENCIDO: 'Su turno ya terminó. Consigne y ciérrelo. Para seguir registrando, abra el turno nuevo.',
    TURNO_CERRADO: 'Ese turno ya se cerró. Lo que faltó quedó en su saldo por consignar.',
    ADMIN_NO_ABRE: 'Los administradores y gerentes no abren turno: pueden registrar directamente.',
    FALTA_LECTURA: 'Falta la lectura final REAL del medidor.',
    LECTURA_MENOR: 'La lectura final no puede ser menor que la inicial.',
    YA_ANULADA: 'Esa consignación ya está anulada.',
  };
  const CIERRE_SIN_RED = 'No llegó respuesta del servidor. Toque el botón otra vez; si el turno ya había quedado cerrado, no se repite.';
  const SIN_RED = 'No llegó respuesta del servidor: todavía NO imprima nada. Toque el botón otra vez; si ya había quedado guardada, no se duplica.';

  const crear = (o) => {
    const Z = raiz.Zona, TT = raiz.TiqueteTermico, { $, esc, soloNum, num, hora, cuando } = Z;
    TT.ancho(80); // Llenadero y Parqueadero imprimen solo en rollo de 80 mm
    const plata = Z.plata, menos = (n) => (n < 0 ? '− ' : '') + plata(Math.abs(n));
    const rpc = (nombre, datos) => Z.rpc(o.sb(), nombre, datos, 20000);
    const imprimir = (l) => { const I = raiz.ServisolImpresora; return I?.hayPuente() ? I.imprimir(TT.sencillo(l), { anchoMm: TT.ancho() }) : TT.imprimir(l); }; // en la app de Android, directo a la impresora
    const llen = o.punto === 'llenadero';
    let est = null, pidiendo = null, intento = null; // intento: el id de una consignación sin respuesta; se reusa para no duplicar

    const cargar = () => pidiendo || (pidiendo = (async () => {
      try { est = await rpc('turnos_estado', { p_punto: o.punto }); }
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
    const ver = (titulo, tiquetes, arriba = '', seguir = '') => {
      const { f } = o.abrir(`<h2 id="dlg-t">${titulo}</h2>${arriba}${tiquetes.map((t, i) => `${TT.html(t.lista)}<button type="button" class="btn btn--pet btn--bloque" data-tc-imp="${i}">Imprimir ${t.nombre}</button>`).join('')}
        <p class="estado" role="alert"></p><div class="dlg__acc${seguir ? '' : ' dlg__acc--uno'}"><button type="button" class="btn btn--claro" data-cerrar>Listo</button>${seguir ? `<button type="button" class="btn btn--rojo" data-tc-seguir>${seguir}</button>` : ''}</div>`, null, true);
      f.addEventListener('click', (e) => { const b = e.target.closest('[data-tc-imp]'); if (b) imprimir(tiquetes[b.dataset.tcImp].lista); });
      return f;
    };

    const fila = (k, acciones = '') => {
      const [tono, txt] = INSIGNIA[k.estado] || INSIGNIA.pendiente;
      if (o.foto && !k.anulado) acciones = o.foto.boton('consignacion', k.id, k.soporte, k.medio === CAJA_FUERTE) + acciones;
      return `<div class="fila fila--caja"><div class="fila__d"><b${k.anulado ? ' class="tachado"' : ''}>${esc(codigo(k))}</b><small>${esc(cuando(k.creado_en))} · ${esc(k.nombre)}${k.medio ? ' · ' + esc(k.medio) : ''}${k.comprobante ? ' ' + esc(k.comprobante) : ''}</small>
          ${k.nota ? `<small>${esc(k.nota)}</small>` : ''}${Number(k.saldo_anterior) ? `<small>${plata(k.saldo_anterior)} son de turnos anteriores</small>` : ''}${k.anulado ? `<small>Anulada: ${esc(k.motivo)}</small>` : k.observacion ? `<small>${esc(k.observacion)}</small>` : ''}</div>
        <div class="fila__v"><b${k.anulado ? ' class="tachado"' : ''}>${plata(k.valor)}</b><span class="badge badge--${tono}">${txt}</span></div>
        ${acciones ? `<div class="fila__acc">${acciones}</div>` : ''}</div>`;
    };

    const conPuntos = (f) => f.addEventListener('input', (e) => { if (e.target.matches('.campo--num')) { const v = soloNum(e.target.value).slice(0, 9); e.target.value = v ? num(v) : ''; } });
    const cortada = (e) => /network|fetch|timeout|abort|load failed/i.test(e?.message || '');

    /* ---------- Consignar ----------
       t: { id, pendiente, debe, consignado, base } del turno, o null si solo se paga saldo anterior. Ya trae puesto todo lo que hay y la caja fuerte.
       La caja fuerte no da comprobante: ahí no se pide número ni foto. seguir(): vuelve al cierre desde donde se vino a consignar */
    const ventanaConsignar = (t, seguir) => {
      const debe = est?.saldo?.total || 0, id = intento || (intento = raiz.crypto.randomUUID()), pend = t ? Number(t.pendiente) : 0;
      let enDuda = false, foto = null, sinFoto = false; // sinFoto: ya se le avisó que falta
      const campo = (cual, rot, todo, v) => `<label for="tc-${cual}">${rot}</label><input id="tc-${cual}" class="campo campo--num" inputmode="numeric" autocomplete="off" value="${v ? num(v) : ''}">
        <button type="button" class="enlace" data-tc-todo="${cual}">Todo (${plata(todo)})</button>`;
      const { f } = o.abrir(`<h2 id="dlg-t">Consignar</h2>
        ${t ? `${linea('Efectivo esperado', menos(t.debe))}${linea('Ya consignado', plata(t.consignado))}${t.base ? linea('Base: se queda en la caja', plata(t.base)) : ''}` : ''}
        ${debe ? `<div class="alerta">${esc(textoPendiente(debe, t ? pend : null, plata))}</div>` : ''}
        ${pend > 0 ? campo('valor', '¿Cuánto consigna de este turno?', pend, pend) : ''}
        ${debe ? campo('saldo', '¿Cuánto consigna de turnos anteriores?', debe, pend > 0 ? 0 : debe) : ''}
        <label for="tc-medio">¿A dónde va la plata?</label><select id="tc-medio" class="campo">${MEDIOS.map((m) => `<option>${m}</option>`).join('')}</select>
        <div id="tc-soporte"><label for="tc-comp">N.° de comprobante (opcional)</label><input id="tc-comp" class="campo" autocomplete="off" maxlength="60">${o.foto ? `<div id="tc-foto">${o.foto.campo('Foto del comprobante')}</div>` : ''}</div>
        <label for="tc-nota">Nota (opcional)</label><input id="tc-nota" class="campo" autocomplete="off" maxlength="200">${o.pie('Consignar')}`, async () => {
        const n = (s) => Number(soloNum($(s, f)?.value || '') || 0), valor = n('#tc-valor'), saldo = n('#tc-saldo'), medio = $('#tc-medio', f).value, caja = medio === CAJA_FUERTE;
        const mal = revisar({ valor, saldo, medio, pendiente: pend, saldoDebe: debe }); if (mal) throw new Error(mal);
        if (o.foto && !caja && !foto && !sinFoto) { sinFoto = true; throw new Error('FALTA_FOTO'); }
        let k;
        try { k = await rpc('turnos_consignar', { p_punto: o.punto, p_id: id, p_turno: t?.id || null, p_valor: valor, p_saldo: saldo, p_medio: medio, p_comprobante: caja ? '' : $('#tc-comp', f).value.trim(), p_nota: $('#tc-nota', f).value.trim() }); }
        catch (e) { enDuda = cortada(e); if (enDuda) throw new Error('CONSIGNA_SIN_RESPUESTA'); intento = null; throw e; }
        enDuda = false; intento = null;
        o.alCambiar(true); // se actualiza por detrás: el tiquete ya quedó guardado y sale de una vez
        const conFoto = o.foto && !caja && foto;
        const v = ver('Consignación guardada', [{ nombre: 'consignación', lista: tiquete(k, false) }], `<p>Imprima el tiquete y grápelo con la plata.</p>${!o.foto || caja ? '' : foto ? '<p class="nota" data-tc-foto role="status">Subiendo la foto…</p>'
          : `<div class="alerta">Falta la foto del comprobante. Súbala en la pestaña Turno, en «${valor ? 'Caja del turno' : 'Mis consignaciones'}».</div>`}`, seguir && 'Seguir con el cierre');
        if (seguir) $('[data-tc-seguir]', v).addEventListener('click', seguir);
        if (conFoto) {
          const decir = (x) => { const e = $('[data-tc-foto]'); if (e) e.textContent = x; };
          o.foto.poner('consignacion', k.id, foto).then(() => decir('Foto guardada.'), (e) => { const x = `La consignación sí quedó guardada. ${o.foto.mensaje(e)}`; decir(x); o.avisar(x, 'mal'); });
        }
        return false;
      });
      const pintar = () => { $('#tc-soporte', f).hidden = $('#tc-medio', f).value === CAJA_FUERTE; };
      conPuntos(f); $('#tc-medio', f).addEventListener('change', pintar); pintar();
      f.addEventListener('click', (e) => { const b = e.target.closest('[data-tc-todo]'); if (b) $(`#tc-${b.dataset.tcTodo}`, f).value = num(b.dataset.tcTodo === 'valor' ? pend : debe); });
      if (o.foto) o.foto.activar($('#tc-foto', f), (b) => { foto = b; });
      // Si se cierra sin saber si quedó, se vuelve a leer del servidor. Mientras no se pueda leer, el id se conserva: repetirla no la duplica
      f.closest('dialog').addEventListener('close', () => { if (enDuda) o.alCambiar(true).then((ok) => { if (ok) intento = null; }); }, { once: true });
    };
    const consignar = (t, seguir) => {
      if ((!t || Number(t.pendiente) <= 0) && !est?.saldo?.total) return o.avisar(ERRORES.NADA_PENDIENTE, 'mal');
      ventanaConsignar(t, seguir);
    };

    /* ---------- Hacer cierre ----------
       No recibe plata: si falta por consignar lo avisa, y se cierra solo con la razón escrita.
       x: { arriba, nota, funcion, datos, tiqueteCierre(turno), repetir(previo), alAbrir, antes, alGuardar(turno)?: lo que se muestra encima del tiquete, alTerminar }
       repetir(previo, aviso): vuelve a leer la caja y abre otra vez el cierre con lo ya escrito */
    const cerrar = (t, x, aviso = '', previo = {}) => {
      const sc = !!o.sinConsignar, pend = Number(t.pendiente), dif = sc && pend >= 0 ? null : diferencia(pend, plata), debe = sc ? 0 : est?.saldo?.total || 0;
      const { f } = o.abrir(`<h2 id="dlg-t">Hacer cierre</h2>${x.arriba || ''}
        ${sc ? '' : linea('Efectivo esperado', menos(t.debe)) + linea('Ya consignado', plata(t.consignado))}${t.base ? linea('Base: se queda en la caja', plata(t.base)) : ''}
        ${sc && pend >= 0 ? `<div class="cuadre cuadre--ok"><div><b>Efectivo para entregar: ${plata(pend)}</b><p>Es lo cobrado en efectivo, menos los gastos.</p></div></div>` : !dif ? '<div class="cuadre cuadre--ok"><div><b>Todo consignado · queda en $ 0</b></div></div>' : `<div class="cuadre cuadre--${dif.tono}" role="alert"><div><b>${dif.titulo}</b><p>${dif.texto}</p></div></div>
          ${pend > 0 ? '<button type="button" class="btn btn--pet btn--bloque" data-tc-ir>Consignar ahora</button>' : ''}
          <label for="tc-motivo">${pend > 0 ? '¿Por qué no hay plata para consignar?' : '¿De dónde salió esa plata?'}</label><input id="tc-motivo" class="campo" autocomplete="off" maxlength="150" placeholder="Escriba la razón" value="${esc(previo.motivo || '')}">`}
        ${debe ? `<div class="alerta">Además debe ${plata(debe)} de turnos anteriores. Puede cerrar y consignarlos después.</div>` : ''}
        ${x.nota ? `<p class="nota">${x.nota}</p>` : ''}${o.pie(pend > 0 && !sc ? 'Cerrar sin consignar' : 'Hacer cierre')}`, async () => {
        x.antes?.(f); // lo propio de cada puesto; si falta algo, avisa con un error
        const motivo = sc && pend > 0 ? MOTIVO_ENTREGA : escrito(), mal = revisar({ cerrar: true, pendiente: pend, motivo });
        if (mal) { $('#tc-motivo', f).focus(); throw new Error('FALTA_RAZON'); }
        let r;
        try { r = await rpc(x.funcion, { ...x.datos, p_id: t.id, p_consig: null, p_esperado: pend, p_valor: 0, p_saldo: 0, p_medio: null, p_comprobante: '', p_nota: '', p_motivo: motivo }); }
        catch (e) {
          if (cortada(e)) throw new Error('CIERRE_SIN_RESPUESTA');
          if (/VALOR_CAMBIO/.test(e?.message)) { await o.alCambiar(true); x.repetir({ motivo }, true); return false; }
          throw e;
        }
        o.alCambiar(true);
        ver('Turno cerrado', [{ nombre: 'cierre', lista: x.tiqueteCierre(r.turno) }], x.alGuardar ? x.alGuardar(r.turno) : '');
        if (x.alTerminar) $('#dlg').addEventListener('close', () => x.alTerminar(r), { once: true });
        return false;
      });
      const escrito = () => $('#tc-motivo', f)?.value.trim() || '';
      $('[data-tc-ir]', f)?.addEventListener('click', () => consignar(t, () => x.repetir({ motivo: '' }, false)));
      if (aviso) $('.estado', f).textContent = aviso;
      x.alAbrir?.(f);
    };

    /* ---------- Saldo de turnos anteriores ---------- */
    // boton: false cuando ya hay uno de «Consignar» en pantalla; ese también recibe lo de turnos anteriores
    const bloqueSaldo = (actual, boton = true) => {
      const s = est?.saldo; if (!s?.total) return '';
      return `<div class="tarjeta saldo-ant"><b>${esc(textoPendiente(s.total, actual, plata))}</b>${actual > 0 ? linea('En total por consignar', plata(s.total + actual)) : ''}
        ${s.turnos.map((t) => linea(`Turno ${esc(turnoTxt(t))} · ${esc(cuando(t.abierto_en))}`, plata(t.saldo))).join('')}
        ${boton ? '<button type="button" class="btn btn--claro btn--bloque" data-tc-saldo>Consignar</button>' : ''}</div>`;
    };

    // Las de turnos ya cerrados y las que solo pagaron saldo (supabase/93): aquí se sube la foto que faltó y se reimprime
    const bloqueMias = () => !est?.mias?.length ? '' : `<h2 class="t-sec">Mis consignaciones <small>de los últimos 31 días</small></h2>
      <div class="tarjeta lista">${est.mias.map((k) => fila(k, `<button type="button" class="enlace" data-tc-mia="${esc(k.id)}">Reimprimir</button>`)).join('')}</div>`;
    const reimprimir = (k, c) => imprimir(tiquete(k, true, c));

    /* ---------- Administración: verificar, saldos, cierre forzado, base y papel ---------- */
    let panel = null;
    const abrirPanel = async (todas = false) => {
      try { panel = await rpc('turnos_revisar', { p_punto: o.punto, p_todas: todas }); await cargar(); } catch (e) { return o.avisar(o.textoError(e), 'mal'); }
      const adm = !!est?.admin, b = (que, id, t) => `<button type="button" class="enlace" data-tc="${que}" data-id="${esc(id)}">${t}</button>`;
      const acc = (k) => b('copia', k.id, 'Reimprimir') + (!adm || k.anulado ? '' : (k.estado !== 'confirmada' ? b('confirmada', k.id, 'Confirmar') : '') + b('con_diferencia', k.id, 'Con diferencia') + b('anulada', k.id, 'Anular'));
      const { f } = o.abrir(`<h2 id="dlg-t">${o.sinConsignar ? 'Turnos sin cerrar' : 'Consignaciones y saldos'}</h2>${o.sinConsignar ? '' : `
        <h3 class="t-sec">${todas ? 'Últimas consignaciones' : 'Por verificar'}</h3><div class="lista">${panel.consignaciones.map((k) => fila(k, acc(k))).join('') || '<p class="vacio">No hay consignaciones por verificar.</p>'}</div>
        <button type="button" class="enlace" data-tc="${todas ? 'pocas' : 'todas'}">${todas ? 'Ver solo las que faltan por verificar' : 'Ver también las verificadas'}</button>
        <h3 class="t-sec">Saldo por persona</h3><div class="lista">${panel.saldos.map((p) => `<div class="fila"><div class="fila__d"><b>${esc(p.nombre)}</b></div><div class="fila__v"><b>${plata(p.total)}</b></div></div>
          ${p.turnos.map((t) => `<div class="cuenta-l"><span>Turno ${esc(turnoTxt(t))} · ${esc(cuando(t.abierto_en))} ${adm ? b('ajustar', t.turno, 'Ajustar') : ''}</span><b>${plata(t.saldo)}</b></div>`).join('')}`).join('') || '<p class="vacio">Nadie debe plata por consignar.</p>'}</div>
        ${panel.favores?.length ? `<h3 class="t-sec">Gastos que pasaron el efectivo</h3><div class="lista">${panel.favores.map((t) => `<div class="fila fila--caja"><div class="fila__d"><b>${esc(t.nombre)}</b><small>Turno ${esc(turnoTxt(t))} · ${esc(cuando(t.abierto_en))}${t.motivo ? ` · ${esc(t.motivo)}` : ''}</small></div>
          <div class="fila__v"><b>${plata(t.valor)}</b></div>${adm ? `<div class="fila__acc">${b('favor', t.turno, 'Ya se arregló')}</div>` : ''}</div>`).join('')}</div>` : ''}
        <h3 class="t-sec">Turnos sin cerrar</h3>`}<div class="lista">${panel.turnos.map((t) => `<div class="fila fila--caja"><div class="fila__d"><b>${esc(t.nombre)}</b><small>Turno ${esc(turnoTxt(t))} · desde ${esc(cuando(t.abierto_en))}${t.estado === 'en_gracia' ? ' · ya terminó, falta cerrar' : ''}${t.vence_en ? ` · se cierra solo ${esc(cuando(t.vence_en).toLowerCase())}` : ''}</small></div>
          <div class="fila__v"><b>${menos(t.pendiente)}</b></div>${adm ? `<div class="fila__acc">${b('forzar', t.id, 'Forzar cierre')}</div>` : ''}</div>`).join('') || '<p class="vacio">No hay turnos abiertos.</p>'}</div>
        ${!adm ? `<p class="nota">Solo un administrador puede ${o.sinConsignar ? 'forzar un cierre' : 'verificar, anular o ajustar'}.</p>` : `<h3 class="t-sec">Caja y papel</h3>${linea('Base que se queda en la caja', plata(est.base))}${linea('Papel', '80 mm')}${b('config', '', 'Cambiar la base')}`}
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
      if (tc === 'forzar') return o.abrir(`<h2 id="dlg-t">¿Forzar el cierre?</h2><p>El turno se cierra ya, con lo que tenga.${o.sinConsignar ? '' : ' Lo que falte por consignar queda en el saldo de la persona.'}${llen ? ' La lectura final se calcula con lo despachado.' : ''}</p>${motivo('Motivo')}${o.pie('Forzar cierre')}`, async () => {
        await rpc('turnos_forzar_cierre', { p_punto: o.punto, p_turno: id, p_motivo: elMotivo() }); return volver(todas, 'Turno cerrado.');
      }, true);
      if (tc === 'favor') {
        const t = panel.favores.find((y) => y.turno === id);
        return o.abrir(`<h2 id="dlg-t">¿Ya se arregló?</h2><p>En el turno de ${esc(t.nombre)} los gastos pasaron el efectivo por ${plata(t.valor)}. Anótelo cuando ya le devolvió la plata, o si salió de la base. No cambia las ventas ni los gastos.</p>${motivo('¿Cómo se arregló?')}${o.pie('Guardar')}`, async () => {
          await rpc('llen_favor_arreglado', { p_turno: id, p_esperado: Number(t.valor), p_motivo: elMotivo() }); return volver(todas, 'Quedó arreglado.');
        }, true);
      }
      const n = (s) => { const v = soloNum($(s).value); if (v === '') throw new Error('VALOR_NO_VALIDO'); return Number(v); };
      if (tc === 'ajustar') {
        const t = panel.saldos.flatMap((p) => p.turnos).find((y) => y.turno === id);
        const { f } = o.abrir(`<h2 id="dlg-t">Ajustar saldo</h2><p>Úselo cuando ya revisó la novedad. Hoy quedan ${plata(t.saldo)} por consignar de ese turno.</p><label for="tc-q">¿En cuánto debe quedar?</label><input id="tc-q" class="campo campo--num" inputmode="numeric" autocomplete="off" value="0">${motivo('Motivo')}${o.pie('Guardar')}`, async () => {
          await rpc('turnos_ajustar_saldo', { p_punto: o.punto, p_turno: id, p_queda: n('#tc-q'), p_motivo: elMotivo() }); return volver(todas, 'Saldo ajustado.');
        }, true); return conPuntos(f);
      }
      const { f } = o.abrir(`<h2 id="dlg-t">Base de la caja</h2><label for="tc-b">Base que se queda en la caja</label><input id="tc-b" class="campo campo--num" inputmode="numeric" autocomplete="off" value="${num(est.base)}"><p class="nota">Vale desde el próximo turno que se abra.${o.sinConsignar ? '' : ' No se consigna.'}</p>${o.pie('Guardar')}`, async () => {
        await rpc('turnos_configurar', { p_punto: o.punto, p_base: n('#tc-b'), p_ancho: 80 }); return volver(todas, 'Guardado.');
      }, true); conPuntos(f);
    };

    return { cargar, estado: () => est, consignar, cerrar, tiquete, ver, fila, bloqueSaldo, bloqueMias, reimprimir, imprimir, abrirPanel, codigo };
  };

  // Errores que traen un número. Devuelve el texto, o null si no es de aquí
  const textoError = (e, plata) => {
    const m = String(e?.message || '');
    if (m.includes('CONSIGNA_SIN_RESPUESTA')) return SIN_RED;
    if (m.includes('CIERRE_SIN_RESPUESTA')) return CIERRE_SIN_RED;
    let k = /CONSIGNACION_MAYOR pendiente=(-?\d+)/.exec(m); if (k) return `No puede consignar más de lo que falta de este turno: ${plata(k[1])}.`;
    k = /SALDO_MAYOR saldo=(\d+)/.exec(m); return k ? `No puede consignar más de lo que debe de turnos anteriores: ${plata(k[1])}.` : null;
  };

  const api = { MEDIOS, CAJA_FUERTE, MOTIVO_ENTREGA, FRANJAS, ERRORES, franja, vence, revisar, diferencia, textoPendiente, textoError, crear };
  if (nodo) module.exports = api; else raiz.TurnosCaja = api;
})(typeof window !== 'undefined' ? window : globalThis);
