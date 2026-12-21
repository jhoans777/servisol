-- ============================================================
-- Servisol Group · EDS Servi 10: inventario de la bodega de lubricantes (esquema "web")
-- Ejecutar DESPUÉS de 34-servi10-personal.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Solo cantidades (sin precios ni costos).
--   Entran el administrador y el gerente con el puesto "servi10".
--   El stock NUNCA se escribe: siempre es la suma de los movimientos no anulados
--   (entrada suma, salida resta, ajuste suma o resta).
--   Los movimientos no se borran: se anulan con motivo.
--   Nadie escribe directo en las tablas: todo pasa por las funciones de abajo, que revisan
--   el permiso y anotan quién cambió qué (web.s10_anotar).
-- ============================================================

-- ---------- Tablas ----------
create table if not exists web.s10_inv_productos (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null check (length(nombre) between 2 and 80),
  categoria      text not null default '' check (length(categoria) <= 40),
  presentacion   text not null default '' check (length(presentacion) <= 40),   -- ej. "Cuarto", "Galón", "Caneca 55 gal"
  stock_minimo   integer not null default 0 check (stock_minimo between 0 and 99999),
  activo         boolean not null default true,
  nota           text not null default '' check (length(nota) <= 300),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index if not exists s10_inv_productos_nombre on web.s10_inv_productos (upper(trim(nombre)));

create table if not exists web.s10_inv_movimientos (
  id               uuid primary key default gen_random_uuid(),
  producto_id      uuid not null references web.s10_inv_productos (id),
  fecha            date not null default (now() at time zone 'America/Bogota')::date,
  tipo             text not null check (tipo in ('entrada', 'salida', 'ajuste')),
  cantidad         integer not null check (cantidad between -99999 and 99999 and cantidad <> 0
                                           and (tipo = 'ajuste' or cantidad > 0)),
  motivo           text not null check (length(motivo) between 2 and 60),
  nota             text not null default '' check (length(nota) <= 300),
  anulado          boolean not null default false,
  motivo_anulacion text check (motivo_anulacion is null or length(motivo_anulacion) <= 200),
  creado_por       uuid default auth.uid(),
  creado_en        timestamptz not null default now()
);
create index if not exists s10_inv_mov_producto on web.s10_inv_movimientos (producto_id, fecha);
create index if not exists s10_inv_mov_fecha on web.s10_inv_movimientos (fecha desc);

-- ---------- Seguridad por filas: solo lectura y solo jefes de Servi 10 ----------
alter table web.s10_inv_productos   enable row level security;
alter table web.s10_inv_movimientos enable row level security;

drop policy if exists s10_inv_productos_leer on web.s10_inv_productos;
create policy s10_inv_productos_leer on web.s10_inv_productos for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_inv_movimientos_leer on web.s10_inv_movimientos;
create policy s10_inv_movimientos_leer on web.s10_inv_movimientos for select to authenticated using (web.es_jefe('servi10'));

revoke all on web.s10_inv_productos, web.s10_inv_movimientos from public, anon, authenticated;
grant select on web.s10_inv_productos, web.s10_inv_movimientos to authenticated;

-- ---------- Ayuda interna: stock actual de un producto ----------
create or replace function web.s10_inv_stock(p_producto uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case tipo when 'salida' then -cantidad else cantidad end), 0)::integer
  from web.s10_inv_movimientos where producto_id = p_producto and not anulado;
$$;
revoke all on function web.s10_inv_stock(uuid) from public, anon, authenticated;

