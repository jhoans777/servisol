/* Servisol Group · Próximo turno de quien entró (página, llenadero y parqueadero) */
window.MiTurno = (() => {
  'use strict';
  const TZ = { timeZone: 'America/Bogota' };
  const PUESTOS = { parqueadero: 'Parqueadero', llenadero: 'Llenadero' };
  const doce = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
  const hoy = (n = 0) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', TZ);
  const cual = (d) => {
    if (d === hoy()) return 'Hoy';
    if (d === hoy(1)) return 'Mañana';
    const t = new Date(d + 'T12:00:00-05:00').toLocaleDateString('es-CO', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  // Una línea por turno: { titulo, texto, puesto }
  const leer = async (sb) => {
    const { data, error } = await sb.rpc('mis_turnos');
    if (error) throw error;
    return (data || []).filter((t, i) => i === 0 || data[0].ahora).map((t) => ({
      titulo: t.ahora ? 'Su turno es ahora' : 'Su próximo turno',
      texto: t.ahora ? `Hasta las ${doce(t.termina)}` : `${cual(t.dia)}, de ${doce(t.inicia)} a ${doce(t.termina)}`,
      puesto: PUESTOS[t.puesto] || t.puesto,
    }));
  };
  // Solo para empleados. El horario se arma en el parqueadero: a los demás no se les muestra nada.
  const toca = (p) => p?.rol === 'empleado' && (p.apps || []).includes('parqueadero');
  const mostrar = async (el, sb, perfil) => {
    if (!el || !toca(perfil)) return;
    try {
      const l = await leer(sb);
      const linea = (a, b, c) => {
        const d = document.createElement('div');
        [['small', a], ['b', b], ['span', c]].forEach(([t, x]) => { if (x) { const n = document.createElement(t); n.textContent = x; d.append(n); } });
        return d;
      };
      el.replaceChildren(...(l.length ? l.map((t) => linea(t.titulo, t.texto, t.puesto)) : [linea('Su próximo turno', 'Todavía no le han puesto turno', '')]));
      el.hidden = false;
    } catch { /* sin señal o sin instalar: se deja lo que había */ }
  };
  return { mostrar };
})();
