-- ============================================================
-- Servisol Group · EDS Servi 10, etapa 1: bomberos, turnos y valores de nómina (esquema "web")
-- Ejecutar DESPUÉS de 06-gerentes.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Entran el administrador y el gerente que tenga el puesto "servi10" en Usuarios.
--   Los bomberos son solo una ficha: no necesitan cuenta y NO están en la Nómina general.
--   Turnos: cada uno con uno o dos tramos (turno partido). Las horas las calcula el servidor.
--   Valores de nómina (porcentajes, jornada, mínimo, auxilio): cada cambio es una fila nueva
--   "vigente desde" una fecha, así las quincenas viejas conservan los valores que tenían.
--   Nadie escribe directo en las tablas: todo pasa por las funciones de abajo, que revisan el
--   permiso y anotan quién cambió qué.
-- ============================================================

-- ---------- Tablas ----------
create table if not exists web.s10_bomberos (
  id                 uuid primary key default gen_random_uuid(),
  nombre             text not null check (length(nombre) between 2 and 80),
  cedula             text check (cedula is null or cedula ~ '^[0-9]{5,12}$'),
  telefono           text not null default '' check (telefono ~ '^[0-9]{0,15}$'),
  cargo              text not null default 'Bombero' check (length(cargo) <= 60),
  fecha_ingreso      date,
  salario            bigint not null default 0 check (salario between 0 and 99999999),  -- básico mensual
  auxilio_transporte boolean not null default true,
  medio_pago         text not null default 'Efectivo' check (medio_pago in ('Bancolombia', 'Nequi', 'Daviplata', 'Efectivo')),
  numero_cuenta      text not null default '' check (numero_cuenta ~ '^[0-9-]{0,24}$'),
  eps                text not null default '' check (length(eps) <= 60),
  pension            text not null default '' check (length(pension) <= 60),
  nota               text not null default '' check (length(nota) <= 300),
  activo             boolean not null default true,
  retiro             date,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now()
);
create unique index if not exists s10_bomberos_cedula on web.s10_bomberos (cedula) where cedula is not null;

