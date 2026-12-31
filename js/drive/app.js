/* Servisol Group · Conectar Google Drive (solo el administrador).
   Google devuelve a esta página con ?code y ?state: se quitan de la dirección de una vez y se cambian por el permiso en la función "drive". */
(() => {
  'use strict';
  const Z = window.Zona, { $, esc, cuando, plural, ocupado, avisar } = Z, D = window.ServisolDrive;
  const q = new URLSearchParams(location.search), vuelta = q.has('state') ? { codigo: q.get('code') || '', vuelta: q.get('state'), error: q.get('error') || '' } : null;
  if (location.search) history.replaceState(null, '', location.pathname);
  let sb = null, e = null, trabajando = false;

  const llamar = async (cuerpo) => {
    const { data, error } = await sb.functions.invoke('drive', { body: cuerpo });
    if (!error) return data;
    let m = 'No se pudo completar. Revise la conexión e intente otra vez.';
    try { m = error.context?.status === 404 ? 'Falta instalar la función «drive» en Supabase.' : (await error.context.json()).error || m; } catch {}
    throw new Error(m);
  };
  const pintar = (nota = '', mal = false) => {
    const c = $('#dr-caja');
    if (!e) { c.innerHTML = '<p class="estado estado--mal" role="alert">No se pudo consultar. Revise la conexión, o falta instalar el archivo 107 en Supabase.</p><button type="button" class="btn btn--claro" data-otra>Reintentar</button>'; return; }
    const p = D.problema(e), n = Number(e.faltan);
    const dato = (a, b) => `<div><dt>${a}</dt><dd>${b}</dd></div>`;
    c.innerHTML = `${p ? `<div class="alerta" role="alert">${esc(p)}</div>` : ''}
      ${e.conectado ? `<dl class="dr-datos">${dato('Cuenta', esc(e.correo || 'Conectada'))}${dato('Archivos guardados', Number(e.subidos).toLocaleString('es-CO'))}${dato('Por subir', n ? n.toLocaleString('es-CO') : 'Nada, está al día')}${dato('Última revisión', e.revisado_en ? esc(cuando(e.revisado_en)) : 'Todavía no')}</dl>`
    : '<p>Toque <b>Conectar</b>, escoja la cuenta de Google donde quiere guardar los recibos y las fotos, marque el permiso y toque <b>Continuar</b>.</p>'}
      <p class="estado${mal ? ' estado--mal' : ''}" role="status">${esc(nota)}</p>
      <div class="dr-b">${e.conectado ? `<button type="button" class="btn btn--pet" data-ya${trabajando ? ' disabled' : ''}>Subir ahora</button><button type="button" class="btn btn--claro" data-conectar${trabajando ? ' disabled' : ''}>Cambiar de cuenta</button>` : '<button type="button" class="btn btn--rojo" data-conectar>Conectar Google Drive</button>'}</div>`;
  };
  const leer = async () => { e = await D.mirar(sb); };
  const subir = async () => {
    if (trabajando) return; trabajando = true; pintar('Subiendo. Puede cerrar esta página: sigue sola.');
    let nota = '', mal = false;
    try {
      for (let i = 0; i < 30; i++) { // de a 20 archivos
        const r = await llamar({ accion: 'ya' }); await leer();
        if (r.ocupado) { nota = 'Ya se está subiendo. Mire otra vez en unos minutos.'; break; }
        if (r.error) { nota = r.error; mal = true; break; }
        if (!r.bien || !Number(e?.faltan)) { nota = Number(e?.faltan) ? `${plural(Number(e.faltan), 'archivo falta', 'archivos faltan')}. Se intenta otra vez solo.` : 'Todo quedó en Google Drive.'; break; }
        pintar(`Subiendo: ${plural(Number(e.faltan), 'archivo falta', 'archivos faltan')}. Puede cerrar esta página: sigue sola.`);
      }
    } catch (x) { nota = x.message; mal = true; }
    trabajando = false; pintar(nota, mal);
  };

  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-conectar],[data-ya],[data-otra]'); if (!b) return;
    if ('ya' in b.dataset) return subir();
    ocupado(b, true);
    if ('otra' in b.dataset) { await leer(); return pintar(); }
    try { location.href = (await llamar({ accion: 'salir' })).url; } catch (x) { ocupado(b, false); pintar(x.message, true); }
  });
  Z.sesion({
    etiqueta: 'Drive', app: 'drive', puede: (p) => p.rol === 'admin',
    alEntrar: async (cliente, yo) => {
      sb = cliente; Z.barraAdmin(yo, 'drive', `<div class="adm__der">${window.SERVISOL_TEMA ? SERVISOL_TEMA.boton('tema-btn--barra') : ''}</div>`); Z.mostrar('app');
      let nota = '', mal = false, nuevo = false;
      if (vuelta?.error) { nota = 'No se dio el permiso. Puede conectar otra vez cuando quiera.'; mal = true; }
      else if (vuelta) {
        $('#dr-caja').innerHTML = '<p class="estado" role="status">Conectando con Google…</p>';
        try { await llamar({ accion: 'volver', codigo: vuelta.codigo, vuelta: vuelta.vuelta }); nuevo = true; avisar('Google Drive quedó conectado.', 'ok'); } catch (x) { nota = x.message; mal = true; }
      }
      await leer(); pintar(nota, mal);
      if (nuevo && e?.conectado) subir();
    },
  });
})();
