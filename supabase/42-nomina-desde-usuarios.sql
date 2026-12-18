-- ============================================================
-- Servisol Group · Nómina solo con personas de Usuarios (instalar después del 32 y el 41).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Usuarios es la lista completa del personal. Nómina ya no crea fichas sueltas: toda ficha
--   nueva nace de una cuenta de Usuarios (con la misma cédula). Quien no usa la app (oficina,
--   etc.) tiene igual su cuenta, pero sin contraseña conocida.
--   Las fichas viejas que no tienen usuario se conservan; Nómina las marca "Sin usuario"
--   para que se les cree la cuenta o se unan con la que ya existe (poniendo la misma cédula).
-- ============================================================

-- ---------- Una ficha nueva necesita una cuenta en Usuarios con su cédula ----------
create or replace function web.nom_exige_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.cedula is null or not exists (select 1 from web.perfiles p where p.cedula = new.cedula) then
      raise exception 'CREAR_EN_USUARIOS';
    end if;
  elsif old.cedula is not null and new.cedula is distinct from old.cedula
        and exists (select 1 from web.perfiles p where p.cedula = old.cedula) then
    -- La cédula de alguien con cuenta se cambia en Usuarios, no aquí
    raise exception 'CEDULA_EN_USUARIOS';
  end if;
  return new;
end $$;

drop trigger if exists trg_nom_exige_usuario on web.nom_empleados;
create trigger trg_nom_exige_usuario
before insert or update of cedula on web.nom_empleados
for each row execute function web.nom_exige_usuario();

-- ---------- Si en Usuarios le cambian la cédula a alguien, su ficha la sigue ----------
create or replace function web.sync_cedula_a_nomina() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.cedula is not null and new.cedula is not null and new.cedula is distinct from old.cedula then
    update web.nom_empleados set cedula = new.cedula, actualizado_en = now() where cedula = old.cedula;
  end if;
  return new;
end $$;

-- Corre antes que la sincronización general (los triggers van en orden alfabético)
drop trigger if exists trg_a_sync_cedula_a_nomina on web.perfiles;
create trigger trg_a_sync_cedula_a_nomina
after update of cedula on web.perfiles
for each row execute function web.sync_cedula_a_nomina();

-- ---------- Qué fichas tienen cuenta en Usuarios ----------
create or replace function web.nom_con_usuario()
returns setof uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  return query select e.id from web.nom_empleados e join web.perfiles p on p.cedula = e.cedula;
end $$;

revoke all on function web.nom_con_usuario() from public, anon;
grant execute on function web.nom_con_usuario() to authenticated;
revoke all on function web.nom_exige_usuario(), web.sync_cedula_a_nomina() from public, anon, authenticated;

select 'ok' as listo;
