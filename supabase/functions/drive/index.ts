// Servisol Group · Edge Function "drive"
// Sube a Google Drive los recibos y fotos de Servicios los comprobantes mensuales del Parqueadero y los del Llenadero, y borra de Supabase las fotos que ya cumplieron su tiempo.
//   salir / volver  (administrador)  conectar la cuenta de Google desde drive.html
//   ya              (administrador)  subir lo que falte ahora
//   reloj           (pg_cron, SQL 107)  lo mismo cada 15 minutos, con su clave secreta
// Secretos en Supabase: GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET. Apague "Verify JWT": el reloj no tiene sesión; aquí se revisa quién llama.
// Permiso de Google: drive.file. Solo ve los archivos que creó esta función.
// index.ts se arma con: node supabase/functions/drive/armar.mjs (une este archivo con el tiquete, el QR y las letras). Los cambios van aquí, no en index.ts.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

// ---------- Desde aquí hasta «FIN DE LAS PIEZAS» lo pone armar.mjs ----------
// deno-lint-ignore-file
// @ts-nocheck
const ventana: any = {};
((window: any, module: any) => {
/* Servisol Group · datos de la empresa para los recibos y tiquetes impresos.
   Los usan los papeles de Servicios, Llenadero, Parqueadero y Nómina: si cambian, se cambian aquí. */
(function (raiz) {
  'use strict';
  const EMPRESA = {
    nombre: 'Servisol Group',
    lineas: ['SERVICOM INDUSTRIALES S.A.S.', 'NIT 900.614.330-6', 'Br. Arroz Barato Cl 71 56 116', 'Zona Industrial Mamonal',
      'Cartagena, Bolívar', '3105017944 - 3105016930', '3105036080'],
    // Recibos de entrada y de pago del Parqueadero
    servi10: ['EDS SERVI10 S.A.S.', 'NIT 901.773.135-0', 'Cr 56 2810 Arroz Barato', 'Tel. 310 503 6080'],
    // Papeles del Llenadero (remisión, comprobantes y cuentas de las empresas). Lo que esté vacío no se imprime.
    servisol: {
      razon: 'SERVICOM INDUSTRIALES S.A.S.', // razón social: la misma en todos los recibos (Servisol Group es la marca)
      nit: '900.614.330-6',
      direccion: 'Barrio Arroz Barato', // la del llenadero
      telefonos: ['310 501 7944'],
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = EMPRESA;
  else raiz.SERVISOL_EMPRESA = EMPRESA;
})(typeof window !== 'undefined' ? window : globalThis);
/* Servisol Group · Código QR sin librerías ni internet.
   matriz('texto') → cuadro de true/false (texto en UTF-8, corrección M, versiones 1 a 10: hasta 213 letras).
   svg('texto')    → dibujo para la pantalla y el papel.
   Sigue la norma ISO/IEC 18004; lo revisa pruebas/remisiones-tiquete.test.js. */
(function (raiz) {
  'use strict';
  // Por versión: [correctores por bloque, bloques] del nivel M
  const EC = [null, [10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5]];
  const ALIN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const crudos = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return Math.floor(r / 8); };

  // Reed-Solomon sobre GF(256)
  const por = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
  const divisor = (n) => { const r = Array(n).fill(0); r[n - 1] = 1; let k = 1; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { r[j] = por(r[j], k); if (j + 1 < n) r[j] ^= r[j + 1]; } k = por(k, 2); } return r; };
  const resto = (datos, div) => { const r = div.map(() => 0); for (const b of datos) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= por(c, f); }); } return r; };

  const matriz = (texto) => {
    const bytes = [...new TextEncoder().encode(String(texto))];
    let v = 1;
    for (; v <= 10; v++) if (bytes.length * 8 + 4 + (v < 10 ? 8 : 16) <= (crudos(v) - EC[v][0] * EC[v][1]) * 8) break;
    if (v > 10) throw new Error('QR_MUY_LARGO');
    // Datos: modo byte, cuántos, el texto, y relleno
    const bits = [], poner = (n, l) => { for (let i = l - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
    const cabe = (crudos(v) - EC[v][0] * EC[v][1]) * 8;
    poner(4, 4); poner(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => poner(b, 8));
    poner(0, Math.min(4, cabe - bits.length)); poner(0, (8 - (bits.length % 8)) % 8);
    for (let p = 0xec; bits.length < cabe; p ^= 0xec ^ 0x11) poner(p, 8);
    const datos = []; for (let i = 0; i < bits.length; i += 8) datos.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    // Bloques con sus correctores, intercalados
    const [ec, nb] = EC[v], total = crudos(v), cortos = nb - (total % nb), largo = Math.floor(total / nb), div = divisor(ec), bloques = [];
    for (let i = 0, k = 0; i < nb; i++) { const d = datos.slice(k, k + largo - ec + (i < cortos ? 0 : 1)); k += d.length; bloques.push([d, resto(d, div)]); }
    const fin = [];
    for (let i = 0; i <= largo - ec; i++) for (const [d] of bloques) if (i < d.length) fin.push(d[i]);
    for (let i = 0; i < ec; i++) for (const [, e] of bloques) fin.push(e[i]);

    const n = v * 4 + 17, m = Array.from({ length: n }, () => Array(n).fill(false)), fijo = Array.from({ length: n }, () => Array(n).fill(false));
    const pon = (x, y, o) => { m[y][x] = !!o; fijo[y][x] = true; };
    for (let i = 0; i < n; i++) { pon(6, i, i % 2 === 0); pon(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy; if (x >= 0 && x < n && y >= 0 && y < n) pon(x, y, d !== 2 && d !== 4);
    }
    const al = ALIN[v], u = al.length - 1;
    al.forEach((a, i) => al.forEach((b, j) => { if ((i === 0 && j === 0) || (i === 0 && j === u) || (i === u && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) pon(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
    const formato = (mask) => { // nivel M = 00
      let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((mask << 10) | r) ^ 0x5412, bit = (i) => (b >>> i) & 1;
      for (let i = 0; i <= 5; i++) pon(8, i, bit(i));
      pon(8, 7, bit(6)); pon(8, 8, bit(7)); pon(7, 8, bit(8));
      for (let i = 9; i < 15; i++) pon(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) pon(n - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) pon(8, n - 15 + i, bit(i));
      pon(8, n - 8, true);
    };
    formato(0);
    if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const b = (v << 12) | r;
      for (let i = 0; i < 18; i++) { const o = (b >>> i) & 1, a = n - 11 + (i % 3), c = Math.floor(i / 3); pon(a, c, o); pon(c, a, o); } }
    // Se llenan los datos en zigzag
    let k = 0;
    for (let der = n - 1; der >= 1; der -= 2) { if (der === 6) der = 5;
      for (let w = 0; w < n; w++) for (let j = 0; j < 2; j++) { const x = der - j, y = ((der + 1) & 2) === 0 ? n - 1 - w : w;
        if (!fijo[y][x] && k < fin.length * 8) { m[y][x] = !!((fin[k >>> 3] >>> (7 - (k & 7))) & 1); k++; } } }
    const MASK = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
    const aplicar = (f) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fijo[y][x] && f(x, y) === 0) m[y][x] = !m[y][x]; };
    // Castigo sencillo: tramos seguidos, cuadros de 2×2 y equilibrio. Cualquier máscara se lee; esto escoge la más clara.
    const castigo = () => { let p = 0, negros = 0;
      for (let a = 0; a < n; a++) for (const g of [(b) => m[a][b], (b) => m[b][a]]) for (let b = 1, t = 1; b <= n; b++) { if (b < n && g(b) === g(b - 1)) t++; else { if (t >= 5) p += t - 2; t = 1; } }
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { negros += m[y][x]; if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3; }
      return p + Math.floor(Math.abs(negros * 20 - n * n * 10) / (n * n)) * 10; };
    let mejor = 0, menos = Infinity;
    MASK.forEach((f, i) => { aplicar(f); formato(i); const p = castigo(); if (p < menos) { menos = p; mejor = i; } aplicar(f); });
    aplicar(MASK[mejor]); formato(mejor);
    return m;
  };
  const svg = (texto, borde = 2) => {
    const m = matriz(texto), n = m.length + borde * 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="Código QR"><path fill="#fff" stroke="none" d="M0 0h${n}v${n}H0z"/><path fill="#000" stroke="none" d="${m.flatMap((f, y) => f.map((o, x) => (o ? `M${x + borde} ${y + borde}h1v1h-1z` : ''))).join('')}"/></svg>`;
  };
  const api = { matriz, svg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ServisolQR = api;
})(typeof window !== 'undefined' ? window : globalThis);
/* Servisol Group · Tirillas para la impresora térmica (sin pantalla).
   Mientras llega la impresora se imprimen con el navegador. Papel de 58 mm (32 letras) o 80 mm (42 letras).
   Cada tirilla es una lista de renglones, igual que los recibos del Parqueadero (js/parqueadero/recibo.js):
     { t: 'texto', c: true (centrado), g: true (letra grande), n: true (negrilla) }
     { raya: true }                      línea punteada
     { a: 'Efectivo', b: '$ 20.000' }    dato a la izquierda y valor a la derecha
     { qr: 'https://…' }                 código QR (necesita js/qr.js; en texto plano no sale)
     { logo: true }                      el logo de Servicom en blanco y negro (js/logo-termico.js); { logo: 'servi10' } el de EDS Servi 10 (js/parqueadero/logo-servi10.js). En texto plano no sale
     { firma: 'M x y L x y…' }           firma dibujada (necesita js/firma.js; en texto plano no sale)
   Plantillas:
     consignacion(d)  la que se grapa con la plata (lleva el código CON-LLEN-… o CON-PARQ-…)
     cierre(d)        el cierre del turno
     remision(d)      la remisión del conductor (js/remisiones/tiquete.js)
     despacho(d)      la remisión del Llenadero (js/llenadero/remision.js)
   sencillo(lista) quita tildes, ñ, ³ y ° para las impresoras que los cambian por símbolos raros.
   Con copia: true sale la marca *** COPIA ***. No son factura de venta.
   Cualquier otra página (por ejemplo Remisiones) puede usar texto(), html() e imprimir() con su propia lista. */
(function (raiz) {
  'use strict';
  const nodo = typeof module !== 'undefined' && module.exports;
  const EMPRESA = (nodo ? require('./empresa.js') : raiz.SERVISOL_EMPRESA) || { nombre: 'Servisol Group', lineas: [] };
  const LOGO = (cual) => (cual === 'servi10' ? (nodo ? require('./parqueadero/logo-servi10.js') : raiz.LOGO_SERVI10) : nodo ? require('./logo-termico.js') : raiz.LOGO_TERMICO);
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

  /* Ancho del papel: lo configura el administrador por punto (71). ancho() lo dice; ancho(80) lo cambia */
  let mmActual = ANCHO_MM;
  const ancho = (mm) => { if (LETRAS[mm]) mmActual = Number(mm); return mmActual; };

  // Nombre del lugar en el papel
  const LUGARES = { llenadero: 'LLENADERO DE AGUA', parqueadero: 'PARQUEADERO' };
  const lugarDe = (s) => LUGARES[String(s || '').toLowerCase()] || String(s || '').toUpperCase();
  const FRANJAS = { dia: 'Dia', noche: 'Noche' };
  const turnoDe = (d) => [d.turno != null && d.turno !== '' ? (/^\d+$/.test(String(d.turno)) ? `N.° ${d.turno}` : d.turno) : '', FRANJAS[d.franja] || ''].filter(Boolean).join(' · ');
  const ESTADOS = { pendiente: 'PENDIENTE DE VERIFICAR', confirmada: 'CONFIRMADA', con_diferencia: 'CON DIFERENCIA', anulada: 'ANULADA' };

  const encabezado = (sede, titulo, codigo, copia) => [
    { t: EMPRESA.nombre.toUpperCase(), c: true, g: true, n: true },
    ...(sede ? [{ t: lugarDe(sede), c: true, n: true }] : []),
    ...(EMPRESA.lineas || []).slice(0, 2).map((t) => ({ t, c: true })),
    { raya: true },
    ...(copia ? [{ t: '*** COPIA ***', c: true, g: true, n: true }] : []),
    { t: titulo, c: true, n: true },
    ...(codigo ? [{ t: codigo, c: true, g: true, n: true }] : []),
    { raya: true },
  ];
  // Espacio en blanco para firmar con esfero, encima de cada raya: 4 renglones, unos 15 mm
  const paraFirmar = () => Array.from({ length: 4 }, () => ({ t: ' ' }));
  const firmas = () => [
    ...paraFirmar(), { t: '______________________' }, { t: 'Entrega' },
    ...paraFirmar(), { t: '______________________' }, { t: 'Recibe' },
  ];
  /* La firma registrada de quien imprime (o el espacio para firmar a mano) con su nombre debajo. `quien`: el que hizo el trabajo.
     Pueden ser distintos: la firma lleva siempre el nombre de su dueño */
  const espacioFirma = (titulo, quien, firma) => [
    ...(firma ? [{ firma: firma.trazos }] : paraFirmar()),
    { t: '______________________________', c: true },
    { t: firma && quien && firma.nombre !== quien ? `Firma: ${firma.nombre}` : `${titulo}${firma || quien ? `: ${firma?.nombre || quien}` : ''}`, c: true },
  ];
  const pie = () => [{ raya: true }, { t: 'No es factura de venta', c: true }];
  const responsable = (nombre, cedula) => [{ t: `Responsable: ${nombre || ''}` }, ...(cedula ? [{ a: 'C.C.', b: cedula }] : [])];

  /* La que se grapa con la plata.
     d: { sede, codigo, turno (número), franja, fecha, responsable, cedula, valor (total), saldoAnterior (la parte de turnos viejos),
          base, esperado (efectivo neto del turno), previo, queda, saldoAntes, saldoQueda, abonos: [{ turno, franja, abierto_en, valor }],
          medio, comprobante, estado, observacion, nota, anulado, motivo, copia }
     Sin `esperado` es una consignación que solo paga turnos anteriores. */
  const consignacion = (d) => {
    const valor = Number(d.valor || 0), viejo = Number(d.saldoAnterior || 0), delTurno = d.esperado != null, estado = d.anulado ? 'anulada' : d.estado || 'pendiente';
    const turno = turnoDe(d), abonos = d.abonos || [];
    return [
      ...encabezado(d.sede, 'CONSIGNACION', d.codigo || (d.numero == null ? '' : `N.° ${numero(d.numero)}`), d.copia),
      ...(turno ? [{ a: 'Turno', b: turno }] : []),
      { a: 'Fecha', b: fecha(d.fecha) },
      { a: 'Hora', b: hora(d.fecha) },
      ...responsable(d.responsable, d.cedula),
      { raya: true },
      ...(delTurno ? [
        ...(Number(d.base) ? [{ a: 'Base (no se consigna)', b: plata(d.base) }] : []),
        { a: 'Efectivo esperado', b: plata(d.esperado) },
        { a: 'Consignado previo', b: plata(d.previo) },
        { raya: true },
      ] : []),
      { t: 'CONSIGNADO AHORA', c: true, n: true },
      { t: plata(valor), c: true, g: true, n: true },
      ...(viejo && delTurno ? [{ a: 'De este turno', b: plata(valor - viejo) }, { a: 'De turnos anteriores', b: plata(viejo) }] : []),
      { raya: true },
      ...(delTurno ? [Number(d.queda) < 0 ? { a: 'Sobrante', b: plata(sobrante(d.queda, valor - viejo)), n: true } : { a: 'Saldo pendiente', b: plata(d.queda), n: true }] : []),
      ...(abonos.length ? [{ t: 'Abona a turnos anteriores:', n: true }, ...abonos.map((x) => ({ a: `${turnoDe(x)} ${fecha(x.abierto_en)}`, b: plata(x.valor) }))] : []),
      ...(viejo || Number(d.saldoAntes) ? [{ a: 'Saldo anterior', b: plata(d.saldoQueda), n: true }] : []),
      { raya: true },
      ...(d.medio ? [{ a: 'Destino', b: d.medio }] : []),
      ...(d.comprobante ? [{ a: 'Comprobante', b: d.comprobante }] : []),
      ...(d.nota ? [{ t: `Nota: ${d.nota}` }] : []),
      { t: ESTADOS[estado] || estado, c: true, n: true, ...(d.anulado ? { g: true } : {}) },
      ...(d.anulado && d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : []),
      ...(!d.anulado && d.observacion ? [{ t: `Observacion: ${d.observacion}` }] : []),
      ...firmas(),
      ...pie(),
    ];
  };

  // Lo que se consignó de más. Si los gastos ya pasaban el efectivo, esa parte no es sobrante
  const sobrante = (queda, valor) => Math.max(0, Math.min(-Number(queda || 0), valor));
  /* Diferencia del conteo de los cierres de antes del 71: 'Cuadra exacto', 'Todo consignado', 'Faltan $ x' o 'Sobran $ x' */
  const diferencia = (pendiente, contado, consignado) => {
    const x = Number(contado || 0) - Number(pendiente || 0);
    if (x === 0) return Number(pendiente || 0) === 0 && Number(consignado || 0) > 0 ? 'Todo consignado' : 'Cuadra exacto';
    return `${x < 0 ? 'Faltan' : 'Sobran'} ${plata(Math.abs(x))}`;
  };

  /* d: { sede, turno, franja, abrio, abiertoEn, cerro, cerradoEn, participantes, lecturas: { ini, fin, m3, descuadre } (llenadero),
          efectivo, transferencias, tarjeta, credito, administracion, gastos, base, consignaciones: [{ numero, codigo, valor, saldo_anterior, anulado }],
          pendiente, saldo: true (cierre del 71: lo que falta queda como saldo) | contado (cierres de antes), motivo, copia } */
  const cierre = (d) => {
    const lista = (d.consignaciones || []).filter((k) => !k.anulado).map((k) => ({ ...k, valor: Number(k.valor || 0) - Number(k.saldo_anterior || 0) })).sort((a, b) => a.numero - b.numero);
    const neto = Number(d.efectivo || 0) - Number(d.gastos || 0);
    const consignado = lista.reduce((s, k) => s + k.valor, 0);
    const pendiente = d.pendiente != null ? Number(d.pendiente) : neto - consignado;
    const contado = d.contado == null ? null : Number(d.contado);
    const l = d.lecturas, turno = turnoDe(d);
    const deMas = pendiente < 0 ? lista.reduce((s, k) => s + sobrante(k.foto?.queda, k.valor), 0) : 0, gastosDeMas = pendiente < 0 && neto - consignado < 0 ? Math.max(0, -pendiente - deMas) : 0;
    return [
      ...encabezado(d.sede, 'CIERRE DE TURNO', '', d.copia),
      ...(turno ? [{ a: 'Turno', b: turno }] : []),
      ...(d.participantes?.length > 1 ? [{ t: `En el turno: ${d.participantes.join(', ')}` }] : []),
      { a: 'Abrio', b: corto(d.abrio) },
      { a: '', b: fechaHora(d.abiertoEn) },
      { a: 'Cerro', b: /autom/i.test(d.cerro || '') ? 'Automatico' : corto(d.cerro) },
      { a: '', b: fechaHora(d.cerradoEn) },
      ...(l ? [{ raya: true },
        ...(l.ini != null ? [{ a: 'Lectura inicial', b: num(l.ini) }] : []),
        ...(l.fin != null ? [{ a: 'Lectura final', b: num(l.fin) }] : []),
        ...(l.ini != null && l.fin != null ? [{ a: 'Marco el medidor', b: `${num(l.fin - l.ini)} m3` }] : []),
        ...(l.m3 != null ? [{ a: 'Agua despachada', b: `${num(l.m3)} m3` }] : []),
        ...(l.descuadre != null ? [{ a: 'Diferencia', b: `${l.descuadre > 0 ? '+' : ''}${num(l.descuadre)} m3`, n: true }] : [])] : []),
      { raya: true },
      { a: 'Efectivo', b: plata(d.efectivo) },
      { a: 'Transferencias', b: plata(d.transferencias) },
      ...(d.tarjeta != null ? [{ a: 'Tarjeta', b: plata(d.tarjeta) }] : []),
      ...(d.credito != null ? [{ a: 'Credito', b: plata(d.credito) }] : []),
      ...(Number(d.administracion) ? [{ a: 'Cobro administracion', b: plata(d.administracion) }] : []),
      { a: 'Gastos', b: plata(d.gastos) },
      ...(Number(d.base) ? [{ a: d.entrega ? 'Base (se queda)' : 'Base (no se consigna)', b: plata(d.base) }] : []),
      // entrega (Parqueadero): no se consigna; el cierre dice cuánto efectivo se entrega
      ...(d.entrega ? [{ raya: true }, { t: neto < 0 ? 'GASTOS SOBRE EL EFECTIVO' : 'EFECTIVO PARA ENTREGAR', c: true, n: true }, { t: plata(Math.abs(neto)), c: true, g: true, n: true }, ...(d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : [])] : [
      { a: 'Efectivo esperado', b: plata(neto), n: true },
      { raya: true },
      { t: 'Consignaciones', n: true },
      ...(lista.length ? lista.map((k) => ({ a: k.codigo || `#${numero(k.numero)}`, b: plata(k.valor) })) : [{ t: 'Ninguna' }]),
      // Se anuló después de cerrar: el cierre queda como fue y se dice la diferencia
      ...(d.consignado != null && Number(d.consignado) !== consignado ? [{ a: 'Anulada despues', b: plata(Number(d.consignado) - consignado) }] : []),
      { a: 'Total consignado', b: plata(d.consignado ?? consignado), n: true },
      { raya: true },
      ...(d.saldo ? [
        ...(gastosDeMas ? [{ t: 'GASTOS SOBRE EL EFECTIVO', c: true, n: true }, { t: plata(gastosDeMas), c: true, g: true, n: true }] : []),
        ...(!gastosDeMas || deMas ? [{ t: pendiente < 0 ? 'SOBRANTE' : 'SALDO PENDIENTE', c: true, n: true },
          { t: plata(gastosDeMas ? deMas : Math.abs(pendiente)), c: true, g: true, n: true }] : []),
        ...(d.motivo ? [{ t: `Motivo: ${d.motivo}` }] : []),
      ] : [
        { a: 'Pendiente mano', b: plata(pendiente), n: true },
        ...(contado == null ? [] : [
          { a: 'Contado mano', b: plata(sinNeg(contado)), n: true },
          { t: diferencia(pendiente, contado, consignado), c: true, g: true, n: true },
          ...(d.motivo && contado !== pendiente ? [{ t: `Motivo: ${d.motivo}` }] : []),
        ]),
      ]),
      ]),
      { raya: true },
      ...firmas(),
      ...pie(),
    ];
  };

  /* El servicio (remisión): el tiquete que se le da al cliente.
     d: { numero, provisional, fecha, salida, cliente, direccion, ciudad, conductor, placa, km, items: [{ servicio, cantidad, unidad }],
          observaciones, recibe, cedula, firmada, lineas (encabezado de Ajustes), qr, firma: { trazos, nombre } de quien lo imprime, copia, anulada } */
  const remision = (d) => [
    { logo: true },
    ...(d.lineas?.length ? d.lineas : [0, 1, 4].map((i) => EMPRESA.lineas?.[i]).filter(Boolean)).map((t, i) => ({ t, c: true, ...(i ? {} : { n: true }) })),
    { raya: true },
    ...(d.copia ? [{ t: '*** COPIA ***', c: true, g: true, n: true }] : []),
    { t: 'SERVICIO', c: true, n: true },
    { t: d.numero ? `No. ${d.numero}` : d.provisional, c: true, g: true, n: true },
    ...(d.numero && d.provisional ? [{ t: `Provisional ${d.provisional}`, c: true }] : []),
    ...(d.numero ? [] : [{ t: 'Número provisional: el oficial se asigna al enviarse.', c: true }]),
    ...(d.anulada ? [{ t: '*** ANULADA ***', c: true, g: true, n: true }] : []),
    { raya: true },
    { a: 'Fecha', b: fecha(d.fecha) },
    { a: 'Hora de entrega', b: hora(d.fecha) },
    ...(d.salida ? [{ a: 'Hora de salida', b: hora(d.salida) }] : []),
    { t: 'Cliente:' }, { t: d.cliente, n: true },
    ...(d.direccion || d.ciudad ? [{ t: `Obra: ${[d.direccion, d.ciudad].filter(Boolean).join(', ')}` }] : []),
    { a: 'Conductor', b: d.conductor },
    { a: 'Placa', b: d.placa },
    ...(d.km != null ? [{ a: 'Km al salir', b: num(d.km) }] : []),
    { raya: true },
    ...d.items.map((i) => ({ a: i.servicio, b: `${num(i.cantidad)} ${i.unidad}`, n: true })),
    { raya: true },
    ...(d.observaciones ? [{ t: `Obs: ${d.observaciones}` }, { raya: true }] : []),
    ...espacioFirma('Despachado por', d.conductor, d.firma),
    ...(d.firmada ? [{ t: 'Firmada en el celular', c: true }] : [...paraFirmar(), { t: '____________________________' }, { t: 'Recibe (firma)' }]),
    { t: `Nombre: ${d.recibe || '____________________'}` },
    { t: `C.C.: ${d.cedula || '______________________'}` },
    ...(d.qr ? [{ qr: d.qr }] : []),
    ...pie(),
  ];

  /* La remisión del Llenadero.
     d: { numero, fecha: '28/12/2026', entrega, salida, senor, ciudad, conductor, placa, m3, valor, descripcion, observaciones,
          despacho (quien despachó), firma: { trazos, nombre } de quien la imprime } */
  const despacho = (d) => {
    const E = EMPRESA.servisol || {}, otro = d.firma && d.despacho && d.firma.nombre !== d.despacho;
    // Un dato largo va en su propio renglón; vacío, queda la raya para escribirlo a mano
    const dato = (a, b) => (b ? (`${a} ${b}`.length > LETRAS[80] ? [{ t: `${a}:` }, { t: b, n: true }] : [{ a, b }]) : [{ a, b: '____________________' }]);
    return [
      { logo: true },
      { t: String(E.razon || EMPRESA.nombre).toUpperCase(), c: true, n: true },
      ...(E.nit ? [{ t: `NIT ${E.nit}`, c: true, n: true }] : []),
      { t: 'LLENADERO DE AGUA', c: true, n: true },
      { t: [E.direccion, d.ciudad].filter(Boolean).join(' - '), c: true },
      ...(E.telefonos?.length ? [{ t: `Tel. ${E.telefonos.join(' - ')}`, c: true }] : []),
      { raya: true },
      { t: 'REMISIÓN DE DESPACHO', c: true, n: true },
      { t: `No. ${d.numero || 'pendiente'}`, c: true, g: true, n: true },
      { raya: true },
      { a: 'Fecha', b: d.fecha },
      ...(d.entrega ? [{ a: 'Hora entrega', b: d.entrega }] : []),
      ...(d.salida ? [{ a: 'Hora salida', b: d.salida }] : []),
      { t: 'Empresa / Señor(es):' }, { t: d.senor || '______________________________', n: true },
      ...dato('Conductor', d.conductor),
      { a: 'PLACA', b: d.placa || '__________', g: true, n: true },
      { raya: true },
      { t: d.descripcion || 'Suministro de agua' },
      { a: 'Cantidad', b: `${num(d.m3)} m³`, n: true },
      { raya: true },
      { a: 'TOTAL', b: plata(d.valor), g: true, n: true },
      { raya: true },
      ...(d.observaciones ? [{ t: `Obs: ${d.observaciones}` }] : []),
      ...(otro ? dato('Despachó', d.despacho) : []),
      ...espacioFirma('Despachado por', d.despacho, d.firma),
      ...paraFirmar(),
      { t: '______________________________', c: true },
      { t: 'Recibido por (firma y sello)', c: true },
      { raya: true },
      { t: 'Documento de control interno de despacho. No reemplaza la factura electrónica de venta.', c: true },
    ];
  };

  // Sin tildes ni signos raros: "Señor, 5 m³ · 30 °C" → "Senor, 5 m3 - 30 oC"
  const CAMBIOS = { '³': '3', '²': '2', '°': 'o', 'º': 'o', 'ª': 'a', '·': '-', '–': '-', '—': '-', '−': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...' };
  const plano = (t) => String(t ?? '').replace(/[³²°ºª·–—−“”‘’…]/g, (c) => CAMBIOS[c]).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e\n]/g, ' ');
  const sencillo = (lista) => lista.map((r) => ({ ...r, ...(r.t != null ? { t: plano(r.t) } : {}), ...(r.a != null ? { a: plano(r.a), b: plano(r.b) } : {}) }));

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
  const texto = (lista, ancho = anchoDe(mmActual)) => lista.flatMap((r) => {
    if (r.raya) return ['-'.repeat(ancho)];
    if (r.qr || r.firma || r.logo) return [];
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
    return `<div class="recibo"${mmActual >= 80 ? ' style="max-width:360px"' : ''}>${lista.map((r) => {
      const k = `${r.c ? ' r-c' : ''}${r.g ? ' r-g' : ''}${r.n ? ' r-n' : ''}`;
      return r.raya ? '<hr>' : r.logo ? (LOGO(r.logo) ? `<img class="r-logo" src="${LOGO(r.logo).png}" width="${LOGO(r.logo).ancho}" height="${LOGO(r.logo).alto}" alt="${LOGO(r.logo).nombre}" style="display:block;width:${LOGO(r.logo).ancho / 8}mm;max-width:100%;height:auto;margin:0 auto 6px">` : '') : r.firma ? `<svg class="r-firma" viewBox="0 0 50 14" style="display:block;width:50mm;max-width:80%;margin:6px auto -8px" role="img" aria-label="Firma">${raiz.Firma ? raiz.Firma.svg(r.firma, 1, 1, 48, 12, 0.5, '#000') : ''}</svg>` : r.qr ? `<div class="r-qr" style="width:104px;margin:8px auto">${(nodo ? require('./qr.js') : raiz.ServisolQR).svg(r.qr)}</div>` : r.a != null ? `<div class="r-dos${k}"><span>${esc(r.a)}</span><span>${esc(r.b)}</span></div>` : `<div class="${k.trim()}">${String(r.t).trim() ? esc(r.t) : '&nbsp;'}</div>`;
    }).join('')}</div>`;
  };
  // Los rollos de 80 mm imprimen 72 mm: con 68 mm de texto y los márgenes no se corta a los lados
  const imprimir = (lista, { anchoMm = mmActual } = {}) => {
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(fr);
    const d = fr.contentDocument;
    d.open();
    d.write(`<!doctype html><html><head><meta charset="utf-8"><style>@page { size: ${anchoMm}mm auto; margin: 2mm }body{margin:0;width:${anchoMm >= 80 ? 68 : anchoMm - 4}mm;font:${anchoMm >= 80 ? 11 : 10}px/1.35 Consolas,ui-monospace,monospace;color:#000}
      .recibo{all:unset;display:block;max-width:none!important}.r-c{text-align:center}.r-g{font-size:15px}.r-n{font-weight:700}.r-dos{display:flex;justify-content:space-between;gap:6px}.r-dos span:last-child{text-align:right}hr{border:0;border-top:1px dashed #000;margin:4px 0}</style></head><body>${html(lista)}</body></html>`);
    d.close();
    // El logo tiene que estar listo antes de abrir la impresión; si falla, sale sin él
    const listo = Promise.all([...d.images].map((i) => i.decode().catch(() => {})));
    setTimeout(async () => { await Promise.race([listo, new Promise((ok) => setTimeout(ok, 1500))]); fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); }, 100);
  };

  const api = { ANCHO_MM, LETRAS, anchoDe, ancho, logo: LOGO, lugarDe, consignacion, cierre, remision, despacho, espacioFirma, sencillo, diferencia, texto, html, imprimir, numero, plata };
  if (nodo) module.exports = api;
  else raiz.TiqueteTermico = api;
})(typeof window !== 'undefined' ? window : globalThis);
})(ventana, undefined);
const LETRAS = {"nota":"IBM Plex Mono, Copyright 2017 IBM Corp., SIL Open Font License 1.1. 16 grises, comprimido","w":20,"h":42,"an":3920,"chars":"!\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿ–—‘’“”…•","letras":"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","logo":{"w":460,"h":163,"d":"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"}};
// Servisol Group · Lo que usa la función "drive": nombres de los archivos y el recibo como imagen PNG, sin navegador.
// Lo une armar.mjs. TT, QR, EMP vienen de la página (js/tiquete-termico.js, js/qr.js, js/empresa.js); L son las letras y el logo (letras.json).
const piezas = (TT, QR, L) => {
  const TZ = 'America/Bogota';
  const dia = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
  const limpio = (t, largo, si) => String(t ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, largo).replace(/[. ]+$/, '') || si;
  // Los mismos nombres de la carpeta del computador: Servicios «26-12», Parqueadero «2026-12». Llenadero «26-12», con una carpeta para cada cosa
  const mesDe = (w) => (w.modulo === 'parqueadero' ? dia(w.fecha).slice(0, 7) : dia(w.fecha).slice(2, 7));
  const carpetaDe = (w) => mesDe(w) + (w.modulo !== 'llenadero' ? '' : w.datos.clase === 'venta' ? '/Transferencias' : '/Pagos de crédito');
  const nombre = (w) => {
    const d = w.datos;
    if (w.modulo === 'parqueadero') return `${limpio(d.empresa, 80, 'Particular')} - ${limpio(d.placa, 80, '')} - ${mesDe(w)}`;
    const [, m, x] = dia(w.fecha).split('-');
    if (w.modulo === 'llenadero') {
      const que = d.clase === 'venta' ? limpio(String(d.placa || '').replace(/-/g, ''), 12, 'Sin placa') : d.clase === 'pago' ? `Pago ${d.numero}` : 'Saldo a favor';
      return `${x}-${m} ${limpio(d.empresa, 60, 'Particular')} - ${que} - $ ${String(Math.round(Number(d.valor) || 0)).replace(/\B(?=(\d{3})+$)/g, '.')}`;
    }
    return `${x}-${m} ${limpio(d.cliente, 60, 'Sin nombre')} - No. ${d.numero}${w.tipo === 'foto' ? ' foto' : d.estado === 'anulada' ? ' ANULADO' : ''}`;
  };

  const abrir = async (t) => { const b = Uint8Array.from(atob(t), (c) => c.charCodeAt(0)); return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); };
  let hechas = null; const letras = () => (hechas = hechas || Promise.all([abrir(L.letras), abrir(L.logo.d)]));
  const crc = (() => { const T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }); return (b) => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
  // g: un número de 0 (blanco) a 15 (negro) por punto
  const png = async (g, w, h) => {
    const fila = Math.ceil(w / 2), datos = new Uint8Array((fila + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) datos[y * (fila + 1) + 1 + (x >> 1)] |= (15 - g[y * w + x]) << (x & 1 ? 0 : 4);
    if (w & 1) for (let y = 0; y < h; y++) datos[y * (fila + 1) + fila] |= 15;
    const z = new Uint8Array(await new Response(new Blob([datos]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    const parte = (n, d) => { const r = new Uint8Array(d.length + 12), v = new DataView(r.buffer); v.setUint32(0, d.length); for (let i = 0; i < 4; i++) r[4 + i] = n.charCodeAt(i); r.set(d, 8); v.setUint32(d.length + 8, crc(r.subarray(4, d.length + 8))); return r; };
    const cab = new Uint8Array(13), v = new DataView(cab.buffer); v.setUint32(0, w); v.setUint32(4, h); cab.set([4, 0, 0, 0, 0], 8); // 16 grises
    const ps = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), parte('IHDR', cab), parte('IDAT', z), parte('IEND', new Uint8Array())], out = new Uint8Array(ps.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of ps) { out.set(x, i); i += x.length; } return out;
  };

  // Los mismos renglones del tiquete que imprime Servicios (js/remisiones/tiquete.js), sin la firma registrada de nadie
  const renglones = (r, a) => {
    const l = TT.remision({ numero: r.numero, provisional: r.codigo_provisional, fecha: r.entregado_en, salida: r.salio_en, cliente: r.cliente, direccion: r.direccion, ciudad: r.ciudad, conductor: r.conductor_nombre,
      placa: String(r.placa).replace(/^([A-Z]{3})(\d{3})$/, '$1-$2'), items: r.items, observaciones: r.observaciones, recibe: r.recibe_nombre, cedula: r.recibe_cedula, firmada: !!r.firma_url, firma: null,
      lineas: a.tiquete_lineas || [], qr: a.tiquete_qr === false ? '' : `https://servisol.com.co/entregas.html?v=${r.id}`, anulada: r.estado === 'anulada' });
    return a.tiquete_ascii ? TT.sencillo(l) : l;
  };
  const recibo = async (r, a) => {
    const [F, G] = await letras(), ls = renglones(r, a), n = TT.anchoDe(a.papel_mm || 58), M = 28, W = n * L.w + M * 2, qr = ls.find((x) => x.qr)?.qr;
    const reng = ls.flatMap((x) => (x.qr || x.logo ? [] : TT.texto([x], n).split('\n').map((t) => ({ t, n: x.n })))), top = M + L.logo.h + 20, lado = 260, H = reng.length * L.h + top + M + (qr ? lado + 28 : 0), g = new Uint8Array(W * H);
    const punto = (B, i) => (i & 1 ? B[i >> 1] & 15 : B[i >> 1] >> 4);
    for (let y = 0, x0 = (W - L.logo.w) >> 1; y < L.logo.h; y++) for (let x = 0; x < L.logo.w; x++) g[(y + M) * W + x0 + x] = punto(G, y * L.logo.w + x);
    reng.forEach((f, j) => [...f.t.normalize('NFC').replace(/[\u00a0\u202f\u2009]/g, ' ')].forEach((l, i) => {
      if (l === ' ') return; let k = L.chars.indexOf(l); if (k < 0) k = L.chars.indexOf('?');
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) { const v = punto(F, (y + (f.n ? L.h : 0)) * L.an + k * L.w + x); if (v) g[(top + j * L.h + y) * W + M + i * L.w + x] = v; }
    }));
    if (qr) { const m = QR.matriz(qr), e = Math.floor(lado / m.length), x0 = (W - e * m.length) >> 1, y0 = top + reng.length * L.h + 14; m.forEach((f, j) => f.forEach((si, i) => { if (si) for (let y = 0; y < e; y++) g.fill(15, (y0 + j * e + y) * W + x0 + i * e, (y0 + j * e + y) * W + x0 + (i + 1) * e); })); }
    return png(g, W, H);
  };
  return { mesDe, carpetaDe, nombre, renglones, recibo };
};
const P = piezas(ventana.TiqueteTermico, ventana.ServisolQR, LETRAS);
// ---------- FIN DE LAS PIEZAS ----------

