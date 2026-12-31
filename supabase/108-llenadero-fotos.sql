-- ============================================================
-- 108 · Llenadero: fotos de las transferencias y de los pagos de crédito, con copia en Google Drive
-- Ejecutar DESPUÉS del 107 (y del 91, 99 y 103). Se puede repetir. No cambia ventas, cajas, pagos ni cierres, y no borra nada al instalarse.
-- Orden: 1) este archivo  2) volver a publicar la función "drive"  3) la página.
--   · La foto de una venta por transferencia la pone quien la hizo, el gerente o el administrador. Si falta, avisa y no tranca.
--   · Las fotos que faltan cuentan desde que se instala este archivo.
--   · En Drive: Llenadero / AA-MM / Transferencias  y  Llenadero / AA-MM / Pagos de crédito.
--   · Al mes se borra solo la foto de Supabase, y SOLO si Drive confirma que la tiene igual. Las del portal no se borran.
-- "soporte" guarda la ruta en llen-comprobantes; con "portal:" adelante está en portal-comprobantes, y con "drive:" ya quedó solo en Drive.
-- ============================================================
do $$ begin
  if to_regprocedure('web.drive_fotos_fuera()') is null then raise exception 'Primero ejecute 107-drive-automatico.sql'; end if;
  if to_regclass('web.llen_transferencias') is null or to_regclass('web.portal_pagos') is null then raise exception 'Primero ejecute el 91 y el 103'; end if;
end $$;
begin;

create table if not exists web.llen_fotos (
  despacho_id text primary key,   -- sin enlace: si la venta se anula, la foto queda de prueba
  ref         uuid not null unique default gen_random_uuid(), -- con este número va a Drive
  soporte     text not null,
  puesta_por  uuid,
  puesta_en   timestamptz not null default now()
);
create table if not exists web.llen_fotos_desde (id boolean primary key default true check (id), desde timestamptz not null default now());
insert into web.llen_fotos_desde (id) values (true) on conflict (id) do nothing;
alter table web.llen_fotos enable row level security;
alter table web.llen_fotos_desde enable row level security;
revoke all on web.llen_fotos, web.llen_fotos_desde from public, anon, authenticated;

drop policy if exists llen_comprobantes_subir on storage.objects;
create policy llen_comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'llen-comprobantes' and web.llen_puede() and name ~ '^(consignaciones|pagos|ventas)/[A-Za-z0-9-]{1,90}\.(jpg|webp)$');

