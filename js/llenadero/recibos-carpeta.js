/* Servisol Group · Llenadero: el recibo de cada despacho y las fotos de los comprobantes quedan como imagen en una carpeta
   del computador (Chrome y Edge; gerente y administrador).
   {carpeta}/2027-1/2-1-27/Recibo 0480 - ABC-123 - Empresa.jpg, y «… foto.jpg» (transferencia).
   {carpeta}/2027-1/_Pagos a crédito/Pago 0012 - Empresa - 2-1-27.jpg (el comprobante de pago) y «… foto.jpg». El «_» la deja de primera en Windows.
   El botón de Clientes guarda ahí mismo, y si todavía no hay carpeta la pide.
   - La persona escoge la carpeta una vez y el navegador la recuerda. No es la de los Excel (carpeta.js) y no se sube nada a Supabase.
   - Se guarda solo mientras el Llenadero esté abierto: al abrir, este mes y el pasado; después, hoy y ayer cada 2 minutos.
   - Si una venta se corrige o se anula se hace otra vez su recibo; el archivo viejo se quita SOLO después de guardar el nuevo.
   - La carga histórica («hd…») no lleva recibo. Una foto que ya está solo en Google Drive no se puede traer. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;

  /* ---------- Nombres y qué falta (se prueban con node) ---------- */
  // Lo que Windows no deja poner en un nombre
  const limpio = (t) => String(t ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50).replace(/[. ]+$/, '') || 'Sin nombre';
  const cifra = (n) => String(n).padStart(4, '0');
  const sitio = (fecha) => { const [a, m, d] = fecha.split('-').map(Number); return { mes: `${a}-${m}`, dia: `${d}-${m}-${a % 100}` }; };
  const PAGOS = '_Pagos a crédito';
  // Como se llamaban el primer día (2027-01/02-01-2027): lo que quedó ahí se pasa a la carpeta nueva. Desde entonces se anota dónde quedó
  const sitioViejo = (fecha) => { const [a, m, d] = fecha.split('-'); return { mes: `${a}-${m}`, dia: `${d}-${m}-${a}` }; };
  const sitioDe = (h) => (h.dia ? { mes: h.mes, dia: h.dia } : sitioViejo(h.fecha));
  // x: { clave, tipo: 'venta' | 'pago', numero, fecha, empresa, placa, anulado, foto, r, favor }. Un pago sin número es uno por adelantado
  const nombres = (x) => {
    const s = sitio(x.fecha), pago = x.tipo === 'pago';
    const base = pago ? `${x.numero == null ? `Pago adelantado ${String(x.r.id).slice(0, 4)}` : `Pago ${cifra(x.numero)}`} - ${limpio(x.empresa)} - ${s.dia}` : `Recibo ${cifra(x.numero)} - ${limpio(x.placa)} - ${limpio(x.empresa)}`;
    return { mes: s.mes, dia: pago ? PAGOS : s.dia, recibo: `${base}${x.anulado ? ' ANULADO' : ''}.jpg`, foto: x.foto ? `${base} foto.jpg` : null };
  };
  // Lo que sale en el recibo: si algo de esto cambia, se hace otra vez
  const huella = (x) => (x.tipo === 'pago' ? JSON.stringify([x.numero, x.anulado, x.fecha, x.empresa, Number(x.r.valor_total ?? x.r.valor), x.r.metodo, x.r.referencia, x.r.nota, x.r.motivo_anulacion, Number(x.favor?.valor || 0), x.favor?.estado]) : JSON.stringify([x.numero, x.anulado, x.fecha, x.placa, x.empresa, x.r.conductor, x.r.m3, Number(x.r.valor), x.r.operador, x.r.vale, x.r.creado_en]));
  // hay: nombres que ya están en la carpeta de ese día, en minúscula; antes: lo que se guardó la última vez
  const pendiente = (x, hay, antes) => {
    const n = nombres(x), esta = (y) => hay.has(y.toLowerCase());
    return { recibo: n.recibo && !(antes?.huella === huella(x) && esta(n.recibo)) ? n.recibo : null, foto: n.foto && !(antes?.url === x.foto && esta(n.foto)) ? n.foto : null };
  };
  // Las filas de Supabase → lo que lleva recibo o foto. fotos: Map(id de la venta → ruta)
  const sirve = (ruta) => (ruta && !/^drive:/.test(ruta) ? ruta : null);
  const reunir = (ventas, anulados, pagos, fotos, anticipos = []) => {
    const una = (r, anulado) => ({ clave: `v:${r.id}`, tipo: 'venta', numero: r.numero, fecha: r.fecha, empresa: r.empresa || 'Particular', placa: r.placa, anulado, foto: anulado ? null : sirve(fotos.get(r.id)), r });
    const pago = (r, clave, favor = null) => ({ clave, tipo: 'pago', numero: r.numero ?? null, fecha: r.fecha_pago, empresa: r.empresa, anulado: r.estado === 'anulado', foto: r.estado === 'anulado' ? null : sirve(r.soporte), r, favor });
    const vale = (r) => r?.numero != null && !String(r.id).startsWith('hd');
    return [...ventas.filter(vale).map((r) => una(r, false)), ...anulados.map((a) => a.despacho).filter(vale).map((r) => una(r, true)),
      ...pagos.filter((p) => p.metodo !== 'Nota de ajuste').map((p) => pago(p, `p:${p.id}`, anticipos.find((a) => a.pago_id != null && String(a.pago_id) === String(p.id)))),
      ...anticipos.filter((a) => a.pago_id == null).map((a) => pago(a, `a:${a.id}`))]; // los que sobraron de un pago ya salen en el comprobante de ese pago
  };
  const puros = { limpio, sitioDe, nombres, huella, pendiente, reunir };
  if (nodo) { module.exports = puros; return; }

  /* ---------- El recibo como imagen: lo mismo que sale en el papel de 80 mm, en JPG liviano ---------- */
  const TZ = { timeZone: 'America/Bogota' };
  const real = (t) => (['', 'particular', 'sin registrar'].includes(raiz.Zona.sinTildes(t || '').trim()) ? '' : String(t).trim());
  const lineas = (x) => {
    const C = raiz.LlenComprobantes, r = x.r, senor = real(r.empresa), cond = real(r.conductor);
    const l = raiz.TiqueteTermico.despacho({ numero: cifra(x.numero), fecha: r.fecha.split('-').reverse().join('/'), entrega: C.horaRem(new Date(r.creado_en).toLocaleTimeString('en-GB', { ...TZ, hour: '2-digit', minute: '2-digit' })),
      senor, ciudad: 'Cartagena', conductor: cond === senor ? '' : cond, placa: r.placa, descripcion: 'Suministro de agua', m3: Number(r.m3), valor: Number(r.valor) || 0, observaciones: r.vale || '', despacho: real(r.operador) });
    return x.anulado ? [l[0], { t: 'ANULADO', c: true, n: true }, { raya: true }, ...l.slice(1)] : l;
  };
  // El comprobante de pago: el mismo de Clientes, en hoja carta. Si son varias hojas van una debajo de otra
  const imagenPago = async (x) => {
    const svgs = raiz.LlenEmpresas.papelPago(x.r, x.favor).match(/<svg[\s\S]*?<\/svg>/g), an = 900, al = Math.round(an * 279.4 / 215.9);
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = an; c.height = al * svgs.length;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    for (const [i, s] of svgs.entries()) { const im = new Image(); im.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.replace('<svg ', `<svg width="${an}" height="${al}" `))}`; await im.decode(); g.drawImage(im, 0, i * al, an, al); }
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.65)); if (!b) throw new Error('SIN_IMAGEN');
    return b;
  };
  const imagen = async (x) => {
    if (x.tipo === 'pago') return imagenPago(x);
    const T = raiz.TiqueteTermico, w = T.anchoDe(80), E = 1.25, L = 9, H = 20, M = 14, G = raiz.LOGO_TERMICO;
    const reng = lineas(x).flatMap((y) => (y.logo || y.firma || y.qr ? [] : T.texto([y], w).split('\n').map((t) => ({ t, n: y.n }))));
    const an = w * L + M * 2, aw = 220, ah = Math.round(aw * G.alto / G.ancho), top = M + ah + 10, dib = new Image(); dib.src = G.png; await dib.decode();
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = Math.round(an * E); c.height = Math.round((top + reng.length * H + M) * E);
    g.scale(E, E); g.fillStyle = '#fff'; g.fillRect(0, 0, an, c.height); g.drawImage(dib, (an - aw) / 2, M, aw, ah); g.fillStyle = '#000'; g.textBaseline = 'top';
    reng.forEach((y, i) => { g.font = `${y.n ? 700 : 400} 15px Consolas, "Roboto Mono", monospace`; [...y.t].forEach((ch, j) => g.fillText(ch, M + j * L, top + i * H)); });
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.6)); if (!b) throw new Error('SIN_IMAGEN');
    return b;
  };

  /* ---------- La carpeta ---------- */
  const MODO = { mode: 'readwrite' };
  // ctx: { sb, traerTodo, avisar }
  const iniciar = (ctx) => {
    const { $, esc, plural, rpc, hoyStr } = raiz.Zona, caja = $('#rc-carpeta'), tira = $('#rc-permiso'), enClientes = $('#p-guardar');
    if (!caja) return;
    caja.hidden = false;
    if (typeof raiz.showDirectoryPicker !== 'function' || typeof indexedDB === 'undefined' || matchMedia('(pointer:coarse)').matches) {
      caja.innerHTML = '<h2>Recibos en una carpeta</h2><p class="inf-nota">Para guardar los recibos y comprobantes como imagen en una carpeta, abra el Llenadero en un computador con Chrome o Edge.</p>'; return;
    }
    enClientes.hidden = false;
    const bd = (modo, hacer) => new Promise((ok, mal) => {
      const a = indexedDB.open('servisol-llenadero-recibos', 1);
      a.onupgradeneeded = () => a.result.createObjectStore('carpeta');
      a.onerror = () => mal(a.error);
      a.onsuccess = () => {
        const d = a.result, t = d.transaction('carpeta', modo), r = hacer(t.objectStore('carpeta'));
        t.oncomplete = () => { d.close(); ok(r.result); };
        t.onerror = t.onabort = () => { d.close(); mal(t.error); };
      };
    });
    let mango = null, permiso = 'ninguna', hechos = {}, trabajando = false, otra = false, texto = '', mal = false;
    const lista = () => !!mango && permiso === 'granted';
    const recordar = () => bd('readwrite', (s) => s.put(hechos, 'hechos')).catch((e) => console.warn('[Llenadero] recibos', e));
    const dirDe = async (s) => (await mango.getDirectoryHandle(s.mes, { create: true })).getDirectoryHandle(s.dia, { create: true });
    // Quita un archivo que ya está guardado en otro lado, y su carpeta si quedó vacía (una con algo adentro no se deja borrar)
    const quitar = async (s, nombre) => {
      try {
        const m = await mango.getDirectoryHandle(s.mes), d = await m.getDirectoryHandle(s.dia); await d.removeEntry(nombre);
        if ((await d.keys().next()).done) await m.removeEntry(s.dia);
        if ((await m.keys().next()).done) await mango.removeEntry(s.mes);
      } catch (e) { if (e?.name !== 'NotFoundError' && e?.name !== 'InvalidModificationError') throw e; }
    };
    const escribir = async (dir, nombre, blob) => {
      const a = await dir.getFileHandle(nombre, { create: true }), w = await a.createWritable();
      try { await w.write(blob); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
      if ((await a.getFile()).size !== blob.size) throw new Error('INCOMPLETO');
    };

    /* ---------- Guardar ---------- */
    // completo: desde el primer día del mes pasado; si no, ayer y hoy
    const desde = (completo) => { const [a, m, d] = hoyStr().split('-').map(Number); return new Date(completo ? Date.UTC(a, m - 2, 1) : Date.UTC(a, m - 1, d - 1)).toISOString().slice(0, 10); };
    const leer = async (ini) => {
      const q = (col) => (x) => x.gte(col, ini);
      const [ventas, anulados, pagos, anticipos] = await Promise.all([ctx.traerTodo('llen_despachos', 'creado_en', q('fecha')), ctx.traerTodo('llen_anulados', 'anulado_en', q('fecha')),
        ctx.traerTodo('llen_pagos_credito', 'fecha_pago', q('fecha_pago')), ctx.traerTodo('llen_anticipos', 'fecha_pago', q('fecha_pago'))]);
      const ids = ventas.filter((v) => v.modo === 'Contado' && v.medio === 'Transferencia' && !v.entrega_id).map((v) => v.id), fotos = new Map();
      for (let i = 0; i < ids.length; i += 500) for (const f of await rpc(ctx.sb(), 'llen_fotos_ventas', { p_ids: ids.slice(i, i + 500) }, 20000)) if (f.ver) fotos.set(f.id, f.soporte);
      return reunir(ventas, anulados, pagos, fotos, anticipos);
    };
    const guardar = async (completo) => {
      if (!lista() || !navigator.onLine) return;
      if (trabajando) { otra = otra || completo; return; }
      trabajando = true; pintar();
      let nuevos = 0, malos = 0, corte = '';
      const ronda = async () => {
        const ini = desde(completo), todo = await leer(ini), dirs = new Map(); let van = 0;
        for (const x of todo) { const { mes, dia } = nombres(x), k = `${mes}/${dia}`; if (!dirs.has(k)) dirs.set(k, { s: { mes, dia }, xs: [] }); dirs.get(k).xs.push(x); }
        for (const { s, xs } of dirs.values()) {
          const dir = await dirDe(s), hay = new Set(); for await (const n of dir.keys()) hay.add(n.toLowerCase());
          for (const x of xs) {
            van++;
            const antes = hechos[x.clave], p = pendiente(x, hay, antes); if (!p.recibo && !p.foto) continue;
            if (completo) decir(`Guardando ${van} de ${todo.length}…`);
            const va = { ...(antes || {}), fecha: x.fecha };
            try {
              if (p.recibo) { await escribir(dir, p.recibo, await imagen(x)); va.huella = huella(x); va.recibo = p.recibo; hay.add(p.recibo.toLowerCase()); }
              if (p.foto) { await escribir(dir, p.foto, await raiz.LlenSoporte.bajar(x.foto)); va.url = x.foto; va.foto = p.foto; hay.add(p.foto.toLowerCase()); }
              // Cambió el nombre o el día: el archivo viejo sobra, y el nuevo ya está completo. Para Windows, mayúsculas y minúsculas son el mismo
              for (const k of ['recibo', 'foto']) {
                if (!antes?.[k] || !hay.has(va[k].toLowerCase())) continue;
                const v = sitioDe(antes); if (v.mes !== s.mes || v.dia !== s.dia || antes[k].toLowerCase() !== va[k].toLowerCase()) await quitar(v, antes[k]);
              }
              Object.assign(va, s); nuevos++;
            } catch (e) { if (e?.name === 'NotAllowedError' || /network|failed to fetch/i.test(e?.message || '')) { hechos[x.clave] = va; throw e; } malos++; console.warn('[Llenadero] recibos', x.numero, e); }
            hechos[x.clave] = va;
            if (nuevos % 20 === 0) await recordar();
          }
        }
        if (completo) for (const k of Object.keys(hechos)) if (hechos[k].fecha < ini) delete hechos[k]; // ya no se vuelven a mirar
      };
      try {
        // Con la página abierta en dos pestañas solo escribe una
        if (navigator.locks) await navigator.locks.request('servisol-llenadero-recibos', { ifAvailable: true }, (c) => (c ? ronda() : null)); else await ronda();
      } catch (e) {
        console.warn('[Llenadero] recibos', e);
        if (e?.name === 'NotAllowedError') permiso = 'prompt';
        else corte = e?.name === 'NotFoundError' ? 'No se encontró la carpeta. Si la movió o desconectó la USB, escójala de nuevo.' : 'No se pudo guardar. Se intenta otra vez en unos minutos.';
      }
      await recordar(); trabajando = false;
      const t = new Date().toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }).replace(/\.$/, '');
      if (corte) decir(corte, true);
      else if (malos) decir(`${plural(malos, 'comprobante no se pudo guardar', 'comprobantes no se pudieron guardar')}. Se intenta otra vez en unos minutos.`, true);
      else if (nuevos) decir(`${plural(nuevos, 'comprobante guardado', 'comprobantes guardados')} a las ${t}.`);
      else if (completo || mal || !texto) decir(`Al día a las ${t}.`);
      pintar();
      if (otra) { otra = false; return guardar(true); }
    };

    /* ---------- Desde un toque: el navegador lo exige ---------- */
    const elegir = async () => {
      let h; try { h = await raiz.showDirectoryPicker({ id: 'llenadero-recibos', startIn: 'documents', ...MODO }); } catch (e) { if (e?.name !== 'AbortError') decir('No se pudo usar esa carpeta. Escoja otra.', true); return; }
      if (trabajando) return decir('Está guardando. Espere a que termine y escoja de nuevo.', true);
      const misma = mango && await mango.isSameEntry(h).catch(() => false);
      mango = h; permiso = await h.queryPermission(MODO); if (!misma) hechos = {};
      await bd('readwrite', (s) => { s.put(hechos, 'hechos'); return s.put(h, 'mango'); }).catch(() => {}); // si no se puede recordar, sirve por esta vez
      pintar(); if (permiso !== 'granted') await autorizar(); else await guardar(true);
    };
    const autorizar = async () => { try { permiso = await mango.requestPermission(MODO); } catch { permiso = 'prompt'; } pintar(); await guardar(true); };

    // El botón de Clientes: escoge la carpeta si no hay, pide el permiso si falta, o guarda de una vez
    const desdeClientes = async () => {
      if (trabajando) return ctx.avisar('Ya se está guardando en la carpeta.');
      if (!navigator.onLine) return ctx.avisar('No hay señal: se guarda cuando vuelva.', 'mal');
      decir(''); enClientes.disabled = true;
      try { if (!mango) await elegir(); else if (permiso !== 'granted') await autorizar(); else await guardar(true); } finally { enClientes.disabled = false; }
      if (texto) ctx.avisar(mal ? texto : `${texto} Los pagos están en ${mango.name}, en la carpeta de cada mes, en «${PAGOS}».`, mal ? 'mal' : 'ok');
    };

    /* ---------- En pantalla ---------- */
    const decir = (t, esMal = false) => { texto = t; mal = esMal; const e = $('.estado', caja); if (e) { e.textContent = t; e.classList.toggle('estado--mal', esMal); } };
    const pintar = () => {
      const pide = !!mango && permiso !== 'granted', quieto = trabajando ? ' disabled' : ''; tira.hidden = !pide;
      caja.innerHTML = `<h2>Recibos en una carpeta</h2><p class="inf-nota">${!mango ? 'Escoja una carpeta de este computador. Cada despacho queda ahí como una imagen pequeña, con las fotos de los comprobantes, en una carpeta por día. Los pagos a crédito quedan aparte en cada mes.'
        : `Se guardan en <b>${esc(mango.name)}</b>, en una carpeta por día y otra de pagos a crédito en cada mes. ${pide ? 'El navegador pide permiso otra vez para usarla.' : 'Se guarda solo mientras el Llenadero esté abierto en este computador.'}`}</p>
        <p class="estado${mal ? ' estado--mal' : ''}" role="status">${esc(texto)}</p>
        <div class="rc-b">${pide ? '<button type="button" class="btn btn--pet" data-rc-permiso>Permitir</button>' : mango ? `<button type="button" class="btn btn--claro" data-rc-ya${quieto}>Guardar ahora</button>` : ''}
          <button type="button" class="btn btn--${mango ? 'claro' : 'pet'}" data-rc-elegir${quieto}>${mango ? 'Cambiar carpeta' : 'Escoger carpeta'}</button></div>`;
    };
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rc-elegir],[data-rc-permiso],[data-rc-ya],#p-guardar'); if (!b) return;
      if (b === enClientes) desdeClientes(); else if ('rcElegir' in b.dataset) elegir(); else if ('rcPermiso' in b.dataset) autorizar(); else guardar(true);
    });
    (async () => {
      try { mango = (await bd('readonly', (s) => s.get('mango'))) || null; hechos = (await bd('readonly', (s) => s.get('hechos'))) || {}; permiso = mango ? await mango.queryPermission(MODO) : 'ninguna'; } catch (e) { console.warn('[Llenadero] recibos', e); mango = null; }
      pintar(); await guardar(true);
      // También con la pestaña atrás: por eso no mira si está escondida
      let n = 0; setInterval(() => guardar(++n % 30 === 0), 120000);
    })();
  };
  raiz.LlenRecibos = { ...puros, iniciar, imagen };
})(typeof window !== 'undefined' ? window : globalThis);
