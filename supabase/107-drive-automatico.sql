-- ============================================================
-- 107 · Google Drive automático: recibos y fotos de Servicios y comprobantes mensuales del Parqueadero
-- Después del 60, 80 y 106. Al instalarlo no sube ni borra nada: empieza cuando el administrador conecta el Drive en drive.html.
-- Después va la función "drive" (supabase/functions/drive/index.ts, con Verify JWT apagado). Se puede repetir.
--   · Cada 15 minutos, si hay algo nuevo o corregido, el reloj llama a la función y ella lo sube.
--   · Fotos: se borran de Supabase a los 30 días (Servicios) y al mes (Parqueadero), y SOLO si Drive confirma que las tiene iguales.
--   · Nunca se borran datos, firmas ni recibos. El permiso de Google queda en una tabla que la página no puede leer.
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_fotos_viejas()') is null then raise exception 'Primero ejecute 106-servicios-fotos-viejas.sql'; end if;
  if to_regprocedure('web.parq_marcar_comprobantes_archivados(text,jsonb)') is null then raise exception 'Primero ejecute 60-parqueadero-webp-archivo.sql'; end if;
end $$;
begin;

create table if not exists web.drive_config (
  id            boolean primary key default true check (id),
  clave         text not null default encode(sha256((gen_random_uuid()::text || gen_random_uuid()::text)::bytea), 'hex'), -- con esta se presenta el reloj
  permiso       text,          -- el de Google; solo lo lee la función
  correo        text,
  conectado_en  timestamptz,
  conectado_por uuid,
  vuelta        text,          -- para comprobar que quien vuelve de Google es quien salió
  vuelta_de     uuid,
  vuelta_hasta  timestamptz,
  ocupado_hasta timestamptz,   -- una sola subida a la vez
  revisado_en   timestamptz,   -- la última vez que terminó bien
  error         text,
  error_en      timestamptz
);
insert into web.drive_config (id) values (true) on conflict (id) do nothing;

create table if not exists web.drive_carpetas (ruta text primary key, drive_id text not null);
create table if not exists web.drive_archivos (
  modulo       text not null check (modulo in ('servicios', 'parqueadero')),
  tipo         text not null check (tipo in ('recibo', 'foto')),
  ref          uuid not null,  -- el servicio o el pago
  origen       text,           -- huella de lo que se subió: si cambia, se sube otra vez
  carpeta      text,
  nombre       text,
  drive_id     text,
  sha          text,
  bytes        bigint,
  subido_en    timestamptz,
  intentos     int not null default 0,
  siguiente_en timestamptz,
  error        text,
  primary key (modulo, tipo, ref)
);
create unique index if not exists drive_archivos_nombre on web.drive_archivos (modulo, carpeta, lower(nombre)) where nombre is not null;
alter table web.drive_config enable row level security;
alter table web.drive_carpetas enable row level security;
alter table web.drive_archivos enable row level security;
revoke all on web.drive_config, web.drive_carpetas, web.drive_archivos from public, anon, authenticated;

-- ---------- Qué debería estar en Drive ----------
create or replace view web.drive_debe with (security_invoker = true) as
  select 'servicios'::text as modulo, 'recibo'::text as tipo, r.id as ref, r.entregado_en as fecha, null::text as ruta,
    md5(jsonb_build_array(r.numero, r.codigo_provisional, r.estado, r.cliente, r.direccion, r.ciudad, r.conductor_nombre, r.placa, r.items, r.observaciones,
      extract(epoch from r.salio_en), extract(epoch from r.entregado_en), r.recibe_nombre, r.recibe_cedula, r.firma_url is not null)::text) as origen
  from web.rem_remisiones r where r.numero is not null
  union all
  select 'servicios', 'foto', r.id, r.entregado_en, r.foto_entrega_url, md5(jsonb_build_array(r.foto_entrega_url, r.numero, r.cliente, extract(epoch from r.entregado_en))::text)
  from web.rem_remisiones r where r.numero is not null and r.foto_entrega_url like 'entregas/%/foto.jpg'
    and exists (select 1 from storage.objects o where o.bucket_id = 'rem-evidencias' and o.name = r.foto_entrega_url)
  union all
  select 'parqueadero', 'foto', m.id, m.creado_en, m.foto, md5(jsonb_build_array(m.foto, m.empresa, m.placa)::text)
  from web.parq_mensualidades m where not m.anulado and m.foto is not null
    and exists (select 1 from storage.objects o where o.bucket_id = 'parq-comprobantes' and o.name = m.foto);