create or replace function web.llen_poner_soporte(p_tipo text, p_id text, p_ruta text) returns void
language plpgsql security definer set search_path = '' as $$
declare v web.llen_despachos; f web.llen_fotos; tab text := case p_tipo when 'consignacion' then 'llen_consignaciones' when 'pago' then 'llen_pagos_credito' when 'anticipo' then 'llen_anticipos' end; k jsonb; v_jefe boolean := web.es_jefe('llenadero');
begin
  if not web.llen_puede() or (tab is null and p_tipo is distinct from 'venta') or (p_tipo not in ('consignacion', 'venta') and not v_jefe) then raise exception 'SIN_PERMISO'; end if;
  if p_ruta is null or p_ruta !~ '^(consignaciones|pagos|ventas)/[A-Za-z0-9-]{1,90}\.(jpg|webp)$'
    or not exists (select 1 from storage.objects o where o.bucket_id = 'llen-comprobantes' and o.name = p_ruta and o.owner_id = auth.uid()::text) then raise exception 'FOTO_NO_VALIDA'; end if;
  -- La de una venta por transferencia: quien la hizo, el gerente o el administrador. Va aparte: no toca la venta, la caja ni un mes cerrado
  if p_tipo = 'venta' then
    select * into v from web.llen_despachos where id = p_id for update;
    if not found then raise exception 'NO_EXISTE'; end if;
    if not v_jefe and v.creado_por is distinct from auth.uid() then raise exception 'SIN_PERMISO'; end if;
    if v.modo <> 'Contado' or v.medio is distinct from 'Transferencia' or v.entrega_id is not null then raise exception 'NO_ES_TRANSFERENCIA'; end if;
    select * into f from web.llen_fotos where despacho_id = p_id for update;
    if f.soporte = p_ruta then return; end if;
    if f.soporte like 'drive:%' then raise exception 'FOTO_EN_DRIVE'; end if;
    if f.soporte is not null and not v_jefe and exists (select 1 from web.llen_transferencias t where t.despacho_id = p_id) then raise exception 'FOTO_YA_ESTA'; end if;
    insert into web.llen_fotos (despacho_id, soporte, puesta_por) values (p_id, p_ruta, auth.uid())
    on conflict (despacho_id) do update set soporte = excluded.soporte, puesta_por = excluded.puesta_por, puesta_en = now();
    if f.soporte is not null then perform web.turnos_anotar('llenadero', 'foto cambiada', 'venta ' || p_id, null, jsonb_build_object('foto', f.soporte), jsonb_build_object('foto', p_ruta)); end if;
    return;
  end if;
  execute format('select to_jsonb(t) from web.%I t where t.id::text = $1 for update', tab) into k using p_id;
  if k is null then raise exception 'NO_EXISTE'; end if;
  if not v_jefe and k->>'creado_por' is distinct from auth.uid()::text then raise exception 'SIN_PERMISO'; end if;
  if k->>'soporte' = p_ruta then return; end if;
  if k->>'soporte' like 'drive:%' then raise exception 'FOTO_EN_DRIVE'; end if;
  -- Ya verificada: la foto que miró el administrador no se cambia por otra
  if k->>'soporte' is not null and not web.es_admin() and (p_tipo <> 'consignacion' or k->>'estado' <> 'pendiente') then raise exception 'FOTO_YA_ESTA'; end if;
  execute format('update web.%I t set soporte = $2, soporte_en = now() where t.id::text = $1', tab) using p_id, p_ruta;
  -- La misma transferencia cubre el pago y lo que sobró
  if p_tipo = 'pago' then update web.llen_anticipos set soporte = p_ruta, soporte_en = now() where pago_id = p_id::bigint and soporte is null; end if;
  if k->>'soporte' is not null then perform web.turnos_anotar('llenadero', 'foto cambiada', p_tipo || ' ' || coalesce(k->>'numero', p_id), null, jsonb_build_object('foto', k->'soporte'), jsonb_build_object('foto', p_ruta)); end if;
end;
$$;

-- Cómo va la foto de estas ventas. puede: ponerla o cambiarla. ver: abrirla
create or replace function web.llen_fotos_ventas(p_ids text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_jefe boolean := web.es_jefe('llenadero'); yo uuid := auth.uid();
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'soporte', f.soporte, 'puede', v_jefe or d.creado_por is not distinct from yo, 'ver', f.soporte is not null and (v_jefe or f.puesta_por is not distinct from yo), 'cuenta', d.creado_en >= (select desde from web.llen_fotos_desde))), '[]')
    from web.llen_despachos d left join web.llen_fotos f on f.despacho_id = d.id
    where d.id = any (p_ids[1:1000]) and d.modo = 'Contado' and d.medio = 'Transferencia' and d.entrega_id is null);
end;
$$;

