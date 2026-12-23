-- ============================================================
-- Servisol Group · 79 · Remisiones: facturación, tarifas, gastos, documentos y reportes
-- Ejecutar DESPUÉS del 78, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez. No borra datos.
--
--   QUIÉN VE QUÉ (lo hace cumplir el servidor, no la pantalla):
--     conductor      nada de este archivo.
--     gerente        facturas (número, fecha, si se pagó), documentos y reportes de operación. SIN precios, valores ni gastos.
--     administrador  todo: tarifas, valor de cada remisión, gastos, margen y la auditoría de esos cambios.
--   FACTURACIÓN: sale de rem_remisiones (que el conductor lee) y pasa a rem_facturacion y rem_facturas.
--   PRECIOS: al llegar una remisión se le anota el precio de ese día. Cambiar una tarifa NO cambia lo ya hecho;
--     para eso está "recalcular", que solo hace el administrador y queda en la auditoría.
-- ============================================================

do $$ begin
  if to_regprocedure('web.rem_vivo_operacion()') is null then raise exception 'Primero ejecute 78-remisiones-operacion.sql'; end if;
end $$;

-- ---------- 1. Auditoría: lo de plata solo lo lee el administrador ----------
alter table web.rem_auditoria add column if not exists solo_admin boolean not null default false;
create index if not exists rem_auditoria_cuando on web.rem_auditoria (cuando);
drop policy if exists rem_auditoria_leer on web.rem_auditoria;
create policy rem_auditoria_leer on web.rem_auditoria for select to authenticated using (web.es_jefe('remisiones') and (not solo_admin or web.es_admin()));

