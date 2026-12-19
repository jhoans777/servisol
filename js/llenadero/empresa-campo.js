/* Servisol Group · Llenadero: el campo "Empresa" de Datos del vehículo, y lo común de nombres y teléfonos de empresas.
   - Al escribir muestra las empresas que ya existen, para elegirlas y no repetirlas con otra letra.
   - Si el nombre es el mismo con otras mayúsculas, tildes, puntos o espacios, usa el que ya estaba.
   - Si se parece a una empresa, pregunta antes de crear otra. Si es nuevo, avisa que se va a crear. */
globalThis.LlenEmpresaCampo = (() => {
  'use strict';
  const norm = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); // igual que web.llen_norm_empresa
  const plano = (t) => norm(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const clave = (t) => plano(t).replace(/[^a-z0-9]/g, '') || norm(t);
  // Cuántas letras hay que cambiar para pasar de una a otra (dos letras volteadas cuentan como un cambio)
  const cambios = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  };
  // Una sola vez cada empresa, en orden. Si está escrita de varias formas, vale la primera de la lista
  const unicas = (nombres) => {
    const m = new Map();
    nombres.forEach((x) => { const t = String(x ?? '').replace(/\s+/g, ' ').trim(), k = clave(t); if (k && k !== 'particular' && !m.has(k)) m.set(k, t); });
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  };
  const igual = (texto, nombres) => nombres.find((x) => norm(x) === norm(texto)) || nombres.find((x) => clave(x) === clave(texto)) || '';
  const parecida = (texto, nombres) => {
    const t = clave(texto); if (t.length < 3) return '';
    let mejor = '', menos = Infinity;
    nombres.forEach((x) => {
      const k = clave(x), corta = Math.min(t.length, k.length), n = cambios(t, k), tope = corta >= 8 ? 2 : corta >= 4 ? 1 : 0;
      const empieza = corta >= 4 && (t.startsWith(k) || k.startsWith(t)); // "Lagos" y "Lagos de Mozambique"
      if ((n <= tope || empieza) && n < menos) { mejor = x; menos = n; }
    });
    return mejor;
  };

  /* Teléfono: celular o fijo de 10 números, con o sin +57; fijo corto de 7; u otro país con + (igual que web.llen_telefono_ok) */
  const telefonoOk = (t) => /^[+0-9 ().-]{1,25}$/.test(t) && /^((\+?57)?\d{10}|\d{7}|\+(?!57)\d{8,15})$/.test(t.replace(/[ ().-]/g, ''));
  // Encuentra "300 123 4567" escribiendo "3001234", "+57 300…" o "123-45". Un texto con letras nunca es un teléfono
  const tieneTelefono = (tel, texto) => {
    if (!tel || !/^[+\d ().-]+$/.test(texto)) return false;
    const dig = (x) => x.replace(/\D/g, ''), t = dig(tel), q = dig(texto);
    return q.length >= 3 && (t.includes(q) || (/^\+?57/.test(texto) && t.startsWith(q.slice(2))));
  };

  /* poner(input, nombres): nombres() da la lista al día */
  const poner = (inp, nombres) => {
    const { esc } = window.Zona, id = inp.id + '-ops';
    const caja = document.createElement('div'), ul = document.createElement('div'), pista = document.createElement('div');
    caja.className = 'ec'; ul.className = 'ec-lista'; ul.id = id; ul.hidden = true; ul.setAttribute('role', 'listbox'); ul.setAttribute('aria-label', 'Empresas que ya existen');
    pista.className = 'ec-pista'; pista.id = inp.id + '-pista'; pista.setAttribute('aria-live', 'polite');
    inp.replaceWith(caja); caja.append(inp, ul); caja.after(pista);
    Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': id, 'aria-describedby': pista.id }).forEach(([a, v]) => inp.setAttribute(a, v));
    let ops = [], activa = -1, inicial = '', aprobado = null;
    const cerrar = () => { ul.hidden = true; activa = -1; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); };
    const abrir = () => {
      const t = plano(inp.value), k = clave(inp.value), todas = nombres(), cual = igual(inp.value, todas);
      // Con un nombre ya elegido se ven todas, para poder cambiarlo
      ops = !t || cual ? todas : todas.filter((x) => plano(x).includes(t) || clave(x).includes(k) || x === parecida(inp.value, todas))
        .sort((a, b) => plano(b).startsWith(t) - plano(a).startsWith(t));
      activa = -1; inp.removeAttribute('aria-activedescendant');
      if (!ops.length) return cerrar();
      ul.innerHTML = ops.map((x, i) => `<div role="option" id="${id}-${i}" data-i="${i}" aria-selected="${x === cual}">${esc(x)}</div>`).join('');
      ul.hidden = false; ul.scrollTop = 0; inp.setAttribute('aria-expanded', 'true');
    };
    const mirar = () => {
      const t = inp.value.trim(), todas = nombres(), ya = t ? igual(t, todas) : '', se = t && !ya ? parecida(t, todas) : '';
      const nueva = t && !ya && !['', 'particular'].includes(norm(t)) && norm(t) !== inicial;
      pista.className = 'ec-pista' + (ya ? ' ec-pista--ok' : '');
      pista.innerHTML = ya ? `✓ Empresa que ya existe${norm(ya) === norm(t) ? '' : `: <b>${esc(ya)}</b>`}` : nueva ? (se ? `Se parece a <b>${esc(se)}</b>. Si es la misma, elíjala de la lista.` : `Empresa nueva: se creará <b>${esc(t.replace(/\s+/g, ' '))}</b> al guardar.`) : '';
    };
    const elegir = (x) => { inp.value = x; aprobado = null; mirar(); cerrar(); inp.focus(); };
    const marcar = (i) => {
      activa = (i + ops.length) % ops.length;
      [...ul.children].forEach((o, j) => o.classList.toggle('activa', j === activa));
      ul.children[activa].scrollIntoView({ block: 'nearest' }); inp.setAttribute('aria-activedescendant', `${id}-${activa}`);
    };
    inp.addEventListener('input', () => { aprobado = null; mirar(); abrir(); });
    inp.addEventListener('focus', () => { if (!inp.value) abrir(); });
    inp.addEventListener('click', () => { if (ul.hidden) abrir(); });
    inp.addEventListener('blur', cerrar);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (ul.hidden) abrir(); if (ops.length) marcar(activa < 0 && e.key === 'ArrowUp' ? ops.length - 1 : activa + (e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Enter' && !ul.hidden && activa >= 0) { e.preventDefault(); elegir(ops[activa]); }
      else if (e.key === 'Escape' && !ul.hidden) { e.preventDefault(); e.stopPropagation(); cerrar(); }
    });
    ul.addEventListener('mousedown', (e) => e.preventDefault()); // que el campo no pierda el foco al tocar la lista
    ul.addEventListener('click', (e) => { const o = e.target.closest('[data-i]'); if (o) elegir(ops[o.dataset.i]); });
    pista.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ec]'); if (!b) return;
      const form = inp.form;
      if (b.dataset.ec) inp.value = b.dataset.ec; else aprobado = norm(inp.value);
      mirar(); form.requestSubmit();
    });
    return {
      // Al abrir la ventana: deja el campo con su valor y sin avisos viejos
      iniciar: (v = '') => { inp.value = v; inicial = norm(v); aprobado = null; pista.innerHTML = ''; cerrar(); },
      // Al guardar: el nombre que vale, o null si falta decidir entre la parecida y una nueva
      resolver: () => {
        const t = inp.value.replace(/\s+/g, ' ').trim(), todas = nombres(); cerrar();
        if (!t || norm(t) === inicial) return t;
        const ya = igual(t, todas); if (ya) return ya;
        const se = aprobado === norm(t) || norm(t) === 'particular' ? '' : parecida(t, todas); if (!se) return t;
        pista.className = 'ec-pista ec-pista--duda';
        pista.innerHTML = `<b>“${esc(t)}” se parece a ${esc(se)}.</b> ¿Es la misma empresa?<span><button type="button" class="btn btn--pet btn--chico" data-ec="${esc(se)}">Sí, usar ${esc(se)}</button><button type="button" class="btn btn--claro btn--chico" data-ec="">No, crear nueva</button></span>`;
        pista.scrollIntoView({ block: 'nearest' }); pista.querySelector('button').focus();
        return null;
      },
    };
  };
  return { poner, unicas, igual, parecida, telefonoOk, tieneTelefono };
})();