-- Lo que falta: el gerente y el administrador ven todo; el empleado, sus ventas
create or replace function web.llen_fotos_faltan() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_jefe boolean := web.es_jefe('llenadero'); v_desde timestamptz := (select desde from web.llen_fotos_desde);
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha desc, x.cuando desc), '[]') from (
    select 'venta' as tipo, d.id, d.fecha, d.creado_en as cuando, coalesce(nullif(btrim(d.conductor), ''), d.empresa) as empresa, d.placa, d.valor::numeric, d.operador as quien, d.turno_id as turno
    from web.llen_despachos d where d.modo = 'Contado' and d.medio = 'Transferencia' and d.entrega_id is null and d.creado_en >= v_desde and (v_jefe or d.creado_por = auth.uid())
      and not exists (select 1 from web.llen_fotos f where f.despacho_id = d.id)
    union all
    select 'pago', g.id::text, g.fecha_pago, g.registrado_en, g.empresa, '', g.valor_total, 'Pago No. ' || g.numero, null
    from web.llen_pagos_credito g where v_jefe and g.estado = 'activo' and g.soporte is null and g.registrado_en >= v_desde and g.metodo not in ('Saldo a favor', 'Nota de ajuste')
    union all
    select 'anticipo', a.id::text, a.fecha_pago, a.registrado_en, a.empresa, '', a.valor, 'Saldo a favor', null
    from web.llen_anticipos a where v_jefe and a.estado = 'activo' and a.soporte is null and a.pago_id is null and a.registrado_en >= v_desde
    order by 3 desc, 4 desc limit 300) x);
end;
$$;

-- Un pago que el cliente reportó en el portal ya trae su foto
create or replace function web.llen_foto_portal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update web.llen_pagos_credito set soporte = 'portal:' || new.foto, soporte_en = now() where id = new.llen_pago_id and soporte is null;
  update web.llen_anticipos set soporte = 'portal:' || new.foto, soporte_en = now() where (id = new.llen_anticipo_id or pago_id = new.llen_pago_id) and soporte is null;
  return null;
end;
$$;
drop trigger if exists trg_llen_foto_portal on web.portal_pagos;
create trigger trg_llen_foto_portal after update on web.portal_pagos for each row
  when (new.modulo = 'llenadero' and new.estado = 'aprobado' and old.estado is distinct from new.estado) execute function web.llen_foto_portal();
update web.llen_pagos_credito g set soporte = 'portal:' || p.foto, soporte_en = now() from web.portal_pagos p where p.llen_pago_id = g.id and p.estado = 'aprobado' and g.soporte is null;
update web.llen_anticipos a set soporte = 'portal:' || p.foto, soporte_en = now() from web.portal_pagos p where p.llen_anticipo_id = a.id and p.estado = 'aprobado' and a.soporte is null;

