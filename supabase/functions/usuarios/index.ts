// Servisol Group · Edge Function "usuarios"
// Crea cuentas, cambia contraseñas, bloquea, desbloquea o elimina usuarios.
// Corre en los servidores de Supabase con la clave service_role (nunca llega al navegador)
// y SOLO atiende a un administrador o gerente activo (se verifica en cada llamada).
//   Administrador: todo.
//   Gerente: solo empleados de sus puestos (perfiles.apps); no crea gerentes ni administradores.
//   Gerente de Nómina: igual alcance que el administrador sobre empleados operativos de
//     cualquier zona (crear, editar, trasladar, bloquear/desbloquear, eliminar); tampoco
//     crea gerentes ni administradores.
//   Celador: puesto que no entra a ninguna app; lo maneja también el gerente del parqueadero.
//   Nómina: tiene salarios. Solo el administrador la asigna, y solo a gerentes.
//   Zona/proyecto de trabajo: solo el administrador o el gerente de nómina la asignan al
//     crear o editar un usuario; activa el permiso de app de esa zona cuando aplica
//     (llenadero, parqueadero, remisiones) y, vía trigger en la base de datos
//     (supabase/32-sync-usuarios-nomina.sql), crea o actualiza su ficha en Nómina.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const URL = Deno.env.get('SUPABASE_URL')!;
// Clave secreta: la antigua (service_role) o, en proyectos con claves nuevas, la secreta por defecto.
const secretas = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); } catch { return {}; } })();
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || secretas.default || Object.values(secretas)[0] as string;
const DOMINIO_CEDULA = 'personal.servisol.com';
const APPS_VALIDAS = ['llenadero', 'parqueadero', 'remisiones', 'nomina', 'servi10', 'portal'];
// Nómina y Servi 10 tienen salarios; «portal» crea las cuentas de los clientes. Solo los gerentes pueden
// tenerlos (nunca un empleado) y solo el administrador los da o los quita.
const SOLO_GERENTES = ['nomina', 'servi10', 'portal'];
const PUESTOS = [...APPS_VALIDAS, 'celador'];
const ZONAS_VALIDAS = ['llenadero', 'parqueadero', 'remisiones', 'proyecto', 'administracion'];
const ZONA_APP: Record<string, string | null> = { llenadero: 'llenadero', parqueadero: 'parqueadero', remisiones: 'remisiones', proyecto: null, administracion: null };

// Empleados y gerentes pueden usar claves desde 4 caracteres; el administrador, desde 8.
// Supabase no acepta claves de menos de 6: a las cortas se les agrega este final, aquí y al
// entrar (js/supabase.js). Deben ser iguales. No es un secreto ni hace más segura la clave.
const FINAL_CORTA = '-Servisol#1';
const minimoClave = (rol: string) => (rol === 'admin' ? 8 : 4);
const claveReal = (c: string) => (c.length < 8 ? c + FINAL_CORTA : c);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fallo = (mensaje: string, estado = 400) => resp({ error: mensaje }, estado);

