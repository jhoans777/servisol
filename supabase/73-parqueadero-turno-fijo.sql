-- Servisol Group · Parqueadero: turno fijo de una persona (por ejemplo, siempre de día y descansa los martes).
-- Va después del 62. No depende del 71 ni del 72. Se puede repetir; no cambia lo que ya está en el horario.
--   * Al guardarlo se llenan 8 semanas del horario, y cada noche se agrega el día que sigue: no hay que volver a ponerlo.
--   * Respeta vacaciones, permisos, incapacidades, turnos que ya empezaron y quincenas pagadas.
--   * Lo que el jefe cambie a mano un día, se queda como lo dejó.
begin;

create table if not exists web.parq_fijos (
  persona         uuid primary key references web.perfiles(id) on delete cascade,
  horario_id      uuid not null references web.parq_horarios(id) on delete cascade,
  como            text not null check (como in ('empleado', 'celador')),
  puesto          text check (puesto in ('parqueadero', 'bomba')),
  descansos       smallint[] not null check (cardinality(descansos) between 1 and 6 and descansos <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]), -- 1 = lunes … 7 = domingo
  desde           date not null,
  hasta           date not null, -- hasta qué día ya se llenó el horario
  actualizado_por uuid,
  actualizado_en  timestamptz not null default now(),
  check ((como = 'celador') = (puesto is not null))
);
alter table web.parq_fijos enable row level security;
revoke all on web.parq_fijos from public, anon, authenticated;

-- Pone el turno fijo (o el descanso) en los días que estén vacíos. p_persona null = todos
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
  cross join lateral (select d::date as dia, extract(isodow from d)::smallint = any (f.descansos) as libre
    from generate_series(greatest(p_desde, f.desde, web.parq_hoy())::timestamp, p_hasta::timestamp, interval '1 day') d) x
  where (p_persona is null or f.persona = p_persona)
    and (x.libre or x.dia + h.inicia > now() at time zone 'America/Bogota')
    and not exists (select 1 from web.parq_agenda a where a.persona = f.persona and a.dia = x.dia)
    and not web.parq_dia_pagado(f.persona, x.dia)
  on conflict (persona, dia, orden) do nothing;
$$;

-- La corre el reloj cada noche. Solo agrega los días nuevos: no vuelve a llenar lo que el jefe borró
create or replace function web.parq_fijos_seguir() returns void
language plpgsql security definer set search_path = '' as $$
declare f web.parq_fijos; v_hasta date := web.parq_hoy() + 55;
begin
  for f in select * from web.parq_fijos where hasta < v_hasta for update loop
    perform web.parq_fijos_llenar(f.persona, f.hasta + 1, v_hasta);
    update web.parq_fijos set hasta = v_hasta where persona = f.persona;
  end loop;
end $$;

create or replace function web.parq_fijos_lista() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('persona', f.persona, 'horario_id', f.horario_id, 'como', f.como, 'puesto', f.puesto,
      'descansos', f.descansos, 'desde', f.desde)), '[]'::jsonb)
    from web.parq_fijos f join web.parq_horarios h on h.id = f.horario_id and h.activo);
end $$;

-- p_horario null = quitarle el turno fijo desde ese día
create or replace function web.parq_fijo_guardar(p_persona uuid, p_horario uuid, p_como text, p_puesto text, p_descansos int[], p_desde date) returns jsonb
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
          or (a.tipo = 'libre' and extract(isodow from a.dia)::smallint = any (antes.descansos)))
      returning a.*) select jsonb_agg(to_jsonb(d)) into quitado from d;
    perform web.parq_anotar('quitar turno fijo', p_persona::text, '', to_jsonb(antes) || jsonb_build_object('agenda', quitado), null);
    return web.parq_fijos_lista();
  end if;

  select array_agg(distinct x::smallint) into v_des from unnest(p_descansos) x where x between 1 and 7;
  if coalesce(cardinality(v_des), 0) not between 1 and 6 then raise exception 'FALTA_DIA_DESCANSO'; end if;
  if not exists (select 1 from web.perfiles where id = p_persona and activo and rol = 'empleado'
    and case p_como when 'celador' then 'celador' when 'empleado' then 'parqueadero' end = any (apps)) then raise exception 'PERSONA_NO_VALIDA'; end if;
  if not exists (select 1 from web.parq_horarios where id = p_horario and activo) then raise exception 'FALTA_HORARIO'; end if;
  if p_como = 'celador' and coalesce(p_puesto, '') not in ('parqueadero', 'bomba') then raise exception 'PUESTO_NO_VALIDO'; end if;

  insert into web.parq_fijos (persona, horario_id, como, puesto, descansos, desde, hasta, actualizado_por)
  values (p_persona, p_horario, p_como, case when p_como = 'celador' then p_puesto end, v_des, v_desde, v_hasta, auth.uid())
  on conflict (persona) do update set horario_id = excluded.horario_id, como = excluded.como, puesto = excluded.puesto, descansos = excluded.descansos,
    desde = excluded.desde, hasta = excluded.hasta, actualizado_por = excluded.actualizado_por, actualizado_en = now();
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

-- Después de borrar una semana: vuelve a poner los turnos fijos en lo que quedó vacío
create or replace function web.parq_fijos_semana(p_dia date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l date := date_trunc('week', p_dia::timestamp)::date;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  perform web.parq_fijos_llenar(null, l, l + 6);
  return web.parq_semana(p_dia);
end $$;

revoke all on function web.parq_fijos_llenar(uuid, date, date), web.parq_fijos_seguir(), web.parq_fijos_lista(),
  web.parq_fijo_guardar(uuid, uuid, text, text, int[], date), web.parq_fijos_semana(date) from public, anon, authenticated;
grant execute on function web.parq_fijos_lista(), web.parq_fijo_guardar(uuid, uuid, text, text, int[], date), web.parq_fijos_semana(date) to authenticated;
commit;

-- Todas las noches a las 12:10 (hora de Colombia)
create extension if not exists pg_cron;
select cron.schedule('servisol-turnos-fijos', '10 5 * * *', 'select web.parq_fijos_seguir()');
notify pgrst, 'reload schema';

-- Comprobación: todas las filas deben decir true
select 'la tabla está cerrada' as que, not has_table_privilege('authenticated', 'web.parq_fijos', 'SELECT') and not has_table_privilege('anon', 'web.parq_fijos', 'SELECT') as bien
union all select 'la página puede usarlo', has_function_privilege('authenticated', 'web.parq_fijo_guardar(uuid, uuid, text, text, int[], date)', 'EXECUTE')
  and not has_function_privilege('anon', 'web.parq_fijo_guardar(uuid, uuid, text, text, int[], date)', 'EXECUTE')
union all select 'nadie lo corre por fuera', not has_function_privilege('authenticated', 'web.parq_fijos_seguir()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'web.parq_fijos_llenar(uuid, date, date)', 'EXECUTE')
union all select 'el reloj está puesto', exists (select 1 from cron.job where jobname = 'servisol-turnos-fijos' and active);
