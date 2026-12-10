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
    : esTrailer(p) ? p.replace(/^([A-Z]+)/, '$1-') : p;

  /* Días de 24 horas + horas que sobran (la hora empezada cuenta completa).
     Desde las 10 horas ya se cobra el día; lo mismo con las horas que sobran tras un día.
     Las horas nunca cuestan más que un día. Sin valor de la hora, el total es null. */
  const calcular = (entradaMs, salidaMs, valorDia, valorHora) => {
    const seg = Math.max(0, Math.floor((salidaMs - entradaMs) / 1000));
    const sobra = seg % 86400, esDia = sobra >= 36000;
    const dias = Math.floor(seg / 86400) + (esDia ? 1 : 0);
    let horas = esDia ? 0 : Math.ceil(sobra / 3600);
    if (!dias && !horas) horas = 1;
    const valorHoras = horas === 0 ? 0 : valorHora == null ? null : Math.min(horas * valorHora, valorDia);
    return { dias, horas, valorHoras, total: valorHoras == null ? null : dias * valorDia + valorHoras };
  };

  const tiempo = (ms) => {
    const min = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    if (d) return `${d} día${d === 1 ? '' : 's'}${h ? ` y ${h} h` : ''}`;
    if (h) return `${h} h${m ? ` ${m} min` : ''}`;
    return m ? `${m} min` : 'menos de 1 min';
  };

  const api = { normalizar, valida, comun, esTrailer, mostrar, calcular, tiempo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ParqCobro = api;
})(typeof window !== 'undefined' ? window : globalThis);
