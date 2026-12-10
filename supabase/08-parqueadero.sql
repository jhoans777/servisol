-- ============================================================
-- Servisol Group · Parqueadero, etapa 1 (tablas en el esquema "web")
-- Ejecutar DESPUÉS de 06-gerentes.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Administrador y gerente del parqueadero: ven todo, cambian tarifas, manejan la
--     lista de mensualizados y corrigen o anulan cobros (queda anotado quién y por qué).
--   Empleado con el puesto "parqueadero": registra entradas y salidas; ve los carros
--     que están adentro y las salidas que él mismo registró.
--
-- La hora y el cobro los pone el servidor. Nadie escribe directo en las tablas:
-- todo pasa por las funciones de abajo, que revisan el permiso en cada llamada.
-- ============================================================

-- ---------- ¿Puede usar el parqueadero? ----------
create or replace function web.parq_puede()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from web.perfiles p
    where p.id = auth.uid() and p.activo and (p.rol = 'admin' or 'parqueadero' = any (p.apps))
  );
$$;

-- ---------- Tablas ----------
-- Carros que pagan por mes: entran y salen sin cobro
create table if not exists web.parq_mensuales (
  placa          text primary key check (placa ~ '^[A-Z0-9]{3,9}$'),
  empresa        text not null default '' check (length(empresa) <= 80),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);

-- Cada vez que un carro entra es una estadía
create table if not exists web.parq_estadias (
  id                 uuid primary key,
  placa              text not null check (placa ~ '^[A-Z0-9]{3,9}$'),
  tipo               text not null check (tipo in ('diario', 'mensual')),
  empresa            text not null default '' check (length(empresa) <= 80),
  nombre             text not null default '' check (length(nombre) <= 60),
  telefono           text not null default '' check (length(telefono) <= 20),
  estado             text not null default 'abierta' check (estado in ('abierta', 'cerrada', 'anulada')),
  entrada_en         timestamptz not null default now(),
  entrada_por        uuid not null,
  entrada_por_nombre text not null,
  salida_en          timestamptz,
  salida_por         uuid,
  salida_por_nombre  text,
  dias               int,
  horas              int,
  valor_dia          bigint,          -- tarifas que había al salir
  valor_hora         bigint,
  calculado          bigint,          -- lo que dio la cuenta
  cobrado            bigint check (cobrado is null or cobrado >= 0),   -- lo que se cobró de verdad
  medio              text check (medio is null or medio in ('Efectivo', 'Transferencia')),
  corregido          boolean not null default false,
  cobro_anulado      boolean not null default false
);
-- Un carro no puede estar adentro dos veces
create unique index if not exists parq_una_abierta on web.parq_estadias (placa) where estado = 'abierta';
create index if not exists parq_estadias_salida on web.parq_estadias (salida_en);

-- Tarifas (una sola fila). valor_hora empieza vacío: lo escribe el administrador en la app.
create table if not exists web.parq_config (
  id             boolean primary key default true check (id),
  valor_dia      bigint not null default 20000 check (valor_dia > 0),
  valor_hora     bigint check (valor_hora is null or valor_hora > 0),
  actualizado_en timestamptz not null default now()
);
insert into web.parq_config (id) values (true) on conflict (id) do nothing;

-- Quién cambió qué, y por qué
create table if not exists web.parq_auditoria (
  id         bigint generated always as identity primary key,
  cuando     timestamptz not null default now(),
  quien      uuid,
  quien_nombre text,
  accion     text not null,
  referencia text,
  motivo     text,
  antes      jsonb,
  despues    jsonb
);

-- ---------- Seguridad por filas: solo lectura ----------
alter table web.parq_mensuales enable row level security;
alter table web.parq_estadias  enable row level security;
alter table web.parq_config    enable row level security;
alter table web.parq_auditoria enable row level security;

