-- ============================================================
-- Servisol Group · Portal, fase 0 · 4 de 4 · Revisión de permisos de la base instalada
-- SOLO LEE: no cambia nada. Supabase > SQL Editor > New query > Run.
-- Todas las filas deben decir true. Si alguna dice false, la columna "cuales" muestra qué revisar.
-- ============================================================
with f as (
  select p.oid, p.oid::regprocedure::text nombre, p.prorettype = 'trigger'::regtype es_trigger, p.prosecdef, coalesce(p.proconfig::text, '') conf, p.prosrc
  from pg_proc p where p.pronamespace = 'web'::regnamespace
), t as (
  select c.oid, n.nspname || '.' || c.relname nombre, n.nspname, c.relkind, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'web') and c.relkind in ('r', 'p', 'v', 'm')
), malas as (
  select 1 o, 'public: nada se lee ni se escribe sin iniciar sesión' que, array(select nombre from t where nspname = 'public' and has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE') and (relkind <> 'r' or not relrowsecurity or exists (select 1 from pg_policies p where p.schemaname = 'public' and 'public.' || p.tablename = t.nombre))) l
  union all select 2, 'web: todas las tablas tienen su seguridad (RLS) encendida', array(select nombre from t where nspname = 'web' and relkind in ('r', 'p') and not relrowsecurity)
  union all select 3, 'web: sin iniciar sesión solo se lee la página pública', array(select nombre from t where nspname = 'web' and nombre not in ('web.servicios', 'web.ajustes') and has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE'))
  union all select 4, 'web: sin iniciar sesión solo se llaman las funciones previstas', array(select nombre from f where not es_trigger and has_function_privilege('anon', oid, 'EXECUTE')
      and nombre not in ('web.es_admin()', 'web.correo_de_cedula_admin(text)', 'web.nom_ver_certificado(uuid,text)', 'web.web_sumar_visita()'))
  union all select 5, 'web: las funciones con permisos del dueño tienen fija la ruta', array(select nombre from f where prosecdef and conf not like '%search_path%')
  union all select 6, 'web: ninguna regla deja pasar a todos, salvo el contacto de la página', array(select tablename || ' · ' || policyname from pg_policies where schemaname = 'web' and tablename not in ('ajustes', 'servicios') and (qual = 'true' or with_check = 'true'))
  union all select 7, 'fotos y comprobantes: solo es público el almacén de la página', array(select id from storage.buckets where public and id <> 'web')
  union all select 8, 'nom_registrado ya no se puede llamar desde la página', array(select nombre from f where nombre = 'web.nom_registrado(text)' and has_function_privilege('authenticated', oid, 'EXECUTE'))
  union all select 9, 'nadie tiene cuenta sin perfil (de empleado o de cliente)', array(select 'cuenta ' || left(u.id::text, 8) from auth.users u
      where not exists (select 1 from web.perfiles p where p.id = u.id) and (to_regclass('web.portal_usuarios') is null
        or not (xpath('/row/n/text()', query_to_xml(format('select count(*) n from web.portal_usuarios where id = %L', u.id), false, true, '')))[1]::text::int > 0))
)
select que, cardinality(l) = 0 as bien, array_to_string(l[1:15], ', ') as cuales from malas order by o;
