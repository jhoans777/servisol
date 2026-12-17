-- ============================================================
-- Servisol Group · Parqueadero: 2 celadores por noche (esquema "web")
-- Ejecutar DESPUÉS de 15 y de 37. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 10, 13 o 15, ejecute también este al final.
--
--   * Cada noche, de 6 p. m. a 6 a. m., debe haber DOS celadores:
--       - uno del parqueadero
--       - uno de la bomba (EDS Servi 10)
--   * Los dos los agenda el gerente del parqueadero (Parqueadero → Horarios).
--   * Al agendar un celador sin decir el puesto: si esa noche ya hay uno del parqueadero, queda de la bomba.
--   * Servi 10 ve, en su cuadro, quién es el celador de la bomba cada noche (solo lectura).
-- ============================================================

alter table web.parq_agenda add column if not exists puesto text;
alter table web.parq_agenda drop constraint if exists parq_agenda_puesto;
alter table web.parq_agenda add constraint parq_agenda_puesto check (puesto is null or puesto in ('parqueadero', 'bomba'));
-- Lo ya agendado como celador era del parqueadero
update web.parq_agenda set puesto = 'parqueadero' where como = 'celador' and tipo = 'turno' and puesto is null;

-- ---------- La semana: ahora dice el puesto de cada celador ----------
create or replace function web.parq_semana(p_dia date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  l date := date_trunc('week', p_dia::timestamp)::date;
  jefe boolean := web.es_jefe('parqueadero');
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object('lunes', l,
    'horarios', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre,
        'inicia', to_char(inicia, 'HH24:MI'), 'termina', to_char(termina, 'HH24:MI')) order by inicia, nombre), '[]'::jsonb)
      from web.parq_horarios where activo),
    'personas', (
      with p as (
        select id, nombre, 'parqueadero' = any (apps) as empleado, 'celador' = any (apps) as celador, true as activa
        from web.perfiles where activo and rol = 'empleado' and apps && array['parqueadero', 'celador']
      ), viejas as ( -- ya no trabajan aquí, pero esa semana sí estaban
        select persona, max(persona_nombre), bool_or(como = 'empleado'), bool_or(como = 'celador'), false
        from web.parq_agenda where dia between l and l + 6 and persona not in (select id from p) group by persona
      )
      select coalesce(jsonb_agg(to_jsonb(x) order by x.nombre), '[]'::jsonb) from (select * from p union all select * from viejas) x),
    'agenda', (select coalesce(jsonb_agg(jsonb_build_object('persona', persona, 'dia', dia, 'como', como, 'tipo', tipo,
        'horario_id', horario_id, 'horario', horario, 'inicia', to_char(inicia, 'HH24:MI'), 'termina', to_char(termina, 'HH24:MI'),
        'puesto', puesto, 'falto', falto, 'nota', case when jefe or persona = auth.uid() then nota else '' end)), '[]'::jsonb)
      from web.parq_agenda where dia between l and l + 6),
    -- Empleados: lo que duró abierto su turno. Celadores: sus turnos del horario ya terminados.
    'horas', (select coalesce(jsonb_agg(to_jsonb(h)), '[]'::jsonb) from (
      select persona, sum(turnos)::int turnos, sum(seg)::bigint segundos from (
        select abierto_por persona, count(*) turnos, sum(extract(epoch from (coalesce(cerrado_en, now()) - abierto_en))) seg
        from web.parq_turnos
        where abierto_en >= l::timestamp at time zone 'America/Bogota' and abierto_en < (l + 7)::timestamp at time zone 'America/Bogota'
        group by abierto_por
        union all
        select persona, count(*), sum(extract(epoch from fin - ini)) from (
          select persona, dia + inicia as ini, dia + termina + case when termina <= inicia then interval '1 day' else interval '0' end as fin
          from web.parq_agenda where como = 'celador' and tipo = 'turno' and not falto and dia between l and l + 6
        ) c where fin <= now() at time zone 'America/Bogota' group by persona
      ) t where jefe or persona = auth.uid() group by persona) h));
end;
$$;

