-- ============================================================
-- Servisol Group · Nómina: borrar un empleado con todo su historial (instalar después del 52).
-- Se puede ejecutar más de una vez. Instalarlo no borra datos.
--
--   Solo un administrador y con la palabra clave. Antes, cualquier jefe de Nómina podía borrar una ficha sin pagos: eso se quita.
--   La palabra clave NO está en este archivo porque el repositorio es público. Se pone (o se cambia) aparte, en el SQL Editor:
--     insert into web.nomina_clave_borrado (uno, huella) values (true, encode(sha256(convert_to('la palabra en minúsculas', 'UTF8')), 'hex'))
--     on conflict (uno) do update set huella = excluded.huella;
--   Mientras no se ponga, nadie puede borrar.
-- ============================================================

create table if not exists web.nomina_clave_borrado (
  uno    boolean primary key default true check (uno),
  huella text not null check (huella ~ '^[0-9a-f]{64}$')
);
alter table web.nomina_clave_borrado enable row level security;
revoke all on web.nomina_clave_borrado from public, anon, authenticated;

-- Un pago hecho sigue sin poderse cambiar ni borrar; la única excepción es el borrado completo de abajo
create or replace function web.nom_pago_congelado() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('servisol.borrar_empleado', true), '') = old.empleado_id::text
     and coalesce(web.es_admin(), false) then return old; end if;
  if old.pagado_en is not null and auth.uid() is not null then raise exception 'PAGO_CONGELADO'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function web.nom_pago_congelado() from public, anon, authenticated;

drop function if exists web.nom_eliminar_empleado(uuid, text);

-- Borra la ficha, sus quincenas pagadas y sin pagar, préstamos, enlaces de certificados y cambios anotados.
-- Devuelve la cuenta de Usuarios de esa persona (no la toca: la página pregunta si también se borra).
create or replace function web.nom_borrar_empleado(p_id uuid, p_clave text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e web.nom_empleados; v_huella text; v_pagos int; v_cuenta uuid;
begin
  if not coalesce(web.es_admin(), false) then raise exception 'SOLO_ADMIN'; end if;
  select huella into v_huella from web.nomina_clave_borrado;
  if v_huella is null then raise exception 'SIN_CLAVE'; end if;
  if encode(sha256(convert_to(lower(trim(coalesce(p_clave, ''))), 'UTF8')), 'hex') <> v_huella then raise exception 'CLAVE_NO_VALIDA'; end if;
  select * into e from web.nom_empleados where id = p_id for update;
  if e.id is null then raise exception 'NO_EXISTE'; end if;
  select count(*) into v_pagos from web.nomina_liquidaciones where empleado_id = p_id and pagado_en is not null;
  select id into v_cuenta from web.perfiles where cedula = e.cedula;

  perform set_config('servisol.borrar_empleado', p_id::text, true);
  delete from web.nom_empleados where id = p_id; -- quincenas, préstamos y enlaces se van con ella
  perform set_config('servisol.borrar_empleado', '', true);
  delete from web.nom_auditoria where empleado_id = p_id;
  -- Queda solo quién borró, cuándo y a quién, sin valores
  perform web.nom_anotar('eliminar', p_id, 'Borrado con su historial', jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'pagos', v_pagos), null);
  return jsonb_build_object('pagos', v_pagos, 'cuenta', v_cuenta);
end $$;
revoke all on function web.nom_borrar_empleado(uuid, text) from public, anon;
grant execute on function web.nom_borrar_empleado(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- Verificación: true, 0, false
select
  (select relrowsecurity from pg_catalog.pg_class where oid = 'web.nomina_clave_borrado'::regclass) as rls_true,
  (select count(*) from pg_catalog.pg_proc where pronamespace = 'web'::regnamespace and proname = 'nom_eliminar_empleado') as borrado_viejo_0,
  has_table_privilege('authenticated', 'web.nomina_clave_borrado', 'select') as clave_se_lee_false;