revoke all on web.drive_debe from public, anon, authenticated;

create or replace function web.drive_faltan() returns setof web.drive_debe
language sql stable security definer set search_path = '' as $$
  select d.* from web.drive_debe d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref
  where (a.ref is null or a.subido_en is null or a.origen is distinct from d.origen) and (a.siguiente_en is null or a.siguiente_en <= now());
$$;

-- ---------- Qué fotos ya cumplieron su tiempo ----------
create or replace function web.drive_foto_vencida(p_modulo text, p_ruta text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_modulo
    when 'servicios' then p_ruta like 'entregas/%/foto.jpg' and coalesce((select bool_and(r.entregado_en < now() - interval '30 days') from web.rem_remisiones r where r.foto_entrega_url = p_ruta), false)
    -- un pago de varios carros comparte la foto: todos tienen que haber cumplido el mes
    when 'parqueadero' then coalesce((select bool_and(m.creado_en < now() - interval '1 month') and bool_or(not m.anulado) from web.parq_mensualidades m where m.foto = p_ruta), false)
    else false end;
$$;

-- Vencidas y con todos sus archivos subidos hace más de un día. La función todavía las compara con Drive antes de borrar
create or replace function web.drive_por_borrar() returns table (modulo text, ruta text, archivos jsonb)
language sql stable security definer set search_path = '' as $$
  select d.modulo, d.ruta, jsonb_agg(jsonb_build_object('ref', d.ref, 'drive_id', a.drive_id) order by d.ref)
  from web.drive_debe d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref and a.origen = d.origen and a.subido_en < now() - interval '1 day'
  where d.tipo = 'foto' group by d.modulo, d.ruta
  having bool_and(a.drive_id is not null) and web.drive_foto_vencida(d.modulo, d.ruta);
$$;

-- ---------- Lo que usa la función ----------
create or replace function web.drive_tomar(p_max int default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c web.drive_config; v jsonb;
begin
  update web.drive_config set ocupado_hasta = now() + interval '3 minutes' where id and permiso is not null and (ocupado_hasta is null or ocupado_hasta < now()) returning * into c;
  if not found then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha, x.tipo desc, x.ref), '[]') into v from (
    select d.modulo, d.tipo, d.ref, d.fecha, d.ruta, d.origen, a.drive_id, a.carpeta as antes_carpeta, a.nombre as antes_nombre,
      case d.modulo when 'servicios' then (select to_jsonb(r) - 'motivo' from web.rem_remisiones r where r.id = d.ref)
        else (select jsonb_build_object('empresa', m.empresa, 'placa', m.placa) from web.parq_mensualidades m where m.id = d.ref) end as datos
    from web.drive_faltan() d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref
    order by d.fecha, d.tipo desc, d.ref limit least(greatest(p_max, 1), 50)) x;
  return jsonb_build_object('permiso', c.permiso, 'trabajos', v, 'ajustes', (select ajustes from web.rem_config where id),
    'carpetas', (select coalesce(jsonb_object_agg(ruta, drive_id), '{}') from web.drive_carpetas),
    'borrar', (select coalesce(jsonb_agg(to_jsonb(b)), '[]') from (select * from web.drive_por_borrar() limit 20) b));
end;
$$;

-- Aparta el nombre: si ya lo tiene otro, sigue con _2, _3… Así dos subidas nunca pelean por el mismo
create or replace function web.drive_nombre(p_modulo text, p_tipo text, p_ref uuid, p_carpeta text, p_base text, p_ext text) returns text
language plpgsql security definer set search_path = '' as $$
declare n text := p_base || '.' || p_ext; i int := 1; suyo web.drive_archivos;
begin
  perform pg_advisory_xact_lock(hashtext('drive_nombre'));
  select * into suyo from web.drive_archivos where modulo = p_modulo and tipo = p_tipo and ref = p_ref;
  while exists (select 1 from web.drive_archivos where modulo = p_modulo and carpeta = p_carpeta and lower(nombre) = lower(n) and (tipo, ref) <> (p_tipo, p_ref)) loop
    i := i + 1; n := p_base || '_' || i || '.' || p_ext;
  end loop;
  insert into web.drive_archivos (modulo, tipo, ref, carpeta, nombre) values (p_modulo, p_tipo, p_ref, p_carpeta, n)
  on conflict (modulo, tipo, ref) do update set carpeta = excluded.carpeta, nombre = excluded.nombre;
  return n;
