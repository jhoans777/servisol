-- ============================================================
-- Servisol Group · Parqueadero: fotos en WebP y comprobantes archivados en Drive.
-- Ejecutar DESPUÉS de 59. Se puede repetir. No borra pagos, fotos ni valores.
-- Si vuelve a correr el 20, el 23 o el 59, corra otra vez este al final.
--
--   * El almacenamiento acepta WebP además de JPG.
--   * Borrar una foto: solo gerente o administrador, y solo si ya fue reemplazada o si es de un pago de un mes ANTERIOR
--     (hora de Colombia). Las del mes actual no se pueden borrar, ni siquiera por fuera de la página.
--   * Un pago archivado guarda dónde quedó su foto en la carpeta de Drive. Valor, fechas, caja y estado no cambian.
--   * El servidor no marca "archivado" mientras la foto siga en el almacenamiento.
-- ============================================================

-- ---------- 1 · El almacenamiento acepta WebP (sigue privado y con máximo de 3 MB) ----------
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/webp'] where id = 'parq-comprobantes';

-- ---------- 2 · Dónde quedó archivada la foto ----------
alter table web.parq_mensualidades add column if not exists comprobante_archivado_en timestamptz;
alter table web.parq_mensualidades add column if not exists comprobante_archivado_por uuid;
alter table web.parq_mensualidades add column if not exists comprobante_ruta_drive text;
-- O está archivado (con ruta y sin foto en Supabase) o no lo está
alter table web.parq_mensualidades drop constraint if exists parq_mensualidades_archivo;
alter table web.parq_mensualidades add constraint parq_mensualidades_archivo
  check ((comprobante_archivado_en is null and comprobante_ruta_drive is null) or (comprobante_archivado_en is not null and comprobante_ruta_drive is not null and foto is null));

-- El mes (AAAA-MM) en que se registró un pago, en hora de Colombia
create or replace function web.parq_mes_de(p timestamptz) returns text
language sql stable set search_path = '' as $$ select to_char(p at time zone 'America/Bogota', 'YYYY-MM'); $$;

-- ---------- 3 · Nombre de la foto: .jpg o .webp ----------
create or replace function web.parq_foto_valida(p_id uuid, p_foto text, p_cambio boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_foto ~ ('^pagos/' || p_id::text || case when p_cambio then '-[0-9a-z]{1,12}' else '' end || '\.(jpg|webp)$')
     and exists (select 1 from storage.objects o where o.bucket_id = 'parq-comprobantes' and o.name = p_foto and o.owner_id = auth.uid()::text);
$$;

drop policy if exists parq_comprobantes_subir on storage.objects;
create policy parq_comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'parq-comprobantes' and (select web.parq_puede())
    and name ~ '^pagos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-[0-9a-z]{1,12})?\.(jpg|webp)$');

-- ---------- 4 · Borrar fotos: solo jefes ----------
-- La usan pagos, todos de meses anteriores, y al menos uno vale (la foto de un pago anulado suelto se queda)
create or replace function web.parq_foto_archivable(p_nombre text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(web.parq_mes_de(creado_en) < web.parq_mes_de(now())) and bool_or(not anulado), false)
  from web.parq_mensualidades where foto = p_nombre;
$$;

drop policy if exists parq_comprobantes_borrar on storage.objects;
create policy parq_comprobantes_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'parq-comprobantes' and (select web.es_jefe('parqueadero')) and (web.parq_foto_borrable(name) or web.parq_foto_archivable(name)));

-- ---------- 5 · Cambiar la foto (igual que en el 23): un pago archivado ya no cambia ----------
create or replace function web.parq_foto_mes(p_id uuid, p_foto text) returns web.parq_mensualidades
language plpgsql security definer set search_path = '' as $$
declare x web.parq_mensualidades; antes text;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.parq_mensualidades where id = p_id for update;
  if not found then raise exception 'PAGO_NO_EXISTE'; end if;
  if x.creado_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if x.comprobante_archivado_en is not null then raise exception 'YA_ARCHIVADO'; end if;
  if x.foto = p_foto then return x; end if; -- repetido
  if p_foto is null or not web.parq_foto_valida(coalesce(x.grupo, p_id), p_foto, true) then raise exception 'FOTO_NO_VALIDA'; end if;
  antes := x.foto;
  if x.grupo is null then
    update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = p_id returning * into x;
  else
    update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where grupo = x.grupo;
    select * into x from web.parq_mensualidades where id = p_id;
  end if;
  perform web.parq_anotar('foto de mensualidad', x.placa, null, jsonb_build_object('foto', antes), jsonb_build_object('foto', p_foto, 'grupo', x.grupo));
  return x;
