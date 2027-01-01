/* Servisol Group · Nómina: la página que abre el trabajador desde el enlace del correo o WhatsApp.
   El código va después del # (el navegador no lo manda al servidor de la página) y se valida junto con la cédula en
   Supabase (supabase/52-nomina-enlace-certificado.sql). El PDF se arma aquí mismo. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s), N = window.NomCalculo, C = window.NomCertificado, S = window.SERVISOL_SUPA;
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const MAL = {
    CEDULA: 'Esa cédula no corresponde a este certificado. Revísela.',
    VENCIDO: 'Este enlace ya venció o no es válido. Pida que se lo envíen de nuevo.',
    BLOQUEADO: 'Hubo muchos intentos con otra cédula. Pida que se lo envíen de nuevo.',
  };
  const ver = location.search === '?servi10' ? 's10_ver_certificado' : 'nom_ver_certificado'; // Servi 10 tiene su nómina aparte (supabase/110)
  const token = location.hash.slice(1), boton = $('#form button'), estado = (t) => { $('#estado').textContent = t; };
  if (!/^[0-9a-f-]{36}$/i.test(token)) { estado(MAL.VENCIDO); boton.disabled = true; }

  $('#cedula').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, ''); });
  $('#form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cedula = $('#cedula').value;
    if (cedula.length < 5) return estado('Escriba su número de cédula completo.');
    estado(''); boton.disabled = true; boton.textContent = 'Abriendo…';
    try {
      const r = await fetch(`${S.url}/rest/v1/rpc/${ver}`, { method: 'POST', body: JSON.stringify({ p_token: token, p_cedula: cedula }),
        headers: { apikey: S.clave, 'Content-Type': 'application/json', 'Content-Profile': 'web' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (d.error) { estado(MAL[d.error] || MAL.VENCIDO); return; }
      const q = { anio: d.anio, mes: d.mes, quincena: d.quincena }, c = d.snapshot, nombre = N.archivo(c.nombre, q);
      const captura = d.captura ? await C.medir(d.captura).catch(() => null) : null; // la del pago (Servi 10, supabase/111): segunda hoja del PDF
      const url = URL.createObjectURL(await C.pdf({ ...d, pagado: true }, q, nombre, captura, d.firma ? { trazos: d.firma, nombre: d.firma_nombre } : null));
      $('#detalle').innerHTML = `<p><b>${esc(c.nombre)}</b><br>${N.periodo(q)}<br>Pagado el ${N.fechaCorta(d.fecha_pago)} · ${esc(d.metodo_pago)}</p>
        <table class="q-resumen"><tbody>${N.renglones(c, c.tipo).map(([t, v, menos]) => `<tr><td>${esc(t)}</td><td>${menos ? '- ' : ''}${N.plata(v)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>NETO PAGADO</td><td>${N.plata(c.neto)}</td></tr></tfoot></table>${captura ? `<p><b>Soporte del pago</b></p><img src="${captura.datos}" alt="Captura del pago" style="display:block;max-width:100%;max-height:70vh;margin:8px auto 16px;border-radius:12px">` : ''}`;
      $('#bajar').href = url; $('#bajar').download = nombre; $('#ver').href = url;
      $('#form').hidden = true; $('#listo').hidden = false; $('#sub').textContent = 'Ya puede descargarlo';
      $('#bajar').focus();
    } catch (err) { console.warn('[Certificado]', err); estado('No se pudo abrir. Revise la conexión e intente de nuevo.'); }
    finally { boton.disabled = false; boton.textContent = 'Ver mi certificado'; }
  });
})();
