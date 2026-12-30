/* Servisol Group · Servicios: las cuentas y las reglas, sin pantalla.
   Las revisa pruebas/remisiones-reportes.test.js. Las usan app.js, vivo.js, ventas.js, reportes.js y ajustes.js.
   - Nunca se suman m³ con galones o kg.
   - Los días son de Colombia (cinco horas detrás de UTC, sin horario de verano). */
(function (raiz) {
  'use strict';
  const COL = 5 * 36e5, DIA = 864e5;
  /* Los mismos valores están en web.rem_ajustes_base() (supabase/77-remisiones-en-vivo.sql) */
  const AJUSTES = { km_salto: 50, km_salida: 300, horas_sin_entrega: 4, dias_inactivo: 30, dias_aviso: 30, dias_critico: 7, minutos_repetida: 30,
    papel_mm: 58, tiquete_ascii: false, tiquete_qr: true, tiquete_lineas: [], entrega_firma: 'opcional', entrega_foto: 'opcional', entrega_gps: 'opcional' };
  const conAjustes = (a) => ({ ...AJUSTES, ...(a || {}) });

  const normal = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const diaDe = (t) => new Date(new Date(t).getTime() - COL).toISOString().slice(0, 10);
  const masDias = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DIA).toISOString().slice(0, 10);
  const entreDias = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DIA); // de a hasta b
  const red = (n, d = 2) => Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d;
  const suma = (l, f) => red(l.reduce((t, x) => t + Number(f(x) || 0), 0));
  const grupo = (lista, clave) => { const m = new Map(); for (const x of lista) { const k = clave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const claveCliente = (r) => r.cliente_id || 'n:' + normal(r.cliente);
  // "3 h 20 min"
  const duracion = (ms) => { const m = Math.max(0, Math.floor(ms / 6e4)), h = Math.floor(m / 60); return h >= 48 ? `${Math.floor(h / 24)} días` : h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };

  // PROV- y las 4 primeras letras del UUID. El servidor hace la misma cuenta (web.rem_codigo).
  const codigoProvisional = (id) => 'PROV-' + String(id).replace(/-/g, '').slice(0, 4).toUpperCase();
  // [{ unidad, total }]; "Gal" y "gal" son la misma unidad
  const unidades = (rems) => {
    const m = new Map();
    for (const r of rems) for (const i of r.items || []) {
      const k = normal(i.unidad), x = m.get(k) || { unidad: String(i.unidad || '').trim() || 'sin unidad', total: 0 };
      x.total = red(x.total + Number(i.cantidad || 0)); m.set(k, x);
    }
    return [...m.values()];
  };

  /* ---------- Lo que escribe el conductor ---------- */
  // El tablero de muchos carros trae un decimal (84.215,3): se quita, para que no quede 842.153.
  // Con menos de cuatro cifras antes, el punto o la coma son de miles (84.215).
  const kmEscrito = (t) => {
    const x = String(t ?? '').replace(/\s/g, ''), cifras = (y) => y.replace(/\D/g, '');
    let i = x.indexOf(','); if (i < 0 && (/\.$/.test(x) || /^\d{4,}\.\d{1,2}$/.test(x))) i = x.lastIndexOf('.');
    return i >= 0 && cifras(x.slice(0, i)).length >= 4 ? { n: cifras(x.slice(0, i)), decimal: true } : { n: cifras(x), decimal: false };
  };
  // Un km raro frente al último conocido: { dif, tal } (tal: lo que quizás quiso escribir) o null si está bien
  const kmRaro = (km, antes, tope) => {
    if (!antes || (km >= antes && km - antes <= tope)) return null;
    const cabe = (x) => x >= antes && x - antes <= tope, sin = Math.floor(km / 10);
    return { dif: km - antes, tal: cabe(sin) ? sin : null };
  };
  // "40", "7,5", "1.200", "40 m3". Devuelve { n } o { falta: qué decirle }
  const cantidad = (v, unidad = '') => {
    let t = String(v ?? '').trim().toLowerCase(); if (!t) return { falta: 'Escriba la cantidad.' };
    const por = t.match(/^(\d+)\s*[x*×]\s*(\d+)$/); if (por) return { falta: `Escriba solo el total: ${(por[1] * por[2]).toLocaleString('es-CO')}.` };
    const m = t.match(/^([\d.,]+)\s*([a-záéíóúñ][a-záéíóúñ .]*[23³²]?)$/i);
    if (m) { if (unidad && normal(m[2])[0] !== normal(unidad)[0]) return { falta: `Este servicio se mide en ${unidad}. Escriba solo el número.` }; t = m[1]; }
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
    t = t.replace(',', '.');
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return { falta: 'Escriba solo el número. Por ejemplo: 40' };
    return Number(t) > 0 ? { n: Number(t) } : { falta: 'La cantidad no puede ser cero.' };
  };
  // Hasta cuánto es normal: lo que puso el jefe; si no, el triple de lo más grande que ha entregado este conductor (con 3 o más). null: no se sabe
  const cantidadNormal = (servicio, tope, rems, pedida = null) => {
    if (tope) return Math.max(Number(tope), Number(pedida || 0));
    if (pedida) return Number(pedida) * 2;
    const l = rems.filter((r) => r.estado !== 'anulada').flatMap((r) => r.items).filter((i) => normal(i.servicio) === normal(servicio)).map((i) => Number(i.cantidad));
    return l.length >= 3 ? Math.max(...l) * 3 : null;
  };

  /* ---------- Kilómetros y mantenimiento ---------- */
  const recorrido = (s) => (s.estado === 'cerrada' && s.km_final != null ? s.km_final - s.km_inicial : 0);
  // Los topes de un vehículo: los suyos o, si no tiene, los de Ajustes
  const topes = (aj, v) => { const a = conAjustes(aj); return { salto: v?.tope_salto_km ?? a.km_salto, salida: v?.tope_salida_km ?? a.km_salida }; };
  // km_salto lo guarda el servidor (km al salir menos lo último registrado). Vacío: el carro no tenía km conocido.
  const alertasKm = (s, t = topes()) => {
    const salto = s.km_salto !== undefined ? s.km_salto : s.km_sugerido > 0 ? s.km_inicial - s.km_sugerido : null, out = [];
    if (salto != null && salto < 0) out.push({ tipo: 'menos', km: salto }); else if (salto > t.salto) out.push({ tipo: 'salto', km: salto });
    if (recorrido(s) > t.salida) out.push({ tipo: 'recorrido', km: recorrido(s) });
    if (s.entregas > 0 && s.estado === 'cerrada' && s.km_final === s.km_inicial) out.push({ tipo: 'cero', km: 0 }); // servicios solo viene en En vivo
    return out;
  };
  // estado: sin (no se ha configurado), al_dia, proximo (falta el 10 % o menos) o vencido
  const mantenimiento = (v) => {
    if (!v?.mant_cada_km || v.mant_ultimo_km == null) return { estado: 'sin', faltan: null, toca: null };
    const toca = v.mant_ultimo_km + v.mant_cada_km, faltan = toca - v.km;
    return { estado: faltan <= 0 ? 'vencido' : faltan <= v.mant_cada_km * 0.1 ? 'proximo' : 'al_dia', faltan, toca };
  };

  /* ---------- Entrega repetida: solo avisa, nunca bloquea ----------
     nueva: { cliente, items, salida }. Devuelve los minutos desde la última igual, o null. */
  const repetida = (nueva, lista, ahora = Date.now(), minutos = AJUSTES.minutos_repetida) => {
    const firma = (i) => `${normal(i.servicio)}|${Number(i.cantidad)}`, suyas = new Set(nueva.items.map(firma)), cli = normal(nueva.cliente);
    const hace = lista.filter((r) => r.estado !== 'anulada' && normal(r.cliente) === cli && r.items.some((i) => suyas.has(firma(i))))
      .map((r) => ({ min: Math.max(0, Math.floor((ahora - new Date(r.entregado_en)) / 6e4)), misma: r.salida_id === nueva.salida }))
      .filter((x) => x.misma || x.min <= minutos).map((x) => x.min);
    return hace.length ? Math.min(...hace) : null;
  };

  /* ---------- Vencimientos ---------- */
  const vencimiento = (fecha, hoy, aj) => {
    const a = conAjustes(aj), dias = entreDias(hoy, fecha);
    return { dias, estado: dias < 0 ? 'vencido' : dias <= a.dias_critico ? 'critico' : dias <= a.dias_aviso ? 'proximo' : 'al_dia' };
  };
  const VENCE = { vencido: 'Vencido', critico: 'Crítico', proximo: 'Próximo', al_dia: 'Al día' };
  // Al renovar se agrega el documento nuevo: de cada tipo cuenta el que vence más tarde
  const vigentes = (docs) => [...grupo(docs.filter((d) => !d.anulado), (d) => [d.placa || d.conductor, d.tipo, ['otro', 'poliza', 'curso'].includes(d.tipo) ? normal(d.nombre) : ''].join('|')).values()]
    .map((l) => l.reduce((a, b) => (b.fecha_vencimiento > a.fecha_vencimiento ? b : a)));

  /* ---------- Por facturar: días que lleva cada una ---------- */
  const EDADES = [['0–15 días', 0, 15], ['16–30 días', 16, 30], ['31–60 días', 31, 60], ['Más de 60 días', 61, Infinity]];
  const edad = (dias) => Math.max(0, EDADES.findIndex(([, a, b]) => dias >= a && dias <= b));
  const cartera = (rems, hoy) => [...grupo(rems, claveCliente)].map(([clave, l]) => {
    const r = l.map((x) => ({ ...x, dias: Math.max(0, entreDias(diaDe(x.entregado_en), hoy)) })).sort((a, b) => b.dias - a.dias), tramos = EDADES.map(() => 0);
    r.forEach((x) => { tramos[edad(x.dias)]++; });
    return { clave, cliente: l[0].cliente, remisiones: r, tramos, dias: r[0].dias, unidades: unidades(l), valor: suma(l, (x) => x.valor), sinPrecio: l.filter((x) => x.valor == null).length };
  }).sort((a, b) => b.dias - a.dias || a.cliente.localeCompare(b.cliente, 'es'));

  /* ---------- Clientes que dejaron de pedir ----------
     act: [{ cliente_id, primera, ultima, servicios, unidades }] */
  const inactivos = (clientes, act, hoy, dias = AJUSTES.dias_inactivo) => {
    const m = new Map(act.map((x) => [x.cliente_id, x]));
    return clientes.filter((c) => c.activo && m.has(c.id)).map((c) => {
      const a = m.get(c.id), dia = [diaDe(a.primera), diaDe(a.ultima)];
      return { ...c, ultima: a.ultima, entregas: a.entregas, unidades: a.unidades || [], dias: entreDias(dia[1], hoy), cada: a.entregas > 1 ? red(entreDias(dia[0], dia[1]) / (a.entregas - 1), 1) : null };
    }).filter((c) => c.dias > dias).sort((a, b) => b.dias - a.dias);
  };

  /* ---------- Rentabilidad (solo administrador) ----------
     salidas, remisiones (vigentes), finanzas: [{ remision_id, precio_unitario_snapshot, subtotal_calculado }], gastos (sin anulados)
     Un gasto con salida se reparte por partes iguales entre los servicios de esa salida. El que no tiene salida es del vehículo y no se le carga a un cliente. */
  const rentabilidad = ({ salidas, remisiones, finanzas, gastos }) => {
    const valor = new Map(), sin = new Set();
    for (const f of finanzas) { if (f.subtotal_calculado == null) sin.add(f.remision_id); valor.set(f.remision_id, red((valor.get(f.remision_id) || 0) + Number(f.subtotal_calculado || 0))); }
    for (const r of remisiones) if (!valor.has(r.id)) sin.add(r.id);
    const ing = (l) => suma(l, (r) => valor.get(r.id)), gas = (l) => suma(l, (g) => g.monto);
    const cierre = (o, ingresos, gasto, km) => {
      const margen = red(ingresos - gasto), por = (v) => (km > 0 ? red(v / km, 0) : null);
      return { ...o, ingresos, gastos: gasto, margen, km, ingresoKm: por(ingresos), gastoKm: por(gasto), margenKm: por(margen) };
    };
    const kmDe = (l) => l.reduce((t, s) => t + recorrido(s), 0), rs = grupo(remisiones, (r) => r.salida_id), gs = grupo(gastos.filter((g) => g.salida_id), (g) => g.salida_id);
    const placas = new Set([...salidas, ...remisiones, ...gastos].map((x) => x.placa));
    const vehiculos = [...placas].map((placa) => {
      const s = salidas.filter((x) => x.placa === placa), g = gastos.filter((x) => x.placa === placa), km = kmDe(s), galones = suma(g.filter((x) => x.categoria === 'combustible'), (x) => x.galones);
      return cierre({ placa, viajes: s.length, galones, kmGalon: kmPorGalon(km, galones) }, ing(remisiones.filter((r) => r.placa === placa)), gas(g), km);
    }).sort((a, b) => b.margen - a.margen);
    const viajes = salidas.map((s) => cierre({ salida: s, entregas: (rs.get(s.id) || []).length }, ing(rs.get(s.id) || []), gas(gs.get(s.id) || []), recorrido(s)));
    const parte = new Map(); let repartido = 0;
    for (const [id, l] of gs) { const r = rs.get(id) || []; for (const x of r) { parte.set(x.id, gas(l) / r.length); } if (r.length) repartido += gas(l); }
    const clientes = [...grupo(remisiones, claveCliente)].map(([clave, l]) => {
      const c = cierre({ clave, cliente: l[0].cliente, entregas: l.length, sinPrecio: l.filter((r) => sin.has(r.id)).length }, ing(l), suma(l, (r) => parte.get(r.id)), 0);
      return c;
    }).sort((a, b) => b.margen - a.margen);
    const categorias = [...grupo(gastos, (g) => g.categoria)].map(([categoria, l]) => ({ categoria, monto: gas(l), cuantos: l.length })).sort((a, b) => b.monto - a.monto);
    const total = cierre({ sinPrecio: remisiones.filter((r) => sin.has(r.id)).length, sinRepartir: red(gas(gastos) - repartido) }, ing(remisiones), gas(gastos), kmDe(salidas));
    return { total, vehiculos, clientes, viajes, categorias };
  };
  const kmPorGalon = (km, galones) => (km > 0 && galones > 0 ? red(km / galones, 1) : null);

  /* ---------- En vivo ----------
     d: { vehiculos, abiertas, ultimas, remisiones, revisar_remisiones, revisar_salidas, km, fallas, correcciones, documentos } */
  const claseVehiculo = (v, abierta) => (abierta ? 'ruta' : !v.activo ? 'inactivo' : v.en_mantenimiento ? 'taller' : 'base');
  const ESTADOS = { ruta: 'En ruta', taller: 'En mantenimiento', base: 'En base', inactivo: 'Inactivo' };
  /* Los servicios que el jefe le dejó a esa salida: los hechos en ella y los que faltan para hoy o antes */
  const planDe = (s, asignaciones, rems, hoy) => {
    const ids = new Set(rems.map((r) => r.id)), suya = (a) => (a.conductor ? a.conductor === s.conductor && (!a.placa || a.placa === s.placa) : a.placa === s.placa);
    const hechas = asignaciones.filter((a) => a.estado === 'entregada' && ids.has(a.remision_id)).length;
    const faltan = asignaciones.filter((a) => ['pendiente', 'en_curso'].includes(a.estado) && a.fecha <= hoy && suya(a)).sort((a, b) => (a.estado === b.estado ? 0 : a.estado === 'en_curso' ? -1 : 1));
    return { hechas, faltan, total: hechas + faltan.length };
  };
  // Qué ha pasado en la salida, en orden: [{ tipo: salio | entrega | problema, en, texto, id }]
  const camino = (s, rems, problemas = []) => [{ tipo: 'salio', en: s.salio_en, texto: 'Salió de la base' }, ...rems.map((r) => ({ tipo: 'entrega', en: r.entregado_en, texto: r.cliente, id: r.id })),
    ...problemas.map((p) => ({ tipo: 'problema', en: p.hecho_en, texto: p.fallas.join(', '), id: p.id }))].sort((a, b) => new Date(a.en) - new Date(b.en));
  // Dónde estuvo por última vez: solo se sabe cuando entrega o avisa un problema
  const ultimoLugar = (rems, problemas = []) => [...rems.map((r) => ({ lat: r.lat, lng: r.lng, en: r.entregado_en })), ...problemas.map((p) => ({ lat: p.lat, lng: p.lng, en: p.hecho_en }))]
    .filter((x) => x.lat != null).sort((a, b) => new Date(b.en) - new Date(a.en))[0] || null;
  /* Agua cargada en el Llenadero contra lo entregado (rem_cargas, SQL 99). El Llenadero anota m³ enteros: menos de 1 m³ no es diferencia. null: nada que avisar */
  const avisoCarga = (c) => {
    const m = (n) => `${Number(n).toLocaleString('es-CO')} m³`, no = c.cargado == null, quien = `${c.conductor}, ${c.cliente}`;
    if (c.estado === 'en_curso') return no ? ['amb', 'Salió sin anotar la carga de agua', `${quien}. Falta en el Llenadero`] : null;
    if (c.estado === 'cancelada') return no ? null : ['mal', 'Cargó agua de un servicio cancelado', `${quien}: ${m(c.cargado)}`];
    if (c.estado !== 'entregada') return null;
    if (no) return ['mal', 'Entregó agua sin anotar la carga', `${quien}: ${m(c.entregado)}. Falta en el Llenadero`];
    const dif = red(c.cargado - c.entregado); return Math.abs(dif) < 1 ? null : ['mal', dif > 0 ? `Faltan ${m(dif)} de agua` : `Entregó ${m(-dif)} de más`, `${quien}: cargó ${m(c.cargado)} y entregó ${m(c.entregado)}`];
  };
  const enVivo = (d, ajustes, ahora = Date.now()) => {
    const asig = d.asignaciones || [], aj = conAjustes(ajustes), hoy = diaDe(ahora), porSalida = grupo(d.remisiones, (r) => r.salida_id), orden = { ruta: 0, taller: 1, base: 2, inactivo: 3 };
    const ultimaDe = (id) => (porSalida.get(id) || []).reduce((a, r) => (!a || r.entregado_en > a.entregado_en ? r : a), null);
    const tarjetas = d.vehiculos.flatMap((v) => {
      const suyas = d.abiertas.filter((s) => s.placa === v.placa), delDia = d.remisiones.filter((r) => r.placa === v.placa && diaDe(r.entregado_en) === hoy);
      const comun = { v, hoy: delDia.length, unidades: unidades(delDia), mant: mantenimiento(v) };
      return (suyas.length ? suyas : [null]).map((s) => {
        const rems = s ? porSalida.get(s.id) || [] : [], pro = s ? (d.problemas || []).filter((x) => x.salida_id === s.id) : [], ultima = s ? ultimaDe(s.id) : null;
        return { ...comun, salida: s, clase: claseVehiculo(v, s), lleva: s ? duracion(ahora - new Date(s.salio_en)) : '', ultima, hace: ultima ? duracion(ahora - new Date(ultima.entregado_en)) : '', viajes: rems.length, anterior: d.ultimas.find((x) => x.placa === v.placa) || null,
          ...(s ? { plan: planDe(s, asig, rems, hoy), camino: camino(s, rems, pro), lugar: ultimoLugar(rems, pro) } : {}) };
      });
    }).sort((a, b) => orden[a.clase] - orden[b.clase] || a.v.placa.localeCompare(b.v.placa));

    const al = [], poner = (tipo, nivel, titulo, texto, ir) => al.push({ tipo, nivel, titulo, texto, ir });
    const carro = (p) => d.vehiculos.find((v) => v.placa === p);
    for (const f of d.fallas || []) poner('falla', f.grave ? 'mal' : 'amb', f.en_ruta ? (f.grave ? 'No puede seguir' : 'Problema en ruta') : f.grave ? 'Falla grave' : 'Falla reportada', `${f.conductor_nombre}: ${f.fallas.join(', ')}${f.nota ? '. ' + f.nota : ''}`, { falla: f.id, placa: f.placa });
    for (const c of d.cargas || []) { const w = avisoCarga(c); if (w) poner('carga', w[0], w[1], w[2], { carga: c.id, placa: c.placa }); }
    for (const c of d.correcciones || []) poner('correccion', 'mal', `Piden corregir la No. ${c.numero}`, `${c.conductor_nombre}: ${c.nota}`, { correccion: c.id });
    for (const s of d.abiertas) {
      const dias = entreDias(diaDe(s.salio_en), hoy), u = ultimaDe(s.id), sin = ahora - new Date(u ? u.entregado_en : s.salio_en);
      if (dias > 0) poner('abierta', 'mal', 'Salida sin cerrar', `${s.conductor_nombre} salió hace ${dias} ${dias === 1 ? 'día' : 'días'}`, { salida: s.id, placa: s.placa });
      else if (sin > aj.horas_sin_entrega * 36e5) poner('demora', 'amb', 'Mucho tiempo sin entregar', `${s.conductor_nombre}: ${duracion(sin)} ${u ? 'desde el último servicio' : 'desde que salió'}. Puede estar sin señal.`, { salida: s.id, placa: s.placa });
    }
    for (const s of d.abiertas) {
      const otra = asig.find((a) => ['pendiente', 'en_curso'].includes(a.estado) && a.fecha <= hoy && a.conductor === s.conductor && a.placa && a.placa !== s.placa);
      // Con servicios en los dos carros es normal: hace primero las de uno
      if (otra && !asig.some((a) => a.conductor === s.conductor && a.placa === s.placa && a.estado !== 'cancelada')) poner('otrocarro', 'amb', 'Salió en otro carro', `${s.conductor_nombre} tiene servicios asignados con el ${otra.placa}`, { salida: s.id, placa: s.placa });
    }
    const viejas = asig.filter((a) => a.estado === 'pendiente' && a.fecha < hoy).length;
    if (viejas) poner('atrasadas', 'amb', 'Servicios atrasados', `${viejas} ${viejas === 1 ? 'servicio de un día anterior sigue' : 'servicios de días anteriores siguen'} sin hacer`, { tab: 'asignar' });
    for (const s of d.revisar_salidas) poner('revisar', 'mal', 'Salida por revisar', s.revision_nota, { salida: s.id, placa: s.placa });
    for (const r of d.revisar_remisiones) poner('revisar', 'mal', `Servicio No. ${r.numero} por revisar`, r.revision_nota, { remision: r.id, placa: r.placa });
    for (const s of d.km) for (const a of alertasKm(s, topes(aj, carro(s.placa)))) poner('km', ['recorrido', 'cero'].includes(a.tipo) ? 'amb' : 'mal', { recorrido: 'Recorrido muy largo', cero: 'Volvió con los mismos km' }[a.tipo] || 'Kilómetros sin explicar', textoKm(a, s), { salida: s.id, placa: s.placa });
    for (const v of d.vehiculos) { const m = mantenimiento(v); if (v.activo && !v.en_mantenimiento && (m.estado === 'vencido' || m.estado === 'proximo'))
      poner('mantenimiento', m.estado === 'vencido' ? 'mal' : 'amb', m.estado === 'vencido' ? 'Mantenimiento vencido' : 'Mantenimiento próximo', m.estado === 'vencido' ? `Se pasó ${(-m.faltan).toLocaleString('es-CO')} km` : `Le faltan ${m.faltan.toLocaleString('es-CO')} km`, { vehiculo: v.placa, placa: v.placa }); }
    for (const x of vigentes(d.documentos || [])) {
      const w = vencimiento(x.fecha_vencimiento, hoy, aj); if (w.estado === 'al_dia' || (x.placa && !carro(x.placa)?.activo)) continue;
      poner('documento', w.estado === 'proximo' ? 'amb' : 'mal', `${w.dias < 0 ? 'Venció' : 'Por vencer'}: ${x.titulo || x.tipo}`, `${x.placa ? '' : x.conductor_nombre + ': '}${w.dias < 0 ? `hace ${-w.dias} ${w.dias === -1 ? 'día' : 'días'}` : w.dias === 0 ? 'vence hoy' : `vence en ${w.dias} ${w.dias === 1 ? 'día' : 'días'}`}`, { documento: x.id, placa: x.placa });
    }
    al.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'mal' ? -1 : 1));
    const resumen = { hechas: d.remisiones.filter((r) => diaDe(r.entregado_en) === hoy).length, faltan: asig.filter((a) => ['pendiente', 'en_curso'].includes(a.estado) && a.fecha <= hoy).length };
    return { tarjetas, alertas: al, resumen, cuenta: Object.fromEntries(Object.keys(ESTADOS).map((k) => [k, tarjetas.filter((t) => t.clase === k).length])) };
  };
  const porque = (s) => (s.km_motivo ? `. Dijo: «${s.km_motivo}»` : ''); // la razón que escribió al cambiar el km (SQL 98)
  const textoKm = (a, s) => ({ menos: `${s.conductor_nombre} anotó ${(-a.km).toLocaleString('es-CO')} km menos que lo último registrado${porque(s)}`, salto: `${a.km.toLocaleString('es-CO')} km entre la salida anterior y esta (${s.conductor_nombre})${porque(s)}`,
    cero: `${s.conductor_nombre} hizo ${s.entregas} ${s.entregas === 1 ? 'servicio' : 'servicios'} y anotó 0 km`, recorrido: `${s.conductor_nombre} recorrió ${a.km.toLocaleString('es-CO')} km en una salida` }[a.tipo]);

  // Lo que se pega desde Google Maps, aunque traiga el nombre del lugar: '' si no hay nada, null si no es un enlace de Google Maps. Igual que rem_mapa (SQL 83)
  const enlaceMapa = (t) => {
    if (!String(t ?? '').trim()) return '';
    const e = (String(t).match(/https?:\/\/[^\s"<>]+/i) || [''])[0].replace(/^http:/i, 'https:');
    return e.length <= 1000 && /^https:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|maps\.google\.com(\.[a-z]{2})?[/?]|(www\.)?google\.com(\.[a-z]{2})?\/maps)/i.test(e) ? e : null;
  };
  const api = { avisoCarga, enlaceMapa, kmEscrito, kmRaro, cantidad, cantidadNormal, planDe, camino, ultimoLugar, AJUSTES, conAjustes, normal, diaDe, masDias, entreDias, red, suma, grupo, claveCliente, duracion, codigoProvisional, unidades, recorrido, topes, alertasKm, textoKm, mantenimiento, repetida,
    vencimiento, VENCE, vigentes, EDADES, edad, cartera, inactivos, rentabilidad, kmPorGalon, ESTADOS, enVivo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.RemCalculos = api;
})(typeof window !== 'undefined' ? window : globalThis);
