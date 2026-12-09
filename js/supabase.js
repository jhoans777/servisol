/* Servisol Group · conexión con Supabase.
   La clave "publishable" es pública por diseño: lo que protege los datos son las
   reglas RLS del archivo supabase/01-pagina-web.sql. NUNCA poner aquí la clave
   "secret" / service_role. */
window.SERVISOL_SUPA = {
  url: 'https://rzgrzjzkhzyhqsweiofa.supabase.co',
  clave: 'sb_publishable_U7m7PzyddaHfsOWK2pbeaQ_4n88-Qx5',
  dominioCuentas: 'personal.servisol.com', // la cédula se convierte en <cedula>@personal.servisol.com
};

/* Convierte una fila de web.servicios al formato que usa la página. */
window.SERVISOL_MAPEAR = (s) => ({
  id: s.id, orden: s.orden, nombre: s.nombre, foto: s.foto, descripcion: s.descripcion,
  etiquetas: s.etiquetas || [], visible: s.visible,
  precioValor: s.precio_valor || '', precioUnidad: s.precio_unidad || '', mostrarPrecio: !!s.mostrar_precio,
  precio: s.mostrar_precio && s.precio_valor ? { valor: s.precio_valor, unidad: s.precio_unidad || '' } : null,
});

/* Carga el contenido de la página desde Supabase (esquema "web").
   Si falla o tarda más de 3 s, se usa lo que hay en js/datos.js.
   Solo corre en la página pública (la que carga js/datos.js); el llenadero no lo necesita. */
window.SERVISOL_CARGA = window.SERVISOL && (async () => {
  const base = { textos: {}, fotos: {}, ...window.SERVISOL };
  const { url, clave } = window.SERVISOL_SUPA;
  const pedir = (ruta) => fetch(`${url}/rest/v1/${ruta}`, {
    headers: { apikey: clave, Authorization: `Bearer ${clave}`, 'Accept-Profile': 'web' },
    signal: AbortSignal.timeout(3000),
  }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try {
    const [servicios, ajustes] = await Promise.all([
      pedir('servicios?select=*&order=orden.asc'),
      pedir('ajustes?select=clave,valor'),
    ]);
    if (!servicios.length) return base;
    const aj = Object.fromEntries(ajustes.map((a) => [a.clave, a.valor]));
    return {
      ...base,
      empresa: aj.empresa || base.empresa,
      whatsapp: aj.whatsapp || base.whatsapp,
      correos: aj.correos || base.correos,
      textos: aj.textos || {},
      fotos: aj.fotos || {},
      servicios: servicios.map(window.SERVISOL_MAPEAR),
      origen: 'supabase',
    };
  } catch {
    return base;
  }
})();
