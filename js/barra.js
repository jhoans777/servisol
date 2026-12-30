/* Servisol Group · La barra oscura del personal en el celular: ícono con su nombre debajo, «Más» y la cuenta.
   - Parte de la barra que ya armó js/zona.js (módulos) o js/sesion.js (página principal), así que muestra solo lo que esa persona puede abrir.
   - Hasta 5 accesos caben todos; con más, salen los 4 primeros según ORDEN y el resto queda en «Más».
   - En el computador no cambia nada: css/barra.css muestra una u otra según el ancho. */
(() => {
  'use strict';
  const ORDEN = ['inicio', 'servi10', 'remisiones', 'llenadero', 'parqueadero', 'nomina', 'usuarios', 'portal', 'web'];
  const CORTO = { inicio: 'Inicio', web: 'Página', portal: 'Clientes' }, LARGO = { nomina: 'Empleados y nómina', portal: 'Portal de clientes' };
  const MAS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>';
  // Qué abre cada botón: data-mod en la página principal, el enlace en los módulos
  const clave = (t) => t.dataset.mod || (/#inicio$/.test(t.getAttribute('href')) ? 'inicio' : (t.getAttribute('href') || '').replace(/\.html.*$/, '').replace('index', 'web').replace('entregas', 'remisiones'));
  // Los 5 que caben, o 4 y lo demás en «Más». `extra`: hay algo más que solo cabe en «Más»
  const repartir = (claves, extra = false) => {
    const l = [...claves].sort((a, b) => (ORDEN.indexOf(a) + 1 || 99) - (ORDEN.indexOf(b) + 1 || 99)), n = l.length <= 5 && !extra ? 5 : 4;
    return { arriba: l.slice(0, n), mas: l.slice(n) };
  };
  if (typeof module !== 'undefined') { module.exports = { repartir }; return; }

  const chica = matchMedia('(max-width:700px)');
  let adm = null, boton = null, menu = null, vigia = null, cuenta = null, sitio = null; // sitio: dónde estaba la cuenta en el encabezado
  const abrir = (si) => { if (!menu) return; menu.hidden = !si; boton.setAttribute('aria-expanded', String(si)); };
  // En los módulos la cuenta vive en el encabezado de abajo: en celular sube a la barra
  const ubicar = () => {
    if (cuenta) { if (chica.matches) adm.append(cuenta); else if (sitio.isConnected) sitio.after(cuenta); }
    if (!chica.matches) abrir(false);
  };
  // Antes de volver a dibujar la barra: devuelve la cuenta a su sitio para no perderla
  const soltar = () => {
    vigia?.disconnect(); if (cuenta && sitio.isConnected) { sitio.after(cuenta); sitio.remove(); }
    adm = boton = menu = vigia = cuenta = sitio = null;
  };

  const armar = (barra) => {
    soltar(); adm = barra;
    const de = Object.fromEntries([...adm.querySelectorAll('.adm__tabs .adm__tab')].map((t) => [clave(t), t])), ver = adm.querySelector('.adm__ver');
    const { arriba, mas } = repartir(Object.keys(de), !!ver);
    const copia = (k, clase, texto) => { const c = de[k].cloneNode(true); c.classList.add(clase); if (texto) c.querySelector('span').textContent = texto; return c; };
    const fila = document.createElement('div'); fila.className = 'bm';
    fila.append(...arriba.map((k) => copia(k, 'bm__tab', CORTO[k])));
    if (mas.length || ver) {
      boton = document.createElement('button'); boton.type = 'button'; boton.className = 'adm__tab bm__tab bm__mas'; boton.innerHTML = `${MAS}<span>Más</span>`;
      boton.setAttribute('aria-expanded', 'false'); boton.setAttribute('aria-controls', 'bm-menu');
      menu = document.createElement('div'); menu.className = 'bm__menu'; menu.id = 'bm-menu'; menu.hidden = true;
      menu.append(...mas.map((k) => copia(k, 'bm__op', LARGO[k])));
      if (ver) { const c = ver.cloneNode(true); c.className = 'bm__op'; menu.append(c); }
      fila.append(boton);
      // Resaltado cuando la página de ahora está adentro
      const marcar = () => boton.classList.toggle('bm__mas--aqui', !!menu.querySelector('[aria-current]'));
      marcar(); vigia = new MutationObserver(marcar); vigia.observe(menu, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
      boton.addEventListener('click', () => abrir(menu.hidden));
      menu.addEventListener('click', (e) => { if (e.target.closest('.bm__op')) abrir(false); });
    }
    adm.querySelector('.adm__tabs').after(fila); if (menu) adm.append(menu);
    // El tema, que en estas barras no cabe, pasa al menú de la cuenta
    const suelto = adm.querySelector('[data-tema-btn]'), mc = adm.querySelector('.adm__menu');
    if (suelto && mc) mc.querySelector('[data-salir]').insertAdjacentHTML('beforebegin', '<button type="button" class="bm__tema" data-tema-btn><span class="luna">Modo oscuro</span><span class="sol">Modo claro</span></button>');
    cuenta = document.querySelector('.cab .cuenta');
    if (cuenta) { sitio = document.createComment('cuenta'); cuenta.before(sitio); }
    ubicar();
  };

  chica.addEventListener('change', () => { if (adm) ubicar(); });
  // Antes que los demás: así tocar la cuenta también cierra «Más», y Escape cierra solo el menú
  document.addEventListener('click', (e) => { if (menu && !menu.hidden && !menu.contains(e.target) && !boton.contains(e.target)) abrir(false); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu && !menu.hidden) { e.stopPropagation(); abrir(false); boton.focus(); } }, true);
  window.Barra = { armar, soltar };
})();
