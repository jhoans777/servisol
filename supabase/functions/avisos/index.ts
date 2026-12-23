// Servisol Group · Edge Function "avisos"
// Envía al celular de los jefes el aviso diario de mensualidades del Parqueadero y los avisos de Remisiones.
//   remisiones (base)  envía lo pendiente de Remisiones (fallas, urgentes, demoras). Lo pide la base (SQL 82), con la misma clave.
// En «clave» y «prueba», app: 'remisiones' es para esa zona; sin app, el Parqueadero.
//   clave    (jefe)   devuelve la llave pública para encender los avisos; la primera vez crea las llaves.
//   prueba   (jefe)   envía un aviso de prueba al celular de quien lo pide.
//   diario   (reloj)  envía el aviso del día. Solo lo pide la base (pg_cron, SQL 80), con su clave secreta.
// En Supabase apague "Verify JWT" de esta función: el reloj no tiene sesión. Aquí se revisa quién llama en cada caso.
// El aviso viaja cifrado para ese celular (RFC 8291) y firmado (VAPID, RFC 8292). No usa librerías para eso.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const URL_BASE = Deno.env.get('SUPABASE_URL')!;
const secretas = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); } catch { return {}; } })();
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || secretas.default || Object.values(secretas)[0] as string;
const CONTACTO = 'https://servisol.com.co'; // a quién escribe Google o Apple si algo sale mal

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fallo = (mensaje: string, estado = 400) => resp({ error: mensaje }, estado);

const admin = createClient(URL_BASE, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const web = admin.schema('web');
const rpc = async (nombre: string, datos = {}) => {
  const { data, error } = await web.rpc(nombre, datos);
  if (error) throw new Error(`${nombre}: ${error.message}`);
  return data;
};

/* ---------- Cifrado y firma ---------- */
type Bytes = Uint8Array<ArrayBuffer>;
const letras = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const junta = (...p: Uint8Array[]): Bytes => { const r = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { r.set(x, i); i += x.length; } return r; };
const hkdf = async (sal: Bytes, ikm: Bytes, info: Bytes, largo: number): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), largo * 8));

type Celular = { id: string; endpoint: string; p256dh: string; auth: string };
type Llaves = { clave: string; publica: string; privada: JsonWebKey };

const cifrar = async (texto: string, c: Celular): Promise<Bytes> => {
  const suya = deB64(c.p256dh), sal = crypto.getRandomValues(new Uint8Array(16));
  const par = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const mia = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey));
  const comun = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', suya, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, par.privateKey, 256));
  const ikm = await hkdf(deB64(c.auth), comun, junta(letras.encode('WebPush: info\0'), suya, mia), 32);
  const llave = await crypto.subtle.importKey('raw', await hkdf(sal, ikm, junta(letras.encode('Content-Encoding: aes128gcm\0')), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(sal, ikm, junta(letras.encode('Content-Encoding: nonce\0')), 12);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, llave, junta(letras.encode(texto), new Uint8Array([2]))));
  return junta(sal, new Uint8Array([0, 0, 16, 0, mia.length]), mia, cifrado); // sal · tamaño 4096 · mi llave · lo cifrado
};

const firmar = async (endpoint: string, ll: Llaves) => {
  const j = (o: unknown) => b64(letras.encode(JSON.stringify(o)));
  const t = `${j({ typ: 'JWT', alg: 'ES256' })}.${j({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACTO })}`;
  const k = await crypto.subtle.importKey('jwk', ll.privada, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `vapid t=${t}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, letras.encode(t)))}, k=${ll.publica}`;
};

// 'ok' llegó · 'muerto' ese celular ya no recibe · 'fallo' se intenta después
const enviar = async (c: Celular, aviso: { titulo: string; texto: string; tag?: string }, ll: Llaves, urgencia = 'normal'): Promise<'ok' | 'muerto' | 'fallo'> => {
  try {
    const r = await fetch(c.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body: await cifrar(JSON.stringify(aviso), c),
      headers: { Authorization: await firmar(c.endpoint, ll), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: urgencia },
    });
    await r.body?.cancel();
    if (r.ok) return 'ok';
    console.warn('No salió un aviso:', new URL(c.endpoint).host, r.status);
    return r.status === 404 || r.status === 410 ? 'muerto' : 'fallo';
  } catch (e) { console.warn('No salió un aviso:', (e as Error).message); return 'fallo'; }
};

const llaves = async (): Promise<Llaves> => {
  const ya = await rpc('parq_avisos_llaves');
  if (ya.publica) return ya;
  const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  // Si dos llamadas llegan juntas, la base deja las primeras y las devuelve
  return await rpc('parq_avisos_llaves', { p_publica: b64(await crypto.subtle.exportKey('raw', par.publicKey)), p_privada: await crypto.subtle.exportKey('jwk', par.privateKey) });
};

