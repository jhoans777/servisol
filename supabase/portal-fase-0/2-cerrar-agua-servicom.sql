-- ============================================================
-- Servisol Group · Portal, fase 0 · 2 de 4 · Cerrar la tabla vieja del llenadero
-- Ejecutar DESPUÉS del 1. Supabase > SQL Editor > New query > Run. Se puede repetir.
--
--   * No borra la tabla ni sus datos: solo quita el acceso desde internet, con sesión o sin ella.
--   * La app VIEJA del llenadero deja de funcionar. La nueva (llenadero.html) no la usa.
--   * Se detiene si no hay respaldo, o si la tabla cambió después del respaldo: eso quiere decir
--     que alguien todavía trabaja en la app vieja.
--   * Para devolverse: devolver-agua-servicom.sql
-- ============================================================
do $$
declare v_huella text; r record;
begin
  if to_regclass('respaldo.agua_servicom_copias') is null then raise exception 'Primero ejecute 1-respaldo-agua-servicom.sql'; end if;
  lock table public.agua_servicom in access exclusive mode; -- que nadie escriba entre la revisión y el cierre
  select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]')::text) into v_huella from public.agua_servicom t;
  if v_huella is distinct from (select huella from respaldo.agua_servicom_copias order by n desc limit 1) then
    raise exception 'La tabla cambió después del respaldo: alguien usa todavía la app vieja. Averigüe quién, repita el 1 y vuelva a correr este.';
  end if;
  alter table public.agua_servicom enable row level security;
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'agua_servicom' loop
    execute format('drop policy %I on public.agua_servicom', r.policyname);
  end loop;
  revoke all on public.agua_servicom from public, anon, authenticated;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'agua_servicom') then
    alter publication supabase_realtime drop table public.agua_servicom;
  end if;
end $$;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en las cuatro filas
select 'sin iniciar sesión no se lee ni se escribe' as que, not has_table_privilege('anon', 'public.agua_servicom', 'SELECT, INSERT, UPDATE, DELETE') as bien
union all select 'con sesión tampoco', not has_table_privilege('authenticated', 'public.agua_servicom', 'SELECT, INSERT, UPDATE, DELETE')
union all select 'no quedaron reglas abiertas', not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'agua_servicom')
union all select 'los datos siguen ahí', (select count(*) from public.agua_servicom) = (select jsonb_array_length(filas) from respaldo.agua_servicom_copias order by n desc limit 1);
