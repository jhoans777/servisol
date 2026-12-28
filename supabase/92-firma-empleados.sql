-- Servisol Group · 92 · Los empleados del Llenadero también registran su firma
-- Va después del 54. Se puede repetir; no borra ni cambia las firmas que ya están.
-- Cada quien guarda y usa solo la suya. Los empleados de otros puestos siguen sin firma.
begin;

create or replace function web.puede_firmar()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.perfiles p where p.id = (select auth.uid()) and p.activo
    and (p.rol in ('admin', 'gerente') or (p.rol = 'empleado' and 'llenadero' = any (coalesce(p.apps, '{}'::text[])))));
$$;

create or replace function web.mi_firma()
returns text language sql stable security definer set search_path = '' as $$
  select f.trazos from web.firmas f where f.usuario = (select auth.uid()) and web.puede_firmar();
$$;

create or replace function web.guardar_mi_firma(p_trazos text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not web.puede_firmar() then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p_trazos, '') = '' then
    delete from web.firmas where usuario = auth.uid();
    return;
  end if;
  insert into web.firmas (usuario, trazos) values (auth.uid(), p_trazos)
  on conflict (usuario) do update set trazos = excluded.trazos, actualizado_en = now();
exception when check_violation then raise exception 'FIRMA_NO_VALIDA';
end $$;

revoke all on function web.puede_firmar(), web.mi_firma(), web.guardar_mi_firma(text) from public, anon, authenticated;
grant execute on function web.mi_firma(), web.guardar_mi_firma(text) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'cada quien guarda su firma' as que, has_function_privilege('authenticated', 'web.guardar_mi_firma(text)', 'EXECUTE') and has_function_privilege('authenticated', 'web.mi_firma()', 'EXECUTE') as bien
union all select 'nadie lee las firmas de otros', not has_table_privilege('authenticated', 'web.firmas', 'SELECT') and not has_table_privilege('authenticated', 'web.firmas', 'INSERT')
union all select 'el público no entra', not has_function_privilege('anon', 'web.guardar_mi_firma(text)', 'EXECUTE') and not has_function_privilege('anon', 'web.mi_firma()', 'EXECUTE');
