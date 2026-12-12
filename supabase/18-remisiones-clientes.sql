-- ============================================================
-- Servisol Group · Remisiones: el conductor registra clientes nuevos
-- Ejecutar DESPUÉS de 17. Se puede repetir sin borrar nada.
--
-- Guarda el cliente apenas el conductor toma los datos, sin esperar a la remisión.
-- Si ya existe, solo se completa lo que esté vacío: lo demás lo cambia un gerente en Ajustes.
-- ============================================================
create or replace function web.rem_cliente_nuevo(p_nombre text, p_direccion text, p_ciudad text, p_telefono text)
returns web.rem_clientes
language plpgsql security definer set search_path = '' as $$
declare c web.rem_clientes; v_nombre text := left(trim(coalesce(p_nombre, '')), 80);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  insert into web.rem_clientes as x (nombre, direccion, ciudad, telefono)
  values (v_nombre, left(trim(coalesce(p_direccion, '')), 120), left(trim(coalesce(p_ciudad, '')), 60), left(trim(coalesce(p_telefono, '')), 40))
  on conflict ((lower(nombre))) do update set
    direccion = case when x.direccion = '' then excluded.direccion else x.direccion end,
    ciudad    = case when x.ciudad = ''    then excluded.ciudad    else x.ciudad end,
    telefono  = case when x.telefono = ''  then excluded.telefono  else x.telefono end
  returning * into c;
  return c;
end;
$$;
revoke all on function web.rem_cliente_nuevo(text, text, text, text) from public, anon, authenticated;
grant execute on function web.rem_cliente_nuevo(text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