create or replace function web.rem_anotar_admin(p_accion text, p_ref text, p_motivo text, p_antes jsonb, p_despues jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into web.rem_auditoria (quien, quien_nombre, accion, referencia, motivo, antes, despues, solo_admin)
  values (auth.uid(), web.rem_yo(), p_accion, p_ref, p_motivo, p_antes, p_despues, true);
$$;

-- ---------- 2. Tablas ----------
create table if not exists web.rem_facturas (
  id uuid primary key default gen_random_uuid(),
  numero text not null check (length(numero) between 1 and 30),
  cliente_id uuid references web.rem_clientes(id),
  cliente text not null,
  fecha date not null,
  observacion text not null default '' check (length(observacion) <= 200),
  fecha_pago date,                                  -- vacío: no la han pagado
  creada_en timestamptz not null default now(),
  creada_por_nombre text
);
create unique index if not exists rem_facturas_numero on web.rem_facturas (upper(numero));

-- Sin fila: pendiente de facturar
create table if not exists web.rem_facturacion (
  remision_id uuid primary key references web.rem_remisiones(id),
  estado text not null check (estado in ('facturada', 'no_facturable')),
  factura_id uuid references web.rem_facturas(id),
  check ((estado = 'facturada') = (factura_id is not null))
);
create index if not exists rem_facturacion_factura on web.rem_facturacion (factura_id);

create table if not exists web.rem_tarifas (
  id uuid primary key default gen_random_uuid(),
  servicio_id uuid not null references web.rem_servicios(id),
  cliente_id uuid references web.rem_clientes(id),  -- vacío: precio para todos
  precio numeric(12,2) check (precio >= 0),         -- vacío en uno especial: ese cliente vuelve al precio de todos
  vigente_desde date not null,
  creada_en timestamptz not null default now(),
  creada_por_nombre text,
  check (precio is not null or cliente_id is not null)
);
create unique index if not exists rem_tarifas_base on web.rem_tarifas (servicio_id, vigente_desde) where cliente_id is null;
create unique index if not exists rem_tarifas_especial on web.rem_tarifas (servicio_id, cliente_id, vigente_desde) where cliente_id is not null;

-- Un renglón por cada servicio de la remisión. Precio vacío: ese día no había tarifa.
create table if not exists web.rem_remisiones_finanzas (
  remision_id uuid not null references web.rem_remisiones(id),
  item int not null,
  servicio text not null,
  cantidad numeric(9,2) not null,
  unidad text not null default '',
  precio_unitario_snapshot numeric(12,2),
  subtotal_calculado numeric(14,2),
  calculado_en timestamptz not null default now(),
  primary key (remision_id, item)
);

create table if not exists web.rem_gastos (
  id uuid primary key,
  placa text not null references web.rem_vehiculos(placa),
  fecha date not null,
  categoria text not null check (categoria in ('combustible', 'peajes', 'viaticos', 'mantenimiento', 'lavado', 'otros')),
  monto numeric(12,2) not null check (monto > 0),
  salida_id uuid references web.rem_salidas(id),
  galones numeric(8,2) check (galones > 0),
  comprobante_num text not null default '' check (length(comprobante_num) <= 40),
  foto_url text,
  nota text not null default '' check (length(nota) <= 200),
  creado_en timestamptz not null default now(),
  creado_por_nombre text,
  anulado boolean not null default false,
  anulado_motivo text not null default ''
);
create index if not exists rem_gastos_fecha on web.rem_gastos (fecha);
create index if not exists rem_gastos_salida on web.rem_gastos (salida_id);

create table if not exists web.rem_documentos (
  id uuid primary key,
  placa text references web.rem_vehiculos(placa),
  conductor uuid,
  conductor_nombre text not null default '',
  tipo text not null check (tipo in ('soat', 'tecnomecanica', 'poliza', 'operacion', 'licencia', 'curso', 'otro')),
  nombre text not null default '' check (length(nombre) <= 60),       -- cuál póliza, cuál curso…
  categoria text not null default '' check (length(categoria) <= 10), -- la de la licencia
  numero text not null default '' check (length(numero) <= 40),
  entidad text not null default '' check (length(entidad) <= 60),
  fecha_emision date,
  fecha_vencimiento date not null,
  soporte_url text,
  creado_en timestamptz not null default now(),
  creado_por_nombre text,
  anulado boolean not null default false,
  check ((placa is null) <> (conductor is null)),
  check (fecha_emision is null or fecha_emision <= fecha_vencimiento)
);
create index if not exists rem_documentos_vence on web.rem_documentos (fecha_vencimiento) where not anulado;

-- ---------- 3. Quién lee qué ----------
do $$ declare t text; begin
  foreach t in array array['rem_facturas', 'rem_facturacion', 'rem_tarifas', 'rem_remisiones_finanzas', 'rem_gastos', 'rem_documentos'] loop
    execute format('alter table web.%I enable row level security', t);
    execute format('revoke all on web.%I from public, anon, authenticated', t);
    execute format('grant select on web.%I to authenticated', t);
    execute format('drop policy if exists %I on web.%I', t || '_leer', t);
    execute format('create policy %I on web.%I for select to authenticated using (%s)', t || '_leer', t,
      case when t in ('rem_tarifas', 'rem_remisiones_finanzas', 'rem_gastos') then 'web.es_admin()' else 'web.es_jefe(''remisiones'')' end);
  end loop;
end $$;

-- ---------- 4. La facturación de antes pasa a sus tablas ----------
insert into web.rem_facturas (numero, cliente_id, cliente, fecha, creada_por_nombre)
  select distinct on (upper(numero_factura)) numero_factura, cliente_id, cliente, coalesce(fecha_factura, (entregado_en at time zone 'America/Bogota')::date), 'Datos de antes'
  from web.rem_remisiones where estado_facturacion = 'facturada' and coalesce(numero_factura, '') <> '' order by upper(numero_factura), entregado_en
  on conflict (upper(numero)) do nothing;
insert into web.rem_facturacion (remision_id, estado, factura_id)
  select r.id, r.estado_facturacion, f.id from web.rem_remisiones r left join web.rem_facturas f on r.estado_facturacion = 'facturada' and upper(f.numero) = upper(r.numero_factura)
  where r.estado_facturacion = 'no_facturable' or (r.estado_facturacion = 'facturada' and f.id is not null)
  on conflict (remision_id) do update set estado = excluded.estado, factura_id = excluded.factura_id;
-- Las columnas quedan, pero vacías: el conductor puede leer esa tabla
update web.rem_remisiones r set estado_facturacion = 'pendiente', numero_factura = null, fecha_factura = null
  where (r.estado_facturacion <> 'pendiente' or r.numero_factura is not null) and exists (select 1 from web.rem_facturacion f where f.remision_id = r.id);

create or replace function web.rem_facturada(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.rem_facturacion where remision_id = p_id and estado = 'facturada');
$$;

create or replace function web.rem_anular(p_id uuid, p_motivo text) returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into r from web.rem_remisiones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if r.estado = 'anulada' then return r; end if;
  if web.rem_facturada(p_id) then raise exception 'YA_FACTURADA'; end if;
  antes := to_jsonb(r);
  update web.rem_remisiones set estado = 'anulada', motivo = v_motivo, anulada_en = now(), anulada_por = auth.uid(), anulada_por_nombre = web.rem_yo()
    where id = p_id returning * into r;
  perform web.rem_anotar('anular remisión', r.numero::text, v_motivo, antes, to_jsonb(r));
  return r;
end;
$$;

-- ---------- 5. Facturar una o varias remisiones del mismo cliente ----------
drop function if exists web.rem_facturar(uuid, text, text, date); -- escribía en rem_remisiones

create or replace function web.rem_facturar_varias(p_ids uuid[], p_estado text, p_numero text default null, p_fecha date default null, p_observacion text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare v_num text := left(trim(coalesce(p_numero, '')), 30); v_hoy date := (now() at time zone 'America/Bogota')::date; f web.rem_facturas; n int; v_cli text; v_cid uuid; v_lista text; v_antes jsonb; v_viejas uuid[];
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p_estado, '') not in ('pendiente', 'facturada', 'no_facturable') then raise exception 'ESTADO_NO_VALIDO'; end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then raise exception 'NO_EXISTE'; end if;
  if p_estado = 'facturada' and v_num = '' then raise exception 'FALTA_FACTURA'; end if;
  if p_fecha > v_hoy then raise exception 'FECHA_NO_VALIDA'; end if;
  perform 1 from web.rem_remisiones where id = any(p_ids) order by id for update;
  select count(*), min(cliente), (array_agg(cliente_id))[1], string_agg(numero::text, ', ' order by numero) into n, v_cli, v_cid, v_lista from web.rem_remisiones where id = any(p_ids);
  if n <> (select count(distinct x) from unnest(p_ids) x) then raise exception 'NO_EXISTE'; end if;
  if exists (select 1 from web.rem_remisiones where id = any(p_ids) and estado = 'anulada') then raise exception 'ESTA_ANULADA'; end if;
  if p_estado = 'facturada' and (select count(distinct coalesce(cliente_id::text, web.rem_normal(cliente))) from web.rem_remisiones where id = any(p_ids)) > 1 then raise exception 'VARIOS_CLIENTES'; end if;
  select jsonb_agg(jsonb_build_object('remision', r.numero, 'estado', x.estado, 'factura', fa.numero)), array_agg(distinct x.factura_id) filter (where x.factura_id is not null) into v_antes, v_viejas
    from web.rem_facturacion x join web.rem_remisiones r on r.id = x.remision_id left join web.rem_facturas fa on fa.id = x.factura_id where x.remision_id = any(p_ids);
  if p_estado = 'facturada' then
    select * into f from web.rem_facturas where upper(numero) = upper(v_num) for update;
    if found then
      if coalesce(f.cliente_id::text, web.rem_normal(f.cliente)) <> coalesce(v_cid::text, web.rem_normal(v_cli)) then raise exception 'FACTURA_DE_OTRO'; end if;
      if f.fecha_pago is not null and exists (select 1 from unnest(p_ids) i where not exists (select 1 from web.rem_facturacion x where x.remision_id = i and x.factura_id = f.id)) then raise exception 'FACTURA_COBRADA'; end if;
      update web.rem_facturas set fecha = coalesce(p_fecha, fecha), observacion = coalesce(nullif(left(trim(coalesce(p_observacion, '')), 200), ''), observacion) where id = f.id;
    else
      insert into web.rem_facturas (numero, cliente_id, cliente, fecha, observacion, creada_por_nombre)
      values (v_num, v_cid, v_cli, coalesce(p_fecha, v_hoy), left(trim(coalesce(p_observacion, '')), 200), web.rem_yo()) returning * into f;
    end if;
  end if;
  -- A una factura ya cobrada no se le quitan remisiones
  if exists (select 1 from web.rem_facturas where id = any(coalesce(v_viejas, '{}')) and fecha_pago is not null and id is distinct from f.id) then raise exception 'FACTURA_COBRADA'; end if;
  if p_estado = 'pendiente' then delete from web.rem_facturacion where remision_id = any(p_ids);
  else
    insert into web.rem_facturacion (remision_id, estado, factura_id) select distinct i, p_estado, f.id from unnest(p_ids) i
    on conflict (remision_id) do update set estado = excluded.estado, factura_id = excluded.factura_id;
  end if;
  -- La factura que se quedó sin remisiones deja de existir (queda en la auditoría)
  delete from web.rem_facturas x where x.id = any(coalesce(v_viejas, '{}')) and not exists (select 1 from web.rem_facturacion y where y.factura_id = x.id);
  perform web.rem_anotar('facturación', left(v_lista, 300), nullif(left(trim(coalesce(p_observacion, '')), 200), ''), v_antes, jsonb_build_object('estado', p_estado, 'factura', f.numero, 'fecha', coalesce(p_fecha, f.fecha)));
  return n;
end;
$$;

-- p_fecha vacía: se equivocaron, todavía no la han pagado
create or replace function web.rem_cobrar_factura(p_id uuid, p_fecha date) returns void
language plpgsql security definer set search_path = '' as $$
declare f web.rem_facturas;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  select * into f from web.rem_facturas where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if p_fecha > (now() at time zone 'America/Bogota')::date or p_fecha < f.fecha then raise exception 'FECHA_NO_VALIDA'; end if;
  if f.fecha_pago is not distinct from p_fecha then return; end if;
  update web.rem_facturas set fecha_pago = p_fecha where id = p_id;
  perform web.rem_anotar(case when p_fecha is null then 'quitar pago de factura' else 'factura pagada' end, f.numero, null, jsonb_build_object('fecha_pago', f.fecha_pago), jsonb_build_object('fecha_pago', p_fecha));
end;
$$;

-- ---------- 6. Precios ----------
-- El especial del cliente gana; si no tiene (o se le quitó), el de todos. Cuenta el último que ya estaba vigente ese día.
create or replace function web.rem_precio(p_servicio text, p_cliente uuid, p_dia date) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select t.precio from web.rem_tarifas t join web.rem_servicios s on s.id = t.servicio_id where web.rem_normal(s.nombre) = web.rem_normal(p_servicio) and t.cliente_id = p_cliente and t.vigente_desde <= p_dia order by t.vigente_desde desc limit 1),
    (select t.precio from web.rem_tarifas t join web.rem_servicios s on s.id = t.servicio_id where web.rem_normal(s.nombre) = web.rem_normal(p_servicio) and t.cliente_id is null and t.vigente_desde <= p_dia order by t.vigente_desde desc limit 1));