end;
$$;

-- ---------- 6 · Marcar como archivados los pagos cuya foto YA se borró del almacenamiento ----------
-- p_items: [{ "pago_id": uuid, "ruta_drive": "AAAA-MM/Empresa - PLACA - AAAA-MM.webp" }]
-- Devuelve cuántos quedaron archivados y cuáles no, porque su foto sigue guardada.
create or replace function web.parq_marcar_comprobantes_archivados(p_mes text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare it record; x web.parq_mensualidades; siguen jsonb := '[]'::jsonb; hechos jsonb := '[]'::jsonb; n int := 0;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_mes is null or p_mes !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'MES_NO_VALIDO'; end if;
  if p_mes >= web.parq_mes_de(now()) then raise exception 'MES_ACTUAL'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'ARCHIVO_NO_VALIDO'; end if;
  if jsonb_array_length(p_items) not between 1 and 1000 then raise exception 'ARCHIVO_NO_VALIDO'; end if;
  if (select count(distinct e->>'pago_id') from jsonb_array_elements(p_items) e) <> jsonb_array_length(p_items) then raise exception 'ARCHIVO_NO_VALIDO'; end if;

  for it in select (e->>'pago_id')::uuid as id, e->>'ruta_drive' as ruta from jsonb_array_elements(p_items) e order by 1 loop -- siempre en el mismo orden
    if it.ruta is null or length(it.ruta) > 250 or left(it.ruta, 8) <> p_mes || '/' or it.ruta !~ '^[^/\\:*?"<>|]+/[^/\\:*?"<>|]+\.(webp|jpg|jpeg|png)$' then
      raise exception 'ARCHIVO_NO_VALIDO';
    end if;
    select * into x from web.parq_mensualidades where id = it.id for update;
    if not found then raise exception 'PAGO_NO_EXISTE'; end if;
    if web.parq_mes_de(x.creado_en) <> p_mes then raise exception 'MES_NO_VALIDO'; end if;
    if x.comprobante_archivado_en is not null then n := n + 1; continue; end if; -- repetido
    if x.foto is null then raise exception 'PAGO_SIN_FOTO'; end if;
    if exists (select 1 from storage.objects o where o.bucket_id = 'parq-comprobantes' and o.name = x.foto) then
      siguen := siguen || to_jsonb(x.id); continue;
    end if;
    update web.parq_mensualidades set foto = null, comprobante_archivado_en = now(), comprobante_archivado_por = auth.uid(), comprobante_ruta_drive = it.ruta where id = x.id;
    hechos := hechos || jsonb_build_object('id', x.id, 'placa', x.placa, 'foto', x.foto, 'ruta', it.ruta);
    n := n + 1;
  end loop;

  -- Un pago anulado que compartía la foto (pago de varios carros) apunta al mismo archivo: así no queda con una foto que ya no existe
  update web.parq_mensualidades y set foto = null, comprobante_archivado_en = now(), comprobante_archivado_por = auth.uid(), comprobante_ruta_drive = h.ruta
  from (select e->>'foto' as foto, min(e->>'ruta') as ruta from jsonb_array_elements(hechos) e group by 1) h
  where y.foto = h.foto and y.anulado;

  if jsonb_array_length(hechos) > 0 then
    perform web.parq_anotar('archivar comprobantes', p_mes, null, null, jsonb_build_object('mes', p_mes, 'cantidad', jsonb_array_length(hechos), 'pagos', hechos));
  end if;
  return jsonb_build_object('archivados', n, 'siguen', siguen);
end;
$$;

-- ---------- 7 · Listas (igual que en el 59): el último pago dice además si su foto está archivada ----------
create or replace function web.parq_catalogo(p_que text[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare jefe boolean := web.es_jefe('parqueadero'); r jsonb := '{}'::jsonb; hoy date := web.parq_hoy();
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_que is null or 'mensuales' = any (p_que) then
    r := r || jsonb_build_object('mensuales', (select coalesce(jsonb_agg(case when jefe then to_jsonb(m) - 'actualizado_en' - 'actualizado_por'
        else jsonb_build_object('placa', m.placa, 'empresa', m.empresa, 'vehiculo', m.vehiculo,
          'estado', case when m.vence is null then 'sin' when m.vence < hoy then 'debe' else 'ok' end) end order by m.placa), '[]'::jsonb)
      from web.parq_mensuales m));
  end if;
  if p_que is null or 'tarifas' = any (p_que) then
    r := r || jsonb_build_object('tarifas', (select coalesce(jsonb_agg(jsonb_build_object('vehiculo', t.vehiculo, 'valor_dia', t.valor_dia, 'valor_hora', t.valor_hora)
        || case when jefe then jsonb_build_object('valor_mes', t.valor_mes) else '{}'::jsonb end), '[]'::jsonb) from web.parq_tarifas t));
  end if;
  if p_que is null or 'creditos' = any (p_que) then
    if jefe then
      r := r || jsonb_build_object('creditos', web.parq_resumen_creditos());
    else
      r := r || jsonb_build_object('creditos', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'activo', e.activo,
          'placas', coalesce((select jsonb_agg(p.placa order by p.placa) from web.parq_empresas_credito_placas p where p.empresa_credito_id = e.id and p.activa), '[]'::jsonb))
          order by e.nombre), '[]'::jsonb) from web.parq_empresas_credito e));
    end if;
  end if;
  if jefe and (p_que is null or 'inactivos' = any (p_que)) then
    r := r || jsonb_build_object('inactivos', (select coalesce(jsonb_agg(to_jsonb(i) - 'retirado_por' order by i.placa), '[]'::jsonb) from web.parq_mensuales_inactivos i));
  end if;
  if jefe and (p_que is null or 'ultimos' = any (p_que)) then
    r := r || jsonb_build_object('ultimos', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'placa', u.placa, 'valor', u.valor, 'medio', u.medio,
        'gerencia', u.gerencia, 'creado_en', u.creado_en, 'creado_por', u.creado_por, 'creado_por_nombre', u.creado_por_nombre,
        'foto', u.foto, 'foto_por', u.foto_por, 'foto_en', u.foto_en, 'grupo', u.grupo,
        'comprobante_archivado_en', u.comprobante_archivado_en, 'comprobante_ruta_drive', u.comprobante_ruta_drive)), '[]'::jsonb) from web.parq_ultimos_pagos() u));
  end if;
  return r;