const URL_BASE = Deno.env.get('SUPABASE_URL')!;
const secretas = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); } catch { return {}; } })();
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || secretas.default || Object.values(secretas)[0] as string;
const CLIENTE = (Deno.env.get('GOOGLE_CLIENT_ID') || '').trim(), SECRETO = (Deno.env.get('GOOGLE_CLIENT_SECRET') || '').trim();
const VUELTA = 'https://servisol.com.co/drive.html', PERMISO = 'https://www.googleapis.com/auth/drive.file';
const RAIZ = 'Comprobantes Servisol', DRIVE = 'https://www.googleapis.com/drive/v3/files', SUBIR = 'https://www.googleapis.com/upload/drive/v3/files';
const CAMPOS = 'id,name,trashed,size,sha256Checksum', CARPETA = 'application/vnd.google-apps.folder';
const NOMBRE: Record<string, string> = { servicios: 'Servicios', parqueadero: 'Parqueadero', llenadero: 'Llenadero' }, CUBO: Record<string, string> = { servicios: 'rem-evidencias', parqueadero: 'parq-comprobantes', llenadero: 'llen-comprobantes' };
const TIEMPO = 75000; // para de tomar trabajos nuevos; el resto sigue en la próxima vuelta

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const resp = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fallo = (mensaje: string, estado = 400) => resp({ error: mensaje }, estado);