end;
$$;

create or replace function web.drive_subido(p_modulo text, p_tipo text, p_ref uuid, p_origen text, p_drive_id text, p_sha text, p_bytes bigint) returns void
language sql security definer set search_path = '' as $$
  update web.drive_archivos set origen = p_origen, drive_id = p_drive_id, sha = p_sha, bytes = p_bytes, subido_en = now(), intentos = 0, siguiente_en = null, error = null
  where modulo = p_modulo and tipo = p_tipo and ref = p_ref;
$$;

-- No se pudo: espera cada vez más, hasta un día
create or replace function web.drive_fallo(p_modulo text, p_tipo text, p_ref uuid, p_error text) returns void
language sql security definer set search_path = '' as $$
  insert into web.drive_archivos (modulo, tipo, ref, intentos, siguiente_en, error) values (p_modulo, p_tipo, p_ref, 1, now() + interval '10 minutes', left(p_error, 300))
  on conflict (modulo, tipo, ref) do update set intentos = drive_archivos.intentos + 1, error = excluded.error,
    siguiente_en = now() + least(interval '1 day', interval '10 minutes' * power(2, least(drive_archivos.intentos, 10)));
$$;

create or replace function web.drive_carpeta(p_ruta text, p_drive_id text) returns void
language sql security definer set search_path = '' as $$
  insert into web.drive_carpetas (ruta, drive_id) values (p_ruta, p_drive_id) on conflict (ruta) do update set drive_id = excluded.drive_id;
$$;

-- Ya no está en Drive, o no es igual: se vuelve a subir (encima de la dañada) y no se borra la de Supabase
create or replace function web.drive_olvidar(p_modulo text, p_ref uuid) returns void
language sql security definer set search_path = '' as $$
  update web.drive_archivos set subido_en = null, sha = null, siguiente_en = null where modulo = p_modulo and tipo = 'foto' and ref = p_ref;
$$;

-- La última revisión antes de borrar: por si cambió algo mientras se comparaba
create or replace function web.drive_se_puede_borrar(p_modulo text, p_ruta text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.drive_por_borrar() b where b.modulo = p_modulo and b.ruta = p_ruta);
$$;

-- Anota las fotos que ya no están en Supabase y sí en Drive. Mira el almacenamiento, no lo que diga la función
create or replace function web.drive_fotos_fuera() returns int
language plpgsql security definer set search_path = '' as $$
declare s jsonb; p jsonb;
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
  return coalesce(jsonb_array_length(s), 0) + coalesce(jsonb_array_length(p), 0);
end;
$$;

-- Termina una vuelta. p_cortado: Google ya no acepta el permiso y hay que conectar de nuevo
create or replace function web.drive_soltar(p_error text default null, p_cortado boolean default false) returns void
language sql security definer set search_path = '' as $$
  update web.drive_config set ocupado_hasta = null, permiso = case when p_cortado then null else permiso end,
    revisado_en = case when p_error is null then now() else revisado_en end, error = left(p_error, 300), error_en = case when p_error is null then null else now() end where id;
$$;

create or replace function web.drive_salir(p_quien uuid, p_vuelta text) returns void
language sql security definer set search_path = '' as $$
  update web.drive_config set vuelta = p_vuelta, vuelta_de = p_quien, vuelta_hasta = now() + interval '15 minutes' where id;
$$;
create or replace function web.drive_volver(p_quien uuid, p_vuelta text) returns boolean -- sirve una sola vez
language plpgsql security definer set search_path = '' as $$
begin
  update web.drive_config set vuelta = null, vuelta_de = null, vuelta_hasta = null where id and p_vuelta is not null and vuelta = p_vuelta and vuelta_de = p_quien and vuelta_hasta > now();
  return found;
