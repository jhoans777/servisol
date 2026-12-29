-- ============================================================
-- Servisol Group · 98 · Entregas: el kilometraje se pone en cada servicio
-- Ejecutar DESPUÉS del 97, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * Al salir, el km del carro ya viene puesto. Si el conductor lo cambia, escribe la razón y aquí queda guardada.
--   * El gerente la ve en la salida, en las alertas de kilómetros y en la auditoría.
--   * Si vuelve a correr el 17, 77 o 96, corra otra vez este al final.
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_salir(uuid, text, text, int, timestamptz, boolean)') is null and to_regprocedure('web.rem_salir(uuid, text, text, int, timestamptz, boolean, text)') is null then
    raise exception 'Primero ejecute 96-remisiones-solo-asignadas.sql'; end if;
end $$;

alter table web.rem_salidas add column if not exists km_motivo text not null default '' check (length(km_motivo) <= 200);

-- La misma función con un dato más. La página anterior sigue funcionando: el dato es opcional.
drop function if exists web.rem_salir(uuid, text, text, int, timestamptz, boolean);
create or replace function web.rem_salir(p_id uuid, p_placa text, p_servicio text, p_km int, p_hora timestamptz default null, p_sin_senal boolean default false, p_motivo text default null)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; v web.rem_vehiculos; v_tarde boolean := coalesce(p_sin_senal, false); v_mot text := ''; v_nota text := ''; v_choca boolean := false; v_razon text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Si el celular repite el mismo envío, se devuelve lo que ya quedó guardado
  select * into s from web.rem_salidas where id = p_id;
  if found then
    if s.conductor = auth.uid() then return s; end if;
    raise exception 'REPETIDO';
  end if;
  if coalesce(p_placa, '') !~ '^[A-Z0-9]{3,9}$' then raise exception 'SIN_VEHICULO'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  perform pg_advisory_xact_lock(hashtext('rem_salir')); -- de a uno: el choque se decide con la lista al día
  select * into v from web.rem_vehiculos where placa = p_placa;
  if v.placa is null or not v.activo or v.en_mantenimiento then
    if not v_tarde then
      if v.placa is not null and v.activo then raise exception 'CARRO_EN_TALLER'; end if;
      raise exception 'SIN_VEHICULO';
    end if;
    v_mot := 'vehiculo_no_disponible'; v_nota := 'Salió sin señal con un vehículo ' || case when v.en_mantenimiento then 'que estaba en mantenimiento' else 'que no estaba activo' end;
  end if;
  -- El conductor solo sale con el carro que el gerente le puso en una entrega de hoy o atrasada
  if not web.es_jefe('remisiones') and not exists (select 1 from web.rem_asignaciones where conductor = auth.uid() and placa = p_placa and estado in ('pendiente', 'en_curso')
    and fecha <= (web.rem_hora(p_hora) at time zone 'America/Bogota')::date) then
    if not v_tarde then raise exception 'CARRO_NO_ASIGNADO'; end if;
    v_mot := 'carro_no_asignado'; v_nota := 'Salió sin señal con un carro que ya no tenía asignado';
  end if;
  if exists (select 1 from web.rem_salidas where conductor = auth.uid() and estado = 'abierta' and not conflicto) then
    if not v_tarde then raise exception 'YA_TIENE_SALIDA'; end if;
    v_choca := true; v_mot := 'conductor_con_otra_salida'; v_nota := 'Salió sin señal y ya tenía otra salida abierta';
  end if;
  if exists (select 1 from web.rem_salidas where placa = p_placa and estado = 'abierta' and not conflicto and conductor <> auth.uid()) then
    if not v_tarde then raise exception 'CARRO_OCUPADO'; end if;
    v_choca := true; v_mot := 'conflicto_vehiculo'; v_nota := 'Salió sin señal y otra persona tenía ese vehículo abierto'; -- sin nombre: el conductor puede leer su salida
  end if;
  insert into web.rem_salidas (id, conductor, conductor_nombre, placa, servicio, km_sugerido, km_inicial, km_motivo, salio_en, sin_senal, conflicto, revision_jefe, motivo_revision, revision_nota)
  values (p_id, auth.uid(), web.rem_yo(), p_placa, left(trim(coalesce(p_servicio, '')), 80), v.km, p_km, case when p_km is distinct from v.km then v_razon else '' end, web.rem_hora(p_hora), v_tarde, v_choca, v_mot <> '', v_mot, left(v_nota, 300))
  returning * into s;
  if v_mot <> '' then perform web.rem_anotar('salida por revisar', p_id::text, v_nota, null, to_jsonb(s)); end if;
  if s.km_motivo <> '' then perform web.rem_anotar('cambiar km al salir', p_id::text, s.km_motivo, jsonb_build_object('km', v.km), jsonb_build_object('km', p_km)); end if;
  return s;
end;
$$;
revoke all on function web.rem_salir(uuid, text, text, int, timestamptz, boolean, text) from public, anon;
grant execute on function web.rem_salir(uuid, text, text, int, timestamptz, boolean, text) to authenticated;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'la razón del cambio de km se guarda', (select count(*) = 1 and bool_and(prosrc like '%km_motivo%' and prosrc like '%CARRO_NO_ASIGNADO%') from pg_proc where pronamespace = 'web'::regnamespace and proname = 'rem_salir')
union all select 'el conductor puede salir', has_function_privilege('authenticated', 'web.rem_salir(uuid, text, text, int, timestamptz, boolean, text)', 'EXECUTE');
