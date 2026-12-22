/* Servisol Group · Modo claro / oscuro de la zona de trabajo (llenadero, usuarios, Inicio del administrador).
   - Sin elegir nada, sigue lo que tenga el aparato (claro u oscuro).
   - El botón luna/sol lo cambia y se recuerda en este aparato.
   - Se carga en <head> para que la página no parpadee en blanco. */
(() => {
  const K = 'servisol-tema';
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const html = document.documentElement;
  const leer = () => { try { return localStorage.getItem(K); } catch { return null; } };
  const guardar = (v) => { try { v ? localStorage.setItem(K, v) : localStorage.removeItem(K); } catch {} };
  const oscuro = () => { const e = leer(); return e ? e === 'oscuro' : mq.matches; };
  let pausado = false; // en la página pública la barra del navegador va siempre en su color claro
  const aplicar = () => {
    const o = oscuro();
    html.dataset.tema = o ? 'oscuro' : 'claro';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.dataset.claro ??= m.content;
      m.content = o && !pausado ? '#081a1e' : m.dataset.claro;
    });
    document.querySelectorAll('[data-tema-btn]').forEach((b) => {
      b.setAttribute('aria-label', o ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
      b.title = o ? 'Modo claro' : 'Modo oscuro';
    });
  };
  const SOL = '<svg class="sol" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const LUNA = '<svg class="luna" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  window.SERVISOL_TEMA = {
    // HTML del botón para ponerlo en una barra; la clase extra ajusta el color al lugar
    boton: (clase = '') => `<button type="button" class="tema-btn ${clase}" data-tema-btn aria-label="Cambiar modo claro u oscuro">${LUNA}${SOL}</button>`,
    aplicar,
    pausar: (si) => { pausado = !!si; aplicar(); },
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-tema-btn]')) return;
    const nuevo = oscuro() ? 'claro' : 'oscuro';
    // Si coincide con el aparato, se vuelve a "automático"
    guardar(nuevo === (mq.matches ? 'oscuro' : 'claro') ? null : nuevo);
    aplicar();
  });
  mq.addEventListener?.('change', aplicar);
  aplicar();
  document.addEventListener('DOMContentLoaded', aplicar);
})();
