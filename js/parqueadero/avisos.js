/* Servisol Group · Parqueadero: avisos de mensualidades (campana y aviso diario al celular).
   - La campana muestra a los jefes lo que deben, lo que vence hoy y lo que vence en 5 días o menos.
   - El aviso diario lo envía Supabase (SQL 80 y función "avisos"); aquí solo se enciende o se apaga en este celular. */
((raiz) => {
  'use strict';
  const DIAS = 5;
  // estadoMes: el de js/parqueadero/cobro.js. Primero lo más vencido; luego lo más cercano
  const clasificar = (mensuales, hoy, estadoMes) => {
    const l = (mensuales || []).filter((m) => m.vence).map((m) => ({ m, s: estadoMes(m, hoy) })).sort((a, b) => a.s.faltan - b.s.faltan || a.m.placa.localeCompare(b.m.placa));
    return { deben: l.filter((x) => x.s.faltan < 0), hoy: l.filter((x) => x.s.faltan === 0), pronto: l.filter((x) => x.s.faltan > 0 && x.s.faltan <= DIAS) };
  };
  const cuantos = (g) => g.deben.length + g.hoy.length + g.pronto.length;
  const aB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const deB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  // Qué impide encender los avisos en este equipo ('' = se puede)
  const impide = (w) => {
    const ios = /iPhone|iPad|iPod/.test(w.navigator.userAgent) || (w.navigator.platform === 'MacIntel' && w.navigator.maxTouchPoints > 1);
    if (!w.isSecureContext) return 'candado';
    if (ios && !(w.navigator.standalone || w.matchMedia('(display-mode: standalone)').matches)) return 'inicio';
    if (!('serviceWorker' in w.navigator) || !('PushManager' in w) || !('Notification' in w)) return 'navegador';
    return w.Notification.permission === 'denied' ? 'bloqueado' : '';
  };

  // Remisiones usa lo mismo con su propia página, su sw.js y sus funciones (SQL 82)
  const celular = ({ sb, rpc, app = '', pagina = 'parqueadero.html', sw = 'sw-avisos.js', pre = 'parq_avisos_' }) => {
    const reg = () => navigator.serviceWorker.getRegistration(pagina).then((r) => r && r.active?.scriptURL.endsWith('/' + sw) ? r : null);
    const actual = async () => { try { return impide(window) ? null : (await (await reg())?.pushManager.getSubscription()) || null; } catch { return null; } };
    const funcion = async (datos) => {
      const { data, error } = await sb().functions.invoke('avisos', { body: app ? { ...datos, app } : datos });
      if (!error) return data;
      let c = ''; try { c = (await error.context.json()).error; } catch {}
      throw new Error(/^[A-Z_]+$/.test(c) ? c : error.context?.status === 404 ? 'AVISOS_SIN_INSTALAR' : error.name === 'FunctionsFetchError' ? 'network' : 'AVISO_NO_SALIO');
    };
    const apagar = async () => {
      const s = await actual(); if (!s) return;
      await rpc(pre + 'apagar', { p_endpoint: s.endpoint });
      await s.unsubscribe();
    };
    // Debe llamarse desde un toque: el navegador solo pregunta por el permiso así
    const encender = async () => {
      if (await Notification.requestPermission() !== 'granted') throw new Error('PERMISO_NEGADO');
      const { publica } = await funcion({ accion: 'clave' });
      await navigator.serviceWorker.register(sw, { scope: pagina });
      let r; for (let i = 0; i < 50 && !(r = await reg()); i++) await new Promise((ok) => setTimeout(ok, 100));
      if (!r) throw new Error('AVISO_NO_SALIO');
      const vieja = await r.pushManager.getSubscription(); if (vieja) await vieja.unsubscribe(); // pudo quedar de otra cuenta o con otra llave
      let s; try { s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: deB64(publica) }); } catch (e) { console.warn('[Avisos]', e); throw new Error('AVISO_NO_SALIO'); }
      try {
        await rpc(pre + 'encender', { p_endpoint: s.endpoint, p_p256dh: aB64(s.getKey('p256dh')), p_auth: aB64(s.getKey('auth')) });
      } catch (e) { await s.unsubscribe().catch(() => {}); throw e; }
      await funcion({ accion: 'prueba', endpoint: s.endpoint });
    };
    return { actual, encender, apagar };
  };

  const api = { DIAS, clasificar, cuantos, impide, celular };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ParqAvisos = api;
})(typeof window !== 'undefined' ? window : globalThis);
