/* Servisol Group · Google Drive automático: lo que ven Servicios, Llenadero y Parqueadero (jefes).
   Quien sube y borra es Supabase (función "drive" y SQL 107), sin ninguna página abierta. Aquí solo se muestra cómo va.
   listo(e): ya está subiendo, así que el computador deja de guardar en su carpeta. */
(function (raiz) {
  'use strict';
  const HORAS = 3 * 3600e3;
  const listo = (e) => !!e?.alguna_vez && Number(e.subidos) > 0;
  // El aviso cuando dejó de subir. '' si todo va bien
  const problema = (e, ahora = Date.now()) => {
    if (!e?.alguna_vez) return '';
    if (!e.conectado) return 'Google Drive se desconectó: los recibos y las fotos no se están subiendo.';
    if (e.error && /lleno/i.test(e.error)) return 'El Google Drive está lleno: los recibos y las fotos no se están subiendo.';
    if (!e.revisado_en || ahora - Date.parse(e.revisado_en) > HORAS) return e.revisado_en || e.error ? 'Hace más de 3 horas no se sube nada a Google Drive.' : '';
    if (Number(e.con_error)) return `${e.con_error === 1 ? 'Un archivo no se ha' : `${e.con_error} archivos no se han`} podido subir a Google Drive. Se sigue intentando solo.`;
    return '';
  };
  const api = { listo, problema };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const { $, esc, cuando, plural } = raiz.Zona;
  // null: sin instalar, sin permiso o sin internet. La página sigue como siempre
  const mirar = async (sb) => { try { const { data, error } = await sb.rpc('drive_estado'); return error ? null : data; } catch { return null; } };
  const enlace = (admin, t) => (admin ? `<a class="enlace" href="drive.html">${t}</a>` : '');
  const tarjeta = (e, admin, que) => {
    const p = problema(e), n = Number(e.faltan);
    return `<h2>Google Drive</h2><p class="nota nota--0">${que} se guardan solos en Google Drive, con la página abierta o cerrada.</p>
      <p class="estado${p ? ' estado--mal' : ''}" role="status">${esc(p || (n ? `Subiendo: ${plural(n, 'archivo falta', 'archivos faltan')}.` : `Al día · ${cuando(e.revisado_en)}`))}</p>${enlace(admin, 'Ver Google Drive')}`;
  };
  // Arriba de la página, para que se vea sin entrar al historial
  const avisar = (e, admin) => {
    let a = $('#drive-aviso'); const p = problema(e), antes = $('#carpeta-permiso');
    if (!p) { a?.remove(); return; }
    if (!a && antes) { a = document.createElement('div'); a.id = 'drive-aviso'; a.className = 'alerta carpeta-permiso'; a.style.margin = '12px 0'; a.setAttribute('role', 'status'); antes.before(a); }
    if (a) a.innerHTML = `<span>${esc(p)}${admin ? '' : ' Avísele al administrador.'}</span>${enlace(admin, 'Revisar')}`;
  };
  /* Pregunta al abrir y cada 15 minutos. alListo(html) dibuja la tarjeta. Devuelve true si Drive ya se encarga */
  const montar = async ({ sb, admin, que, dibujar }) => {
    const e = await mirar(sb); avisar(e, admin);
    if (!listo(e)) return false;
    dibujar(tarjeta(e, admin, que));
    setInterval(async () => { const x = await mirar(sb); if (x) { avisar(x, admin); dibujar(tarjeta(x, admin, que)); } }, 900000);
    return true;
  };
  raiz.ServisolDrive = { ...api, mirar, tarjeta, montar };
})(typeof window !== 'undefined' ? window : globalThis);
