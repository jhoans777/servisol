-- ============================================================
-- Servisol Group · El administrador también puede entrar con cédula.
-- Ejecutar DESPUÉS de 28. Se puede repetir sin borrar nada.
--
--   El personal entra con <cédula>@personal.servisol.com (fórmula, sin consultar nada).
--   El administrador entra con su correo real, que no sigue esa fórmula: por eso, si lo
--   que escribió parece cédula, la página primero pregunta aquí si es la de un administrador
--   y, si lo es, entra con su correo real y la misma contraseña.
-- ============================================================

create or replace function web.correo_de_cedula_admin(p_cedula text) returns text
language sql stable security definer set search_path = '' as $$
  select correo from web.perfiles
  where rol = 'admin' and activo and correo is not null
    and cedula = regexp_replace(coalesce(p_cedula, ''), '[^0-9]', '', 'g')
  limit 1;
$$;

-- Se llama antes de iniciar sesión: sin usuario autenticado todavía
revoke all on function web.correo_de_cedula_admin(text) from public, authenticated;
grant execute on function web.correo_de_cedula_admin(text) to anon, authenticated;

notify pgrst, 'reload schema';