$$;

create or replace function web.rem_valorar(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from web.rem_remisiones_finanzas where remision_id = p_id;
  insert into web.rem_remisiones_finanzas (remision_id, item, servicio, cantidad, unidad, precio_unitario_snapshot, subtotal_calculado)
  select r.id, i.n, i.x ->> 'servicio', (i.x ->> 'cantidad')::numeric, coalesce(i.x ->> 'unidad', ''), p.v, round(p.v * (i.x ->> 'cantidad')::numeric, 2)
  from web.rem_remisiones r cross join lateral jsonb_array_elements(r.items) with ordinality i(x, n)
    cross join lateral (select web.rem_precio(i.x ->> 'servicio', r.cliente_id, (r.entregado_en at time zone 'America/Bogota')::date) v) p where r.id = p_id;
end;
$$;

-- Si algo falla con los precios, la entrega se guarda igual: queda "sin precio" y el administrador la recalcula
create or replace function web.rem_al_valorar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin perform web.rem_valorar(new.id); exception when others then raise warning 'rem_valorar %: %', new.id, sqlerrm; end;
  return new;
end;
$$;
drop trigger if exists rem_remisiones_valorar on web.rem_remisiones;
create trigger rem_remisiones_valorar after insert on web.rem_remisiones for each row execute function web.rem_al_valorar();
drop trigger if exists rem_remisiones_revalorar on web.rem_remisiones;
create trigger rem_remisiones_revalorar after update of items, cliente_id on web.rem_remisiones for each row
  when (old.items is distinct from new.items or old.cliente_id is distinct from new.cliente_id) execute function web.rem_al_valorar();

create or replace function web.rem_guardar_tarifa(p_servicio uuid, p_cliente uuid, p_precio numeric, p_desde date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_ref text;
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if p_desde is null then raise exception 'FECHA_NO_VALIDA'; end if;
  if (p_precio is null and p_cliente is null) or p_precio < 0 or p_precio > 999999999 then raise exception 'PRECIO_NO_VALIDO'; end if;
  select s.nombre || coalesce(' · ' || (select nombre from web.rem_clientes where id = p_cliente), '') into v_ref from web.rem_servicios s where s.id = p_servicio;
  if v_ref is null or (p_cliente is not null and not exists (select 1 from web.rem_clientes where id = p_cliente)) then raise exception 'NO_EXISTE'; end if;
  perform pg_advisory_xact_lock(hashtext('rem_tarifas'));
  select to_jsonb(t) into v_antes from web.rem_tarifas t where servicio_id = p_servicio and cliente_id is not distinct from p_cliente and vigente_desde = p_desde;
  if v_antes is not null then
    update web.rem_tarifas set precio = p_precio, creada_en = now(), creada_por_nombre = web.rem_yo() where id = (v_antes ->> 'id')::uuid;
  else
    insert into web.rem_tarifas (servicio_id, cliente_id, precio, vigente_desde, creada_por_nombre) values (p_servicio, p_cliente, p_precio, p_desde, web.rem_yo());
  end if;
  perform web.rem_anotar_admin('cambiar tarifa', v_ref, null, v_antes, jsonb_build_object('precio', p_precio, 'vigente_desde', p_desde));
end;
$$;

-- Vuelve a poner precio a remisiones ya hechas. p_todas false: solo a las que no tienen.
create or replace function web.rem_recalcular(p_desde date, p_hasta date, p_todas boolean, p_motivo text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_motivo text := left(trim(coalesce(p_motivo, '')), 200); a numeric; b numeric;
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then raise exception 'FECHA_NO_VALIDA'; end if;
  select array_agg(r.id) into v_ids from web.rem_remisiones r where r.estado = 'vigente' and (r.entregado_en at time zone 'America/Bogota')::date between p_desde and p_hasta
    and (p_todas or not exists (select 1 from web.rem_remisiones_finanzas f where f.remision_id = r.id) or exists (select 1 from web.rem_remisiones_finanzas f where f.remision_id = r.id and f.precio_unitario_snapshot is null));
  if v_ids is null then return 0; end if;
  select coalesce(sum(subtotal_calculado), 0) into a from web.rem_remisiones_finanzas where remision_id = any(v_ids);
  perform web.rem_valorar(i) from unnest(v_ids) i;
  select coalesce(sum(subtotal_calculado), 0) into b from web.rem_remisiones_finanzas where remision_id = any(v_ids);
  perform web.rem_anotar_admin('recalcular precios', p_desde || ' a ' || p_hasta, v_motivo, jsonb_build_object('remisiones', cardinality(v_ids), 'total', a), jsonb_build_object('total', b));
  return cardinality(v_ids);
end;
$$;

-- ---------- 7. Gastos ----------
create or replace function web.rem_guardar_gasto(p_id uuid, p jsonb) returns web.rem_gastos
language plpgsql security definer set search_path = '' as $$
declare g web.rem_gastos; antes jsonb; v_placa text := p ->> 'placa'; v_sal uuid := nullif(p ->> 'salida', '')::uuid; v_monto numeric; v_gal numeric; v_fecha date := nullif(p ->> 'fecha', '')::date;
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if not exists (select 1 from web.rem_vehiculos where placa = v_placa) then raise exception 'SIN_VEHICULO'; end if;
  if coalesce(p ->> 'monto', '') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or (p ->> 'monto')::numeric <= 0 then raise exception 'PRECIO_NO_VALIDO'; end if;
  if coalesce(p ->> 'galones', '') !~ '^([0-9]{1,6}([.][0-9]{1,2})?)?$' then raise exception 'FALTA_CANTIDAD'; end if;
  if coalesce(p ->> 'categoria', '') not in ('combustible', 'peajes', 'viaticos', 'mantenimiento', 'lavado', 'otros') then raise exception 'FALTA_CATEGORIA'; end if;
  if v_fecha is null or v_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_NO_VALIDA'; end if;
  if v_sal is not null and not exists (select 1 from web.rem_salidas where id = v_sal and placa = v_placa and estado <> 'anulada') then raise exception 'SALIDA_DE_OTRO_CARRO'; end if;
  v_monto := (p ->> 'monto')::numeric; v_gal := case when p ->> 'categoria' = 'combustible' then nullif(nullif(p ->> 'galones', '')::numeric, 0) end;
  select * into g from web.rem_gastos where id = p_id for update;
  if found and g.anulado then raise exception 'ESTA_ANULADA'; end if;
  antes := case when g.id is not null then to_jsonb(g) end;
  insert into web.rem_gastos as x (id, placa, fecha, categoria, monto, salida_id, galones, comprobante_num, foto_url, nota, creado_por_nombre)
  values (p_id, v_placa, v_fecha, p ->> 'categoria', v_monto, v_sal, v_gal, left(trim(coalesce(p ->> 'comprobante', '')), 40),
    coalesce(web.rem_archivo('gastos/' || p_id || '.jpg'), web.rem_archivo('gastos/' || p_id || '.pdf')), left(trim(coalesce(p ->> 'nota', '')), 200), web.rem_yo())
  on conflict (id) do update set placa = excluded.placa, fecha = excluded.fecha, categoria = excluded.categoria, monto = excluded.monto, salida_id = excluded.salida_id, galones = excluded.galones,
    comprobante_num = excluded.comprobante_num, foto_url = excluded.foto_url, nota = excluded.nota returning * into g;
  if antes is distinct from to_jsonb(g) then perform web.rem_anotar_admin(case when antes is null then 'registrar gasto' else 'cambiar gasto' end, g.placa, null, antes, to_jsonb(g)); end if;
  return g;
end;
$$;

create or replace function web.rem_anular_gasto(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare g web.rem_gastos; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.rem_gastos set anulado = true, anulado_motivo = v_motivo where id = p_id and not anulado returning * into g;
  if found then perform web.rem_anotar_admin('anular gasto', g.placa, v_motivo, to_jsonb(g), null); end if;
end;
$$;

-- ---------- 8. Documentos de vehículos y conductores ----------
create or replace function web.rem_guardar_documento(p_id uuid, p jsonb) returns web.rem_documentos
language plpgsql security definer set search_path = '' as $$
declare d web.rem_documentos; antes jsonb; v_placa text := nullif(p ->> 'placa', ''); v_con uuid := nullif(p ->> 'conductor', '')::uuid; v_nom text := ''; v_tipo text := coalesce(p ->> 'tipo', '');
  v_vence date := nullif(p ->> 'vence', '')::date; v_emite date := nullif(p ->> 'emite', '')::date;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if (v_placa is null) = (v_con is null) then raise exception 'FALTA_DUENO'; end if;
  if v_placa is not null and (v_tipo not in ('soat', 'tecnomecanica', 'poliza', 'operacion', 'otro') or not exists (select 1 from web.rem_vehiculos where placa = v_placa)) then raise exception 'FALTA_TIPO'; end if;
  if v_con is not null then
    if v_tipo not in ('licencia', 'curso', 'otro') then raise exception 'FALTA_TIPO'; end if;
    select nombre into v_nom from web.perfiles where id = v_con; if v_nom is null then raise exception 'FALTA_DUENO'; end if;
  end if;
  if v_vence is null or v_emite > v_vence then raise exception 'FALTA_VENCIMIENTO'; end if;
  if v_tipo = 'otro' and length(trim(coalesce(p ->> 'nombre', ''))) < 2 then raise exception 'FALTA_TIPO'; end if;
  select * into d from web.rem_documentos where id = p_id for update;
  antes := case when d.id is not null then to_jsonb(d) end;
  insert into web.rem_documentos (id, placa, conductor, conductor_nombre, tipo, nombre, categoria, numero, entidad, fecha_emision, fecha_vencimiento, soporte_url, creado_por_nombre)
  values (p_id, v_placa, v_con, v_nom, v_tipo, left(trim(coalesce(p ->> 'nombre', '')), 60), left(upper(trim(coalesce(p ->> 'categoria', ''))), 10), left(trim(coalesce(p ->> 'numero', '')), 40), left(trim(coalesce(p ->> 'entidad', '')), 60),
    v_emite, v_vence, coalesce(web.rem_archivo('documentos/' || p_id || '.pdf'), web.rem_archivo('documentos/' || p_id || '.jpg')), web.rem_yo())
  on conflict (id) do update set placa = excluded.placa, conductor = excluded.conductor, conductor_nombre = excluded.conductor_nombre, tipo = excluded.tipo, nombre = excluded.nombre, categoria = excluded.categoria, numero = excluded.numero,
    entidad = excluded.entidad, fecha_emision = excluded.fecha_emision, fecha_vencimiento = excluded.fecha_vencimiento, soporte_url = excluded.soporte_url returning * into d;
  if antes is distinct from to_jsonb(d) then perform web.rem_anotar(case when antes is null then 'agregar documento' else 'cambiar documento' end, coalesce(d.placa, d.conductor_nombre), d.tipo, antes, to_jsonb(d)); end if;
  return d;
end;
$$;

create or replace function web.rem_quitar_documento(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare d web.rem_documentos; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.rem_documentos set anulado = true where id = p_id and not anulado returning * into d;
  if found then perform web.rem_anotar('quitar documento', coalesce(d.placa, d.conductor_nombre), v_motivo, to_jsonb(d), null); end if;
end;
$$;

-- ---------- 9. Lecturas del jefe. La plata solo va si es administrador. ----------
create or replace function web.rem_json(r web.rem_remisiones) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) || coalesce((select jsonb_build_object('estado_facturacion', x.estado, 'factura_id', x.factura_id, 'numero_factura', f.numero, 'fecha_factura', f.fecha, 'fecha_pago', f.fecha_pago)
      from web.rem_facturacion x left join web.rem_facturas f on f.id = x.factura_id where x.remision_id = r.id), '{"estado_facturacion":"pendiente"}'::jsonb)
    || case when web.es_admin() then jsonb_build_object('valor', (select case when count(*) = 0 or bool_or(subtotal_calculado is null) then null else sum(subtotal_calculado) end from web.rem_remisiones_finanzas where remision_id = r.id)) else '{}'::jsonb end;
$$;

create or replace function web.rem_ver(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return (select web.rem_json(r) from web.rem_remisiones r where id = p_id);
end;
$$;

-- "4352", "PROV-7F3A" o el número de una factura
create or replace function web.rem_buscar(p_texto text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t text := upper(left(trim(coalesce(p_texto, '')), 40)); v text := regexp_replace(t, '[^A-Z0-9]', '', 'g'); v_cod text := regexp_replace(v, '^PROV', '');
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if v = '' then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(web.rem_json(r) order by r.entregado_en desc), '[]') from (select r.* from web.rem_remisiones r
    left join web.rem_facturacion x on x.remision_id = r.id left join web.rem_facturas f on f.id = x.factura_id
    where r.numero::text = regexp_replace(v, '^NO', '') or (length(v_cod) >= 4 and v_cod ~ '^[0-9A-F]+$' and r.codigo_provisional like 'PROV-' || v_cod || '%')
      or regexp_replace(upper(f.numero), '[^A-Z0-9]', '', 'g') = v order by r.entregado_en desc limit 100) r);
end;
$$;

create or replace function web.rem_por_facturar() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'pendientes', (select coalesce(jsonb_agg(web.rem_json(r) order by r.entregado_en, r.id), '[]') from web.rem_remisiones r where r.estado = 'vigente' and not exists (select 1 from web.rem_facturacion x where x.remision_id = r.id)),
    -- Las que no han pagado, todas; las pagadas, de los últimos 90 días
    'facturas', (select coalesce(jsonb_agg(to_jsonb(f) || jsonb_build_object('remisiones', c.n) || case when web.es_admin() then jsonb_build_object('valor', c.valor) else '{}'::jsonb end order by f.fecha desc, f.numero), '[]')
      from web.rem_facturas f cross join lateral (select count(distinct x.remision_id) n, case when bool_or(z.subtotal_calculado is null) then null else sum(z.subtotal_calculado) end valor
        from web.rem_facturacion x left join web.rem_remisiones_finanzas z on z.remision_id = x.remision_id where x.factura_id = f.id) c
      where f.fecha_pago is null or f.fecha_pago > current_date - 90));
end;
$$;

create or replace function web.rem_clientes_actividad() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('cliente_id', a.cliente_id, 'primera', a.primera, 'ultima', a.ultima, 'entregas', a.n, 'unidades', u.l)), '[]')
    from (select cliente_id, min(entregado_en) primera, max(entregado_en) ultima, count(*) n from web.rem_remisiones where estado = 'vigente' and cliente_id is not null group by cliente_id) a
    cross join lateral (select jsonb_agg(jsonb_build_object('unidad', t.unidad, 'total', t.total) order by t.total desc) l from (select min(i ->> 'unidad') unidad, sum((i ->> 'cantidad')::numeric) total
      from web.rem_remisiones r cross join lateral jsonb_array_elements(r.items) i where r.cliente_id = a.cliente_id and r.estado = 'vigente' group by web.rem_normal(i ->> 'unidad')) t) u);
