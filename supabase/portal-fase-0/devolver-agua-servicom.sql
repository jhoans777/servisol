-- ============================================================
-- Servisol Group · Portal, fase 0 · SOLO si hay que devolver el cierre de la tabla vieja
-- Vuelve a poner las reglas y permisos que tenía public.agua_servicom antes de cerrarla.
-- OJO: vuelve a quedar abierta en internet. Úselo solo si la app vieja hace falta con urgencia.
-- Los datos no se tocan: la tabla nunca se borró.
-- ============================================================
do $$
declare c respaldo.agua_servicom_copias; r jsonb;
begin
  -- La copia más nueva que guardó reglas: una hecha con la tabla ya cerrada no las tiene
  select * into c from respaldo.agua_servicom_copias where permisos <> '[]'::jsonb order by n desc limit 1;
  if not found then raise exception 'No hay un respaldo con las reglas de antes.'; end if;
  for r in select * from jsonb_array_elements(c.permisos) loop
    execute format('grant %s on public.agua_servicom to %s', r ->> 'permiso', case when r ->> 'a' = 'PUBLIC' then 'public' else quote_ident(r ->> 'a') end);
  end loop;
  for r in select * from jsonb_array_elements(c.reglas) loop
    execute format('drop policy if exists %I on public.agua_servicom', r ->> 'nombre');
    execute format('create policy %I on public.agua_servicom as %s for %s to %s %s %s', r ->> 'nombre', r ->> 'permisiva', r ->> 'accion',
      (select string_agg(case when x = 'public' then 'public' else quote_ident(x) end, ', ') from jsonb_array_elements_text(r -> 'para') x),
      case when r ->> 'usa' is not null then 'using (' || (r ->> 'usa') || ')' else '' end, case when r ->> 'revisa' is not null then 'with check (' || (r ->> 'revisa') || ')' else '' end);
  end loop;
  if not c.rls then alter table public.agua_servicom disable row level security; end if;
end $$;
notify pgrst, 'reload schema';
select policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename = 'agua_servicom';
