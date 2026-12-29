-- ============================================================
-- Servisol Group · 97 · Entregas: clientes a crédito y de contado, pagos, y eliminar servicios
-- Ejecutar DESPUÉS del 96, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * Cada cliente es a crédito o de contado. El que no se ha marcado es de contado.
--   * El gerente y el administrador ven y hacen lo mismo en esta parte, también los valores. El conductor, nada.
--   * Lo que debe un cliente no se guarda: se saca siempre de sus entregas y sus pagos.
--       - Un pago de una entrega cuenta para esa entrega. Los abonos van a lo más viejo primero.
--       - Lo que sobre (o el pago de una entrega que se anuló) queda como saldo a favor.
--   * Una entrega sin precio no suma en la deuda: sale como «sin valor» hasta que se lo pongan.
--   * El cupo avisa, no bloquea.
--   * Un servicio se puede eliminar si no hay entregas pendientes con él. Las hechas no cambian.
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_valorar(uuid)') is null or to_regprocedure('web.rem_mapa(text)') is null then raise exception 'Primero ejecute 79-remisiones-ventas.sql y 83-remisiones-asignar.sql'; end if;
end $$;

-- ---------- 1. Tablas: solo se llega a ellas por las funciones de abajo ----------
create table if not exists web.rem_cuentas (
  cliente_id uuid primary key references web.rem_clientes(id),
  tipo text not null default 'contado' check (tipo in ('credito', 'contado')),
  nit text not null default '' check (length(nit) <= 20),
  dias_pago int not null default 30 check (dias_pago between 0 and 365),
  cupo numeric(14,2) check (cupo > 0),                      -- vacío: sin cupo
  saldo_inicial numeric(14,2) not null default 0 check (saldo_inicial >= 0), -- lo que ya debía antes de llevarlo aquí
  saldo_fecha date,
  nota text not null default '' check (length(nota) <= 200),
  check (saldo_inicial = 0 or saldo_fecha is not null)
);
create table if not exists web.rem_pagos (
  id uuid primary key,
  cliente_id uuid not null references web.rem_clientes(id),
  remision_id uuid references web.rem_remisiones(id),       -- vacío: abono a la cuenta
  fecha date not null,
  valor numeric(14,2) not null check (valor > 0),
  medio text not null check (medio in ('efectivo', 'transferencia', 'consignacion', 'nequi')),
  referencia text not null default '' check (length(referencia) <= 60),
  creado_en timestamptz not null default now(),
  creado_por_nombre text,
  anulado boolean not null default false,
  anulado_motivo text not null default '',
  anulado_por_nombre text
);
create index if not exists rem_pagos_cliente on web.rem_pagos (cliente_id);
create index if not exists rem_pagos_remision on web.rem_pagos (remision_id);
create index if not exists rem_remisiones_cliente on web.rem_remisiones (cliente_id);
alter table web.rem_cuentas enable row level security;
alter table web.rem_pagos enable row level security;
revoke all on web.rem_cuentas, web.rem_pagos from public, anon, authenticated;

create or replace function web.rem_plata(p text) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if nullif(trim(p), '') is null then return null; end if;
  if trim(p) !~ '^[0-9]{1,10}$' then raise exception 'PRECIO_NO_VALIDO'; end if;
  return trim(p)::numeric;
end;
$$;

