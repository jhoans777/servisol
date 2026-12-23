-- ============================================================
-- Servisol Group · 83 · Entregas: cliente nuevo y enlace de Google Maps al asignar
-- Ejecutar DESPUÉS del 82, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * Al asignar una entrega el jefe puede escribir un cliente nuevo: queda guardado para la próxima.
--   * Enlace de Google Maps (opcional) en el cliente y en la entrega: es lo que abre «Cómo llegar».
--   * Solo se le asigna a conductores: ni gerentes ni administradores.
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_entregas_carros()') is null then raise exception 'Primero ejecute 81-remisiones-facil.sql'; end if;
end $$;

-- ---------- 1. El enlace ----------
alter table web.rem_clientes     add column if not exists mapa text not null default '' check (length(mapa) <= 1000);
alter table web.rem_asignaciones add column if not exists mapa text not null default '' check (length(mapa) <= 1000);

-- Solo enlaces de Google Maps: el conductor los abre con un toque. Igual que enlaceMapa en js/remisiones/calculos.js
create or replace function web.rem_mapa(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := trim(coalesce(p, ''));
begin
  if v <> '' and (length(v) > 1000 or v !~* '^https://(maps[.]app[.]goo[.]gl/|goo[.]gl/maps/|maps[.]google[.]com([.][a-z]{2})?[/?]|(www[.])?google[.]com([.][a-z]{2})?/maps)[^[:space:]"<>]*$') then raise exception 'MAPA_NO_VALIDO'; end if;
  return v;
end;
$$;

-- Ajustes: poner, cambiar o quitar el enlace de un cliente
create or replace function web.rem_mapa_cliente(p_id uuid, p_mapa text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  update web.rem_clientes set mapa = web.rem_mapa(p_mapa) where id = p_id; -- la auditoría la pone el disparador del 72
  if not found then raise exception 'NO_EXISTE'; end if;
end;
$$;

-- ---------- 2. Asignar ----------
-- p: lo del 78 y además { mapa, cliente_nuevo, telefono (solo con cliente_nuevo) }
create or replace function web.rem_guardar_asignacion(p_id uuid, p jsonb) returns web.rem_asignaciones
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones; antes jsonb; v_cli text := left(trim(coalesce(p ->> 'cliente', '')), 80); v_id uuid; v_con uuid := nullif(p ->> 'conductor', '')::uuid; v_nom text := '';
  v_placa text := nullif(p ->> 'placa', ''); v_ver boolean := coalesce((p ->> 'mostrar_telefono')::boolean, false); v_mapa text := web.rem_mapa(p ->> 'mapa');
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_cli) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  if length(trim(coalesce(p ->> 'servicio', ''))) < 2 then raise exception 'FALTA_SERVICIO'; end if;
  if nullif(p ->> 'cantidad', '') is not null and ((p ->> 'cantidad') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' or (p ->> 'cantidad')::numeric <= 0) then raise exception 'FALTA_CANTIDAD'; end if;
  if v_con is null and v_placa is null then raise exception 'FALTA_QUIEN'; end if;
  if v_placa is not null and not exists (select 1 from web.rem_vehiculos where placa = v_placa and activo) then raise exception 'SIN_VEHICULO'; end if;
  select * into a from web.rem_asignaciones where id = p_id for update;
  if found and a.estado not in ('pendiente', 'en_curso') then raise exception 'TRABAJO_CERRADO'; end if;
  antes := case when a.id is not null then to_jsonb(a) end;
  -- Solo conductores. La que ya estaba a nombre de otra persona se puede seguir editando
  if v_con is not null then
    select nombre into v_nom from web.perfiles where id = v_con and activo and 'remisiones' = any(apps) and rol = 'empleado';
    if v_nom is null and v_con = a.conductor then v_nom := a.conductor_nombre; end if;
    if v_nom is null then raise exception 'FALTA_QUIEN'; end if;
  end if;
  -- Cliente nuevo: queda en la lista en el mismo paso. Si ya estaba, solo se le llena lo que tenía vacío
  if coalesce((p ->> 'cliente_nuevo')::boolean, false) then
    perform web.rem_cliente_nuevo(v_cli, p ->> 'direccion', p ->> 'ciudad', p ->> 'telefono');
    update web.rem_clientes set activo = true where lower(nombre) = lower(v_cli) and not activo;
  end if;
  v_id := web.rem_cliente_de(v_cli);
  if v_mapa <> '' then update web.rem_clientes set mapa = v_mapa where id = v_id and mapa = ''; end if;
  insert into web.rem_asignaciones as x (id, cliente, cliente_id, direccion, ciudad, servicio, unidad, cantidad, placa, conductor, conductor_nombre, prioridad, nota, fecha, mostrar_telefono, telefono, mapa, creada_por_nombre)
  values (p_id, v_cli, v_id, left(trim(coalesce(p ->> 'direccion', '')), 120), left(trim(coalesce(p ->> 'ciudad', '')), 60), left(trim(p ->> 'servicio'), 80), left(trim(coalesce(p ->> 'unidad', '')), 12),
    nullif(p ->> 'cantidad', '')::numeric, v_placa, v_con, v_nom, case when p ->> 'prioridad' = 'alta' then 'alta' else 'normal' end, left(trim(coalesce(p ->> 'nota', '')), 300),
    coalesce(nullif(p ->> 'fecha', '')::date, (now() at time zone 'America/Bogota')::date), v_ver, case when v_ver then coalesce((select telefono from web.rem_clientes where id = v_id), '') else '' end, v_mapa, web.rem_yo())
  on conflict (id) do update set cliente = excluded.cliente, cliente_id = excluded.cliente_id, direccion = excluded.direccion, ciudad = excluded.ciudad, servicio = excluded.servicio, unidad = excluded.unidad,
    cantidad = excluded.cantidad, placa = excluded.placa, conductor = excluded.conductor, conductor_nombre = excluded.conductor_nombre, prioridad = excluded.prioridad, nota = excluded.nota, fecha = excluded.fecha,
    mostrar_telefono = excluded.mostrar_telefono, telefono = excluded.telefono, mapa = excluded.mapa,
    -- Si cambia de conductor o de carro, el nuevo lo empieza de cero
    estado = case when x.conductor is distinct from excluded.conductor or x.placa is distinct from excluded.placa then 'pendiente' else x.estado end
  returning * into a;
  if antes is distinct from to_jsonb(a) then perform web.rem_anotar(case when antes is null then 'asignar trabajo' else 'cambiar trabajo' end, a.cliente, null, antes, to_jsonb(a)); end if;
  return a;
end;
$$;

-- ---------- 3. En vivo: igual que en el 81, con el rol de cada persona ----------
create or replace function web.rem_vivo_operacion() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hoy timestamptz := date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'fallas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.grave desc, x.hecho_en desc), '[]') from web.rem_preoperacionales x where not x.todo_bien and x.atendida_en is null),
    -- Los de las salidas abiertas, atendidos o no, para contar el recorrido
    'problemas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.hecho_en), '[]') from web.rem_preoperacionales x where x.en_ruta and x.salida_id in (select id from web.rem_salidas where estado = 'abierta')),
    'correcciones', (select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('remision', to_jsonb(r)) order by c.creada_en), '[]')
      from web.rem_solicitudes_correccion c join web.rem_remisiones r on r.id = c.remision_id where c.estado = 'pendiente'),
    'asignaciones', (select coalesce(jsonb_agg(to_jsonb(a) order by a.fecha, a.prioridad, a.creada_en), '[]') from web.rem_asignaciones a
      where a.estado in ('pendiente', 'en_curso') or a.terminada_en >= v_hoy),
    'conductores', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'telefono', coalesce(p.telefono, ''), 'rol', p.rol) order by p.nombre), '[]') from web.perfiles p
      where p.activo and (p.rol = 'admin' or 'remisiones' = any(p.apps))));
end;
$$;

-- ---------- 4. Permisos ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_mapa', 'rem_mapa_cliente', 'rem_guardar_asignacion', 'rem_vivo_operacion') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname <> 'rem_mapa' then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'la página puede guardar el enlace', has_function_privilege('authenticated', 'web.rem_mapa_cliente(uuid, text)', 'EXECUTE')
union all select 'están las columnas nuevas', (select count(*) = 2 from information_schema.columns where table_schema = 'web' and column_name = 'mapa' and table_name in ('rem_clientes', 'rem_asignaciones'));