const admin = createClient(URL_BASE, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const web = admin.schema('web');
// deno-lint-ignore no-explicit-any
type Todo = any;
const rpc = async (nombre: string, datos = {}): Promise<Todo> => { const { data, error } = await web.rpc(nombre, datos); if (error) throw new Error(`${nombre}: ${error.message}`); return data; };
const igual = (a: string, b: string) => { const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b); let d = x.length ^ y.length; for (let i = 0; i < y.length; i++) d |= (x[i] ?? 0) ^ y[i]; return d === 0; };
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (b: Uint8Array) => hex(await crypto.subtle.digest('SHA-256', b as BufferSource));

/* ---------- Google ---------- */
class Cortado extends Error {} // Google ya no acepta el permiso: hay que conectar otra vez
class Lleno extends Error {}   // sin espacio en Drive
class NoEsta extends Error {}
const pedirToken = async (datos: Record<string, string>) => {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20000), body: new URLSearchParams({ client_id: CLIENTE, client_secret: SECRETO, ...datos }) });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  console.warn('Google no dio acceso:', r.status, j.error); // nunca se escribe el permiso
  if (j.error === 'invalid_grant') throw new Cortado('Google pide conectar otra vez');
  throw new Error(j.error === 'invalid_client' ? 'Las claves de Google no son válidas' : 'Google no respondió');
};
let token = '';
const google = async (url: string, o: RequestInit = {}): Promise<Todo> => {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...o, signal: AbortSignal.timeout(40000), headers: { ...o.headers, Authorization: `Bearer ${token}` } });
    if (r.ok) return r.status === 204 ? null : await r.json();
    const t = await r.text(), motivo = t.match(/"reason":\s*"(\w+)"/)?.[1] || '';
    if (r.status === 404) throw new NoEsta('No está en Drive');
    if (motivo === 'storageQuotaExceeded') throw new Lleno('El Drive está lleno');
    if (r.status === 401) throw new Cortado('Google pide conectar otra vez');
    if ((r.status === 429 || r.status >= 500 || /[rR]ateLimitExceeded/.test(motivo)) && i < 2) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i)); continue; }
    throw new Error(`Drive ${r.status} ${motivo}`);
  }
};
const mirar = async (id: string): Promise<Todo> => { try { const x = await google(`${DRIVE}/${encodeURIComponent(id)}?fields=${CAMPOS}`); return x.trashed ? null : x; } catch (e) { if (e instanceof NoEsta) return null; throw e; } };

