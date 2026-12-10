-- ============================================================
-- Servisol Group · Parqueadero, etapa 3: hora de entrada, cierre para todos,
-- horarios y celadores.
-- Ejecutar DESPUÉS de 08 y 09. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 08 o 09, ejecute también este al final.
--
--   * Cualquiera del parqueadero puede poner o corregir la hora de entrada, con motivo.
--   * Cualquiera del parqueadero ve el cierre del día.
--   * El gerente y el administrador arman el horario semanal; los demás solo lo ven.
--     El horario informa: no impide abrir turno.
--   * Celador: persona con el puesto "celador" en Usuarios. No entra a la app.
-- ============================================================

-- ---------- Hora de entrada puesta a mano ----------
alter table web.parq_estadias add column if not exists entrada_motivo text not null default '';
alter table web.parq_estadias add column if not exists entrada_editada_por text not null default '';

create or replace function web.parq_cambiar_entrada(p_id uuid, p_entrada timestamptz, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_entrada is null or p_entrada > now() then raise exception 'HORA_FUTURA'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
  if e.entrada_en = p_entrada and e.entrada_motivo = v then return e; end if; -- el celular repitió el envío
  -- No puede quedar antes de una salida anterior del mismo carro: se cobraría dos veces
  if exists (select 1 from web.parq_estadias x where x.placa = e.placa and x.estado = 'cerrada' and x.salida_en > p_entrada) then
    raise exception 'HORA_CRUZADA';
  end if;
  antes := to_jsonb(e);
  update web.parq_estadias set entrada_en = p_entrada, entrada_motivo = v, entrada_editada_por = web.parq_yo()
  where id = p_id returning * into e;
  perform web.parq_anotar('cambiar hora de entrada', p_id::text, v, antes, to_jsonb(e));
  return e;
end;
$$;

-- Registrar un carro que entró antes (se fue la luz, el internet o no se anotó)
create or replace function web.parq_entrada_antes(p_id uuid, p_placa text, p_nombre text, p_telefono text, p_entrada timestamptz, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
begin
  perform web.parq_entrada(p_id, p_placa, p_nombre, p_telefono);
  return web.parq_cambiar_entrada(p_id, p_entrada, p_motivo);
end;
$$;

-- ---------- Cierre del día: lo ve todo el parqueadero ----------
-- "especiales": cobros con otro valor, corregidos, anulados o con la hora puesta a mano.
create index if not exists parq_auditoria_ref on web.parq_auditoria (referencia);
create or replace function web.parq_especiales(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('placa', e.placa, 'calculado', e.calculado, 'cobrado', e.cobrado,
      'corregido', e.corregido, 'anulado', e.cobro_anulado, 'hora_motivo', e.entrada_motivo, 'hora_por', e.entrada_editada_por,
      'motivo', (select a.motivo from web.parq_auditoria a where a.referencia = e.id::text
        and a.accion in ('cobro con otro valor', 'corregir cobro', 'anular cobro') order by a.id desc limit 1))
    order by e.salida_en desc), '[]'::jsonb)
  from web.parq_estadias e
  where e.turno_id = p_turno and e.estado = 'cerrada' and (e.corregido or e.cobro_anulado or e.entrada_motivo <> '');
$$;

create or replace function web.parq_cierres(p_dia date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('cuentas', web.parq_cuentas(t.id),
      'especiales', web.parq_especiales(t.id)) order by t.abierto_en desc), '[]'::jsonb)
    from web.parq_turnos t
    where t.abierto_en >= p_dia::timestamp at time zone 'America/Bogota'
      and t.abierto_en < (p_dia + 1)::timestamp at time zone 'America/Bogota');
end;
$$;

-- ---------- Celadores: el gerente del parqueadero los ve en Usuarios ----------
drop policy if exists perfiles_leer_celadores on web.perfiles;
create policy perfiles_leer_celadores on web.perfiles for select to authenticated
  using (rol = 'empleado' and 'celador' = any (apps) and web.es_jefe('parqueadero'));

-- ---------- Horarios ----------
-- Turnos fijos: Mañana 6 a 2, Noche 6 p. m. a 6 a. m. ... Si termina antes de empezar, termina al otro día.
create table if not exists web.parq_horarios (
  id      uuid primary key,
  nombre  text not null check (length(nombre) between 1 and 20),
  inicia  time not null,
  termina time not null,
  activo  boolean not null default true
);

