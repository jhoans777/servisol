-- ============================================================
-- Servisol Group · Celador también de día y borrar el horario de una semana.
-- Ejecutar DESPUÉS de 13. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 10 o 13, ejecute también este al final.
--
--   * El celador se puede poner de día. La noche sigue siendo la obligatoria (lo avisa la página).
--   * El gerente y el administrador pueden borrar los turnos y descansos de una semana para rehacerla.
-- ============================================================

-- p_tipo null = quitar lo agendado ese día
create or replace function web.parq_agendar(p_persona uuid, p_dia date, p_tipo text, p_horario uuid default null,
  p_como text default 'empleado', p_nota text default '', p_falto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p web.perfiles; h web.parq_horarios;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_tipo is null then
    delete from web.parq_agenda where persona = p_persona and dia = p_dia;
    return web.parq_semana(p_dia);
  end if;
  select * into p from web.perfiles where id = p_persona and activo and rol = 'empleado'
    and case p_como when 'celador' then 'celador' when 'empleado' then 'parqueadero' end = any (apps);
  if not found then raise exception 'PERSONA_NO_VALIDA'; end if;
  if p_tipo = 'turno' then
    select * into h from web.parq_horarios where id = p_horario;
    if not found then raise exception 'FALTA_HORARIO'; end if;
  end if;
  insert into web.parq_agenda as a (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, falto, nota, actualizado_por)
  values (p.id, p.nombre, p_dia, p_como, p_tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina,
    p_tipo = 'turno' and coalesce(p_falto, false) and p_dia <= web.parq_hoy(), left(trim(coalesce(p_nota, '')), 80), auth.uid())
  on conflict (persona, dia) do update set persona_nombre = excluded.persona_nombre, como = excluded.como, tipo = excluded.tipo,
    horario_id = excluded.horario_id,
    -- mismo turno: se conservan las horas que tenía ese día
    horario = case when a.horario_id = excluded.horario_id then a.horario else excluded.horario end,
    inicia  = case when a.horario_id = excluded.horario_id then a.inicia else excluded.inicia end,
    termina = case when a.horario_id = excluded.horario_id then a.termina else excluded.termina end,
    falto = excluded.falto, nota = excluded.nota, actualizado_por = excluded.actualizado_por;
  return web.parq_semana(p_dia);
end;
$$;

-- Borra los turnos y descansos que todavía no han empezado, de la semana que contiene ese día.
-- Lo que ya pasó, los permisos y las vacaciones se conservan. Lo borrado queda anotado en la auditoría.
create or replace function web.parq_borrar_semana(p_dia date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l date := date_trunc('week', p_dia::timestamp)::date; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  with d as (
    delete from web.parq_agenda where dia between l and l + 6 and dia >= web.parq_hoy() and tipo in ('turno', 'libre')
      and (tipo = 'libre' or dia + inicia > now() at time zone 'America/Bogota')
    returning *
  ) select jsonb_agg(to_jsonb(d)) into antes from d;
  if antes is not null then perform web.parq_anotar('borrar horario', l::text, '', antes, null); end if;
  return web.parq_semana(p_dia);
end;
$$;

revoke all on function web.parq_agendar(uuid, date, text, uuid, text, text, boolean), web.parq_borrar_semana(date) from public, anon, authenticated;
grant execute on function web.parq_agendar(uuid, date, text, uuid, text, text, boolean), web.parq_borrar_semana(date) to authenticated;

notify pgrst, 'reload schema';
