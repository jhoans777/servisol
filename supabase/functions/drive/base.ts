// Servisol Group · Edge Function "drive"
// Sube a Google Drive los recibos y fotos de Servicios los comprobantes mensuales del Parqueadero y los del Llenadero, y borra de Supabase las fotos que ya cumplieron su tiempo.
//   salir / volver  (administrador)  conectar la cuenta de Google desde drive.html
//   ya              (administrador)  subir lo que falte ahora
//   reloj           (pg_cron, SQL 107)  lo mismo cada 15 minutos, con su clave secreta
// Secretos en Supabase: GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET. Apague "Verify JWT": el reloj no tiene sesión; aquí se revisa quién llama.
// Permiso de Google: drive.file. Solo ve los archivos que creó esta función.
// index.ts se arma con: node supabase/functions/drive/armar.mjs (une este archivo con el tiquete, el QR y las letras). Los cambios van aquí, no en index.ts.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

/*PIEZAS*/

const URL_BASE = Deno.env.get('SUPABASE_URL')!;
const secretas = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); } catch { return {}; } })();
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || secretas.default || Object.values(secretas)[0] as string;
const CLIENTE = (Deno.env.get('GOOGLE_CLIENT_ID') || '').trim(), SECRETO = (Deno.env.get('GOOGLE_CLIENT_SECRET') || '').trim();
const VUELTA = 'https://servisol.com.co/drive.html', PERMISO = 'https://www.googleapis.com/auth/drive.file';
const RAIZ = 'Comprobantes Servisol', DRIVE = 'https://www.googleapis.com/drive/v3/files', SUBIR = 'https://www.googleapis.com/upload/drive/v3/files';
const CAMPOS = 'id,name,trashed,size,sha256Checksum', CARPETA = 'application/vnd.google-apps.folder';
const NOMBRE: Record<string, string> = { servicios: 'Servicios', parqueadero: 'Parqueadero', llenadero: 'Llenadero' }, CUBO: Record<string, string> = { servicios: 'rem-evidencias', parqueadero: 'parq-comprobantes', llenadero: 'llen-comprobantes' };
const TIEMPO = 75000; // para de tomar trabajos nuevos; el resto sigue en la próxima vuelta

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const resp = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fallo = (mensaje: string, estado = 400) => resp({ error: mensaje }, estado);

const admin = createClient(URL_BASE, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const web = admin.schema('web');
// deno-lint-ignore no-explicit-any
type Todo = any;
const rpc = async (nombre: string, datos = {}): Promise<Todo> => { const { data, error } = await web.rpc(nombre, datos); if (error) throw new Error(`${nombre}: ${error.message}`); return data; };
const igual = (a: string, b: string) => { const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b); let d = x.length ^ y.length; for (let i = 0; i < y.length; i++) d |= (x[i] ?? 0) ^ y[i]; return d === 0; };
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (b: Uint8Array) => hex(await crypto.subtle.digest('SHA-256', b as BufferSource));

/* ---------- Google ---------- */
class Cortado extends Error {} // Google ya no acepta el permiso: hay que conectar otra vez
class Lleno extends Error {}   // sin espacio en Drive
class NoEsta extends Error {}
const pedirToken = async (datos: Record<string, string>) => {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20000), body: new URLSearchParams({ client_id: CLIENTE, client_secret: SECRETO, ...datos }) });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  console.warn('Google no dio acceso:', r.status, j.error); // nunca se escribe el permiso
  if (j.error === 'invalid_grant') throw new Cortado('Google pide conectar otra vez');
  throw new Error(j.error === 'invalid_client' ? 'Las claves de Google no son válidas' : 'Google no respondió');
};
let token = '';
const google = async (url: string, o: RequestInit = {}): Promise<Todo> => {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...o, signal: AbortSignal.timeout(40000), headers: { ...o.headers, Authorization: `Bearer ${token}` } });
    if (r.ok) return r.status === 204 ? null : await r.json();
    const t = await r.text(), motivo = t.match(/"reason":\s*"(\w+)"/)?.[1] || '';
    if (r.status === 404) throw new NoEsta('No está en Drive');
    if (motivo === 'storageQuotaExceeded') throw new Lleno('El Drive está lleno');
    if (r.status === 401) throw new Cortado('Google pide conectar otra vez');
    if ((r.status === 429 || r.status >= 500 || /[rR]ateLimitExceeded/.test(motivo)) && i < 2) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i)); continue; }
    throw new Error(`Drive ${r.status} ${motivo}`);
  }
};
const mirar = async (id: string): Promise<Todo> => { try { const x = await google(`${DRIVE}/${encodeURIComponent(id)}?fields=${CAMPOS}`); return x.trashed ? null : x; } catch (e) { if (e instanceof NoEsta) return null; throw e; } };

