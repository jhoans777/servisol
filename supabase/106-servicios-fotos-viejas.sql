-- ============================================================
-- 106 · Servicios: borrar de Supabase las fotos de más de 3 meses que ya están en la carpeta del computador
-- Después del 78 y el 98. Al instalarlo no borra nada. Se puede repetir.
--   · Solo el administrador, y solo la foto de un servicio de hace más de 3 meses (hora de Colombia). Las firmas no se tocan.
--   · Los datos del servicio no cambian: queda anotado cuándo y quién sacó la foto.
-- ============================================================
begin;
alter table web.rem_remisiones
  add column if not exists foto_archivada_en timestamptz,
  add column if not exists foto_archivada_por uuid;

create or replace function web.rem_es_viejo(p timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select (p at time zone 'America/Bogota')::date < ((now() at time zone 'America/Bogota')::date - interval '3 months')::date;
$$;

create or replace function web.rem_foto_borrable(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select web.es_admin() and p like 'entregas/%/foto.jpg' and exists (select 1 from web.rem_remisiones r where r.foto_entrega_url = p and web.rem_es_viejo(r.entregado_en));
$$;

drop policy if exists rem_evidencias_borrar on storage.objects;
create policy rem_evidencias_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'rem-evidencias' and web.rem_foto_borrable(name));

-- Primero anota las que ya no están guardadas (por si la página se cerró a la mitad) y después dice cuáles quedan: 200 por vez, de la más vieja a la más nueva
create or replace function web.rem_fotos_viejas() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  with fuera as (
    update web.rem_remisiones r set foto_entrega_url = null, foto_archivada_en = now(), foto_archivada_por = auth.uid()
    where r.foto_entrega_url like 'entregas/%/foto.jpg' and web.rem_es_viejo(r.entregado_en)
      and not exists (select 1 from storage.objects o where o.bucket_id = 'rem-evidencias' and o.name = r.foto_entrega_url)
    returning r.numero)
  select jsonb_agg(numero order by numero) into v from fuera;
  if v is not null then
    insert into web.rem_auditoria (quien, quien_nombre, accion, referencia, motivo, antes)
    values (auth.uid(), (select nombre from web.perfiles where id = auth.uid()), 'sacar fotos viejas', jsonb_array_length(v) || ' fotos', 'Quedaron en la carpeta del computador', jsonb_build_object('servicios', v));
  end if;
  return jsonb_build_object(
    'total', (select count(*) from web.rem_remisiones r where r.foto_entrega_url like 'entregas/%/foto.jpg' and web.rem_es_viejo(r.entregado_en)),
    'fotos', (select coalesce(jsonb_agg(to_jsonb(x) order by x.entregado_en, x.id), '[]') from (select r.id, r.numero, r.cliente, r.estado, r.entregado_en, r.foto_entrega_url from web.rem_remisiones r
      where r.foto_entrega_url like 'entregas/%/foto.jpg' and web.rem_es_viejo(r.entregado_en) order by r.entregado_en, r.id limit 200) x));
end;
$$;
revoke all on function web.rem_es_viejo(timestamptz), web.rem_foto_borrable(text), web.rem_fotos_viejas() from public, anon, authenticated;
grant execute on function web.rem_foto_borrable(text), web.rem_fotos_viejas() to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'la carpeta de fotos sigue privada' as que, (select not public from storage.buckets where id = 'rem-evidencias') as bien
union all select 'solo hay una regla para borrar, y mira la fecha', (select count(*) = 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'DELETE' and qual like '%rem-evidencias%' and qual like '%rem_foto_borrable%')
union all select 'el público no entra', not has_function_privilege('anon', 'web.rem_fotos_viejas()', 'EXECUTE') and not has_function_privilege('anon', 'web.rem_foto_borrable(text)', 'EXECUTE')
union all select 'lo de hoy no es viejo y lo de hace 4 meses sí', not web.rem_es_viejo(now()) and web.rem_es_viejo(now() - interval '4 months');
