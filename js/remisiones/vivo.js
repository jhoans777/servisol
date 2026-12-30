/* Servisol Group · Servicios: pestaña «En vivo» (gerente y administrador).
   Arriba el resumen, luego lo que necesita atención, el recorrido de cada carro en ruta y los que están quietos. app.js la actualiza cada 30 segundos; las cuentas están en calculos.js. */
(() => {
  'use strict';
  const C = window.RemCalculos;
  const montar = (K) => {
    const { $, $$, esc, num, cuando, hora, hoyStr, plural } = window.Zona, caja = $('#vivo');
    let E = null, verBase = null; // verBase: si el jefe abrió o cerró «En la base», se respeta
    caja.innerHTML = `<div class="al-dia"><span data-al-dia></span><button type="button" class="btn btn--claro btn--chico" data-avisos>${K.ic('campana')}<span>Avisos</span></button><button type="button" class="btn btn--claro btn--chico" data-actualizar>Actualizar</button></div>
      <div id="v-resumen" class="v-res"></div><div id="v-alertas"></div><div class="v-tarjetas" id="v-ruta"></div><div id="v-base" class="pila"></div>
      <button type="button" class="btn btn--claro btn--bloque" data-tab="viaje">Hacer una salida yo mismo</button>`;

    const dato = (a, b) => `<div class="co-l"><span>${a}</span><b>${b}</b></div>`;
    const mantTxt = (m) => ({ sin: 'Sin configurar', al_dia: `Al día · faltan ${num(m.faltan)} km`, proximo: `Faltan ${num(m.faltan)} km`, vencido: `Vencido hace ${num(-m.faltan)} km` }[m.estado]);
    const cuandoFue = (t) => (hoyStr(t) === hoyStr() ? hora(t) : cuando(t)); // de otro día, siempre con la fecha

    /* El carro en ruta: para dónde va, cuánto lleva y qué ha pasado */
    const enRuta = (t) => {
      const s = t.salida, p = t.plan, sigue = p.faltan[0], tel = K.telefono(s.conductor), pasos = t.camino, corto = pasos.length > 5 ? [pasos[0], null, ...pasos.slice(-3)] : pasos;
      const paso = (x) => (x ? `<li class="camino__${x.tipo}"><time>${esc(cuandoFue(x.en))}</time><span>${esc(x.texto)}</span></li>` : `<li class="camino__mas"><time></time><span>y ${plural(pasos.length - 4, 'parada más', 'paradas más')}</span></li>`);
      return `<article class="tarjeta v-t"><header>${K.chapa(t.v.placa)}<span class="v-t__q"><b>${esc(s.conductor_nombre)}</b><small>${t.v.descripcion ? esc(t.v.descripcion) + ' · ' : ''}lleva ${esc(t.lleva)}</small></span></header>
        ${s.conflicto ? '<p class="alerta alerta--mal">Salió sin señal y choca con otra salida abierta.</p>' : ''}
        ${p.total ? `<div class="v-av"><span><b>${num(p.hechas)} de ${num(p.total)}</b> servicios asignados</span><span class="barra" role="img" aria-label="${p.hechas} de ${p.total}"><i style="width:${Math.round(p.hechas / p.total * 100)}%"></i></span></div>` : `<p class="v-av"><b>${plural(t.viajes, 'servicio', 'servicios')}</b></p>`}
        ${sigue ? `<p class="v-va">${sigue.estado === 'en_curso' ? 'Va para' : 'Le sigue'} <b>${esc(sigue.cliente)}</b></p>` : ''}
        <ol class="camino">${corto.map(paso).join('')}</ol>
        <p class="nota nota--0">${t.ultima ? `Último servicio hace ${esc(t.hace)}` : 'Todavía no ha entregado'}${t.unidades.length ? ` · hoy ${t.unidades.map((u) => `${num(u.total)} ${esc(u.unidad)}`).join(' y ')}` : ''}</p>
        <div class="v-acc">${tel ? `<a class="btn btn--pet btn--chico" href="tel:${tel}">${K.ic('llamar')}<span>Llamar</span></a>` : ''}${t.lugar ? `<a class="btn btn--claro btn--chico" href="https://www.google.com/maps?q=${Number(t.lugar.lat)},${Number(t.lugar.lng)}" target="_blank" rel="noopener">${K.ic('mapa')}<span>Última ubicación · ${esc(cuandoFue(t.lugar.en))}</span></a>` : ''}<button type="button" class="btn btn--claro btn--chico" data-sal="${esc(s.id)}">Ver salida</button></div></article>`;
    };
    // Los que no están en ruta: un renglón cada uno
    const quieto = (t) => `<button type="button" class="fila fila--btn" data-carro="${esc(t.v.placa)}">${K.chapa(t.v.placa)}<span class="fila__d"><b>${esc(t.v.descripcion || 'Sin descripción')}</b><small>${t.clase === 'taller' ? esc(t.v.taller_motivo || '') : t.anterior ? `Volvió: ${esc(cuando(t.anterior.volvio_en || t.anterior.salio_en))}` : 'Sin salidas'}</small></span><span class="fila__v"><small>${num(t.v.km)} km</small></span>${K.ic('flecha')}</button>`;
    const grupo = (clase, titulo, cierra) => {
      const l = E.tarjetas.filter((t) => t.clase === clase); if (!l.length) return '';
      return cierra ? `<details class="panel grupo" data-grupo${verBase ?? !E.cuenta.ruta ? ' open' : ''}><summary><h2>${titulo}<small>${plural(l.length, 'carro', 'carros')}</small></h2></summary><div class="lista">${l.map(quieto).join('')}</div></details>`
        : `<section class="panel"><h2>${titulo}<small>${plural(l.length, 'carro', 'carros')}</small></h2><div class="lista">${l.map(quieto).join('')}</div></section>`;
    };
    const verCarro = (t) => {
      const a = t.anterior, { f } = K.abrir(`<h2 id="dlg-t">${esc(K.placaTxt(t.v.placa))}</h2>${t.v.descripcion ? `<p>${esc(t.v.descripcion)}</p>` : ''}${dato('Estado', C.ESTADOS[t.clase])}${t.clase === 'taller' ? dato('Motivo', esc(t.v.taller_motivo)) + dato('Desde', t.v.taller_desde ? esc(cuando(t.v.taller_desde)) : '–') : ''}
        ${dato('Kilometraje', num(t.v.km) + ' km')}${dato('Mantenimiento', mantTxt(t.mant))}${dato('Última salida', a ? `${esc(cuando(a.salio_en))}<small>${esc(a.conductor_nombre)} · ${num(C.recorrido(a))} km</small>` : 'Ninguna')}
        <div class="dlg-acc2">${t.clase === 'inactivo' ? '' : `<button type="button" class="btn btn--claro btn--bloque" data-t>${t.clase === 'taller' ? 'Sacar de mantenimiento' : 'Pasar a mantenimiento'}</button>`}${a ? '<button type="button" class="btn btn--claro btn--bloque" data-a>Ver la última salida</button>' : ''}</div><div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button></div>`, () => false, true);
      $('[data-t]', f)?.addEventListener('click', () => taller(t.v.placa, t.clase !== 'taller')); $('[data-a]', f)?.addEventListener('click', () => K.abrirSal(a));
    };

    const TOPE = 4;
    const pintar = () => {
      K.alDia();
      if (!K.cargado()) { $('#v-ruta').innerHTML = '<p class="vacio">Cargando…</p>'; return; }
      E = C.enVivo({ ...K.vivo(), vehiculos: K.datos().vehiculos }, K.ajustes());
      const abierta = !!$('#v-alertas details')?.open, n = E.alertas.length, r = E.resumen, ruta = E.tarjetas.filter((t) => t.clase === 'ruta');
      $('#v-resumen').innerHTML = `<div><b>${num(E.cuenta.ruta)}</b><span>en ruta</span></div><div><b>${num(r.hechas)}</b><span>${r.hechas === 1 ? 'servicio hoy' : 'servicios hoy'}</span>${r.faltan ? `<small>${r.faltan === 1 ? 'falta' : 'faltan'} ${num(r.faltan)}</small>` : ''}</div><div class="${n ? (E.alertas[0].nivel === 'mal' ? 'v-res--mal' : 'v-res--amb') : 'v-res--ok'}"><b>${num(n)}</b><span>por atender</span></div>`;
      $('#v-alertas').innerHTML = n ? `<section class="panel v-alertas"><h2>Necesita atención</h2><div class="lista">${E.alertas.slice(0, TOPE).map(fila).join('')}</div>
        ${n > TOPE ? `<details${abierta ? ' open' : ''}><summary class="enlace">Ver las otras ${num(n - TOPE)}</summary><div class="lista">${E.alertas.slice(TOPE).map((a, i) => fila(a, i + TOPE)).join('')}</div></details>` : ''}</section>` : '';
      $('#v-ruta').innerHTML = ruta.map(enRuta).join('') || (E.tarjetas.length ? '<p class="tarjeta vacio">Ningún carro está en ruta.</p>' : '<p class="vacio">No hay vehículos. Agréguelos en Ajustes.</p>');
      $('#v-base').innerHTML = grupo('taller', 'En mantenimiento') + grupo('base', 'En la base', true) + (E.cuenta.inactivo ? `<p class="nota nota--0 nota--c">${plural(E.cuenta.inactivo, 'carro inactivo', 'carros inactivos')}. Se ven en Ajustes.</p>` : '');
    };
    const fila = (a, i) => `<button type="button" class="fila fila--btn" data-alerta="${i}"><span class="punto punto--${a.nivel}" aria-hidden="true"></span><span class="fila__d"><b>${esc(a.titulo)}</b><small>${esc(a.texto)}</small></span>${a.ir.placa ? K.chapa(a.ir.placa) : ''}</button>`;
    // Solo cuenta si lo tocó el jefe, no cuando se vuelve a dibujar
    caja.addEventListener('click', (e) => { const s = e.target.closest('[data-grupo]>summary'); if (s) verBase = !s.parentElement.open; });

    const taller = (placa, entra, motivo = '') => K.abrir(entra ? `<h2 id="dlg-t">¿Pasar a mantenimiento?</h2><p>Los conductores no podrán salir en él hasta que usted lo saque.</p><label for="x-motivo">Motivo</label><input id="x-motivo" class="campo" maxlength="200" autocomplete="off" value="${esc(motivo)}">${K.pie('Pasar a mantenimiento')}`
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
      const b = e.target.closest('[data-avisos],[data-alerta],[data-sal],[data-carro]'); if (!b) return;
      if (b.dataset.avisos !== undefined) return K.verAvisos();
      if (b.dataset.alerta) return ir(E.alertas[Number(b.dataset.alerta)]);
      if (b.dataset.sal) return K.abrirSal(salidaDe(b.dataset.sal));
      verCarro(E.tarjetas.find((t) => t.v.placa === b.dataset.carro));
    });
    K.taller = taller;
    return { pintar };
  };
  window.RemVivo = { montar };
})();