// Las carpetas se buscan por el número que quedó anotado. Si la persona la botó, se hace otra
const carpetas = (sabidas: Record<string, string>) => {
  const vistas = new Map<string, string>();
  const de = async (ruta: string): Promise<string> => {
    if (vistas.has(ruta)) return vistas.get(ruta)!;
    const i = ruta.lastIndexOf('/'), papa = i < 0 ? null : await de(ruta.slice(0, i));
    let id = sabidas[ruta] && await mirar(sabidas[ruta]) ? sabidas[ruta] : '';
    if (!id) {
      id = (await google(`${DRIVE}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ruta.slice(i + 1), mimeType: CARPETA, ...(papa ? { parents: [papa] } : {}) }) })).id;
      await rpc('drive_carpeta', { p_ruta: ruta, p_drive_id: id });
      for (const k of Object.keys(sabidas)) if (k.startsWith(ruta + '/')) delete sabidas[k]; // las de adentro se fueron con ella
    }
    vistas.set(ruta, id); return id;
  };
  return de;
};

const subir = async (b: Uint8Array, tipo: string, nombre: string, papa: string, antes: string | null, mover: boolean): Promise<Todo> => {
  let viejo: Todo = null;
  if (antes) viejo = await google(`${DRIVE}/${encodeURIComponent(antes)}?fields=id,trashed,parents`).catch((e) => { if (e instanceof NoEsta) return null; throw e; });
  if (viejo?.trashed) viejo = null;
  const raya = 'servisol' + crypto.randomUUID(), T = new TextEncoder();
  const cabeza = T.encode(`--${raya}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, ...(viejo ? {} : { parents: [papa] }) })}\r\n--${raya}\r\nContent-Type: ${tipo}\r\n\r\n`), pie = T.encode(`\r\n--${raya}--`);
  const cuerpo = new Uint8Array(cabeza.length + b.length + pie.length); cuerpo.set(cabeza); cuerpo.set(b, cabeza.length); cuerpo.set(pie, cabeza.length + b.length);
  const mueve = viejo && mover && !viejo.parents?.includes(papa) ? `&addParents=${papa}&removeParents=${(viejo.parents || []).join(',')}` : '';
  const x = await google(`${SUBIR}${viejo ? '/' + encodeURIComponent(viejo.id) : ''}?uploadType=multipart&fields=${CAMPOS}${mueve}`, { method: viejo ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${raya}` }, body: cuerpo });
  const s = await sha(b);
  if (x.sha256Checksum !== s) throw new Error('El archivo no llegó completo');
  return { id: x.id, sha: s };
};

