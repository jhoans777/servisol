-- ============================================================
-- Servisol Group · Portal, fase 0 · 1 de 4 · Respaldo de la tabla vieja del llenadero
-- En Supabase > SQL Editor > New query > Run. No cambia ni borra nada de la tabla. Se puede repetir.
--
--   * Copia public.agua_servicom completa a un esquema aparte (respaldo) que la página no puede leer.
--   * Guarda también sus reglas y permisos de hoy, para poder devolverse (devolver-agua-servicom.sql).
--   * Si la tabla cambió desde el respaldo anterior, agrega otra copia; nunca pisa la que ya había.
-- ============================================================
create schema if not exists respaldo;
revoke all on schema respaldo from public, anon, authenticated;

create table if not exists respaldo.agua_servicom_copias (
  n bigint generated always as identity primary key,
  hecha_en timestamptz not null default now(),
  huella text not null,          -- para saber si la tabla cambió después
  filas jsonb not null,
  reglas jsonb not null,
  permisos jsonb not null,
  rls boolean not null
);
revoke all on respaldo.agua_servicom_copias from public, anon, authenticated;

do $$
declare v_filas jsonb; v_huella text;
begin
  if to_regclass('public.agua_servicom') is null then raise exception 'La tabla public.agua_servicom no existe: no hay nada que respaldar.'; end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]') into v_filas from public.agua_servicom t;
  v_huella := md5(v_filas::text);
  if v_huella = (select huella from respaldo.agua_servicom_copias order by n desc limit 1) then raise notice 'Ya había un respaldo igual.'; return; end if;
  insert into respaldo.agua_servicom_copias (huella, filas, reglas, permisos, rls) values (v_huella, v_filas,
    (select coalesce(jsonb_agg(jsonb_build_object('nombre', policyname, 'permisiva', permissive, 'para', to_jsonb(roles::text[]), 'accion', cmd, 'usa', qual, 'revisa', with_check)), '[]')
       from pg_policies where schemaname = 'public' and tablename = 'agua_servicom'),
    (select coalesce(jsonb_agg(jsonb_build_object('a', grantee, 'permiso', privilege_type)), '[]')
       from information_schema.role_table_grants where table_schema = 'public' and table_name = 'agua_servicom' and grantee in ('anon', 'authenticated', 'PUBLIC')),
    (select relrowsecurity from pg_class where oid = 'public.agua_servicom'::regclass));
end $$;

-- Revisión: debe mostrar true en las tres filas
select 'el respaldo es igual a la tabla' as que,
  (select huella from respaldo.agua_servicom_copias order by n desc limit 1) = (select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]')::text) from public.agua_servicom t) as bien
union all select 'la página no puede leer el respaldo', not has_schema_privilege('anon', 'respaldo', 'USAGE') and not has_schema_privilege('authenticated', 'respaldo', 'USAGE')
union all select 'quedaron guardadas las reglas', (select jsonb_array_length(reglas) = (select count(*) from pg_policies where schemaname = 'public' and tablename = 'agua_servicom') or n > 1 from respaldo.agua_servicom_copias order by n desc limit 1);
