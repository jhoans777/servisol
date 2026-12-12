-- ============================================================
-- Servisol Group · Remisiones, etapa 1 (tablas en el esquema "web")
-- Ejecutar DESPUÉS de 06-gerentes.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Conductor (empleado con el puesto "remisiones"): abre una salida con un vehículo, hace una
--     remisión por cliente y cierra la salida al volver. Ve solo lo suyo.
--   Gerente del puesto y administrador: ven todo, manejan vehículos, clientes y servicios,
--     corrigen kilometrajes y anulan (siempre con motivo; queda anotado quién).
--
-- Nadie escribe directo en las tablas: todo pasa por las funciones de abajo, que revisan el
-- permiso en cada llamada. El número de la remisión lo pone el servidor y no se repite.
-- La remisión es un documento interno: NO es factura electrónica de la DIAN.
-- ============================================================

-- ---------- ¿Puede usar remisiones? ----------
create or replace function web.rem_puede()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from web.perfiles p
    where p.id = auth.uid() and p.activo and (p.rol = 'admin' or 'remisiones' = any (p.apps))
  );
$$;

-- ---------- Tablas ----------
create table if not exists web.rem_vehiculos (
  placa       text primary key check (placa ~ '^[A-Z0-9]{3,9}$'),
  descripcion text not null default '' check (length(descripcion) <= 60),
  km          int not null default 0 check (km between 0 and 9999999),  -- último kilometraje conocido
  activo      boolean not null default true
);

create table if not exists web.rem_clientes (
  id        uuid primary key default gen_random_uuid(),
  nombre    text not null check (length(nombre) between 2 and 80),
  direccion text not null default '' check (length(direccion) <= 120),
  ciudad    text not null default 'Cartagena' check (length(ciudad) <= 60),
  telefono  text not null default '' check (length(telefono) <= 40),
  activo    boolean not null default true
);
create unique index if not exists rem_clientes_nombre on web.rem_clientes (lower(nombre));

create table if not exists web.rem_servicios (
  id     uuid primary key default gen_random_uuid(),
  nombre text not null check (length(nombre) between 2 and 80),
  unidad text not null default 'm³' check (length(unidad) between 1 and 12),
  activo boolean not null default true
);
create unique index if not exists rem_servicios_nombre on web.rem_servicios (lower(nombre));
insert into web.rem_servicios (nombre, unidad) select 'Suministro de agua', 'm³'
  where not exists (select 1 from web.rem_servicios);

-- Una salida: desde que el carro deja la base hasta que vuelve
create table if not exists web.rem_salidas (
  id               uuid primary key,
  conductor        uuid not null,
  conductor_nombre text not null,
  placa            text not null,
  servicio         text not null default '' check (length(servicio) <= 80),
  km_sugerido      int,                 -- lo que decía el sistema al salir
  km_inicial       int not null check (km_inicial between 0 and 9999999),
  km_final         int check (km_final between 0 and 9999999),
  salio_en         timestamptz not null,
  volvio_en        timestamptz,
  estado           text not null default 'abierta' check (estado in ('abierta', 'cerrada', 'anulada')),
  motivo           text not null default '',
  check (km_final is null or km_final >= km_inicial)
);
-- Una sola salida abierta por conductor y por vehículo
create unique index if not exists rem_una_por_conductor on web.rem_salidas (conductor) where estado = 'abierta';
create unique index if not exists rem_una_por_placa on web.rem_salidas (placa) where estado = 'abierta';
create index if not exists rem_salidas_fecha on web.rem_salidas (salio_en);

-- Se copian los datos del cliente: si después cambian, la remisión vieja no cambia
create table if not exists web.rem_remisiones (
  id               uuid primary key,
  numero           bigint not null unique,
  salida_id        uuid not null references web.rem_salidas(id),
  conductor        uuid not null,
  conductor_nombre text not null,
  placa            text not null,
  cliente          text not null check (length(cliente) between 2 and 80),
  direccion        text not null default '' check (length(direccion) <= 120),
  ciudad           text not null default '' check (length(ciudad) <= 60),
  telefono         text not null default '' check (length(telefono) <= 40),
  transportador    text not null default '' check (length(transportador) <= 80),
  items            jsonb not null,      -- [{servicio, cantidad, unidad}]
  observaciones    text not null default '' check (length(observaciones) <= 300),
  salio_en         timestamptz not null,
  entregado_en     timestamptz not null,
  creado_en        timestamptz not null default now(),
  estado           text not null default 'vigente' check (estado in ('vigente', 'anulada')),
  motivo           text not null default ''
);
create index if not exists rem_remisiones_fecha on web.rem_remisiones (entregado_en);
create index if not exists rem_remisiones_salida on web.rem_remisiones (salida_id);