const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const web = admin.schema('web');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fallo('Método no permitido', 405);

  // 1. ¿Quién llama? Debe ser un administrador o gerente activo.
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: quien, error: errQuien } = await admin.auth.getUser(token);
  if (errQuien || !quien?.user) return fallo('Sesión no válida', 401);
  const { data: yo } = await web.from('perfiles').select('id, rol, apps, activo').eq('id', quien.user.id).maybeSingle();
  if (!yo || !yo.activo || (yo.rol !== 'admin' && yo.rol !== 'gerente')) return fallo('Solo un administrador o gerente puede hacer esto', 403);
  const esAdmin = yo.rol === 'admin';
  // Gerente de Nómina: mismo alcance que el administrador sobre empleados operativos de
  // cualquier zona (crear, editar, trasladar, bloquear/desbloquear y eliminar), pero sin
  // poder crear gerentes ni administradores.
  const esNomina = !esAdmin && yo.rol === 'gerente' && (yo.apps || []).includes('nomina');
  const misPuestos: string[] = (esAdmin || esNomina) ? PUESTOS : (yo.apps || []).filter((a: string) => APPS_VALIDAS.includes(a) && !SOLO_GERENTES.includes(a));
  if (!esAdmin && !esNomina && misPuestos.includes('parqueadero')) misPuestos.push('celador');
  const limpiarApps = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(String))].filter((a) => PUESTOS.includes(a));

  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return fallo('Datos no válidos'); }
  const accion = String(p.accion || '');
  const texto = (v: unknown) => String(v ?? '').trim();

  // 2. Crear usuario
  if (accion === 'crear') {
    const rol = p.rol === 'admin' ? 'admin' : p.rol === 'gerente' ? 'gerente' : 'empleado';
    if (!esAdmin && rol !== 'empleado') return fallo('Solo un administrador puede crear gerentes o administradores.', 403);
    const nombre = texto(p.nombre);
    let apps = limpiarApps(p.apps).filter((a) => (rol === 'empleado' || a !== 'celador') && (rol !== 'empleado' || !SOLO_GERENTES.includes(a)));
    const zonaTrabajo = (esAdmin || esNomina) ? (texto(p.zona_trabajo) || null) : null;
    if (zonaTrabajo && !ZONAS_VALIDAS.includes(zonaTrabajo)) return fallo('Elija una zona de trabajo válida.');
    const nombreProyecto = zonaTrabajo === 'proyecto' ? texto(p.nombre_proyecto).slice(0, 120) : '';
    if (zonaTrabajo === 'proyecto' && !nombreProyecto) return fallo('Escriba el nombre del proyecto.');
    if (zonaTrabajo && rol !== 'admin') {
      apps = apps.filter((a) => !ZONA_APP[zonaTrabajo] || a !== ZONA_APP[zonaTrabajo]); // evita duplicar
      if (ZONA_APP[zonaTrabajo]) apps.push(ZONA_APP[zonaTrabajo]!);
    }
    // Quien solo es celador no entra a la app: su clave es al azar y nadie la conoce.
    // Igual con quien se crea desde Nómina sin acceso (oficina, etc.): queda en Usuarios, pero sin
    // contraseña conocida hasta que alguien le ponga una.
    const soloCelador = rol === 'empleado' && apps.length === 1 && apps[0] === 'celador';
    const sinAcceso = rol === 'empleado' && p.sin_acceso === true;
    const clave = soloCelador || sinAcceso ? crypto.randomUUID() : String(p.clave ?? '');
    if (sinAcceso && !zonaTrabajo) return fallo('Elija la zona de trabajo.');
    if (!esAdmin && !esNomina && (!apps.length || apps.some((a) => !misPuestos.includes(a)))) return fallo('Elija al menos uno de sus puestos.');
    if (rol === 'gerente' && !apps.length) return fallo('Elija los puestos que maneja el gerente.');
    if (nombre.length < 3) return fallo('Escriba el nombre completo.');
    if (clave.length < minimoClave(rol)) return fallo(`La contraseña debe tener al menos ${minimoClave(rol)} caracteres.`);
    const telefono = texto(p.telefono).replace(/\D/g, '');
    if (telefono && !/^\d{7,15}$/.test(telefono)) return fallo('El teléfono no es válido (solo números).');

    let email: string, cedula: string | null = null, correo: string | null = null;
    if (rol === 'admin') {
      correo = texto(p.correo).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return fallo('Escriba un correo válido para el administrador.');
      email = correo;
      cedula = texto(p.cedula).replace(/\D/g, '') || null; // opcional: también puede entrar con su cédula
      if (cedula && !/^\d{5,12}$/.test(cedula)) return fallo('La cédula no es válida (solo números, 5 a 12 dígitos).');
    } else {
      cedula = texto(p.cedula).replace(/\D/g, '');
      if (!/^\d{5,12}$/.test(cedula)) return fallo('Escriba una cédula válida (solo números).');
      email = `${cedula}@${DOMINIO_CEDULA}`;
      // Correo de contacto (opcional; para nómina). No sirve para entrar: el personal entra con la cédula.
      correo = texto(p.correo).toLowerCase() || null;
      if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return fallo('El correo no es válido.');
    }

    const { data: nuevo, error } = await admin.auth.admin.createUser({ email, password: claveReal(clave), email_confirm: true });
    if (error || !nuevo.user) {
      return fallo(/already|registered|exists/i.test(error?.message || '') ? 'Ya existe una cuenta con ese correo o cédula.' : 'No se pudo crear la cuenta.');
    }
    const { error: errPerfil } = await web.from('perfiles').insert({
      id: nuevo.user.id, cedula, correo, nombre, rol, apps: rol === 'admin' ? APPS_VALIDAS : apps,
      ...(telefono ? { telefono } : {}),
      ...(zonaTrabajo && rol !== 'admin' ? { zona_trabajo: zonaTrabajo, nombre_proyecto: nombreProyecto } : {}),
    });
    if (errPerfil) {
      await admin.auth.admin.deleteUser(nuevo.user.id); // no dejar cuentas a medias
      return fallo('No se pudo guardar el perfil. Revise que la cédula o el correo no estén repetidos.');
    }
    return resp({ ok: true, id: nuevo.user.id });
  }

  // Las demás acciones trabajan sobre un usuario existente
  const id = texto(p.id);
  const { data: otro } = await web.from('perfiles').select('id, rol, apps, activo').eq('id', id).maybeSingle();
  if (!otro) return fallo('Usuario no encontrado.', 404);
  // El gerente solo toca empleados que trabajan en alguno de sus puestos (o su propia clave)
  const suyo = otro.rol === 'empleado' && (otro.apps || []).some((a: string) => misPuestos.includes(a));
  if (!esAdmin && !suyo && !((accion === 'clave' || accion === 'telefono') && id === yo.id)) return fallo('Ese usuario no está en sus puestos.', 403);

  // 3. Cambiar contraseña
  if (accion === 'clave') {
    const clave = String(p.clave ?? '');
    if (clave.length < minimoClave(otro.rol)) return fallo(`La contraseña debe tener al menos ${minimoClave(otro.rol)} caracteres.`);
    const { error } = await admin.auth.admin.updateUserById(id, { password: claveReal(clave) });
    return error ? fallo('No se pudo cambiar la contraseña.') : resp({ ok: true });
  }

  // 4. Bloquear o desbloquear
  if (accion === 'estado') {
    const activo = p.activo === true;
    if (id === yo.id && !activo) return fallo('No puede bloquear su propia cuenta.');
    if (otro.rol === 'admin' && !activo) {
      const { count } = await web.from('perfiles').select('id', { count: 'exact', head: true }).eq('rol', 'admin').eq('activo', true);
      if ((count ?? 0) <= 1) return fallo('Debe quedar al menos un administrador activo.');
    }
    const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: activo ? 'none' : '876000h' });
    if (error) return fallo('No se pudo cambiar el estado.');
    await web.from('perfiles').update({ activo }).eq('id', id);
    return resp({ ok: true });
  }

  // 4a. Correo de contacto del personal (para nómina). El de un administrador es su usuario: no se cambia aquí.
  if (accion === 'correo') {
    if (otro.rol === 'admin') return fallo('El correo de un administrador es su usuario para entrar; no se cambia aquí.');
    const correo = texto(p.correo).toLowerCase() || null;
    if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return fallo('El correo no es válido.');
    const { error } = await web.from('perfiles').update({ correo }).eq('id', id);
    if (error) return fallo(/duplicate|unique/i.test(error.message) ? 'Ese correo ya está registrado en otra cuenta.' : 'No se pudo guardar el correo.');
    return resp({ ok: true });
  }

  // 4a-2. Teléfono de contacto
  if (accion === 'telefono') {
    if (otro.rol === 'admin' && id !== yo.id) return fallo('Cada administrador cambia su propio teléfono.', 403);
    const telefono = texto(p.telefono).replace(/\D/g, '') || null;
    if (telefono && !/^\d{7,15}$/.test(telefono)) return fallo('El teléfono no es válido (solo números).');
    const { error } = await web.from('perfiles').update({ telefono }).eq('id', id);
    return error ? fallo('No se pudo guardar el teléfono.') : resp({ ok: true });
  }

  // 4a-3. Cédula (con ella también se puede entrar, igual que los demás roles)
  if (accion === 'cedula') {
    if (!esAdmin) return fallo('Solo un administrador puede cambiar la cédula.', 403);
    const cedula = texto(p.cedula).replace(/\D/g, '') || null;
    if (cedula && !/^\d{5,12}$/.test(cedula)) return fallo('La cédula no es válida (solo números, 5 a 12 dígitos).');
    if (!cedula && otro.rol !== 'admin') return fallo('Solo un administrador puede quedar sin cédula.');
    const { error } = await web.from('perfiles').update({ cedula }).eq('id', id);
    if (error) return fallo(/duplicate|unique/i.test(error.message) ? 'Esa cédula ya está registrada en otra cuenta.' : 'No se pudo guardar la cédula.');
    return resp({ ok: true });
  }

  // 4b. Eliminar la cuenta (solo administrador; no se puede deshacer).
  //     Los turnos y despachos del llenadero se conservan; solo se borran la cuenta y su perfil.
  if (accion === 'eliminar') {
    if (!esAdmin && !esNomina) return fallo('Solo un administrador o el gerente de nómina puede eliminar cuentas. Puede bloquearla.', 403);
    if (!esAdmin && otro.rol !== 'empleado') return fallo('Solo un administrador puede eliminar gerentes o administradores.', 403);
    if (id === yo.id) return fallo('No puede eliminar su propia cuenta.');
    if (otro.rol === 'admin' && otro.activo) {
      const { count } = await web.from('perfiles').select('id', { count: 'exact', head: true }).eq('rol', 'admin').eq('activo', true);
      if ((count ?? 0) <= 1) return fallo('Debe quedar al menos un administrador activo.');
    }
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) return fallo('No se pudo eliminar la cuenta.');
    await web.from('perfiles').delete().eq('id', id); // por si acaso (normalmente se borra en cascada)
    return resp({ ok: true });
  }

  // 5. Cambiar puestos (y, solo el administrador, el nivel empleado ↔ gerente)
  if (accion === 'apps') {
    if (otro.rol === 'admin') return fallo('Los administradores entran a todos los puestos.');
    let apps = limpiarApps(p.apps);
    let rol = otro.rol;
    if (esAdmin && (p.rol === 'empleado' || p.rol === 'gerente')) rol = p.rol;
    const zonaTrabajo = (esAdmin || esNomina) && p.zona_trabajo !== undefined ? (texto(p.zona_trabajo) || null) : undefined;
    if (zonaTrabajo && !ZONAS_VALIDAS.includes(zonaTrabajo)) return fallo('Elija una zona de trabajo válida.');
    const nombreProyecto = zonaTrabajo === 'proyecto' ? texto(p.nombre_proyecto).slice(0, 120) : '';
    if (zonaTrabajo === 'proyecto' && !nombreProyecto) return fallo('Escriba el nombre del proyecto.');
    if (zonaTrabajo !== undefined) {
      // Un empleado trabaja en una sola zona: la zona manda (traslado). Un gerente maneja varios
      // puestos: se respetan los que marcó y la zona solo agrega el suyo si falta.
      if (rol === 'empleado') apps = apps.filter((a) => a !== 'llenadero' && a !== 'parqueadero' && a !== 'remisiones');
      if (zonaTrabajo && ZONA_APP[zonaTrabajo] && !apps.includes(ZONA_APP[zonaTrabajo]!)) apps.push(ZONA_APP[zonaTrabajo]!);
    }
    if (!esAdmin) {
      // El gerente cambia solo sus puestos; los demás del empleado se conservan
      const otros = (otro.apps || []).filter((a: string) => !misPuestos.includes(a));
      apps = [...new Set([...otros, ...apps.filter((a) => misPuestos.includes(a))])];
    }
    if (rol === 'gerente') apps = apps.filter((a) => a !== 'celador');
    if (rol === 'empleado') apps = apps.filter((a) => !SOLO_GERENTES.includes(a));
    if (rol === 'gerente' && !apps.length) return fallo('Un gerente debe tener al menos un puesto.');
    if (id === yo.id && rol !== otro.rol) return fallo('No puede cambiar su propio nivel.');
    const upd: Record<string, unknown> = { apps, rol };
    if (zonaTrabajo !== undefined) { upd.zona_trabajo = zonaTrabajo; upd.nombre_proyecto = nombreProyecto; }
    const { error } = await web.from('perfiles').update(upd).eq('id', id);
    return error ? fallo('No se pudieron guardar los puestos.') : resp({ ok: true });
  }

  return fallo('Acción desconocida.');
});
