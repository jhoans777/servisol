/* Servisol Group · Llenadero: guardar los Excel en una carpeta del computador (Chrome y Edge; administrador y gerente).
   - La persona elige la carpeta una vez y el navegador la recuerda en IndexedDB. No se sube nada a Supabase.
   - El archivo queda en {carpeta}/AAAA-MM/Nombre.xlsx; si ya existía uno igual, lo reemplaza.
   - Sin carpeta, sin permiso, en el celular o en otro navegador: se descarga como siempre. */
window.LlenCarpeta = (() => {
  'use strict';
  const MODO = { mode: 'readwrite' }, LLAVE = 'excel';
  const puede = typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined' && !matchMedia('(pointer:coarse)').matches;
  const bd = (modo, hacer) => new Promise((ok, mal) => {
    const a = indexedDB.open('servisol-llenadero', 1);
    a.onupgradeneeded = () => a.result.createObjectStore('carpeta');
    a.onerror = () => mal(a.error);
    a.onsuccess = () => {
      const d = a.result, t = d.transaction('carpeta', modo), r = hacer(t.objectStore('carpeta'));
      t.oncomplete = () => { d.close(); ok(r.result); };
      t.onerror = t.onabort = () => { d.close(); mal(t.error); };
    };
  });
  let activa = false, mango = null, permiso = 'ninguna'; // 'granted' | 'prompt' | 'denied'

  const iniciar = async () => { // solo la llama informes.js para administrador y gerente
    if (!puede) return;
    activa = true;
    try { mango = (await bd('readonly', (s) => s.get(LLAVE))) || null; permiso = mango ? await mango.queryPermission(MODO) : 'ninguna'; }
    catch (e) { console.warn('[Llenadero] carpeta:', e); mango = null; }
  };
  // Las dos que siguen se llaman directo desde un toque: el navegador lo exige
  const elegir = async () => {
    const h = await window.showDirectoryPicker({ id: 'llenadero-excel', startIn: 'documents', ...MODO });
    mango = h; permiso = await h.queryPermission(MODO);
    await bd('readwrite', (s) => s.put(h, LLAVE)).catch(() => {}); // si no se puede recordar, sirve por esta vez
  };
  const autorizar = async () => {
    if (!mango || permiso === 'granted') return;
    try { permiso = await mango.requestPermission(MODO); } catch { permiso = 'prompt'; }
  };
  const quitar = async () => { mango = null; permiso = 'ninguna'; await bd('readwrite', (s) => s.delete(LLAVE)).catch(() => {}); };

  const escribir = async (file, mes) => {
    const sub = await mango.getDirectoryHandle(mes, { create: true });
    const w = await (await sub.getFileHandle(file.name, { create: true })).createWritable();
    try { await w.write(file); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
    return `${mango.name}/${mes}/${file.name}`;
  };
  // Las fotos de los comprobantes van en {carpeta}/{mes}/Comprobantes: solo se escriben las que falten
  const falta = async (mes, sub, nombre) => {
    try { const d = await (await mango.getDirectoryHandle(mes, { create: true })).getDirectoryHandle(sub, { create: true }); return !(await (await d.getFileHandle(nombre)).getFile()).size; }
    catch (e) { if (e?.name === 'NotFoundError') return true; throw e; }
  };
  const escribirEn = async (mes, sub, nombre, blob) => {
    const d = await (await mango.getDirectoryHandle(mes, { create: true })).getDirectoryHandle(sub, { create: true }), a = await d.getFileHandle(nombre, { create: true }), w = await a.createWritable();
    try { await w.write(blob); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
    if ((await a.getFile()).size !== blob.size) throw new Error('INCOMPLETO');
  };
  // → el texto para el aviso
  const guardar = async (file, mes) => {
    let antes = '';
    if (mango && permiso === 'granted') {
      try { return `Guardado en ${await escribir(file, mes)}`; }
      catch (e) {
        console.warn('[Llenadero] carpeta:', e);
        if (e?.name === 'NotAllowedError') permiso = 'prompt';
        antes = 'No se pudo guardar en la carpeta (¿está abierto ese Excel?). ';
      }
    }
    window.LlenComprobantes.bajar(file);
    return `${antes}Descargado: ${file.name}`;
  };
  return { iniciar, elegir, autorizar, quitar, guardar, falta, escribirEn, disponible: () => activa, nombre: () => mango?.name || '', lista: () => permiso === 'granted' };
})();
