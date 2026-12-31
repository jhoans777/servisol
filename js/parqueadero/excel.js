/* Servisol · Parqueadero · Arma un archivo de Excel (.xlsx) sin librerías.
   libro([{ nombre, columnas: [{ t: 'Título', ancho: 12, tipo: 'texto'|'num'|'decimal'|'plata'|'fecha'|'fechahora' }], filas: [[...]], filtro: true }]) → Uint8Array
   'num' muestra enteros (7,5 se ve 8); 'decimal' muestra lo que haya (7,5).
   Fechas: 'AAAA-MM-DD' (fecha) o milisegundos ya pasados a la hora de Colombia (fechahora).
   Colores (opcional): una casilla puede ser { v: valor, fondo: '#rrggbb', letra: '#rrggbb', negrita: true, centro: true };
   una columna puede traer fondo y letra para su encabezado; 'arriba' son filas que van entre el título y la tabla.
   'borde' le pone líneas negras alrededor a la casilla o al encabezado; 'cuadro', líneas grises.
   'debajo' es un texto pequeño y gris que va en la misma casilla, debajo del valor (con 'ajusta').
   Presentación (opcional): 'encoge' achica el texto de la casilla para que quepa y 'ajusta' lo parte en renglones; en la hoja,
   'alto' es la altura de los renglones (una fila puede traer la suya en fila.alto; 'altoCab' es la del encabezado), 'fijaNombre' deja quieta la primera columna e 'imprime' la pone acostada y a lo ancho de una página. */
