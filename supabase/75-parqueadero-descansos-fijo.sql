-- Servisol Group · Parqueadero: el turno fijo dice cuántos días descansa en la quincena y qué días puede descansar.
-- Va después del 74. Se puede repetir; los turnos fijos que ya existen siguen igual hasta que se cambien.
begin;
do $$ begin
  if to_regprocedure('web.parq_agendar_varios(jsonb)') is null then raise exception 'Primero ejecute 74-parqueadero-quincena.sql'; end if;
end $$;

-- cuantos: descansos por quincena, escogidos entre los días de "descansos". null = todos esos días. 0 = no descansa
alter table web.parq_fijos add column if not exists cuantos smallint;
alter table web.parq_fijos drop constraint if exists parq_fijos_cuantos;
alter table web.parq_fijos add constraint parq_fijos_cuantos check (cuantos between 0 and 8);

-- ¿Ese día descansa? Reparte los descansos parejo en la quincena. La misma cuenta está en js/parqueadero/reparto.js (fijoDescansa)
create or replace function web.parq_fijo_descansa(p_descansos smallint[], p_cuantos int, p_dia date) returns boolean
language sql immutable set search_path = '' as $$
  select case when p_cuantos = 0 or not extract(isodow from p_dia)::smallint = any (p_descansos) then false
    when p_cuantos is null then true
    else (with q as (
        select case when extract(day from p_dia) <= 15 then date_trunc('month', p_dia::timestamp)::date else date_trunc('month', p_dia::timestamp)::date + 15 end as ini,
          case when extract(day from p_dia) <= 15 then date_trunc('month', p_dia::timestamp)::date + 14 else (date_trunc('month', p_dia::timestamp) + interval '1 month')::date - 1 end as fin
      ), c as (
        select d::date as dia, (row_number() over (order by d) - 1)::int as i, count(*) over ()::int as m
        from q, generate_series(q.ini::timestamp, q.fin::timestamp, interval '1 day') d where extract(isodow from d)::smallint = any (p_descansos)
      )
      select exists (select 1 from c, generate_series(0, least(p_cuantos, c.m) - 1) k where c.dia = p_dia and c.i = ((2 * k + 1) * c.m) / (2 * least(p_cuantos, c.m))))
    end;
$$;

create or replace function web.parq_fijos_llenar(p_persona uuid, p_desde date, p_hasta date) returns void
language sql security definer set search_path = '' as $$
  insert into web.parq_agenda (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, puesto, actualizado_por)
  select p.id, p.nombre, x.dia, f.como, case when x.libre then 'libre' else 'turno' end,
    case when not x.libre then h.id end, case when x.libre then '' else h.nombre end, case when not x.libre then h.inicia end,
    case when not x.libre then h.termina end, case when not x.libre then f.puesto end, f.actualizado_por
  from web.parq_fijos f
  join web.perfiles p on p.id = f.persona and p.activo and p.rol = 'empleado'
    and case f.como when 'celador' then 'celador' else 'parqueadero' end = any (p.apps)
  join web.parq_horarios h on h.id = f.horario_id and h.activo
  cross join lateral (select d::date as dia, web.parq_fijo_descansa(f.descansos, f.cuantos, d::date) as libre
    from generate_series(greatest(p_desde, f.desde, web.parq_hoy())::timestamp, p_hasta::timestamp, interval '1 day') d) x
  where (p_persona is null or f.persona = p_persona)
    and (x.libre or x.dia + h.inicia > now() at time zone 'America/Bogota')
    and not exists (select 1 from web.parq_agenda a where a.persona = f.persona and a.dia = x.dia)
    and not web.parq_dia_pagado(f.persona, x.dia)
  on conflict (persona, dia, orden) do nothing;
$$;

create or replace function web.parq_fijos_lista() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('persona', f.persona, 'horario_id', f.horario_id, 'como', f.como, 'puesto', f.puesto,
      'descansos', f.descansos, 'cuantos', f.cuantos, 'desde', f.desde)), '[]'::jsonb)
    from web.parq_fijos f join web.parq_horarios h on h.id = f.horario_id and h.activo);
end $$;

