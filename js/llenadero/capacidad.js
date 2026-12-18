/* Servisol Group · Llenadero · Capacidad del tanque (funciones puras, sin pantalla)
   - Tanque siempre cilíndrico: redondo (alto = ancho) u ovalado (alto ≠ ancho).
   - Medidas en centímetros; volumen m³ = π/4 × alto(m) × ancho(m) × largo(m).
   - Compara el "Calculado" con el "Recomendado" que guarda el jefe u operador.
   Lo usan js/llenadero/placas.js (en la página) y pruebas/llenadero-capacidad.test.js (en Node). */
(function (raiz) {
  'use strict';

  const TOLERANCIA_M3 = 0.01;
  const RANGO_CM = { min: 20, max: 1500 };
  const RANGO_M3 = { min: 0.5, max: 50 };

  /* ---------- Placa ---------- */
  // Clave para comparar y guardar: mayúsculas, solo letras y números ("abc-123 " → "ABC123")
  const normPlaca = (v) => String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Para mostrar: "ABC123" → "ABC 123"; motos "ABC12D" → "ABC 12D"
  const placaDisplay = (v) => {
    const n = normPlaca(v);
    return n.length > 3 ? n.slice(0, 3) + ' ' + n.slice(3) : n;
  };

  /* ---------- Medidas ---------- */
  // "180" → 180 · "180,5" o "180.5" → 180.5 · "", "abc", "0", "-3" → null (no sirve)
  const leerMedida = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
    const s = String(v == null ? '' : v).trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return n > 0 ? n : null;
  };
  const NOMBRES = { alto: 'Alto', ancho: 'Ancho', largo: 'Largo' };
  // { alto, ancho, largo } → { ok, valores, errores }  (rechaza vacíos, ≤ 0 y no numéricos)
  const validarMedidas = (m) => {
    const valores = {}, errores = {};
    for (const k of ['alto', 'ancho', 'largo']) {
      const n = leerMedida(m && m[k]);
      if (n == null) errores[k] = `${NOMBRES[k]}: escriba un número mayor que 0 (en cm).`;
      else valores[k] = n;
    }
    return { ok: !Object.keys(errores).length, valores, errores };
  };

  /* ---------- Volumen ---------- */
  const volumenM3 = (alto, ancho, largo) => {
    const a = leerMedida(alto), b = leerMedida(ancho), l = leerMedida(largo);
    if (a == null || b == null || l == null) return null;
    return (Math.PI / 4) * (a / 100) * (b / 100) * (l / 100);
  };
  const litros = (m3) => (m3 == null || !Number.isFinite(Number(m3)) ? null : Math.round(Number(m3) * 1000));
  const redondear = (n, dec = 2) => { const f = 10 ** dec; return Math.round((Number(n) + Number.EPSILON) * f) / f; };

  /* ---------- Formato colombiano ---------- */
  // 6.3456 → "6,35" · 1234.5 → "1.234,50"
  const fmtNum = (n, dec = 2) => {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    const neg = Number(n) < 0, [ent, frac] = Math.abs(redondear(n, dec)).toFixed(dec).split('.');
    return (neg ? '-' : '') + ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? ',' + frac : '');
  };
  const fmtM3 = (n) => fmtNum(n, 2) + ' m³';
  const fmtLitros = (m3) => { const l = litros(m3); return l == null ? '—' : fmtNum(l, 0) + ' L'; };
  const fmtCm = (n) => { const r = redondear(n, 2); return fmtNum(r, Number.isInteger(r) ? 0 : (Number.isInteger(r * 10) ? 1 : 2)); };

  /* ---------- Calculado vs. Recomendado ----------
     coincide: |dif| ≤ 0,01 m³ · ajustado: recomendado menor · supera: recomendado mayor (alerta suave) */
  const comparar = (calculado, recomendado) => {
    const c = Number(calculado), r = leerMedida(recomendado);
    if (!(c > 0) || r == null) return { estado: null, diff: null, pct: null, texto: '' };
    const diff = r - c, pct = (diff / c) * 100;
    if (Math.abs(diff) <= TOLERANCIA_M3 + 1e-9) return { estado: 'coincide', diff, pct, texto: 'Coincide con el cálculo' };
    if (diff < 0) return { estado: 'ajustado', diff, pct, texto: `Ajustado (${fmtNum(diff, 2)} m³ / ${fmtNum(pct, 1)}%)` };
    return { estado: 'supera', diff, pct, texto: `Supera el calculado (+${fmtNum(diff, 2)} m³) — revisa las medidas o el valor` };
  };

  /* ---------- Alertas suaves de unidad (no bloquean) ---------- */
  const alertasUnidad = (m, m3) => {
    const out = [];
    const raras = ['alto', 'ancho', 'largo'].filter((k) => {
      const n = leerMedida(m && m[k]);
      return n != null && (n < RANGO_CM.min || n > RANGO_CM.max);
    });
    if (raras.length) out.push(`${raras.map((k) => NOMBRES[k]).join(', ')} fuera de lo normal (${RANGO_CM.min}–${fmtNum(RANGO_CM.max, 0)} cm). Verifique que escribió centímetros, no metros ni pulgadas.`);
    if (m3 != null && Number.isFinite(m3) && (m3 < RANGO_M3.min || m3 > RANGO_M3.max)) {
      out.push(`El volumen calculado (${fmtM3(m3)}) es poco común para un tanque. Verifique que las medidas estén en centímetros.`);
    }
    return out;
  };

  const api = { TOLERANCIA_M3, RANGO_CM, RANGO_M3, normPlaca, placaDisplay, leerMedida, validarMedidas, volumenM3, litros,
    redondear, fmtNum, fmtM3, fmtLitros, fmtCm, comparar, alertasUnidad };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.LlenCapacidad = api;
})(typeof window !== 'undefined' ? window : globalThis);