end;
$$;
-- Si es otra cuenta de Google, allá no está nada de lo subido: se empieza de nuevo
create or replace function web.drive_conectar(p_quien uuid, p_permiso text, p_correo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from web.drive_config where id and correo is distinct from p_correo) then
    delete from web.drive_carpetas where ruta is not null; -- la API de Supabase no deja cambiar sin condición
    update web.drive_archivos set subido_en = null, drive_id = null, sha = null, siguiente_en = null, intentos = 0 where ref is not null;
  end if;
  update web.drive_archivos set siguiente_en = null, intentos = 0 where subido_en is null;
  update web.drive_config set permiso = p_permiso, correo = p_correo, conectado_en = now(), conectado_por = p_quien, ocupado_hasta = null, error = null, error_en = null where id;
end;
$$;
create or replace function web.drive_clave() returns text language sql stable security definer set search_path = '' as $$ select clave from web.drive_config where id; $$;

-- ---------- Para la página: gerente de Servicios o de Parqueadero, y administrador. Nunca sale el permiso ----------
create or replace function web.drive_estado() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c web.drive_config;
begin
  if not (web.es_jefe('remisiones') or web.es_jefe('parqueadero')) then raise exception 'SIN_PERMISO'; end if;
  select * into c from web.drive_config where id;
  return jsonb_build_object('conectado', c.permiso is not null, 'alguna_vez', c.conectado_en is not null, 'correo', case when web.es_admin() then c.correo end, 'revisado_en', c.revisado_en, 'error', c.error, 'error_en', c.error_en,
    'subidos', (select count(*) from web.drive_archivos where subido_en is not null), 'ultimo_en', (select max(subido_en) from web.drive_archivos),
    'faltan', (select count(*) from web.drive_debe d left join web.drive_archivos a on a.modulo = d.modulo and a.tipo = d.tipo and a.ref = d.ref where a.ref is null or a.subido_en is null or a.origen is distinct from d.origen),
    'con_error', (select count(*) from web.drive_archivos where error is not null and intentos >= 3));
end;
$$;

-- ---------- El reloj ----------
create or replace function web.drive_reloj() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from web.drive_config where id and permiso is not null and (ocupado_hasta is null or ocupado_hasta < now())) then return; end if;
  if not exists (select 1 from web.drive_faltan()) and not exists (select 1 from web.drive_por_borrar()) then
    update web.drive_config set revisado_en = now() where id and error is null; return;
  end if;
  perform net.http_post(url := 'https://rzgrzjzkhzyhqsweiofa.supabase.co/functions/v1/drive', body := '{"accion":"reloj"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-drive-clave', (select clave from web.drive_config where id)), timeout_milliseconds := 120000);
end;
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'drive\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.firma);
    if f.proname in ('drive_tomar', 'drive_nombre', 'drive_subido', 'drive_fallo', 'drive_carpeta', 'drive_olvidar', 'drive_se_puede_borrar', 'drive_fotos_fuera', 'drive_soltar', 'drive_salir', 'drive_volver', 'drive_conectar', 'drive_clave')
      then execute format('grant execute on function %s to service_role', f.firma); end if;
    if f.proname = 'drive_estado' then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;
grant usage on schema web to service_role;
select cron.schedule('servisol-drive', '*/15 * * * *', 'select web.drive_reloj()');
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el reloj está puesto' as que, exists (select 1 from cron.job where jobname = 'servisol-drive' and active) as bien
union all select 'la página no puede leer el permiso de Google', not has_table_privilege('authenticated', 'web.drive_config', 'SELECT') and not has_function_privilege('authenticated', 'web.drive_tomar(int)', 'EXECUTE') and not has_function_privilege('anon', 'web.drive_estado()', 'EXECUTE')
union all select 'no hay fotos borradas por este archivo', not exists (select 1 from web.rem_auditoria where quien_nombre = 'Automático' and accion = 'sacar fotos viejas') or exists (select 1 from web.drive_config where conectado_en is not null)
union all select 'lo de hoy no se borra', not exists (select 1 from web.drive_por_borrar() b join web.rem_remisiones r on r.foto_entrega_url = b.ruta where r.entregado_en > now() - interval '30 days');
