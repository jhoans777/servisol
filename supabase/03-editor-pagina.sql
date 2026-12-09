-- ============================================================
-- Servisol Group · Editor de la página (modo administrador)
-- Ejecutar UNA vez en Supabase > SQL Editor, después de 01 y 02.
--  - Textos y fotos editados se guardan en web.ajustes (claves "textos" y "fotos").
--  - Las fotos subidas van al almacenamiento "web" (carpeta pública: la página las muestra).
--  - Solo un administrador activo puede subir, cambiar o borrar fotos.
-- ============================================================

insert into web.ajustes (clave, valor) values
  ('textos', '{}'::jsonb),
  ('fotos',  '{}'::jsonb)
on conflict (clave) do nothing;

-- Carpeta de fotos de la página (pública para leer; máx. 5 MB; solo imágenes)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('web', 'web', true, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

drop policy if exists web_fotos_subir on storage.objects;
create policy web_fotos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'web' and web.es_admin());

drop policy if exists web_fotos_cambiar on storage.objects;
create policy web_fotos_cambiar on storage.objects for update to authenticated
  using (bucket_id = 'web' and web.es_admin()) with check (bucket_id = 'web' and web.es_admin());

drop policy if exists web_fotos_borrar on storage.objects;
create policy web_fotos_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'web' and web.es_admin());

-- Comprobación
select id, public, file_size_limit from storage.buckets where id = 'web';
