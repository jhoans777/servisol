-- ============================================================
-- Servisol Group · Tres niveles: administrador, gerente y empleado
-- Ejecutar DESPUÉS de 04-llenadero.sql (y 05 si se migró). Se puede ejecutar más de una vez.
--
--   Administrador: todo (página web, todos los puestos, crea gerentes y administradores).
--   Gerente: entra con cédula; maneja sus puestos (perfiles.apps, ej. {llenadero, parqueadero}).
--            En ellos ve todo, cambia tarifas y crea, bloquea y cambia claves de sus empleados.
--   Empleado: trabaja en los puestos asignados; ve solo sus turnos.
-- Crear y cambiar cuentas lo hace la Edge Function "usuarios", que aplica estas mismas reglas.
-- ============================================================

-- ---------- Nuevo nivel ----------
alter table web.perfiles drop constraint if exists perfiles_rol_check;
alter table web.perfiles add constraint perfiles_rol_check check (rol in ('admin', 'gerente', 'empleado'));

-- ---------- Puestos que maneja el usuario actual (vacío si no es gerente activo) ----------
create or replace function web.mis_puestos()
returns text[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select p.apps from web.perfiles p
    where p.id = auth.uid() and p.rol = 'gerente' and p.activo
  ), '{}'::text[]);
$$;

-- ¿Es administrador, o gerente de ese puesto?
create or replace function web.es_jefe(puesto text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select web.es_admin() or puesto = any (web.mis_puestos());
$$;
revoke all on function web.mis_puestos(), web.es_jefe(text) from public;
grant execute on function web.mis_puestos(), web.es_jefe(text) to authenticated;

-- ---------- Perfiles: el gerente ve a los empleados de sus puestos ----------
drop policy if exists perfiles_leer on web.perfiles;
create policy perfiles_leer on web.perfiles for select to authenticated
  using (id = auth.uid() or web.es_admin() or (rol = 'empleado' and apps && web.mis_puestos()));

-- ---------- Llenadero: el gerente del llenadero tiene lo mismo que el administrador ----------
create or replace function web.llen_turno_visible(t text)
returns boolean language sql stable security definer set search_path = '' as $$
  select web.es_jefe('llenadero') or exists (
    select 1 from web.llen_turnos
    where id = t and (cerrado_en is null or abierto_por = auth.uid() or cerrado_por = auth.uid())
  );
$$;

drop policy if exists llen_placas_borrar on web.llen_placas;
create policy llen_placas_borrar on web.llen_placas for delete to authenticated using (web.es_jefe('llenadero'));

drop policy if exists llen_turnos_leer on web.llen_turnos;
create policy llen_turnos_leer on web.llen_turnos for select to authenticated
  using (web.llen_puede() and (cerrado_en is null or abierto_por = auth.uid() or cerrado_por = auth.uid() or web.es_jefe('llenadero')));

drop policy if exists llen_config_admin on web.llen_config;
create policy llen_config_admin on web.llen_config for all to authenticated
  using (web.es_jefe('llenadero')) with check (web.es_jefe('llenadero'));
