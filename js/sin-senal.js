/* Servisol Group · Llenadero y Parqueadero sin señal: lo que está guardado en este equipo y falta por enviar.
   Es el mismo sistema de Servicios (js/remisiones/cola.js), aparte para no tocarlo. Va después de zona.js y antes del app.js de cada página.
   Cada cosa es un renglón { k, usuario, t, hecho, origen, sinRed, error, … }:
     k        identificador único (UUID); el servidor lo usa para no guardar dos veces lo mismo
     hecho    la hora real en que se hizo, en hora de Colombia
     origen   'turno' (empleado) o 'administracion' (administrador o gerente sin turno, supabase/84)
     sinRed   se hizo sin internet, o el envío no alcanzó a llegar
     error    el servidor contestó que no: se queda aquí hasta que llegue o quede en la bandeja de revisión (supabase/86)
   Se guarda en IndexedDB. Si el navegador no lo permite, en localStorage. Aparte va la «foto» con lo último que se vio con internet.
   Regla: lo que se hizo sin señal NUNCA se borra de aquí sin que el servidor lo haya recibido. */
(function (raiz) {
  'use strict';
  /* ---------- Reglas (sin pantalla; pruebas/sin-senal.test.js) ---------- */
  // Llenadero: placas → despachos → gastos. Parqueadero: todo como se hizo, porque un carro puede salir y volver a entrar en el mismo corte
  const PESO = { placa: 0, placaBorrar: 0, nombre: 0, gasto: 2, gastoBorrar: 2, entrada: 0, salida: 0 };
  const peso = (op) => PESO[op.t] ?? 1;
  const ordenar = (l) => [...l].sort((a, b) => peso(a) - peso(b) || a.n - b.n);
  // De qué registro es cada cosa: la corrección o la anulación de un despacho espera si el despacho no ha podido subir
  const sujeto = (op) => op.d?.id || op.id || null;
  const siguiente = (ops) => {
    const malos = new Set();
    for (const op of ordenar(ops)) {
      if (!op.error && !malos.has(sujeto(op))) return op;
      if (op.error && sujeto(op)) malos.add(sujeto(op));
    }
    return null;
  };
  const deRls = (e) => /row-level security/i.test(e?.message || ''); // el servidor sí contestó: esa persona no puede tocar esa fila
  const sesionVencida = (e) => !deRls(e) && (['PGRST301', 'PGRST302', 'PGRST303', '42501'].includes(e?.code) || e?.status === 401 || /jwt expired|refresh token/i.test(e?.message || ''));
  // ¿El servidor contestó que no? Sin red, tiempo agotado, sesión vencida o servidor caído no es un no
  const rechazo = (e) => !!e?.code && !sesionVencida(e) && (deRls(e) || /^(P0001|X|2[23]|42|PGRST[12])/.test(e.code));
  const faltaInstalar = (e) => ['PGRST202', 'PGRST205', '42P01'].includes(e?.code);
  const uuid = () => raiz.crypto.randomUUID();
  // Hora de Colombia (siempre UTC − 5), con segundos y zona: 2026-12-24T18:05:09.120-05:00
  const ahora = (t = Date.now()) => new Date(t - 5 * 36e5).toISOString().replace('Z', '-05:00');
  // Código provisional para el recibo: sin letras ni números que se confundan
  const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codigo = (usados = []) => { for (;;) { const c = 'OFF-' + [...raiz.crypto.getRandomValues(new Uint8Array(4))].map((x) => LETRAS[x % 32]).join(''); if (!usados.includes(c)) return c; } };

  /* ---------- Guardado ---------- */
  const crear = (base) => {
    const PRE = `sinsenal_${base}_`; // no empieza por llen_ ni parq_: al cerrar sesión esas se borran
    let bd = null, yo = '', mem = [], ajenas = 0;
    const quitadas = new Set();
    const abrirBd = () => new Promise((ok) => {
      try {
        const p = raiz.indexedDB.open('servisol_' + base, 1);
        p.onupgradeneeded = () => { p.result.createObjectStore('cola', { keyPath: 'k' }); p.result.createObjectStore('foto', { keyPath: 'k' }); };
        p.onsuccess = () => { p.result.onversionchange = () => p.result.close(); ok(p.result); };
        p.onerror = p.onblocked = () => ok(null);
      } catch { ok(null); }
    });
    const hacer = (tienda, modo, f) => new Promise((ok, mal) => {
      const t = bd.transaction(tienda, modo), p = f(t.objectStore(tienda));
      t.oncomplete = () => ok(p?.result); t.onerror = t.onabort = () => mal(t.error || new Error('No se pudo guardar en este equipo'));
    });
    const local = (k) => `${PRE}${yo}_${k}`;
    const deLocal = () => Object.keys(raiz.localStorage).filter((k) => k.startsWith(local(''))).map((k) => { try { return JSON.parse(raiz.localStorage.getItem(k)); } catch { return null; } }).filter((x) => x?.k);
    // Primero en localStorage, que es inmediato: si cierran la página en ese instante no se pierde. Luego pasa a IndexedDB y se quita de allá
    const escribir = async (op) => {
      let ya = false;
      try { raiz.localStorage.setItem(local(op.k), JSON.stringify(op)); ya = true; } catch {}
      if (!bd) { if (!ya) throw new Error('No se pudo guardar en este equipo'); return; }
      try { await hacer('cola', 'readwrite', (s) => s.put(op)); raiz.localStorage.removeItem(local(op.k)); }
      catch (e) { if (!ya) throw e; }
    };
    const porN = (l) => l.sort((a, b) => a.n - b.n);
    const releer = async () => {
      const antes = new Set(mem.map((x) => x.k)), l = new Map(deLocal().map((x) => [x.k, x]));
      if (bd) { const todas = await hacer('cola', 'readonly', (s) => s.getAll()); ajenas = todas.filter((x) => x.usuario !== yo).length; todas.filter((x) => x.usuario === yo).forEach((x) => l.set(x.k, x)); }
      mem.forEach((x) => { if (!antes.has(x.k)) l.set(x.k, x); }); // lo que se guardó mientras se leía
      mem = porN([...l.values()].filter((x) => !quitadas.has(x.k))); return mem;
    };
    const abrir = async (usuario) => {
      yo = usuario; bd = bd || (raiz.indexedDB ? await abrirBd() : null);
      if (bd) for (const op of deLocal()) await escribir(op);
      raiz.navigator?.storage?.persist?.().catch(() => {}); // que el equipo no lo borre por falta de espacio
      return releer();
    };
    let ultima = 0;
    // Entra a la lista de una vez; la promesa termina cuando ya quedó guardado
    const poner = (x) => {
      ultima = Math.max(ultima + 1, Date.now(), ...mem.map((x) => x.n + 1)); // aunque atrasen el reloj del equipo, lo nuevo va después
      const op = { k: uuid(), hecho: ahora(), ...x, n: ultima, usuario: yo };
      mem = [...mem, op];
      return escribir(op).then(() => op);
    };
    const cambiar = async (k, x) => { const op = mem.find((o) => o.k === k); if (!op) return; Object.assign(op, x); await escribir(op); };
    const quitar = async (k) => { quitadas.add(k); mem = mem.filter((x) => x.k !== k); if (bd) await hacer('cola', 'readwrite', (s) => s.delete(k)); raiz.localStorage.removeItem(local(k)); };
    // Un solo envío a la vez, aunque haya dos pestañas abiertas
    const solo = (f) => (raiz.navigator?.locks ? raiz.navigator.locks.request(`servisol-${base}-cola`, f) : f());
    // La foto: lo último que se vio con internet. Si no cabe o no se puede, no pasa nada
    const guardarFoto = async (d) => { try { if (bd) await hacer('foto', 'readwrite', (s) => s.put({ k: yo, en: Date.now(), d })); } catch (e) { console.warn('[Sin señal] foto:', e); } };
    const foto = async () => { try { return bd ? (await hacer('foto', 'readonly', (s) => s.get(yo))) || null : null; } catch { return null; } };
    const borrarFoto = async () => { try { if (bd) await hacer('foto', 'readwrite', (s) => s.delete(yo)); } catch {} };
    return { abrir, releer, poner, cambiar, quitar, solo, foto, guardarFoto, borrarFoto, lista: () => mem, ajenas: () => ajenas };
  };

  /* ---------- Pantalla ---------- */
  // La franja de arriba. o: { sinRed, n, retenidos: [texto], vencida, ajenas, texto }
  const franja = (el, o) => {
    const { esc, plural } = raiz.Zona, p = [];
    if (o.sinRed || o.n) p.push(`<div class="alerta${o.sinRed ? '' : ' alerta--info'}"><b>${o.sinRed ? o.texto + ' ' : ''}Pendientes por enviar: ${o.n}.</b>${o.n ? '<button type="button" class="enlace" data-ss-enviar>Enviar ahora</button>' : ''}</div>`);
    if (o.vencida) p.push('<div class="alerta alerta--mal">Su sesión se venció. Lo guardado en este equipo no se pierde.<button type="button" class="enlace" data-ss-entrar>Entrar otra vez</button></div>');
    if (o.retenidos.length) p.push(`<div class="alerta alerta--mal"><b>El servidor no recibió ${plural(o.retenidos.length, 'registro', 'registros')}.</b> ${o.retenidos.map(esc).join(' · ')}<br>Sigue guardado aquí.<button type="button" class="enlace" data-ss-reintentar>Reintentar</button>${o.soltar ? '<button type="button" class="enlace" data-ss-soltar>Ya lo corregí</button>' : ''}</div>`);
    if (o.ajenas) p.push(`<div class="alerta">En este equipo hay ${plural(o.ajenas, 'registro', 'registros')} de otra persona por enviar. Se envían cuando esa persona entre aquí con su cuenta.</div>`);
    const h = p.join('');
    if (el.dataset.x !== h) { el.innerHTML = h; el.dataset.x = h; }
    el.hidden = !h;
  };

  /* Bandeja de revisión (solo administrador y gerente): lo que se hizo sin señal y el servidor no pudo guardar.
     o: { punto, rpc, abrir, pie, textoError, el (donde sale el aviso) } */
  const TIPOS = { entrada: 'Entrada', salida: 'Salida', desp: 'Despacho', despCorregir: 'Corrección de un despacho', despAnular: 'Anulación de un despacho', gasto: 'Gasto', gastoBorrar: 'Quitar un gasto', placa: 'Placa nueva', turno: 'Lectura del medidor' };
  const bandeja = (o) => {
    const { esc, cuando, plata, plural, num } = raiz.Zona;
    let lista = [];
    const pintar = () => { o.el.hidden = !lista.length; o.el.innerHTML = lista.length ? `<div class="alerta"><b>${plural(lista.length, 'registro hecho', 'registros hechos')} sin señal por revisar.</b><button type="button" class="enlace" data-ss-revisar>Revisar</button></div>` : ''; };
    const cargar = async () => { try { lista = (await o.rpc('sin_senal_lista', { p_punto: o.punto })) || []; pintar(); } catch (e) { if (!faltaInstalar(e) && raiz.navigator.onLine) console.warn('[Sin señal] bandeja:', e); } };
    const detalle = (x) => {
      const d = x.datos || {}, v = d.cobrado ?? d.valor;
      return [TIPOS[x.tipo] || x.tipo, x.placa || d.concepto, d.m3 && `${num(d.m3)} m³`, d.ini != null && d.fin != null && `medidor ${num(d.ini)} a ${num(d.fin)}`, v != null && plata(v), d.modo, d.medio, x.codigo].filter(Boolean).join(' · ');
    };
    const ver = () => {
      const x = lista[0]; if (!x) return;
      o.abrir(`<h2 id="dlg-t">Revisar lo hecho sin señal</h2><p><b>${esc(detalle(x))}</b></p>
        <p>${esc(cuando(x.hecho_en))} · ${esc(x.usuario_nombre)}${x.origen === 'administracion' ? ' · administración' : ' · en su turno'}</p>
        <div class="alerta">${esc(o.textoError({ message: x.error, code: 'P0001' }))}</div>
        <p>${x.datos?.guardada ? 'La salida sí quedó guardada y sumada en la caja. Solo falta que usted la revise.' : 'No está sumado en ninguna caja. Si hace falta, regístrelo o corríjalo primero, y después márquelo como revisado.'}</p>
        <label for="ss-nota">Qué hizo con este registro</label><input id="ss-nota" class="campo" autocomplete="off" maxlength="200">${o.pie('Marcar como revisado', 'Cerrar')}`, async () => {
        const nota = raiz.document.querySelector('#ss-nota').value.trim(); if (nota.length < 3) throw new Error('FALTA_MOTIVO');
        await o.rpc('sin_senal_resolver', { p_punto: o.punto, p_id: x.id, p_nota: nota });
        lista = lista.filter((y) => y !== x); pintar();
        if (lista.length) { ver(); return false; }
      });
    };
    o.el.addEventListener('click', (e) => { if (e.target.closest('[data-ss-revisar]')) ver(); });
    return { cargar };
  };

  // Sin red, lo que no se puede hacer avisa y no sigue. `solo`: selector de lo que se bloquea al tocar o al enviar
  const bloquear = (hayRed, solo, avisar) => {
    const f = (e) => {
      const x = !hayRed() && e.target.closest?.(solo); if (!x || x.disabled) return;
      e.preventDefault(); e.stopImmediatePropagation(); avisar('Para esto necesita internet. Intente de nuevo cuando vuelva la señal.', 'mal');
    };
    raiz.document.addEventListener('click', f, true); raiz.document.addEventListener('submit', f, true);
  };

  const api = { ordenar, siguiente, rechazo, sesionVencida, faltaInstalar, uuid, ahora, codigo, crear, franja, bandeja, bloquear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.SinSenal = api;
})(typeof window !== 'undefined' ? window : globalThis);