end;
$$;

-- Todo lo de un período (los dos días incluidos). p_corto: solo lo necesario para comparar con el período anterior.
create or replace function web.rem_reporte(p_desde date, p_hasta date, p_corto boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := p_desde::timestamp at time zone 'America/Bogota'; b timestamptz := (p_hasta + 1)::timestamp at time zone 'America/Bogota'; v_admin boolean := web.es_admin(); j jsonb;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then raise exception 'PERIODO_NO_VALIDO'; end if;
  j := jsonb_build_object(
    'salidas', (select coalesce(jsonb_agg(to_jsonb(s) order by s.salio_en desc, s.id), '[]') from web.rem_salidas s where s.salio_en >= a and s.salio_en < b),
    -- Unos días más, para saber qué salidas del final del período no entregaron nada
    'remisiones', (select coalesce(jsonb_agg(web.rem_json(r) order by r.entregado_en desc, r.id), '[]') from web.rem_remisiones r where r.entregado_en >= a and r.entregado_en < b + interval '3 days'));
  if v_admin then
    j := j || jsonb_build_object(
      'finanzas', (select coalesce(jsonb_agg(jsonb_build_object('remision_id', f.remision_id, 'item', f.item, 'precio_unitario_snapshot', f.precio_unitario_snapshot, 'subtotal_calculado', f.subtotal_calculado)), '[]')
        from web.rem_remisiones_finanzas f join web.rem_remisiones r on r.id = f.remision_id where r.entregado_en >= a and r.entregado_en < b),
      'gastos', (select coalesce(jsonb_agg(to_jsonb(g) order by g.fecha desc, g.creado_en desc), '[]') from web.rem_gastos g where not g.anulado and g.fecha between p_desde and p_hasta));
  end if;
  if not p_corto then
    j := j || jsonb_build_object(
      'preoperacionales', (select coalesce(jsonb_agg(to_jsonb(x) order by x.hecho_en desc), '[]') from web.rem_preoperacionales x where x.hecho_en >= a and x.hecho_en < b),
      'correcciones', (select coalesce(jsonb_agg(to_jsonb(x) order by x.creada_en desc), '[]') from web.rem_solicitudes_correccion x where x.creada_en >= a and x.creada_en < b),
      'auditoria', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (select id, cuando, quien_nombre, accion, referencia, motivo, antes, despues from web.rem_auditoria
        where cuando >= a and cuando < b and (v_admin or not solo_admin) order by id desc limit 2000) x));
  end if;
  return j;