(function (raiz) {
  'use strict';
  const xml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // caracteres que Excel no acepta
  const col = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const BASE = Date.UTC(1899, 11, 30);
  const serial = (v, tipo) => {
    if (tipo === 'fecha') { const [a, m, d] = String(v).slice(0, 10).split('-').map(Number); return (Date.UTC(a, m - 1, d) - BASE) / 864e5; }
    return (Number(v) - BASE) / 864e5; // fechahora: milisegundos "de pared" en UTC
  };
  const ESTILO = { texto: 0, cab: 1, plata: 2, fecha: 3, fechahora: 4, num: 5, titulo: 6, decimal: 0 }; // decimal: el formato General de Excel
  const FORMATO = { texto: 0, plata: 164, fecha: 165, fechahora: 166, num: 1, decimal: 0 };
  // Fila donde empieza la tabla: después del título (fila 1) y de las filas de 'arriba', con una fila vacía entre cada parte
  const inicio = (h) => (h.titulo ? 2 : 0) + (h.arriba?.length ? h.arriba.length + 1 : 0) + 1;
  const valido = (c) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(c || ''));
  const hexA = (c) => { const h = String(c).replace('#', '').toUpperCase(); return 'FF' + (h.length === 3 ? h.replace(/./g, '$&$&') : h); }; // #fff → FFFFFFFF

  // Estilos de color que se van pidiendo; van después de los de siempre (si no se pide ninguno, el archivo sale igual que antes)
  const colores = () => {
    const fills = [], fonts = [], xfs = [], mapa = new Map();
    const pedir = (lista, base, clave) => { let i = lista.indexOf(clave); if (i < 0) { lista.push(clave); i = lista.length - 1; } return base + i; };
    const estilo = (o, tipo, cab) => {
      const fondo = valido(o.fondo) ? hexA(o.fondo) : '', letra = valido(o.letra) ? hexA(o.letra) : '';
      const negrita = !!(o.negrita || cab), centro = !!(o.centro ?? (cab || fondo));
      const fmt = cab ? 0 : FORMATO[tipo] ?? 0, aj = (o.encoge ? ' shrinkToFit="1"' : '') + (o.ajusta ? ' wrapText="1"' : ''), borde = o.borde ? 2 : o.cuadro ? 3 : fondo ? 1 : 0, k = [fondo, letra, negrita, centro, fmt, borde].join('|') + aj;
      if (!mapa.has(k)) {
        const fill = fondo ? pedir(fills, 3, fondo) : 0, font = letra || negrita ? pedir(fonts, 3, `${letra}|${negrita}`) : 0;
        xfs.push(`<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${borde}" xfId="0"${fmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${borde ? ' applyBorder="1"' : ''}${centro || aj ? ` applyAlignment="1"><alignment${centro ? ' horizontal="center"' : ''} vertical="center"${aj}/></xf>` : '/>'}`);
        mapa.set(k, 7 + xfs.length - 1);
      }
      return mapa.get(k);
    };
    const css = () => ({
      fills: fills.map((f) => `<fill><patternFill patternType="solid"><fgColor rgb="${f}"/><bgColor indexed="64"/></patternFill></fill>`).join(''),
      fonts: fonts.map((f) => { const [c, b] = f.split('|'); return `<font>${b === 'true' ? '<b/>' : ''}<sz val="11"/>${c ? `<color rgb="${c}"/>` : ''}<name val="Calibri"/></font>`; }).join(''),
      nFills: fills.length, nFonts: fonts.length, nXfs: xfs.length, xfs: xfs.join(''),
    });
    return { estilo, css };
  };

  const casilla = (v, tipo, ref, C) => {
    const o = v && typeof v === 'object' ? v : null, x = o ? o.v : v;
    const s = o && (o.fondo || o.letra || o.negrita || o.centro || o.encoge || o.ajusta || o.borde || o.cuadro) ? C.estilo(o, tipo) : null;
    if (x === null || x === undefined || x === '') return s === null ? '' : `<c r="${ref}" s="${s}"/>`;
    if (o?.debajo) return `<c r="${ref}" t="inlineStr" s="${s ?? 0}"><is><r><rPr><b/><sz val="12"/><rFont val="Calibri"/></rPr><t xml:space="preserve">${xml(x)}</t></r><r><rPr><sz val="8"/><color rgb="FF737373"/><rFont val="Calibri"/></rPr><t xml:space="preserve">\n${xml(o.debajo)}</t></r></is></c>`;
    if (tipo !== 'texto' && !Number.isNaN(tipo.startsWith('fecha') ? serial(x, tipo) : Number(x)))
      return `<c r="${ref}" s="${s ?? ESTILO[tipo]}"><v>${tipo.startsWith('fecha') ? serial(x, tipo) : Number(x)}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${s === null ? '' : ` s="${s}"`}><is><t xml:space="preserve">${xml(x)}</t></is></c>`;
  };

  const hoja = (h, C) => {
    const { columnas, filas, filtro, titulo } = h, out = [], arranca = inicio(h), alto = h.alto ? ` ht="${h.alto}" customHeight="1"` : '', px = h.fijaNombre ? 1 : 0;
    if (titulo) out.push(`<row r="1"><c r="A1" t="inlineStr" s="${ESTILO.titulo}"><is><t xml:space="preserve">${xml(titulo)}</t></is></c></row>`);
    (h.arriba || []).forEach((f, n) => {
      const r = (titulo ? 3 : 1) + n;
      out.push(`<row r="${r}">${f.map((v, i) => casilla(v, 'texto', `${col(i)}${r}`, C)).join('')}</row>`);
    });
    out.push(`<row r="${arranca}"${h.altoCab ? ` ht="${h.altoCab}" customHeight="1"` : alto}>${columnas.map((c, i) => `<c r="${col(i)}${arranca}" t="inlineStr" s="${c.fondo || c.letra ? C.estilo(c, 'texto', true) : ESTILO.cab}"><is><t xml:space="preserve">${xml(c.t)}</t></is></c>`).join('')}</row>`);
    filas.forEach((f, n) => {
      const r = arranca + 1 + n;
      out.push(`<row r="${r}"${f.alto ? ` ht="${f.alto}" customHeight="1"` : alto}>${f.map((v, i) => casilla(v, columnas[i]?.tipo || 'texto', `${col(i)}${r}`, C)).join('')}</row>`);
    });
    const ult = arranca + filas.length;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${h.imprime ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>\n' : ''}<sheetViews><sheetView${h.imprime ? ' showGridLines="0"' : ''} workbookViewId="0"><pane ${px ? 'xSplit="1" ' : ''}ySplit="${arranca}" topLeftCell="${px ? 'B' : 'A'}${arranca + 1}" activePane="${px ? 'bottomRight' : 'bottomLeft'}" state="frozen"/></sheetView></sheetViews>
<cols>${columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho || (c.tipo === 'fechahora' ? 17 : 14)}" customWidth="1"/>`).join('')}</cols>
<sheetData>${out.join('')}</sheetData>${filtro && filas.length ? `<autoFilter ref="A${arranca}:${col(columnas.length - 1)}${ult}"/>` : ''}${h.imprime ? '<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' : ''}</worksheet>`;
  };

  const ESTILOS = (x) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;\\ #,##0"/><numFmt numFmtId="165" formatCode="d/mm/yyyy"/><numFmt numFmtId="166" formatCode="d/mm/yyyy\\ h:mm"/></numFmts>
<fonts count="${3 + x.nFonts}"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font>${x.fonts}</fonts>
<fills count="${3 + x.nFills}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B5D63"/><bgColor indexed="64"/></patternFill></fill>${x.fills}</fills>
<borders count="${x.nXfs ? 4 : 1}"><border><left/><right/><top/><bottom/><diagonal/></border>${x.nXfs ? `<border><left style="thin"><color rgb="FFFFFFFF"/></left><right style="thin"><color rgb="FFFFFFFF"/></right><top style="thin"><color rgb="FFFFFFFF"/></top><bottom style="thin"><color rgb="FFFFFFFF"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((l) => `<${l} style="thin"><color rgb="FF7F7F7F"/></${l}>`).join('')}<diagonal/></border>` : ''}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${7 + x.nXfs}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>${x.xfs}</cellXfs>
</styleSheet>`;

  // ZIP sin comprimir (método "store"): suficiente para Excel y sin librerías
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const zip = (archivos) => {
    const enc = new TextEncoder(), partes = [], central = []; let pos = 0;
    const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const [nombre, texto] of archivos) {
      const n = enc.encode(nombre), d = enc.encode(texto), c = crc32(d);
      const comun = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length)];
      const loc = new Uint8Array([...u32(0x04034b50), ...comun, ...u16(0)]);
      partes.push(loc, n, d);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...comun, ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(pos)]), n);
      pos += loc.length + n.length + d.length;
    }
    const tam = central.reduce((t, x) => t + x.length, 0);
    const fin = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(archivos.length), ...u16(archivos.length), ...u32(tam), ...u32(pos), ...u16(0)]);
    const todo = [...partes, ...central, fin], out = new Uint8Array(todo.reduce((t, x) => t + x.length, 0));
    let o = 0; for (const x of todo) { out.set(x, o); o += x.length; }
    return out;
  };

  const libro = (hojas) => {
    const nombres = hojas.map((h, i) => xml(String(h.nombre || `Hoja ${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)));
    const C = colores(), xmlHojas = hojas.map((h) => hoja(h, C)); // primero las hojas: así se sabe qué colores pidieron
    return zip([
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nombres.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${hojas.map((h, i) => h.filtro && h.filas.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${nombres[i].replace(/'/g, "''")}'!$A$${inicio(h)}:$${col(h.columnas.length - 1)}$${inicio(h) + h.filas.length}</definedName></definedNames>` : '').join('').replace(/<\/definedNames><definedNames>/g, '')}</workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', ESTILOS(C.css())],
      ...xmlHojas.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x]),
    ]);
  };

  // Hoja «Recibió administración»: lo que cada administrador o gerente recibió sin turno (web.parq_recibido_jefes, supabase/84)
  const hojaRecibido = (lista, mes) => {
    const abonos = lista.some((q) => Number(q.abonos));
    const cs = [['Carros diarios', 'num', 'carros'], ['Carros: efectivo', 'plata', 'carros_efectivo'], ['Carros: transferencia', 'plata', 'carros_transferencia'], ['Carros: tarjeta', 'plata', 'carros_tarjeta'],
      ['Pagos mensuales', 'num', 'meses'], ['Mensuales: efectivo', 'plata', 'meses_efectivo'], ['Mensuales: transferencia', 'plata', 'meses_transferencia'], ['Mensuales: tarjeta', 'plata', 'meses_tarjeta'],
      ...(abonos ? [['Abonos: efectivo', 'plata', 'abonos_efectivo'], ['Abonos: transferencia', 'plata', 'abonos_transferencia'], ['Abonos: tarjeta', 'plata', 'abonos_tarjeta']] : []),
      ['TOTAL EFECTIVO', 'plata', 'efectivo'], ['TOTAL TRANSFERENCIA', 'plata', 'transferencia'], ['TOTAL TARJETA', 'plata', 'tarjeta']];
    return { nombre: 'Recibió administración', titulo: `Recibido por administradores y gerentes en ${mes}`, arriba: [['No está en la caja de ningún turno.']],
      columnas: [{ t: 'Nombre', ancho: 28 }, ...cs.map(([t, tipo]) => ({ t, tipo, ancho: tipo === 'num' ? 11 : 17 }))],
      filas: !lista.length ? [['Nadie recibió plata por fuera de los turnos']] : [...lista.map((q) => [q.nombre, ...cs.map(([, , k]) => Number(q[k]) || 0)]),
        [{ v: 'TOTAL', negrita: true }, ...cs.map(([, , k]) => ({ v: lista.reduce((t, q) => t + (Number(q[k]) || 0), 0), negrita: true }))]] };
  };

  const api = { libro, col, serial, hojaRecibido };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ParqExcel = api;
})(typeof window !== 'undefined' ? window : globalThis);
