/* Servisol Group · Parqueadero: cuentas del cobro y lectura de placas (sin pantalla).
   El cobro que vale es el que calcula Supabase (web.parq_calcular en 08-parqueadero.sql).
   Aquí se repite la misma cuenta solo para mostrar cuánto va cada carro. */
(function (raiz) {
  'use strict';

  /* Placa sin guiones, espacios ni barras: "abc-123" → "ABC123", "R/40457" → "R40457" */
  const normalizar = (t) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9);
  const valida = (p) => /^[A-Z0-9]{3,9}$/.test(p);
  /* Carro ABC123, moto ABC12D, tráiler R40457, S21069 o RS50561 */
  const esTrailer = (p) => /^(R|S|RS)\d{4,5}$/.test(p);
  const comun = (p) => /^[A-Z]{3}\d{3}$/.test(p) || /^[A-Z]{3}\d{2}[A-Z]$/.test(p) || esTrailer(p);
  const mostrar = (p) => /^[A-Z]{3}\d{2}[A-Z0-9]$/.test(p) ? `${p.slice(0, 3)}-${p.slice(3)}`
    : esTrailer(p) || /^OBJ\d{4,}$/.test(p) ? p.replace(/^([A-Z]+)/, '$1-') : p;

  /* Tolerancia: los primeros 15 minutos de cada hora (y de cada día) no se cobran.
     No se muestra en ninguna pantalla. Supabase usa la misma (25-parqueadero-permisos-tolerancia.sql). */
  const TOLERANCIA = 900;
  /* Días de 24 horas + horas que sobran (la hora empezada cuenta completa, pasada la tolerancia:
     2 h 15 min son 2 horas; 2 h 16 min, 3). Desde las 10 horas ya se cobra el día; lo mismo con
     las horas que sobran tras un día. Las horas nunca cuestan más que un día. Sin valor de la hora, el total es null. */
  const calcular = (entradaMs, salidaMs, valorDia, valorHora) => {
    const seg = Math.max(0, Math.floor((salidaMs - entradaMs) / 1000));
    const sobra = seg % 86400, esDia = sobra >= 36000;
    const dias = Math.floor(seg / 86400) + (esDia ? 1 : 0);
    let horas = esDia ? 0 : Math.ceil(Math.max(0, sobra - TOLERANCIA) / 3600);
    if (!dias && !horas) horas = 1;
    const valorHoras = horas === 0 ? 0 : valorHora == null ? null : Math.min(horas * valorHora, valorDia);
    return { dias, horas, valorHoras, total: valorHoras == null ? null : dias * valorDia + valorHoras };
  };

  /* Según el tipo: los objetos, por días completos (mínimo uno); lo demás, por horas y días */
  const cuenta = (vehiculo, en, sa, valorDia, valorHora) => {
    if (vehiculo !== 'objeto') return calcular(en, sa, valorDia, valorHora);
    const dias = Math.max(1, Math.ceil(Math.max(0, Math.floor((sa - en) / 1000) - TOLERANCIA) / 86400));
    return { dias, horas: 0, valorHoras: 0, total: dias * valorDia };
  };
  /* Qué vehículo parece por la placa; carro y mula tienen placas iguales: hay que preguntar */
  const parece = (p) => esTrailer(p) ? 'trailer' : /^[A-Z]{3}\d{2}[A-Z]$/.test(p) ? 'moto' : null;

  /* ¿Se escribió mal? Una sola diferencia: una letra o número cambiado, dos seguidos al revés, o uno de más o de menos */
  const parecidas = (a, b) => {
    if (a === b || a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    const [larga, corta] = a.length > b.length ? [a, b] : [b, a];
    return larga.slice(i + 1) === corta.slice(i);
  };

  const tiempo = (ms) => {
    const min = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    if (d) return `${d} día${d === 1 ? '' : 's'}${h ? ` y ${h} h` : ''}`;
    if (h) return `${h} h${m ? ` ${m} min` : ''}`;
    return m ? `${m} min` : 'menos de 1 min';
  };

  /* Mensualidades. Las fechas van como '2026-12-31'.
     El mismo día, n meses después; si el mes es corto, su último día */
  const masMeses = (d, n, diaPago) => {
    const [a, m, x] = d.split('-').map(Number), fin = new Date(Date.UTC(a, m + n, 0));
    return new Date(Date.UTC(fin.getUTCFullYear(), fin.getUTCMonth(), Math.min(diaPago || x, fin.getUTCDate()))).toISOString().slice(0, 10);
  };
  /* Cómo va una placa: sin (no tiene fecha), ok, amb (le faltan 5 días o menos), mal (debe), plazo (debe, pero tiene plazo) */
  const estadoMes = ({ vence, dia_pago: diaPago, plazo }, hoy) => {
    if (!vence) return { k: 'sin', meses: 0 };
    const faltan = Math.round((Date.parse(vence) - Date.parse(hoy)) / 864e5);
    let meses = 0;
    while (meses < 240 && masMeses(vence, meses, diaPago) < hoy) meses++;
    return { k: faltan >= 0 ? (faltan <= 5 ? 'amb' : 'ok') : plazo && plazo >= hoy ? 'plazo' : 'mal', meses, faltan };
  };

  const api = { masMeses, estadoMes, normalizar, valida, comun, esTrailer, mostrar, calcular, cuenta, parece, parecidas, tiempo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ParqCobro = api;
})(typeof window !== 'undefined' ? window : globalThis);