drop policy if exists parq_mensuales_leer on web.parq_mensuales;
create policy parq_mensuales_leer on web.parq_mensuales for select to authenticated using (web.parq_puede());
drop policy if exists parq_config_leer on web.parq_config;
create policy parq_config_leer on web.parq_config for select to authenticated using (web.parq_puede());
drop policy if exists parq_estadias_leer on web.parq_estadias;
create policy parq_estadias_leer on web.parq_estadias for select to authenticated
  using (web.parq_puede() and (estado = 'abierta' or salida_por = auth.uid() or web.es_jefe('parqueadero')));
drop policy if exists parq_auditoria_leer on web.parq_auditoria;
create policy parq_auditoria_leer on web.parq_auditoria for select to authenticated using (web.es_jefe('parqueadero'));

revoke all on web.parq_mensuales, web.parq_estadias, web.parq_config, web.parq_auditoria from public, anon, authenticated;
grant select on web.parq_mensuales, web.parq_estadias, web.parq_config, web.parq_auditoria to authenticated;

-- ---------- Ayudas internas (no se pueden llamar desde la página) ----------
create or replace function web.parq_calcular(p_entrada timestamptz, p_salida timestamptz, p_dia bigint, p_hora bigint,
  out dias int, out horas int, out total bigint)
language plpgsql immutable set search_path = '' as $$
declare seg bigint := greatest(0, floor(extract(epoch from (p_salida - p_entrada))))::bigint;
begin
  dias := seg / 86400;
  horas := ceil((seg % 86400) / 3600.0);
  -- Desde las 10 horas ya se cobra el día (también con las horas que sobran tras un día)
  if seg % 86400 >= 36000 then dias := dias + 1; horas := 0; end if;
  if dias = 0 and horas = 0 then horas := 1; end if;
  total := dias * p_dia + case when horas = 0 then 0 else
    case when p_hora is null then null else least(horas * p_hora, p_dia) end end;
end;
$$;

create or replace function web.parq_yo() returns text
language sql stable security definer set search_path = '' as $$
  select nombre from web.perfiles where id = auth.uid();
$$;

