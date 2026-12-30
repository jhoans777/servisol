-- ============================================================
-- Servisol Group · 103 · Portal de clientes, fase 3: el cliente reporta un pago y un encargado lo aprueba o lo rechaza
-- Ejecutar DESPUÉS del 102, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * Reportar no mueve nada: la deuda baja solo cuando alguien que maneja ese módulo aprueba.
--   * Al aprobar se anota con las mismas funciones que usan Servicios (97) y Llenadero (76): va a lo más viejo primero
--     y lo que sobre queda a favor. Cada pago se aprueba una sola vez, aunque dos personas toquen al tiempo.
--   * El efectivo no se reporta: lo anota Servisol.
--   * Si después anulan ese pago en Servicios o en el Llenadero, el cliente lo ve anulado. No se guarda dos veces el estado.
--   * Los comprobantes van en una carpeta privada. Cada persona sube solo en la suya, y nadie los cambia ni los borra.
--   * La fila «con sesión solo se llaman las 13 previstas» del 102 ya no aplica: ahora son 21 (se revisa abajo).
-- ============================================================
do $$ begin
  if to_regprocedure('web.portal_cuenta_de(web.portal_vinculos,boolean,text,integer)') is null or to_regprocedure('web.rem_guardar_pago(uuid,jsonb)') is null
    or to_regprocedure('web.llen_registrar_pago(uuid,text,text[],date,text,text,text,numeric,numeric)') is null then raise exception 'Primero ejecute el 76, el 97 y el 102'; end if;
end $$;
begin;