// Las carpetas se buscan por el número que quedó anotado. Si la persona la botó, se hace otra
const carpetas = (sabidas: Record<string, string>) => {
  const vistas = new Map<string, string>();
  const de = async (ruta: string): Promise<string> => {
    if (vistas.has(ruta)) return vistas.get(ruta)!;
    const i = ruta.lastIndexOf('/'), papa = i < 0 ? null : await de(ruta.slice(0, i));
    let id = sabidas[ruta] && await mirar(sabidas[ruta]) ? sabidas[ruta] : '';
    if (!id) {
      id = (await google(`${DRIVE}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ruta.slice(i + 1), mimeType: CARPETA, ...(papa ? { parents: [papa] } : {}) }) })).id;
      await rpc('drive_carpeta', { p_ruta: ruta, p_drive_id: id });
      for (const k of Object.keys(sabidas)) if (k.startsWith(ruta + '/')) delete sabidas[k]; // las de adentro se fueron con ella
    }
    vistas.set(ruta, id); return id;
  };
  return de;
};

const subir = async (b: Uint8Array, tipo: string, nombre: string, papa: string, antes: string | null, mover: boolean): Promise<Todo> => {
  let viejo: Todo = null;
  if (antes) viejo = await google(`${DRIVE}/${encodeURIComponent(antes)}?fields=id,trashed,parents`).catch((e) => { if (e instanceof NoEsta) return null; throw e; });
  if (viejo?.trashed) viejo = null;
  const raya = 'servisol' + crypto.randomUUID(), T = new TextEncoder();
  const cabeza = T.encode(`--${raya}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, ...(viejo ? {} : { parents: [papa] }) })}\r\n--${raya}\r\nContent-Type: ${tipo}\r\n\r\n`), pie = T.encode(`\r\n--${raya}--`);
  const cuerpo = new Uint8Array(cabeza.length + b.length + pie.length); cuerpo.set(cabeza); cuerpo.set(b, cabeza.length); cuerpo.set(pie, cabeza.length + b.length);
  const mueve = viejo && mover && !viejo.parents?.includes(papa) ? `&addParents=${papa}&removeParents=${(viejo.parents || []).join(',')}` : '';
  const x = await google(`${SUBIR}${viejo ? '/' + encodeURIComponent(viejo.id) : ''}?uploadType=multipart&fields=${CAMPOS}${mueve}`, { method: viejo ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${raya}` }, body: cuerpo });
  const s = await sha(b);
  if (x.sha256Checksum !== s) throw new Error('El archivo no llegó completo');
  return { id: x.id, sha: s };
};

