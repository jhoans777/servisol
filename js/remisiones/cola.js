/* Servisol Group · Servicios: lo que está guardado en el celular y falta por enviar.
   Cada cosa es un renglón { k, usuario, t, d, tarde, error }:
     t      salir · remision · volver · cliente · falla (la revisión del carro) · problema (en ruta) · kmsalida · evidencia · correccion · impresion · trabajo
     d      los datos; las fotos van como texto (data:image/jpeg;base64,…)
     tarde  no se envió en el momento: el servidor lo recibe aunque choque con otra cosa
     error  el servidor contestó que no; se queda guardado y se puede reintentar
   Se guarda en IndexedDB (aguanta fotos y cerrar la app). Si el navegador no lo permite, en localStorage.
   Regla: un servicio hecho NUNCA se borra de aquí sin que el servidor la haya recibido. */
(function (raiz) {
  'use strict';
  /* ---------- Reglas (sin pantalla; pruebas/remisiones-offline.test.js) ---------- */
  // Los registros de los que depende: si uno de esos falló, este espera
  const refs = (op) => (op.t === 'salir' ? [] : ['volver', 'kmsalida'].includes(op.t) ? [op.d.id] : [op.d.salida, op.d.remision].filter(Boolean));
  // Lo próximo que se puede enviar: salta lo que el servidor no aceptó y lo que depende de eso
  const siguiente = (ops) => {
    const malos = new Set();
    for (const op of ops) {
      if (!op.error && !refs(op).some((id) => malos.has(id))) return op;
      if (op.d.id && !['volver', 'kmsalida'].includes(op.t)) malos.add(op.d.id);
    }
    return null;
  };
  // Lo menor: si el servidor no lo quiere, se suelta sin molestar al conductor. «cliente» y «correccion» ya no se hacen: son las que dejó guardadas la versión anterior
  const menor = (op) => ['cliente', 'correccion', 'impresion', 'trabajo'].includes(op.t);
  const entregasDe = (salida, ops) => ops.filter((x) => x.t === 'remision' && x.d.salida === salida);
  // Solo se puede descartar una salida que quedó vacía. Nunca un servicio.
  const puedeDescartar = (op, ops) => op.t === 'salir' && !entregasDe(op.d.id, ops).length;
  const cuantas = (ops) => ops.filter((x) => !['impresion', 'trabajo'].includes(x.t)).length;
  // ¿El servidor contestó que no? (Sin red, tiempo agotado o sesión vencida no es un no.)
  const rechazo = (e) => e?.code === 'P0001' || /^2[23]/.test(e?.code || '');
  const sesionVencida = (e) => ['PGRST301', 'PGRST302', 'PGRST303', '42501'].includes(e?.code) || e?.status === 401 || /jwt expired|refresh token/i.test(e?.message || '');

  /* ---------- Guardado ---------- */
  const BASE = 'servisol_remisiones', PRE = 'remcola_';
  let bd = null, yo = '', mem = [];
  const abrirBd = () => new Promise((ok) => {
    try {
      const p = raiz.indexedDB.open(BASE, 1);
      p.onupgradeneeded = () => p.result.createObjectStore('cola', { keyPath: 'k' });
      p.onsuccess = () => { p.result.onversionchange = () => p.result.close(); ok(p.result); };
      p.onerror = p.onblocked = () => ok(null);
    } catch { ok(null); }
  });
  const hacer = (modo, f) => new Promise((ok, mal) => {
    const t = bd.transaction('cola', modo), p = f(t.objectStore('cola'));
    t.oncomplete = () => ok(p?.result); t.onerror = t.onabort = () => mal(t.error || new Error('No se pudo guardar en el celular'));
  });
  const orden = (l) => l.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  const deLocal = () => Object.keys(localStorage).filter((k) => k.startsWith(PRE + yo + '_')).map((k) => { try { return { ...JSON.parse(localStorage.getItem(k)), k: k.slice((PRE + yo + '_').length), usuario: yo, _ls: k }; } catch { return null; } }).filter(Boolean);
  const escribir = async (op) => {
    const { _ls, ...x } = op;
    if (bd) await hacer('readwrite', (s) => s.put(x)); else localStorage.setItem(PRE + yo + '_' + x.k, JSON.stringify(x));
  };
  const releer = async () => { mem = orden(bd ? (await hacer('readonly', (s) => s.getAll())).filter((x) => x.usuario === yo) : deLocal()); return mem; };
  const abrir = async (usuario) => {
    yo = usuario; bd = bd || (raiz.indexedDB ? await abrirBd() : null);
    // Lo que dejó la versión anterior de la página pasa a la base nueva; se borra de allá solo cuando ya quedó guardado
    if (bd) for (const op of deLocal()) { await escribir({ ...op, tarde: true }); localStorage.removeItem(op._ls); }
    raiz.navigator?.storage?.persist?.().catch(() => {}); // que el celular no lo borre por falta de espacio
    return releer();
  };
  let ultima = 0;
  const poner = async (t, d, tarde = false) => {
    ultima = Math.max(ultima + 1, Date.now());
    const op = { k: `${String(ultima).padStart(15, '0')}_${t}`, usuario: yo, t, d, tarde };
    await escribir(op); mem = orden([...mem, op]);
    return op;
  };
  const cambiar = async (k, x) => { const op = mem.find((o) => o.k === k); if (!op) return; Object.assign(op, x); await escribir(op); };
  const quitar = async (k) => { if (bd) await hacer('readwrite', (s) => s.delete(k)); else localStorage.removeItem(PRE + yo + '_' + k); mem = mem.filter((x) => x.k !== k); };
  // Un solo envío a la vez, aunque haya dos pestañas abiertas
  const solo = (f) => (raiz.navigator?.locks ? raiz.navigator.locks.request('servisol-remisiones-cola', f) : f());

  const api = { refs, siguiente, menor, entregasDe, puedeDescartar, cuantas, rechazo, sesionVencida, abrir, lista: () => mem, releer, poner, cambiar, quitar, solo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.RemCola = api;
})(typeof window !== 'undefined' ? window : globalThis);