-- Número que sigue (una sola fila). Vacío hasta que el administrador lo escriba.
create table if not exists web.rem_config (
  id        boolean primary key default true check (id),
  siguiente bigint check (siguiente is null or siguiente > 0)
);
insert into web.rem_config (id) values (true) on conflict (id) do nothing;

create table if not exists web.rem_auditoria (
  id           bigint generated always as identity primary key,
  cuando       timestamptz not null default now(),
  quien        uuid,
  quien_nombre text,
  accion       text not null,
  referencia   text,
  motivo       text,
  antes        jsonb,
  despues      jsonb
);

-- ---------- Seguridad por filas: solo lectura ----------
alter table web.rem_vehiculos  enable row level security;
alter table web.rem_clientes   enable row level security;
alter table web.rem_servicios  enable row level security;
alter table web.rem_salidas    enable row level security;
alter table web.rem_remisiones enable row level security;
alter table web.rem_config     enable row level security;
alter table web.rem_auditoria  enable row level security;

drop policy if exists rem_vehiculos_leer on web.rem_vehiculos;
create policy rem_vehiculos_leer on web.rem_vehiculos for select to authenticated using (web.rem_puede());
drop policy if exists rem_clientes_leer on web.rem_clientes;
create policy rem_clientes_leer on web.rem_clientes for select to authenticated using (web.rem_puede());
drop policy if exists rem_servicios_leer on web.rem_servicios;
create policy rem_servicios_leer on web.rem_servicios for select to authenticated using (web.rem_puede());
drop policy if exists rem_config_leer on web.rem_config;
create policy rem_config_leer on web.rem_config for select to authenticated using (web.rem_puede());
drop policy if exists rem_salidas_leer on web.rem_salidas;
create policy rem_salidas_leer on web.rem_salidas for select to authenticated
  using (web.rem_puede() and (conductor = auth.uid() or web.es_jefe('remisiones')));
drop policy if exists rem_remisiones_leer on web.rem_remisiones;
create policy rem_remisiones_leer on web.rem_remisiones for select to authenticated
  using (web.rem_puede() and (conductor = auth.uid() or web.es_jefe('remisiones')));
drop policy if exists rem_auditoria_leer on web.rem_auditoria;
create policy rem_auditoria_leer on web.rem_auditoria for select to authenticated using (web.es_jefe('remisiones'));

revoke all on web.rem_vehiculos, web.rem_clientes, web.rem_servicios, web.rem_salidas, web.rem_remisiones,
  web.rem_config, web.rem_auditoria from public, anon, authenticated;
grant select on web.rem_vehiculos, web.rem_clientes, web.rem_servicios, web.rem_salidas, web.rem_remisiones,
  web.rem_config, web.rem_auditoria to authenticated;

-- ---------- Ayudas internas (no se pueden llamar desde la página) ----------
create or replace function web.rem_yo() returns text
language sql stable security definer set search_path = '' as $$
  select nombre from web.perfiles where id = auth.uid();
$$;

