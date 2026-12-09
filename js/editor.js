/* Servisol Group · Editor de la página (solo administradores).
   Se carga cuando el administrador toca "Editar página".
   - Textos con borde amarillo: se escriben ahí mismo.
   - Fotos: botón "Cambiar foto" (se reduce a 1600 px y se sube a Supabase Storage).
   - Catálogo: nombre, descripción, etiquetas, foto, visible, precio, orden, agregar y eliminar.
   - Contacto: área, correo, WhatsApp y clave del formulario de cada línea.
   Nada llega a los clientes hasta "Publicar cambios". La seguridad real está en Supabase:
   solo un administrador activo puede escribir (RLS de web.* y de storage "web"). */
(() => {
  const S = window.SERVISOL_SESION, P = window.SERVISOL_PAGINA, D = P.D;
  const html = document.documentElement;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = P.esc;
  const escritorio = matchMedia('(min-width: 1024px)');
  const editando = () => html.hasAttribute('data-editando');
  const ICO = {
    foto: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 8"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    arriba: '<path d="m6 15 6-6 6 6"/>', abajo: '<path d="m6 9 6 6 6-6"/>',
    basura: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', mas: '<path d="M12 5v14M5 12h14"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICO[n]}</svg>`;

  /* ---------- Cambios pendientes ---------- */
  const cambios = new Set(); // 'txt:clave' | 'foto:clave' | 'serv:id' | 'borrar:id' | 'orden' | 'contacto:id'
  const marcar = (k) => { cambios.add(k); pintarBarra(); };
  addEventListener('beforeunload', (e) => { if (cambios.size) { e.preventDefault(); e.returnValue = ''; } });

  const normalizar = (s) => {
    s.precioValor ??= s.precio?.valor || ''; s.precioUnidad ??= s.precio?.unidad || '';
    s.mostrarPrecio ??= !!s.precio; s.etiquetas ||= [];
    s.precio = s.mostrarPrecio && s.precioValor ? { valor: s.precioValor, unidad: s.precioUnidad } : null;
    return s;
  };
  const servicio = (id) => D.servicios.find((s) => s.id === id);

  /* ---------- Barra inferior: publicar o descartar ---------- */
  document.body.insertAdjacentHTML('beforeend', `
    <div class="guardar" id="guardar" hidden role="region" aria-label="Cambios de la página">
      <span class="guardar__txt" aria-live="polite"></span>
      <button type="button" class="guardar__btn" data-descartar>Descartar</button>
      <button type="button" class="guardar__btn guardar__btn--pub" data-publicar>Publicar cambios</button>
    </div>
    <div class="ed-barra" id="ed-barra" hidden role="toolbar" aria-label="Formato del texto">
      <button type="button" data-fmt="acento" title="Color de acento">Acento</button>
      <button type="button" data-fmt="negrita" title="Negrita"><b>B</b></button>
      <button type="button" data-fmt="deshacer">Deshacer</button>
      <button type="button" data-fmt="listo" class="ok">Listo</button>
    </div>
    <dialog class="ingreso ed-dialogo" id="ed-contacto" aria-labelledby="ed-contacto-t">
      <form class="ingreso__caja" method="dialog" novalidate>
        <button class="ingreso__cerrar" type="button" data-cerrar aria-label="Cerrar">×</button>
        <h2 id="ed-contacto-t">Editar línea de contacto</h2>
        <p class="ed-dialogo__sub">Lo que cambie aquí se ve en la tarjeta, el menú de WhatsApp, el formulario y el pie de página.</p>
        <label for="ec-area">Nombre del área</label><input id="ec-area" required>
        <label for="ec-correo">Correo</label><input id="ec-correo" type="email" autocapitalize="off" spellcheck="false" required>
        <label for="ec-wa">Número de WhatsApp</label><input id="ec-wa" type="tel" inputmode="tel" placeholder="310 000 00 00">
        <label for="ec-clave">Clave del formulario (Web3Forms)</label><input id="ec-clave" autocapitalize="off" spellcheck="false" placeholder="Opcional">
        <p class="ingreso__nota ed-dialogo__nota">Con la clave, los mensajes del formulario llegan directo a este correo. Sin clave, el formulario le ofrece al cliente escribir por correo o WhatsApp.</p>
        <p class="ingreso__estado" role="alert"></p>
        <button class="btn btn--rojo ingreso__btn" type="submit">Guardar en la página</button>
      </form>
    </dialog>
    <input type="file" id="ed-archivo" accept="image/jpeg,image/png,image/webp" hidden>`);
  const barra = $('#guardar'), herr = $('#ed-barra'), dlgC = $('#ed-contacto'), archivo = $('#ed-archivo');

  const pintarBarra = () => {
    const n = cambios.size;
    $('.guardar__txt', barra).innerHTML = n
      ? `<i></i>${n} ${n === 1 ? 'cambio' : 'cambios'} sin publicar`
      : 'Toque un texto con borde amarillo o una foto para cambiarlo';
    $$('.guardar__btn', barra).forEach((b) => (b.disabled = !n));
  };

  /* ---------- Textos de la página ---------- */
  const esCampoServicio = (el) => el.matches('[data-serv] [data-campo="nombre"], [data-serv] [data-campo="descripcion"]');
  const editables = () => $$('[data-txt]');
  const activarTextos = (si) => editables().forEach((el) => {
    if (si) { el.contentEditable = 'true'; el.spellcheck = true; el.title = 'Clic para editar'; }
    else { el.removeAttribute('contenteditable'); el.removeAttribute('title'); }
  });

  let enFoco = null, original = '';
  const ubicarHerr = () => {
    if (!enFoco || herr.hidden) return;
    const r = enFoco.getBoundingClientRect(), h = herr.offsetHeight, w = herr.offsetWidth;
    const tope = (parseFloat(getComputedStyle(html).getPropertyValue('--adm')) || 0) + 8;
    let top = r.top - h - 10; if (top < tope) top = r.bottom + 10;
    herr.style.top = `${Math.max(tope, top)}px`;
    herr.style.left = `${Math.min(innerWidth - w - 8, Math.max(8, r.left))}px`;
  };
  document.addEventListener('focusin', (e) => {
    if (!editando()) return;
    const el = e.target.closest('[data-txt], [data-campo="nombre"][contenteditable], [data-campo="descripcion"][contenteditable]');
    if (!el) return;
    enFoco = el; original = el.innerHTML;
    // el formato (acento, negrita) solo en los textos de la página, no en el catálogo
    $$('[data-fmt="acento"], [data-fmt="negrita"]', herr).forEach((b) => (b.hidden = esCampoServicio(el)));
    herr.hidden = false; ubicarHerr();
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el !== enFoco) return;
    setTimeout(() => {
      if (herr.contains(document.activeElement)) return;
      if (el.matches('[data-txt]')) {
        const limpio = P.limpiarHTML(el.innerHTML);
        if (el.innerHTML !== limpio) el.innerHTML = limpio;
      }
      if (enFoco === el) { enFoco = null; herr.hidden = true; }
    }, 0);
  });
  addEventListener('scroll', ubicarHerr, { passive: true });
  addEventListener('resize', ubicarHerr);
  herr.addEventListener('mousedown', (e) => e.preventDefault()); // no quitar el foco ni la selección
  herr.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]'); if (!b || !enFoco) return;
    const el = enFoco;
    if (b.dataset.fmt === 'acento') document.execCommand('italic');
    if (b.dataset.fmt === 'negrita') document.execCommand('bold');
    if (b.dataset.fmt === 'deshacer') el.innerHTML = original;
    if (b.dataset.fmt !== 'listo') el.dispatchEvent(new Event('input', { bubbles: true }));
    if (b.dataset.fmt === 'listo') el.blur();
  });

  document.addEventListener('input', (e) => {
    if (!editando()) return;
    const el = e.target;
    if (el.matches?.('[data-txt]')) {
      D.textos[el.dataset.txt] = P.limpiarHTML(el.innerHTML).trim();
      marcar('txt:' + el.dataset.txt);
      return;
    }
    const caja = el.closest?.('[data-serv]'); if (!caja) return;
    const s = servicio(caja.dataset.serv); if (!s) return;
    const campo = el.dataset.campo;
    if (campo === 'nombre' || campo === 'descripcion') {
      s[campo] = el.textContent.replace(/\s+/g, ' ').trim();
      if (campo === 'nombre') P.refrescarNombres();
      marcar('serv:' + s.id);
    }
    if (campo === 'precioValor' || campo === 'precioUnidad') { s[campo] = el.value.trim(); normalizar(s); marcar('serv:' + s.id); }
  });
  document.addEventListener('keydown', (e) => {
    if (!editando() || e.key !== 'Enter') return;
    const el = e.target.closest?.('[contenteditable]'); if (!el) return;
    // Mayús + Enter: salto de línea en párrafos; Enter solo: terminar
    if (e.shiftKey && el.tagName === 'P' && el.matches('[data-txt]')) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
    e.preventDefault(); el.blur();
  });
  document.addEventListener('paste', (e) => {
    if (!editando() || !e.target.closest?.('[contenteditable]')) return;
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData?.getData('text/plain') || '').replace(/\s+/g, ' '));
  });

  /* ---------- Fotos ---------- */
  const comprimir = async (file) => {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.82));
    if (blob && blob.type === 'image/webp') return blob;
    return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  };
  const subirFoto = async (nombre, file) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Use una foto JPG, PNG o WebP.');
    const blob = await comprimir(file);
    if (blob.size > 5 * 1024 * 1024) throw new Error('La foto es demasiado pesada aun reducida.');
    const sb = await S.obtenerCliente();
    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    const ruta = `fotos/${nombre.replace(/[^\w-]/g, '')}-${Date.now().toString(36)}.${ext}`;
    const { error } = await sb.storage.from('web').upload(ruta, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
    if (error) throw new Error(/row-level|unauthorized|403/i.test(error.message) ? 'Su sesión no tiene permiso para subir fotos. Vuelva a ingresar.' : 'No se pudo subir la foto. Intente de nuevo.');
    return sb.storage.from('web').getPublicUrl(ruta).data.publicUrl;
  };
  // Pide un archivo y lo entrega a "alListo"
  let alElegir = null;
  const elegirFoto = (btn, alListo) => { alElegir = { btn, alListo }; archivo.value = ''; archivo.click(); };
  archivo.addEventListener('change', async () => {
    const f = archivo.files[0], tarea = alElegir; alElegir = null;
    if (!f || !tarea) return;
    const { btn } = tarea, txt = btn.innerHTML;
    btn.setAttribute('aria-busy', 'true'); btn.innerHTML = `${ic('foto')}Subiendo…`;
    try { await tarea.alListo(f); S.avisar('Foto lista. Publique los cambios para que la vean los clientes.'); }
    catch (err) { S.avisar(err.message || 'No se pudo cambiar la foto.'); }
    finally { if (btn.isConnected) { btn.removeAttribute('aria-busy'); btn.innerHTML = txt; } }
  });

  const botonFoto = (txt = 'Cambiar foto') => `<button type="button" class="ed-foto">${ic('foto')}${txt}</button>`;
  const activarFotos = (si) => {
    $$('.ed-foto--pagina').forEach((b) => b.remove());
    if (!si) return;
    $$('img[data-foto]').forEach((img) => {
      const caja = img.parentElement;
      caja.insertAdjacentHTML('beforeend', botonFoto(img.dataset.foto === 'portada' ? 'Cambiar foto de portada' : 'Cambiar foto'));
      const b = caja.lastElementChild; b.classList.add('ed-foto--pagina');
      b.addEventListener('click', () => elegirFoto(b, async (f) => {
        D.fotos[img.dataset.foto] = await subirFoto(img.dataset.foto, f);
        P.aplicarFotos(); marcar('foto:' + img.dataset.foto);
      }));
    });
  };

  /* ---------- Catálogo ---------- */
  const repintar = (id) => P.pintarCatalogo(id);
  const renumerar = () => D.servicios.forEach((s, i) => (s.orden = (i + 1) * 10));
  const mover = (id, paso) => {
    const i = D.servicios.findIndex((s) => s.id === id), j = i + paso;
    if (i < 0 || j < 0 || j >= D.servicios.length) return;
    const [s] = D.servicios.splice(i, 1); D.servicios.splice(j, 0, s);
    renumerar(); marcar('orden'); repintar(id);
    if (escritorio.matches) P.irA(j);
  };
  const decorar = (el, s, panelSel, fotoSel) => {
    if (!editando()) return;
    normalizar(s);
    const panel = $(panelSel, el);
    $$('[data-campo="nombre"], [data-campo="descripcion"]', panel).forEach((c) => {
      try { c.contentEditable = 'plaintext-only'; } catch { c.contentEditable = 'true'; }
      if (c.contentEditable !== 'plaintext-only') c.contentEditable = 'true';
      c.spellcheck = true; c.title = 'Clic para editar';
    });
    const i = D.servicios.indexOf(s);
    panel.insertAdjacentHTML('beforeend', `
      <div class="ed-serv">
        <button type="button" class="ed-chipbtn" data-ed="etiquetas">${ic('lapiz')}Editar etiquetas</button>
        <div class="ed-tog">
          <label><input type="checkbox" data-ed="visible" ${s.visible ? 'checked' : ''}><i></i>Visible en la página</label>
          <label><input type="checkbox" data-ed="precio" ${s.mostrarPrecio ? 'checked' : ''}><i></i>Mostrar precio</label>
        </div>
        <div class="ed-precio" ${s.mostrarPrecio ? '' : 'hidden'}>
          <label>Valor<input data-campo="precioValor" value="${esc(s.precioValor)}" placeholder="Ej. 350.000" inputmode="decimal"></label>
          <label>Unidad<input data-campo="precioUnidad" value="${esc(s.precioUnidad)}" placeholder="Ej. por viaje"></label>
        </div>
        <div class="ed-acc">
          <button type="button" data-ed="subir" ${i <= 0 ? 'disabled' : ''} aria-label="Mover antes">${ic('arriba')}Antes</button>
          <button type="button" data-ed="bajar" ${i >= D.servicios.length - 1 ? 'disabled' : ''} aria-label="Mover después">${ic('abajo')}Después</button>
          <button type="button" data-ed="borrar" class="ed-peligro">${ic('basura')}Eliminar</button>
        </div>
      </div>`);
    const foto = $(fotoSel, el);
    foto.insertAdjacentHTML('beforeend', botonFoto(s.foto ? 'Cambiar foto' : 'Poner foto'));
    const bf = foto.lastElementChild;
    bf.addEventListener('click', () => elegirFoto(bf, async (f) => {
      s.foto = await subirFoto('servicio-' + s.id, f); marcar('serv:' + s.id); repintar(s.id);
    }));
  };
  P.decorarFicha = (el, s) => decorar(el, s, '.ficha__panel', '.ficha__foto');
  P.decorarTarjeta = (el, s) => decorar(el, s, '.tarjeta__cuerpo', '.tarjeta__foto');

  // Acciones del catálogo (delegadas: las fichas se crean y destruyen al desplazar)
  document.addEventListener('click', (e) => {
    if (!editando()) return;
    const b = e.target.closest('[data-ed]'); if (!b || b.tagName === 'INPUT') return;
    const caja = b.closest('[data-serv]'), s = caja && servicio(caja.dataset.serv);
    if (b.dataset.ed === 'agregar') return agregar();
    if (!s) return;
    if (b.dataset.ed === 'subir') mover(s.id, -1);
    if (b.dataset.ed === 'bajar') mover(s.id, 1);
    if (b.dataset.ed === 'borrar') {
      if (!confirm(`¿Eliminar "${s.nombre}" del catálogo? Si solo quiere esconderlo, use "Visible en la página".`)) return;
      D.servicios.splice(D.servicios.indexOf(s), 1);
      if (s.nuevo) cambios.delete('serv:' + s.id); else { cambios.delete('serv:' + s.id); marcar('borrar:' + s.id); }
      renumerar(); marcar('orden'); repintar();
    }
    if (b.dataset.ed === 'etiquetas') editarEtiquetas(caja, s);
  });
  document.addEventListener('change', (e) => {
    if (!editando()) return;
    const inp = e.target, caja = inp.closest('[data-serv]'), s = caja && servicio(caja.dataset.serv);
    if (!s) return;
    if (inp.dataset.ed === 'visible') { s.visible = inp.checked; marcar('serv:' + s.id); repintar(s.id); }
    if (inp.dataset.ed === 'precio') { s.mostrarPrecio = inp.checked; normalizar(s); marcar('serv:' + s.id); repintar(s.id); }
    if (inp.dataset.campo === 'precioValor' || inp.dataset.campo === 'precioUnidad') repintar(s.id);
  });

  const editarEtiquetas = (caja, s) => {
    const chips = $('[data-campo="etiquetas"]', caja); if (!chips) return;
    chips.outerHTML = `<div class="ed-etiquetas"><input value="${esc(s.etiquetas.join(', '))}" aria-label="Etiquetas separadas por coma" placeholder="Separe las etiquetas con comas"><small>Separe con comas. Enter para guardar.</small></div>`;
    const inp = $('.ed-etiquetas input', caja); inp.focus(); inp.select();
    let hecho = false;
    const guardar = () => {
      if (hecho) return; hecho = true;
      const nuevas = inp.value.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 8);
      if (nuevas.join('|') !== s.etiquetas.join('|')) { s.etiquetas = nuevas; marcar('serv:' + s.id); }
      repintar(s.id);
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } if (e.key === 'Escape') { hecho = true; repintar(s.id); } });
    inp.addEventListener('blur', guardar);
  };

  const agregar = () => {
    const s = normalizar({ id: 's' + Date.now().toString(36), nombre: 'Nuevo servicio', foto: null,
      descripcion: 'Describa el servicio en una o dos frases.', etiquetas: [], visible: true, nuevo: true });
    D.servicios.push(s); renumerar(); marcar('serv:' + s.id); marcar('orden'); repintar(s.id);
    if (escritorio.matches) P.irA(D.servicios.length - 1);
    else $(`#cat-lista [data-serv="${s.id}"]`)?.scrollIntoView({ block: 'center' });
    S.avisar('Servicio agregado. Escriba su nombre y descripción.');
  };

  // Índice: agregar servicio y arrastrar para ordenar
  let arrastrado = null;
  P.decorarIndice = (ol) => {
    $('#ed-agregar')?.remove();
    if (!editando()) return;
    ol.insertAdjacentHTML('afterend', `<button type="button" class="ed-agregar" id="ed-agregar" data-ed="agregar">${ic('mas')}Agregar servicio<small>· arrastre para ordenar</small></button>`);
    $('#cat-lista').insertAdjacentHTML('beforeend', `<button type="button" class="ed-agregar" data-ed="agregar">${ic('mas')}Agregar servicio</button>`);
    $$('li', ol).forEach((li) => {
      li.draggable = true;
      li.addEventListener('dragstart', (e) => { arrastrado = li.dataset.serv; li.classList.add('arrastrando'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', arrastrado); });
      li.addEventListener('dragend', () => { li.classList.remove('arrastrando'); $$('.sobre', ol).forEach((x) => x.classList.remove('sobre')); });
      li.addEventListener('dragover', (e) => { if (!arrastrado) return; e.preventDefault(); li.classList.add('sobre'); });
      li.addEventListener('dragleave', () => li.classList.remove('sobre'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        const de = D.servicios.findIndex((s) => s.id === arrastrado), a = D.servicios.findIndex((s) => s.id === li.dataset.serv);
        const id = arrastrado; arrastrado = null;
        if (de < 0 || a < 0 || de === a) return;
        const [s] = D.servicios.splice(de, 1); D.servicios.splice(a, 0, s);
        renumerar(); marcar('orden'); repintar(id); P.irA(a);
      });
    });
  };

  /* ---------- Contacto ---------- */
  let areaEditando = null;
  const formatoCel = (d) => d.replace(/^(\d{3})(\d{3})(\d{2})(\d{2})$/, '$1 $2 $3 $4');
  P.decorarLinea = (li, c) => {
    if (!editando() || !c) return;
    li.insertAdjacentHTML('beforeend', `<button type="button" class="ed-linea" aria-label="Editar ${esc(c.area)}">${ic('lapiz')}Editar</button>`);
    li.lastElementChild.addEventListener('click', () => abrirContacto(c.id));
  };
  const abrirContacto = (id) => {
    const c = D.correos.find((x) => x.id === id), w = D.whatsapp.find((x) => x.id === id);
    areaEditando = id;
    $('#ec-area').value = c.area; $('#ec-correo').value = c.correo;
    $('#ec-wa').value = w ? w.visible : ''; $('#ec-clave').value = c.clave && c.clave !== 'PENDIENTE' ? c.clave : '';
    $('.ingreso__estado', dlgC).textContent = '';
    dlgC.showModal(); $('#ec-area').focus();
  };
  dlgC.addEventListener('click', (e) => { if (e.target === dlgC || e.target.closest('[data-cerrar]')) dlgC.close(); });
  $('form', dlgC).addEventListener('submit', (e) => {
    e.preventDefault();
    const err = (t) => { $('.ingreso__estado', dlgC).textContent = t; };
    const area = $('#ec-area').value.trim(), correo = $('#ec-correo').value.trim().toLowerCase();
    const cel = $('#ec-wa').value.replace(/\D/g, '').replace(/^57(?=\d{10}$)/, ''), clave = $('#ec-clave').value.trim();
    if (area.length < 3) return err('Escriba el nombre del área.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return err('Escriba un correo válido.');
    if (cel && !/^3\d{9}$/.test(cel)) return err('El WhatsApp debe ser un celular de 10 dígitos que empiece por 3.');
    if (clave && !/^[0-9a-f-]{36}$/i.test(clave)) return err('La clave de Web3Forms tiene 36 caracteres (letras, números y guiones).');
    const c = D.correos.find((x) => x.id === areaEditando);
    Object.assign(c, { area, correo, clave: clave || 'PENDIENTE' });
    let w = D.whatsapp.find((x) => x.id === areaEditando);
    if (cel) {
      if (!w) { w = { id: c.id, area, mensaje: `Hola, escribo desde la página de Servisol Group (${area}).` }; D.whatsapp.push(w); }
      Object.assign(w, { numero: '57' + cel, visible: formatoCel(cel) });
    } else if (w) D.whatsapp.splice(D.whatsapp.indexOf(w), 1);
    marcar('contacto:' + c.id); dlgC.close(); P.pintarContacto();
    S.avisar('Contacto actualizado en la página. Publique para guardarlo.');
  });

  /* ---------- Publicar y descartar ---------- */
  const fila = (s) => ({
    id: s.id, orden: s.orden, nombre: s.nombre || 'Servicio', foto: s.foto || null, descripcion: s.descripcion || '',
    etiquetas: s.etiquetas, precio_valor: s.precioValor || null, precio_unidad: s.precioUnidad || null,
    mostrar_precio: !!s.mostrarPrecio, visible: !!s.visible, actualizado_en: new Date().toISOString(),
  });
  const publicar = async () => {
    const btn = $('[data-publicar]', barra); S.ocupado(btn, true);
    try {
      const sb = await S.obtenerCliente();
      const k = [...cambios], hay = (p) => k.some((x) => x.startsWith(p));
      const ahora = new Date().toISOString(), ajustes = [];
      if (hay('txt:')) ajustes.push({ clave: 'textos', valor: D.textos, actualizado_en: ahora });
      if (hay('foto:')) ajustes.push({ clave: 'fotos', valor: D.fotos, actualizado_en: ahora });
      if (hay('contacto:')) ajustes.push({ clave: 'correos', valor: D.correos, actualizado_en: ahora }, { clave: 'whatsapp', valor: D.whatsapp, actualizado_en: ahora });
      if (ajustes.length) { const { error } = await sb.from('ajustes').upsert(ajustes); if (error) throw error; }
      renumerar();
      const filas = (hay('orden') ? D.servicios : D.servicios.filter((s) => cambios.has('serv:' + s.id))).map(fila);
      if (filas.length) { const { error } = await sb.from('servicios').upsert(filas); if (error) throw error; }
      const borrar = k.filter((x) => x.startsWith('borrar:')).map((x) => x.slice(7));
      if (borrar.length) { const { error } = await sb.from('servicios').delete().in('id', borrar); if (error) throw error; }
      D.servicios.forEach((s) => delete s.nuevo);
      cambios.clear(); pintarBarra();
      S.avisar('Cambios publicados. Los clientes ya los ven.');
    } catch (err) {
      S.avisar(/JWT|expired|401|42501|row-level/i.test(err?.message || err?.code || '')
        ? 'Su sesión venció o no tiene permiso. Vuelva a ingresar; sus cambios siguen en pantalla.'
        : 'No se pudo publicar. Revise la conexión e intente de nuevo.');
    } finally { S.ocupado(btn, false); }
  };
  barra.addEventListener('click', (e) => {
    if (e.target.closest('[data-publicar]')) publicar();
    if (e.target.closest('[data-descartar]') && confirm('¿Descartar todos los cambios sin publicar?')) { cambios.clear(); location.reload(); }
  });

  /* ---------- Entrar y salir del modo edición ---------- */
  let cargado = false;
  const cargarDatos = async () => {
    // El administrador ve también los servicios ocultos y siempre lo último guardado
    const sb = await S.obtenerCliente();
    const [sv, aj] = await Promise.all([
      sb.from('servicios').select('*').order('orden'),
      sb.from('ajustes').select('clave, valor'),
    ]);
    if (sv.error || aj.error) throw sv.error || aj.error;
    if (sv.data.length) D.servicios.splice(0, D.servicios.length, ...sv.data.map(window.SERVISOL_MAPEAR));
    const a = Object.fromEntries(aj.data.map((x) => [x.clave, x.valor]));
    D.textos = a.textos || D.textos || {}; D.fotos = a.fotos || D.fotos || {};
    if (a.correos) D.correos = a.correos; if (a.whatsapp) D.whatsapp = a.whatsapp; if (a.empresa) D.empresa = a.empresa;
    D.servicios.forEach(normalizar);
    P.aplicarTextos(); P.aplicarFotos();
  };

  const entrar = async () => {
    if (!cargado) { await cargarDatos(); cargado = true; }
    html.setAttribute('data-editando', '');
    activarTextos(true); activarFotos(true);
    P.pintarCatalogo(); P.pintarContacto();
    barra.hidden = false; pintarBarra();
    return true;
  };
  const salir = async () => {
    if (cambios.size) {
      if (!confirm(`Tiene ${cambios.size} ${cambios.size === 1 ? 'cambio' : 'cambios'} sin publicar. ¿Salir y descartarlos?`)) return false;
      cambios.clear(); location.reload(); return false;
    }
    document.activeElement?.blur?.();
    html.removeAttribute('data-editando');
    activarTextos(false); activarFotos(false);
    $$('.ed-agregar').forEach((b) => b.remove());
    herr.hidden = true; barra.hidden = true;
    P.pintarCatalogo(); P.pintarContacto();
    return true;
  };

  window.SERVISOL_EDITOR = { entrar, salir, cambios: () => cambios.size };
})();
