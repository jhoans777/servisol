// Servisol Group · Edge Function "portal"
// Cuentas del Portal de Clientes: crear, restablecer, suspender o reactivar, y que el cliente cambie su contraseña.
// Va aparte de "usuarios": esa maneja al personal y no se toca.
// Corre en los servidores de Supabase con la clave secreta (nunca llega al navegador).
//   Quién pide se saca de su sesión; el permiso lo decide la base (supabase/100-portal-clientes.sql),
//   que lo revisa otra vez en cada paso: administrador, o gerente con «Portal» y con el módulo.
//   La contraseña temporal se inventa aquí, se entrega UNA vez en la respuesta y no se guarda ni se anota.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const URL = Deno.env.get('SUPABASE_URL')!;
const llaves = (n: string) => { try { return JSON.parse(Deno.env.get(n) || '{}'); } catch { return {}; } };
const secretas = llaves('SUPABASE_SECRET_KEYS');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || secretas.default || Object.values(secretas)[0] as string;
const DOMINIO = 'clientes.servisol.com.co'; // igual en js/clientes/app.js. Distinto al del personal: un NIT nunca choca con una cédula de empleado
const BLOQUEO = '876000h';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const OPC = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL, SERVICE, OPC);
const web = admin.schema('web');

// Lo que se puede explicar. Lo demás sale como un error general y queda en el registro de la función, sin datos de nadie.
const TEXTOS: Record<string, [string, number?]> = {
  SIN_PERMISO: ['Solo administración, o un gerente con el permiso «Portal», puede hacer esto.', 403],
  MODULO_AJENO: ['Ese cliente tiene un módulo que usted no maneja. Pídaselo al administrador.', 403],
  MODULO_NO_DISPONIBLE: ['Ese módulo todavía no está disponible en el portal.'],
  MODULO_MINIMO: ['Marque al menos un módulo.'],
  FALTA_FICHA: ['Elija con qué cliente se conecta en cada módulo.'],
  FICHA_NOMBRE: ['Ese nombre no sirve para la ficha del módulo.'],
  FICHA_NO_EXISTE: ['Esa ficha ya no existe. Búsquela de nuevo.'],
  FICHA_OCUPADA: ['Esa ficha ya está conectada a otro cliente del portal.'],
  NIT_FALTA: ['Escriba el NIT: es obligatorio para Servicios.'],
  NIT_NO_VALIDO: ['El NIT no es válido. Ejemplo: 900123456-7.'],
  NIT_REPETIDO: ['Ya hay un cliente del portal con ese NIT. Búsquelo en la lista y actívele el módulo que falta.'],
  portal_clientes_nit: ['Ya hay un cliente del portal con ese NIT. Búsquelo en la lista y actívele el módulo que falta.'],
  FALTA_RAZON: ['Escriba el nombre o razón social.'],
  FALTA_NOMBRE: ['Escriba el nombre completo de la persona.'],
  USUARIO_NO_VALIDO: ['El usuario debe tener de 4 a 40 letras o números, sin espacios ni tildes.'],
  USUARIO_REPETIDO: ['Ya hay una persona con ese usuario. Use otro.'],
  portal_usuarios_usuario: ['Ya hay una persona con ese usuario. Use otro.'],
  CLIENTE_SUSPENDIDO: ['Está suspendido. Reactívelo primero.'],
  NO_EXISTE: ['No se encontró. Actualice la lista.', 404],
  NO_ES_CLIENTE: ['Esta cuenta no es del Portal de Clientes.', 403],
  PORTAL_SUSPENDIDO: ['Su acceso está suspendido. Comuníquese con Servisol.', 403],
  CLAVE_VENCIDA: ['La contraseña temporal venció. Pida una nueva a Servisol.', 403],
  portal_vinculos_rem: ['Esa ficha ya está conectada a otro cliente del portal.'],
  portal_vinculos_llen: ['Esa ficha ya está conectada a otro cliente del portal.'],
};
class Falla extends Error { constructor(m: string, public estado = 400, public codigo = '') { super(m); } }
const rpc = async (nombre: string, datos: Record<string, unknown>) => {
  const { data, error } = await web.rpc(nombre, datos);
  if (!error) return data;
  const k = Object.keys(TEXTOS).find((x) => error.message.includes(x));
  if (k) throw new Falla(TEXTOS[k][0], TEXTOS[k][1], k);
  console.error('[portal]', nombre, error.code);
  throw new Falla(error.code === 'PGRST202' ? 'Falta instalar el portal en Supabase (archivo 100).' : 'No se pudo completar. Intente de nuevo.', 500);
};