-- p_horario null = quitarle el turno fijo desde ese día. p_cuantos null = descansa todos los días marcados
drop function if exists web.parq_fijo_guardar(uuid, uuid, text, text, int[], date);
create or replace function web.parq_fijo_guardar(p_persona uuid, p_horario uuid, p_como text, p_puesto text, p_descansos int[], p_desde date, p_cuantos int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  hoy date := web.parq_hoy(); v_hasta date := web.parq_hoy() + 55; v_desde date := greatest(p_desde, web.parq_hoy());
  ahora timestamp := now() at time zone 'America/Bogota';
  antes web.parq_fijos; v_des smallint[]; quitado jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if v_desde is null or v_desde > v_hasta then raise exception 'FECHA_FIJO'; end if;
  select * into antes from web.parq_fijos where persona = p_persona for update;

  if p_horario is null then
    if antes.persona is null then return web.parq_fijos_lista(); end if;
    delete from web.parq_fijos where persona = p_persona;
    -- Solo lo que puso el turno fijo: lo que se cambió a mano se queda
    with d as (delete from web.parq_agenda a where a.persona = p_persona and a.dia between v_desde and antes.hasta and a.orden = 1
        and a.nota = '' and not a.falto and not web.parq_dia_pagado(a.persona, a.dia)
        and not exists (select 1 from web.parq_agenda b where b.persona = a.persona and b.dia = a.dia and b.orden = 2)
        and ((a.tipo = 'turno' and a.horario_id = antes.horario_id and a.como = antes.como and a.puesto is not distinct from antes.puesto and a.dia + a.inicia > ahora)
          or (a.tipo = 'libre' and web.parq_fijo_descansa(antes.descansos, antes.cuantos, a.dia)))
      returning a.*) select jsonb_agg(to_jsonb(d)) into quitado from d;
    perform web.parq_anotar('quitar turno fijo', p_persona::text, '', to_jsonb(antes) || jsonb_build_object('agenda', quitado), null);
    return web.parq_fijos_lista();
  end if;

  if p_cuantos is not null and p_cuantos not between 0 and 8 then raise exception 'FALTA_DIA_DESCANSO'; end if;
  select array_agg(distinct x::smallint) into v_des from unnest(p_descansos) x where x between 1 and 7;
  if p_cuantos = 0 then v_des := coalesce(v_des, array[7]::smallint[]); end if;
  -- Si se dice cuántos, puede escoger entre los 7 días; si no, tiene que quedarle alguno para trabajar
  if coalesce(cardinality(v_des), 0) not between 1 and (case when p_cuantos is null then 6 else 7 end) then raise exception 'FALTA_DIA_DESCANSO'; end if;
  if not exists (select 1 from web.perfiles where id = p_persona and activo and rol = 'empleado'
    and case p_como when 'celador' then 'celador' when 'empleado' then 'parqueadero' end = any (apps)) then raise exception 'PERSONA_NO_VALIDA'; end if;
  if not exists (select 1 from web.parq_horarios where id = p_horario and activo) then raise exception 'FALTA_HORARIO'; end if;
  if p_como = 'celador' and coalesce(p_puesto, '') not in ('parqueadero', 'bomba') then raise exception 'PUESTO_NO_VALIDO'; end if;

  insert into web.parq_fijos (persona, horario_id, como, puesto, descansos, cuantos, desde, hasta, actualizado_por)
  values (p_persona, p_horario, p_como, case when p_como = 'celador' then p_puesto end, v_des, p_cuantos, v_desde, v_hasta, auth.uid())
  on conflict (persona) do update set horario_id = excluded.horario_id, como = excluded.como, puesto = excluded.puesto, descansos = excluded.descansos,
    cuantos = excluded.cuantos, desde = excluded.desde, hasta = excluded.hasta, actualizado_por = excluded.actualizado_por, actualizado_en = now();
  -- Reemplaza sus turnos y descansos, menos los días en que ya empezó un turno
  with d as (delete from web.parq_agenda a where a.persona = p_persona and a.dia between v_desde and v_hasta and a.tipo in ('turno', 'libre')
      and not web.parq_dia_pagado(a.persona, a.dia)
      and not exists (select 1 from web.parq_agenda b where b.persona = a.persona and b.dia = a.dia and b.tipo = 'turno' and b.dia + b.inicia <= ahora)
    returning a.*) select jsonb_agg(to_jsonb(d)) into quitado from d;
  perform web.parq_fijos_llenar(p_persona, v_desde, v_hasta);
  perform web.parq_anotar('turno fijo', p_persona::text, '', jsonb_build_object('fijo', to_jsonb(antes), 'agenda', quitado),
    (select to_jsonb(f) from web.parq_fijos f where f.persona = p_persona));
  return web.parq_fijos_lista();
end $$;

-- El límite de días marcados: 7 solo si se dice cuántos descansa
do $$ declare c text; begin
  for c in select conname from pg_catalog.pg_constraint where conrelid = 'web.parq_fijos'::regclass and contype = 'c' and pg_catalog.pg_get_constraintdef(oid) like '%cardinality(descansos)%' loop
    execute format('alter table web.parq_fijos drop constraint %I', c);
  end loop;
end $$;
alter table web.parq_fijos add constraint parq_fijos_dias check (cardinality(descansos) between 1 and 7 and (cuantos is not null or cardinality(descansos) < 7)
  and descansos <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]);

revoke all on function web.parq_fijo_descansa(smallint[], int, date), web.parq_fijos_llenar(uuid, date, date), web.parq_fijos_lista(),
  web.parq_fijo_guardar(uuid, uuid, text, text, int[], date, int) from public, anon, authenticated;
grant execute on function web.parq_fijos_lista(), web.parq_fijo_guardar(uuid, uuid, text, text, int[], date, int) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Comprobación: todas las filas deben decir true
select 'la página puede usarlo' as que, has_function_privilege('authenticated', 'web.parq_fijo_guardar(uuid, uuid, text, text, int[], date, int)', 'EXECUTE')
  and not has_function_privilege('anon', 'web.parq_fijo_guardar(uuid, uuid, text, text, int[], date, int)', 'EXECUTE') as bien
union all select 'nadie lo corre por fuera', not has_function_privilege('authenticated', 'web.parq_fijos_llenar(uuid, date, date)', 'EXECUTE')
union all select 'reparte los descansos', (select count(*) = 2 from generate_series('2027-01-01'::timestamp, '2027-01-15'::timestamp, interval '1 day') d
  where web.parq_fijo_descansa(array[6, 7]::smallint[], 2, d::date));
