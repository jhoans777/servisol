/* Servisol Group · comportamiento de la página pública.
   Lee el contenido de window.SERVISOL (js/datos.js). */
(async () => {
  // Contenido desde Supabase; si no responde, el de js/datos.js
  const D = await (window.SERVISOL_CARGA || Promise.resolve(window.SERVISOL));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reducir = matchMedia('(prefers-reduced-motion: reduce)');
  const escritorio = matchMedia('(min-width: 1024px)');
  const dos = (n) => String(n).padStart(2, '0');

  /* ---------- Íconos (trazo) ---------- */
  const IC = {
    camion: '<path d="M3 16V7h11v9M14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
    factura: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"/>',
    edificio: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1"/>',
    escudo: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    doc: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h4"/>',
    casco: '<path d="M4 17h16M5 17a7 7 0 0 1 14 0M10 6.5V10M14 6.5V10M9 6.5a3 3 0 0 1 6 0"/>',
    charla: '<path d="M4 5h12v9H9l-4 3v-3H4z"/><path d="M16 9h4v8h-1v3l-3-3h-5v-3"/>',
    gota: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    parqueo: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    surtidor: '<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M7 8h4M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3"/>',
    servicio: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 8"/>',
    correo: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>',
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n] || IC.servicio}</svg>`;
  const icoServicio = { llenadero: 'gota', parqueadero: 'parqueo', estacion: 'surtidor' };
  const waLink = (num, txt) => `https://wa.me/${num}?text=${encodeURIComponent(txt)}`;
  const lineaServicios = () => D.whatsapp.find((w) => w.id === 'servicios') || D.whatsapp[0];

  D.textos = D.textos || {}; D.fotos = D.fotos || {};
  const editando = () => document.documentElement.hasAttribute('data-editando');
  // Puntos de enganche para el editor (js/editor.js), que solo se carga para administradores
  const P = window.SERVISOL_PAGINA = { D, esc };

  /* ---------- Textos y fotos editables ---------- */
  // Solo se aceptan texto, <em> (color de acento), <b>/<strong> y <br>
  const limpiarHTML = (html) => {
    const t = document.createElement('template'); t.innerHTML = String(html);
    const salida = document.createElement('div');
    const copiar = (de, a) => de.childNodes.forEach((n) => {
      if (n.nodeType === 3) a.appendChild(document.createTextNode(n.textContent));
      else if (n.nodeType === 1) {
        const tag = n.tagName === 'I' ? 'EM' : n.tagName === 'STRONG' ? 'B' : n.tagName;
        if (tag === 'BR') a.appendChild(document.createElement('br'));
        else if (tag === 'EM' || tag === 'B') { const e = document.createElement(tag); copiar(n, e); a.appendChild(e); }
        else copiar(n, a);
      }
    });
    copiar(t.content, salida);
    return salida.innerHTML;
  };
  const aplicarTextos = () => $$('[data-txt]').forEach((el) => {
    const v = D.textos[el.dataset.txt];
    if (typeof v === 'string' && v.trim()) el.innerHTML = limpiarHTML(v);
  });
  const fotoValida = (u) => typeof u === 'string' && (/^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\//.test(u) || /^img\/[\w\/.-]+$/.test(u));
  const aplicarFotos = () => $$('img[data-foto]').forEach((img) => {
    const u = D.fotos[img.dataset.foto];
    if (!fotoValida(u)) return;
    img.removeAttribute('srcset'); img.removeAttribute('sizes'); img.src = u;
  });
  aplicarTextos(); aplicarFotos();
  Object.assign(P, { limpiarHTML, aplicarTextos, aplicarFotos });

  $$('[data-ic]').forEach((el) => (el.innerHTML = svg(el.dataset.ic)));
  $('#anio').textContent = new Date().getFullYear();

  /* ---------- Aviso breve ---------- */
  const aviso = $('#aviso');
  let tAviso;
  const avisar = (txt) => {
    aviso.textContent = txt; aviso.hidden = false;
    clearTimeout(tAviso); tAviso = setTimeout(() => (aviso.hidden = true), 3800);
  };
  window.SERVISOL_AVISAR = avisar;

  /* ---------- Encabezado: sección activa ---------- */
  const nav = $('#nav');
  const enlaces = new Map($$('a', nav).map((a) => [a.hash.slice(1), a]));
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    $$('a', nav).forEach((x) => x.removeAttribute('aria-current'));
    const a = enlaces.get(e.target.id); if (!a) return;
    a.setAttribute('aria-current', 'true');
    // en celular el menú es una fila deslizable: deja visible la sección activa
    if (nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: a.offsetLeft - 16, behavior: reducir.matches ? 'auto' : 'smooth' });
  }), { rootMargin: '-45% 0px -50% 0px' });
  $$('main > section[id]').forEach((s) => io.observe(s));

  /* ---------- Entrada al hacer scroll ---------- */
  const elementosRevelar = $$('[data-revelar]');
  if (reducir.matches) {
    elementosRevelar.forEach((el) => el.classList.add('en-vista'));
  } else if (elementosRevelar.length) {
    const ioRevelar = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add('en-vista');
      ioRevelar.unobserve(e.target);
    }), { rootMargin: '0px 0px -10% 0px', threshold: 0.15 });
    elementosRevelar.forEach((el) => ioRevelar.observe(el));
  }

  /* ---------- Menú de WhatsApp (3 áreas) ---------- */
  const pop = $('#wa-pop');
  let disparador = null;
  const cerrarPop = () => { if (pop.hidden) return; pop.hidden = true; disparador?.setAttribute('aria-expanded', 'false'); };
  const abrirPop = (btn) => {
    disparador = btn; pop.hidden = false; btn.setAttribute('aria-expanded', 'true');
    if (escritorio.matches) {
      const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
      const abajo = r.bottom + 10 + h < innerHeight;
      pop.style.left = Math.min(innerWidth - w - 12, Math.max(12, r.left)) + 'px';
      pop.style.top = (abajo ? r.bottom + 10 : r.top - h - 10) + 'px';
      pop.style.transformOrigin = abajo ? 'top left' : 'bottom left';
    }
    pop.querySelector('a')?.focus({ preventScroll: true });
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wa-menu]');
    if (b) { e.stopPropagation(); pop.hidden || disparador !== b ? abrirPop(b) : cerrarPop(); return; }
    if (!pop.contains(e.target)) cerrarPop();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { cerrarPop(); disparador?.focus(); } });
  addEventListener('scroll', () => { if (escritorio.matches) cerrarPop(); }, { passive: true });
  $$('[data-wa-menu]').forEach((b) => { b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false'); });

  /* ---------- Contacto: líneas, correos y pie ---------- */
  // Una tarjeta por área: el correo primero; WhatsApp presente pero discreto
  const icoArea = { gerencia: 'edificio', servicios: 'camion', facturacion: 'factura' };
  const pintarContacto = () => {
    $('#wa-pop-lista').innerHTML = D.whatsapp.map((w) => `
      <li><a href="${waLink(w.numero, w.mensaje)}" target="_blank" rel="noopener">
        <span class="ic">${svg(w.icono || icoArea[w.id])}</span><span><b>${esc(w.area)}</b><small>${esc(w.visible)}</small></span><i aria-hidden="true">→</i></a></li>`).join('');
    $('#lineas').innerHTML = D.correos.map((c) => {
      const w = D.whatsapp.find((x) => x.id === c.id);
      return `
      <li class="linea" data-area="${esc(c.id)}"><span class="linea__ic">${svg(icoArea[c.id] || 'servicio')}</span>
        <span class="linea__txt"><b>${esc(c.area)}</b>
          <a class="linea__correo" href="mailto:${esc(c.correo)}">${esc(c.correo)}</a>
          ${w ? `<small>${esc(w.visible)}</small>` : ''}</span>
        <span class="linea__acc">
          <button type="button" class="l-correo" data-escribir="${esc(c.id)}" aria-label="Escribir un correo a ${esc(c.area)}">${svg('correo')}Escribir</button>
          ${w ? `<a class="l-wa" href="${waLink(w.numero, w.mensaje)}" target="_blank" rel="noopener" aria-label="WhatsApp de ${esc(c.area)}" title="WhatsApp ${esc(w.visible)}"><img src="img/whatsapp.svg" alt="" width="18" height="18"></a>` : ''}
        </span></li>`;
    }).join('');
    $$('#pie-wa > :not(b), #pie-correos > :not(b)').forEach((n) => n.remove());
    $('#pie-wa').insertAdjacentHTML('beforeend', D.whatsapp.map((w) =>
      `<a href="${waLink(w.numero, w.mensaje)}" target="_blank" rel="noopener">${esc(w.area)} · ${esc(w.visible)}</a>`).join(''));
    $('#pie-correos').insertAdjacentHTML('beforeend', D.correos.map((c) => `<a href="mailto:${esc(c.correo)}">${esc(c.correo)}</a>`).join(''));
    const fA = $('#f-area'), antes = fA.value || 'servicios';
    fA.innerHTML = D.correos.map((c) => `<option value="${esc(c.id)}">${esc(c.area)}</option>`).join('');
    fA.value = D.correos.some((c) => c.id === antes) ? antes : D.correos[0]?.id;
    $('#razon').textContent = D.empresa.razonSocial;
    $$('#lineas .linea').forEach((li) => P.decorarLinea?.(li, D.correos.find((c) => c.id === li.dataset.area)));
  };
  pintarContacto();

  /* ---------- Formulario ---------- */
  const fArea = $('#f-area'), fServ = $('#f-servicio');

  const irACotizar = (nombreServicio) => {
    fArea.value = 'servicios';
    if (nombreServicio) fServ.value = nombreServicio;
    $('#contacto').scrollIntoView({ behavior: reducir.matches ? 'auto' : 'smooth' });
    setTimeout(() => $('#f-nombre').focus({ preventScroll: true }), reducir.matches ? 0 : 700);
  };
  // "Escribir": deja elegida esa área en el formulario y lleva al cliente a escribir
  $('#lineas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-escribir]'); if (!b) return;
    fArea.value = b.dataset.escribir;
    const form = $('#form');
    if (!escritorio.matches) form.scrollIntoView({ behavior: reducir.matches ? 'auto' : 'smooth', block: 'start' });
    form.classList.remove('resalta'); void form.offsetWidth; form.classList.add('resalta');
    setTimeout(() => $('#f-nombre').focus({ preventScroll: true }), escritorio.matches || reducir.matches ? 0 : 600);
  });
  $$('[data-cotizar]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); irACotizar(); }));

  const form = $('#form'), estado = $('#f-estado'), enviar = $('#f-enviar');
  const poner = (txt, tipo = '') => { estado.className = 'form__estado ' + tipo; estado.innerHTML = txt; };
  form.addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const req = $$('[required]', form);
    let primero = null;
    req.forEach((el) => {
      const malo = el.type === 'checkbox' ? !el.checked : !el.value.trim() || (el.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.value));
      if (malo) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
      if (malo && !primero) primero = el;
    });
    if (primero) { poner('Revise los campos marcados.', 'error'); primero.focus(); return; }
    if (form.botcheck.checked) return; // robot: no se envía

    const area = D.correos.find((c) => c.id === fArea.value) || D.correos[0];
    const datos = {
      Nombre: form.nombre.value.trim(), Empresa: form.empresa.value.trim() || '—', Correo: form.correo.value.trim(),
      Teléfono: form.telefono.value.trim(), Servicio: fServ.value || '—', Mensaje: form.mensaje.value.trim(),
    };
    const asunto = `Mensaje desde la página · ${area.area}${fServ.value ? ' · ' + fServ.value : ''}`;

    if (!area.clave || area.clave === 'PENDIENTE') {
      const cuerpo = Object.entries(datos).map(([k, v]) => `${k}: ${v}`).join('\n');
      const mailto = `mailto:${area.correo}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
      poner(`El envío directo se activa pronto. Mientras tanto, <a href="${mailto}">envíelo por correo</a> o <a href="${waLink(lineaServicios().numero, lineaServicios().mensaje)}" target="_blank" rel="noopener">escríbanos por WhatsApp</a>.`, 'error');
      return;
    }
    enviar.setAttribute('aria-busy', 'true'); poner('Enviando…');
    try {
      const r = await fetch('https://api.web3forms.com/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ access_key: area.clave, subject: asunto, from_name: 'Página Servisol Group',
          replyto: datos.Correo, botcheck: false, ...datos }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) throw new Error(j.message || 'Error de envío');
      form.reset(); fArea.value = area.id;
      poner('Recibimos su mensaje. Le responderemos pronto.', 'ok');
    } catch {
      poner(`No pudimos enviar el mensaje. Intente de nuevo o <a href="${waLink(lineaServicios().numero, lineaServicios().mensaje)}" target="_blank" rel="noopener">escríbanos por WhatsApp</a>.`, 'error');
    } finally { enviar.removeAttribute('aria-busy'); }
  });

  /* ---------- Catálogo de servicios ---------- */
  // En modo edición se ven también los servicios ocultos (marcados como tal)
  let servicios = [], N = 0;
  const numeros = { 1: 'Un', 2: 'Dos', 3: 'Tres', 4: 'Cuatro', 5: 'Cinco', 6: 'Seis', 7: 'Siete', 8: 'Ocho', 9: 'Nueve', 10: 'Diez', 11: 'Once', 12: 'Doce' };
  const cat = $('#servicios'), zona = $('#cat-zona'), indice = $('#cat-indice');

  const fotoSrc = (s, tam) => /^https:/.test(s.foto) ? s.foto : `img/fotos/${s.foto}${tam}.webp`;
  // Precarga las fotos grandes del catálogo para que la transición no "pise" una imagen a medio cargar
  const fotosCargadas = new Set();
  const precargarFotos = () => servicios.forEach((s) => {
    if (!s.foto || fotosCargadas.has(s.id)) return;
    fotosCargadas.add(s.id);
    const img = new Image(); img.src = fotoSrc(s, '');
  });
  const fotoHTML = (s, tam) => s.foto
    ? `<img src="${esc(fotoSrc(s, tam))}" alt="${esc(s.nombre)}" loading="lazy">`
    : `<div class="sin-foto">${svg(icoServicio[s.id] || 'servicio')}</div>`;
  const precioHTML = (s) => s.precio ? `<strong>$ ${esc(s.precio.valor)}</strong> ${esc(s.precio.unidad || '')}` : '';
  const chips = (s) => `<div class="chips" data-campo="etiquetas">${s.etiquetas.map((t) => `<span>${esc(t)}</span>`).join('')}</div>`;
  const oculto = (s) => (s.visible ? '' : '<span class="oculto-marca">Oculto en la página</span>');

  // Ficha grande
  const ficha = (i) => {
    const s = servicios[i], el = document.createElement('article');
    el.className = 'ficha'; el.dataset.serv = s.id;
    el.innerHTML = `<div class="ficha__foto">${fotoHTML(s, '')}</div>
      <div class="ficha__barra" aria-hidden="true"><i style="transform:scaleX(${(i + 1) / N})"></i></div>
      <div class="ficha__pasos"><button type="button" data-paso="-1" aria-label="Servicio anterior" ${i === 0 ? 'disabled' : ''}>←</button>
        <button type="button" data-paso="1" aria-label="Servicio siguiente" ${i === N - 1 ? 'disabled' : ''}>→</button></div>
      <div class="ficha__panel"><span class="ficha__num">${dos(i + 1)} / ${dos(N)}</span>${oculto(s)}<h3 data-campo="nombre">${esc(s.nombre)}</h3><p data-campo="descripcion">${esc(s.descripcion)}</p>${chips(s)}
        ${s.precio ? `<div class="ficha__precio">${precioHTML(s)}</div>` : ''}</div>`;
    P.decorarFicha?.(el, s, i);
    return el;
  };

  let actual = -1, ultimoCambio = 0, bloqueado = false, temporizador = null;
  const mostrar = (i, forzar) => {
    if ((i === actual && !forzar) || i < 0 || i >= N) return;
    if (bloqueado && !forzar) return; // ignora clics mientras la transición esté activa
    const dir = i > actual ? 1 : -1, previa = zona.lastElementChild;
    // Si venimos de un cambio hace menos de 260ms (scroll rápido entre varios servicios),
    // usamos un fundido corto en vez de la transición completa: evita el "tirón" de cortar
    // a la mitad una animación larga y volver a empezar otra en cada paso del scroll.
    const ahora = performance.now(), rapido = ahora - ultimoCambio < 260;
    ultimoCambio = ahora;
    clearTimeout(temporizador);
    zona.getAnimations({ subtree: true }).forEach((a) => a.finish());
    while (zona.children.length > 1) zona.firstElementChild.remove();
    const nueva = ficha(i); zona.appendChild(nueva);
    // actualiza el índice lateral y la ficha principal en el mismo instante, antes de animar
    actual = i;
    $$('button', indice).forEach((b, k) => b.setAttribute('aria-current', String(k === i)));
    if (forzar) { previa?.remove(); }
    else if (previa) {
      if (reducir.matches || rapido) {
        bloqueado = true;
        nueva.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease' }).finished.then(() => { previa.remove(); bloqueado = false; });
      } else {
        bloqueado = true;
        // la ficha nueva entra como página de catálogo; la anterior se oculta de inmediato (texto)
        // y se funde completa (foto + texto) para que nunca queden dos fichas superpuestas
        nueva.animate([{ clipPath: dir > 0 ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
          { duration: 560, easing: 'cubic-bezier(0.77,0,0.175,1)' });
        $('.ficha__panel', nueva).animate([{ opacity: 0, transform: `translateX(${dir * 24}px)` }, { opacity: 1, transform: 'none' }],
          { duration: 420, delay: 180, easing: 'cubic-bezier(0.23,1,0.32,1)', fill: 'backwards' });
        $('.ficha__panel', previa).style.visibility = 'hidden';
        const salida = previa.animate([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(2px)' }],
          { duration: 260, easing: 'ease', fill: 'forwards' });
        salida.finished.then(() => { previa.remove(); bloqueado = false; }).catch(() => { bloqueado = false; });
        temporizador = setTimeout(() => { if (previa.isConnected) previa.remove(); bloqueado = false; }, 600);
      }
    }
  };

  // Desplazamiento: el catálogo queda fijo y avanza ficha por ficha
  const paso = () => (cat.offsetHeight - innerHeight) / Math.max(1, N - 1);
  const altoFijo = () => { const cs = getComputedStyle(document.documentElement); return parseFloat(cs.getPropertyValue('--enc')) + (parseFloat(cs.getPropertyValue('--adm')) || 0); };
  const inicioCat = () => cat.getBoundingClientRect().top + scrollY - altoFijo();
  let pendiente = false;
  const alDesplazar = () => {
    pendiente = false;
    if (!escritorio.matches || !N) return;
    const avance = scrollY - inicioCat();
    mostrar(Math.min(N - 1, Math.max(0, Math.round(avance / paso()))));
  };
  addEventListener('scroll', () => { if (!pendiente) { pendiente = true; requestAnimationFrame(alDesplazar); } }, { passive: true });
  const irA = (i) => {
    i = Math.min(N - 1, Math.max(0, i));
    scrollTo({ top: inicioCat() + i * paso() + 2, behavior: reducir.matches ? 'auto' : 'smooth' });
    mostrar(i);
  };
  indice.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) irA(+b.dataset.i); });
  zona.addEventListener('click', (e) => { const b = e.target.closest('[data-paso]'); if (b) irA(actual + +b.dataset.paso); });

  // Dibuja todo el catálogo (índice, ficha, lista del celular y opciones del formulario)
  const pintarCatalogo = (irAlId) => {
    servicios = editando() ? D.servicios : D.servicios.filter((s) => s.visible);
    N = servicios.length;
    $('#cat-cuenta').textContent = numeros[N] || N;
    cat.style.setProperty('--n', Math.max(N, 1));
    indice.innerHTML = servicios.map((s, i) =>
      `<li data-serv="${esc(s.id)}"><button type="button" data-i="${i}"${s.visible ? '' : ' class="es-oculto"'}><small>${dos(i + 1)}</small>${esc(s.nombre)}</button></li>`).join('');
    $('#cat-lista').innerHTML = servicios.map((s, i) => `
      <article class="tarjeta" data-serv="${esc(s.id)}">
        <div class="tarjeta__foto">${fotoHTML(s, '-960')}</div>
        <div class="tarjeta__cuerpo"><span class="ficha__num">${dos(i + 1)} / ${dos(N)}</span>${oculto(s)}<h3 data-campo="nombre">${esc(s.nombre)}</h3><p data-campo="descripcion">${esc(s.descripcion)}</p>${chips(s)}
          ${s.precio ? `<div class="ficha__precio">${precioHTML(s)}</div>` : ''}
        </div></article>`).join('');
    $$('#cat-lista .tarjeta').forEach((el, i) => P.decorarTarjeta?.(el, servicios[i], i));
    P.decorarIndice?.(indice);
    const antes = fServ.value;
    fServ.innerHTML = '<option value="">Seleccione (opcional)</option>' +
      D.servicios.filter((s) => s.visible).map((s) => `<option>${esc(s.nombre)}</option>`).join('') + '<option>Otro</option>';
    fServ.value = [...fServ.options].some((o) => o.value === antes) ? antes : '';
    let i = irAlId ? servicios.findIndex((s) => s.id === irAlId) : actual;
    if (i < 0) i = 0;
    if (N) { actual = -1; mostrar(Math.min(i, N - 1), true); precargarFotos(); } else zona.innerHTML = '';
  };
  // Actualiza solo los textos que se repiten (índice, lista y formulario) sin redibujar la ficha que se edita
  const refrescarNombres = () => {
    $$('button', indice).forEach((b, k) => { const s = servicios[k]; if (s) b.lastChild.textContent = s.nombre; });
    $$('#cat-lista .tarjeta').forEach((el, k) => { const s = servicios[k], h = $('h3', el); if (s && document.activeElement !== h) h.textContent = s.nombre; });
    const antes = fServ.value;
    fServ.innerHTML = '<option value="">Seleccione (opcional)</option>' +
      D.servicios.filter((s) => s.visible).map((s) => `<option>${esc(s.nombre)}</option>`).join('') + '<option>Otro</option>';
    fServ.value = antes;
  };
  pintarCatalogo();
  Object.assign(P, { pintarCatalogo, pintarContacto, refrescarNombres, irA });

  // Un solo botón de cotizar: en computador lleva el servicio que se está viendo
  $$('[data-cotizar-cat]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    irACotizar(escritorio.matches && actual >= 0 && servicios[actual]?.visible ? servicios[actual].nombre : '');
  }));
})();

/* ---------- Visitas a la página ----------
   Suma 1 al contador del día (web.web_sumar_visita), una vez por pestaña. No se guarda nada del visitante: ni IP, ni cookies.
   No se cuentan las pruebas en el computador ni el personal con sesión iniciada. Si falla, no pasa nada. */
(() => {
  try {
    const K = 'servisol-visita', { url, clave } = window.SERVISOL_SUPA;
    if (sessionStorage.getItem(K) || /^(localhost|127\.0\.0\.1|\[::1\]|)$/.test(location.hostname)) return;
    if (Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'))) return;
    const sumar = () => {
      sessionStorage.setItem(K, '1');
      fetch(`${url}/rest/v1/rpc/web_sumar_visita`, {
        method: 'POST', body: '{}', keepalive: true,
        headers: { apikey: clave, Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json', 'Content-Profile': 'web' },
      }).catch(() => {});
    };
    if (document.readyState === 'complete') sumar(); else addEventListener('load', sumar, { once: true });
  } catch { /* navegador sin almacenamiento: no se cuenta */ }
})();
