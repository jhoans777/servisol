/* Servisol Group · Nómina: el comprobante de pago en PDF y la carpeta "Comprobantes" del computador.
   El PDF se arma en el navegador y nunca se sube a Supabase. Reutiliza de Llenadero el logo oscuro sobre blanco
   (logo.js) y la carga de jsPDF (comprobantes.js); se traen solo cuando se abre un comprobante. */
(() => {
  'use strict';
  const N = window.NomCalculo;
  const PET = [11, 79, 86], TINTA = [22, 37, 43], SUAVE = [79, 97, 105], LINEA = [190, 203, 206];
  // La letra del PDF solo tiene los caracteres del español
  const limpio = (t) => String(t ?? '').normalize('NFC').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[–—−]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^ -~¡-ÿ]/g, '');

  let piezas = null;
  const traer = (src) => new Promise((ok, mal) => {
    const s = document.createElement('script'); s.src = src;
    s.onload = ok; s.onerror = () => { s.remove(); mal(new Error('network')); };
    document.head.appendChild(s);
  });
  const preparar = async () => {
    piezas = piezas || (async () => {
      if (!window.LLEN_LOGO) await traer('js/llenadero/logo.js'); // primero el logo: comprobantes.js lo toma al cargar
      if (!window.LlenComprobantes) await traer('js/llenadero/comprobantes.js');
    })();
    try { await piezas; return await window.LlenComprobantes.preparar(); } catch (e) { piezas = null; throw e; }
  };

  /* La foto del comprobante de la transferencia, liviana (lado mayor de `max` px) y derecha. No sale de este equipo. */
  const leerFoto = async (archivo, max = 1600, calidad = 0.85) => {
    const b = await createImageBitmap(archivo), k = Math.min(1, max / Math.max(b.width, b.height));
    const l = document.createElement('canvas'); l.width = Math.max(1, Math.round(b.width * k)); l.height = Math.max(1, Math.round(b.height * k));
    const x = l.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, l.width, l.height); x.drawImage(b, 0, 0, l.width, l.height); b.close();
    return { datos: l.toDataURL('image/jpeg', calidad), ancho: l.width, alto: l.height };
  };

  // Una foto ya guardada (data:image/jpeg…) con sus medidas, como la entrega leerFoto. Otra cosa: null
  const medir = async (datos) => {
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(datos || '')) return null;
    const i = new Image(); i.src = datos; await i.decode();
    return { datos, ancho: i.naturalWidth, alto: i.naturalHeight };
  };

  /* Una hoja carta dibujada en un lienzo: tiene solo las funciones de jsPDF que usa el comprobante, para que la foto JPG
     salga igual al PDF sin repetir el diseño. K: puntos por milímetro; calidad baja a propósito, para que pese poco. */
  const K = 4.4, CALIDAD = 0.45, PT = 25.4 / 72;
  class Lienzo {
    constructor() { this.hojas = []; this.fotos = []; this.tam = 10; this.negra = 'normal'; this.tinta = '#000'; this.raya = '#000'; this.grueso = 0.2; this.punta = 'butt'; this.union = 'miter'; this.addPage(); }
    addPage() {
      const l = document.createElement('canvas'); l.width = Math.round(216 * K); l.height = Math.round(279.4 * K);
      this.x = l.getContext('2d'); this.x.fillStyle = '#fff'; this.x.fillRect(0, 0, l.width, l.height); this.hojas.push(l);
    }
    setFont(_, n) { this.negra = n; } setFontSize(t) { this.tam = t; } setTextColor(...c) { this.tinta = `rgb(${c})`; }
    setDrawColor(...c) { this.raya = `rgb(${c})`; } setLineWidth(g) { this.grueso = g; } setLineCap(c) { this.punta = c; } setLineJoin(j) { this.union = j; }
    setProperties() {}
    letra() { this.x.font = `${this.negra} ${this.tam * PT * K}px Arial, Helvetica, sans-serif`; }
    getTextWidth(t) { this.letra(); return this.x.measureText(t).width / K; }
    text(t, x, y, o) { this.letra(); this.x.fillStyle = this.tinta; this.x.textAlign = o?.align || 'left'; this.x.fillText(t, x * K, y * K); }
    splitTextToSize(t, ancho) {
      const out = []; let r = '';
      t.split(' ').forEach((w) => { const s = r ? r + ' ' + w : w; if (r && this.getTextWidth(s) > ancho) { out.push(r); r = w; } else r = s; });
      return r ? [...out, r] : out;
    }
    trazo(ps) {
      const x = this.x; x.strokeStyle = this.raya; x.lineWidth = Math.max(1, this.grueso * K); x.lineCap = this.punta; x.lineJoin = this.union;
      x.beginPath(); ps.forEach(([a, b], i) => (i ? x.lineTo(a * K, b * K) : x.moveTo(a * K, b * K))); x.stroke();
    }
    line(a, b, c, d) { this.trazo([[a, b], [c, d]]); }
    lines(pasos, x, y) { const ps = [[x, y]]; pasos.forEach(([a, b]) => { x += a; y += b; ps.push([x, y]); }); this.trazo(ps); }
    addImage(datos, _, x, y, w, h) { const c = this.x, i = new Image(); i.src = datos; this.fotos.push(i.decode().then(() => c.drawImage(i, x * K, y * K, w * K, h * K))); }
    // Si hay foto de la transferencia, va debajo, en la misma imagen
    async archivo(nombre) {
      await Promise.all(this.fotos);
      const [h] = this.hojas, l = document.createElement('canvas'); l.width = h.width; l.height = h.height * this.hojas.length;
      const x = l.getContext('2d'); this.hojas.forEach((c, i) => x.drawImage(c, 0, i * h.height));
      const b = await new Promise((ok) => l.toBlob(ok, 'image/jpeg', CALIDAD)); if (!b) throw new Error('jpg');
      return new File([b], nombre, { type: 'image/jpeg' });
    }
  }

  /* f: la fila pagada · q: la quincena · nombre: cómo se llama el archivo · foto: de leerFoto (va en la segunda hoja)
     firma: { trazos, nombre } de quien lo genera (js/firma.js) */
  const armar = async (f, q, nombre, foto, firma, enJpg) => {
    const J = await preparar(), c = f.snapshot, W = 216, m = 20, der = W - m, p = enJpg ? new Lienzo() : new J({ unit: 'mm', format: 'letter' });
    const letra = (tam, color = TINTA, negra = false) => { p.setFont('helvetica', negra ? 'bold' : 'normal'); p.setFontSize(tam); p.setTextColor(...color); };
    const txt = (t, x, y, al = 'left') => p.text(limpio(t), x, y, { align: al });
    const linea = (y, color = LINEA, g = 0.2, a = m, b = der) => { p.setDrawColor(...color); p.setLineWidth(g); p.line(a, y, b, y); };
    // Achica la letra hasta que quepa; si aun así no cabe, corta con "..."
    const ajusta = (t, x, y, ancho, tam, negra) => {
      let s = limpio(t); letra(tam, TINTA, negra);
      while (tam > 8 && p.getTextWidth(s) > ancho) { tam -= 0.5; p.setFontSize(tam); }
      if (p.getTextWidth(s) > ancho) { while (s && p.getTextWidth(s + '...') > ancho) s = s.slice(0, -1); s += '...'; }
      p.text(s, x, y);
    };

    // Encabezado: logo y datos oficiales de la empresa
    const L = window.LLEN_LOGO, E = window.SERVISOL_EMPRESA;
    p.addImage(L.datos, 'PNG', m, 14, 44, (44 * L.alto) / L.ancho, 'logo', 'FAST');
    const [razon, nit, ...resto] = E.lineas;
    letra(10, TINTA, true); txt(razon, der, 18, 'right');
    letra(8.5, SUAVE); [nit, resto.slice(0, 2).join(', '), resto[2], `Tel. ${resto.slice(3).join(' - ')}`].forEach((t, i) => txt(t, der, 22.6 + i * 4.1, 'right'));
    linea(40, PET, 0.6);

    letra(15, PET, true); txt('COMPROBANTE DE PAGO DE NÓMINA', m, 50);
    letra(9, SUAVE); txt(`Referencia ${N.referencia({ cedula: c.cedula }, q)}`, m, 55.5);

    // Datos
    const x2 = 120, dato = (t, v, x, y, ancho) => { letra(8, SUAVE); txt(t, x, y); ajusta(v || '-', x, y + 5, ancho, 11, true); };
    dato('Trabajador', c.nombre, m, 65, 94); dato('Documento', c.cedula ? `C.C. ${N.num(c.cedula)}` : '', x2, 65, der - x2);
    dato('Puesto', N.puesto(c.puestos ? c : f), m, 77, 94); dato('Cargo', c.cargo, x2, 77, der - x2);
    dato('Periodo', N.periodo(q), m, 89, 94); dato('Fecha programada', N.fechaCorta(N.fechaPago(q)), x2, 89, der - x2);
    dato('Fecha de pago', N.fechaCorta(f.fecha_pago), m, 101, 94); dato('Método de pago', f.metodo_pago, x2, 101, der - x2);

    // Desglose
    let y = 118;
    letra(8.5, SUAVE, true); txt('CONCEPTO', m, y); txt('VALOR', der, y, 'right'); linea(y + 2.5, PET, 0.4); y += 9;
    const filas = N.renglones(c, c.tipo), paso = Math.min(8.6, 86 / filas.length); // con muchos renglones se aprietan para que quepan las firmas
    for (const [t, v, menos] of filas) {
      letra(10.5); txt(t, m, y); txt(`${menos ? '- ' : ''}${N.plata(v)}`, der, y, 'right'); linea(y + paso * 0.33); y += paso;
    }
    if (Number(c.descuentos) > 0) { letra(9, SUAVE); txt('Total descuentos', m, y); txt(`- ${N.plata(c.descuentos)}`, der, y, 'right'); y += 8; }
    linea(y - 4, PET, 0.6);
    letra(14, PET, true); txt('NETO PAGADO', m, y + 4); txt(N.plata(c.neto), der, y + 4, 'right'); linea(y + 8, PET, 0.6);
    y += 15;
    if (c.nota) { letra(9, SUAVE); p.splitTextToSize(limpio(`Nota: ${c.nota}`), der - m).slice(0, 3).forEach((t) => { p.text(t, m, y); y += 4.4; }); }

    // Firmas
    y = Math.max(y + 24, 212);
    linea(y, SUAVE, 0.25, m, m + 78); linea(y, SUAVE, 0.25, der - 78, der);
    letra(8.5, SUAVE); txt('Entregado por Servisol Group', m, y + 4.5); txt('Recibido por el trabajador', der - 78, y + 4.5);
    if (firma && window.Firma) { window.Firma.pdf(p, firma.trazos, m + 9, y - 19, 60, 18); letra(8.5, SUAVE); ajusta(firma.nombre, m, y + 9, 78, 8.5); letra(8.5, SUAVE); }
    if (c.cedula) txt(`C.C. ${N.num(c.cedula)}`, der - 78, y + 9);
    if (foto) {
      p.addPage();
      letra(13, PET, true); txt('SOPORTE DE LA TRANSFERENCIA', m, 22);
      letra(9, SUAVE); txt(`${c.nombre} · ${N.periodo(q)} · ${N.plata(c.neto)}`, m, 28); linea(32, PET, 0.6);
      const k = Math.min((der - m) / foto.ancho, 222 / foto.alto), w = foto.ancho * k;
      p.addImage(foto.datos, 'JPEG', (W - w) / 2, 38, w, foto.alto * k, 'foto', 'FAST');
    }
    if (enJpg) return p.archivo(nombre);
    p.setProperties({ title: nombre.replace(/\.pdf$/, ''), author: 'Servisol Group' });
    return new File([p.output('blob')], nombre, { type: 'application/pdf' });
  };
  const pdf = (f, q, nombre, foto = null, firma = null) => armar(f, q, nombre, foto, firma, false);
  const jpg = (f, q, nombre, foto = null, firma = null) => armar(f, q, nombre, foto, firma, true);

  /* ---------- Carpeta "Comprobantes" (Chrome y Edge de computador) ----------
     El permiso lo da la persona una vez; el navegador lo recuerda en IndexedDB y a veces pide confirmarlo de nuevo. */
  const hayCarpetas = typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined';
  const MODO = { mode: 'readwrite' };
  const bd = (modo, hacer) => new Promise((ok, mal) => {
    const a = indexedDB.open('servisol-nomina', 1);
    a.onupgradeneeded = () => a.result.createObjectStore('carpeta');
    a.onerror = () => mal(a.error);
    a.onsuccess = () => {
      const d = a.result, t = d.transaction('carpeta', modo), r = hacer(t.objectStore('carpeta'));
      t.oncomplete = () => { d.close(); ok(r.result); };
      t.onerror = t.onabort = () => { d.close(); mal(t.error); };
    };
  });
  let clave = 'comprobantes'; // cada nómina recuerda su carpeta: la general 'comprobantes', Servi 10 'servi10'
  let mango = null, permiso = 'ninguna'; // 'ninguna' | 'granted' | 'prompt' | 'denied'
  const carpeta = {
    disponible: hayCarpetas,
    estado: () => (!mango ? 'ninguna' : permiso === 'granted' ? 'lista' : 'autorizar'),
    nombre: () => mango?.name || '',
    iniciar: async (k) => {
      if (k) clave = k;
      if (!hayCarpetas) return;
      try { mango = (await bd('readonly', (s) => s.get(clave))) || null; permiso = mango ? await mango.queryPermission(MODO) : 'ninguna'; } catch { mango = null; }
    },
    // Estas dos se llaman directo desde un toque de la persona: el navegador lo exige
    elegir: async () => {
      const h = await window.showDirectoryPicker({ id: 'nomina-' + clave, startIn: 'documents', ...MODO });
      mango = h; permiso = await h.queryPermission(MODO);
      await bd('readwrite', (s) => s.put(h, clave)).catch(() => {}); // si no se puede recordar, sirve por esta vez
    },
    autorizar: async () => {
      if (!mango || permiso === 'granted') return permiso === 'granted';
      try { permiso = await mango.requestPermission(MODO); } catch { permiso = 'prompt'; }
      return permiso === 'granted';
    },
    quitar: async () => { mango = null; permiso = 'ninguna'; await bd('readwrite', (s) => s.delete(clave)); },
    // ruta: 'AAAA-MM', o una lista de subcarpetas. Las crea, escribe y devuelve dónde quedó; si el archivo ya estaba, lo reemplaza
    guardar: async (file, ruta) => {
      const subs = [].concat(ruta); let sub = mango;
      for (const s of subs) sub = await sub.getDirectoryHandle(s, { create: true });
      const w = await (await sub.getFileHandle(file.name, { create: true })).createWritable();
      try { await w.write(file); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
      return [mango.name, ...subs, file.name].join('/');
    },
  };

  /* Guarda en la carpeta vinculada; si no hay o falla, lo descarga. → {texto, fallo} */
  const guardar = async (file, mes) => {
    let fallo = false;
    if (carpeta.estado() === 'lista') {
      try { return { texto: `Guardado en ${await carpeta.guardar(file, mes)}`, fallo }; }
      catch (e) { console.warn('[Nómina] carpeta', e); fallo = true; if (e?.name === 'NotAllowedError') permiso = 'prompt'; }
    }
    window.LlenComprobantes.bajar(file);
    return { texto: `${fallo ? 'No se pudo guardar en la carpeta vinculada. ' : ''}Descargado en Descargas: ${file.name}`, fallo };
  };

  const imprimir = (file) => {
    const u = URL.createObjectURL(file), i = document.createElement('iframe');
    i.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    i.onload = () => { try { i.contentWindow.focus(); i.contentWindow.print(); } catch { window.open(u, '_blank'); } };
    i.src = u; document.body.append(i);
    setTimeout(() => { i.remove(); URL.revokeObjectURL(u); }, 300000);
  };

  window.NomCertificado = { pdf, jpg, leerFoto, medir, carpeta, guardar, imprimir };
})();
