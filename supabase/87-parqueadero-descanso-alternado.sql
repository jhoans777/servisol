-- Servisol Group · Parqueadero: quien tiene turno fijo descansa un solo día por semana: un fin de semana el sábado y el siguiente el domingo.
-- Va después del 86. Se puede repetir. No cambia ni borra nada de lo que ya está en el horario:
--   * los días nuevos que el reloj agrega cada noche ya salen con el descanso alternado;
--   * para cambiar los días ya puestos se abre Turno fijo en la página y se guarda otra vez.
begin;
do $$ begin
  if to_regprocedure('web.parq_fijo_descansa(smallint[], int, date)') is null then raise exception 'Primero ejecute 75-parqueadero-descansos-fijo.sql'; end if;
end $$;

-- alterna: se guardó con esta regla (descansos = {6} o {7}: qué día descansa en la semana de "desde"). false = sus días ya puestos son de la regla de antes
alter table web.parq_fijos add column if not exists alterna boolean not null default false;

-- ¿Ese día descansa? La misma cuenta está en js/parqueadero/reparto.js (fijoDescansa). La del 75 (con un número en el medio) se queda para poder quitar los descansos de antes
create or replace function web.parq_fijo_descansa(p_descansos smallint[], p_desde date, p_dia date) returns boolean
language sql immutable set search_path = '' as $$
  select extract(isodow from p_dia)::int >= 6 and extract(isodow from p_dia)::int = case
    when ((date_trunc('week', p_dia::timestamp)::date - date_trunc('week', p_desde::timestamp)::date) / 7) % 2 = 0 then x.primero else 13 - x.primero end
  from (select case when 7 = any (p_descansos) and not 6 = any (p_descansos) then 7 else 6 end as primero) x;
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
  cross join lateral (select d::date as dia, web.parq_fijo_descansa(f.descansos, f.desde, d::date) as libre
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
      'descansos', f.descansos, 'alterna', f.alterna, 'desde', f.desde)), '[]'::jsonb)
    from web.parq_fijos f join web.parq_horarios h on h.id = f.horario_id and h.activo);
end $$;

-- p_horario null = quitarle el turno fijo desde ese día. p_primero: 6 = el fin de semana de esa primera semana descansa sábado; 7 = domingo; de ahí alterna
drop function if exists web.parq_fijo_guardar(uuid, uuid, text, text, int[], date, int);
create or replace function web.parq_fijo_guardar(p_persona uuid, p_horario uuid, p_como text, p_puesto text, p_desde date, p_primero int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hasta date := web.parq_hoy() + 55; v_desde date := greatest(p_desde, web.parq_hoy());
  ahora timestamp := now() at time zone 'America/Bogota';
  antes web.parq_fijos; quitado jsonb;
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
          or (a.tipo = 'libre' and (web.parq_fijo_descansa(antes.descansos, antes.desde, a.dia)
            or (not antes.alterna and web.parq_fijo_descansa(antes.descansos, antes.cuantos::int, a.dia)))))
      returning a.*) select jsonb_agg(to_jsonb(d)) into quitado from d;
    perform web.parq_anotar('quitar turno fijo', p_persona::text, '', to_jsonb(antes) || jsonb_build_object('agenda', quitado), null);
    return web.parq_fijos_lista();
  end if;

  if p_primero is null or p_primero not in (6, 7) then raise exception 'FALTA_DIA_DESCANSO'; end if;
  if not exists (select 1 from web.perfiles where id = p_persona and activo and rol = 'empleado'
    and case p_como when 'celador' then 'celador' when 'empleado' then 'parqueadero' end = any (apps)) then raise exception 'PERSONA_NO_VALIDA'; end if;
  if not exists (select 1 from web.parq_horarios where id = p_horario and activo) then raise exception 'FALTA_HORARIO'; end if;
  if p_como = 'celador' and coalesce(p_puesto, '') not in ('parqueadero', 'bomba') then raise exception 'PUESTO_NO_VALIDO'; end if;

  insert into web.parq_fijos (persona, horario_id, como, puesto, descansos, cuantos, alterna, desde, hasta, actualizado_por)
  values (p_persona, p_horario, p_como, case when p_como = 'celador' then p_puesto end, array[p_primero]::smallint[], null, true, v_desde, v_hasta, auth.uid())
  on conflict (persona) do update set horario_id = excluded.horario_id, como = excluded.como, puesto = excluded.puesto, descansos = excluded.descansos,
    cuantos = null, alterna = true, desde = excluded.desde, hasta = excluded.hasta, actualizado_por = excluded.actualizado_por, actualizado_en = now();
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

revoke all on function web.parq_fijo_descansa(smallint[], date, date), web.parq_fijos_llenar(uuid, date, date), web.parq_fijos_lista(),
  web.parq_fijo_guardar(uuid, uuid, text, text, date, int) from public, anon, authenticated;
grant execute on function web.parq_fijos_lista(), web.parq_fijo_guardar(uuid, uuid, text, text, date, int) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Comprobación: todas las filas deben decir true
select 'la página puede usarlo' as que, has_function_privilege('authenticated', 'web.parq_fijo_guardar(uuid, uuid, text, text, date, int)', 'EXECUTE')
  and not has_function_privilege('anon', 'web.parq_fijo_guardar(uuid, uuid, text, text, date, int)', 'EXECUTE') as bien
union all select 'nadie lo corre por fuera', not has_function_privilege('authenticated', 'web.parq_fijos_llenar(uuid, date, date)', 'EXECUTE')
union all select 'un descanso por semana, alternado', (select array_agg(d::date order by d) = array['2027-01-02', '2027-01-10', '2027-01-16', '2027-01-24', '2027-01-30', '2027-02-07']::date[]
  from generate_series('2027-01-01'::timestamp, '2027-02-07'::timestamp, interval '1 day') d where web.parq_fijo_descansa(array[6]::smallint[], '2027-01-01'::date, d::date));
