-- ============================================================
-- 61 · Parqueadero: el turno se abre solo con horario asignado
-- Después del 60. No borra ni cambia datos: solo reemplaza dos funciones y agrega dos. Se puede repetir.
--   · El empleado abre desde media hora antes de su turno y hasta que termina. Sin turno en Horarios, no abre.
--   · Sirve el turno de empleado (D, N u otro) y el de celador del parqueadero (C1) si también tiene el puesto
--     Parqueadero. El de la bomba (C2) no, y un turno marcado como falta tampoco.
--   · Gerente y administrador abren cuando quieran.
--   · Cerrar no cambia: se cierra cuando sea necesario.
--   · parq_turno ahora dice también "hasta": a qué hora toca cerrarlo, para recordarlo en la página.
-- ============================================================

-- El turno agendado que cubre ese momento (con la media hora de antes). Si se tocan dos, el que empieza más tarde.
create or replace function web.parq_turno_agendado(p_persona uuid, p_momento timestamptz, out ini timestamptz, out fin timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.ini, x.fin from (
    select (a.dia + a.inicia) at time zone 'America/Bogota' as ini,
      (a.dia + a.termina + case when a.termina <= a.inicia then interval '1 day' else interval '0' end) at time zone 'America/Bogota' as fin
    from web.parq_agenda a
    where a.persona = p_persona and a.tipo = 'turno' and not a.falto
      and (a.como = 'empleado' or coalesce(a.puesto, 'parqueadero') = 'parqueadero')
      and a.dia between (p_momento at time zone 'America/Bogota')::date - 1 and (p_momento at time zone 'America/Bogota')::date + 1
  ) x
  where p_momento >= x.ini - interval '30 minutes' and p_momento < x.fin
  order by x.ini desc limit 1;
$$;

-- A qué hora toca cerrar: cuando termina el turno agendado de quien abrió. Sin horario, a las 6 que siguen.
create or replace function web.parq_turno_hasta(p_persona uuid, p_abierto timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce((select t.fin from web.parq_turno_agendado(p_persona, p_abierto) t),
    (select (case when l::time < '06:00' then l::date + time '06:00' when l::time < '18:00' then l::date + time '18:00' else l::date + 1 + time '06:00' end)
       at time zone 'America/Bogota' from (select (p_abierto + interval '30 minutes') at time zone 'America/Bogota' as l) m));
$$;

create or replace function web.parq_turno() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t web.parq_turnos; j jsonb;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into t from web.parq_turnos where cerrado_en is null;
  if not found then return null; end if;
  j := jsonb_build_object('id', t.id, 'abierto_en', t.abierto_en, 'abierto_por', t.abierto_por, 'nombre', t.abierto_por_nombre);
  if t.abierto_por = auth.uid() or web.es_jefe('parqueadero') then
    j := j || web.parq_cuentas(t.id) || jsonb_build_object('hasta', web.parq_turno_hasta(t.abierto_por, t.abierto_en));
  end if;
  return j;
end;
$$;

create or replace function web.parq_abrir_turno(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sigue timestamp;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Si el celular repite el envío, no es un error
  if exists (select 1 from web.parq_turnos where id = p_id and abierto_por = auth.uid() and cerrado_en is null) then return web.parq_turno(); end if;
  if not web.es_jefe('parqueadero') and (select t.fin from web.parq_turno_agendado(auth.uid(), now()) t) is null then
    select min(a.dia + a.inicia) into sigue from web.parq_agenda a
      where a.persona = auth.uid() and a.tipo = 'turno' and not a.falto
        and (a.como = 'empleado' or coalesce(a.puesto, 'parqueadero') = 'parqueadero')
        and a.dia >= web.parq_hoy() and a.dia + a.inicia > now() at time zone 'America/Bogota';
    if sigue is null then raise exception 'SIN_HORARIO'; end if;
    raise exception 'TURNO_TEMPRANO sigue=%', to_char(sigue, 'YYYY-MM-DD"T"HH24:MI');
  end if;
  begin
    insert into web.parq_turnos (id, abierto_por, abierto_por_nombre) values (p_id, auth.uid(), web.parq_yo());
  exception when unique_violation then
    if not exists (select 1 from web.parq_turnos where id = p_id and abierto_por = auth.uid() and cerrado_en is null) then
      raise exception 'TURNO_ABIERTO';
    end if;
  end;
  return web.parq_turno();
end;
$$;

revoke all on function web.parq_turno_agendado(uuid, timestamptz), web.parq_turno_hasta(uuid, timestamptz),
  web.parq_turno(), web.parq_abrir_turno(uuid) from public, anon, authenticated;
grant execute on function web.parq_turno(), web.parq_abrir_turno(uuid) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- Comprobación: la columna "bien" debe decir true en todas las filas
-- ============================================================
select * from (values
  ('1 abrir exige horario', (select prosrc like '%SIN_HORARIO%' from pg_proc where oid = 'web.parq_abrir_turno(uuid)'::regprocedure), ''),
  ('2 el turno dice hasta cuándo', (select prosrc like '%parq_turno_hasta%' from pg_proc where oid = 'web.parq_turno()'::regprocedure), ''),
  ('3 permisos', (select has_function_privilege('authenticated', 'web.parq_abrir_turno(uuid)', 'execute') and has_function_privilege('authenticated', 'web.parq_turno()', 'execute')
      and not has_function_privilege('anon', 'web.parq_abrir_turno(uuid)', 'execute') and not has_function_privilege('authenticated', 'web.parq_turno_agendado(uuid, timestamptz)', 'execute')), ''),
  ('4 quiénes tienen turno hoy o mañana', true, coalesce((select string_agg(distinct persona_nombre, ', ') from web.parq_agenda
      where tipo = 'turno' and not falto and dia in (web.parq_hoy(), web.parq_hoy() + 1) and (como = 'empleado' or coalesce(puesto, 'parqueadero') = 'parqueadero')), 'NADIE: asigne los turnos en Horarios'))
) as t(revision, bien, detalle);