-- ---------- Google Drive: lo mismo del 107, más el Llenadero ----------
alter table web.drive_archivos drop constraint if exists drive_archivos_modulo_check;
alter table web.drive_archivos add constraint drive_archivos_modulo_check check (modulo in ('servicios', 'parqueadero', 'llenadero'));
create or replace view web.drive_debe with (security_invoker = true) as
  select 'servicios'::text as modulo, 'recibo'::text as tipo, r.id as ref, r.entregado_en as fecha, null::text as ruta,
    md5(jsonb_build_array(r.numero, r.codigo_provisional, r.estado, r.cliente, r.direccion, r.ciudad, r.conductor_nombre, r.placa, r.items, r.observaciones,
      extract(epoch from r.salio_en), extract(epoch from r.entregado_en), r.recibe_nombre, r.recibe_cedula, r.firma_url is not null)::text) as origen, null::text as cubo, null::jsonb as datos
  from web.rem_remisiones r where r.numero is not null
  union all
  select 'servicios', 'foto', r.id, r.entregado_en, r.foto_entrega_url, md5(jsonb_build_array(r.foto_entrega_url, r.numero, r.cliente, extract(epoch from r.entregado_en))::text), null, null
  from web.rem_remisiones r where r.numero is not null and r.foto_entrega_url like 'entregas/%/foto.jpg'
    and exists (select 1 from storage.objects o where o.bucket_id = 'rem-evidencias' and o.name = r.foto_entrega_url)
  union all
  select 'parqueadero', 'foto', m.id, m.creado_en, m.foto, md5(jsonb_build_array(m.foto, m.empresa, m.placa)::text), null, null
  from web.parq_mensualidades m where not m.anulado and m.foto is not null
    and exists (select 1 from storage.objects o where o.bucket_id = 'parq-comprobantes' and o.name = m.foto)
  union all
  select 'llenadero', 'foto', x.ref, (x.dia + time '12:00') at time zone 'America/Bogota', x.ruta, md5(jsonb_build_array(x.ruta, x.dia, x.datos)::text), x.cubo, x.datos
  from (select l.ref, l.dia, l.datos, case when l.soporte like 'portal:%' then 'portal-comprobantes' else 'llen-comprobantes' end as cubo, regexp_replace(l.soporte, '^portal:', '') as ruta from (
      select f.ref, d.fecha as dia, f.soporte, jsonb_build_object('clase', 'venta', 'empresa', coalesce(nullif(btrim(d.conductor), ''), d.empresa), 'placa', d.placa, 'valor', d.valor) as datos
      from web.llen_fotos f join web.llen_despachos d on d.id = f.despacho_id and d.modo = 'Contado' and d.medio = 'Transferencia'
      union all -- la misma transferencia cubre el pago y lo que sobró
      select md5('llen_pago:' || g.id)::uuid, g.fecha_pago, g.soporte, jsonb_build_object('clase', 'pago', 'empresa', g.empresa, 'numero', g.numero,
        'valor', g.valor_total + coalesce((select sum(a.valor) from web.llen_anticipos a where a.pago_id = g.id and a.estado = 'activo'), 0))
      from web.llen_pagos_credito g where g.estado = 'activo'
      union all
      select a.id, a.fecha_pago, a.soporte, jsonb_build_object('clase', 'favor', 'empresa', a.empresa, 'valor', a.valor) from web.llen_anticipos a where a.estado = 'activo' and a.pago_id is null) l
    where l.soporte is not null and l.soporte not like 'drive:%') x
  where exists (select 1 from storage.objects o where o.bucket_id = x.cubo and o.name = x.ruta);
revoke all on web.drive_debe from public, anon, authenticated;

create or replace function web.drive_faltan() returns setof web.drive_debe
language sql stable security definer set search_path = '' as $$
  select d.* from web.drive_debe d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref
  where (a.ref is null or a.subido_en is null or a.origen is distinct from d.origen) and (a.siguiente_en is null or a.siguiente_en <= now());
$$;

create or replace function web.drive_foto_vencida(p_modulo text, p_ruta text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_modulo
    when 'servicios' then p_ruta like 'entregas/%/foto.jpg' and coalesce((select bool_and(r.entregado_en < now() - interval '30 days') from web.rem_remisiones r where r.foto_entrega_url = p_ruta), false)
    -- un pago de varios carros comparte la foto: todos tienen que haber cumplido el mes
    when 'parqueadero' then coalesce((select bool_and(m.creado_en < now() - interval '1 month') and bool_or(not m.anulado) from web.parq_mensualidades m where m.foto = p_ruta), false)
    -- las del portal no se borran: el cliente las ve allá. Una puesta tarde cuenta desde que se puso
    when 'llenadero' then coalesce((select bool_and(x.desde < now() - interval '1 month') from (
        select greatest(d.creado_en, f.puesta_en) as desde from web.llen_fotos f join web.llen_despachos d on d.id = f.despacho_id where f.soporte = p_ruta
        union all select greatest(g.registrado_en, g.soporte_en) from web.llen_pagos_credito g where g.soporte = p_ruta and g.estado = 'activo'
        union all select greatest(a.registrado_en, a.soporte_en) from web.llen_anticipos a where a.soporte = p_ruta and a.estado = 'activo') x), false)
    else false end;
$$;

create or replace function web.drive_tomar(p_max int default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c web.drive_config; v jsonb;
begin
  update web.drive_config set ocupado_hasta = now() + interval '3 minutes' where id and permiso is not null and (ocupado_hasta is null or ocupado_hasta < now()) returning * into c;
  if not found then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha, x.tipo desc, x.ref), '[]') into v from (
    select d.modulo, d.tipo, d.ref, d.fecha, d.ruta, d.origen, d.cubo, a.drive_id, a.carpeta as antes_carpeta, a.nombre as antes_nombre,
      case d.modulo when 'servicios' then (select to_jsonb(r) - 'motivo' from web.rem_remisiones r where r.id = d.ref)
        when 'llenadero' then d.datos
        else (select jsonb_build_object('empresa', m.empresa, 'placa', m.placa) from web.parq_mensualidades m where m.id = d.ref) end as datos
    from web.drive_faltan() d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref
    order by d.fecha, d.tipo desc, d.ref limit least(greatest(p_max, 1), 50)) x;
  return jsonb_build_object('permiso', c.permiso, 'trabajos', v, 'ajustes', (select ajustes from web.rem_config where id),
    'carpetas', (select coalesce(jsonb_object_agg(ruta, drive_id), '{}') from web.drive_carpetas),
    'borrar', (select coalesce(jsonb_agg(to_jsonb(b)), '[]') from (select * from web.drive_por_borrar() limit 20) b));