-- ---------- Agendar: con el puesto del celador ----------
drop function if exists web.parq_agendar(uuid, date, text, uuid, text, text, boolean);
create or replace function web.parq_agendar(p_persona uuid, p_dia date, p_tipo text, p_horario uuid default null,
  p_como text default 'empleado', p_nota text default '', p_falto boolean default false, p_puesto text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p web.perfiles; h web.parq_horarios; v_puesto text;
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
  if p_puesto is not null and p_puesto not in ('parqueadero', 'bomba') then raise exception 'PUESTO_NO_VALIDO'; end if;
  if p_como = 'celador' and p_tipo = 'turno' then
    -- Sin puesto: el que ya tenía ese día; si no, el que falte esa noche (primero el parqueadero)
    v_puesto := coalesce(p_puesto,
      (select a.puesto from web.parq_agenda a where a.persona = p_persona and a.dia = p_dia and a.como = 'celador' and a.tipo = 'turno'),
      case when exists (select 1 from web.parq_agenda a where a.dia = p_dia and a.persona <> p_persona and a.como = 'celador'
        and a.tipo = 'turno' and not a.falto and a.puesto = 'parqueadero') then 'bomba' else 'parqueadero' end);
  end if;
  insert into web.parq_agenda as a (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, puesto, falto, nota, actualizado_por)
  values (p.id, p.nombre, p_dia, p_como, p_tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina, v_puesto,
    p_tipo = 'turno' and coalesce(p_falto, false) and p_dia <= web.parq_hoy(), left(trim(coalesce(p_nota, '')), 80), auth.uid())
  on conflict (persona, dia) do update set persona_nombre = excluded.persona_nombre, como = excluded.como, tipo = excluded.tipo,
    horario_id = excluded.horario_id,
    -- mismo turno: se conservan las horas que tenía ese día
    horario = case when a.horario_id = excluded.horario_id then a.horario else excluded.horario end,
    inicia  = case when a.horario_id = excluded.horario_id then a.inicia else excluded.inicia end,
    termina = case when a.horario_id = excluded.horario_id then a.termina else excluded.termina end,
    puesto = excluded.puesto, falto = excluded.falto, nota = excluded.nota, actualizado_por = excluded.actualizado_por;
  return web.parq_semana(p_dia);
end;
$$;

-- ---------- Copiar la semana anterior: con el puesto ----------
create or replace function web.parq_copiar_semana(p_dia date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l date := date_trunc('week', p_dia::timestamp)::date;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  insert into web.parq_agenda (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, puesto, actualizado_por)
  select p.id, p.nombre, a.dia + 7, a.como, a.tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina,
    case when a.como = 'celador' and a.tipo = 'turno' then coalesce(a.puesto, 'parqueadero') end, auth.uid()
  from web.parq_agenda a
  join web.perfiles p on p.id = a.persona and p.activo and p.rol = 'empleado'
    and case a.como when 'celador' then 'celador' else 'parqueadero' end = any (p.apps)
  left join web.parq_horarios h on h.id = a.horario_id and h.activo
  where a.dia between l - 7 and l - 1 and (a.tipo = 'libre' or (a.tipo = 'turno' and h.id is not null))
  on conflict (persona, dia) do nothing;
  return web.parq_semana(p_dia);
end;
$$;

-- ---------- Servi 10: quién es el celador de la bomba cada noche (solo lectura) ----------
create or replace function web.s10_celadores_bomba(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if p_hasta - p_desde > 62 then raise exception 'DATOS_NO_VALIDOS'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'nombre', persona_nombre, 'falto', falto,
      'inicia', to_char(inicia, 'HH24:MI'), 'termina', to_char(termina, 'HH24:MI')) order by dia), '[]'::jsonb)
    from web.parq_agenda where dia between p_desde and p_hasta and como = 'celador' and tipo = 'turno' and puesto = 'bomba');
end;
$$;

revoke all on function web.parq_semana(date), web.parq_agendar(uuid, date, text, uuid, text, text, boolean, text),
  web.parq_copiar_semana(date), web.s10_celadores_bomba(date, date) from public, anon, authenticated;
grant execute on function web.parq_semana(date), web.parq_agendar(uuid, date, text, uuid, text, text, boolean, text),
  web.parq_copiar_semana(date), web.s10_celadores_bomba(date, date) to authenticated;

notify pgrst, 'reload schema';
