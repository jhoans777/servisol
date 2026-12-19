-- ============================================================
-- Servisol Group · Llenadero: crear una empresa aunque todavía no tenga correo (instalar después del 56)
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra ni cambia empresas, correos, despachos ni pagos: solo permite dejar el correo vacío.
-- Los permisos siguen igual: solo administradores y gerentes del llenadero crean o cambian empresas.
-- ============================================================

do $$
begin
  if to_regclass('web.llen_clientes') is null then
    raise exception 'Falta instalar primero 45-llenadero-clientes-correo.sql';
  end if;
end $$;

alter table web.llen_clientes alter column correo drop not null;

-- Que la página vea el cambio de una vez
notify pgrst, 'reload schema';

-- ---------- Comprobar (solo lee) ----------
select
  (select is_nullable from information_schema.columns
    where table_schema = 'web' and table_name = 'llen_clientes' and column_name = 'correo') as correo_opcional_yes,
  (select count(*) from pg_constraint where conname = 'llen_clientes_correo_check') as revisa_formato_1,
  (select count(*) from pg_policies where schemaname = 'web' and tablename = 'llen_clientes') as reglas_4;