end;
$$;

create or replace function web.drive_fotos_fuera() returns int
language plpgsql security definer set search_path = '' as $$
declare s jsonb; p jsonb; ll record; n int := 0;
begin
  with f as (
    update web.rem_remisiones r set foto_entrega_url = null, foto_archivada_en = now(), foto_archivada_por = null
    from web.drive_archivos a
    where a.modulo = 'servicios' and a.tipo = 'foto' and a.ref = r.id and a.drive_id is not null and a.subido_en is not null and web.drive_foto_vencida('servicios', r.foto_entrega_url)
      and not exists (select 1 from storage.objects o where o.bucket_id = 'rem-evidencias' and o.name = r.foto_entrega_url)
    returning r.numero)
  select jsonb_agg(numero order by numero) into s from f;
  if s is not null then
    insert into web.rem_auditoria (quien_nombre, accion, referencia, motivo, antes)
    values ('Automático', 'sacar fotos viejas', jsonb_array_length(s) || ' fotos', 'Quedaron en Google Drive', jsonb_build_object('servicios', s));
  end if;

  with f as (
    select m.id, m.placa, m.foto, a.carpeta || '/' || a.nombre as ruta from web.parq_mensualidades m join web.drive_archivos a on a.modulo = 'parqueadero' and a.tipo = 'foto' and a.ref = m.id
    where not m.anulado and a.drive_id is not null and a.subido_en is not null and web.drive_foto_vencida('parqueadero', m.foto)
      and not exists (select 1 from storage.objects o where o.bucket_id = 'parq-comprobantes' and o.name = m.foto)
  ), g as ( -- un pago anulado que compartía la foto apunta al mismo archivo
    select m.id, coalesce(f.ruta, (select min(x.ruta) from f x where x.foto = m.foto)) as ruta from web.parq_mensualidades m left join f on f.id = m.id
    where f.id is not null or (m.anulado and m.foto in (select foto from f))
  ), h as (
    update web.parq_mensualidades m set foto = null, comprobante_archivado_en = now(), comprobante_archivado_por = null, comprobante_ruta_drive = g.ruta from g where m.id = g.id
    returning m.id, m.placa, g.ruta)
  select jsonb_agg(to_jsonb(h)) into p from h;
  if p is not null then
    insert into web.parq_auditoria (quien_nombre, accion, referencia, despues) values ('Automático', 'archivar comprobantes', jsonb_array_length(p) || ' pagos', jsonb_build_object('pagos', p));
  end if;

  -- Llenadero: la venta, el pago y lo que sobró siguen; en el sitio de la foto queda dónde está en Drive
  for ll in select distinct on (t.soporte) t.soporte, a.carpeta || '/' || a.nombre as ruta
    from (select f.ref, f.soporte from web.llen_fotos f union all select md5('llen_pago:' || g.id)::uuid, g.soporte from web.llen_pagos_credito g union all select c.id, c.soporte from web.llen_anticipos c) t
    join web.drive_archivos a on a.modulo = 'llenadero' and a.tipo = 'foto' and a.ref = t.ref and a.drive_id is not null and a.subido_en is not null
    where t.soporte is not null and t.soporte !~ '^(drive|portal):' and web.drive_foto_vencida('llenadero', t.soporte)
      and not exists (select 1 from storage.objects o where o.bucket_id = 'llen-comprobantes' and o.name = t.soporte) loop
    update web.llen_fotos set soporte = 'drive:' || ll.ruta where soporte = ll.soporte;
    update web.llen_pagos_credito set soporte = 'drive:' || ll.ruta where soporte = ll.soporte;
    update web.llen_anticipos set soporte = 'drive:' || ll.ruta where soporte = ll.soporte;
    perform web.turnos_anotar('llenadero', 'foto archivada', ll.ruta, 'Quedó en Google Drive', jsonb_build_object('foto', ll.soporte), null);
    n := n + 1;
  end loop;
  return n + coalesce(jsonb_array_length(s), 0) + coalesce(jsonb_array_length(p), 0);
