-- ============================================================
-- 62 · Pago por turno: Horarios (Parqueadero) → Usuarios → Nómina
-- Después del 60. Funciona con el 61 instalado o sin él. No borra ni cambia datos. Se puede repetir.
-- Si vuelve a ejecutar 10, 13, 15, 38, 46, 49, 50 o 51, ejecute también este al final.
--
--   · Nueva modalidad "Por turno": cada quincena se paga turnos × valor del turno. Sin auxilio, recargos,
--     deducciones ni provisiones; solo un ajuste a mano con su nota. El valor es de cada persona (arranca en 80.000).
--   · Una persona puede tener dos turnos distintos el mismo día (D + C1 = 2 turnos).
--   · El jefe del parqueadero envía la quincena (1 al 15, 16 al fin de mes) y Nómina paga con eso.
--     El turno de noche va completo en la fecha en que empieza.
--   · Al marcar el pago queda la foto fija (turnos, valor, ajuste, total y fechas) y esos días ya no se
--     pueden cambiar en Horarios.
--   · Códigos: D y N parqueadero, C1 y C2 celador (se pagan). F falta, L descanso, V vacaciones, P permiso (no se pagan).
--     Salen de los mismos datos de parq_agenda de siempre: no hay otra columna de código.
-- ============================================================

-- ---------- Ficha: modalidad y valor del turno ----------
alter table web.nom_empleados drop constraint if exists nom_empleados_tipo_contrato_check;
alter table web.nom_empleados add constraint nom_empleados_tipo_contrato_check
  check (tipo_contrato in ('fijo', 'diario', 'proyecto', 'por_turno'));
alter table web.nom_empleados
  add column if not exists valor_turno numeric(12,2) not null default 80000 check (valor_turno >= 0);

alter table web.nomina_liquidaciones
  add column if not exists turnos               smallint,
  add column if not exists valor_turno_aplicado bigint,
  add column if not exists ajuste_manual        bigint not null default 0 check (ajuste_manual between -99999999 and 99999999);

-- ---------- Horarios: hasta dos turnos por persona y día ----------
alter table web.parq_agenda add column if not exists orden smallint not null default 1;
alter table web.parq_agenda drop constraint if exists parq_agenda_orden;
alter table web.parq_agenda add constraint parq_agenda_orden check (orden = 1 or (orden = 2 and tipo = 'turno'));
do $$
begin
  if (select array_length(conkey, 1) from pg_catalog.pg_constraint where conrelid = 'web.parq_agenda'::regclass and contype = 'p') = 2 then
    alter table web.parq_agenda drop constraint parq_agenda_pkey, add constraint parq_agenda_pkey primary key (persona, dia, orden);
  end if;
end $$;

-- ---------- Reportes de la quincena ----------
create table if not exists web.parq_reportes_quincena (
  id                 uuid primary key default gen_random_uuid(),
  anio               smallint not null check (anio between 2020 and 2100),
  mes                smallint not null check (mes between 1 and 12),
  quincena           smallint not null check (quincena in (1, 2)),
  desde              date not null,
  hasta              date not null,
  estado             text not null default 'enviado' check (estado in ('enviado', 'pagado')),
  enviado_por        uuid,
  enviado_por_nombre text not null default '',
  enviado_en         timestamptz not null default now(),
  veces              int not null default 1,
  nomina_quincena_id uuid references web.nomina_quincenas (id) on delete set null,
  pagado_en          timestamptz,
  unique (anio, mes, quincena)
);
create table if not exists web.parq_reportes_detalle (
  reporte_id     uuid not null references web.parq_reportes_quincena (id) on delete cascade,
  persona        uuid not null,
  persona_nombre text not null,
  empleado_id    uuid references web.nom_empleados (id) on delete cascade, -- null = sin ficha al enviarlo
  d smallint not null default 0, n smallint not null default 0, c1 smallint not null default 0, c2 smallint not null default 0,
  f smallint not null default 0, l smallint not null default 0, v smallint not null default 0, p smallint not null default 0,
  otros          smallint not null default 0, -- turnos viejos de otra duración e incapacidades: no se pagan por turno
  turnos         smallint not null default 0, -- d + n + c1 + c2
  lista          jsonb not null default '[]'::jsonb, -- [{fecha, codigo, tipo}]
  pagado_en      timestamptz,
  primary key (reporte_id, persona)
);
create index if not exists parq_reportes_detalle_empleado on web.parq_reportes_detalle (empleado_id);
create index if not exists parq_reportes_detalle_persona on web.parq_reportes_detalle (persona) where pagado_en is not null;

alter table web.parq_reportes_quincena enable row level security;
alter table web.parq_reportes_detalle  enable row level security;
drop policy if exists parq_reportes_quincena_leer on web.parq_reportes_quincena;
create policy parq_reportes_quincena_leer on web.parq_reportes_quincena for select to authenticated
  using ((select web.es_jefe('parqueadero')) or (select web.es_jefe('nomina')));
drop policy if exists parq_reportes_detalle_leer on web.parq_reportes_detalle;
create policy parq_reportes_detalle_leer on web.parq_reportes_detalle for select to authenticated
  using ((select web.es_jefe('parqueadero')) or (select web.es_jefe('nomina')));
revoke all on web.parq_reportes_quincena, web.parq_reportes_detalle from public, anon, authenticated;
grant select on web.parq_reportes_quincena, web.parq_reportes_detalle to authenticated; -- se escribe solo por las funciones

-- ---------- Candado: lo de una quincena ya pagada no se cambia ----------
create or replace function web.parq_dia_pagado(p_persona uuid, p_dia date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.parq_reportes_detalle d join web.parq_reportes_quincena r on r.id = d.reporte_id
    where d.persona = p_persona and d.pagado_en is not null and p_dia between r.desde and r.hasta);
$$;

create or replace function web.parq_agenda_candado() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op <> 'INSERT' and web.parq_dia_pagado(old.persona, old.dia)) or (tg_op <> 'DELETE' and web.parq_dia_pagado(new.persona, new.dia)) then
    raise exception 'DIA_PAGADO: Esta fecha pertenece a una quincena ya pagada en Nómina.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists trg_parq_agenda_candado on web.parq_agenda;
create trigger trg_parq_agenda_candado before insert or update or delete on web.parq_agenda
for each row execute function web.parq_agenda_candado();

-- ---------- Códigos y conteo ----------
-- El mismo código de la página (js/parqueadero/turnos.js). X = turno de otra duración; I = incapacidad
create or replace function web.parq_codigo(a web.parq_agenda) returns text
language sql immutable set search_path = '' as $$
  select case
    when a.tipo = 'libre' then 'L' when a.tipo = 'vacaciones' then 'V' when a.tipo = 'permiso' then 'P' when a.tipo = 'incapacidad' then 'I'
    when a.falto then 'F'
    when a.como = 'celador' then case when a.puesto = 'bomba' then 'C2' else 'C1' end
    when a.inicia = '06:00' and a.termina = '18:00' then 'D'
    when a.inicia = '18:00' and a.termina = '06:00' then 'N'
    else 'X' end;