const textoDe = (r: { hoy: number; pronto: number; deben: number }) =>
  [r.hoy && `Hoy ${r.hoy === 1 ? 'vence' : 'vencen'} ${r.hoy}.`, r.pronto && `En 5 días ${r.pronto === 1 ? 'vence' : 'vencen'} ${r.pronto}.`, r.deben && `${r.deben === 1 ? 'Debe' : 'Deben'} ${r.deben}.`].filter(Boolean).join(' ');

const igual = (a: string, b: string) => { // compara sin dar pistas por el tiempo
  const x = letras.encode(a), y = letras.encode(b); let d = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) d |= (x[i] ?? 0) ^ y[i];
  return d === 0;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fallo('Método no permitido', 405);
  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return fallo('Datos no válidos'); }

  try {
    if (p?.accion === 'diario') {
      const ll = await llaves();
      if (!igual(req.headers.get('x-avisos-clave') || '', ll.clave)) return fallo('No permitido', 403);
      const t = await rpc('parq_avisos_tomar') as { celulares: Celular[]; resumen: { hoy: number; pronto: number; deben: number } };
      if (!t.celulares.length) return resp({ enviados: 0 });
      const aviso = { titulo: 'Parqueadero: mensualidades', texto: textoDe(t.resumen) };
      const r = await Promise.all(t.celulares.map((c) => enviar(c, aviso, ll)));
      const de = (x: string) => t.celulares.filter((_, i) => r[i] === x).map((c) => c.id);
      await rpc('parq_avisos_resultado', { p_muertos: de('muerto'), p_fallaron: de('fallo') });
      return resp({ enviados: de('ok').length, muertos: de('muerto').length, fallaron: de('fallo').length });
    }

    if (p?.accion === 'remisiones') {
      const ll = await llaves();
      if (!igual(req.headers.get('x-avisos-clave') || '', ll.clave)) return fallo('No permitido', 403);
      const t = await rpc('rem_avisos_tomar') as { avisos: { id: number; titulo: string; texto: string }[]; celulares: Celular[] };
      const muertos = new Set<string>(), listos: number[] = [];
      for (const a of t.avisos) {
        const vivos = t.celulares.filter((c) => !muertos.has(c.id));
        const r = await Promise.all(vivos.map((c) => enviar(c, { titulo: a.titulo, texto: a.texto, tag: `rem-${a.id}` }, ll, 'high')));
        r.forEach((x, i) => { if (x === 'muerto') muertos.add(vivos[i].id); });
        if (r.includes('ok') || !r.includes('fallo')) listos.push(a.id);
      }
      await rpc('rem_avisos_resultado', { p_listos: listos, p_muertos: [...muertos] });
      return resp({ avisos: t.avisos.length, listos: listos.length, muertos: muertos.size });
    }

    // Lo demás: un administrador, o un gerente de esa zona, con su cuenta activa
    const zona = p?.app === 'remisiones' ? 'remisiones' : 'parqueadero', pre = zona === 'remisiones' ? 'rem_avisos' : 'parq_avisos';
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: quien, error } = await admin.auth.getUser(token);
    if (error || !quien?.user) return fallo('Sesión no válida', 401);
    const { data: yo } = await web.from('perfiles').select('id, rol, apps, activo').eq('id', quien.user.id).maybeSingle();
    if (!yo?.activo || !(yo.rol === 'admin' || (yo.rol === 'gerente' && (yo.apps || []).includes(zona)))) return fallo('SIN_PERMISO', 403);

    if (p?.accion === 'clave') return resp({ publica: (await llaves()).publica });
    if (p?.accion === 'prueba') {
      const c = await rpc(`${pre}_celular`, { p_persona: yo.id, p_endpoint: String(p.endpoint || '') }) as Celular | null;
      if (!c) return fallo('CELULAR_NO_VALIDO', 404);
      const r = await enviar(c, { titulo: 'Avisos encendidos', texto: zona === 'remisiones' ? 'Aquí le llegará lo importante de los carros.' : 'Aquí le llegará cada mañana lo de las mensualidades.' }, await llaves());
      if (r === 'muerto') await rpc(`${pre}_resultado`, zona === 'remisiones' ? { p_listos: [], p_muertos: [c.id] } : { p_muertos: [c.id], p_fallaron: [] });
      return r === 'ok' ? resp({ ok: true }) : fallo('AVISO_NO_SALIO', 502);
    }
    return fallo('Acción no válida');
  } catch (e) {
    console.error(e);
    return fallo('No se pudo completar', 500);
  }
});
