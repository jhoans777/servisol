-- Servisol Group · Parqueadero: armar y borrar el horario por quincena.
-- Va después del 73. Se puede repetir; no cambia lo que ya está en el horario.
--   * La asignación automática guarda todos los turnos y descansos de una vez: quedan todos o no queda ninguno.
--   * No toca vacaciones, permisos, incapacidades, turnos que ya empezaron ni quincenas pagadas.
do $$ begin
  if to_regprocedure('web.parq_fijos_llenar(uuid,date,date)') is null then raise exception 'Primero ejecute 73-parqueadero-turno-fijo.sql'; end if;
end $$;

-- p_items: [{ persona, dia, tipo ('turno' o 'libre'), horario, como, puesto }]. Devuelve las semanas que cambiaron
create or replace function web.parq_agendar_varios(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x record; ahora timestamp := now() at time zone 'America/Bogota'; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 1000 then raise exception 'HORARIO_CAMBIO'; end if;
  perform pg_advisory_xact_lock(hashtext('parq_agendar_varios'));
  select jsonb_agg(to_jsonb(a)) into antes from web.parq_agenda a
    join jsonb_to_recordset(p_items) as i(persona uuid, dia date) on i.persona = a.persona and i.dia = a.dia;
  for x in select * from jsonb_to_recordset(p_items) as i(persona uuid, dia date, tipo text, horario uuid, como text, puesto text) loop
    if x.dia is null or x.tipo is null or x.tipo not in ('turno', 'libre') then raise exception 'HORARIO_CAMBIO'; end if;
    -- Lo que cambió mientras se revisaba la propuesta
    if x.dia < web.parq_hoy() or exists (select 1 from web.parq_agenda a where a.persona = x.persona and a.dia = x.dia
      and (a.tipo not in ('turno', 'libre') or a.orden = 2 or (a.tipo = 'turno' and a.dia + a.inicia <= ahora))) then raise exception 'HORARIO_CAMBIO'; end if;
    perform web.parq_agendar(x.persona, x.dia, x.tipo, case when x.tipo = 'turno' then x.horario end, x.como, '', false,
      case when x.tipo = 'turno' and x.como = 'celador' then x.puesto end);
  end loop;
  if antes is not null then perform web.parq_anotar('asignar horario', '', '', antes, p_items); end if;
  return (select jsonb_agg(web.parq_semana(s.l) order by s.l)
    from (select distinct date_trunc('week', i.dia::timestamp)::date as l from jsonb_to_recordset(p_items) as i(dia date)) s);
end $$;

-- Borra turnos y descansos de esos días y vuelve a poner los turnos fijos
create or replace function web.parq_borrar_dias(p_desde date, p_hasta date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 31 then raise exception 'HORARIO_CAMBIO'; end if;
  with d as (
    delete from web.parq_agenda where dia between p_desde and p_hasta and dia >= web.parq_hoy() and tipo in ('turno', 'libre')
      and not web.parq_dia_pagado(persona, dia)
      and (tipo = 'libre' or dia + inicia > now() at time zone 'America/Bogota')
    returning *
  ) select jsonb_agg(to_jsonb(d)) into antes from d;
  update web.parq_agenda a set orden = 1 where a.orden = 2 and a.dia between p_desde and p_hasta
    and not exists (select 1 from web.parq_agenda b where b.persona = a.persona and b.dia = a.dia and b.orden = 1);
  if antes is not null then perform web.parq_anotar('borrar horario', p_desde::text, '', antes, null); end if;
  perform web.parq_fijos_llenar(null, p_desde, p_hasta);
  return (select jsonb_agg(web.parq_semana(s.l) order by s.l)
    from (select distinct date_trunc('week', d)::date as l from generate_series(p_desde::timestamp, p_hasta::timestamp, interval '1 day') d) s);
end $$;

revoke all on function web.parq_agendar_varios(jsonb), web.parq_borrar_dias(date, date) from public, anon, authenticated;
grant execute on function web.parq_agendar_varios(jsonb), web.parq_borrar_dias(date, date) to authenticated;
notify pgrst, 'reload schema';

-- Comprobación: todas las filas deben decir true
select 'la página puede usarlo' as que, has_function_privilege('authenticated', 'web.parq_agendar_varios(jsonb)', 'EXECUTE')
  and has_function_privilege('authenticated', 'web.parq_borrar_dias(date, date)', 'EXECUTE') as bien
union all select 'el público no entra', not has_function_privilege('anon', 'web.parq_agendar_varios(jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'web.parq_borrar_dias(date, date)', 'EXECUTE');
