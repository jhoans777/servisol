-- ============================================================
-- Servisol Group · Parqueadero: foto del comprobante de cada mensualidad.
-- Ejecutar DESPUÉS de 19. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 19, ejecute también este al final.
--
--   * Las fotos van a un almacenamiento PRIVADO ("parq-comprobantes"): no tienen enlace público.
--   * Todo pago mensual lleva foto: en efectivo, la del recibo; en transferencia o tarjeta, el pantallazo.
--   * Ven las fotos: gerente y administrador (todas) y el empleado que cobró (las suyas).
--   * Cambiar la foto después: quien cobró o un jefe. Las fotos anteriores no se borran.
-- ============================================================

-- ---------- Almacenamiento privado (máx. 3 MB, solo JPG) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('parq-comprobantes', 'parq-comprobantes', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

-- ---------- Foto de cada pago ----------
alter table web.parq_mensualidades add column if not exists foto text;
alter table web.parq_mensualidades add column if not exists foto_por text not null default '';
alter table web.parq_mensualidades add column if not exists foto_en timestamptz;
create unique index if not exists parq_mensualidades_foto on web.parq_mensualidades (foto);

-- ¿La foto es de un pago que cobró quien pregunta?
create or replace function web.parq_foto_mia(p_nombre text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.parq_mensualidades where foto = p_nombre and creado_por = auth.uid());
$$;

-- La foto existe, la subió quien la usa y su nombre es el del pago
create or replace function web.parq_foto_valida(p_id uuid, p_foto text, p_cambio boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_foto ~ ('^pagos/' || p_id::text || case when p_cambio then '-[0-9a-z]{1,12}' else '' end || '\.jpg$')
     and exists (select 1 from storage.objects o where o.bucket_id = 'parq-comprobantes' and o.name = p_foto and o.owner_id = auth.uid()::text);
$$;

drop policy if exists parq_comprobantes_subir on storage.objects;
create policy parq_comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'parq-comprobantes' and web.parq_puede()
    and name ~ '^pagos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-[0-9a-z]{1,12})?\.jpg$');

drop policy if exists parq_comprobantes_ver on storage.objects;
create policy parq_comprobantes_ver on storage.objects for select to authenticated
  using (bucket_id = 'parq-comprobantes' and web.parq_puede()
    and (web.es_jefe('parqueadero') or owner_id = auth.uid()::text or web.parq_foto_mia(name)));
-- Sin políticas de cambiar ni borrar: nadie reemplaza ni borra una foto desde la página.

-- ---------- Pagar con foto ----------
-- Hace lo mismo que parq_pagar_mes (archivo 19) y además exige la foto.
create or replace function web.parq_pagar_mes_foto(p_id uuid, p_placa text, p_meses int, p_vence date, p_esperado bigint, p_medio text,
  p_foto text, p_gerencia boolean default false, p_valor bigint default null, p_motivo text default '')
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; x web.parq_mensualidades;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_foto is null or p_foto = '' then raise exception 'FALTA_FOTO'; end if;
  select * into x from web.parq_mensualidades where id = p_id;
  if found and x.creado_por = auth.uid() and x.foto = p_foto then -- el celular repitió el envío
    select * into m from web.parq_mensuales where placa = x.placa;
    if found then return m; end if;
  end if;
  if not web.parq_foto_valida(p_id, p_foto, false) then raise exception 'FOTO_NO_VALIDA'; end if;
  m := web.parq_pagar_mes(p_id, p_placa, p_meses, p_vence, p_esperado, p_medio, p_gerencia, p_valor, p_motivo);
  update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = p_id;
  return m;
end;
$$;

-- ---------- Poner o cambiar la foto después (quien cobró o un jefe) ----------
create or replace function web.parq_foto_mes(p_id uuid, p_foto text) returns web.parq_mensualidades
language plpgsql security definer set search_path = '' as $$
declare x web.parq_mensualidades; antes text;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.parq_mensualidades where id = p_id for update;
  if not found then raise exception 'PAGO_NO_EXISTE'; end if;
  if x.creado_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if x.foto = p_foto then return x; end if; -- repetido
  if p_foto is null or not web.parq_foto_valida(p_id, p_foto, true) then raise exception 'FOTO_NO_VALIDA'; end if;
  antes := x.foto;
  update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = p_id returning * into x;
  perform web.parq_anotar('foto de mensualidad', x.placa, null, jsonb_build_object('foto', antes), jsonb_build_object('foto', p_foto));
  return x;
end;
$$;

-- ---------- Último pago de cada placa (para la lista de mensuales) ----------
create or replace function web.parq_ultimos_pagos() returns setof web.parq_mensualidades
language sql stable set search_path = '' as $$ -- con los permisos de quien pregunta
  select distinct on (placa) * from web.parq_mensualidades where not anulado order by placa, creado_en desc;
$$;

-- ---------- Quién puede llamar cada función ----------
-- El pago sin foto ya no se puede usar desde la página.
revoke all on function web.parq_pagar_mes(uuid, text, int, date, bigint, text, boolean, bigint, text) from public, anon, authenticated;
revoke all on function
  web.parq_foto_mia(text), web.parq_foto_valida(uuid, text, boolean), web.parq_ultimos_pagos(),
  web.parq_pagar_mes_foto(uuid, text, int, date, bigint, text, text, boolean, bigint, text), web.parq_foto_mes(uuid, text)
  from public, anon, authenticated;
grant execute on function
  web.parq_foto_mia(text), web.parq_ultimos_pagos(),
  web.parq_pagar_mes_foto(uuid, text, int, date, bigint, text, text, boolean, bigint, text), web.parq_foto_mes(uuid, text)
  to authenticated;

notify pgrst, 'reload schema';

-- Comprobación
select id, public, file_size_limit from storage.buckets where id = 'parq-comprobantes';
