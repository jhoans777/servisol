-- ============================================================
-- Servisol Group · Sincronización Usuarios ↔ Nómina ↔ Zonas.
-- Ejecutar DESPUÉS de 31-nomina-funciones.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   La cédula es la llave entre las dos tablas. Cuando una cuenta de Usuarios tiene zona
--   de trabajo operativa, su ficha en Nómina se crea o actualiza sola (nombre, teléfono,
--   zona, proyecto, activo), sin tocar nunca los datos salariales si ya existen. Al revés,
--   cuando Nómina traslada a alguien de zona (o lo marca inactivo), su cuenta de Usuarios
--   se actualiza sola, y gana o pierde el permiso de la app de esa zona.
--   Los triggers solo escriben cuando algo realmente cambió: así no hay vueltas infinitas
--   entre las dos tablas.
-- ============================================================

-- ---------- Columnas nuevas en perfiles ----------
alter table web.perfiles
  add column if not exists zona_trabajo text check (zona_trabajo in ('llenadero', 'parqueadero', 'remisiones', 'proyecto', 'administracion')),
  add column if not exists nombre_proyecto text not null default '' check (length(nombre_proyecto) <= 120);

-- Completa la zona de quien ya tenía un puesto operativo asignado, antes de este archivo
update web.perfiles set zona_trabajo = case
    when 'parqueadero' = any(apps) then 'parqueadero'
    when 'llenadero' = any(apps) then 'llenadero'
    when 'remisiones' = any(apps) then 'remisiones' end
where rol <> 'admin' and zona_trabajo is null and apps && array['parqueadero', 'llenadero', 'remisiones'];

-- ---------- Usuarios → Nómina ----------
create or replace function web.sync_perfil_a_nomina() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cedula is null or new.rol = 'admin' or new.zona_trabajo is null then return new; end if;
  insert into web.nom_empleados (nombre, cedula, telefono, zona_trabajo, nombre_proyecto, tipo_contrato, activo)
  values (new.nombre, new.cedula, coalesce(new.telefono, ''), new.zona_trabajo, coalesce(new.nombre_proyecto, ''),
    case when new.zona_trabajo = 'proyecto' then 'proyecto' else 'fijo' end, new.activo)
  on conflict (cedula) where cedula is not null do update set
    nombre = excluded.nombre,
    telefono = case when web.nom_empleados.telefono = '' then excluded.telefono else web.nom_empleados.telefono end,
    zona_trabajo = excluded.zona_trabajo,
    nombre_proyecto = excluded.nombre_proyecto,
    activo = excluded.activo,
    actualizado_en = now()
  where web.nom_empleados.zona_trabajo is distinct from excluded.zona_trabajo
     or web.nom_empleados.nombre_proyecto is distinct from excluded.nombre_proyecto
     or web.nom_empleados.activo is distinct from excluded.activo
     or web.nom_empleados.nombre is distinct from excluded.nombre;
  return new;
end $$;

drop trigger if exists trg_sync_perfil_a_nomina on web.perfiles;
create trigger trg_sync_perfil_a_nomina
after insert or update of nombre, cedula, telefono, zona_trabajo, nombre_proyecto, activo, rol on web.perfiles
for each row execute function web.sync_perfil_a_nomina();

-- ---------- Nómina → Usuarios ----------
create or replace function web.sync_nomina_a_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_app text := case new.zona_trabajo when 'parqueadero' then 'parqueadero' when 'llenadero' then 'llenadero' when 'remisiones' then 'remisiones' else null end;
begin
  if new.cedula is null then return new; end if;
  update web.perfiles set
    zona_trabajo = new.zona_trabajo,
    nombre_proyecto = new.nombre_proyecto,
    activo = new.activo,
    apps = array_remove(array_remove(array_remove(perfiles.apps, 'parqueadero'), 'llenadero'), 'remisiones')
      || case when v_app is null then array[]::text[] else array[v_app] end
  where perfiles.cedula = new.cedula and perfiles.rol <> 'admin'
    and (perfiles.zona_trabajo is distinct from new.zona_trabajo
      or perfiles.nombre_proyecto is distinct from new.nombre_proyecto
      or perfiles.activo is distinct from new.activo);
  return new;
end $$;

drop trigger if exists trg_sync_nomina_a_perfil on web.nom_empleados;
create trigger trg_sync_nomina_a_perfil
after insert or update of nombre, cedula, zona_trabajo, nombre_proyecto, activo on web.nom_empleados
for each row execute function web.sync_nomina_a_perfil();

-- ---------- Personal activo por zona ----------
-- Parqueadero (web.parq_semana, 10-parqueadero-horarios.sql) ya filtra por perfiles.apps
-- ('parqueadero' o 'celador'); Llenadero filtra igual por 'llenadero' en perfiles.apps. Como
-- los triggers de arriba mantienen apps sincronizada con zona_trabajo, ambas zonas ya solo
-- ven personal activo de su propia zona sin tocar esas consultas.
