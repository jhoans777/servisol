-- ============================================================
-- Servisol Group · 96 · Entregas: el gerente decide y el conductor hace lo asignado
-- Ejecutar DESPUÉS del 95, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * Al asignar una entrega hay que poner el conductor Y el carro.
--   * El conductor sale con el carro que le asignaron: no escoge.
--   * Solo hace entregas asignadas. El cliente, la dirección y el servicio son los que puso el gerente.
--   * No crea clientes, no pide correcciones y no anula salidas.
--   * Sigue pudiendo imprimir, corregir el km de salida, terminar el día y trabajar sin señal.
--   * Lo que ya entregó sin señal nunca se rechaza: si no cuadra con lo asignado, queda «por revisar».
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_mapa(text)') is null then raise exception 'Primero ejecute 83-remisiones-asignar.sql'; end if;
end $$;

-- ---------- 1. Asignar: conductor y carro (lo demás, igual que en el 83) ----------
create or replace function web.rem_guardar_asignacion(p_id uuid, p jsonb) returns web.rem_asignaciones
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones; antes jsonb; v_cli text := left(trim(coalesce(p ->> 'cliente', '')), 80); v_id uuid; v_con uuid := nullif(p ->> 'conductor', '')::uuid; v_nom text := '';
  v_placa text := nullif(p ->> 'placa', ''); v_ver boolean := coalesce((p ->> 'mostrar_telefono')::boolean, false); v_mapa text := web.rem_mapa(p ->> 'mapa');
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_cli) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  if length(trim(coalesce(p ->> 'servicio', ''))) < 2 then raise exception 'FALTA_SERVICIO'; end if;
  if nullif(p ->> 'cantidad', '') is not null and ((p ->> 'cantidad') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' or (p ->> 'cantidad')::numeric <= 0) then raise exception 'FALTA_CANTIDAD'; end if;
  if v_con is null then raise exception 'FALTA_QUIEN'; end if;
  if v_placa is null then raise exception 'FALTA_CARRO'; end if;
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

-- ---------- 2. Salir de la base: solo con el carro asignado (lo demás, igual que en el 77) ----------
create or replace function web.rem_salir(p_id uuid, p_placa text, p_servicio text, p_km int, p_hora timestamptz default null, p_sin_senal boolean default false)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; v web.rem_vehiculos; v_tarde boolean := coalesce(p_sin_senal, false); v_mot text := ''; v_nota text := ''; v_choca boolean := false;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Si el celular repite el mismo envío, se devuelve lo que ya quedó guardado
  select * into s from web.rem_salidas where id = p_id;
  if found then
    if s.conductor = auth.uid() then return s; end if;
    raise exception 'REPETIDO';
  end if;
  if coalesce(p_placa, '') !~ '^[A-Z0-9]{3,9}$' then raise exception 'SIN_VEHICULO'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  perform pg_advisory_xact_lock(hashtext('rem_salir')); -- de a uno: el choque se decide con la lista al día
  select * into v from web.rem_vehiculos where placa = p_placa;
  if v.placa is null or not v.activo or v.en_mantenimiento then
    if not v_tarde then
      if v.placa is not null and v.activo then raise exception 'CARRO_EN_TALLER'; end if;
      raise exception 'SIN_VEHICULO';
    end if;
    v_mot := 'vehiculo_no_disponible'; v_nota := 'Salió sin señal con un vehículo ' || case when v.en_mantenimiento then 'que estaba en mantenimiento' else 'que no estaba activo' end;
  end if;
  -- El conductor solo sale con el carro que el gerente le puso en una entrega de hoy o atrasada
  if not web.es_jefe('remisiones') and not exists (select 1 from web.rem_asignaciones where conductor = auth.uid() and placa = p_placa and estado in ('pendiente', 'en_curso')
    and fecha <= (web.rem_hora(p_hora) at time zone 'America/Bogota')::date) then
    if not v_tarde then raise exception 'CARRO_NO_ASIGNADO'; end if;
    v_mot := 'carro_no_asignado'; v_nota := 'Salió sin señal con un carro que ya no tenía asignado';
  end if;
  if exists (select 1 from web.rem_salidas where conductor = auth.uid() and estado = 'abierta' and not conflicto) then
    if not v_tarde then raise exception 'YA_TIENE_SALIDA'; end if;
    v_choca := true; v_mot := 'conductor_con_otra_salida'; v_nota := 'Salió sin señal y ya tenía otra salida abierta';
  end if;
  if exists (select 1 from web.rem_salidas where placa = p_placa and estado = 'abierta' and not conflicto and conductor <> auth.uid()) then
    if not v_tarde then raise exception 'CARRO_OCUPADO'; end if;
    v_choca := true; v_mot := 'conflicto_vehiculo'; v_nota := 'Salió sin señal y otra persona tenía ese vehículo abierto'; -- sin nombre: el conductor puede leer su salida
  end if;
  insert into web.rem_salidas (id, conductor, conductor_nombre, placa, servicio, km_sugerido, km_inicial, salio_en, sin_senal, conflicto, revision_jefe, motivo_revision, revision_nota)
  values (p_id, auth.uid(), web.rem_yo(), p_placa, left(trim(coalesce(p_servicio, '')), 80), v.km, p_km, web.rem_hora(p_hora), v_tarde, v_choca, v_mot <> '', v_mot, left(v_nota, 300))
  returning * into s;
  if v_mot <> '' then perform web.rem_anotar('salida por revisar', p_id::text, v_nota, null, to_jsonb(s)); end if;
  return s;
end;
$$;

-- ---------- 3. Hacer una entrega: solo las asignadas (lo demás, igual que en el 77) ----------
-- p_salida_datos trae además { trabajo: la asignación, tarde: se envió después }
create or replace function web.rem_crear(p_id uuid, p_salida uuid, p_cliente text, p_direccion text, p_ciudad text,
  p_telefono text, p_transportador text, p_items jsonb, p_observaciones text, p_hora timestamptz default null, p_codigo text default null, p_salida_datos jsonb default null)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare
  s web.rem_salidas; r web.rem_remisiones; a web.rem_asignaciones; v_items jsonb; v_num bigint; v_hora timestamptz; v_cliente uuid; v_nota text := ''; v_mot text := '';
  v_cli text := left(trim(coalesce(p_cliente, '')), 80);
  v_dir text := left(trim(coalesce(p_direccion, '')), 120);
  v_ciu text := left(trim(coalesce(p_ciudad, '')), 60);
  v_tel text := left(trim(coalesce(p_telefono, '')), 40);
  v_tarde boolean := p_codigo is not null or coalesce((p_salida_datos ->> 'tarde')::boolean, false);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Se bloquea la salida: dos envíos a la vez del mismo celular no hacen dos remisiones
  select * into s from web.rem_salidas where id = p_salida and conductor = auth.uid() for update;
  if not found then
    if p_salida_datos is null or coalesce(p_salida_datos ->> 'km', '') !~ '^[0-9]{1,7}$' or exists (select 1 from web.rem_salidas where id = p_salida) then raise exception 'SIN_SALIDA'; end if;
    perform web.rem_salir(p_salida, p_salida_datos ->> 'placa', '', (p_salida_datos ->> 'km')::int, (p_salida_datos ->> 'hora')::timestamptz, true);
    select * into s from web.rem_salidas where id = p_salida and conductor = auth.uid() for update;
  end if;
  select * into r from web.rem_remisiones where id = p_id;
  if found then
    if r.conductor <> auth.uid() then raise exception 'REPETIDO'; end if;
    -- Ya estaba guardada pero se perdió la respuesta, y el conductor vio el código provisional
    if p_codigo is not null and r.codigo_provisional is null then
      update web.rem_remisiones set codigo_provisional = web.rem_codigo(p_id) where id = p_id returning * into r;
    end if;
    return r;
  end if;
  -- El conductor solo hace lo que le asignaron. Lo que ya entregó sin señal no se pierde: llega y queda por revisar.
  if not web.es_jefe('remisiones') then
    select * into a from web.rem_asignaciones where id = nullif(p_salida_datos ->> 'trabajo', '')::uuid for update;
    if found and (a.conductor = auth.uid() or (a.conductor is null and a.placa = s.placa)) then
      -- El cliente, la dirección y el servicio son los que puso el gerente; el conductor solo confirma la cantidad
      v_cli := a.cliente; v_dir := a.direccion; v_ciu := a.ciudad;
      p_items := jsonb_build_array(jsonb_build_object('servicio', a.servicio, 'unidad', a.unidad, 'cantidad', p_items -> 0 -> 'cantidad'));
      if a.estado not in ('pendiente', 'en_curso') then
        if not v_tarde then raise exception 'TRABAJO_CERRADO'; end if;
        v_mot := 'no_asignada'; v_nota := 'Llegó cuando la entrega asignada ya estaba ' || a.estado;
      end if;
    else
      if not v_tarde then raise exception 'NO_ASIGNADA'; end if;
      v_mot := 'no_asignada'; v_nota := 'No estaba asignada a este conductor';
    end if;
  end if;
  if length(v_cli) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  v_items := web.rem_items(p_items);
  -- La hora de esta entrega. Si el reloj del celular da antes de salir, vale la de llegada al servidor: nunca la de salida.
  v_hora := web.rem_hora(p_hora);
  if v_hora < s.salio_en then v_hora := now(); end if;
  -- Se hizo sin señal y mientras tanto cerraron la salida: no se pierde, queda por revisar
  if s.estado <> 'abierta' then v_mot := 'salida_cerrada_antes'; v_nota := 'Llegó cuando la salida ya estaba ' || s.estado;
  elsif s.conflicto then v_mot := 'conflicto_vehiculo'; v_nota := 'Es de una salida hecha sin señal que chocó con otra'; end if;
  -- El número se toma aquí mismo: si algo falla después, no se pierde
  update web.rem_config set siguiente = siguiente + 1 where siguiente is not null returning siguiente - 1 into v_num;
  if v_num is null then raise exception 'FALTA_NUMERO'; end if;
  -- Un cliente nuevo queda guardado para la próxima; los que ya existen solo los cambia un jefe
  v_cliente := web.rem_cliente_de(v_cli);
  if v_cliente is null then
    insert into web.rem_clientes (nombre, direccion, ciudad, telefono) values (v_cli, v_dir, v_ciu, v_tel) on conflict ((lower(nombre))) do nothing;
    v_cliente := web.rem_cliente_de(v_cli);
  end if;
  insert into web.rem_remisiones (id, numero, salida_id, conductor, conductor_nombre, placa, cliente, cliente_id, direccion, ciudad,
    telefono, transportador, items, observaciones, salio_en, entregado_en, codigo_provisional, revision_jefe, motivo_revision, revision_nota)
  values (p_id, v_num, s.id, s.conductor, s.conductor_nombre, s.placa, v_cli, v_cliente, v_dir, v_ciu, '', -- el teléfono queda en el cliente, que solo lo ve un jefe
    left(trim(coalesce(p_transportador, '')), 80), v_items, left(trim(coalesce(p_observaciones, '')), 300),
    s.salio_en, v_hora, case when p_codigo is not null then web.rem_codigo(p_id) end, v_mot <> '', v_mot, v_nota)
  returning * into r;
  if v_nota <> '' then perform web.rem_anotar('remisión por revisar', v_num::text, v_nota, null, to_jsonb(r)); end if;
  return r;
end;
$$;

-- ---------- 4. Lo que ahora es solo de los jefes ----------
create or replace function web.rem_cliente_nuevo(p_nombre text, p_direccion text, p_ciudad text, p_telefono text)
returns web.rem_clientes
language plpgsql security definer set search_path = '' as $$
declare c web.rem_clientes; v_nombre text := left(trim(coalesce(p_nombre, '')), 80);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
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

create or replace function web.rem_pedir_correccion(p_id uuid, p_remision uuid, p_que text, p_nota text) returns web.rem_solicitudes_correccion
language plpgsql security definer set search_path = '' as $$
declare c web.rem_solicitudes_correccion; r web.rem_remisiones; v_nota text := left(trim(coalesce(p_nota, '')), 300);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  select * into r from web.rem_remisiones where id = p_remision and conductor = auth.uid() for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  select * into c from web.rem_solicitudes_correccion where id = p_id;
  if found then return c; end if;
  if length(v_nota) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if coalesce(p_que, '') not in ('cliente', 'direccion', 'servicio', 'cantidad', 'repetida', 'otro') then p_que := 'otro'; end if;
  -- Una sola pendiente por remisión: si pide otra vez, se cambia lo que había escrito
  update web.rem_solicitudes_correccion set que = p_que, nota = v_nota where remision_id = p_remision and estado = 'pendiente' returning * into c;
  if found then return c; end if;
  insert into web.rem_solicitudes_correccion (id, remision_id, numero, conductor, conductor_nombre, que, nota, estado, respuesta, resuelta_en)
  values (p_id, p_remision, r.numero, r.conductor, r.conductor_nombre, p_que, v_nota, case when r.estado = 'anulada' then 'aprobada' else 'pendiente' end,
    case when r.estado = 'anulada' then 'La remisión ya estaba anulada' else '' end, case when r.estado = 'anulada' then now() end) returning * into c;
  perform web.rem_anotar('pedir corrección', r.numero::text, v_nota, null, to_jsonb(c));
  return c;
end;
$$;

create or replace function web.rem_anular_salida(p_id uuid, p_motivo text)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found then raise exception 'SIN_SALIDA'; end if;
  if s.estado = 'anulada' then return s; end if;
  if exists (select 1 from web.rem_remisiones where salida_id = p_id and estado = 'vigente') then raise exception 'TIENE_REMISIONES'; end if;
  antes := to_jsonb(s);
  update web.rem_salidas set estado = 'anulada', motivo = v_motivo, anulada_en = now(), anulada_por = auth.uid(), anulada_por_nombre = web.rem_yo()
    where id = p_id returning * into s;
  perform web.rem_anotar('anular salida', p_id::text, v_motivo, antes, to_jsonb(s));
  return s;
end;
$$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'el carro lo pone el gerente', pg_get_functiondef('web.rem_salir(uuid, text, text, int, timestamptz, boolean)'::regprocedure) like '%CARRO_NO_ASIGNADO%'
union all select 'solo se hacen entregas asignadas', (select count(*) = 1 and bool_and(prosrc like '%NO_ASIGNADA%') from pg_proc where pronamespace = 'web'::regnamespace and proname = 'rem_crear')
union all select 'clientes, correcciones y anular salidas: solo jefes', (select count(*) = 3 and bool_and(prosrc not like '%rem_puede()%') from pg_proc where pronamespace = 'web'::regnamespace
  and proname in ('rem_cliente_nuevo', 'rem_pedir_correccion', 'rem_anular_salida'));