-- Qué le toca a cada persona cada día. Guarda copia de las horas para no cambiar el pasado.
create table if not exists web.parq_agenda (
  persona        uuid not null,
  persona_nombre text not null,
  dia            date not null,
  como           text not null check (como in ('empleado', 'celador')),
  tipo           text not null check (tipo in ('turno', 'libre', 'permiso', 'vacaciones', 'incapacidad')),
  horario_id     uuid references web.parq_horarios(id),
  horario        text not null default '',
  inicia         time,
  termina        time,
  falto          boolean not null default false,
  nota           text not null default '' check (length(nota) <= 80),
  actualizado_por uuid,
  primary key (persona, dia),
  check (tipo <> 'turno' or (inicia is not null and termina is not null))
);
create index if not exists parq_agenda_dia on web.parq_agenda (dia);

alter table web.parq_horarios enable row level security;
alter table web.parq_agenda   enable row level security;
revoke all on web.parq_horarios, web.parq_agenda from public, anon, authenticated;

create or replace function web.parq_hoy() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'America/Bogota')::date; $$;

-- La semana (lunes a domingo) que contiene ese día.
-- Las notas y las horas de otros solo las ven los jefes.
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
        'falto', falto, 'nota', case when jefe or persona = auth.uid() then nota else '' end)), '[]'::jsonb)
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

create or replace function web.parq_guardar_horario(p_id uuid, p_nombre text, p_inicia time, p_termina time) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := left(trim(coalesce(p_nombre, '')), 20);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if v = '' or p_inicia is null or p_termina is null then raise exception 'HORARIO_NO_VALIDO'; end if;
  insert into web.parq_horarios (id, nombre, inicia, termina) values (p_id, v, p_inicia, p_termina)
  on conflict (id) do update set nombre = excluded.nombre, inicia = excluded.inicia, termina = excluded.termina;
  -- Lo ya agendado de hoy en adelante toma las horas nuevas
  update web.parq_agenda set horario = v, inicia = p_inicia, termina = p_termina
  where horario_id = p_id and dia >= web.parq_hoy();
end;
$$;

create or replace function web.parq_quitar_horario(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  update web.parq_horarios set activo = false where id = p_id; -- lo ya agendado se conserva
end;
$$;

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

-- Copia la semana anterior en los días vacíos. Permisos, vacaciones e incapacidades no se copian.
create or replace function web.parq_copiar_semana(p_dia date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l date := date_trunc('week', p_dia::timestamp)::date;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  insert into web.parq_agenda (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, actualizado_por)
  select p.id, p.nombre, a.dia + 7, a.como, a.tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina, auth.uid()
  from web.parq_agenda a
  join web.perfiles p on p.id = a.persona and p.activo and p.rol = 'empleado'
    and case a.como when 'celador' then 'celador' else 'parqueadero' end = any (p.apps)
  left join web.parq_horarios h on h.id = a.horario_id and h.activo
  where a.dia between l - 7 and l - 1 and (a.tipo = 'libre' or (a.tipo = 'turno' and h.id is not null))
  on conflict (persona, dia) do nothing;
  return web.parq_semana(p_dia);
end;
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_cambiar_entrada(uuid, timestamptz, text), web.parq_entrada_antes(uuid, text, text, text, timestamptz, text),
  web.parq_especiales(uuid), web.parq_hoy(), web.parq_semana(date),
  web.parq_guardar_horario(uuid, text, time, time), web.parq_quitar_horario(uuid),
  web.parq_agendar(uuid, date, text, uuid, text, text, boolean), web.parq_copiar_semana(date)
  from public, anon, authenticated;
grant execute on function
  web.parq_cambiar_entrada(uuid, timestamptz, text), web.parq_entrada_antes(uuid, text, text, text, timestamptz, text),
  web.parq_semana(date), web.parq_guardar_horario(uuid, text, time, time), web.parq_quitar_horario(uuid),
  web.parq_agendar(uuid, date, text, uuid, text, text, boolean), web.parq_copiar_semana(date)
  to authenticated;

notify pgrst, 'reload schema';
