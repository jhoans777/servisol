-- Servisol Group · 07: permisos de la función "usuarios" (Edge Function).
-- La función trabaja con la clave de servidor (service_role), que solo existe en Supabase.
-- Sin estos permisos no puede leer web.perfiles y responde
-- "Solo un administrador o gerente puede hacer esto" a todos.
-- Ejecutar una vez en Supabase → SQL Editor. Se puede repetir sin problema.

grant usage on schema web to service_role;
grant select, insert, update, delete on web.perfiles to service_role;
