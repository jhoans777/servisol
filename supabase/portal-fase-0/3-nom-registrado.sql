-- ============================================================
-- Servisol Group · Portal, fase 0 · 3 de 4 · Cerrar web.nom_registrado
-- Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos ni cambia la nómina.
--
-- Hoy cualquier cuenta que haya iniciado sesión puede preguntar si una cédula es de un empleado.
-- Con clientes entrando al mismo proyecto eso ya no debe quedar así.
--   * La regla que lee las fichas pasa a usar web.nom_ficha_visible, que responde "no" a quien no maneja Nómina.
--   * nom_registrado queda solo para uso interno: las funciones de nómina la siguen usando igual.
--   * Si algún día repite el 43, corra otra vez este al final.
-- ============================================================
do $$ begin
  if to_regprocedure('web.nom_registrado(text)') is null then raise exception 'Primero ejecute 43-nomina-solo-registrados.sql'; end if;
  -- Todas las que la usan deben correr con los permisos del dueño; si no, dejarían de funcionar
  if exists (select 1 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.prosrc ilike '%nom_registrado%' and not p.prosecdef) then
    raise exception 'Hay una función que necesita el permiso que se va a quitar. No se cambió nada: avise antes de seguir.';
  end if;
end $$;

create or replace function web.nom_ficha_visible(p_cedula text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(web.es_jefe('nomina'), false) and web.nom_registrado(p_cedula);
$$;
revoke all on function web.nom_ficha_visible(text) from public, anon, authenticated;
grant execute on function web.nom_ficha_visible(text) to authenticated;

drop policy if exists nom_empleados_leer on web.nom_empleados;
create policy nom_empleados_leer on web.nom_empleados for select to authenticated using (web.nom_ficha_visible(cedula));

revoke all on function web.nom_registrado(text) from public, anon, authenticated;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en las tres filas
select 'nadie la llama desde la página' as que, not has_function_privilege('authenticated', 'web.nom_registrado(text)', 'EXECUTE') and not has_function_privilege('anon', 'web.nom_registrado(text)', 'EXECUTE') as bien
union all select 'la regla de Nómina usa la nueva', exists (select 1 from pg_policies where schemaname = 'web' and tablename = 'nom_empleados' and policyname = 'nom_empleados_leer' and qual like '%nom_ficha_visible%')
union all select 'sin ser jefe de Nómina responde no', not web.nom_ficha_visible((select cedula from web.perfiles where cedula is not null and rol <> 'admin' limit 1));