/* ---------- Una vuelta: borrar lo que ya se puede y subir lo que falta ---------- */
const bajar = async (cubo: string, ruta: string) => {
  const { data, error } = await admin.storage.from(cubo).download(ruta);
  if (error || !data?.size) throw new Error('No se pudo leer la foto'); return { b: new Uint8Array(await data.arrayBuffer()), tipo: data.type };
};
const vuelta = async () => {
  const fin = Date.now() + TIEMPO, t = await rpc('drive_tomar', { p_max: 20 });
  if (!t) return { ocupado: true };
  let bien = 0, mal = 0, fuera = 0, error: string | null = null, cortado = false;
  try {
    token = (await pedirToken({ grant_type: 'refresh_token', refresh_token: t.permiso })).access_token;
    const carpeta = carpetas(t.carpetas);
    for (const w of t.trabajos) {
      if (Date.now() > fin) break;
      try {
        const mes = P.carpetaDe(w), quien = NOMBRE[w.modulo]; let b: Uint8Array, tipo: string, ext: string;
        if (w.tipo === 'recibo') { b = await P.recibo(w.datos, t.ajustes || {}); tipo = 'image/png'; ext = 'png'; }
        else { const f = await bajar(w.cubo || CUBO[w.modulo], w.ruta); b = f.b; ext = w.ruta.split('.').pop()!.toLowerCase(); tipo = ext === 'webp' ? 'image/webp' : 'image/jpeg'; }
        const papa = await carpeta(`${RAIZ}/${quien}/${mes}`);
        const nombre = await rpc('drive_nombre', { p_modulo: w.modulo, p_tipo: w.tipo, p_ref: w.ref, p_carpeta: mes, p_base: P.nombre(w), p_ext: ext });
        const x = await subir(b, tipo, nombre, papa, w.drive_id, true);
        await rpc('drive_subido', { p_modulo: w.modulo, p_tipo: w.tipo, p_ref: w.ref, p_origen: w.origen, p_drive_id: x.id, p_sha: x.sha, p_bytes: b.length }); bien++;
      } catch (e) {
        if (e instanceof Cortado || e instanceof Lleno) throw e;
        mal++; console.warn('No subió', w.modulo, w.tipo, w.ref, (e as Error).message);
        await rpc('drive_fallo', { p_modulo: w.modulo, p_tipo: w.tipo, p_ref: w.ref, p_error: (e as Error).message });
      }
    }
    for (const f of t.borrar) {
      if (Date.now() > fin) break;
      try {
        const aqui = await sha((await bajar(CUBO[f.modulo], f.ruta)).b); let todas = f.archivos.length > 0;
        for (const a of f.archivos) if ((await mirar(a.drive_id))?.sha256Checksum !== aqui) { todas = false; await rpc('drive_olvidar', { p_modulo: f.modulo, p_ref: a.ref }); }
        if (!todas || !await rpc('drive_se_puede_borrar', { p_modulo: f.modulo, p_ruta: f.ruta })) continue;
        const { error: x } = await admin.storage.from(CUBO[f.modulo]).remove([f.ruta]); if (x) throw x; fuera++;
      } catch (e) { if (e instanceof Cortado) throw e; console.warn('No se borró', f.modulo, (e as Error).message); }
    }
    await rpc('drive_fotos_fuera');
    if (mal && !bien) error = 'No se pudo subir. Se intenta otra vez solo.';
  } catch (e) { cortado = e instanceof Cortado; error = (e as Error).message; console.error(error); }
  await rpc('drive_soltar', { p_error: error, p_cortado: cortado });
  return { bien, mal, fuera, error };
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fallo('Método no permitido', 405);
  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return fallo('Datos no válidos'); }
  try {
    if (p?.accion === 'reloj') {
      if (!igual(req.headers.get('x-drive-clave') || '', await rpc('drive_clave'))) return fallo('No permitido', 403);
      return resp(await vuelta());
    }
    const { data: quien, error } = await admin.auth.getUser((req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
    if (error || !quien?.user) return fallo('Sesión no válida', 401);
    const { data: yo } = await web.from('perfiles').select('id, rol, activo').eq('id', quien.user.id).maybeSingle();
    if (!yo?.activo || yo.rol !== 'admin') return fallo('Solo el administrador puede hacer esto', 403);
    if (!CLIENTE || !SECRETO) return fallo('Faltan las claves de Google en Supabase', 500);

    if (p.accion === 'salir') {
      const v = hex(crypto.getRandomValues(new Uint8Array(24)));
      await rpc('drive_salir', { p_quien: yo.id, p_vuelta: v });
      return resp({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: CLIENTE, redirect_uri: VUELTA, response_type: 'code', scope: PERMISO, access_type: 'offline', prompt: 'select_account consent', state: v }) });
    }
    if (p.accion === 'volver') {
      if (!await rpc('drive_volver', { p_quien: yo.id, p_vuelta: String(p.vuelta || '') })) return fallo('Ese permiso ya venció. Conecte otra vez.');
      let j: Todo;
      try { j = await pedirToken({ grant_type: 'authorization_code', code: String(p.codigo || ''), redirect_uri: VUELTA }); } catch (e) { return fallo(e instanceof Cortado ? 'Ese permiso ya venció. Conecte otra vez.' : (e as Error).message); }
      if (!j.refresh_token || !String(j.scope || '').split(' ').includes(PERMISO)) return fallo('Falta marcar el permiso de Google Drive. Conecte otra vez y márquelo.');
      token = j.access_token;
      const u = (await google('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).user?.emailAddress || '';
      await rpc('drive_conectar', { p_quien: yo.id, p_permiso: j.refresh_token, p_correo: u });
      return resp({ correo: u });
    }
    if (p.accion === 'ya') return resp(await vuelta());
    return fallo('Acción no válida');
  } catch (e) { console.error((e as Error).message); return fallo('No se pudo completar', 500); }
});
