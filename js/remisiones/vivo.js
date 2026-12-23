/* Servisol Group · Remisiones: pestaña «En vivo» (gerente y administrador).
   Todos los vehículos y lo que necesita atención. app.js la actualiza cada 30 segundos; las cuentas están en calculos.js. */
(() => {
  'use strict';
  const C = window.RemCalculos;
  const montar = (K) => {
    const { $, $$, esc, num, cuando, hora, plural } = window.Zona, caja = $('#vivo');
    const TONO = { ruta: 'co', taller: 'mal', base: 'ok', inactivo: '' };
    let filtro = '';
    caja.innerHTML = `<div class="al-dia"><span data-al-dia></span><button type="button" class="btn btn--claro btn--chico" data-actualizar>Actualizar</button></div>
      <div id="v-alertas"></div><div class="v-cuenta" id="v-cuenta" role="group" aria-label="Ver por estado"></div><div class="v-tarjetas" id="v-tarjetas"></div>
      <button type="button" class="btn btn--claro btn--bloque" data-tab="viaje">Hacer una salida yo mismo</button>`;

    const dato = (a, b) => `<div class="co-l"><span>${a}</span><b>${b}</b></div>`;
    const mantTxt = (m) => ({ sin: 'Sin configurar', al_dia: `Al día · faltan ${num(m.faltan)} km`, proximo: `Faltan ${num(m.faltan)} km`, vencido: `Vencido hace ${num(-m.faltan)} km` }[m.estado]);
    const cuerpo = (t) => {
      const s = t.salida, a = t.anterior;
      if (t.clase === 'ruta') return dato('Conductor', esc(s.conductor_nombre)) + dato('Salió', `${esc(cuando(s.salio_en))}<small>lleva ${esc(t.lleva)}</small>`)
        + dato('Última entrega', t.ultima ? `${esc(hora(t.ultima.entregado_en))}<small>${esc(t.ultima.cliente)}</small>` : 'Todavía ninguna') + dato('Entregas de esta salida', num(t.viajes))
        + dato('Entregado hoy', t.unidades.length ? t.unidades.map((u) => `${num(u.total)} ${esc(u.unidad)}`).join('<br>') : '–') + dato('Km al salir', num(s.km_inicial));
      if (t.clase === 'taller') return dato('Motivo', esc(t.v.taller_motivo)) + dato('Desde', t.v.taller_desde ? esc(cuando(t.v.taller_desde)) : '–') + dato('Kilometraje', num(t.v.km) + ' km');
      return dato('Kilometraje', num(t.v.km) + ' km') + dato('Última salida', a ? `${esc(cuando(a.salio_en))}<small>${esc(a.conductor_nombre)} · ${num(C.recorrido(a))} km</small>` : 'Ninguna') + dato('Mantenimiento', mantTxt(t.mant));
    };
    const botones = (t) => `<div class="v-acc">${t.salida ? `<button type="button" class="btn btn--claro btn--chico" data-sal="${esc(t.salida.id)}">Ver salida</button>` : ''}${t.clase === 'taller' ? `<button type="button" class="btn btn--claro btn--chico" data-taller="${esc(t.v.placa)}" data-sale>Sacar de mantenimiento</button>`
      : t.clase === 'base' ? `<button type="button" class="btn btn--claro btn--chico" data-taller="${esc(t.v.placa)}">Pasar a mantenimiento</button>` : ''}</div>`;

    let E = null;
    const pintar = () => {
      K.alDia();
      if (!K.cargado()) { $('#v-tarjetas').innerHTML = '<p class="vacio">Cargando…</p>'; return; }
      E = C.enVivo({ ...K.vivo(), vehiculos: K.datos().vehiculos }, K.ajustes());
      const ver = E.tarjetas.filter((t) => !filtro || t.clase === filtro), abierta = !!$('#v-alertas details')?.open;
      $('#v-alertas').innerHTML = E.alertas.length ? `<section class="panel v-alertas"><h2>Necesita atención<small>${num(E.alertas.length)}</small></h2><div class="lista">${E.alertas.slice(0, 6).map(fila).join('')}</div>
        ${E.alertas.length > 6 ? `<details${abierta ? ' open' : ''}><summary class="enlace">Ver las otras ${num(E.alertas.length - 6)}</summary><div class="lista">${E.alertas.slice(6).map((a, i) => fila(a, i + 6)).join('')}</div></details>` : ''}</section>`
        : '<div class="cuadre cuadre--ok"><div><b>Todo en orden</b><p>No hay nada por revisar.</p></div></div>';
      $('#v-cuenta').innerHTML = Object.entries(C.ESTADOS).filter(([k]) => E.cuenta[k]).map(([k, t]) => `<button type="button" class="chip" data-filtro="${k}" aria-pressed="${filtro === k}">${t}<small>${num(E.cuenta[k])}</small></button>`).join('');
      $('#v-tarjetas').innerHTML = ver.map((t) => `<article class="tarjeta v-t"><header>${K.chapa(t.v.placa)}<span class="badge${TONO[t.clase] ? ' badge--' + TONO[t.clase] : ''}">${C.ESTADOS[t.clase]}</span></header>
        ${t.v.descripcion ? `<p class="nota nota--0">${esc(t.v.descripcion)}</p>` : ''}${t.salida?.conflicto ? '<p class="alerta alerta--mal">Salió sin señal y choca con otra salida abierta.</p>' : ''}${cuerpo(t)}${botones(t)}</article>`).join('') || '<p class="vacio">No hay vehículos. Agréguelos en Ajustes.</p>';
    };
    const fila = (a, i) => `<button type="button" class="fila fila--btn" data-alerta="${i}"><span class="punto punto--${a.nivel}" aria-hidden="true"></span><span class="fila__d"><b>${esc(a.titulo)}</b><small>${esc(a.texto)}</small></span>${a.ir.placa ? K.chapa(a.ir.placa) : ''}</button>`;

    const taller = (placa, entra, motivo = '') => K.abrir(entra ? `<h2 id="dlg-t">¿Pasar a mantenimiento?</h2><p>Los conductores no lo podrán escoger hasta que usted lo saque.</p><label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off" value="${esc(motivo)}">${K.pie('Pasar a mantenimiento')}`
      : `<h2 id="dlg-t">¿Ya está listo?</h2><p>El vehículo vuelve a estar disponible.</p>${K.pie('Sí, ya está listo')}`, async (f) => {
      const m = entra ? $('#x-motivo', f).value.trim() : null; if (entra && m.length < 3) throw new Error('FALTA_MOTIVO');
      await K.rpc('rem_taller', { p_placa: placa, p_entra: entra, p_motivo: m }); K.refrescar(entra ? 'Quedó en mantenimiento.' : 'Vehículo disponible.');
    }, true);
    const salidaDe = (id) => { const v = K.vivo(); return [...v.abiertas, ...v.revisar_salidas, ...v.km].find((s) => s.id === id); };
    const ir = ({ ir: x }) => {
      const v = K.vivo();
      if (x.salida) return K.abrirSal(salidaDe(x.salida));
      if (x.remision) return K.abrirRem(v.revisar_remisiones.find((r) => r.id === x.remision));
      if (x.vehiculo) { K.irA('ajustes'); return K.abrirVehiculo(x.vehiculo); }
      return K.abrirOtro?.(x);
    };
    caja.addEventListener('click', (e) => {
      const b = e.target.closest('[data-filtro],[data-alerta],[data-sal],[data-taller]'); if (!b) return;
      if (b.dataset.filtro) { filtro = filtro === b.dataset.filtro ? '' : b.dataset.filtro; return pintar(); }
      if (b.dataset.alerta) return ir(E.alertas[Number(b.dataset.alerta)]);
      if (b.dataset.sal) return K.abrirSal(salidaDe(b.dataset.sal));
      taller(b.dataset.taller, b.dataset.sale === undefined);
    });
    K.taller = taller;
    return { pintar };
  };
  window.RemVivo = { montar };
})();
