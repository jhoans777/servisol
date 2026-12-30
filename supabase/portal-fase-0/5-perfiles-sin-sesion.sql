-- ============================================================
-- Servisol Group · Portal, fase 0 · Quitar permisos sobrantes de web.perfiles
-- Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
-- Quien no ha iniciado sesión tenía permisos en la tabla del personal. Las reglas ya lo frenaban
-- (no veía nada), pero así no se depende de una sola protección. Con sesión, todo sigue igual.
-- ============================================================
revoke all on web.perfiles from public, anon;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true
select 'sin sesión no hay permisos' as que, not has_table_privilege('anon', 'web.perfiles', 'SELECT, INSERT, UPDATE, DELETE') as bien;
