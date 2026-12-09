-- ============================================================
-- Servisol Group · Primer administrador (solo se hace una vez)
-- ANTES: en Supabase > Authentication > Users > Add user > Create new user
--   Email:    su correo real (ej. gerencia@servicomindustriales.com)
--   Password: la contraseña que quiera
--   Marque "Auto Confirm User".
-- DESPUÉS: ejecute esto en SQL Editor (ya tiene su correo; cambie 'Administrador' por su nombre si quiere).
-- Los demás administradores y empleados se crean desde la página (botón Usuarios).
-- ============================================================
insert into web.perfiles (id, correo, nombre, rol, apps)
select u.id, lower('jhoanssantiago@gmail.com'), 'Administrador', 'admin', array['llenadero', 'parqueadero']
from auth.users u
where lower(u.email) = lower('jhoanssantiago@gmail.com')
on conflict (id) do update set rol = 'admin', activo = true;