$$;

-- Lo que tiene cada persona en Horarios entre dos fechas. Cada turno va completo en el día en que empieza
create or replace function web.parq_turnos_entre(p_desde date, p_hasta date)
returns table (persona uuid, nombre text, d int, n int, c1 int, c2 int, f int, l int, v int, p int, otros int, turnos int, lista jsonb)
language sql stable security definer set search_path = '' as $$
  select x.persona, max(x.persona_nombre),
    (count(*) filter (where x.c = 'D'))::int, (count(*) filter (where x.c = 'N'))::int, (count(*) filter (where x.c = 'C1'))::int, (count(*) filter (where x.c = 'C2'))::int,
    (count(*) filter (where x.c = 'F'))::int, (count(*) filter (where x.c = 'L'))::int, (count(*) filter (where x.c = 'V'))::int, (count(*) filter (where x.c = 'P'))::int,
    (count(*) filter (where x.c in ('X', 'I')))::int, (count(*) filter (where x.c in ('D', 'N', 'C1', 'C2')))::int,
    jsonb_agg(jsonb_build_object('fecha', x.dia, 'codigo', x.c, 'tipo',
      case when x.c in ('D', 'N') then 'parqueadero' when x.c in ('C1', 'C2') then 'celador' else 'no_pagable' end) order by x.dia, x.orden)
  from (select a.persona, a.persona_nombre, a.dia, a.orden, web.parq_codigo(a) as c from web.parq_agenda a where a.dia between p_desde and p_hasta) x
  group by x.persona;
$$;

-- ---------- Horarios: la semana, agendar, copiar y borrar (igual que antes, ahora con segundo turno y candado) ----------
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
        'orden', orden, 'puesto', puesto, 'falto', falto, 'nota', case when jefe or persona = auth.uid() then nota else '' end) order by dia, persona, orden), '[]'::jsonb)
      from web.parq_agenda where dia between l and l + 6),
    -- Quincenas ya pagadas por turno: esos días no se tocan (solo lo necesita quien edita)
    'pagado', (select coalesce(jsonb_agg(jsonb_build_object('persona', z.persona, 'desde', z.desde, 'hasta', z.hasta)), '[]'::jsonb)
      from (select d.persona, r.desde, r.hasta from web.parq_reportes_detalle d join web.parq_reportes_quincena r on r.id = d.reporte_id where d.pagado_en is not null) z
      where jefe and z.desde <= l + 6 and z.hasta >= l),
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

-- Con p_tipo null se quita todo lo de ese día, también el segundo turno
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
      (select a.puesto from web.parq_agenda a where a.persona = p_persona and a.dia = p_dia and a.orden = 1 and a.como = 'celador' and a.tipo = 'turno'),
      case when exists (select 1 from web.parq_agenda a where a.dia = p_dia and a.persona <> p_persona and a.como = 'celador'
        and a.tipo = 'turno' and not a.falto and a.puesto = 'parqueadero') then 'bomba' else 'parqueadero' end);
  end if;
  if p_tipo <> 'turno' then -- descansa o no está: tampoco hace el segundo turno
    delete from web.parq_agenda where persona = p.id and dia = p_dia and orden = 2;
  elsif exists (select 1 from web.parq_agenda a where a.persona = p.id and a.dia = p_dia and a.orden = 2
      and a.horario_id = h.id and a.como = p_como and a.puesto is not distinct from v_puesto) then raise exception 'TURNO_REPETIDO';
  end if;
  insert into web.parq_agenda as a (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, puesto, falto, nota, actualizado_por)
  values (p.id, p.nombre, p_dia, p_como, p_tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina, v_puesto,
    p_tipo = 'turno' and coalesce(p_falto, false) and p_dia <= web.parq_hoy(), left(trim(coalesce(p_nota, '')), 80), auth.uid())
  on conflict (persona, dia, orden) do update set persona_nombre = excluded.persona_nombre, como = excluded.como, tipo = excluded.tipo,
    horario_id = excluded.horario_id,
    -- mismo turno: se conservan las horas que tenía ese día
    horario = case when a.horario_id = excluded.horario_id then a.horario else excluded.horario end,
    inicia  = case when a.horario_id = excluded.horario_id then a.inicia else excluded.inicia end,
    termina = case when a.horario_id = excluded.horario_id then a.termina else excluded.termina end,
    puesto = excluded.puesto, falto = excluded.falto, nota = excluded.nota, actualizado_por = excluded.actualizado_por;
  return web.parq_semana(p_dia);
end;
$$;