-- ---------- 1. Los pagos reportados y sus comprobantes ----------
create table if not exists web.portal_pagos (
  id uuid primary key,                                      -- lo pone la página: si se repite el envío, no se guarda dos veces
  cliente_id uuid not null references web.portal_clientes(id),
  modulo text not null references web.portal_modulos(modulo),
  ficha uuid not null,                                      -- la de ese momento: si después se la cambian, no se aprueba en otra
  usuario_id uuid not null references web.portal_usuarios(id),
  usuario_nombre text not null,
  valor bigint not null check (valor between 1 and 9999999999),
  fecha date not null,
  medio text not null check (medio in ('transferencia', 'consignacion', 'nequi')),
  referencia text not null check (length(referencia) between 2 and 60),
  foto text not null unique,
  estado text not null default 'revision' check (estado in ('revision', 'aprobado', 'rechazado', 'cancelado')),
  creado_en timestamptz not null default now(),
  resuelto_en timestamptz,
  resuelto_por_nombre text not null default '',
  motivo text not null default '' check (length(motivo) <= 200), -- el del rechazo: el cliente lo lee
  valor_aprobado bigint check (valor_aprobado > 0),
  fecha_aprobada date,
  llen_pago_id bigint references web.llen_pagos_credito(id),     -- en Servicios el pago queda con este mismo id
  llen_anticipo_id uuid references web.llen_anticipos(id),
  check (estado <> 'aprobado' or (valor_aprobado is not null and fecha_aprobada is not null and resuelto_en is not null)),
  check (estado <> 'rechazado' or length(motivo) >= 3)
);
create index if not exists portal_pagos_cliente on web.portal_pagos (cliente_id, modulo, creado_en desc);
create index if not exists portal_pagos_revision on web.portal_pagos (creado_en) where estado = 'revision';
alter table web.portal_pagos enable row level security;
revoke all on web.portal_pagos from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('portal-comprobantes', 'portal-comprobantes', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

-- La persona, si su cuenta y su empresa están activas. Para las reglas de los archivos: no lanza errores
create or replace function web.portal_persona() returns web.portal_usuarios
language sql stable security definer set search_path = '' as $$
  select u.* from web.portal_usuarios u join web.portal_clientes c on c.id = u.cliente_id and c.activo where u.id = auth.uid() and u.activo and not u.clave_temporal;
$$;
-- Sube solo en su carpeta, y máximo 20 al día
create or replace function web.portal_sube_comprobante(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (web.portal_persona()).id is not null and p ~ ('^' || auth.uid() || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
    and (select count(*) < 20 from storage.objects o where o.bucket_id = 'portal-comprobantes' and o.name like auth.uid() || '/%' and o.created_at > now() - interval '1 day');
$$;
create or replace function web.portal_ve_comprobante(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.portal_pagos g where g.foto = p and (g.cliente_id = (web.portal_persona()).cliente_id or web.portal_manda(auth.uid(), g.modulo)));
$$;
drop policy if exists portal_comprobantes_subir on storage.objects;
create policy portal_comprobantes_subir on storage.objects for insert to authenticated with check (bucket_id = 'portal-comprobantes' and web.portal_sube_comprobante(name));
drop policy if exists portal_comprobantes_ver on storage.objects;
create policy portal_comprobantes_ver on storage.objects for select to authenticated using (bucket_id = 'portal-comprobantes' and web.portal_ve_comprobante(name));

-- ---------- 2. Ayudas ----------
create or replace function web.portal_ref(p text) returns text
language sql immutable set search_path = '' as $$ select lower(regexp_replace(coalesce(p, ''), '[^0-9A-Za-z]', '', 'g')); $$;

-- Aprobado y después anulado allá: «anulado»
create or replace function web.portal_pago_estado(g web.portal_pagos) returns text
language sql stable security definer set search_path = '' as $$
  select case when g.estado <> 'aprobado' then g.estado
    when g.modulo = 'entregas' and exists (select 1 from web.rem_pagos x where x.id = g.id and x.anulado) then 'anulado'
    when g.modulo = 'llenadero' and (exists (select 1 from web.llen_pagos_credito x where x.id = g.llen_pago_id and x.estado = 'anulado')
      or (g.llen_pago_id is null and exists (select 1 from web.llen_anticipos x where x.id = g.llen_anticipo_id and x.estado = 'anulado'))) then 'anulado'
    else 'aprobado' end;
$$;

-- ---------- 3. Para el cliente ----------
create or replace function web.portal_reportar_pago(p_id uuid, p_modulo text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare u web.portal_usuarios := web.portal_yo(); v web.portal_vinculos := web.portal_mi_vinculo(p_modulo); g web.portal_pagos; v_valor bigint; v_fecha date; v_ref text := btrim(regexp_replace(coalesce(p ->> 'referencia', ''), '\s+', ' ', 'g')); v_hoy date := (now() at time zone 'America/Bogota')::date; v_foto text;
begin
  if not web.portal_revisada(v) then raise exception 'EN_REVISION'; end if;
  if coalesce(p ->> 'valor', '') !~ '^[1-9][0-9]{0,9}$' then raise exception 'PAGO_VALOR'; end if;
  if coalesce(p ->> 'fecha', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'PAGO_FECHA'; end if;
  begin v_fecha := (p ->> 'fecha')::date; exception when others then raise exception 'PAGO_FECHA'; end;
  if v_fecha > v_hoy or v_fecha < v_hoy - 180 then raise exception 'PAGO_FECHA'; end if;
  if coalesce(p ->> 'medio', '') not in ('transferencia', 'consignacion', 'nequi') then raise exception 'PAGO_MEDIO'; end if;
  if length(v_ref) not between 2 and 60 or web.portal_ref(v_ref) = '' then raise exception 'PAGO_REFERENCIA'; end if;
  v_valor := (p ->> 'valor')::bigint; v_foto := u.id || '/' || p_id || '.jpg';

  perform pg_advisory_xact_lock(hashtext('portal_pagos' || u.cliente_id::text)); -- de a uno por empresa
  select * into g from web.portal_pagos where id = p_id;
  if found then
    if g.usuario_id = u.id and (g.modulo, g.valor, g.fecha, g.medio, g.referencia) = (p_modulo, v_valor, v_fecha, p ->> 'medio', v_ref) then return; end if; -- el celular repitió el envío
    raise exception 'PAGO_YA_REPORTADO';
  end if;
  if exists (select 1 from web.portal_pagos x where x.cliente_id = u.cliente_id and x.modulo = p_modulo and x.estado in ('revision', 'aprobado') and web.portal_ref(x.referencia) = web.portal_ref(v_ref) and x.valor = v_valor and x.fecha = v_fecha and web.portal_pago_estado(x) <> 'anulado') then raise exception 'PAGO_YA_REPORTADO'; end if;
  if (select count(*) >= 10 from web.portal_pagos where cliente_id = u.cliente_id and estado = 'revision') then raise exception 'PAGO_MUCHOS'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'portal-comprobantes' and o.name = v_foto) then raise exception 'PAGO_FOTO'; end if;
  insert into web.portal_pagos (id, cliente_id, modulo, ficha, usuario_id, usuario_nombre, valor, fecha, medio, referencia, foto)
  values (p_id, u.cliente_id, p_modulo, coalesce(v.rem_cliente_id, v.llen_cliente_id), u.id, u.nombre, v_valor, v_fecha, p ->> 'medio', v_ref, v_foto);
  perform web.portal_anotar(u.id, u.cliente_id, u.id, 'reportar pago', jsonb_build_object('modulo', p_modulo, 'pago', p_id, 'valor', v_valor));
end;
$$;

create or replace function web.portal_cancelar_pago(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u web.portal_usuarios := web.portal_yo(); g web.portal_pagos;
begin
  select * into g from web.portal_pagos where id = p_id and cliente_id = u.cliente_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if g.estado = 'cancelado' then return; end if;
  if g.estado <> 'revision' then raise exception 'PAGO_YA_RESUELTO'; end if;
  update web.portal_pagos set estado = 'cancelado', resuelto_en = now(), resuelto_por_nombre = u.nombre where id = p_id;
  perform web.portal_anotar(u.id, u.cliente_id, u.id, 'cancelar pago reportado', jsonb_build_object('modulo', g.modulo, 'pago', p_id, 'valor', g.valor));
end;
$$;

-- Lo que está en revisión y lo que se resolvió en los últimos 60 días
create or replace function web.portal_mis_pagos(p_modulo text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v web.portal_vinculos := web.portal_mi_vinculo(p_modulo);
begin
  return (select coalesce(jsonb_agg(to_jsonb(t) - 'orden' order by t.orden desc), '[]') from (
    select g.id, g.valor, g.fecha, g.medio, g.referencia, g.foto, web.portal_pago_estado(g) as estado, g.creado_en, g.usuario_nombre as reporto, case when g.estado = 'rechazado' then g.motivo else '' end as motivo, g.valor_aprobado, g.fecha_aprobada, g.creado_en as orden
    from web.portal_pagos g where g.cliente_id = v.cliente_id and g.modulo = p_modulo and g.ficha = coalesce(v.rem_cliente_id, v.llen_cliente_id) and g.estado <> 'cancelado' and (g.estado = 'revision' or g.resuelto_en > now() - interval '60 days') order by g.creado_en desc limit 50) t);
end;
$$;

-- ---------- 4. Para quien revisa ----------
-- Solo los módulos que maneja. «repetidos»: otros pagos que se parecen, para mirar antes de aprobar
create or replace function web.portal_pagos_lista(p_resueltos boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_yo uuid := auth.uid();
begin
  if not web.portal_manda(v_yo) then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t) - 'orden' order by case when p_resueltos then null else t.orden end, t.orden desc), '[]') from (
    select g.id, g.cliente_id, c.razon_social as cliente, g.modulo, coalesce(r.nombre, l.nombre) as ficha, g.usuario_nombre as reporto, g.valor, g.fecha, g.medio, g.referencia, g.foto, web.portal_pago_estado(g) as estado, g.creado_en, g.motivo,
      g.valor_aprobado, g.fecha_aprobada, g.resuelto_en, g.resuelto_por_nombre as resuelto_por, coalesce(g.resuelto_en, g.creado_en) as orden,
      case when g.estado = 'revision' then case g.modulo when 'entregas' then (select x -> 'debe' from web.rem_cuenta_resumen(g.ficha) x)
        else (select to_jsonb(coalesce(sum(d.valor - d.abonado), 0)) from web.llen_despachos d where d.modo = 'Crédito' and d.entrega_id is null and web.llen_norm_empresa(d.empresa) = l.nombre_norm) end end as debe,
      case when g.estado = 'revision' then (select coalesce(jsonb_agg(to_jsonb(z) order by z.fecha desc), '[]') from (
        select y.donde, y.fecha, y.valor, web.portal_ref(y.referencia) = web.portal_ref(g.referencia) as misma_referencia from (
          select 'Otro pago reportado por ' || c2.razon_social as donde, x.fecha, x.valor::numeric, x.referencia, x.ficha = g.ficha as suyo from web.portal_pagos x join web.portal_clientes c2 on c2.id = x.cliente_id where x.modulo = g.modulo and x.id <> g.id and x.estado = 'revision'
          union all select 'Ya anotado a ' || c3.nombre, x.fecha, x.valor, x.referencia, x.cliente_id = g.ficha from web.rem_pagos x join web.rem_clientes c3 on c3.id = x.cliente_id where g.modulo = 'entregas' and not x.anulado
          union all select 'Ya anotado a ' || x.empresa, x.fecha_pago, x.valor_total, x.referencia, x.empresa_norm = l.nombre_norm from web.llen_recaudo x where g.modulo = 'llenadero' and x.estado = 'activo') y
        where web.portal_ref(y.referencia) = web.portal_ref(g.referencia) or (y.suyo and y.valor = g.valor and y.fecha = g.fecha) limit 5) z) else '[]' end as repetidos
    from web.portal_pagos g join web.portal_clientes c on c.id = g.cliente_id left join web.rem_clientes r on g.modulo = 'entregas' and r.id = g.ficha left join web.llen_clientes l on g.modulo = 'llenadero' and l.id = g.ficha
    where web.portal_manda(v_yo, g.modulo) and case when p_resueltos then g.estado in ('aprobado', 'rechazado') else g.estado = 'revision' end
    order by case when p_resueltos then null else g.creado_en end, g.resuelto_en desc limit 60) t);
end;
$$;

-- p_valor y p_fecha: lo que de verdad dice el comprobante
create or replace function web.portal_aprobar_pago(p_id uuid, p_valor bigint, p_fecha date) returns void
language plpgsql security definer set search_path = '' as $$
declare g web.portal_pagos; v web.portal_vinculos; v_norm text; v_ids text[]; v_debe numeric; r jsonb; v_yo uuid := auth.uid();
begin
  select * into g from web.portal_pagos where id = p_id for update; -- el segundo que toque espera aquí y encuentra que ya está
  if not found or not web.portal_manda(v_yo, g.modulo) then raise exception 'SIN_PERMISO'; end if;
  if g.estado <> 'revision' then raise exception 'PAGO_YA_RESUELTO'; end if;
  if p_valor is null or p_valor not between 1 and 9999999999 then raise exception 'PAGO_VALOR'; end if;
  if p_fecha is null or p_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'PAGO_FECHA'; end if;
  select * into v from web.portal_vinculos where cliente_id = g.cliente_id and modulo = g.modulo and activo for share;
  if not found or coalesce(v.rem_cliente_id, v.llen_cliente_id) <> g.ficha then raise exception 'FICHA_CAMBIO'; end if;

  if g.modulo = 'entregas' then
    perform web.rem_guardar_pago(g.id, jsonb_build_object('cliente', g.ficha, 'fecha', p_fecha, 'valor', p_valor::text, 'medio', g.medio, 'referencia', g.referencia));
  else
    v_norm := web.portal_norma(g.ficha);
    if v_norm is null then raise exception 'FICHA_CAMBIO'; end if;
    perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || v_norm, 0)); -- el mismo candado de los pagos del Llenadero
    select array_agg(d.id), coalesce(sum(d.valor - d.abonado), 0) into v_ids, v_debe from web.llen_despachos d where d.modo = 'Crédito' and d.pago_credito_id is null and d.valor > d.abonado and web.llen_norm_empresa(d.empresa) = v_norm;
    r := web.llen_registrar_pago(g.id, v_norm, v_ids, p_fecha, case g.medio when 'transferencia' then 'Transferencia' when 'consignacion' then 'Consignación' else 'Nequi' end, g.referencia, 'Reportado por el cliente en el portal', v_debe, p_valor);
  end if;
  update web.portal_pagos set estado = 'aprobado', valor_aprobado = p_valor, fecha_aprobada = p_fecha, resuelto_en = now(), resuelto_por_nombre = coalesce((select nombre from web.perfiles where id = v_yo), ''),
    llen_pago_id = nullif(r #>> '{pago,id}', '')::bigint, llen_anticipo_id = nullif(r #>> '{anticipo,id}', '')::uuid where id = p_id;
  perform web.portal_anotar(v_yo, g.cliente_id, g.usuario_id, 'aprobar pago', jsonb_build_object('modulo', g.modulo, 'pago', p_id, 'reportado', g.valor, 'valor', p_valor, 'fecha', p_fecha));
end;
$$;

create or replace function web.portal_rechazar_pago(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare g web.portal_pagos; v_motivo text := left(btrim(coalesce(p_motivo, '')), 200);
begin
  select * into g from web.portal_pagos where id = p_id for update;
  if not found or not web.portal_manda(auth.uid(), g.modulo) then raise exception 'SIN_PERMISO'; end if;
  if g.estado <> 'revision' then raise exception 'PAGO_YA_RESUELTO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.portal_pagos set estado = 'rechazado', motivo = v_motivo, resuelto_en = now(), resuelto_por_nombre = coalesce((select nombre from web.perfiles where id = auth.uid()), '') where id = p_id;
  perform web.portal_anotar(auth.uid(), g.cliente_id, g.usuario_id, 'rechazar pago', jsonb_build_object('modulo', g.modulo, 'pago', p_id, 'valor', g.valor, 'motivo', v_motivo));
end;
$$;

-- ---------- 5. Quién puede llamar cada función ----------
revoke all on function web.portal_persona(), web.portal_ref(text), web.portal_pago_estado(web.portal_pagos) from public, anon, authenticated;
revoke all on function web.portal_sube_comprobante(text), web.portal_ve_comprobante(text), web.portal_reportar_pago(uuid, text, jsonb), web.portal_cancelar_pago(uuid), web.portal_mis_pagos(text), web.portal_pagos_lista(boolean), web.portal_aprobar_pago(uuid, bigint, date), web.portal_rechazar_pago(uuid, text) from public, anon, authenticated;
grant execute on function web.portal_sube_comprobante(text), web.portal_ve_comprobante(text), web.portal_reportar_pago(uuid, text, jsonb), web.portal_cancelar_pago(uuid), web.portal_mis_pagos(text), web.portal_pagos_lista(boolean), web.portal_aprobar_pago(uuid, bigint, date), web.portal_rechazar_pago(uuid, text) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no llama nada del portal' as que, not exists (select 1 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'portal\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'con sesión solo se llaman las 21 previstas', (select count(*) = 21 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'portal\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE'))
union all select 'nadie lee las tablas directo', not exists (select 1 from pg_class c where c.relnamespace = 'web'::regnamespace and c.relkind = 'r' and c.relname like 'portal\_%' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')))
union all select 'los comprobantes son privados y nadie los cambia ni los borra', (select not public from storage.buckets where id = 'portal-comprobantes') and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'portal\_%' and cmd not in ('SELECT', 'INSERT'));