create table if not exists web.s10_turnos (
  id         uuid primary key default gen_random_uuid(),
  codigo     text not null check (codigo ~ '^[A-Za-z0-9]{1,4}$'),     -- lo que se ve en el cuadro: 1, 2, 7…
  nombre     text not null default '' check (length(nombre) <= 40),
  tramos     jsonb not null,                                          -- [{"desde":"04:00","hasta":"12:00"}, …]
  horas      numeric(4,2) not null default 0,                         -- la calcula el servidor
  color      text not null default '#c8161d' check (color ~ '^#[0-9a-fA-F]{6}$'),
  orden      smallint not null default 0,
  activo     boolean not null default true,
  creado_en  timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index if not exists s10_turnos_codigo on web.s10_turnos (upper(codigo));

create table if not exists web.s10_parametros (
  desde            date primary key,                                   -- vigentes desde este día
  smmlv            bigint not null check (smmlv between 0 and 99999999),
  aux_transporte   bigint not null check (aux_transporte between 0 and 9999999),
  jornada_semanal  numeric(4,1) not null check (jornada_semanal between 1 and 60),
  nocturno_desde   smallint not null check (nocturno_desde between 0 and 23),   -- hora en que empieza lo nocturno
  nocturno_hasta   smallint not null check (nocturno_hasta between 0 and 23),   -- hora en que termina
  recargo_nocturno numeric(5,2) not null check (recargo_nocturno between 0 and 300),  -- porcentajes
  extra_diurna     numeric(5,2) not null check (extra_diurna between 0 and 300),
  extra_nocturna   numeric(5,2) not null check (extra_nocturna between 0 and 300),
  dominical        numeric(5,2) not null check (dominical between 0 and 300),       -- domingo y festivo
  salud            numeric(5,2) not null check (salud between 0 and 100),           -- descuento al empleado
  pension          numeric(5,2) not null check (pension between 0 and 100),
  nota             text not null default '' check (length(nota) <= 200),
  creado_por       uuid,
  creado_en        timestamptz not null default now()
);

create table if not exists web.s10_auditoria (
  id           bigint generated always as identity primary key,
  cuando       timestamptz not null default now(),
  quien        uuid,
  quien_nombre text,
  accion       text not null,
  objeto       text,
  motivo       text,
  antes        jsonb,
  despues      jsonb
);
create index if not exists s10_auditoria_cuando on web.s10_auditoria (cuando desc);

-- ---------- Seguridad por filas: solo lectura y solo jefes de Servi 10 ----------
alter table web.s10_bomberos   enable row level security;
alter table web.s10_turnos     enable row level security;
alter table web.s10_parametros enable row level security;
alter table web.s10_auditoria  enable row level security;

drop policy if exists s10_bomberos_leer on web.s10_bomberos;
create policy s10_bomberos_leer on web.s10_bomberos for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_turnos_leer on web.s10_turnos;
create policy s10_turnos_leer on web.s10_turnos for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_parametros_leer on web.s10_parametros;
create policy s10_parametros_leer on web.s10_parametros for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_auditoria_leer on web.s10_auditoria;
create policy s10_auditoria_leer on web.s10_auditoria for select to authenticated using (web.es_jefe('servi10'));

revoke all on web.s10_bomberos, web.s10_turnos, web.s10_parametros, web.s10_auditoria from public, anon, authenticated;
grant select on web.s10_bomberos, web.s10_turnos, web.s10_parametros, web.s10_auditoria to authenticated;

-- ---------- Ayudas internas ----------
create or replace function web.s10_anotar(p_accion text, p_objeto text, p_motivo text, p_antes jsonb, p_despues jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into web.s10_auditoria (quien, quien_nombre, accion, objeto, motivo, antes, despues)
  values (auth.uid(), (select nombre from web.perfiles where id = auth.uid()), p_accion, p_objeto, p_motivo, p_antes, p_despues);
$$;

-- '1.750.905' o 1750905 → 1750905. Vacío → 0. Otra cosa → error.
create or replace function web.s10_valor(t text) returns bigint
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(coalesce(t, ''), '[\s.$]', '', 'g');
begin
  if v = '' then return 0; end if;
  if v !~ '^[0-9]{1,8}$' then raise exception 'VALOR_NO_VALIDO'; end if;
  return v::bigint;
end $$;

-- '90', '90,5' o '90.5' → 90.5. Vacío u otra cosa → error.
create or replace function web.s10_pct(t text) returns numeric
language plpgsql immutable set search_path = '' as $$
declare v text := replace(trim(coalesce(t, '')), ',', '.');
begin
  if v !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' then raise exception 'PORCENTAJE_NO_VALIDO'; end if;
  return v::numeric;
end $$;

-- Revisa los tramos y devuelve las horas del turno (un tramo puede pasar la medianoche)
create or replace function web.s10_horas_tramos(p jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
declare t jsonb; d time; h time; total numeric := 0; m numeric;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) not between 1 and 2 then raise exception 'TRAMOS_NO_VALIDOS'; end if;
  for t in select * from jsonb_array_elements(p) loop
    if coalesce(t->>'desde', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(t->>'hasta', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'TRAMOS_NO_VALIDOS';
    end if;
    d := (t->>'desde')::time; h := (t->>'hasta')::time;
    if d = h then raise exception 'TRAMOS_NO_VALIDOS'; end if;
    m := extract(epoch from (h - d)) / 3600;
    if m < 0 then m := m + 24; end if;
    total := total + m;
  end loop;
  if total > 16 then raise exception 'TURNO_MUY_LARGO'; end if;
  return round(total, 2);
end $$;

revoke all on function web.s10_anotar(text, text, text, jsonb, jsonb), web.s10_valor(text), web.s10_pct(text), web.s10_horas_tramos(jsonb)
  from public, anon, authenticated;

-- ---------- Bomberos: crear o editar ----------
-- p: {id?, nombre, cedula, telefono, cargo, fecha_ingreso, salario, auxilio_transporte, medio_pago,
--     numero_cuenta, eps, pension, nota, activo, retiro}
create or replace function web.s10_guardar_bombero(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid := nullif(p->>'id', '')::uuid;
  v_antes  jsonb;
  v        web.s10_bomberos;
  v_nombre text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced    text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel    text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_medio  text := coalesce(nullif(p->>'medio_pago', ''), 'Efectivo');
  v_cuenta text := regexp_replace(coalesce(p->>'numero_cuenta', ''), '[^0-9-]', '', 'g');
  v_activo boolean := coalesce((p->>'activo')::boolean, true);
  v_hoy    date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if v_medio not in ('Bancolombia', 'Nequi', 'Daviplata', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_medio = 'Efectivo' then v_cuenta := ''; end if;
  if length(v_cuenta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;

  if v_id is null then
    insert into web.s10_bomberos (nombre, cedula, telefono, cargo, fecha_ingreso, salario, auxilio_transporte, medio_pago,
      numero_cuenta, eps, pension, nota, activo, retiro)
    values (v_nombre, v_ced, v_tel, coalesce(nullif(left(trim(coalesce(p->>'cargo', '')), 60), ''), 'Bombero'),
      nullif(p->>'fecha_ingreso', '')::date, web.s10_valor(p->>'salario'), coalesce((p->>'auxilio_transporte')::boolean, true),
      v_medio, v_cuenta, left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60),
      left(trim(coalesce(p->>'nota', '')), 300), v_activo,
      case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end)
    returning * into v;
  else
    select to_jsonb(b) into v_antes from web.s10_bomberos b where b.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.s10_bomberos set
      nombre = v_nombre, cedula = v_ced, telefono = v_tel,
      cargo = coalesce(nullif(left(trim(coalesce(p->>'cargo', '')), 60), ''), 'Bombero'),
      fecha_ingreso = nullif(p->>'fecha_ingreso', '')::date, salario = web.s10_valor(p->>'salario'),
      auxilio_transporte = coalesce((p->>'auxilio_transporte')::boolean, true),
      medio_pago = v_medio, numero_cuenta = v_cuenta,
      eps = left(trim(coalesce(p->>'eps', '')), 60), pension = left(trim(coalesce(p->>'pension', '')), 60),
      nota = left(trim(coalesce(p->>'nota', '')), 300), activo = v_activo,
      retiro = case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.s10_anotar(case when v_antes is null then 'crear_bombero' else 'editar_bombero' end, v.id::text, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;

-- Borrar: solo para fichas creadas por error (a quien se va se le marca "retirado")
create or replace function web.s10_eliminar_bombero(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_motivo text := trim(coalesce(p_motivo, ''));
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  delete from web.s10_bomberos b where b.id = p_id returning to_jsonb(b) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('eliminar_bombero', p_id::text, v_motivo, v_antes, null);
end $$;

-- ---------- Turnos: crear o editar ----------
-- p: {id?, codigo, nombre, tramos:[{desde,hasta}], color, orden, activo}
create or replace function web.s10_guardar_turno(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid := nullif(p->>'id', '')::uuid;
  v_antes jsonb;
  v       web.s10_turnos;
  v_cod   text := upper(trim(coalesce(p->>'codigo', '')));
  v_horas numeric;
  v_color text := coalesce(nullif(p->>'color', ''), '#c8161d');
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if v_cod !~ '^[A-Z0-9]{1,4}$' then raise exception 'CODIGO_NO_VALIDO'; end if;
  if v_cod in ('DES', 'VAC', 'INC', 'NR', 'PER') then raise exception 'CODIGO_RESERVADO'; end if;
  if v_color !~ '^#[0-9a-fA-F]{6}$' then v_color := '#c8161d'; end if;
  v_horas := web.s10_horas_tramos(p->'tramos');

  if v_id is null then
    insert into web.s10_turnos (codigo, nombre, tramos, horas, color, orden, activo)
    values (v_cod, left(trim(coalesce(p->>'nombre', '')), 40), p->'tramos', v_horas, v_color,
      coalesce(nullif(p->>'orden', '')::smallint, (select coalesce(max(orden), 0) + 1 from web.s10_turnos)),
      coalesce((p->>'activo')::boolean, true))
    returning * into v;
  else
    select to_jsonb(t) into v_antes from web.s10_turnos t where t.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.s10_turnos set
      codigo = v_cod, nombre = left(trim(coalesce(p->>'nombre', '')), 40), tramos = p->'tramos', horas = v_horas,
      color = v_color, orden = coalesce(nullif(p->>'orden', '')::smallint, orden),
      activo = coalesce((p->>'activo')::boolean, true), actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.s10_anotar(case when v_antes is null then 'crear_turno' else 'editar_turno' end, v.id::text, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CODIGO_REPETIDO';
end $$;

create or replace function web.s10_eliminar_turno(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  delete from web.s10_turnos t where t.id = p_id returning to_jsonb(t) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('eliminar_turno', p_id::text, null, v_antes, null);
end $$;

-- ---------- Valores de nómina: guardar los vigentes desde una fecha ----------
-- p: {desde, smmlv, aux_transporte, jornada_semanal, nocturno_desde, nocturno_hasta, recargo_nocturno,
--     extra_diurna, extra_nocturna, dominical, salud, pension, nota}
-- Si ya hay valores con esa misma fecha, se reemplazan; si no, se agrega una fila nueva.
create or replace function web.s10_guardar_parametros(p jsonb)
returns date language plpgsql security definer set search_path = '' as $$
declare
  v_desde date;
  v_antes jsonb;
  v       web.s10_parametros;
  v_nd    smallint; v_nh smallint;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  begin v_desde := (p->>'desde')::date; exception when others then raise exception 'FALTA_FECHA'; end;
  if v_desde is null then raise exception 'FALTA_FECHA'; end if;
  begin
    v_nd := (p->>'nocturno_desde')::smallint; v_nh := (p->>'nocturno_hasta')::smallint;
  exception when others then raise exception 'HORA_NO_VALIDA'; end;
  if v_nd is null or v_nh is null or v_nd not between 0 and 23 or v_nh not between 0 and 23 then raise exception 'HORA_NO_VALIDA'; end if;

  select to_jsonb(x) into v_antes from web.s10_parametros x where x.desde = v_desde;
  insert into web.s10_parametros as x (desde, smmlv, aux_transporte, jornada_semanal, nocturno_desde, nocturno_hasta,
    recargo_nocturno, extra_diurna, extra_nocturna, dominical, salud, pension, nota, creado_por)
  values (v_desde, web.s10_valor(p->>'smmlv'), web.s10_valor(p->>'aux_transporte'), web.s10_pct(p->>'jornada_semanal'),
    v_nd, v_nh, web.s10_pct(p->>'recargo_nocturno'), web.s10_pct(p->>'extra_diurna'), web.s10_pct(p->>'extra_nocturna'),
    web.s10_pct(p->>'dominical'), web.s10_pct(p->>'salud'), web.s10_pct(p->>'pension'),
    left(trim(coalesce(p->>'nota', '')), 200), auth.uid())
  on conflict (desde) do update set
    smmlv = excluded.smmlv, aux_transporte = excluded.aux_transporte, jornada_semanal = excluded.jornada_semanal,
    nocturno_desde = excluded.nocturno_desde, nocturno_hasta = excluded.nocturno_hasta,
    recargo_nocturno = excluded.recargo_nocturno, extra_diurna = excluded.extra_diurna, extra_nocturna = excluded.extra_nocturna,
    dominical = excluded.dominical, salud = excluded.salud, pension = excluded.pension, nota = excluded.nota,
    creado_por = excluded.creado_por, creado_en = now()
  returning * into v;
  if v.jornada_semanal < 1 or v.jornada_semanal > 60 then raise exception 'JORNADA_NO_VALIDA'; end if;
  perform web.s10_anotar(case when v_antes is null then 'crear_valores' else 'editar_valores' end, v_desde::text, null, v_antes, to_jsonb(v));
  return v.desde;
exception when check_violation then raise exception 'VALOR_FUERA_DE_RANGO';
end $$;

create or replace function web.s10_eliminar_parametros(p_desde date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if (select count(*) from web.s10_parametros) <= 1 then raise exception 'ULTIMOS_VALORES'; end if;
  delete from web.s10_parametros x where x.desde = p_desde returning to_jsonb(x) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('eliminar_valores', p_desde::text, null, v_antes, null);
end $$;

revoke all on function web.s10_guardar_bombero(jsonb), web.s10_eliminar_bombero(uuid, text),
  web.s10_guardar_turno(jsonb), web.s10_eliminar_turno(uuid),
  web.s10_guardar_parametros(jsonb), web.s10_eliminar_parametros(date) from public, anon;
grant execute on function web.s10_guardar_bombero(jsonb), web.s10_eliminar_bombero(uuid, text),
  web.s10_guardar_turno(jsonb), web.s10_eliminar_turno(uuid),
  web.s10_guardar_parametros(jsonb), web.s10_eliminar_parametros(date) to authenticated;

-- ---------- Datos iniciales (solo si las tablas están vacías) ----------
-- Turnos del cuadro actual de la estación (Excel "HORARIO", diciembre 2026)
insert into web.s10_turnos (codigo, nombre, tramos, horas, color, orden)
select x.codigo, x.nombre, x.tramos::jsonb, web.s10_horas_tramos(x.tramos::jsonb), x.color, x.orden
from (values
  ('1', 'Madrugada',     '[{"desde":"04:00","hasta":"12:00"}]', '#c8161d', 1),
  ('2', 'Tarde-noche',   '[{"desde":"14:00","hasta":"22:00"}]', '#1f1f1f', 2),
  ('3', 'Mañana',        '[{"desde":"06:00","hasta":"14:00"}]', '#e4572e', 3),
  ('4', 'Partido',       '[{"desde":"10:00","hasta":"14:00"},{"desde":"16:00","hasta":"20:00"}]', '#7a1016', 4),
  ('5', 'Medio día',     '[{"desde":"12:00","hasta":"20:00"}]', '#b8860b', 5),
  ('6', 'Temprano',      '[{"desde":"05:00","hasta":"13:00"}]', '#2f6f73', 6),
  ('7', 'Temprano largo','[{"desde":"05:00","hasta":"14:00"}]', '#5b2a86', 7),
  ('8', 'Medio Día Extendido', '[{"desde":"12:00","hasta":"22:00"}]', '#0066a6', 8)
) as x(codigo, nombre, tramos, color, orden)
where not exists (select 1 from web.s10_turnos);

-- Valores de ley vigentes en diciembre de 2026 (Ley 2466 de 2025 y decretos de salario mínimo 2026).
-- Revisar con el contador; se cambian desde la app (Servi 10 > Valores).
insert into web.s10_parametros (desde, smmlv, aux_transporte, jornada_semanal, nocturno_desde, nocturno_hasta,
  recargo_nocturno, extra_diurna, extra_nocturna, dominical, salud, pension, nota)
select date '2026-07-15', 1750905, 249095, 42, 19, 6, 35, 25, 75, 90, 4, 4, 'Valores iniciales (ley vigente a dic. 2026)'
where not exists (select 1 from web.s10_parametros);

notify pgrst, 'reload schema';