-- ---------- 2. La cuenta: un renglón por entrega vigente (y uno por la deuda de antes) ----------
create or replace function web.rem_cuenta_filas(p_cliente uuid default null)
returns table (cliente_id uuid, remision_id uuid, fecha date, valor numeric, saldo numeric, vence date, favor numeric)
language sql stable security definer set search_path = '' as $$
  with base as (
    select r.cliente_id, r.id, (r.entregado_en at time zone 'America/Bogota')::date as fecha, r.entregado_en as orden,
      (select case when count(*) > 0 and bool_and(f.subtotal_calculado is not null) then sum(f.subtotal_calculado) end from web.rem_remisiones_finanzas f where f.remision_id = r.id) as valor,
      coalesce((select sum(g.valor) from web.rem_pagos g where g.remision_id = r.id and g.cliente_id = r.cliente_id and not g.anulado), 0) as directo,
      exists (select 1 from web.rem_facturacion x join web.rem_facturas fa on fa.id = x.factura_id where x.remision_id = r.id and fa.fecha_pago is not null) as cobrada
    from web.rem_remisiones r where r.estado = 'vigente' and r.cliente_id is not null and (p_cliente is null or r.cliente_id = p_cliente)
    union all
    select c.cliente_id, null, c.saldo_fecha, '-infinity'::timestamptz, c.saldo_inicial, 0, false from web.rem_cuentas c where c.saldo_inicial > 0 and (p_cliente is null or c.cliente_id = p_cliente)
  ), propio as (
    select b.*, case when b.cobrada then coalesce(b.valor, 0) else least(b.directo, coalesce(b.valor, 0)) end as cubre from base b
  ), bolsa as ( -- la plata que no es de una entrega: abonos y sobrantes
    select t.cliente_id, t.pagado - coalesce((select sum(p.cubre) from propio p where p.cliente_id = t.cliente_id and not p.cobrada), 0) as libre
    from (select g.cliente_id, sum(g.valor) as pagado from web.rem_pagos g where not g.anulado and (p_cliente is null or g.cliente_id = p_cliente) group by 1) t
  ), fila as (
    select p.*, coalesce(p.valor, 0) - p.cubre as falta, coalesce(b.libre, 0) as libre,
      sum(coalesce(p.valor, 0) - p.cubre) over (partition by p.cliente_id order by p.orden, p.id rows unbounded preceding) as van
    from propio p left join bolsa b on b.cliente_id = p.cliente_id
  )
  select f.cliente_id, f.id, f.fecha, f.valor, f.falta - greatest(0, least(f.falta, f.libre - (f.van - f.falta))),
    f.fecha + coalesce(c.dias_pago, 0), 0::numeric
  from fila f left join web.rem_cuentas c on c.cliente_id = f.cliente_id
  union all -- el saldo a favor va en su propio renglón, aunque no haya entregas
  select b.cliente_id, null, null, null, 0, null, b.libre - coalesce((select sum(f.falta) from fila f where f.cliente_id = b.cliente_id), 0)
  from bolsa b where b.libre > coalesce((select sum(f.falta) from fila f where f.cliente_id = b.cliente_id), 0);
$$;

create or replace function web.rem_cuenta_resumen(p_cliente uuid default null) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('cliente_id', c.id, 'tipo', coalesce(q.tipo, 'contado'), 'nit', coalesce(q.nit, ''), 'dias_pago', coalesce(q.dias_pago, 30), 'cupo', q.cupo, 'saldo_inicial', coalesce(q.saldo_inicial, 0), 'nota', coalesce(q.nota, ''),
    'debe', coalesce(sum(f.saldo), 0), 'favor', coalesce(sum(f.favor), 0),
    'vencido', coalesce(sum(f.saldo) filter (where q.tipo = 'credito' and f.vence < (now() at time zone 'America/Bogota')::date), 0),
    'sin_valor', count(*) filter (where f.remision_id is not null and f.valor is null), 'sin_pagar', count(*) filter (where f.saldo > 0),
    'entregas', count(f.remision_id), 'ultima', max(f.fecha) filter (where f.remision_id is not null))
  from web.rem_clientes c left join web.rem_cuentas q on q.cliente_id = c.id left join web.rem_cuenta_filas(p_cliente) f on f.cliente_id = c.id
  where p_cliente is null or c.id = p_cliente group by c.id, q.cliente_id;
$$;

-- ---------- 3. Lo que lee la página ----------
create or replace function web.rem_ver_cuentas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(x), '[]') from web.rem_cuenta_resumen() x);
end;
$$;

create or replace function web.rem_ver_cuenta(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if not exists (select 1 from web.rem_clientes where id = p_cliente) then raise exception 'NO_EXISTE'; end if;
  return jsonb_build_object('cuenta', (select x from web.rem_cuenta_resumen(p_cliente) x),
    -- Lo que falta por pagar o por valorar sale siempre; de lo pagado, lo más nuevo
    'entregas', (select coalesce(jsonb_agg(to_jsonb(t) - 'primero' order by t.fecha desc, t.numero desc nulls last), '[]') from (
      select f.remision_id as id, r.numero, f.fecha, f.valor, f.saldo, f.vence, (f.saldo > 0 or f.valor is null) as primero, case when r.id is not null then web.rem_json(r) end as rem,
        (select g.medio from web.rem_pagos g where g.remision_id = f.remision_id and not g.anulado order by g.creado_en desc limit 1) as medio
      from web.rem_cuenta_filas(p_cliente) f left join web.rem_remisiones r on r.id = f.remision_id where f.fecha is not null order by primero desc, f.fecha desc limit 300) t),
    'pagos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.fecha desc, t.creado_en desc), '[]') from (
      select g.*, r.numero from web.rem_pagos g left join web.rem_remisiones r on r.id = g.remision_id where g.cliente_id = p_cliente order by g.fecha desc, g.creado_en desc limit 200) t),
    'precios', (select coalesce(jsonb_agg(jsonb_build_object('servicio_id', s.id, 'servicio', s.nombre, 'unidad', s.unidad, 'precio', web.rem_precio(s.nombre, p_cliente, (now() at time zone 'America/Bogota')::date),
      'propio', (select t.precio is not null from web.rem_tarifas t where t.servicio_id = s.id and t.cliente_id = p_cliente and t.vigente_desde <= (now() at time zone 'America/Bogota')::date order by t.vigente_desde desc limit 1)) order by s.nombre), '[]') from web.rem_servicios s where s.activo));
