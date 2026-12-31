/* Servisol Group · Servicios: los recibos y las fotos quedan como imagen en una carpeta del computador (Chrome y Edge; gerente y administrador).
   {carpeta}/AA-MM/DD-MM Empresa - No. 5.jpg y, si el conductor tomó foto, «… - No. 5 foto.jpg».
   - La persona escoge la carpeta una vez y el navegador la recuerda. No se sube nada a Supabase.
   - Se guarda solo mientras la página esté abierta: al abrir se pone al día, y después busca lo nuevo cada 2 minutos.
   - Si un servicio se corrige, se reemplaza su recibo; si cambia de nombre, se quita el archivo viejo SOLO después de guardar el nuevo.
   - Borrar fotos de Supabase: administrador, más de 3 meses, y solo las que son iguales byte por byte a las de la carpeta (SQL 106). */
(() => {
  'use strict';
  const TZ = 'America/Bogota';
  const dia = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
  // Lo que Windows no deja poner en un nombre
  const limpio = (t) => String(t ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '') || 'Sin nombre';
  const mesDe = (r) => dia(r.entregado_en).slice(2, 7);
  const base = (r) => { const [, m, d] = dia(r.entregado_en).split('-'); return `${d}-${m} ${limpio(r.cliente)} - No. ${r.numero}`; };
  const nombres = (r) => ({ mes: mesDe(r), recibo: `${base(r)}${r.estado === 'anulada' ? ' ANULADO' : ''}.jpg`, foto: r.foto_entrega_url ? `${base(r)} foto.jpg` : null });
  // Lo que sale impreso: si algo de esto cambia, el recibo se hace otra vez
  const huella = (r) => JSON.stringify([r.numero, r.codigo_provisional, r.estado, r.cliente, r.direccion, r.ciudad, r.conductor_nombre, r.placa, r.items, r.observaciones, r.salio_en, r.entregado_en, r.recibe_nombre, r.recibe_cedula]);
  const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase(); // para Windows es el mismo archivo
  // Qué falta por escribir de un servicio. hay: nombres que ya están en la carpeta del mes, en minúscula; antes: lo que se guardó la última vez
  const pendiente = (r, hay, antes) => {
    const n = nombres(r), esta = (x) => hay.has(x.toLowerCase());
    return { ...n, recibo: antes?.huella === huella(r) && esta(n.recibo) ? null : n.recibo, foto: n.foto && !(antes?.url === r.foto_entrega_url && esta(n.foto)) ? n.foto : null };
  };
  const iguales = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  const montar = (K) => {
    const { $, esc, plural, ocupado, hoyStr } = window.Zona, MODO = { mode: 'readwrite' };
    const caja = $('#h-carpeta'), tira = $('#carpeta-permiso');
    // Con Google Drive conectado (SQL 107) lo guarda Supabase, y este computador ya no escribe en su carpeta
    const enDrive = () => (window.ServisolDrive ? window.ServisolDrive.montar({ sb: K.sb, admin: K.admin, que: 'Los recibos y las fotos', dibujar: (h) => { caja.hidden = false; caja.innerHTML = h; } }) : Promise.resolve(false));
    if (typeof window.showDirectoryPicker !== 'function' || typeof indexedDB === 'undefined' || matchMedia('(pointer:coarse)').matches) { enDrive(); return { revisar: () => {} }; }
    const bd = (modo, hacer) => new Promise((ok, mal) => {
      const a = indexedDB.open('servisol-servicios-carpeta', 1);
      a.onupgradeneeded = () => a.result.createObjectStore('carpeta');
      a.onerror = () => mal(a.error);
      a.onsuccess = () => {
        const d = a.result, t = d.transaction('carpeta', modo), r = hacer(t.objectStore('carpeta'));
        t.oncomplete = () => { d.close(); ok(r.result); };
        t.onerror = t.onabort = () => { d.close(); mal(t.error); };
      };
    });
    let mango = null, permiso = 'ninguna', hechos = {}, trabajando = false, otra = null, texto = '', mal = false;
    const lista = () => !!mango && permiso === 'granted';

    /* ---------- La carpeta ---------- */
    const recordar = () => bd('readwrite', (s) => s.put(hechos, 'hechos')).catch((e) => console.warn('[Servicios] carpeta', e));
    const dirMes = (mes) => mango.getDirectoryHandle(mes, { create: true });
    const escribir = async (dir, nombre, blob) => {
      const a = await dir.getFileHandle(nombre, { create: true }), w = await a.createWritable();
      try { await w.write(blob); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
      if ((await a.getFile()).size !== blob.size) throw new Error('INCOMPLETO');
    };
    const leerArchivo = async (dir, nombre) => { try { return new Uint8Array(await (await (await dir.getFileHandle(nombre)).getFile()).arrayBuffer()); } catch (e) { if (e?.name === 'NotFoundError') return null; throw e; } };
    const bajarFoto = async (ruta) => { const { data, error } = await K.sb.storage.from('rem-evidencias').download(ruta); if (error) throw error; if (!data?.size) throw new Error('ARCHIVO_VACIO'); return data; };

    /* ---------- Guardar ---------- */
    // cuanto: 'nuevo' = 3 días; 'mes' = desde el mes pasado; 'todo' = desde el primer servicio
    const desde = (cuanto) => { if (cuanto === 'todo') return null; if (cuanto === 'nuevo') return new Date(Date.now() - 3 * 864e5).toISOString(); const [a, m] = hoyStr().split('-').map(Number); return new Date(Date.UTC(a, m - 2, 1, 5)).toISOString(); };
    const NIVEL = { nuevo: 0, mes: 1, todo: 2 };
    const guardar = async (cuanto) => {
      if (!lista() || !navigator.onLine) return;
      if (trabajando) { if (!otra || NIVEL[cuanto] > NIVEL[otra]) otra = cuanto; return; }
      trabajando = true; pintar();
      let nuevos = 0, malos = 0, corte = '';
      const ronda = async () => {
        const ini = desde(cuanto);
        const ls = (await K.todas(() => { let q = K.sb.from('rem_remisiones').select('*').order('entregado_en').order('id'); if (ini) q = q.gte('entregado_en', ini); return q; })).filter((r) => r.numero);
        const meses = new Map();
        for (const r of ls) { const m = mesDe(r); if (!meses.has(m)) meses.set(m, []); meses.get(m).push(r); }
        let van = 0;
        for (const [mes, rs] of meses) {
          const dir = await dirMes(mes), hay = new Set(); for await (const n of dir.keys()) hay.add(n.toLowerCase());
          for (const r of rs) {
            van++;
            const antes = hechos[r.id], p = pendiente(r, hay, antes);
            if (!p.recibo && !p.foto) continue;
            if (cuanto !== 'nuevo') decir(`Guardando ${van} de ${ls.length}…`);
            const n = nombres(r), va = { ...(antes || {}), mes };
            try {
              if (p.recibo) { await escribir(dir, n.recibo, await window.RemTiquete.imagen(r, { ajustes: K.ajustes(), archivo: true })); va.huella = huella(r); va.recibo = n.recibo; hay.add(n.recibo.toLowerCase()); }
              if (p.foto) { await escribir(dir, n.foto, await bajarFoto(r.foto_entrega_url)); va.url = r.foto_entrega_url; va.foto = n.foto; hay.add(n.foto.toLowerCase()); }
              // El nombre cambió (corrigieron el cliente o se anuló): sobra el archivo anterior, y el nuevo ya está completo
              for (const k of ['recibo', 'foto']) if (antes?.[k] && p[k] && !(antes.mes === mes && igual(antes[k], va[k]))) await (await dirMes(antes.mes)).removeEntry(antes[k]).catch((e) => { if (e?.name !== 'NotFoundError') throw e; });
              nuevos++;
            } catch (e) { if (e?.name === 'NotAllowedError' || /network|failed to fetch/i.test(e?.message || '')) { hechos[r.id] = va; throw e; } malos++; console.warn('[Servicios] carpeta', r.numero, e); }
            hechos[r.id] = va;
            if (nuevos % 20 === 0) await recordar();
          }
        }
        if (cuanto === 'todo' && !malos) await bd('readwrite', (s) => s.put(hoyStr(), 'todo')).catch(() => {});
      };
      try {
        // Con la página abierta en dos pestañas solo escribe una
        if (navigator.locks) await navigator.locks.request('servisol-servicios-carpeta', { ifAvailable: true }, (c) => (c ? ronda() : null)); else await ronda();
      } catch (e) {
        console.warn('[Servicios] carpeta', e);
        if (e?.name === 'NotAllowedError') permiso = 'prompt';
        else corte = e?.name === 'NotFoundError' ? 'No se encontró la carpeta. Si la movió o desconectó la USB, escójala de nuevo.' : 'No se pudo guardar. Se intenta otra vez en unos minutos.';
      }
      await recordar(); trabajando = false;
      const t = new Date().toLocaleTimeString('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(/\.$/, '');
      if (corte) decir(corte, true);
      else if (malos) decir(`${plural(malos, 'servicio no se pudo guardar', 'servicios no se pudieron guardar')}. Se intenta otra vez en unos minutos.`, true);
      else if (nuevos) decir(`${plural(nuevos, 'servicio guardado', 'servicios guardados')} a las ${t}.`);
      else if (cuanto !== 'nuevo' || mal || !texto) decir(`Al día a las ${t}.`);
      pintar();
      if (otra) { const c = otra; otra = null; return guardar(c); }
    };
    const abrirAlDia = async () => { const u = await bd('readonly', (s) => s.get('todo')).catch(() => null); return guardar(u === hoyStr() ? 'mes' : 'todo'); };

    /* ---------- Desde un toque: el navegador lo exige ---------- */
    const elegir = async () => {
      let h; try { h = await window.showDirectoryPicker({ id: 'servicios-recibos', startIn: 'documents', ...MODO }); } catch (e) { if (e?.name !== 'AbortError') decir('No se pudo usar esa carpeta. Escoja otra.', true); return; }
      if (trabajando) return decir('Está guardando. Espere a que termine y escoja de nuevo.', true);
      const misma = mango && await mango.isSameEntry(h).catch(() => false);
      mango = h; permiso = await h.queryPermission(MODO); if (!misma) hechos = {};
      await bd('readwrite', (s) => { s.put(hechos, 'hechos'); s.delete('todo'); return s.put(h, 'mango'); }).catch(() => {}); // si no se puede recordar, sirve por esta vez
      pintar(); if (permiso !== 'granted') await autorizar(); else await guardar('todo');
    };
    const autorizar = async () => { try { permiso = await mango.requestPermission(MODO); } catch { permiso = 'prompt'; } pintar(); if (lista()) await abrirAlDia(); };

    /* ---------- Borrar de Supabase las fotos viejas (administrador) ---------- */
    const peso = (b) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toLocaleString('es-CO', { maximumFractionDigits: 1 })} MB`);
    const borrarViejas = async (b) => {
      if (trabajando) return decir('Está guardando. Espere a que termine.', true);
      trabajando = true; ocupado(b, true); decir('Buscando fotos de más de 3 meses…');
      const listas = []; let bytes = 0, sin = 0, total = 0;
      try {
        const v = await K.rpc('rem_fotos_viejas'); total = v.total;
        for (const [i, r] of v.fotos.entries()) {
          decir(`Comparando ${i + 1} de ${v.fotos.length} con la carpeta…`);
          try {
            const n = nombres(r), nube = await bajarFoto(r.foto_entrega_url), a = new Uint8Array(await nube.arrayBuffer()), dir = await dirMes(n.mes); let c = await leerArchivo(dir, n.foto);
            if (!c || !iguales(a, c)) { await escribir(dir, n.foto, nube); c = await leerArchivo(dir, n.foto); }
            if (!c || !iguales(a, c)) throw new Error('NO_ES_IGUAL');
            hechos[r.id] = { ...(hechos[r.id] || {}), mes: n.mes, foto: n.foto, url: r.foto_entrega_url }; listas.push(r.foto_entrega_url); bytes += a.length;
          } catch (e) { sin++; console.warn('[Servicios] comparar', r.numero, e); if (e?.name === 'NotAllowedError') { permiso = 'prompt'; throw e; } }
        }
        await recordar();
      } catch (e) { trabajando = false; ocupado(b, false); decir(e?.name === 'NotAllowedError' ? 'El navegador pide permiso otra vez para usar la carpeta.' : K.textoError(e), true); return pintar(); }
      trabajando = false; ocupado(b, false);
      const faltan = sin ? ` ${plural(sin, 'no se pudo comprobar y se queda', 'no se pudieron comprobar y se quedan')} en Supabase.` : '';
      decir(listas.length ? '' : `No hay fotos de más de 3 meses por borrar.${faltan}`, !!sin); pintar();
      if (!listas.length) return;
      K.abrir(`<h2 id="dlg-t">Borrar ${plural(listas.length, 'foto', 'fotos')} de Supabase</h2>
        <p>Son de servicios de hace más de 3 meses y pesan <b>${peso(bytes)}</b>. Ya se comprobó que cada una está igual en <b>${esc(mango.name)}</b>.${faltan}${total > listas.length + sin ? ` Quedan ${total - listas.length - sin} más para la próxima vez.` : ''}</p>
        <div class="alerta">Quedan solo en su carpeta: no se verán más en la página ni en el portal del cliente. No se puede deshacer. Los datos del servicio no se borran.</div>${K.pie('Borrar fotos')}`, async () => {
        let n = 0;
        for (let i = 0; i < listas.length; i += 20) { const { data, error } = await K.sb.storage.from('rem-evidencias').remove(listas.slice(i, i + 20)); if (error) { console.warn('[Servicios] borrar', error); break; } n += (data || []).length; }
        await K.rpc('rem_fotos_viejas'); // anota las que de verdad ya no están
        decir(`${plural(n, 'foto borrada', 'fotos borradas')} de Supabase.${n < listas.length ? ` ${listas.length - n} sin borrar: intente otra vez.` : ''}`, n < listas.length); K.refrescar(`${plural(n, 'foto borrada', 'fotos borradas')} de Supabase.`);
      }, true);
    };

    /* ---------- En pantalla ---------- */
    const decir = (t, esMal = false) => { texto = t; mal = esMal; const e = $('.estado', caja); if (e) { e.textContent = t; e.classList.toggle('estado--mal', esMal); } };
    const pintar = () => {
      const pide = !!mango && permiso !== 'granted'; tira.hidden = !pide; caja.hidden = false;
      caja.innerHTML = `<h2>Recibos en este computador</h2>${K.admin ? '<p class="nota nota--0"><a class="enlace" href="drive.html">Conectar Google Drive</a> para que se guarden sin tener la página abierta.</p>' : ''}<p class="nota nota--0">${!mango ? 'Escoja una carpeta y cada servicio quedará ahí como imagen, con la foto del conductor. Se guarda solo mientras Servicios esté abierto.' : `Carpeta: <b>${esc(mango.name)}</b>${pide ? '' : ' · se guarda solo mientras Servicios esté abierto'}`}</p>
        <p class="estado${mal ? ' estado--mal' : ''}" role="status">${esc(texto)}</p>
        <div class="carpeta__b">${pide ? '<button type="button" class="btn btn--pet" data-c-permiso>Permitir</button>' : mango ? `<button type="button" class="btn btn--claro" data-c-ya${trabajando ? ' disabled' : ''}>Guardar todo ahora</button>` : ''}
          <button type="button" class="btn btn--${mango ? 'claro' : 'pet'}" data-c-elegir${trabajando ? ' disabled' : ''}>${mango ? 'Cambiar carpeta' : 'Escoger carpeta'}</button>
          ${K.admin && lista() ? `<button type="button" class="enlace enlace--rojo" data-c-borrar${trabajando ? ' disabled' : ''}>Borrar de Supabase las fotos viejas</button>` : ''}</div>`;
    };
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c-elegir],[data-c-permiso],[data-c-ya],[data-c-borrar]'); if (!b) return;
      const d = b.dataset; if ('cElegir' in d) elegir(); else if ('cPermiso' in d) autorizar(); else if ('cYa' in d) guardar('todo'); else borrarViejas(b);
    });
    (async () => {
      if (await enDrive()) return;
      try { mango = (await bd('readonly', (s) => s.get('mango'))) || null; hechos = (await bd('readonly', (s) => s.get('hechos'))) || {}; permiso = mango ? await mango.queryPermission(MODO) : 'ninguna'; } catch (e) { console.warn('[Servicios] carpeta', e); mango = null; }
      pintar(); if (lista()) await abrirAlDia();
      // También con la pestaña atrás: por eso no mira si está escondida
      let n = 0; setInterval(() => { guardar(++n % 30 ? 'nuevo' : 'mes'); }, 120000);
    })();
    return { revisar: () => { guardar('mes'); } };
  };
  const api = { montar, limpio, nombres, huella, pendiente, iguales };
  if (typeof module === 'object') module.exports = api; else window.RemCarpeta = api;
})();