create or replace function web.parq_anotar(p_accion text, p_ref text, p_motivo text, p_antes jsonb, p_despues jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into web.parq_auditoria (quien, quien_nombre, accion, referencia, motivo, antes, despues)
  values (auth.uid(), web.parq_yo(), p_accion, p_ref, p_motivo, p_antes, p_despues);
$$;

create or replace function web.parq_placa(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g');
begin
  if v !~ '^[A-Z0-9]{3,9}$' then raise exception 'PLACA_NO_VALIDA'; end if;
  return v;
end;
$$;

-- ---------- Entrada ----------
create or replace function web.parq_entrada(p_id uuid, p_placa text, p_nombre text default '', p_telefono text default '')
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  v_placa text;
  e web.parq_estadias;
  m web.parq_mensuales;
  es_mensual boolean;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  v_placa := web.parq_placa(p_placa);
  -- Si el celular repite el mismo envío, se devuelve lo que ya quedó guardado
  select * into e from web.parq_estadias where id = p_id;
  if found then
    if e.entrada_por = auth.uid() and e.placa = v_placa then return e; end if;
    raise exception 'REPETIDO';
  end if;
  select * into m from web.parq_mensuales where placa = v_placa;
  es_mensual := found;
  begin
    insert into web.parq_estadias (id, placa, tipo, empresa, nombre, telefono, entrada_por, entrada_por_nombre)
    values (p_id, v_placa, case when es_mensual then 'mensual' else 'diario' end, coalesce(m.empresa, ''),
      case when es_mensual then '' else left(trim(coalesce(p_nombre, '')), 60) end,
      case when es_mensual then '' else left(trim(coalesce(p_telefono, '')), 20) end,
      auth.uid(), web.parq_yo())
    returning * into e;
  exception when unique_violation then
    select * into e from web.parq_estadias where id = p_id and entrada_por = auth.uid() and placa = v_placa;
    if found then return e; end if;
    raise exception 'YA_ESTA_ADENTRO';
  end;
  return e;
end;
$$;

-- ---------- Cuánto debe un carro en este momento ----------
create or replace function web.parq_cotizar(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e web.parq_estadias; c web.parq_config; r record;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id and estado = 'abierta';
  if not found then raise exception 'YA_SALIO'; end if;
  select * into c from web.parq_config;
  select * into r from web.parq_calcular(e.entrada_en, now(), c.valor_dia, c.valor_hora);
  return jsonb_build_object('tipo', e.tipo, 'ahora', now(), 'dias', r.dias, 'horas', r.horas,
    'valor_dia', c.valor_dia, 'valor_hora', c.valor_hora,
    'total', case when e.tipo = 'mensual' then 0 else r.total end);
end;
$$;

-- ---------- Salida y cobro ----------
-- p_esperado: lo que el empleado vio en pantalla. Si ya cambió, se le avisa antes de cobrar.
-- p_valor y p_motivo: para cobrar un valor distinto; siempre con motivo y queda anotado.
create or replace function web.parq_salida(p_id uuid, p_esperado bigint default null, p_medio text default null,
  p_valor bigint default null, p_motivo text default null)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  e web.parq_estadias; antes jsonb; c web.parq_config; r record; v_cobro bigint;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if e.estado <> 'abierta' then
    if e.estado = 'cerrada' and e.salida_por = auth.uid() then return e; end if;
    raise exception 'YA_SALIO';
  end if;
  antes := to_jsonb(e);

  if e.tipo = 'mensual' then
    update web.parq_estadias set estado = 'cerrada', salida_en = now(), salida_por = auth.uid(),
      salida_por_nombre = web.parq_yo(), calculado = 0, cobrado = 0
    where id = p_id returning * into e;
    return e;
  end if;

  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia') then raise exception 'FALTA_MEDIO'; end if;
  select * into c from web.parq_config;
  select * into r from web.parq_calcular(e.entrada_en, now(), c.valor_dia, c.valor_hora);
  if p_valor is not null then
    if p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
    if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
    v_cobro := p_valor;
  else
    if r.total is null then raise exception 'FALTA_TARIFA'; end if;
    if p_esperado is distinct from r.total then raise exception 'VALOR_CAMBIO'; end if;
    v_cobro := r.total;
  end if;

  update web.parq_estadias set estado = 'cerrada', salida_en = now(), salida_por = auth.uid(),
    salida_por_nombre = web.parq_yo(), dias = r.dias, horas = r.horas, valor_dia = c.valor_dia,
    valor_hora = c.valor_hora, calculado = r.total, cobrado = v_cobro, medio = p_medio,
    corregido = (p_valor is not null)
  where id = p_id returning * into e;
  if p_valor is not null then
    perform web.parq_anotar('cobro con otro valor', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  end if;
  return e;
end;
$$;

-- ---------- Solo gerente o administrador ----------
create or replace function web.parq_corregir_cobro(p_id uuid, p_valor bigint, p_medio text, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_valor is null or p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia') then raise exception 'FALTA_MEDIO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'cerrada' or e.tipo <> 'diario' then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set cobrado = p_valor, medio = p_medio, corregido = true, cobro_anulado = false
  where id = p_id returning * into e;
  perform web.parq_anotar('corregir cobro', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  return e;
end;
$$;

create or replace function web.parq_anular_cobro(p_id uuid, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'cerrada' or e.tipo <> 'diario' then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set cobrado = 0, cobro_anulado = true where id = p_id returning * into e;
  perform web.parq_anotar('anular cobro', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  return e;
end;
$$;

-- Para cuando se registró una placa equivocada
create or replace function web.parq_anular_entrada(p_id uuid, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set estado = 'anulada' where id = p_id returning * into e;
  perform web.parq_anotar('anular entrada', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  return e;
end;
$$;

-- p_convertir: si el carro ya está adentro como diario, true = esta vez tampoco paga;
-- false = esta vez sí paga; sin decidir (null) = se pregunta en la pantalla.
create or replace function web.parq_guardar_mensual(p_placa text, p_empresa text, p_convertir boolean default null)
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare v_placa text; v_empresa text; m web.parq_mensuales; antes jsonb; e web.parq_estadias; e_antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  v_placa := web.parq_placa(p_placa);
  v_empresa := left(trim(coalesce(p_empresa, '')), 80);
  if v_empresa = '' then raise exception 'FALTA_EMPRESA'; end if;
  select * into e from web.parq_estadias where placa = v_placa and estado = 'abierta' and tipo = 'diario' for update;
  if found and p_convertir is null then raise exception 'ESTA_ADENTRO'; end if;
  select to_jsonb(x) into antes from web.parq_mensuales x where x.placa = v_placa;
  insert into web.parq_mensuales (placa, empresa, actualizado_por) values (v_placa, v_empresa, auth.uid())
  on conflict (placa) do update set empresa = excluded.empresa, actualizado_en = now(), actualizado_por = auth.uid()
  returning * into m;
  perform web.parq_anotar('guardar mensual', v_placa, null, antes, to_jsonb(m));
  if e.id is not null and p_convertir then
    e_antes := to_jsonb(e);
    update web.parq_estadias set tipo = 'mensual', empresa = v_empresa where id = e.id returning * into e;
    perform web.parq_anotar('pasar a mensual', e.id::text, null, e_antes, to_jsonb(e));
  end if;
  return m;
end;
$$;

create or replace function web.parq_quitar_mensual(p_placa text)
returns void
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  delete from web.parq_mensuales where placa = web.parq_placa(p_placa) returning * into m;
  if found then perform web.parq_anotar('quitar mensual', m.placa, null, to_jsonb(m), null); end if;
end;
$$;

create or replace function web.parq_guardar_tarifas(p_dia bigint, p_hora bigint)
returns web.parq_config
language plpgsql security definer set search_path = '' as $$
declare c web.parq_config; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_dia is null or p_dia <= 0 or p_hora is null or p_hora <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  select to_jsonb(x) into antes from web.parq_config x;
  update web.parq_config set valor_dia = p_dia, valor_hora = p_hora, actualizado_en = now() where id returning * into c;
  perform web.parq_anotar('cambiar tarifas', null, null, antes, to_jsonb(c));
  return c;
end;
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_puede(), web.parq_yo(), web.parq_placa(text), web.parq_anotar(text, text, text, jsonb, jsonb),
  web.parq_calcular(timestamptz, timestamptz, bigint, bigint),
  web.parq_entrada(uuid, text, text, text), web.parq_cotizar(uuid), web.parq_salida(uuid, bigint, text, bigint, text),
  web.parq_corregir_cobro(uuid, bigint, text, text), web.parq_anular_cobro(uuid, text), web.parq_anular_entrada(uuid, text),
  web.parq_guardar_mensual(text, text, boolean), web.parq_quitar_mensual(text), web.parq_guardar_tarifas(bigint, bigint)
  from public, anon, authenticated;
grant execute on function
  web.parq_puede(),
  web.parq_entrada(uuid, text, text, text), web.parq_cotizar(uuid), web.parq_salida(uuid, bigint, text, bigint, text),
  web.parq_corregir_cobro(uuid, bigint, text, text), web.parq_anular_cobro(uuid, text), web.parq_anular_entrada(uuid, text),
  web.parq_guardar_mensual(text, text, boolean), web.parq_quitar_mensual(text), web.parq_guardar_tarifas(bigint, bigint)
  to authenticated;

-- Que Supabase reconozca de una vez las funciones nuevas
notify pgrst, 'reload schema';