end;
$$;

-- Al asignar: cuánto debe y si se pasa del cupo con esta entrega
create or replace function web.rem_aviso_credito(p_cliente uuid, p_servicio text, p_cantidad numeric) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return (select x || jsonb_build_object('esta', round(web.rem_precio(p_servicio, p_cliente, (now() at time zone 'America/Bogota')::date) * p_cantidad)) from web.rem_cuenta_resumen(p_cliente) x);
end;
$$;

-- ---------- 4. Guardar el cliente con su cuenta ----------
create or replace function web.rem_guardar_cuenta(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_ahora jsonb; v_tipo text := p ->> 'tipo'; v_ini numeric := coalesce(web.rem_plata(p ->> 'saldo_inicial'), 0); v_mapa text := web.rem_mapa(p ->> 'mapa');
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if coalesce(v_tipo, '') not in ('credito', 'contado') then raise exception 'FALTA_TIPO_CLIENTE'; end if;
  if v_tipo = 'credito' and (coalesce(p ->> 'dias_pago', '') !~ '^[0-9]{1,3}$' or (p ->> 'dias_pago')::int > 365) then raise exception 'DIAS_NO_VALIDOS'; end if;
  perform web.rem_guardar_cliente(p_id, p ->> 'nombre', p ->> 'direccion', p ->> 'ciudad', p ->> 'telefono', coalesce((p ->> 'activo')::boolean, true));
  update web.rem_clientes set mapa = v_mapa, pod_foto = nullif(p ->> 'pod_foto', ''), pod_gps = nullif(p ->> 'pod_gps', '') where id = p_id;
  select to_jsonb(c) into v_antes from web.rem_cuentas c where cliente_id = p_id for update;
  -- De contado no toca los días ni el cupo que tenía: si vuelve a crédito, siguen ahí
  insert into web.rem_cuentas as x (cliente_id, tipo, nit, dias_pago, cupo, saldo_inicial, saldo_fecha, nota)
  values (p_id, v_tipo, left(trim(coalesce(p ->> 'nit', '')), 20), case when v_tipo = 'credito' then (p ->> 'dias_pago')::int else 30 end, case when v_tipo = 'credito' then nullif(web.rem_plata(p ->> 'cupo'), 0) end,
    v_ini, case when v_ini > 0 then (now() at time zone 'America/Bogota')::date end, left(trim(coalesce(p ->> 'nota', '')), 200))
  on conflict (cliente_id) do update set tipo = excluded.tipo, nit = excluded.nit, nota = excluded.nota,
    dias_pago = case when excluded.tipo = 'credito' then excluded.dias_pago else x.dias_pago end, cupo = case when excluded.tipo = 'credito' then excluded.cupo else x.cupo end,
    saldo_inicial = case when excluded.tipo = 'credito' then excluded.saldo_inicial else x.saldo_inicial end,
    saldo_fecha = case when excluded.tipo = 'credito' and excluded.saldo_inicial > 0 then coalesce(x.saldo_fecha, excluded.saldo_fecha) else x.saldo_fecha end;
  select to_jsonb(c) into v_ahora from web.rem_cuentas c where cliente_id = p_id;
  if v_antes is distinct from v_ahora then perform web.rem_anotar('cuenta del cliente', left(trim(p ->> 'nombre'), 80), null, v_antes, v_ahora); end if;
  return p_id;
end;
$$;

-- ---------- 5. Valores ----------
create or replace function web.rem_poner_valor(p_remision uuid, p_valor numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; v_antes jsonb;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_valor is null or p_valor < 0 or p_valor > 9999999999 then raise exception 'PRECIO_NO_VALIDO'; end if;
  select * into r from web.rem_remisiones where id = p_remision for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if r.estado = 'anulada' then raise exception 'ESTA_ANULADA'; end if;
  if exists (select 1 from web.rem_facturacion x join web.rem_facturas f on f.id = x.factura_id where x.remision_id = r.id and f.fecha_pago is not null) then raise exception 'FACTURA_COBRADA'; end if;
  select jsonb_agg(to_jsonb(f) order by f.item) into v_antes from web.rem_remisiones_finanzas f where f.remision_id = r.id;
  delete from web.rem_remisiones_finanzas where remision_id = r.id;
  -- El total queda en el primer renglón
  insert into web.rem_remisiones_finanzas (remision_id, item, servicio, cantidad, unidad, precio_unitario_snapshot, subtotal_calculado)
  select r.id, i.n, i.x ->> 'servicio', (i.x ->> 'cantidad')::numeric, coalesce(i.x ->> 'unidad', ''), case when i.n = 1 then round(p_valor / (i.x ->> 'cantidad')::numeric, 2) else 0 end, case when i.n = 1 then p_valor else 0 end
  from jsonb_array_elements(r.items) with ordinality i(x, n);
  perform web.rem_anotar('valor de la entrega', r.numero::text, null, v_antes, jsonb_build_object('valor', p_valor));
end;
$$;

-- Precio acordado con un cliente, desde hoy. Las entregas suyas que no tenían valor quedan con él. Vacío: vuelve al de todos.
create or replace function web.rem_precio_cliente(p_cliente uuid, p_servicio uuid, p_precio numeric) returns int
language plpgsql security definer set search_path = '' as $$
declare v_hoy date := (now() at time zone 'America/Bogota')::date; s web.rem_servicios; v_cli text; v_antes numeric; n int := 0;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_precio <= 0 or p_precio > 999999999 then raise exception 'PRECIO_NO_VALIDO'; end if;
  select * into s from web.rem_servicios where id = p_servicio; select nombre into v_cli from web.rem_clientes where id = p_cliente;
  if s.id is null or v_cli is null then raise exception 'NO_EXISTE'; end if;
  perform pg_advisory_xact_lock(hashtext('rem_tarifas'));
  v_antes := web.rem_precio(s.nombre, p_cliente, v_hoy);
  insert into web.rem_tarifas (servicio_id, cliente_id, precio, vigente_desde, creada_por_nombre) values (p_servicio, p_cliente, p_precio, v_hoy, web.rem_yo())
  on conflict (servicio_id, cliente_id, vigente_desde) where cliente_id is not null do update set precio = excluded.precio, creada_en = now(), creada_por_nombre = excluded.creada_por_nombre;
  if p_precio is not null then
    update web.rem_remisiones_finanzas f set precio_unitario_snapshot = p_precio, subtotal_calculado = round(p_precio * f.cantidad, 2), calculado_en = now()
    from web.rem_remisiones r where r.id = f.remision_id and r.cliente_id = p_cliente and r.estado = 'vigente' and f.subtotal_calculado is null and web.rem_normal(f.servicio) = web.rem_normal(s.nombre);
    get diagnostics n = row_count;
  end if;
  perform web.rem_anotar('precio del cliente', left(v_cli || ' · ' || s.nombre, 200), null, jsonb_build_object('precio', v_antes), jsonb_build_object('precio', p_precio, 'entregas_sin_valor', n));
  return n;
end;
$$;

-- ---------- 6. Pagos ----------
create or replace function web.rem_guardar_pago(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_cli uuid := (p ->> 'cliente')::uuid; v_rem uuid := nullif(p ->> 'remision', '')::uuid; v_val numeric := web.rem_plata(p ->> 'valor'); v_fecha date := nullif(p ->> 'fecha', '')::date; g web.rem_pagos; v_debe numeric; v_nom text;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  perform pg_advisory_xact_lock(hashtext('rem_pagos' || v_cli::text)); -- de a uno por cliente
  if exists (select 1 from web.rem_pagos where id = p_id) then return; end if; -- el celular repitió el envío
  select nombre into v_nom from web.rem_clientes where id = v_cli;
  if v_nom is null then raise exception 'NO_EXISTE'; end if;
  if v_fecha is null or v_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_NO_VALIDA'; end if;
  if coalesce(p ->> 'medio', '') not in ('efectivo', 'transferencia', 'consignacion', 'nequi') then raise exception 'FALTA_MEDIO'; end if;
  if v_rem is not null then
    if not exists (select 1 from web.rem_remisiones where id = v_rem and cliente_id = v_cli and estado = 'vigente') then raise exception 'NO_EXISTE'; end if;
    if nullif(p ->> 'valor_entrega', '') is not null then perform web.rem_poner_valor(v_rem, web.rem_plata(p ->> 'valor_entrega')); end if;
    select f.saldo into v_debe from web.rem_cuenta_filas(v_cli) f where f.remision_id = v_rem;
    if coalesce(v_debe, 0) <= 0 then raise exception 'YA_PAGADA'; end if;
    if v_val > v_debe then raise exception 'PAGO_DE_MAS'; end if;
  end if;
  if coalesce(v_val, 0) <= 0 then raise exception 'PRECIO_NO_VALIDO'; end if;
  insert into web.rem_pagos (id, cliente_id, remision_id, fecha, valor, medio, referencia, creado_por_nombre)
  values (p_id, v_cli, v_rem, v_fecha, v_val, p ->> 'medio', left(trim(coalesce(p ->> 'referencia', '')), 60), web.rem_yo()) returning * into g;
  perform web.rem_anotar('pago del cliente', v_nom, null, null, to_jsonb(g));
end;
$$;

create or replace function web.rem_anular_pago(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare g web.rem_pagos; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into g from web.rem_pagos where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if g.anulado then return; end if;
  update web.rem_pagos set anulado = true, anulado_motivo = v_motivo, anulado_por_nombre = web.rem_yo() where id = p_id;
  perform web.rem_anotar('anular pago del cliente', (select nombre from web.rem_clientes where id = g.cliente_id), v_motivo, to_jsonb(g), null);
end;
$$;

-- ---------- 7. Servicios: eliminar, y que el cambio de nombre llegue a lo pendiente ----------
create or replace function web.rem_borrar_servicio(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s web.rem_servicios; v_tar jsonb;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  select * into s from web.rem_servicios where id = p_id for update;
  if not found then return; end if;
  if exists (select 1 from web.rem_asignaciones where estado in ('pendiente', 'en_curso') and web.rem_normal(servicio) = web.rem_normal(s.nombre)) then raise exception 'SERVICIO_EN_USO'; end if;
  select jsonb_agg(to_jsonb(t)) into v_tar from web.rem_tarifas t where servicio_id = p_id;
  delete from web.rem_tarifas where servicio_id = p_id; -- las entregas hechas guardan su propio precio
  delete from web.rem_servicios where id = p_id;
  perform web.rem_anotar('eliminar servicio', s.nombre, null, to_jsonb(s), null);
  if v_tar is not null then perform web.rem_anotar_admin('eliminar tarifas del servicio', s.nombre, null, v_tar, null); end if;
end;
$$;

create or replace function web.rem_servicio_cambia() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update web.rem_asignaciones set servicio = new.nombre, unidad = new.unidad where estado in ('pendiente', 'en_curso') and web.rem_normal(servicio) = web.rem_normal(old.nombre);
  return new;
end;
$$;
drop trigger if exists rem_servicios_cambia on web.rem_servicios;
create trigger rem_servicios_cambia after update of nombre, unidad on web.rem_servicios for each row
  when (old.nombre is distinct from new.nombre or old.unidad is distinct from new.unidad) execute function web.rem_servicio_cambia();

-- ---------- 8. Quién puede llamar cada función ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_plata', 'rem_cuenta_filas', 'rem_cuenta_resumen', 'rem_servicio_cambia', 'rem_ver_cuentas', 'rem_ver_cuenta', 'rem_aviso_credito', 'rem_guardar_cuenta',
      'rem_poner_valor', 'rem_precio_cliente', 'rem_guardar_pago', 'rem_anular_pago', 'rem_borrar_servicio') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname not in ('rem_plata', 'rem_cuenta_filas', 'rem_cuenta_resumen', 'rem_servicio_cambia') then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'las cuentas y los pagos no se leen directo', not (has_table_privilege('authenticated', 'web.rem_cuentas', 'SELECT') or has_table_privilege('authenticated', 'web.rem_pagos', 'SELECT') or has_table_privilege('anon', 'web.rem_pagos', 'SELECT'))
union all select 'todo pide ser gerente o administrador', (select count(*) = 9 and bool_and(prosrc like '%es_jefe(''remisiones'')%') from pg_proc where pronamespace = 'web'::regnamespace
  and proname in ('rem_ver_cuentas', 'rem_ver_cuenta', 'rem_aviso_credito', 'rem_guardar_cuenta', 'rem_poner_valor', 'rem_precio_cliente', 'rem_guardar_pago', 'rem_anular_pago', 'rem_borrar_servicio'))
union all select 'la cuenta de todos los clientes se puede sacar', (select count(*) from web.rem_cuenta_resumen()) = (select count(*) from web.rem_clientes);
