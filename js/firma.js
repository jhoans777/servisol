/* Servisol Group · "Mi firma": cada quien dibuja la suya y sale en los documentos que genera con su usuario (recibos del Llenadero,
   Servicios y Parqueadero, y certificado de Nómina). La tiene todo el personal (supabase/54-firmas.sql, 92 y 104). La propia queda guardada en el aparato
   para que salga sin señal; se borra al cerrar sesión. El trazo se guarda como texto "M x y L x y…".
   Solo se puede usar la firma de quien está conectado. Avisa los cambios con el evento "mi-firma". */
window.Firma = (() => {
  'use strict';
  const FORMA = /^(M\d{1,4} \d{1,4}(L\d{1,4} \d{1,4})*)+$/, ANCHO = 900, ALTO = 300, MAX = 20000;
  let sb = null, yo = null, mia = null, leida = false;
  // La página principal no carga js/zona.js: esto es lo poco que se usa de allá
  const BASICA = {
    esc: (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    avisar: (t) => (window.SERVISOL_AVISAR ? window.SERVISOL_AVISAR(t) : alert(t)),
    ocupado: (b, si) => (si ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy')),
    rpc: async (c, nombre, datos, espera) => { const { data, error } = await Promise.race([c.rpc(nombre, datos), new Promise((_, mal) => setTimeout(() => mal(new Error('timeout')), espera))]); if (error) throw error; return data; },
    errores: (lista) => (e) => lista[Object.keys(lista).find((k) => String(e?.message || e).includes(k))] || 'No se pudo guardar. Revise la conexión e intente de nuevo.',
  };
  const Z = () => window.Zona || BASICA;

  /* ---------- El trazo ---------- */
  const leer = (t) => (FORMA.test(t || '') ? t.slice(1).split('M').map((s) => s.split('L').map((p) => p.split(' ').map(Number))) : []);
  // Dónde queda dentro de una caja (x, y, w, h): centrada y apoyada abajo, sobre la raya
  const encajar = (t, x, y, w, h) => {
    const ls = leer(t), ps = ls.flat(); if (!ps.length) return null;
    const an = Math.max(...ps.map((p) => p[0]), 1), al = Math.max(...ps.map((p) => p[1]), 1), k = Math.min(w / an, h / al);
    return { ls, k, x: x + (w - an * k) / 2, y: y + h - al * k };
  };
  const ruta = (t, x, y, w, h) => {
    const c = encajar(t, x, y, w, h); if (!c) return '';
    const n = (v) => +v.toFixed(2);
    return c.ls.map((l) => l.map(([a, b], i) => `${i ? 'L' : 'M'}${n(c.x + a * c.k)} ${n(c.y + b * c.k)}`).join('') + (l.length < 2 ? 'h.01' : '')).join('');
  };
  const svg = (t, x, y, w, h, g = 0.4, color = 'rgb(20,28,60)') => `<path d="${ruta(t, x, y, w, h)}" fill="none" stroke="${color}" stroke-width="${g}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const pdf = (p, t, x, y, w, h, g = 0.4) => {
    const c = encajar(t, x, y, w, h); if (!c) return;
    p.setDrawColor(20, 28, 60); p.setLineWidth(g); p.setLineCap('round'); p.setLineJoin('round');
    for (const l of c.ls) {
      const pasos = l.slice(1).map(([a, b], i) => [(a - l[i][0]) * c.k, (b - l[i][1]) * c.k]);
      p.lines(pasos.length ? pasos : [[0.01, 0]], c.x + l[0][0] * c.k, c.y + l[0][1] * c.k, [1, 1], 'S');
    }
    p.setLineCap('butt'); p.setLineJoin('miter');
  };
  // De lo dibujado en pantalla al texto que se guarda: recortado a la firma y con números enteros
  const empacar = (ls) => {
    const ps = ls.flat(), x0 = Math.min(...ps.map((p) => p[0])), y0 = Math.min(...ps.map((p) => p[1]));
    const k = Math.min(ANCHO / Math.max(1, ...ps.map((p) => p[0] - x0)), ALTO / Math.max(1, ...ps.map((p) => p[1] - y0)));
    for (let salto = 1; ; salto++) {
      const t = ls.map((l) => 'M' + l.filter((_, i) => i % salto === 0 || i === l.length - 1).map(([a, b]) => `${Math.round((a - x0) * k)} ${Math.round((b - y0) * k)}`).join('L')).join('');
      if (t.length <= MAX || salto > 20) return t;
    }
  };

  /* ---------- Guardar y leer la mía ---------- */
  const claveDe = () => 'firma_' + yo.id;
  const enAparato = () => { try { return localStorage.getItem(claveDe()); } catch { return null; } };
  const poner = (t) => {
    const n = FORMA.test(t || '') ? t : null, cambio = n !== mia; mia = n;
    try { if (n) localStorage.setItem(claveDe(), n); else localStorage.removeItem(claveDe()); } catch {}
    if (cambio) document.dispatchEvent(new Event('mi-firma'));
  };
  const cargar = async () => {
    const quien = yo;
    try { const t = await Z().rpc(sb, 'mi_firma', {}, 15000); if (quien !== yo) return; leida = true; poner(t); }
    catch (e) { console.warn('[Firma]', e); }
  };
  const error = (e) => Z().errores({ SIN_PERMISO: yo?.rol === 'empleado' ? 'Su usuario todavía no puede guardar la firma. Avísele al administrador.' : 'Su usuario no puede guardar la firma.', FIRMA_NO_VALIDA: 'No se pudo leer la firma. Dibújela de nuevo.' },
    { etiqueta: 'Firma', instalar: 'Falta instalar las firmas en Supabase (archivos 54, 92 y 104).' })(e);

  /* ---------- Ventana ---------- */
  let dlg = null;
  const abrir = async () => {
    const { esc, avisar, ocupado } = Z();
    if (!leida) await cargar();
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.className = 'dlg firma-dlg'; dlg.setAttribute('aria-labelledby', 'firma-t'); document.body.append(dlg);
      dlg.addEventListener('click', (e) => { if (e.target.closest('[data-cerrar]')) dlg.close(); });
    }
    const guardar = async (b, t, dicho) => {
      const est = dlg.querySelector('.estado'); est.textContent = ''; ocupado(b, true);
      try { await Z().rpc(sb, 'guardar_mi_firma', { p_trazos: t }, 15000); leida = true; poner(t); dlg.close(); avisar(dicho, 'ok'); }
      catch (e) { est.textContent = error(e); } finally { ocupado(b, false); }
    };
    const ver = () => {
      dlg.innerHTML = `<div class="dlg__caja"><h2 id="firma-t">Mi firma</h2>
        <p>Sale en los recibos del Llenadero, Servicios y Parqueadero${yo.rol === 'empleado' ? '' : ' y en los certificados de Nómina'} que usted genere con su usuario.</p>
        <svg class="firma-hoja" viewBox="0 0 100 40" role="img" aria-label="Firma guardada de ${esc(yo.nombre)}"><path d="M12 33H88" stroke="#9aa9ad" stroke-width=".3"/>${svg(mia, 14, 5, 72, 27, 0.6)}</svg>
        <p class="firma-nombre">${esc(yo.nombre)}</p>
        <p class="estado" role="alert"></p>
        <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cerrar</button><button type="button" class="btn btn--rojo" data-nueva>Cambiar firma</button></div>
        <button type="button" class="enlace enlace--rojo firma-quitar" data-quitar>Quitar mi firma</button></div>`;
      dlg.querySelector('[data-nueva]').onclick = dibujar;
      dlg.querySelector('[data-quitar]').onclick = (e) => guardar(e.currentTarget, '', 'Firma quitada. Los documentos nuevos saldrán sin firma.');
    };
    const dibujar = () => {
      dlg.innerHTML = `<div class="dlg__caja"><h2 id="firma-t">Mi firma</h2>
        <p>Firme en el recuadro con el dedo o con el mouse. En el celular queda mejor.</p>
        <canvas class="firma-hoja" aria-label="Recuadro para firmar"></canvas>
        <div class="firma-acc"><button type="button" class="enlace" data-deshacer>Deshacer</button><button type="button" class="enlace" data-limpiar>Borrar y empezar de nuevo</button></div>
        <p class="estado" role="alert"></p>
        <div class="dlg__acc"><button type="button" class="btn btn--claro" data-cerrar>Cancelar</button><button type="button" class="btn btn--rojo" data-guardar>Guardar firma</button></div></div>`;
      const l = dlg.querySelector('canvas'), x = l.getContext('2d');
      let ls = [], linea = null;
      const pintar = () => {
        const an = l.clientWidth, al = l.clientHeight, d = window.devicePixelRatio || 1;
        l.width = Math.round(an * d); l.height = Math.round(al * d); x.scale(d, d);
        x.strokeStyle = '#9aa9ad'; x.lineWidth = 1; x.beginPath(); x.moveTo(an * 0.08, al * 0.8); x.lineTo(an * 0.92, al * 0.8); x.stroke();
        x.strokeStyle = 'rgb(20,28,60)'; x.lineWidth = 2.4; x.lineCap = x.lineJoin = 'round';
        for (const t of ls) { x.beginPath(); x.moveTo(...t[0]); (t.length > 1 ? t.slice(1) : [[t[0][0] + 0.1, t[0][1]]]).forEach((p) => x.lineTo(...p)); x.stroke(); }
      };
      const punto = (e) => { const r = l.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      l.onpointerdown = (e) => { if (!e.isPrimary || e.button) return; e.preventDefault(); try { l.setPointerCapture(e.pointerId); } catch {} linea = [punto(e)]; ls.push(linea); pintar(); };
      l.onpointermove = (e) => {
        if (!linea || !e.isPrimary) return;
        for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = punto(c), u = linea[linea.length - 1]; if (Math.hypot(p[0] - u[0], p[1] - u[1]) > 1.5) linea.push(p); }
        pintar();
      };
      l.onpointerup = l.onpointercancel = () => { linea = null; };
      dlg.querySelector('[data-limpiar]').onclick = () => { ls = []; pintar(); };
      dlg.querySelector('[data-deshacer]').onclick = () => { ls.pop(); pintar(); };
      dlg.querySelector('[data-guardar]').onclick = (e) => {
        const largo = ls.reduce((s, t) => s + t.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - t[i][0], p[1] - t[i][1]), 0), 0);
        if (largo < 60) { dlg.querySelector('.estado').textContent = 'Primero firme en el recuadro.'; return; }
        guardar(e.currentTarget, empacar(ls), 'Firma guardada. Ya sale en los documentos que genere.');
      };
      requestAnimationFrame(pintar);
    };
    if (mia) ver(); else dibujar();
    if (!dlg.open) dlg.showModal();
    if (!leida) dlg.querySelector('.estado').textContent = 'No se pudo revisar si ya tiene una firma guardada. Revise la conexión.';
  };

  // De quién es la firma en esta página. Primero la guardada en el aparato (sirve sin señal) y enseguida la del servidor
  const usar = (cliente, perfil) => {
    if (yo?.id === perfil.id) return;
    sb = cliente; yo = perfil; leida = false; mia = null;
    try { Object.keys(localStorage).filter((k) => k.startsWith('firma_') && k !== claveDe()).forEach((k) => localStorage.removeItem(k)); } catch {}
    const t = enAparato(); if (FORMA.test(t || '')) { mia = t; document.dispatchEvent(new Event('mi-firma')); }
    return cargar();
  };
  /* Se llama al entrar: agrega "Mi firma" al menú de la cuenta */
  const iniciar = (cliente, perfil) => {
    if (yo || !['admin', 'gerente', 'empleado'].includes(perfil?.rol)) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cuenta__firma'; b.textContent = 'Mi firma';
    b.addEventListener('click', () => { document.getElementById('cuenta-menu').hidden = true; document.getElementById('av').setAttribute('aria-expanded', 'false'); abrir(); });
    document.querySelector('#cuenta-menu [data-salir]').before(b);
    window.addEventListener('online', () => { if (!leida) cargar(); });
    usar(cliente, perfil);
  };
  return { iniciar, usar, abrir, ruta, svg, pdf, puede: () => !!yo, mia: () => (mia ? { trazos: mia, nombre: yo.nombre } : null) };
})();
