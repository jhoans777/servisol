-- Servisol Group · 104 · Todo el personal con usuario activo registra su firma (antes: gerentes, administradores y empleados del Llenadero)
-- Va después del 92. Se puede repetir; no borra ni cambia las firmas que ya están.
-- Cada quien guarda y usa solo la suya. Los clientes del portal no están en web.perfiles: siguen sin firma.
begin;

create or replace function web.puede_firmar()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.perfiles p where p.id = (select auth.uid()) and p.activo and p.rol in ('admin', 'gerente', 'empleado'));
$$;
revoke all on function web.puede_firmar() from public, anon, authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'todo el personal activo puede firmar' as que, pg_get_functiondef('web.puede_firmar()'::regprocedure) not like '%llenadero%' as bien
union all select 'cada quien guarda su firma', has_function_privilege('authenticated', 'web.guardar_mi_firma(text)', 'EXECUTE') and has_function_privilege('authenticated', 'web.mi_firma()', 'EXECUTE')
union all select 'nadie lee las firmas de otros', not has_table_privilege('authenticated', 'web.firmas', 'SELECT') and not has_table_privilege('authenticated', 'web.firmas', 'INSERT')
union all select 'el público no entra', not has_function_privilege('anon', 'web.guardar_mi_firma(text)', 'EXECUTE') and not has_function_privilege('anon', 'web.mi_firma()', 'EXECUTE');
