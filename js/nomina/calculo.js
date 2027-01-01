/* Servisol Group · Nómina: fechas de la quincena, estado, cálculo y textos (sin pantalla; se prueba con node).
   El cálculo es el mismo de web.nom_calcular (49) y web.nom_calcular_turnos (62): si cambia uno, cambia el otro.
   Los porcentajes y el auxilio llegan siempre de Supabase: aquí no hay valores legales escritos. */
(function (raiz) {
  'use strict';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const PUESTOS = { parqueadero: 'Parqueadero', llenadero: 'Llenadero', remisiones: 'Servicios', celador: 'Celador', nomina: 'Nómina', servi10: 'EDS Servi 10' };
  const num = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const plata = (n) => '$ ' + num(n);
  const dos = (n) => String(n).padStart(2, '0');
  const redondo = (n) => Math.round(n + 1e-6);

  /* ---------- Fechas ({anio, mes, quincena}; las fechas son 'AAAA-MM-DD') ---------- */
  const finDeMes = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();
  const diaPago = (q) => (q.quincena === 1 ? 15 : Math.min(30, finDeMes(q.anio, q.mes)));
  const fechaPago = (q) => `${q.anio}-${dos(q.mes)}-${dos(diaPago(q))}`;
  const deFecha = (hoy) => { const [anio, mes, d] = hoy.split('-').map(Number); return { anio, mes, quincena: d <= 15 ? 1 : 2 }; };
  const mover = (q, n) => {
    const t = q.anio * 24 + (q.mes - 1) * 2 + (q.quincena - 1) + n;
    return { anio: Math.floor(t / 24), mes: Math.floor((t % 24) / 2) + 1, quincena: (t % 2) + 1 };
  };
  const clave = (q) => `${q.anio}-${dos(q.mes)}-${q.quincena}`;
  const deClave = (c) => { const [anio, mes, quincena] = c.split('-').map(Number); return { anio, mes, quincena }; };
  const maxDias = (q) => (q.quincena === 1 ? 15 : finDeMes(q.anio, q.mes) - 15);
  const periodo = (q) => `${q.quincena === 1 ? '1 al 15' : `16 al ${finDeMes(q.anio, q.mes)}`} de ${MESES[q.mes - 1]} de ${q.anio}`;
  const fechaCorta = (f) => String(f || '').split('-').reverse().join('/');
  const entre = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

  /* ---------- Estado ---------- */
  // f.debe viene de la base: quincenas sin pagar cuya fecha ya llegó [{anio, mes, quincena, pago, vence, neto}].
  // Hasta la siguiente fecha de pago (vence) es "pendiente"; de ahí en adelante "se le debe".
  const ESTADOS = { pagado: 'Pagado', aldia: 'Al día', pendiente: 'Pendiente', debe: 'Se le debe' };
  const deudas = (f, pago) => (f.debe || []).filter((x) => x.pago < pago || (x.pago === pago && !f.pagado));
  const estado = (f, pago, hoy) => {
    if (f.pagado) return 'pagado';
    const d = deudas(f, pago);
    return d.some((x) => x.vence <= hoy) ? 'debe' : d.length ? 'pendiente' : 'aldia';
  };
  const textoEstado = (f, pago, hoy) => {
    const e = estado(f, pago, hoy), n = deudas(f, pago).length;
    return e !== 'debe' ? ESTADOS[e] : n === 1 ? 'Se le debe 1 quincena' : `Se le deben ${n} quincenas`;
  };
  const plazo = (f, pago, hoy) => {
    if (f.pagado) return `Pagado el ${fechaCorta(f.fecha_pago)}`;
    const n = entre(hoy, pago);
    if (n > 0) return n === 1 ? 'Falta 1 día' : `Faltan ${n} días`;
    const d = deudas(f, pago).find((x) => x.pago === pago);
    if (!d) return 'Sin pago registrado aquí'; // de antes de usar la página, o no trabajó
    return n === 0 ? 'Pagar hoy' : `${d.vence <= hoy ? 'Vencido' : 'Pendiente'} hace ${-n} ${n === -1 ? 'día' : 'días'}`;
  };

  /* ---------- Cálculo ----------
     Devuelve siempre la misma forma; si está pagado, la foto guardada ese día (no se recalcula). */
  const calcular = (f, p) => {
    if (f.pagado) return f.snapshot;
    if (f.tipo === 'por_turno') { // plano: lo reportado desde Horarios × valor del turno ± ajuste a mano
      const r = f.reporte, turnos = r?.turnos || 0, valor = Number(f.valor_turno) || 0, s = turnos * valor, ajuste = Number(f.ajuste) || 0;
      return { turnos, valor_turno: valor, d: r?.d || 0, n: r?.n || 0, c1: r?.c1 || 0, c2: r?.c2 || 0, lista: r?.lista || [], ajuste, nota: f.nota, sueldo_mensual: null, sueldo: s, subtotal: s, dias: null, valor_diario: null,
        transporte: 0, bono: 0, otros: 0, salud: 0, pension: 0, salud_pct: 0, pension_pct: 0, prestamo: 0, descuentos: Math.max(-ajuste, 0), neto: s + ajuste };
    }
    const fijo = f.tipo === 'fijo', dias = Number(f.dias) || 0, dia = Number(f.valor_diario || f.tarifa_diaria) || 0;
    const mensual = fijo ? Number(f.salario) || 0 : dia * 30;
    const sub = fijo ? redondo(mensual / 2) : redondo(dias * dia);
    const conAux = f.auxilio && (!p.auxilio_tope || mensual <= p.auxilio_tope);
    const transporte = !conAux ? 0 : fijo ? redondo(p.auxilio_mensual / 2) : redondo((p.auxilio_mensual * dias) / 30);
    const sp = f.seguridad ? Number(p.salud_pct) : 0, pp = f.seguridad ? Number(p.pension_pct) : 0;
    // El bono se paga junto si la ficha lo dice, o si se escogió al pagar (con_bono)
    const bono = (f.con_bono ?? f.bono_junto) ? redondo((Number(f.bono) || 0) / 2) : 0, base = sub + (f.bono_salarial ? bono : 0);
    const salud = redondo((base * sp) / 100), pension = redondo((base * pp) / 100), prestamo = Number(f.prestamo) || 0;
    const descuentos = salud + pension + prestamo;
    return { sueldo_mensual: fijo ? mensual : null, sueldo: sub, subtotal: sub, dias: fijo ? null : dias, valor_diario: fijo ? null : dia,
      transporte, bono, otros: 0, salud, pension, salud_pct: sp, pension_pct: pp, prestamo, descuentos, neto: sub + transporte + bono - descuentos };
  };
  const SIN_REPORTE = 'Falta enviar el reporte quincenal desde Parqueadero → Horarios';
  // Qué impide pagar esta fila ('' = nada)
  const falta = (f, c) => {
    if (f.pagado) return '';
    if (c.renglones) return c.neto > 0 ? '' : 'Los descuentos superan el pago'; // Servi 10: ya llega liquidada
    if (f.tipo === 'por_turno') {
      if (!f.reporte) return SIN_REPORTE;
      if (!c.turnos) return 'Sin turnos en el reporte';
      if (!(c.valor_turno > 0)) return 'Falta el valor del turno';
      return c.neto > 0 ? '' : 'Los descuentos superan el pago';
    }
    if (f.tipo === 'fijo') { if (!(Number(f.salario) > 0)) return 'Falta el sueldo'; }
    else if (!(c.valor_diario > 0)) return 'Asignar valor diario';
    else if (!(c.dias > 0)) return 'Faltan los días';
    return c.neto > 0 ? '' : 'Los descuentos superan el pago';
  };

  /* ---------- Textos ---------- */
  const pct = (n) => String(Number(n) || 0).replace('.', ',') + ' %';
  const nDias = (n) => `${String(Number(n) || 0).replace('.', ',')} ${Number(n) === 1 ? 'día' : 'días'}`;
  const puesto = (f) => (f.puestos || []).map((p) => PUESTOS[p]).filter(Boolean).join(', ') || 'Sin puesto';
  const nTurnos = (n) => `${Number(n) || 0} ${Number(n) === 1 ? 'turno' : 'turnos'}`;
  // 'D: 2, N: 3, C1: 4' (solo los que tiene)
  const conteo = (c) => [['D', c.d], ['N', c.n], ['C1', c.c1], ['C2', c.c2]].filter(([, n]) => n > 0).map(([k, n]) => `${k}: ${n}`).join(', ');
  const cuentaTurnos = (c) => `${nTurnos(c.turnos)}${c.turnos ? ` (${conteo(c)})` : ''} × ${plata(c.valor_turno)}`;
  // Renglones del pago: [texto, valor, esDescuento]. Los usan la ventana, el PDF y los mensajes
  // Servi 10 (js/servi10/pagos.js) los trae ya armados en la liquidación
  const renglones = (c, tipo) => c.renglones || (tipo === 'por_turno' ? [
    [cuentaTurnos(c), c.subtotal, false],
    ...(c.ajuste ? [[`${c.ajuste > 0 ? 'Ajuste' : 'Descuento'}${c.nota ? `: ${c.nota.slice(0, 45)}` : ''}`, Math.abs(c.ajuste), c.ajuste < 0]] : []),
  ] : [
    [tipo === 'fijo' ? 'Sueldo quincenal' : `${nDias(c.dias)} × ${plata(c.valor_diario)}`, c.subtotal, false],
    [`Auxilio de transporte${tipo === 'fijo' ? '' : ' (proporcional)'}`, c.transporte, false],
    ['Bono', c.bono, false],
    ['Otros pagos de la quincena', c.otros, false], // solo en quincenas cerradas con el sistema anterior
    [`Salud (${pct(c.salud_pct)})`, c.salud, true],
    [`Pensión (${pct(c.pension_pct)})`, c.pension, true],
    ['Préstamo o anticipo', c.prestamo, true],
  ].filter(([, v], i) => i === 0 || Number(v) > 0));

  // En el mensaje, este renglón se cambia por el enlace apenas la base lo entrega
  const ADJUNTO = 'Se adjunta el comprobante de pago en PDF.';
  const textoEnlace = (url) => `Certificado de pago en PDF (ábralo con su número de cédula):\n${url}`;

  const mensaje = (f, c, q, hoy) => {
    const pago = fechaPago(q), e = estado(f, pago, hoy), debe = deudas(f, pago), listo = !falta(f, c), nombre = (f.pagado && c.nombre) || f.nombre, tipo = (f.pagado && c.tipo) || f.tipo;
    const detalle = renglones(c, tipo).map(([t, v, menos]) => `${menos ? '- ' : ''}${t}: ${plata(v)}`);
    const l = [`Hola, ${nombre}.`, ''];
    if (e === 'pagado') l.push(`Le informamos que su nómina del ${periodo(q)} ya fue pagada.`);
    else if (debe.some((x) => x.pago === pago)) l.push(`Su nómina del ${periodo(q)} está pendiente de pago. La fecha programada ${pago === hoy ? 'es hoy' : `era el ${fechaCorta(pago)}`}.`);
    else l.push(`Su nómina del ${periodo(q)} ${pago < hoy ? 'estaba' : 'está'} programada para el ${fechaCorta(pago)}.`);
    if (listo) l.push('', ...detalle, `${e === 'pagado' ? 'NETO PAGADO' : 'Neto por pagar'}: ${plata(c.neto)}`);
    l.push('', `Estado: ${textoEstado(f, pago, hoy)}${e === 'debe' ? ` (${debe.map((x) => fechaCorta(x.pago)).join(', ')})` : ''}`);
    if (e === 'pagado') l.push(`Fecha de pago: ${fechaCorta(f.fecha_pago)} (${f.metodo_pago})`, '', ADJUNTO);
    l.push('', c.renglones ? 'EDS Servi 10 · Servisol Group' : 'Servisol Group');
    return l.join('\n');
  };
  const asunto = (f, q) => `${f.pagado ? 'Comprobante de pago' : 'Estado de su pago'} de nómina · ${periodo(q)}`;

  // Colombia: a un celular de 10 números se le pone el 57
  const telefono = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length === 10 ? '57' + d : d; };
  const correoValido = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c);

  /* Nombre del archivo: lleva la fecha programada (15 o 30), así dos quincenas pagadas el mismo día no se pisan.
     `extra` distingue a dos personas con el mismo nombre. */
  const archivo = (nombre, q, extra = '') => {
    const n = String(nombre || '').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim().replace(/[\s.]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'Empleado';
    return `Comprobante-${n}${extra ? '-' + extra : ''}-${fechaPago(q).split('-').reverse().join('-')}.pdf`;
  };
  const carpetaMes = (q) => `${q.anio}-${dos(q.mes)}`;
  const referencia = (f, q) => `NOM-${q.anio}${dos(q.mes)}-${q.quincena}Q-${String(f.cedula || '').slice(-4)}`;

  const N = { MESES, PUESTOS, ESTADOS, num, plata, finDeMes, diaPago, fechaPago, deFecha, mover, clave, deClave, maxDias, periodo, fechaCorta,
    estado, textoEstado, deudas, plazo, calcular, falta, SIN_REPORTE, pct, nDias, nTurnos, conteo, cuentaTurnos, puesto, renglones, mensaje, ADJUNTO, textoEnlace, asunto, telefono, correoValido, archivo, carpetaMes, referencia };
  if (typeof module !== 'undefined' && module.exports) module.exports = N;
  else raiz.NomCalculo = N;
})(typeof window !== 'undefined' ? window : globalThis);