const texto = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
// "900.123.456-7" y "9001234567" son el mismo usuario (igual en js/clientes/app.js)
const normalUsuario = (v: unknown) => { const t = texto(v, 60).toLowerCase(); return /^[\d.\s-]+$/.test(t) ? t.replace(/\D/g, '') : t; };
const correoDe = (usuario: string) => `${usuario}@${DOMINIO}`;
// Fácil de dictar y de escribir en el celular: sin letras que se confundan (o/0, l/1, i)
const claveTemporal = () => {
  const L = 'abcdefghjkmnpqrstuvwxyz', N = '23456789', T = L + N;
  const uno = (s: string) => { const tope = 256 - (256 % s.length); let n; do { n = crypto.getRandomValues(new Uint8Array(1))[0]; } while (n >= tope); return s[n % s.length]; };
  const g = (f: string[]) => f.map(uno).join('');
  return `${g([L]).toUpperCase()}${g([L, L, N])}-${g([T, T, T, T])}-${g([T, T, T, N])}`;
};

// Bloquea o desbloquea en Auth. Devuelve cuántas no se pudieron
const bloquear = async (ids: string[], si: boolean) => {
  const rs = await Promise.all(ids.map((id) => admin.auth.admin.updateUserById(id, { ban_duration: si ? BLOQUEO : 'none' }).catch((e) => ({ error: e }))));
  return rs.filter((r) => r.error).length;
};
const cortar = (ids: string[]) => ids.length ? rpc('portal_srv_cortar', { p_uids: ids }).catch(() => false) : Promise.resolve(true);

// Crea la cuenta de Auth y después lo de la base. Si la base dice que no, la cuenta se borra: nada queda a medias.
const conCuenta = async (persona: Record<string, unknown>, guardar: (uid: string, p: Record<string, unknown>) => Promise<unknown>) => {
  const usuario = normalUsuario(persona.usuario);
  if (!/^[a-z0-9][a-z0-9._-]{3,39}$/.test(usuario)) throw new Falla(TEXTOS.USUARIO_NO_VALIDO[0]);
  const clave = claveTemporal();
  const { data, error } = await admin.auth.admin.createUser({ email: correoDe(usuario), password: clave, email_confirm: true });
  if (error || !data.user) throw new Falla(/already|registered|exists/i.test(error?.message || '') ? TEXTOS.USUARIO_REPETIDO[0] : 'No se pudo crear la cuenta. Intente de nuevo.');
  const uid = data.user.id;
  try {
    const id = await guardar(uid, { usuario, nombre: texto(persona.nombre, 80), telefono: texto(persona.telefono, 40), correo: texto(persona.correo, 120) });
    return { ok: true, id, usuario_id: uid, usuario, nombre: texto(persona.nombre, 80), clave, vence: new Date(Date.now() + 72 * 36e5).toISOString() };
  } catch (e) {
    const { error: sobra } = await admin.auth.admin.deleteUser(uid);
    if (sobra) console.error('[portal] quedó una cuenta sin perfil', uid);
    throw e;
  }
};