-- ---------- Guardar producto (nuevo o editar) ----------
-- p = { id?, nombre, categoria, presentacion, stock_minimo, activo, nota }
create or replace function web.s10_inv_guardar_producto(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_nombre text := regexp_replace(trim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g');
  v_min integer;
  v_antes jsonb; v_despues jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 then raise exception 'FALTA_NOMBRE'; end if;
  if coalesce(p->>'stock_minimo', '') !~ '^[0-9]{0,5}$' then raise exception 'CANTIDAD_NO_VALIDA'; end if;
  v_min := coalesce(nullif(p->>'stock_minimo', '')::integer, 0);
  if exists (select 1 from web.s10_inv_productos where upper(trim(nombre)) = upper(v_nombre) and id is distinct from v_id) then
    raise exception 'PRODUCTO_REPETIDO';
  end if;

  if v_id is null then
    insert into web.s10_inv_productos (nombre, categoria, presentacion, stock_minimo, activo, nota)
    values (v_nombre, left(trim(coalesce(p->>'categoria', '')), 40), left(trim(coalesce(p->>'presentacion', '')), 40),
            v_min, coalesce((p->>'activo')::boolean, true), left(trim(coalesce(p->>'nota', '')), 300))
    returning id into v_id;
  else
    select to_jsonb(x) into v_antes from web.s10_inv_productos x where x.id = v_id for update;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.s10_inv_productos set
      nombre = v_nombre,
      categoria = left(trim(coalesce(p->>'categoria', '')), 40),
      presentacion = left(trim(coalesce(p->>'presentacion', '')), 40),
      stock_minimo = v_min,
      activo = coalesce((p->>'activo')::boolean, true),
      nota = left(trim(coalesce(p->>'nota', '')), 300),
      actualizado_en = now()
    where id = v_id;
  end if;
  select to_jsonb(x) into v_despues from web.s10_inv_productos x where x.id = v_id;
  perform web.s10_anotar(case when v_antes is null then 'inv_producto_nuevo' else 'inv_producto_editar' end,
                         v_id::text, null, v_antes, v_despues);
  return v_id;
end $$;

-- ---------- Registrar entrada, salida o ajuste ----------
-- p = { producto_id, fecha, tipo, cantidad, motivo, nota }
create or replace function web.s10_inv_registrar_mov(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_prod uuid := nullif(p->>'producto_id', '')::uuid;
  v_tipo text := p->>'tipo';
  v_cant integer;
  v_fecha date := coalesce(nullif(p->>'fecha', '')::date, (now() at time zone 'America/Bogota')::date);
  v_motivo text := trim(coalesce(p->>'motivo', ''));
  v_id uuid; v_mov jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if v_tipo is null or v_tipo not in ('entrada', 'salida', 'ajuste') then raise exception 'DATOS_NO_VALIDOS'; end if;
  if coalesce(p->>'cantidad', '') !~ '^-?[0-9]{1,5}$' then raise exception 'CANTIDAD_NO_VALIDA'; end if;
  v_cant := (p->>'cantidad')::integer;
  if v_cant = 0 or (v_tipo <> 'ajuste' and v_cant < 0) then raise exception 'CANTIDAD_NO_VALIDA'; end if;
  if length(v_motivo) < 2 then raise exception 'FALTA_MOTIVO'; end if;
  if v_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_FUTURA'; end if;
  -- bloquea el producto para que dos salidas a la vez no dejen el stock en negativo
  perform 1 from web.s10_inv_productos where id = v_prod for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if v_tipo = 'salida' and web.s10_inv_stock(v_prod) < v_cant then raise exception 'STOCK_INSUFICIENTE'; end if;
  if v_tipo = 'ajuste' and web.s10_inv_stock(v_prod) + v_cant < 0 then raise exception 'STOCK_INSUFICIENTE'; end if;

  insert into web.s10_inv_movimientos (producto_id, fecha, tipo, cantidad, motivo, nota)
  values (v_prod, v_fecha, v_tipo, v_cant, left(v_motivo, 60), left(trim(coalesce(p->>'nota', '')), 300))
  returning id into v_id;
  select to_jsonb(m) into v_mov from web.s10_inv_movimientos m where m.id = v_id;
  perform web.s10_anotar('inv_' || v_tipo, v_prod::text, v_motivo, null, v_mov);
  return v_id;
end $$;

-- ---------- Anular un movimiento (nunca se borra) ----------
create or replace function web.s10_inv_anular_mov(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_motivo text := trim(coalesce(p_motivo, ''));
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select to_jsonb(m) into v_antes from web.s10_inv_movimientos m where m.id = p_id for update;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  if (v_antes->>'anulado')::boolean then raise exception 'YA_ANULADO'; end if;
  update web.s10_inv_movimientos set anulado = true, motivo_anulacion = left(v_motivo, 200) where id = p_id;
  perform web.s10_anotar('inv_anular', p_id::text, v_motivo, v_antes, null);
end $$;

-- ---------- Conteo físico: guarda un ajuste por la diferencia ----------
-- Devuelve la diferencia (contado - stock). Si es 0, no guarda nada.
create or replace function web.s10_inv_conteo(p_producto uuid, p_contado integer, p_fecha date default null, p_nota text default '')
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_stock integer; v_dif integer; v_mov jsonb; v_id uuid;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if p_contado is null or p_contado < 0 or p_contado > 99999 then raise exception 'CANTIDAD_NO_VALIDA'; end if;
  if p_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_FUTURA'; end if;
  perform 1 from web.s10_inv_productos where id = p_producto for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  v_stock := web.s10_inv_stock(p_producto);
  v_dif := p_contado - v_stock;
  if v_dif <> 0 then
    insert into web.s10_inv_movimientos (producto_id, fecha, tipo, cantidad, motivo, nota)
    values (p_producto, coalesce(p_fecha, (now() at time zone 'America/Bogota')::date), 'ajuste', v_dif, 'Conteo físico',
            left(trim(coalesce(p_nota, '')), 300))
    returning id into v_id;
    select to_jsonb(m) into v_mov from web.s10_inv_movimientos m where m.id = v_id;
    perform web.s10_anotar('inv_conteo', p_producto::text, 'Conteo físico',
                           jsonb_build_object('stock', v_stock), jsonb_build_object('contado', p_contado, 'mov', v_mov));
  end if;
  return v_dif;
end $$;

revoke all on function web.s10_inv_guardar_producto(jsonb), web.s10_inv_registrar_mov(jsonb),
  web.s10_inv_anular_mov(uuid, text), web.s10_inv_conteo(uuid, integer, date, text) from public, anon;
grant execute on function web.s10_inv_guardar_producto(jsonb), web.s10_inv_registrar_mov(jsonb),
  web.s10_inv_anular_mov(uuid, text), web.s10_inv_conteo(uuid, integer, date, text) to authenticated;

notify pgrst, 'reload schema';
