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
