/* Servisol Group · Parqueadero: comprobantes de mensualidades en una carpeta del computador (por ejemplo, la de Google Drive
   para escritorio). Solo Chrome o Edge en PC, y solo lo arranca app.js para gerente y administrador.
   - La persona elige la carpeta una vez y el navegador la recuerda en IndexedDB, aparte de la del Llenadero.
   - Cada foto queda en {carpeta}/AAAA-MM/Empresa - PLACA - AAAA-MM.webp. Si ya existía con ese nombre, la reemplaza. */
(() => {
  'use strict';
  /* ---------- Nombres (se prueban con node) ---------- */
  // Lo que Windows no acepta en un nombre se vuelve espacio; tampoco puede terminar en punto ni en espacio
  const limpiar = (t) => String(t ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '');
  const nombreBase = (empresa, placa, mes) => `${limpiar(empresa) || 'Particular'} - ${limpiar(placa)} - ${mes}`;
  // pagos: los que valen en ese mes. → Map(id → nombre sin extensión). El orden es fijo, así repetir el respaldo da los mismos nombres.
  // Los nombres de los ya archivados no se vuelven a usar. Windows no distingue mayúsculas.
  const nombrar = (pagos, mes) => {
    const usados = new Set(pagos.filter((x) => x.comprobante_ruta_drive).map((x) => x.comprobante_ruta_drive.split('/').pop().replace(/\.\w+$/, '').toLowerCase()));
    const out = new Map();
    pagos.filter((x) => x.foto).sort((a, b) => Date.parse(a.creado_en) - Date.parse(b.creado_en) || (a.id < b.id ? -1 : 1)).forEach((x) => {
      const base = nombreBase(x.empresa, x.placa, mes);
      let n = base;
      for (let i = 2; usados.has(n.toLowerCase()); i++) n = `${base}_${i}`;
      usados.add(n.toLowerCase()); out.set(x.id, n);
    });
    return out;
  };
  const extDe = (tipo) => ({ 'image/webp': 'webp', 'image/png': 'png' }[tipo] || 'jpg');
  const peso = (b) => b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  // Lo que falta por guardar solo: fotos nuevas, cambiadas, con otro nombre o que ya no están en la carpeta.
  // hechos: { id del pago: { foto, nombre } } de este computador; hay: nombres de la carpeta del mes, en minúscula
  const porGuardar = (pagos, nombres, hechos, hay) => pagos.filter((x) => {
    const n = nombres.get(x.id), h = hechos[x.id];
    return n && !(h && h.foto === x.foto && h.nombre.replace(/\.\w+$/, '') === n && hay.has(h.nombre.toLowerCase()));
  });
  const puros = { limpiar, nombreBase, nombrar, porGuardar, extDe, peso };
  if (typeof module !== 'undefined' && module.exports) { module.exports = puros; return; }

  /* ---------- Carpeta ---------- */
  const MODO = { mode: 'readwrite' }, LLAVE = 'comprobantes';
  const puede = typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined' && !matchMedia('(pointer:coarse)').matches && !navigator.userAgentData?.mobile;
  const bd = (modo, hacer) => new Promise((ok, mal) => {
    const a = indexedDB.open('servisol-parqueadero', 1);
    a.onupgradeneeded = () => a.result.createObjectStore('carpeta');
    a.onerror = () => mal(a.error);
    a.onsuccess = () => {
      const d = a.result, t = d.transaction('carpeta', modo), r = hacer(t.objectStore('carpeta'));
      t.oncomplete = () => { d.close(); ok(r.result); };
      t.onerror = t.onabort = () => { d.close(); mal(t.error); };
    };
  });
  let mango = null, hechos = {}, dia = '';
  const iniciar = async () => { if (puede) try { mango = (await bd('readonly', (s) => s.get(LLAVE))) || null; hechos = (await bd('readonly', (s) => s.get('hechos'))) || {}; dia = (await bd('readonly', (s) => s.get('dia'))) || ''; } catch (e) { console.warn('[Parqueadero] carpeta:', e); } };
  const recordar = () => bd('readwrite', (s) => { s.put(dia, 'dia'); return s.put(hechos, 'hechos'); }).catch((e) => console.warn('[Parqueadero] carpeta:', e));
  // Sin preguntar nada: para lo que corre solo
  const permiso = async () => { try { return mango ? await mango.queryPermission(MODO) : 'ninguna'; } catch { return 'prompt'; } };
  const enMes = async (mes) => { const l = new Set(); for await (const n of (await mango.getDirectoryHandle(mes, { create: true })).keys()) l.add(n.toLowerCase()); return l; };
  // Las dos que siguen se llaman directo desde un toque: el navegador lo exige
  const elegir = async () => {
    const h = await window.showDirectoryPicker({ id: 'parq-comprobantes', startIn: 'documents', ...MODO });
    if (!mango || !await mango.isSameEntry(h).catch(() => false)) { hechos = {}; dia = ''; }
    mango = h; await recordar();
    await bd('readwrite', (s) => s.put(h, LLAVE)).catch(() => {}); // si no se puede recordar, sirve por esta vez
  };
  const autorizar = async () => {
    if (!mango) return false;
    try { return (await mango.queryPermission(MODO)) === 'granted' || (await mango.requestPermission(MODO)) === 'granted'; } catch { return false; }
  };
  const pesoDe = async (mes, nombre) => { // 0 si no está
    try { return (await (await (await mango.getDirectoryHandle(mes)).getFileHandle(nombre)).getFile()).size; } catch { return 0; }
  };
  const escribir = async (mes, nombre, blob) => {
    const sub = await mango.getDirectoryHandle(mes, { create: true });
    const w = await (await sub.getFileHandle(nombre, { create: true })).createWritable();
    try { await w.write(blob); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
    const p = await pesoDe(mes, nombre); // se lee otra vez de la carpeta: tiene que haber quedado completo
    if (!p || p !== blob.size) throw new Error('ARCHIVO_VACIO');
  };
  window.ParqRespaldo = { ...puros, puede, iniciar, elegir, autorizar, escribir, pesoDe, permiso, enMes, recordar, hechos: () => hechos, dia: () => dia, ponerDia: (d) => { dia = d; }, nombre: () => mango?.name || '' };
})();