end;
$$;

create or replace function web.drive_estado() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c web.drive_config;
begin
  if not (web.es_jefe('remisiones') or web.es_jefe('parqueadero') or web.es_jefe('llenadero')) then raise exception 'SIN_PERMISO'; end if;
  select * into c from web.drive_config where id;
  return jsonb_build_object('conectado', c.permiso is not null, 'alguna_vez', c.conectado_en is not null, 'correo', case when web.es_admin() then c.correo end, 'revisado_en', c.revisado_en, 'error', c.error, 'error_en', c.error_en,
    'subidos', (select count(*) from web.drive_archivos where subido_en is not null), 'ultimo_en', (select max(subido_en) from web.drive_archivos),
    'faltan', (select count(*) from web.drive_debe d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref where a.ref is null or a.subido_en is null or a.origen is distinct from d.origen),
    'con_error', (select count(*) from web.drive_archivos where error is not null and intentos >= 3));
end;
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p where p.pronamespace = 'web'::regnamespace
      and p.proname in ('llen_poner_soporte', 'llen_fotos_ventas', 'llen_fotos_faltan', 'llen_foto_portal', 'drive_faltan', 'drive_foto_vencida', 'drive_tomar', 'drive_fotos_fuera', 'drive_estado') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname in ('llen_poner_soporte', 'llen_fotos_ventas', 'llen_fotos_faltan', 'drive_estado') then execute format('grant execute on function %s to authenticated', f.firma); end if;
    if f.proname in ('drive_tomar', 'drive_fotos_fuera') then execute format('grant execute on function %s to service_role', f.firma); end if;
  end loop;
end $$;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'nadie lee ni cambia las fotos por fuera' as que, not has_table_privilege('authenticated', 'web.llen_fotos', 'SELECT, INSERT, UPDATE, DELETE') and not has_function_privilege('anon', 'web.llen_fotos_faltan()', 'EXECUTE') and not has_function_privilege('authenticated', 'web.drive_tomar(int)', 'EXECUTE') as bien
union all select 'Drive conoce el Llenadero', pg_get_viewdef('web.drive_debe'::regclass) like '%llen_fotos%' and pg_get_functiondef('web.drive_fotos_fuera()'::regprocedure) like '%llen_fotos%'
union all select 'lo ya subido de Servicios y Parqueadero no se vuelve a subir', not exists (select 1 from web.drive_faltan() d join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref and a.subido_en < now() - interval '1 hour' where d.modulo <> 'llenadero' and d.fecha < now() - interval '1 day')
union all select 'ninguna foto del Llenadero sale antes del mes', not exists (select 1 from web.drive_por_borrar() b where b.modulo = 'llenadero' and web.drive_foto_vencida('llenadero', b.ruta) is not true);