end;
$$;

-- ---------- 8 · Quién puede llamar cada función ----------
revoke all on function web.parq_mes_de(timestamptz), web.parq_foto_valida(uuid, text, boolean), web.parq_foto_archivable(text),
  web.parq_foto_mes(uuid, text), web.parq_marcar_comprobantes_archivados(text, jsonb), web.parq_catalogo(text[]) from public, anon, authenticated;
grant execute on function web.parq_foto_archivable(text), web.parq_foto_mes(uuid, text),
  web.parq_marcar_comprobantes_archivados(text, jsonb), web.parq_catalogo(text[]) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- Comprobación: la columna "bien" debe decir true en todas las filas
-- ============================================================
select * from (values
  ('1 acepta JPG y WebP, privado', (select not public and allowed_mime_types @> array['image/jpeg', 'image/webp'] and file_size_limit = 3145728 from storage.buckets where id = 'parq-comprobantes'), ''),
  ('2 tres columnas de archivo', (select count(*) = 3 from information_schema.columns where table_schema = 'web' and table_name = 'parq_mensualidades'
      and column_name in ('comprobante_archivado_en', 'comprobante_archivado_por', 'comprobante_ruta_drive')), ''),
  ('3 borrar fotos: solo jefes', (select count(*) = 1 and bool_and(qual ~* 'select web\.es_jefe' and qual not like '%parq_puede%') from pg_policies
      where schemaname = 'storage' and policyname like 'parq\_comprobantes\_%' and cmd = 'DELETE'), ''),
  ('4 subir .webp permitido', (select bool_and(with_check like '%webp%') from pg_policies where schemaname = 'storage' and policyname = 'parq_comprobantes_subir'), ''),
  ('5 sin sesión no se puede archivar', (select not has_function_privilege('anon', 'web.parq_marcar_comprobantes_archivados(text, jsonb)', 'execute')), ''),
  ('6 nadie escribe directo en los pagos', (select not has_table_privilege('authenticated', 'web.parq_mensualidades', 'insert, update, delete')), ''),
  ('7 pagos y fotos, como estaban', true, (select count(*) || ' pagos, ' || count(foto) || ' con foto, ' || count(comprobante_archivado_en) || ' archivados' from web.parq_mensualidades))
) as t(revision, bien, detalle);