/* ---------- Una vuelta: borrar lo que ya se puede y subir lo que falta ---------- */
const bajar = async (cubo: string, ruta: string) => {
  const { data, error } = await admin.storage.from(cubo).download(ruta);
  if (error || !data?.size) throw new Error('No se pudo leer la foto'); return { b: new Uint8Array(await data.arrayBuffer()), tipo: data.type };
};
const vuelta = async () => {
  const fin = Date.now() + TIEMPO, t = await rpc('drive_tomar', { p_max: 20 });
  if (!t) return { ocupado: true };
  let bien = 0, mal = 0, fuera = 0, error: string | null = null, cortado = false;
  try {
    token = (await pedirToken({ grant_type: 'refresh_token', refresh_token: t.permiso })).access_token;
    const carpeta = carpetas(t.carpetas);
    for (const w of t.trabajos) {
      if (Date.now() > fin) break;
      try {
        const mes = P.carpetaDe(w), quien = NOMBRE[w.modulo]; let b: Uint8Array, tipo: string, ext: string;
        if (w.tipo === 'recibo') { b = await P.recibo(w.datos, t.ajustes || {}); tipo = 'image/png'; ext = 'png'; }
        else { const f = await bajar(w.cubo || CUBO[w.modulo], w.ruta); b = f.b; ext = w.ruta.split('.').pop()!.toLowerCase(); tipo = ext === 'webp' ? 'image/webp' : 'image/jpeg'; }
        const papa = await carpeta(`${RAIZ}/${quien}/${mes}`);
        const nombre = await rpc('drive_nombre', { p_modulo: w.modulo, p_tipo: w.tipo, p_ref: w.ref, p_carpeta: mes, p_base: P.nombre(w), p_ext: ext });
        const x = await subir(b, tipo, nombre, papa, w.drive_id, true);
        await rpc('drive_subido', { p_modulo: w.modulo, p_tipo: w.tipo, p_ref: w.ref, p_origen: w.origen, p_drive_id: x.id, p_sha: x.sha, p_bytes: b.length }); bien++;
      } catch (e) {
        if (e instanceof Cortado || e instanceof Lleno) throw e;
        mal++; console.warn('No subió', w.modulo, w.tipo, w.ref, (e as Error).message);
        await rpc('drive_fallo', { p_modulo: w.modulo, p_tipo: w.tipo, p_ref: w.ref, p_error: (e as Error).message });
      }
    }
    for (const f of t.borrar) {
      if (Date.now() > fin) break;
      try {
        const aqui = await sha((await bajar(CUBO[f.modulo], f.ruta)).b); let todas = f.archivos.length > 0;
        for (const a of f.archivos) if ((await mirar(a.drive_id))?.sha256Checksum !== aqui) { todas = false; await rpc('drive_olvidar', { p_modulo: f.modulo, p_ref: a.ref }); }
        if (!todas || !await rpc('drive_se_puede_borrar', { p_modulo: f.modulo, p_ruta: f.ruta })) continue;
        const { error: x } = await admin.storage.from(CUBO[f.modulo]).remove([f.ruta]); if (x) throw x; fuera++;
      } catch (e) { if (e instanceof Cortado) throw e; console.warn('No se borró', f.modulo, (e as Error).message); }
    }
    await rpc('drive_fotos_fuera');
    if (mal && !bien) error = 'No se pudo subir. Se intenta otra vez solo.';
  } catch (e) { cortado = e instanceof Cortado; error = (e as Error).message; console.error(error); }
  await rpc('drive_soltar', { p_error: error, p_cortado: cortado });
  return { bien, mal, fuera, error };
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fallo('Método no permitido', 405);
  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return fallo('Datos no válidos'); }
  try {
    if (p?.accion === 'reloj') {
      if (!igual(req.headers.get('x-drive-clave') || '', await rpc('drive_clave'))) return fallo('No permitido', 403);
      return resp(await vuelta());
    }
    const { data: quien, error } = await admin.auth.getUser((req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
    if (error || !quien?.user) return fallo('Sesión no válida', 401);
    const { data: yo } = await web.from('perfiles').select('id, rol, activo').eq('id', quien.user.id).maybeSingle();
    if (!yo?.activo || yo.rol !== 'admin') return fallo('Solo el administrador puede hacer esto', 403);
    if (!CLIENTE || !SECRETO) return fallo('Faltan las claves de Google en Supabase', 500);

    if (p.accion === 'salir') {
      const v = hex(crypto.getRandomValues(new Uint8Array(24)));
      await rpc('drive_salir', { p_quien: yo.id, p_vuelta: v });
      return resp({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: CLIENTE, redirect_uri: VUELTA, response_type: 'code', scope: PERMISO, access_type: 'offline', prompt: 'select_account consent', state: v }) });
    }
    if (p.accion === 'volver') {
      if (!await rpc('drive_volver', { p_quien: yo.id, p_vuelta: String(p.vuelta || '') })) return fallo('Ese permiso ya venció. Conecte otra vez.');
      let j: Todo;
      try { j = await pedirToken({ grant_type: 'authorization_code', code: String(p.codigo || ''), redirect_uri: VUELTA }); } catch (e) { return fallo(e instanceof Cortado ? 'Ese permiso ya venció. Conecte otra vez.' : (e as Error).message); }
      if (!j.refresh_token || !String(j.scope || '').split(' ').includes(PERMISO)) return fallo('Falta marcar el permiso de Google Drive. Conecte otra vez y márquelo.');
      token = j.access_token;
      const u = (await google('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).user?.emailAddress || '';
      await rpc('drive_conectar', { p_quien: yo.id, p_permiso: j.refresh_token, p_correo: u });
      return resp({ correo: u });
    }
    if (p.accion === 'ya') return resp(await vuelta());
    return fallo('Acción no válida');
  } catch (e) { console.error((e as Error).message); return fallo('No se pudo completar', 500); }
});