-- El segundo turno del mismo día. p_horario null = quitarlo
create or replace function web.parq_agendar_segundo(p_persona uuid, p_dia date, p_horario uuid default null,
  p_como text default 'empleado', p_puesto text default null, p_falto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p web.perfiles; h web.parq_horarios; a web.parq_agenda; v_puesto text;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_horario is null then
    delete from web.parq_agenda where persona = p_persona and dia = p_dia and orden = 2;
    return web.parq_semana(p_dia);
  end if;
  select * into p from web.perfiles where id = p_persona and activo and rol = 'empleado'
    and case p_como when 'celador' then 'celador' when 'empleado' then 'parqueadero' end = any (apps);
  if not found then raise exception 'PERSONA_NO_VALIDA'; end if;
  select * into h from web.parq_horarios where id = p_horario;
  if not found then raise exception 'FALTA_HORARIO'; end if;
  if p_puesto is not null and p_puesto not in ('parqueadero', 'bomba') then raise exception 'PUESTO_NO_VALIDO'; end if;
  if p_como = 'celador' then v_puesto := coalesce(p_puesto, 'parqueadero'); end if;
  select * into a from web.parq_agenda where persona = p_persona and dia = p_dia and orden = 1 for update;
  if not found or a.tipo <> 'turno' then raise exception 'FALTA_PRIMERO'; end if;
  if a.horario_id = h.id and a.como = p_como and a.puesto is not distinct from v_puesto then raise exception 'TURNO_REPETIDO'; end if;
  insert into web.parq_agenda as s (persona, persona_nombre, dia, orden, como, tipo, horario_id, horario, inicia, termina, puesto, falto, actualizado_por)
  values (p.id, p.nombre, p_dia, 2, p_como, 'turno', h.id, h.nombre, h.inicia, h.termina, v_puesto, coalesce(p_falto, false) and p_dia <= web.parq_hoy(), auth.uid())
  on conflict (persona, dia, orden) do update set persona_nombre = excluded.persona_nombre, como = excluded.como, horario_id = excluded.horario_id,
    horario = case when s.horario_id = excluded.horario_id then s.horario else excluded.horario end,
    inicia  = case when s.horario_id = excluded.horario_id then s.inicia else excluded.inicia end,
    termina = case when s.horario_id = excluded.horario_id then s.termina else excluded.termina end,
    puesto = excluded.puesto, falto = excluded.falto, actualizado_por = excluded.actualizado_por;
  return web.parq_semana(p_dia);
end;
$$;

create or replace function web.parq_copiar_semana(p_dia date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l date := date_trunc('week', p_dia::timestamp)::date;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  insert into web.parq_agenda (persona, persona_nombre, dia, orden, como, tipo, horario_id, horario, inicia, termina, puesto, actualizado_por)
  select p.id, p.nombre, a.dia + 7, row_number() over (partition by a.persona, a.dia order by a.orden), a.como, a.tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina,
    case when a.como = 'celador' and a.tipo = 'turno' then coalesce(a.puesto, 'parqueadero') end, auth.uid()
  from web.parq_agenda a
  join web.perfiles p on p.id = a.persona and p.activo and p.rol = 'empleado'
    and case a.como when 'celador' then 'celador' else 'parqueadero' end = any (p.apps)
  left join web.parq_horarios h on h.id = a.horario_id and h.activo
  where a.dia between l - 7 and l - 1 and (a.tipo = 'libre' or (a.tipo = 'turno' and h.id is not null))
    -- solo a los días vacíos, y nunca a los de una quincena ya pagada
    and not exists (select 1 from web.parq_agenda b where b.persona = a.persona and b.dia = a.dia + 7)
    and not web.parq_dia_pagado(a.persona, a.dia + 7)
  on conflict (persona, dia, orden) do nothing;
  return web.parq_semana(p_dia);
end;
$$;

create or replace function web.parq_borrar_semana(p_dia date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l date := date_trunc('week', p_dia::timestamp)::date; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  with d as (
    delete from web.parq_agenda where dia between l and l + 6 and dia >= web.parq_hoy() and tipo in ('turno', 'libre')
      and not web.parq_dia_pagado(persona, dia)
      and (tipo = 'libre' or dia + inicia > now() at time zone 'America/Bogota')
    returning *
  ) select jsonb_agg(to_jsonb(d)) into antes from d;
  -- Si solo quedó el segundo turno del día, pasa a ser el primero
  update web.parq_agenda a set orden = 1 where a.orden = 2 and a.dia between l and l + 6
    and not exists (select 1 from web.parq_agenda b where b.persona = a.persona and b.dia = a.dia and b.orden = 1);
  if antes is not null then perform web.parq_anotar('borrar horario', l::text, '', antes, null); end if;
  return web.parq_semana(p_dia);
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
  -- Lo ya agendado de hoy en adelante toma las horas nuevas (menos lo ya pagado)
  update web.parq_agenda set horario = v, inicia = p_inicia, termina = p_termina
  where horario_id = p_id and dia >= web.parq_hoy() and not web.parq_dia_pagado(persona, dia);
end;
$$;

-- ---------- Reporte de la quincena: ver y enviar ----------
-- Vista previa (solo jefe del parqueadero). Mientras no se le haya pagado a la persona, muestra lo que hay ahora en Horarios
--   vinculo: ok · sin_ficha (no tiene ficha activa en Nómina) · otra_modalidad (su ficha no es Por turno)
create or replace function web.parq_quincena(p_anio int, p_mes int, p_quincena int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare x record; r web.parq_reportes_quincena; v_filas jsonb;
begin
  if not coalesce(web.es_jefe('parqueadero'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.nom_fechas(p_anio, p_mes, p_quincena);
  select * into r from web.parq_reportes_quincena q where q.anio = p_anio and q.mes = p_mes and q.quincena = p_quincena;
  with ahora as (select * from web.parq_turnos_entre(x.desde, x.hasta)),
  det as (select * from web.parq_reportes_detalle where reporte_id = r.id),
  -- de cada persona: lo pagado si ya se le pagó; si no, lo de ahora
  cuentas as (
    select dd.persona, dd.d, dd.n, dd.c1, dd.c2, dd.f, dd.l, dd.v, dd.p, dd.otros, dd.turnos, dd.lista, true as pagado, dd.empleado_id, false as cambio from det dd where dd.pagado_en is not null
    union all
    select g.persona, coalesce(a.d, 0), coalesce(a.n, 0), coalesce(a.c1, 0), coalesce(a.c2, 0), coalesce(a.f, 0), coalesce(a.l, 0), coalesce(a.v, 0), coalesce(a.p, 0),
      coalesce(a.otros, 0), coalesce(a.turnos, 0), coalesce(a.lista, '[]'::jsonb), false, null::uuid,
      r.id is not null and coalesce(dd.lista, '[]'::jsonb) <> coalesce(a.lista, '[]'::jsonb)
    from (select pf.id as persona from web.perfiles pf where pf.activo and pf.rol = 'empleado' and pf.apps && array['parqueadero', 'celador']
      union select ah.persona from ahora ah union select de.persona from det de) g
    left join ahora a on a.persona = g.persona left join det dd on dd.persona = g.persona
    where dd.pagado_en is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('persona', t.persona, 'nombre', t.nombre, 'd', t.d, 'n', t.n, 'c1', t.c1, 'c2', t.c2,
      'f', t.f, 'l', t.l, 'v', t.v, 'p', t.p, 'otros', t.otros, 'turnos', t.turnos, 'lista', t.lista, 'cambio', t.cambio, 'pagado', t.pagado,
      'vinculo', case when t.pagado then 'ok' when t.tipo is null then 'sin_ficha' when t.tipo <> 'por_turno' then 'otra_modalidad' else 'ok' end,
      'valor', t.valor, 'total', t.turnos * t.valor) order by t.nombre, t.persona), '[]'::jsonb) into v_filas
  from (
    select c.*, coalesce(pf.nombre, (select a.nombre from ahora a where a.persona = c.persona), (select de.persona_nombre from det de where de.persona = c.persona), '') as nombre,
      e.tipo_contrato as tipo, case when c.pagado then liq.valor_turno_aplicado when e.tipo_contrato = 'por_turno' then round(e.valor_turno)::bigint end as valor
    from cuentas c left join web.perfiles pf on pf.id = c.persona
    left join web.nom_empleados e on not c.pagado and e.cedula = pf.cedula and e.activo and web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula)
    left join web.nomina_liquidaciones liq on c.pagado and liq.empleado_id = c.empleado_id and liq.quincena_id = r.nomina_quincena_id
  ) t;
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'quincena', p_quincena, 'desde', x.desde, 'hasta', x.hasta,
    'reporte', case when r.id is not null then jsonb_build_object('estado', r.estado, 'enviado_en', r.enviado_en, 'enviado_por', r.enviado_por_nombre, 'veces', r.veces, 'pagado_en', r.pagado_en) end,
    'filas', v_filas);
end $$;

-- Enviar, o volver a enviar mientras no esté pagado. p_turnos: los que vio en pantalla; si ya son otros, no se envía
create or replace function web.parq_enviar_quincena(p_anio int, p_mes int, p_quincena int, p_turnos int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x record; r web.parq_reportes_quincena; v_hay int;
begin
  if not coalesce(web.es_jefe('parqueadero'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.nom_fechas(p_anio, p_mes, p_quincena);
  insert into web.parq_reportes_quincena (anio, mes, quincena, desde, hasta, veces) values (p_anio, p_mes, p_quincena, x.desde, x.hasta, 0)
  on conflict (anio, mes, quincena) do nothing;
  select * into r from web.parq_reportes_quincena q where q.anio = p_anio and q.mes = p_mes and q.quincena = p_quincena for update;
  if r.estado = 'pagado' then raise exception 'REPORTE_PAGADO'; end if;
  -- A quien ya se le pagó se le respeta lo que se pagó; lo demás se reemplaza completo
  delete from web.parq_reportes_detalle where reporte_id = r.id and pagado_en is null;
  insert into web.parq_reportes_detalle (reporte_id, persona, persona_nombre, empleado_id, d, n, c1, c2, f, l, v, p, otros, turnos, lista)
  select r.id, t.persona, coalesce(pf.nombre, t.nombre), e.id, t.d, t.n, t.c1, t.c2, t.f, t.l, t.v, t.p, t.otros, t.turnos, t.lista
  from web.parq_turnos_entre(x.desde, x.hasta) t left join web.perfiles pf on pf.id = t.persona left join web.nom_empleados e on e.cedula = pf.cedula
  on conflict (reporte_id, persona) do nothing;
  select coalesce(sum(de.turnos), 0) into v_hay from web.parq_reportes_detalle de where de.reporte_id = r.id;
  if v_hay = 0 then raise exception 'SIN_TURNOS'; end if;
  if v_hay is distinct from p_turnos then raise exception 'VALORES_CAMBIARON'; end if;
  update web.parq_reportes_quincena set enviado_por = auth.uid(), enviado_por_nombre = web.parq_yo(), enviado_en = now(), veces = veces + 1 where id = r.id;
  perform web.parq_anotar(case when r.veces = 0 then 'enviar quincena' else 'reenviar quincena' end, format('%s-%s-%sQ', p_anio, p_mes, p_quincena), '', null, jsonb_build_object('turnos', v_hay));
  return web.parq_quincena(p_anio, p_mes, p_quincena);
end $$;

-- ---------- Nómina: lo reportado de una persona ----------
create or replace function web.nom_reporte(e web.nom_empleados, p_anio int, p_mes int, p_quincena int)
returns web.parq_reportes_detalle language sql stable security definer set search_path = '' as $$
  select de.* from web.parq_reportes_detalle de join web.parq_reportes_quincena r on r.id = de.reporte_id
  where r.anio = p_anio and r.mes = p_mes and r.quincena = p_quincena
    and (de.empleado_id = e.id or de.persona = (select pf.id from web.perfiles pf where pf.cedula = e.cedula))
  order by de.empleado_id is not distinct from e.id desc limit 1;
$$;

-- null = no se ha enviado la quincena. Si se envió y no aparece, son 0 turnos. cambio = Horarios ya no es igual a lo enviado
create or replace function web.nom_reporte_json(e web.nom_empleados, p_anio int, p_mes int, p_quincena int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r web.parq_reportes_quincena; d web.parq_reportes_detalle; v_ahora jsonb;
begin
  select * into r from web.parq_reportes_quincena q where q.anio = p_anio and q.mes = p_mes and q.quincena = p_quincena;
  if r.id is null then return null; end if;
  select * into d from web.nom_reporte(e, p_anio, p_mes, p_quincena);
  select t.lista into v_ahora from web.parq_turnos_entre(r.desde, r.hasta) t where t.persona = (select p.id from web.perfiles p where p.cedula = e.cedula);
  return jsonb_build_object('enviado_en', r.enviado_en, 'enviado_por', r.enviado_por_nombre, 'turnos', coalesce(d.turnos, 0),
    'd', coalesce(d.d, 0), 'n', coalesce(d.n, 0), 'c1', coalesce(d.c1, 0), 'c2', coalesce(d.c2, 0), 'f', coalesce(d.f, 0), 'otros', coalesce(d.otros, 0),
    'lista', coalesce(d.lista, '[]'::jsonb), 'cambio', coalesce(d.lista, '[]'::jsonb) <> coalesce(v_ahora, '[]'::jsonb));
end $$;

-- Pago plano: turnos × valor ± ajuste. Sin auxilio, recargos, extras, salud, pensión ni préstamo.
-- El mismo cálculo está en js/nomina/calculo.js: si cambia uno, cambia el otro.
create or replace function web.nom_calcular_turnos(p_turnos int, p_valor numeric, p_ajuste bigint) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('turnos', p_turnos, 'valor_turno', round(p_valor)::bigint, 'sueldo_mensual', null, 'sueldo', s.v, 'subtotal', s.v, 'dias', null, 'valor_diario', null,
    'ajuste', p_ajuste, 'transporte', 0, 'bono', 0, 'otros', 0, 'salud', 0, 'pension', 0, 'salud_pct', 0, 'pension_pct', 0, 'prestamo', 0,
    'descuentos', greatest(-p_ajuste, 0), 'neto', s.v + p_ajuste)
  from (select p_turnos * round(p_valor)::bigint as v) s;
$$;

-- Ajuste a mano de esta quincena, con su nota. p: {empleado_id, anio, mes, quincena, ajuste (negativo = descuento), nota}
create or replace function web.nom_guardar_ajuste(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare l web.nomina_liquidaciones; v_ajuste bigint; v_nota text := left(trim(coalesce(p->>'nota', '')), 120);
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p->>'ajuste', '') !~ '^(-?[0-9]{1,8})?$' then raise exception 'VALOR_NO_VALIDO'; end if;
  v_ajuste := coalesce(nullif(p->>'ajuste', '')::bigint, 0);
  if v_ajuste <> 0 and v_nota = '' then raise exception 'FALTA_NOTA'; end if;
  l := web.nom_fila_quincena(p);
  if (select tipo_contrato from web.nom_empleados where id = l.empleado_id) <> 'por_turno' then raise exception 'SOLO_POR_TURNO'; end if;
  update web.nomina_liquidaciones set ajuste_manual = v_ajuste, nota = v_nota, actualizado_en = now() where id = l.id;
  if v_ajuste is distinct from l.ajuste_manual then
    perform web.nom_anotar('ajuste', l.empleado_id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'),
      jsonb_build_object('ajuste', l.ajuste_manual, 'nota', l.nota), jsonb_build_object('ajuste', v_ajuste, 'nota', v_nota));
  end if;
end $$;

-- Paga a una persona por turno: la llama nom_marcar_pagado, que ya revisó permiso, fecha, método y que no esté pagada
create or replace function web.nom_pagar_turnos(p_liquidacion uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l web.nomina_liquidaciones; e web.nom_empleados; r web.parq_reportes_quincena; d web.parq_reportes_detalle; x record; c jsonb; v_falta boolean;
  v_a int := (p->>'anio')::int; v_m int := (p->>'mes')::int; v_q int := (p->>'quincena')::int;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into r from web.parq_reportes_quincena q where q.anio = v_a and q.mes = v_m and q.quincena = v_q for update; -- nadie lo reenvía mientras se paga
  if r.id is null then raise exception 'FALTA_REPORTE'; end if;
  select * into l from web.nomina_liquidaciones where id = p_liquidacion for update;
  if l.pagado_en is not null then raise exception 'YA_PAGADO'; end if;
  select * into e from web.nom_empleados where id = l.empleado_id;
  select * into x from web.nom_fechas(v_a, v_m, v_q);
  select * into d from web.nom_reporte(e, v_a, v_m, v_q);
  if coalesce(d.turnos, 0) <= 0 then raise exception 'FALTAN_TURNOS'; end if;
  if d.pagado_en is not null then raise exception 'YA_PAGADO'; end if;
  if round(e.valor_turno) <= 0 then raise exception 'FALTA_VALOR_TURNO'; end if;
  c := web.nom_calcular_turnos(d.turnos, e.valor_turno, l.ajuste_manual);
  if (c->>'neto')::bigint <= 0 then raise exception 'NETO_NO_VALIDO'; end if;
  if p->>'neto' is distinct from c->>'neto' then raise exception 'VALORES_CAMBIARON'; end if;

  update web.nomina_liquidaciones set
    turnos = d.turnos, valor_turno_aplicado = (c->>'valor_turno')::bigint, dias_trabajados = 0, anticipo_descuento = 0,
    valor_devengado = (c->>'subtotal')::bigint + greatest(l.ajuste_manual, 0), valor_deducciones = (c->>'descuentos')::bigint, neto_pagar = (c->>'neto')::bigint,
    fecha_pago = (p->>'fecha_pago')::date, metodo_pago = p->>'metodo_pago', pagado_en = now(), pagado_por = auth.uid(),
    snapshot = c || jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo, 'puestos', e.puestos, 'tipo', 'por_turno',
      'nota', l.nota, 'fecha_programada', x.pago, 'fecha_pago', p->>'fecha_pago', 'metodo_pago', p->>'metodo_pago', 'desde', x.desde, 'hasta', x.hasta,
      'd', d.d, 'n', d.n, 'c1', d.c1, 'c2', d.c2, 'f', d.f, 'lista', d.lista),
    actualizado_en = now()
  where id = l.id returning * into l;
  update web.parq_reportes_detalle set pagado_en = now(), empleado_id = e.id where reporte_id = r.id and persona = d.persona;
  -- El reporte queda pagado cuando ya no falta nadie por turno
  v_falta := exists (select 1 from web.parq_reportes_detalle y join web.perfiles pf on pf.id = y.persona
    join web.nom_empleados o on o.cedula = pf.cedula and o.activo and o.tipo_contrato = 'por_turno' and web.nom_registrado(o.cedula) and not web.nom_excluido(o.cedula)
    where y.reporte_id = r.id and y.pagado_en is null and y.turnos > 0);
  update web.parq_reportes_quincena set nomina_quincena_id = l.quincena_id,
    estado = case when v_falta then 'enviado' else 'pagado' end, pagado_en = case when v_falta then null else now() end where id = r.id;
  perform web.nom_anotar('pagar', e.id, format('%s-%s-%sQ', v_a, v_m, v_q), null, l.snapshot);
  return jsonb_build_object('pagado', true, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot);
end $$;

-- ---------- Nómina: las de siempre, con Por turno. Fijo, diario y temporal se calculan igual que antes ----------
create or replace function web.nom_guardar_empleado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id       uuid := nullif(p->>'id', '')::uuid;
  v_antes    jsonb;
  v          web.nom_empleados;
  v_nombre   text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced      text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel      text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_cuenta   text := regexp_replace(coalesce(p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_numcta   text := regexp_replace(coalesce(p->>'numero_cuenta', p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_pago     text := coalesce(nullif(p->>'forma_pago', ''), 'banco');
  v_medio    text := nullif(p->>'medio_pago', '');
  v_tipo     text := coalesce(p->>'tipo_cuenta', '');
  v_per      text := coalesce(nullif(p->>'periodo', ''), 'quincenal');
  v_arl      smallint := nullif(p->>'arl_riesgo', '')::smallint;
  v_activo   boolean := coalesce((p->>'activo')::boolean, true);
  v_contrato text := coalesce(nullif(p->>'tipo_contrato', ''), 'fijo');
  v_zona     text := coalesce(nullif(p->>'zona_trabajo', ''), 'administracion');
  v_fini     date := nullif(p->>'fecha_inicio', '')::date;
  v_ffin     date := nullif(p->>'fecha_fin', '')::date;
  v_correo   text := lower(trim(coalesce(p->>'correo', '')));
  v_hoy      date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 3 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if length(v_cuenta) > 24 or length(v_numcta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;
  if length(v_correo) > 120 or (v_correo <> '' and v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then raise exception 'CORREO_NO_VALIDO'; end if;
  if v_pago not in ('banco', 'daviplata', 'nequi', 'efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_tipo not in ('', 'ahorros', 'corriente') then raise exception 'PAGO_NO_VALIDO'; end if;
  if coalesce(p->>'valor_turno', '') !~ '^([0-9]{1,8})?$' then raise exception 'VALOR_NO_VALIDO'; end if;
  if v_per not in ('quincenal', 'mensual') then raise exception 'PERIODO_NO_VALIDO'; end if;
  if v_arl is not null and v_arl not between 1 and 5 then raise exception 'ARL_NO_VALIDA'; end if;
  if v_contrato not in ('fijo', 'diario', 'proyecto', 'por_turno') then raise exception 'CONTRATO_NO_VALIDO'; end if;
  if v_zona not in ('parqueadero', 'llenadero', 'remisiones', 'proyecto', 'administracion') then raise exception 'ZONA_NO_VALIDA'; end if;
  if v_medio is not null and v_medio not in ('Bancolombia', 'Nequi', 'Daviplata', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_contrato = 'proyecto' and v_fini is not null and v_ffin is not null and v_ffin < v_fini then raise exception 'FECHAS_NO_VALIDAS'; end if;

  if v_id is null then
    insert into web.nom_empleados (nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
      forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro,
      tipo_contrato, zona_trabajo, auxilio_transporte, aplica_seguridad_social, bono_fijo_mensual, tarifa_diaria,
      nombre_proyecto, fecha_inicio, fecha_fin, medio_pago, numero_cuenta, correo, bono_junto, valor_turno)
    values (v_nombre, v_ced, left(trim(coalesce(p->>'cargo', '')), 60), v_tel, nullif(p->>'fecha_ingreso', '')::date, v_per,
      web.nom_valor(p->>'salario'), web.nom_valor(p->>'bono'), (p->>'bono_salarial')::boolean,
      v_pago, left(trim(coalesce(p->>'banco', '')), 40), v_tipo, v_cuenta,
      left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60), left(trim(coalesce(p->>'caja', '')), 60),
      v_arl, left(trim(coalesce(p->>'nota', '')), 300), coalesce((p->>'por_confirmar')::boolean, false),
      v_activo, case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      v_contrato, v_zona, coalesce((p->>'auxilio_transporte')::boolean, false),
      coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato not in ('diario', 'por_turno')),
      coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0), coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      left(trim(coalesce(p->>'nombre_proyecto', '')), 120), v_fini, v_ffin, v_medio, v_numcta, v_correo, coalesce((p->>'bono_junto')::boolean, false),
      coalesce(nullif(p->>'valor_turno', '')::numeric, 80000))
    returning * into v;
  else
    select to_jsonb(e) into v_antes from web.nom_empleados e where e.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.nom_empleados set
      nombre = v_nombre, cedula = v_ced, cargo = left(trim(coalesce(p->>'cargo', '')), 60), telefono = v_tel,
      fecha_ingreso = nullif(p->>'fecha_ingreso', '')::date, periodo = v_per,
      salario = web.nom_valor(p->>'salario'), bono = web.nom_valor(p->>'bono'), bono_salarial = (p->>'bono_salarial')::boolean,
      forma_pago = v_pago, banco = left(trim(coalesce(p->>'banco', '')), 40), tipo_cuenta = v_tipo, cuenta = v_cuenta,
      eps = left(trim(coalesce(p->>'eps', '')), 60), pension = left(trim(coalesce(p->>'pension', '')), 60),
      caja = left(trim(coalesce(p->>'caja', '')), 60), arl_riesgo = v_arl, nota = left(trim(coalesce(p->>'nota', '')), 300),
      por_confirmar = coalesce((p->>'por_confirmar')::boolean, false), activo = v_activo,
      retiro = case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      tipo_contrato = v_contrato, zona_trabajo = v_zona,
      auxilio_transporte = coalesce((p->>'auxilio_transporte')::boolean, false),
      aplica_seguridad_social = coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato not in ('diario', 'por_turno')),
      bono_fijo_mensual = coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0),
      tarifa_diaria = coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      nombre_proyecto = left(trim(coalesce(p->>'nombre_proyecto', '')), 120),
      fecha_inicio = v_fini, fecha_fin = v_ffin, medio_pago = v_medio, numero_cuenta = v_numcta,
      valor_turno = coalesce(nullif(p->>'valor_turno', '')::numeric, web.nom_empleados.valor_turno), -- sin el dato, queda como está
      bono_junto = coalesce((p->>'bono_junto')::boolean, web.nom_empleados.bono_junto),
      correo = case when p ? 'correo' then v_correo else web.nom_empleados.correo end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.nom_anotar(case when v_antes is null then 'crear' else 'editar' end, v.id, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;

create or replace function web.nom_guardar_dias(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare l web.nomina_liquidaciones; e web.nom_empleados; f record; v_dias numeric; v_valor bigint;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  l := web.nom_fila_quincena(p);
  select * into e from web.nom_empleados where id = l.empleado_id;
  if e.tipo_contrato in ('fijo', 'por_turno') then raise exception 'SOLO_POR_DIAS'; end if;
  select * into f from web.nom_fechas((p->>'anio')::int, (p->>'mes')::int, (p->>'quincena')::int);
  if coalesce(p->>'dias', '') !~ '^([0-9]{1,2}([.][0-9]{1,2})?)?$' then raise exception 'DIAS_NO_VALIDOS'; end if;
  v_dias := coalesce(nullif(p->>'dias', '')::numeric, 0);
  if v_dias > f.hasta - f.desde + 1 then raise exception 'DIAS_NO_VALIDOS'; end if;
  v_valor := nullif(web.nom_valor(p->>'valor_diario'), 0);
  if v_valor = round(e.tarifa_diaria) then v_valor := null; end if; -- igual al de la ficha: la sigue
  update web.nomina_liquidaciones set dias_trabajados = v_dias, dias_editados = true, valor_diario = v_valor,
    nota = left(trim(coalesce(p->>'nota', '')), 120), actualizado_en = now()
  where id = l.id;
  if v_valor is distinct from l.valor_diario then
    perform web.nom_anotar('valor_diario', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'),
      jsonb_build_object('valor_diario', l.valor_diario), jsonb_build_object('valor_diario', v_valor));
  end if;
end $$;

create or replace function web.nom_debe(e web.nom_empleados, p_hoy date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('anio', x.anio, 'mes', x.mes, 'quincena', x.quincena, 'pago', x.pago, 'vence', x.vence,
      'neto', case when e.tipo_contrato = 'por_turno'
        then (web.nom_calcular_turnos(coalesce((web.nom_reporte(e, x.anio, x.mes, x.quincena)).turnos, 0), e.valor_turno, x.ajuste)->>'neto')::bigint
        else (web.nom_calcular(e, coalesce(x.dias, 0), x.valor_diario, 0, e.bono_junto, web.nom_valores_en(x.hasta))->>'neto')::bigint end) order by x.pago), '[]'::jsonb)
  from (
    select c.anio, c.mes, c.quincena, f.hasta, f.pago, l.valor_diario, coalesce(l.ajuste_manual, 0) as ajuste,
      case when c.quincena = 1 then (web.nom_fechas(c.anio, c.mes, 2)).pago else (make_date(c.anio, c.mes, 15) + interval '1 month')::date end as vence,
      case when e.tipo_contrato = 'fijo' then null
           -- por turno: los reportados; si no se ha enviado, los de Horarios (solo para saber si se le debe algo)
           when e.tipo_contrato = 'por_turno' then coalesce((web.nom_reporte(e, c.anio, c.mes, c.quincena)).turnos,
             (select sum(t.turnos) from web.parq_turnos_entre(f.desde, f.hasta) t join web.perfiles p on p.id = t.persona where p.cedula = e.cedula))
           when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados
           else web.nom_dias_defecto(e, f.desde, f.hasta) end as dias
    from (select extract(year from g)::int as anio, extract(month from g)::int as mes, n as quincena
          from generate_series(timestamp '2026-12-01', p_hoy::timestamp, interval '1 month') g cross join generate_series(1, 2) n) c
    cross join lateral web.nom_fechas(c.anio, c.mes, c.quincena) f
    left join web.nomina_quincenas q on q.anio = c.anio and q.mes = c.mes and q.quincena = c.quincena
    left join web.nomina_liquidaciones l on l.quincena_id = q.id and l.empleado_id = e.id
    where f.pago between date '2026-12-30' and p_hoy and l.pagado_en is null
      -- no se le debe lo de antes de entrar (si no tiene fecha de ingreso, lo de antes de registrarlo)
      and f.hasta >= coalesce(e.fecha_ingreso, (e.creado_en at time zone 'America/Bogota')::date)
  ) x
  -- Por días: si ya pasó la siguiente fecha y no tiene días, es que no trabajó esa quincena
  where e.tipo_contrato = 'fijo' or x.dias > 0 or x.vence > p_hoy;
$$;

create or replace function web.nom_quincena(p_anio int, p_mes int, p_quincena int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f record; v_hoy date := (now() at time zone 'America/Bogota')::date; par web.nomina_valores;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into f from web.nom_fechas(p_anio, p_mes, p_quincena);
  par := web.nom_valores_en(f.hasta);
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'quincena', p_quincena,
    'desde', f.desde, 'hasta', f.hasta, 'pago', f.pago,
    'parametros', jsonb_build_object('desde', par.desde, 'smmlv', par.smmlv, 'auxilio_mensual', par.auxilio_mensual,
        'auxilio_tope', par.auxilio_tope, 'salud_pct', par.salud_pct, 'pension_pct', par.pension_pct),
    'filas', (select coalesce(jsonb_agg(jsonb_build_object(
        'empleado_id', e.id, 'debe', case when e.activo and web.nom_registrado(e.cedula) then web.nom_debe(e, v_hoy) else '[]'::jsonb end, 'nombre', e.nombre, 'cedula', e.cedula, 'puestos', e.puestos,
        'tipo', e.tipo_contrato, 'periodo', e.periodo, 'correo', coalesce(nullif(e.correo, ''), (select p.correo from web.perfiles p where p.cedula = e.cedula), ''), 'telefono', e.telefono, 'medio_pago', e.medio_pago,
        'numero_cuenta', e.numero_cuenta, 'salario', case when e.tipo_contrato = 'fijo' and e.salario = 0 then par.smmlv else e.salario end, 'es_minimo', e.tipo_contrato = 'fijo' and e.salario = 0, 'tarifa_diaria', round(e.tarifa_diaria),
        'bono', e.bono_fijo_mensual, 'bono_junto', e.bono_junto, 'bono_salarial', e.bono_salarial, 'auxilio', e.auxilio_transporte, 'seguridad', e.aplica_seguridad_social,
        'valor_turno', round(e.valor_turno), 'ajuste', coalesce(l.ajuste_manual, 0),
        'reporte', case when e.tipo_contrato = 'por_turno' and l.pagado_en is null then web.nom_reporte_json(e, p_anio, p_mes, p_quincena) end,
        'saldo_prestamo', case when e.tipo_contrato = 'por_turno' then coalesce((select sum(pr.saldo_pendiente) from web.nomina_prestamos pr where pr.empleado_id = e.id and pr.activo), 0) end,
        'dias', case when e.tipo_contrato in ('fijo', 'por_turno') then null
                     when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados
                     else web.nom_dias_defecto(e, f.desde, f.hasta) end,
        'valor_diario', l.valor_diario, 'nota', coalesce(l.nota, ''),
        'prestamo', case when e.tipo_contrato = 'por_turno' then 0 when l.detalle_json <> '{}'::jsonb then l.anticipo_descuento
                         else coalesce((select least(pr.valor_cuota, pr.saldo_pendiente) from web.nomina_prestamos pr
                           where pr.empleado_id = e.id and pr.activo and (pr.creado_en at time zone 'America/Bogota')::date <= f.hasta
                           order by pr.creado_en limit 1), 0) end,
        'pagado', l.pagado_en is not null, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot)
      order by e.nombre, e.id), '[]'::jsonb)
      from web.nom_empleados e
      left join web.nomina_liquidaciones l on l.empleado_id = e.id and l.quincena_id =
        (select q.id from web.nomina_quincenas q where q.anio = p_anio and q.mes = p_mes and q.quincena = p_quincena)
      where not web.nom_excluido(e.cedula)
        and (l.pagado_en is not null -- lo ya pagado se sigue viendo aunque la persona se haya ido
          or (e.activo and web.nom_registrado(e.cedula) and (e.fecha_ingreso is null or e.fecha_ingreso <= f.hasta)))));
end $$;

create or replace function web.nom_marcar_pagado(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l web.nomina_liquidaciones; e web.nom_empleados; par web.nomina_valores; pr web.nomina_prestamos; f record; c jsonb;
  v_dias numeric; v_prestamo bigint := web.nom_valor(p->>'prestamo'); v_fecha date := nullif(p->>'fecha_pago', '')::date;
  v_hoy date := (now() at time zone 'America/Bogota')::date; v_metodo text := p->>'metodo_pago'; v_cerrada boolean;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  if v_fecha is null or v_fecha > v_hoy or v_fecha < date '2020-01-01' then raise exception 'FECHA_PAGO_NO_VALIDA'; end if;
  if coalesce(v_metodo, '') not in ('Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  l := web.nom_fila_quincena(p);
  select * into e from web.nom_empleados where id = l.empleado_id for share;
  select * into f from web.nom_fechas((p->>'anio')::int, (p->>'mes')::int, (p->>'quincena')::int);
  if e.tipo_contrato = 'por_turno' then return web.nom_pagar_turnos(l.id, p); end if; -- pago plano, aparte
  par := web.nom_valores_en(f.hasta);
  if e.tipo_contrato <> 'fijo' then -- el fijo sin sueldo propio gana el mínimo
    if coalesce(l.valor_diario, e.tarifa_diaria, 0) <= 0 then raise exception 'FALTA_VALOR_DIARIO'; end if;
    v_dias := case when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados else web.nom_dias_defecto(e, f.desde, f.hasta) end;
    if v_dias <= 0 then raise exception 'FALTAN_DIAS'; end if;
  end if;
  c := web.nom_calcular(e, coalesce(v_dias, 0), l.valor_diario, v_prestamo, coalesce((p->>'con_bono')::boolean, e.bono_junto), par);
  if (c->>'neto')::bigint <= 0 then raise exception 'NETO_NO_VALIDO'; end if;
  if (c->>'neto')::bigint is distinct from web.nom_valor(p->>'neto') then raise exception 'VALORES_CAMBIARON'; end if;

  -- La cuota baja el saldo del préstamo (salvo que esa quincena ya se hubiera cerrado con el sistema anterior)
  select estado = 'cerrada' into v_cerrada from web.nomina_quincenas where id = l.quincena_id;
  if v_prestamo > 0 and not v_cerrada then
    select * into pr from web.nomina_prestamos where empleado_id = e.id and activo order by creado_en limit 1 for update;
    if pr.id is not null then
      if v_prestamo > pr.saldo_pendiente then raise exception 'PRESTAMO_MAYOR'; end if;
      update web.nomina_prestamos set cuotas_pagadas = cuotas_pagadas + 1, saldo_pendiente = saldo_pendiente - v_prestamo,
        activo = saldo_pendiente - v_prestamo > 0 where id = pr.id;
    end if;
  end if;

  update web.nomina_liquidaciones set
    dias_trabajados = case when e.tipo_contrato = 'fijo' then 15 else v_dias end,
    anticipo_descuento = v_prestamo,
    valor_devengado = (c->>'subtotal')::bigint + (c->>'transporte')::bigint + (c->>'bono')::bigint, valor_deducciones = (c->>'descuentos')::bigint,
    neto_pagar = (c->>'neto')::bigint, fecha_pago = v_fecha, metodo_pago = v_metodo, pagado_en = now(), pagado_por = auth.uid(),
    snapshot = c || jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo, 'puestos', e.puestos,
      'tipo', e.tipo_contrato, 'nota', l.nota, 'fecha_programada', f.pago, 'fecha_pago', v_fecha,
      'metodo_pago', v_metodo, 'parametros_aplicados', to_jsonb(par) - 'creado_por' - 'creado_en' - 'nota'),
    actualizado_en = now()
  where id = l.id returning * into l;
  perform web.nom_anotar('pagar', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'), null, l.snapshot);
  return jsonb_build_object('pagado', true, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot);
end $$;

-- ---------- Usuarios: modalidad de pago de una persona ----------
-- El administrador y el gerente de Nómina, de cualquiera; el gerente del parqueadero, de sus empleados y celadores
create or replace function web.puede_pago_usuario(p_persona uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.perfiles p where p.id = p_persona and p.rol <> 'admin'
    and (coalesce(web.es_jefe('nomina'), false) or (coalesce(web.es_jefe('parqueadero'), false) and p.rol = 'empleado' and p.apps && array['parqueadero', 'celador'])));
$$;

-- null = todavía no tiene ficha en Nómina. No dice salarios
create or replace function web.usuario_pago(p_persona uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.puede_pago_usuario(p_persona) then raise exception 'SIN_PERMISO'; end if;
  return (select jsonb_build_object('modalidad', e.tipo_contrato, 'valor_turno', round(e.valor_turno)) from web.nom_empleados e
    join web.perfiles p on p.cedula = e.cedula where p.id = p_persona and web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula));
end $$;

create or replace function web.usuario_guardar_pago(p_persona uuid, p_modalidad text, p_valor bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e web.nom_empleados; v_antes jsonb; v_ahora jsonb;
begin
  if not web.puede_pago_usuario(p_persona) then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p_modalidad, '') not in ('fijo', 'diario', 'proyecto', 'por_turno') then raise exception 'CONTRATO_NO_VALIDO'; end if;
  if p_valor is not null and p_valor not between 1 and 99999999 then raise exception 'VALOR_NO_VALIDO'; end if;
  select n.* into e from web.nom_empleados n join web.perfiles p on p.cedula = n.cedula
    where p.id = p_persona and web.nom_registrado(n.cedula) and not web.nom_excluido(n.cedula) for update of n;
  if e.id is null then raise exception 'SIN_FICHA'; end if;
  v_antes := jsonb_build_object('modalidad', e.tipo_contrato, 'valor_turno', round(e.valor_turno));
  update web.nom_empleados set tipo_contrato = p_modalidad, valor_turno = case when p_modalidad = 'por_turno' then coalesce(p_valor, valor_turno) else valor_turno end,
    actualizado_en = now()
  where id = e.id returning * into e;
  v_ahora := jsonb_build_object('modalidad', e.tipo_contrato, 'valor_turno', round(e.valor_turno));
  if v_antes <> v_ahora then perform web.nom_anotar('modalidad', e.id, 'Desde Usuarios', v_antes, v_ahora); end if;
  return v_ahora;
end $$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function web.parq_dia_pagado(uuid, date), web.parq_agenda_candado(), web.parq_codigo(web.parq_agenda), web.parq_turnos_entre(date, date),
  web.nom_reporte(web.nom_empleados, int, int, int), web.nom_reporte_json(web.nom_empleados, int, int, int), web.nom_calcular_turnos(int, numeric, bigint),
  web.nom_pagar_turnos(uuid, jsonb), web.nom_debe(web.nom_empleados, date), web.puede_pago_usuario(uuid) from public, anon, authenticated;
revoke all on function web.parq_semana(date), web.parq_agendar(uuid, date, text, uuid, text, text, boolean, text), web.parq_agendar_segundo(uuid, date, uuid, text, text, boolean),
  web.parq_copiar_semana(date), web.parq_borrar_semana(date), web.parq_guardar_horario(uuid, text, time, time),
  web.parq_quincena(int, int, int), web.parq_enviar_quincena(int, int, int, int),
  web.nom_guardar_ajuste(jsonb), web.nom_guardar_empleado(jsonb), web.nom_guardar_dias(jsonb), web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb),
  web.usuario_pago(uuid), web.usuario_guardar_pago(uuid, text, bigint) from public, anon, authenticated;
grant execute on function web.parq_semana(date), web.parq_agendar(uuid, date, text, uuid, text, text, boolean, text), web.parq_agendar_segundo(uuid, date, uuid, text, text, boolean),
  web.parq_copiar_semana(date), web.parq_borrar_semana(date), web.parq_guardar_horario(uuid, text, time, time),
  web.parq_quincena(int, int, int), web.parq_enviar_quincena(int, int, int, int),
  web.nom_guardar_ajuste(jsonb), web.nom_guardar_empleado(jsonb), web.nom_guardar_dias(jsonb), web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb),
  web.usuario_pago(uuid), web.usuario_guardar_pago(uuid, text, bigint) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- Comprobación (solo lee): la columna "bien" debe decir true en todas las filas
-- ============================================================
select * from (values
  ('1 modalidad Por turno', (select pg_get_constraintdef(oid) like '%por_turno%' from pg_constraint where conname = 'nom_empleados_tipo_contrato_check' and conrelid = 'web.nom_empleados'::regclass),
    (select count(*) || ' personas por turno' from web.nom_empleados where tipo_contrato = 'por_turno')),
  ('2 valor del turno', (select column_default like '80000%' from information_schema.columns where table_schema = 'web' and table_name = 'nom_empleados' and column_name = 'valor_turno'), 'arranca en 80.000 y se cambia por persona'),
  ('3 dos turnos el mismo día', (select array_length(conkey, 1) = 3 from pg_constraint where conrelid = 'web.parq_agenda'::regclass and contype = 'p'), (select count(*) || ' días con doble turno' from web.parq_agenda where orden = 2)),
  ('4 reportes con seguridad por filas', (select bool_and(relrowsecurity) from pg_class where oid in ('web.parq_reportes_quincena'::regclass, 'web.parq_reportes_detalle'::regclass)), (select count(*) || ' reportes' from web.parq_reportes_quincena)),
  ('5 candado de lo pagado', exists (select 1 from pg_trigger where tgname = 'trg_parq_agenda_candado' and tgenabled <> 'D'), ''),
  ('6 una sola versión de cada función', (select count(*) = 4 from pg_proc where pronamespace = 'web'::regnamespace and proname in ('parq_agendar', 'parq_semana', 'nom_quincena', 'nom_marcar_pagado')), ''),
  ('7 permisos', (select has_function_privilege('authenticated', 'web.parq_enviar_quincena(int, int, int, int)', 'execute') and not has_function_privilege('anon', 'web.parq_enviar_quincena(int, int, int, int)', 'execute')
      and not has_function_privilege('authenticated', 'web.nom_pagar_turnos(uuid, jsonb)', 'execute') and not has_table_privilege('authenticated', 'web.parq_reportes_detalle', 'insert')), ''),
  ('8 empleados y celadores sin ficha en Nómina', true, coalesce((select string_agg(p.nombre, ', ') from web.perfiles p where p.activo and p.rol = 'empleado' and p.apps && array['parqueadero', 'celador']
      and not exists (select 1 from web.nom_empleados e where e.cedula = p.cedula)), 'ninguno'))
) as t(revision, bien, detalle);
