/* Servisol Group · Tirillas para la impresora térmica (sin pantalla).
   Mientras llega la impresora se imprimen con el navegador. Papel de 58 mm (32 letras) o 80 mm (42 letras).
   Cada tirilla es una lista de renglones, igual que los recibos del Parqueadero (js/parqueadero/recibo.js):
     { t: 'texto', c: true (centrado), g: true (letra grande), n: true (negrilla) }
     { raya: true }                      línea punteada
     { a: 'Efectivo', b: '$ 20.000' }    dato a la izquierda y valor a la derecha
   Plantillas:
     consignacion(d)  la que se grapa con la plata en la caja fuerte (lleva número consecutivo)
     cierre(d)        el cierre del turno
   Con copia: true sale la marca *** COPIA / REIMPRESION ***. No son factura de venta. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const EMPRESA = (nodo ? require('./empresa.js') : raiz.SERVISOL_EMPRESA) || { nombre: 'Servisol Group', lineas: [] };
  const ANCHO_MM = 58;
  const LETRAS = { 58: 32, 80: 42 };
  const TZ = { timeZone: 'America/Bogota' };
  const anchoDe = (mm) => LETRAS[mm] || LETRAS[ANCHO_MM];

  const num = (n) => Number(n || 0).toLocaleString('es-CO');
  const plata = (n) => (Number(n) < 0 ? '-$ ' : '$ ') + num(Math.abs(Number(n || 0)));
  const numero = (n) => n == null ? '' : String(n).padStart(6, '0');
  const fecha = (t) => new Date(t).toLocaleDateString('es-CO', { ...TZ, day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ');
  const hora = (t) => new Date(t).toLocaleTimeString('es-CO', { ...TZ, hour: 'numeric', minute: '2-digit' }).replace(/ | /g, ' ');
  const fechaHora = (t) => t ? `${fecha(t)} ${hora(t)}` : '';
  const corto = (n) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0] || ''; };
  const sinNeg = (n) => Math.max(0, Number(n || 0));

  const encabezado = (sede, titulo, n, copia) => [
    { t: EMPRESA.nombre, c: true, g: true, n: true },
    ...(sede ? [{ t: sede, c: true, n: true }] : []),
    ...(EMPRESA.lineas || []).slice(0, 2).map((t) => ({ t, c: true })),
    { raya: true },
    ...(copia ? [{ t: '*** COPIA / REIMPRESION ***', c: true, n: true }] : []),
    { t: titulo, c: true, n: true },
    ...(n == null ? [] : [{ t: `N.° ${numero(n)}`, c: true, g: true, n: true }]),
    { raya: true },
  ];
  const firmas = () => [
    { t: ' ' }, { t: ' ' }, { t: '______________________' }, { t: 'Entrega' },
    { t: ' ' }, { t: ' ' }, { t: '______________________' }, { t: 'Recibe' },
  ];
  const pie = () => [{ raya: true }, { t: 'No es factura de venta', c: true }];

  /* d: { sede, numero, turno, fecha, entrega, valor, efectivoNeto, consignadoAntes, nota, copia } */
  const consignacion = (d) => {
    const antes = Number(d.consignadoAntes || 0), valor = Number(d.valor || 0);
    return [
      ...encabezado(d.sede, 'CONSIGNACION A CAJA', d.numero, d.copia),
      ...(d.turno ? [{ a: 'Turno', b: d.turno }] : []),
      { a: 'Fecha', b: fecha(d.fecha) },
      { a: 'Hora', b: hora(d.fecha) },
      { a: 'Entrega', b: corto(d.entrega) },
      ...(d.anulado ? [{ raya: true }, { t: 'ANULADA', c: true, g: true, n: true }, ...(d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : [])] : []),
      { raya: true },
      { t: 'VALOR CONSIGNADO', c: true, n: true },
      { t: plata(valor), c: true, g: true, n: true },
      { raya: true },
      { a: 'Efectivo neto', b: plata(d.efectivoNeto) },
      { a: 'Consig. antes', b: plata(antes) },
      { a: 'Esta consignacion', b: plata(valor) },
      { a: 'Queda en mano', b: plata(Number(d.efectivoNeto || 0) - antes - valor) },
      ...(d.nota ? [{ raya: true }, { t: `Nota: ${d.nota}` }] : []),
      { raya: true },
      ...firmas(),
      ...pie(),
    ];
  };

  /* Diferencia del conteo: 'Cuadra exacto', 'Todo consignado', 'Faltan $ x' o 'Sobran $ x' */
  const diferencia = (pendiente, contado, consignado) => {
    const x = Number(contado || 0) - Number(pendiente || 0);
    if (x === 0) return Number(pendiente || 0) === 0 && Number(consignado || 0) > 0 ? 'Todo consignado' : 'Cuadra exacto';
    return `${x < 0 ? 'Faltan' : 'Sobran'} ${plata(Math.abs(x))}`;
  };

  /* d: { sede, turno, abrio, abiertoEn, cerro, cerradoEn, lecturas: { ini, fin, m3, descuadre } (opcional),
          efectivo, transferencias, tarjeta, credito, gastos, consignaciones: [{ numero, valor, anulado }],
          contado, motivo, copia } */
  const cierre = (d) => {
    const lista = (d.consignaciones || []).filter((k) => !k.anulado).slice().sort((a, b) => a.numero - b.numero);
    const neto = Number(d.efectivo || 0) - Number(d.gastos || 0);
    const consignado = lista.reduce((s, k) => s + Number(k.valor || 0), 0);
    const pendiente = d.pendiente != null ? Number(d.pendiente) : neto - consignado;
    const contado = d.contado == null ? null : Number(d.contado);
    const l = d.lecturas;
    return [
      ...encabezado(d.sede, 'CIERRE DE TURNO', null, d.copia),
      ...(d.turno ? [{ a: 'Turno', b: d.turno }] : []),
      { a: 'Abrio', b: corto(d.abrio) },
      { a: '', b: fechaHora(d.abiertoEn) },
      { a: 'Cerro', b: corto(d.cerro) },
      { a: '', b: fechaHora(d.cerradoEn) },
      ...(l ? [{ raya: true },
        ...(l.ini != null ? [{ a: 'Lectura inicial', b: num(l.ini) }] : []),
        ...(l.fin != null ? [{ a: 'Lectura final', b: num(l.fin) }] : []),
        ...(l.m3 != null ? [{ a: 'Agua despachada', b: `${num(l.m3)} m3` }] : []),
        ...(l.descuadre != null ? [{ a: 'Descuadre medidor', b: `${l.descuadre > 0 ? '+' : ''}${num(l.descuadre)} m3` }] : [])] : []),
      { raya: true },
      { a: 'Efectivo', b: plata(d.efectivo) },
      { a: 'Transferencias', b: plata(d.transferencias) },
      ...(d.tarjeta != null ? [{ a: 'Tarjeta', b: plata(d.tarjeta) }] : []),
      ...(d.credito != null ? [{ a: 'Credito', b: plata(d.credito) }] : []),
      { a: 'Gastos', b: plata(d.gastos) },
      { a: 'Efectivo neto', b: plata(neto), n: true },
      { raya: true },
      { t: 'Consignaciones a caja', n: true },
      ...(lista.length ? lista.map((k) => ({ a: `#${numero(k.numero)}`, b: plata(k.valor) })) : [{ t: 'Ninguna' }]),
      { a: 'Total consignado', b: plata(consignado), n: true },
      { raya: true },
      { a: 'Pendiente mano', b: plata(pendiente), n: true },
      ...(contado == null ? [] : [
        { a: 'Contado mano', b: plata(sinNeg(contado)), n: true },
        { t: diferencia(pendiente, contado, consignado), c: true, g: true, n: true },
        ...(d.motivo && contado !== pendiente ? [{ t: `Motivo: ${d.motivo}` }] : []),
      ]),
      { raya: true },
      ...firmas(),
      ...pie(),
    ];
  };

  /* ---------- Texto plano (pruebas y una impresora sencilla) ---------- */
  const partir = (t, w) => {
    const out = []; let l = '';
    for (const p of String(t).split(/\s+/)) {
      for (let q = p; q; q = q.slice(w)) { // una palabra más larga que el renglón se corta
        const pedazo = q.slice(0, w);
        if (!l) l = pedazo; else if ((l + ' ' + pedazo).length <= w) l += ' ' + pedazo; else { out.push(l); l = pedazo; }
        if (q.length <= w) break;
      }
    }
    out.push(l); return out;
  };
  const texto = (lista, ancho = anchoDe(ANCHO_MM)) => lista.flatMap((r) => {
    if (r.raya) return ['-'.repeat(ancho)];
    if (r.a != null) {
      const a = String(r.a), b = String(r.b ?? ''), hueco = ancho - a.length - b.length;
      return hueco >= 1 ? [a + ' '.repeat(hueco) + b] : [...partir(a, ancho), ...partir(b, ancho).map((x) => ' '.repeat(Math.max(0, ancho - x.length)) + x)];
    }
    return partir(r.t, ancho).map((l) => r.c ? ' '.repeat(Math.max(0, Math.floor((ancho - l.length) / 2))) + l : l);
  }).join('\n');

  /* ---------- Pantalla e impresión del navegador ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const ESTILO = '.recibo{max-width:280px;margin:12px auto;padding:14px 12px;background:#fff;color:#111;border-radius:4px;box-shadow:0 0 0 1px #ccc;font:12px/1.4 Consolas,ui-monospace,monospace;overflow-wrap:anywhere}'
    + '.recibo .r-c{text-align:center}.recibo .r-g{font-size:17px}.recibo .r-n{font-weight:700}'
    + '.recibo .r-dos{display:flex;justify-content:space-between;gap:8px}.recibo .r-dos span:last-child{text-align:right}'
    + '.recibo hr{border:0;border-top:1px dashed #888;margin:6px 0}';
  const estilo = () => {
    if (typeof document === 'undefined' || document.getElementById('tt-estilo')) return;
    const s = document.createElement('style'); s.id = 'tt-estilo'; s.textContent = ESTILO; document.head.appendChild(s);
  };
  const html = (lista) => {
    estilo();
    return `<div class="recibo">${lista.map((r) => {
      const k = `${r.c ? ' r-c' : ''}${r.g ? ' r-g' : ''}${r.n ? ' r-n' : ''}`;
      return r.raya ? '<hr>' : r.a != null ? `<div class="r-dos${k}"><span>${esc(r.a)}</span><span>${esc(r.b)}</span></div>` : `<div class="${k.trim()}">${esc(r.t)}</div>`;
    }).join('')}</div>`;
  };
  const imprimir = (lista, { anchoMm = ANCHO_MM } = {}) => {
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(fr);
    const d = fr.contentDocument;
    d.open();
    d.write(`<!doctype html><html><head><meta charset="utf-8"><style>@page { size: ${anchoMm}mm auto; margin: 2mm }body{margin:0;width:${anchoMm - 4}mm;font:${anchoMm >= 80 ? 11 : 10}px/1.35 Consolas,ui-monospace,monospace;color:#000}
      .recibo{all:unset;display:block}.r-c{text-align:center}.r-g{font-size:15px}.r-n{font-weight:700}.r-dos{display:flex;justify-content:space-between;gap:6px}.r-dos span:last-child{text-align:right}hr{border:0;border-top:1px dashed #000;margin:4px 0}</style></head><body>${html(lista)}</body></html>`);
    d.close();
    setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); }, 100);
  };

  const api = { ANCHO_MM, LETRAS, anchoDe, consignacion, cierre, diferencia, texto, html, imprimir, numero, plata };
  if (nodo) module.exports = api;
  else raiz.TiqueteTermico = api;
})(typeof window !== 'undefined' ? window : globalThis);