end;
$$;

-- ---------- 10. Quién puede llamar cada función ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_anotar_admin', 'rem_facturada', 'rem_anular', 'rem_facturar_varias', 'rem_cobrar_factura', 'rem_precio', 'rem_valorar', 'rem_al_valorar', 'rem_guardar_tarifa', 'rem_recalcular',
      'rem_guardar_gasto', 'rem_anular_gasto', 'rem_guardar_documento', 'rem_quitar_documento', 'rem_json', 'rem_ver', 'rem_buscar', 'rem_por_facturar', 'rem_clientes_actividad', 'rem_reporte') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname not in ('rem_anotar_admin', 'rem_facturada', 'rem_precio', 'rem_valorar', 'rem_al_valorar', 'rem_json') then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'nadie escribe directo en las tablas', not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'web' and c.relkind = 'r' and c.relname like 'rem\_%' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT')
    or has_table_privilege('authenticated', c.oid, 'UPDATE') or has_table_privilege('authenticated', c.oid, 'DELETE') or has_table_privilege('anon', c.oid, 'SELECT')))
union all select 'precios, valores y gastos: solo el administrador', (select count(*) = 3 from pg_policies where schemaname = 'web' and tablename in ('rem_tarifas', 'rem_remisiones_finanzas', 'rem_gastos') and qual like '%es_admin()%')
union all select 'la facturación ya no está donde la lee el conductor', not exists (select 1 from web.rem_remisiones where estado_facturacion <> 'pendiente' or numero_factura is not null)
union all select 'nadie llama las funciones internas de precios', not has_function_privilege('authenticated', 'web.rem_precio(text,uuid,date)', 'EXECUTE') and not has_function_privilege('authenticated', 'web.rem_json(web.rem_remisiones)', 'EXECUTE')
union all select 'hay una sola versión de cada función', (select count(*) = count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'web' and p.proname like 'rem\_%')
union all select 'el Inicio sigue contando viajes', to_regprocedure('web.inicio_remisiones(timestamptz,timestamptz)') is null
  or (web.inicio_remisiones('-infinity'::timestamptz, 'infinity'::timestamptz) ->> 'viajes')::int = (select count(*) from web.rem_salidas where estado = 'cerrada');
