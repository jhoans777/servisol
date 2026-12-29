-- ============================================================
-- Servisol Group · 95 · Llenadero: el gerente abre turno, consigna y hace cierre como un empleado
-- Ejecutar DESPUÉS del 94, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos ni cambia ventas, consignaciones o cierres. Córralo ANTES de publicar la página.
-- Si vuelve a ejecutar el 71 o el 84, ejecute también este al final.
--   1 · El gerente del llenadero abre su turno: lo que cobra en efectivo entra a su caja, lo consigna y hace el cierre.
--   2 · Su turno también termina a medianoche, como el de los demás.
-- El administrador sigue sin turno. El Parqueadero no cambia. El gerente conserva reportes, créditos, precios y clientes.
-- ============================================================
begin;

do $$
declare d text;
begin
  if to_regprocedure('web.llen_cierre_dia(date)') is null then raise exception 'Primero instale el archivo 94'; end if;
  d := pg_get_functiondef('web.llen_abrir_turno(text, bigint)'::regprocedure);
  execute replace(d, 'web.es_jefe(''llenadero'')', 'web.es_admin()');
  d := pg_get_functiondef('web.llen_revisar_turno(text, timestamptz, date, boolean)'::regprocedure);
  execute replace(d, 'p_creado >= t.vence_en and not adm then', 'p_creado >= t.vence_en and (not adm or t.abierto_por = auth.uid()) then');
  -- Si algún cambio no quedó puesto, se deshace todo
  if (select prosrc not like '%if web.es_admin() then raise exception ''ADMIN_NO_ABRE''%' from pg_proc where oid = 'web.llen_abrir_turno(text, bigint)'::regprocedure)
    or (select prosrc not like '%(not adm or t.abierto_por = auth.uid())%' from pg_proc where oid = 'web.llen_revisar_turno(text, timestamptz, date, boolean)'::regprocedure)
  then raise exception 'El 95 no se instaló: alguna función no es la esperada. No quedó ningún cambio.'; end if;
end $$;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el gerente abre turno en el llenadero' as que, prosrc not like '%es_jefe%' and prosrc like '%es_admin()%' as bien from pg_proc where oid = 'web.llen_abrir_turno(text, bigint)'::regprocedure
union all select 'su turno termina a medianoche', prosrc like '%(not adm or t.abierto_por = auth.uid())%' from pg_proc where oid = 'web.llen_revisar_turno(text, timestamptz, date, boolean)'::regprocedure
union all select 'el público no entra', not has_function_privilege('anon', 'web.llen_abrir_turno(text, bigint)', 'EXECUTE');
