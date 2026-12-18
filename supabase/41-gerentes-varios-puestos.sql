-- Gerentes con varios puestos (instalar después del 32)
-- Al cambiar la zona de una persona en Nómina, a un EMPLEADO se le cambia el puesto por el de su zona
-- (traslado). A un GERENTE ya no se le quitan sus otros puestos: solo se le agrega el de la zona si falta.

create or replace function web.sync_nomina_a_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_app text := case new.zona_trabajo when 'parqueadero' then 'parqueadero' when 'llenadero' then 'llenadero' when 'remisiones' then 'remisiones' else null end;
begin
  if new.cedula is null then return new; end if;
  update web.perfiles set
    zona_trabajo = new.zona_trabajo,
    nombre_proyecto = new.nombre_proyecto,
    activo = new.activo,
    apps = case
      when perfiles.rol = 'gerente' then
        perfiles.apps || case when v_app is null or v_app = any (perfiles.apps) then array[]::text[] else array[v_app] end
      else
        array_remove(array_remove(array_remove(perfiles.apps, 'parqueadero'), 'llenadero'), 'remisiones')
          || case when v_app is null then array[]::text[] else array[v_app] end
    end
  where perfiles.cedula = new.cedula and perfiles.rol <> 'admin'
    and (perfiles.zona_trabajo is distinct from new.zona_trabajo
      or perfiles.nombre_proyecto is distinct from new.nombre_proyecto
      or perfiles.activo is distinct from new.activo);
  return new;
end $$;

select 'ok' as listo;