create or replace function web.rem_anotar(p_accion text, p_ref text, p_motivo text, p_antes jsonb, p_despues jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into web.rem_auditoria (quien, quien_nombre, accion, referencia, motivo, antes, despues)
  values (auth.uid(), web.rem_yo(), p_accion, p_ref, p_motivo, p_antes, p_despues);
$$;

-- La hora viene del celular, porque puede enviar después si no hay señal. Nunca futura ni de hace más de 7 días.
create or replace function web.rem_hora(p timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select greatest(least(coalesce(p, now()), now()), now() - interval '7 days');
$$;

-- ---------- 1. Salir de la base ----------
create or replace function web.rem_salir(p_id uuid, p_placa text, p_servicio text, p_km int, p_hora timestamptz default null)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; v web.rem_vehiculos;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Si el celular repite el mismo envío, se devuelve lo que ya quedó guardado
  select * into s from web.rem_salidas where id = p_id;
  if found then
    if s.conductor = auth.uid() then return s; end if;
    raise exception 'REPETIDO';
  end if;
  select * into v from web.rem_vehiculos where placa = p_placa and activo;
  if not found then raise exception 'SIN_VEHICULO'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if exists (select 1 from web.rem_salidas where conductor = auth.uid() and estado = 'abierta') then raise exception 'YA_TIENE_SALIDA'; end if;
  begin
    insert into web.rem_salidas (id, conductor, conductor_nombre, placa, servicio, km_sugerido, km_inicial, salio_en)
    values (p_id, auth.uid(), web.rem_yo(), v.placa, left(trim(coalesce(p_servicio, '')), 80), v.km, p_km, web.rem_hora(p_hora))
    returning * into s;
  exception when unique_violation then
    select * into s from web.rem_salidas where id = p_id and conductor = auth.uid();
    if found then return s; end if;
    raise exception 'CARRO_OCUPADO';
  end;
  return s;
end;
$$;

-- ---------- 2. Hacer una remisión ----------
create or replace function web.rem_crear(p_id uuid, p_salida uuid, p_cliente text, p_direccion text, p_ciudad text,
  p_telefono text, p_transportador text, p_items jsonb, p_observaciones text, p_hora timestamptz default null)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare
  s web.rem_salidas; r web.rem_remisiones; x jsonb; v_items jsonb := '[]'::jsonb; v_num bigint;
  v_cli text := left(trim(coalesce(p_cliente, '')), 80);
  v_dir text := left(trim(coalesce(p_direccion, '')), 120);
  v_ciu text := left(trim(coalesce(p_ciudad, '')), 60);
  v_tel text := left(trim(coalesce(p_telefono, '')), 40);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Se bloquea la salida: dos envíos a la vez del mismo celular no hacen dos remisiones
  select * into s from web.rem_salidas where id = p_salida and conductor = auth.uid() for update;
  if not found then raise exception 'SIN_SALIDA'; end if;
  select * into r from web.rem_remisiones where id = p_id;
  if found then
    if r.conductor = auth.uid() then return r; end if;
    raise exception 'REPETIDO';
  end if;
  if s.estado <> 'abierta' then raise exception 'SALIDA_CERRADA'; end if;
  if length(v_cli) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  if coalesce(jsonb_typeof(p_items), '') <> 'array' or jsonb_array_length(p_items) not between 1 and 5 then raise exception 'FALTA_SERVICIO'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    if length(trim(coalesce(x->>'servicio', ''))) < 2 then raise exception 'FALTA_SERVICIO'; end if;
    if coalesce(x->>'cantidad', '') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' or (x->>'cantidad')::numeric <= 0 then raise exception 'FALTA_CANTIDAD'; end if;
    v_items := v_items || jsonb_build_object('servicio', left(trim(x->>'servicio'), 80),
      'cantidad', (x->>'cantidad')::numeric, 'unidad', left(trim(coalesce(x->>'unidad', '')), 12));
  end loop;
  -- El número se toma aquí mismo: si algo falla después, no se pierde
  update web.rem_config set siguiente = siguiente + 1 where siguiente is not null returning siguiente - 1 into v_num;
  if v_num is null then raise exception 'FALTA_NUMERO'; end if;
  insert into web.rem_remisiones (id, numero, salida_id, conductor, conductor_nombre, placa, cliente, direccion, ciudad,
    telefono, transportador, items, observaciones, salio_en, entregado_en)
  values (p_id, v_num, s.id, s.conductor, s.conductor_nombre, s.placa, v_cli, v_dir, v_ciu, v_tel,
    left(trim(coalesce(p_transportador, '')), 80), v_items, left(trim(coalesce(p_observaciones, '')), 300),
    s.salio_en, greatest(web.rem_hora(p_hora), s.salio_en))
  returning * into r;
  -- Un cliente nuevo queda guardado para la próxima; los que ya existen solo los cambia un gerente
  insert into web.rem_clientes (nombre, direccion, ciudad, telefono) values (v_cli, v_dir, v_ciu, v_tel)
  on conflict ((lower(nombre))) do nothing;
  return r;
end;
$$;

-- ---------- 3. Volver a la base ----------
create or replace function web.rem_volver(p_id uuid, p_km int, p_hora timestamptz default null)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or (s.conductor <> auth.uid() and not web.es_jefe('remisiones')) then raise exception 'SIN_SALIDA'; end if;
  if s.estado = 'cerrada' then return s; end if;
  if s.estado <> 'abierta' then raise exception 'SALIDA_CERRADA'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if p_km < s.km_inicial then raise exception 'KM_MENOR'; end if;
  update web.rem_salidas set estado = 'cerrada', km_final = p_km, volvio_en = greatest(web.rem_hora(p_hora), salio_en)
    where id = p_id returning * into s;
  update web.rem_vehiculos set km = p_km where placa = s.placa;
  if s.conductor <> auth.uid() then perform web.rem_anotar('cerrar salida de otro', p_id::text, null, null, to_jsonb(s)); end if;
  return s;
end;
$$;

-- ---------- Anular una salida (ej. se eligió el carro que no era) ----------
-- El conductor puede mientras no tenga remisiones; un gerente, siempre que estén anuladas.
create or replace function web.rem_anular_salida(p_id uuid, p_motivo text)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or (not web.es_jefe('remisiones') and (s.conductor <> auth.uid() or s.estado <> 'abierta')) then raise exception 'SIN_SALIDA'; end if;
  if s.estado = 'anulada' then return s; end if;
  if exists (select 1 from web.rem_remisiones where salida_id = p_id and estado = 'vigente') then raise exception 'TIENE_REMISIONES'; end if;
  antes := to_jsonb(s);
  update web.rem_salidas set estado = 'anulada', motivo = v_motivo where id = p_id returning * into s;
  perform web.rem_anotar('anular salida', p_id::text, v_motivo, antes, to_jsonb(s));
  return s;
end;
$$;

-- ---------- Solo gerente y administrador ----------
create or replace function web.rem_anular(p_id uuid, p_motivo text)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into r from web.rem_remisiones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if r.estado = 'anulada' then return r; end if;
  antes := to_jsonb(r);
  update web.rem_remisiones set estado = 'anulada', motivo = v_motivo where id = p_id returning * into r;
  perform web.rem_anotar('anular remisión', r.numero::text, v_motivo, antes, to_jsonb(r));
  return r;
end;
$$;

create or replace function web.rem_corregir_km(p_id uuid, p_inicial int, p_final int, p_motivo text)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if s.estado <> 'cerrada' then raise exception 'SALIDA_ABIERTA'; end if;
  if p_inicial is null or p_final is null or p_inicial not between 0 and 9999999 or p_final not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if p_final < p_inicial then raise exception 'KM_MENOR'; end if;
  antes := to_jsonb(s);
  update web.rem_salidas set km_inicial = p_inicial, km_final = p_final where id = p_id returning * into s;
  -- Si era la última salida del carro, también se corrige su kilometraje
  if not exists (select 1 from web.rem_salidas o where o.placa = s.placa and o.estado <> 'anulada' and o.salio_en > s.salio_en) then
    update web.rem_vehiculos set km = p_final where placa = s.placa;
  end if;
  perform web.rem_anotar('corregir kilometraje', p_id::text, v_motivo, antes, to_jsonb(s));
  return s;
end;
$$;

create or replace function web.rem_guardar_vehiculo(p_placa text, p_descripcion text, p_km int, p_activo boolean)
returns web.rem_vehiculos
language plpgsql security definer set search_path = '' as $$
declare v web.rem_vehiculos; antes jsonb; v_placa text := regexp_replace(upper(coalesce(p_placa, '')), '[^A-Z0-9]', '', 'g');
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if v_placa !~ '^[A-Z0-9]{3,9}$' then raise exception 'PLACA_NO_VALIDA'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  select to_jsonb(x) into antes from web.rem_vehiculos x where x.placa = v_placa;
  insert into web.rem_vehiculos (placa, descripcion, km, activo)
  values (v_placa, left(trim(coalesce(p_descripcion, '')), 60), p_km, coalesce(p_activo, true))
  on conflict (placa) do update set descripcion = excluded.descripcion, km = excluded.km, activo = excluded.activo
  returning * into v;
  perform web.rem_anotar('guardar vehículo', v_placa, null, antes, to_jsonb(v));
  return v;
end;
$$;

create or replace function web.rem_guardar_cliente(p_id uuid, p_nombre text, p_direccion text, p_ciudad text, p_telefono text, p_activo boolean)
returns web.rem_clientes
language plpgsql security definer set search_path = '' as $$
declare c web.rem_clientes; v_nombre text := left(trim(coalesce(p_nombre, '')), 80);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  insert into web.rem_clientes (id, nombre, direccion, ciudad, telefono, activo)
  values (coalesce(p_id, gen_random_uuid()), v_nombre, left(trim(coalesce(p_direccion, '')), 120),
    left(trim(coalesce(p_ciudad, '')), 60), left(trim(coalesce(p_telefono, '')), 40), coalesce(p_activo, true))
  on conflict (id) do update set nombre = excluded.nombre, direccion = excluded.direccion, ciudad = excluded.ciudad,
    telefono = excluded.telefono, activo = excluded.activo
  returning * into c;
  return c;
exception when unique_violation then raise exception 'YA_EXISTE';
end;
$$;

create or replace function web.rem_guardar_servicio(p_id uuid, p_nombre text, p_unidad text, p_activo boolean)
returns web.rem_servicios
language plpgsql security definer set search_path = '' as $$
declare s web.rem_servicios; v_nombre text := left(trim(coalesce(p_nombre, '')), 80); v_unidad text := left(trim(coalesce(p_unidad, '')), 12);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 or v_unidad = '' then raise exception 'FALTA_SERVICIO'; end if;
  insert into web.rem_servicios (id, nombre, unidad, activo)
  values (coalesce(p_id, gen_random_uuid()), v_nombre, v_unidad, coalesce(p_activo, true))
  on conflict (id) do update set nombre = excluded.nombre, unidad = excluded.unidad, activo = excluded.activo
  returning * into s;
  return s;
exception when unique_violation then raise exception 'YA_EXISTE';
end;
$$;

-- Último número del talonario: Servisol sigue desde ahí. Solo el administrador, y nunca hacia atrás.
create or replace function web.rem_poner_ultimo(p_ultimo bigint)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_antes bigint;
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if p_ultimo is null or p_ultimo not between 0 and 99999999 then raise exception 'NUMERO_NO_VALIDO'; end if;
  select siguiente into v_antes from web.rem_config for update;
  if p_ultimo < coalesce((select max(numero) from web.rem_remisiones), 0) then raise exception 'NUMERO_USADO'; end if;
  update web.rem_config set siguiente = p_ultimo + 1 where id;
  perform web.rem_anotar('cambiar número', null, null, jsonb_build_object('siguiente', v_antes), jsonb_build_object('siguiente', p_ultimo + 1));
  return p_ultimo + 1;
end;
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.rem_puede(), web.rem_yo(), web.rem_anotar(text, text, text, jsonb, jsonb), web.rem_hora(timestamptz),
  web.rem_salir(uuid, text, text, int, timestamptz),
  web.rem_crear(uuid, uuid, text, text, text, text, text, jsonb, text, timestamptz),
  web.rem_volver(uuid, int, timestamptz), web.rem_anular_salida(uuid, text), web.rem_anular(uuid, text),
  web.rem_corregir_km(uuid, int, int, text), web.rem_guardar_vehiculo(text, text, int, boolean),
  web.rem_guardar_cliente(uuid, text, text, text, text, boolean), web.rem_guardar_servicio(uuid, text, text, boolean),
  web.rem_poner_ultimo(bigint)
  from public, anon, authenticated;
grant execute on function
  web.rem_puede(),
  web.rem_salir(uuid, text, text, int, timestamptz),
  web.rem_crear(uuid, uuid, text, text, text, text, text, jsonb, text, timestamptz),
  web.rem_volver(uuid, int, timestamptz), web.rem_anular_salida(uuid, text), web.rem_anular(uuid, text),
  web.rem_corregir_km(uuid, int, int, text), web.rem_guardar_vehiculo(text, text, int, boolean),
  web.rem_guardar_cliente(uuid, text, text, text, text, boolean), web.rem_guardar_servicio(uuid, text, text, boolean),
  web.rem_poner_ultimo(bigint)
  to authenticated;

notify pgrst, 'reload schema';