const atender = async (req: Request) => {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: quien, error: errQuien } = await admin.auth.getUser(token);
  if (errQuien || !quien?.user) throw new Falla('Sesión no válida', 401);
  const yo = quien.user.id;
  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { p = {}; }
  if (!p || typeof p !== 'object') p = {};
  const accion = String(p.accion || '');
  const uuid = (v: unknown) => { const t = texto(v, 40); if (!/^[0-9a-f-]{36}$/i.test(t)) throw new Falla(TEXTOS.NO_EXISTE[0], 404); return t; };

  // ---------- El cliente: cambiar SU contraseña ----------
  if (accion === 'mi_clave') {
    const c = await rpc('portal_srv_mi_clave', { p_uid: yo });
    const nueva = String(p.nueva ?? ''), actual = String(p.actual ?? '');
    if (nueva.length < 8 || nueva.length > 72) throw new Falla('La contraseña debe tener entre 8 y 72 caracteres.');
    const plana = nueva.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (plana === c.usuario.replace(/[^a-z0-9]/g, '') || (c.nit && plana === c.nit) || /^(.)\1+$/.test(nueva) || ['12345678', '123456789', '1234567890', 'password', 'servisol'].includes(plana)) throw new Falla('Esa contraseña es muy fácil de adivinar. Use otra.');
    // Se comprueba la de ahora: si alguien coge el celular abierto, no le puede cambiar la contraseña
    const entra = async (clave: string) => { const { data, error } = await createClient(URL, SERVICE, OPC).auth.signInWithPassword({ email: correoDe(c.usuario), password: clave }); if (error && !/invalid/i.test(error.message)) throw new Falla('Espere un momento e intente de nuevo.', 429); return data?.user?.id === yo; };
    if (!actual || !(await entra(actual))) throw new Falla(c.temporal ? 'La contraseña temporal no es correcta.' : 'La contraseña actual no es correcta.', 400, 'ACTUAL');
    if (nueva === actual) throw new Falla('La contraseña nueva debe ser distinta.');
    const { error } = await admin.auth.admin.updateUserById(yo, { password: nueva });
    if (error) throw new Falla('No se pudo cambiar la contraseña. Pruebe con otra.');
    try { await rpc('portal_srv_mi_clave', { p_uid: yo, p_listo: true }); }
    catch (e) { // en Auth ya cambió: un segundo intento antes de pedirle nada al cliente
      if (e instanceof Falla && e.codigo) throw e;
      await rpc('portal_srv_mi_clave', { p_uid: yo, p_listo: true });
    }
    await cortar([yo]); // cierra las demás sesiones; la página vuelve a entrar con la nueva
    return resp({ ok: true });
  }

  // ---------- Administración y gerencia ----------
  if (!(await rpc('portal_srv_permiso', { p_quien: yo }))) throw new Falla(TEXTOS.SIN_PERMISO[0], 403);

  if (accion === 'crear') {
    const modulos = p.modulos && typeof p.modulos === 'object' && !Array.isArray(p.modulos) ? p.modulos : {};
    return resp(await conCuenta((p.persona || {}) as Record<string, unknown>, (uid, persona) =>
      rpc('portal_srv_crear', { p_quien: yo, p_uid: uid, p: { razon_social: texto(p.razon_social), nit: texto(p.nit, 30), telefono: texto(p.telefono, 40), correo: texto(p.correo, 120), nota: texto(p.nota, 300), modulos, persona } })));
  }

  if (accion === 'crear_usuario') {
    const cliente = uuid(p.cliente);
    return resp(await conCuenta((p.persona || {}) as Record<string, unknown>, async (uid, persona) => { await rpc('portal_srv_crear_usuario', { p_quien: yo, p_uid: uid, p_cliente: cliente, p: persona }); return cliente; }));
  }

  if (accion === 'restablecer') {
    const id = uuid(p.usuario), clave = claveTemporal();
    // Primero la base (revisa el permiso y exige cambiarla); si Auth falla, la clave de antes sigue sirviendo para entrar a cambiarla
    const u = await rpc('portal_srv_restablecer', { p_quien: yo, p_usuario: id });
    const { error } = await admin.auth.admin.updateUserById(id, { password: clave });
    if (error) throw new Falla('No se pudo poner la contraseña nueva. Intente de nuevo.', 500);
    await cortar([id]);
    return resp({ ok: true, usuario_id: id, usuario: u.usuario, nombre: u.nombre, clave, vence: u.vence });
  }

  // Suspender o reactivar a la empresa completa ({cliente}) o a una persona ({usuario})
  if (accion === 'estado') {
    if (typeof p.activo !== 'boolean') throw new Falla('Datos no válidos');
    const datos = { p_quien: yo, p_cliente: p.usuario ? null : uuid(p.cliente), p_usuario: p.usuario ? uuid(p.usuario) : null, p_activo: p.activo, p_motivo: texto(p.motivo) };
    if (!p.activo) {
      // La base primero: desde ese instante no recibe ni un dato, aunque tenga la página abierta
      const ids = await rpc('portal_srv_estado', datos) as string[];
      const fallaron = await bloquear(ids, true); await cortar(ids);
      return resp({ ok: true, cuentas: ids.length, fallaron });
    }
    // Al revés: primero se abre Auth y de último la base. Si algo falla, sigue suspendido.
    const ids = await rpc('portal_srv_estado', { ...datos, p_solo_ver: true }) as string[];
    if (await bloquear(ids, false)) throw new Falla('No se pudo desbloquear la cuenta. Sigue suspendido; intente de nuevo.', 500);
    const ahora = await rpc('portal_srv_estado', datos) as string[];
    return resp({ ok: true, cuentas: ahora.length, fallaron: 0 });
  }

  throw new Falla('Acción desconocida.');
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return resp({ error: 'Método no permitido' }, 405);
  try { return await atender(req); }
  catch (e) {
    if (e instanceof Falla) return resp({ error: e.message, codigo: e.codigo }, e.estado);
    console.error('[portal]', e instanceof Error ? e.name : 'error');
    return resp({ error: 'No se pudo completar. Intente de nuevo.' }, 500);
  }
});
