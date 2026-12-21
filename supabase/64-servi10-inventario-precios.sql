-- ============================================================
-- Servisol Group · EDS Servi 10: inventario con costo y precio de venta (esquema "web")
-- Ejecutar DESPUÉS de 63-servi10-inventario.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Cada producto tiene costo unitario (lo que cuesta comprarlo) y precio de venta, en pesos
--   enteros; pueden quedar en 0.
--   Cada movimiento guarda una COPIA del costo y del precio del momento: si mañana cambia el
--   precio, la ganancia de los meses anteriores no cambia.
--   En una entrada se puede escribir el costo de esa compra; en una salida, el precio al que se
--   vendió. Si no se escriben, se toman los del producto.
-- ============================================================

-- ---------- Columnas nuevas ----------
alter table web.s10_inv_productos
  add column if not exists costo_unitario bigint not null default 0 check (costo_unitario between 0 and 99999999),
  add column if not exists precio_venta   bigint not null default 0 check (precio_venta between 0 and 99999999);
alter table web.s10_inv_movimientos
  add column if not exists costo_unitario bigint not null default 0 check (costo_unitario between 0 and 99999999),
  add column if not exists precio_venta   bigint not null default 0 check (precio_venta between 0 and 99999999);

-- ---------- Guardar producto (nuevo o editar) ----------
-- p = { id?, nombre, categoria, presentacion, stock_minimo, costo_unitario, precio_venta, activo, nota }
create or replace function web.s10_inv_guardar_producto(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_nombre text := regexp_replace(trim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g');
  v_min integer;
  v_costo bigint := web.s10_valor(p->>'costo_unitario');
  v_precio bigint := web.s10_valor(p->>'precio_venta');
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
    insert into web.s10_inv_productos (nombre, categoria, presentacion, stock_minimo, costo_unitario, precio_venta, activo, nota)
    values (v_nombre, left(trim(coalesce(p->>'categoria', '')), 40), left(trim(coalesce(p->>'presentacion', '')), 40),
            v_min, v_costo, v_precio, coalesce((p->>'activo')::boolean, true), left(trim(coalesce(p->>'nota', '')), 300))
    returning id into v_id;
  else
    select to_jsonb(x) into v_antes from web.s10_inv_productos x where x.id = v_id for update;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.s10_inv_productos set
      nombre = v_nombre,
      categoria = left(trim(coalesce(p->>'categoria', '')), 40),
      presentacion = left(trim(coalesce(p->>'presentacion', '')), 40),
      stock_minimo = v_min,
      costo_unitario = v_costo,
      precio_venta = v_precio,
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
-- p = { producto_id, fecha, tipo, cantidad, motivo, nota, costo_unitario? (solo entrada), precio_venta? }
create or replace function web.s10_inv_registrar_mov(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_prod uuid := nullif(p->>'producto_id', '')::uuid;
  v_tipo text := p->>'tipo';
  v_cant integer;
  v_fecha date := coalesce(nullif(p->>'fecha', '')::date, (now() at time zone 'America/Bogota')::date);
  v_motivo text := trim(coalesce(p->>'motivo', ''));
  v_costo bigint; v_precio bigint;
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
  select x.costo_unitario, x.precio_venta into v_costo, v_precio from web.s10_inv_productos x where x.id = v_prod for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if v_tipo = 'entrada' and nullif(p->>'costo_unitario', '') is not null then v_costo := web.s10_valor(p->>'costo_unitario'); end if;
  if nullif(p->>'precio_venta', '') is not null then v_precio := web.s10_valor(p->>'precio_venta'); end if;
  if v_tipo = 'salida' and web.s10_inv_stock(v_prod) < v_cant then raise exception 'STOCK_INSUFICIENTE'; end if;
  if v_tipo = 'ajuste' and web.s10_inv_stock(v_prod) + v_cant < 0 then raise exception 'STOCK_INSUFICIENTE'; end if;

  insert into web.s10_inv_movimientos (producto_id, fecha, tipo, cantidad, motivo, nota, costo_unitario, precio_venta)
  values (v_prod, v_fecha, v_tipo, v_cant, left(v_motivo, 60), left(trim(coalesce(p->>'nota', '')), 300), v_costo, v_precio)
  returning id into v_id;
  select to_jsonb(m) into v_mov from web.s10_inv_movimientos m where m.id = v_id;
  perform web.s10_anotar('inv_' || v_tipo, v_prod::text, v_motivo, null, v_mov);
  return v_id;
end $$;

-- ---------- Conteo físico: guarda un ajuste por la diferencia (con el costo y precio del producto) ----------
create or replace function web.s10_inv_conteo(p_producto uuid, p_contado integer, p_fecha date default null, p_nota text default '')
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_stock integer; v_dif integer; v_mov jsonb; v_id uuid; v_costo bigint; v_precio bigint;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if p_contado is null or p_contado < 0 or p_contado > 99999 then raise exception 'CANTIDAD_NO_VALIDA'; end if;
  if p_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_FUTURA'; end if;
  select x.costo_unitario, x.precio_venta into v_costo, v_precio from web.s10_inv_productos x where x.id = p_producto for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  v_stock := web.s10_inv_stock(p_producto);
  v_dif := p_contado - v_stock;
  if v_dif <> 0 then
    insert into web.s10_inv_movimientos (producto_id, fecha, tipo, cantidad, motivo, nota, costo_unitario, precio_venta)
    values (p_producto, coalesce(p_fecha, (now() at time zone 'America/Bogota')::date), 'ajuste', v_dif, 'Conteo físico',
            left(trim(coalesce(p_nota, '')), 300), v_costo, v_precio)
    returning id into v_id;
    select to_jsonb(m) into v_mov from web.s10_inv_movimientos m where m.id = v_id;
    perform web.s10_anotar('inv_conteo', p_producto::text, 'Conteo físico',
                           jsonb_build_object('stock', v_stock), jsonb_build_object('contado', p_contado, 'mov', v_mov));
  end if;
  return v_dif;
end $$;

revoke all on function web.s10_inv_guardar_producto(jsonb), web.s10_inv_registrar_mov(jsonb),
  web.s10_inv_conteo(uuid, integer, date, text) from public, anon;
grant execute on function web.s10_inv_guardar_producto(jsonb), web.s10_inv_registrar_mov(jsonb),
  web.s10_inv_conteo(uuid, integer, date, text) to authenticated;

notify pgrst, 'reload schema';
