-- ============================================================
-- Servisol Group · 77 · Remisiones: En vivo, entregas que nunca se pierden, topes de km y tiquete de 58 mm
-- Ejecutar DESPUÉS del 72, en Supabase > SQL Editor > New query > Run. Luego el 78 y el 79.
-- Se puede ejecutar más de una vez. No borra datos.
--
--   SIN SEÑAL: lo que el conductor hizo sin señal SIEMPRE se recibe. Si choca con algo (otro tenía el carro, el jefe ya
--     cerró, el carro está en taller) se guarda igual y queda "por revisar", con el motivo en motivo_revision.
--   TOPES: los límites de las alertas se cambian en Ajustes; un vehículo puede tener los suyos.
--   KM_SALTO: ya lo guarda el 72 (km_inicial - km_sugerido). Aquí se agrega "ya lo revisé".
--   TIQUETE: se cuenta cuántas veces se imprimió; de la segunda en adelante sale *** COPIA ***.
--
-- Si vuelve a ejecutar el 17, 18 o 72, ejecute otra vez 77, 78 y 79, en ese orden.
-- ============================================================

do $$ begin
  if to_regprocedure('web.rem_en_ruta()') is null then raise exception 'Primero ejecute 72-remisiones-reportes.sql'; end if;
end $$;

-- ---------- 1. Columnas nuevas ----------
alter table web.rem_config add column if not exists ajustes jsonb not null default '{}'::jsonb;

alter table web.rem_vehiculos
  add column if not exists en_mantenimiento boolean not null default false,
  add column if not exists taller_motivo text not null default '' check (length(taller_motivo) <= 200),
  add column if not exists taller_desde timestamptz,
  add column if not exists tope_salto_km int check (tope_salto_km between 0 and 100000),   -- vacío: el de Ajustes
  add column if not exists tope_salida_km int check (tope_salida_km between 1 and 100000);

alter table web.rem_salidas
  add column if not exists motivo_revision text not null default '',
  add column if not exists sin_senal boolean not null default false,
  -- Dos salidas abiertas a la vez con el mismo carro o conductor, hechas sin señal: se aceptan y las revisa el jefe
  add column if not exists conflicto boolean not null default false,
  add column if not exists km_revisado_en timestamptz,
  add column if not exists km_revisado_por_nombre text;

alter table web.rem_remisiones
  add column if not exists motivo_revision text not null default '',
  add column if not exists impresiones_count int not null default 0 check (impresiones_count >= 0);

-- Sigue habiendo una sola salida abierta por carro y por conductor, menos las que chocaron sin señal
drop index if exists web.rem_una_por_conductor;
create unique index rem_una_por_conductor on web.rem_salidas (conductor) where estado = 'abierta' and not conflicto;
drop index if exists web.rem_una_por_placa;
create unique index rem_una_por_placa on web.rem_salidas (placa) where estado = 'abierta' and not conflicto;
create index if not exists rem_salidas_revisar on web.rem_salidas (salio_en) where revision_jefe;
create index if not exists rem_remisiones_revisar on web.rem_remisiones (entregado_en) where revision_jefe;

-- Lo que ya estaba por revisar antes de este archivo
update web.rem_remisiones set motivo_revision = 'salida_cerrada_antes' where revision_jefe and motivo_revision = '';
update web.rem_salidas set motivo_revision = 'km_distinto' where revision_jefe and motivo_revision = '';

-- ---------- 2. Se quitan las versiones anteriores de las funciones que cambian de datos ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_salir', 'rem_crear', 'rem_volver') loop
    execute format('drop function %s', f.firma);
  end loop;
end $$;

-- ---------- 3. Ajustes ----------
-- Los mismos valores están en js/remisiones/calculos.js (AJUSTES); lo revisa pruebas/remisiones-reportes.test.js
create or replace function web.rem_ajustes_base() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"km_salto":50,"km_salida":300,"horas_sin_entrega":4,"dias_inactivo":30,"dias_aviso":30,"dias_critico":7,"minutos_repetida":30,"papel_mm":58,"tiquete_ascii":false,"tiquete_qr":true,"tiquete_lineas":[],"entrega_firma":"opcional","entrega_foto":"opcional","entrega_gps":"opcional"}'::jsonb;
$$;

create or replace function web.rem_guardar_ajustes(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; base jsonb := web.rem_ajustes_base(); antes jsonb; nuevo jsonb; n numeric; lo int; hi int; l text;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if coalesce(jsonb_typeof(p), '') <> 'object' then raise exception 'AJUSTE_NO_VALIDO'; end if;
  for k, v in select * from jsonb_each(p) loop
    if not base ? k then raise exception 'AJUSTE_NO_VALIDO'; end if;
    if k = 'papel_mm' then
      if v not in ('58'::jsonb, '80'::jsonb) then raise exception 'AJUSTE_NO_VALIDO'; end if;
    elsif jsonb_typeof(base -> k) = 'number' then
      if jsonb_typeof(v) <> 'number' then raise exception 'AJUSTE_NO_VALIDO'; end if;
      n := (v #>> '{}')::numeric;
      select a, b into lo, hi from (values ('km_salto', 0, 100000), ('km_salida', 1, 100000), ('horas_sin_entrega', 1, 72), ('dias_inactivo', 1, 730),
        ('dias_aviso', 1, 365), ('dias_critico', 0, 365), ('minutos_repetida', 0, 1440)) t(c, a, b) where c = k;
      if n <> trunc(n) or n not between lo and hi then raise exception 'AJUSTE_NO_VALIDO'; end if;
    elsif jsonb_typeof(base -> k) = 'boolean' then
      if jsonb_typeof(v) <> 'boolean' then raise exception 'AJUSTE_NO_VALIDO'; end if;
    elsif k = 'tiquete_lineas' then
      if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 6 then raise exception 'AJUSTE_NO_VALIDO'; end if;
      for l in select jsonb_array_elements_text(v) loop if length(l) > 64 then raise exception 'AJUSTE_NO_VALIDO'; end if; end loop;
    elsif v not in ('"no"'::jsonb, '"opcional"'::jsonb, '"obligatorio"'::jsonb) then raise exception 'AJUSTE_NO_VALIDO';
    end if;
  end loop;
  select ajustes into antes from web.rem_config for update;
  nuevo := antes || p;
  if coalesce((nuevo ->> 'dias_critico')::int, 7) > coalesce((nuevo ->> 'dias_aviso')::int, 30) then raise exception 'AJUSTE_NO_VALIDO'; end if;
  update web.rem_config set ajustes = nuevo where id;
  if antes is distinct from nuevo then perform web.rem_anotar('cambiar ajustes', null, null, antes, nuevo); end if;
  return base || nuevo;
end;
$$;

-- ---------- 4. Salir de la base ----------
-- p_sin_senal: se guardó en el celular y se envía después. Entonces nunca se rechaza por un choque.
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

-- Los servicios de una remisión, revisados: de 1 a 5, cada uno con cantidad mayor que cero
create or replace function web.rem_items(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare x jsonb; v jsonb := '[]'::jsonb;
begin
  if coalesce(jsonb_typeof(p), '') <> 'array' or jsonb_array_length(p) not between 1 and 5 then raise exception 'FALTA_SERVICIO'; end if;
  for x in select * from jsonb_array_elements(p) loop
    if length(trim(coalesce(x->>'servicio', ''))) < 2 then raise exception 'FALTA_SERVICIO'; end if;
    if coalesce(x->>'cantidad', '') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' or (x->>'cantidad')::numeric <= 0 then raise exception 'FALTA_CANTIDAD'; end if;
    v := v || jsonb_build_object('servicio', left(trim(x->>'servicio'), 80), 'cantidad', (x->>'cantidad')::numeric, 'unidad', left(trim(coalesce(x->>'unidad', '')), 12));
  end loop;
  return v;
end;
$$;

-- ---------- 5. Hacer una remisión ----------
-- p_salida_datos: { placa, km, hora } de la salida, por si el servidor nunca la recibió. Así la entrega no se pierde.
create or replace function web.rem_crear(p_id uuid, p_salida uuid, p_cliente text, p_direccion text, p_ciudad text,
  p_telefono text, p_transportador text, p_items jsonb, p_observaciones text, p_hora timestamptz default null, p_codigo text default null, p_salida_datos jsonb default null)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare
  s web.rem_salidas; r web.rem_remisiones; v_items jsonb; v_num bigint; v_hora timestamptz; v_cliente uuid; v_nota text := ''; v_mot text := '';
  v_cli text := left(trim(coalesce(p_cliente, '')), 80);
  v_dir text := left(trim(coalesce(p_direccion, '')), 120);
  v_ciu text := left(trim(coalesce(p_ciudad, '')), 60);
  v_tel text := left(trim(coalesce(p_telefono, '')), 40);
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

-- ---------- 6. Volver a la base ----------
create or replace function web.rem_volver(p_id uuid, p_km int, p_hora timestamptz default null, p_nota text default null, p_sin_senal boolean default false)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; v_nota text := left(trim(coalesce(p_nota, '')), 200); v_dice text; v_km int := p_km;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or (s.conductor <> auth.uid() and not web.es_jefe('remisiones')) then raise exception 'SIN_SALIDA'; end if;
  if s.estado <> 'abierta' then
    -- Un jefe la cerró antes de que llegara lo del conductor: se conserva el km del conductor para revisarlo
    if s.conductor = auth.uid() and coalesce(s.anulada_por, s.cerrada_por) is distinct from auth.uid() and p_km is distinct from s.km_final then
      v_dice := format('El conductor anotó %s km al llegar', coalesce(p_km::text, '?')) || case when v_nota <> '' then ': ' || v_nota else '' end;
      if position(v_dice in s.revision_nota) = 0 then
        update web.rem_salidas set revision_jefe = true, motivo_revision = 'km_distinto', revision_nota = v_dice where id = p_id returning * into s;
        perform web.rem_anotar('salida por revisar', p_id::text, v_dice, null, to_jsonb(s));
      end if;
      return s;
    end if;
    if s.estado = 'cerrada' or s.conductor = auth.uid() then return s; end if;
    raise exception 'SALIDA_CERRADA';
  end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if p_km < s.km_inicial then
    -- Sin señal no se rechaza: se cierra con 0 km y el jefe lo corrige
    if not coalesce(p_sin_senal, false) then raise exception 'KM_MENOR'; end if;
    v_km := s.km_inicial; v_dice := format('El conductor anotó %s km al llegar y salió con %s', p_km, s.km_inicial);
  end if;
  update web.rem_salidas set estado = 'cerrada', km_final = v_km, volvio_en = greatest(web.rem_hora(p_hora), salio_en), nota_cierre = v_nota,
    cerrada_en = now(), cerrada_por = auth.uid(), cerrada_por_nombre = web.rem_yo(),
    revision_jefe = revision_jefe or v_dice is not null, motivo_revision = case when v_dice is not null then 'km_distinto' else motivo_revision end,
    revision_nota = left(concat_ws('. ', nullif(revision_nota, ''), v_dice), 400) where id = p_id returning * into s;
  -- Si se envió tarde y el carro ya volvió a salir, no se le devuelve el km
  if v_dice is null and not exists (select 1 from web.rem_salidas o where o.placa = s.placa and o.estado <> 'anulada' and o.id <> s.id and o.salio_en > s.salio_en) then
    update web.rem_vehiculos set km = v_km where placa = s.placa;
  end if;
  if s.conductor <> auth.uid() then perform web.rem_anotar('cerrar salida de otro', p_id::text, nullif(v_nota, ''), null, to_jsonb(s)); end if;
  return s;
end;
$$;

-- ---------- 7. El jefe revisa ----------
-- Pasar una salida (y sus remisiones) al vehículo que era de verdad
create or replace function web.rem_reasignar_salida(p_id uuid, p_placa text, p_motivo text) returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if not exists (select 1 from web.rem_vehiculos where placa = p_placa) then raise exception 'SIN_VEHICULO'; end if;
  perform pg_advisory_xact_lock(hashtext('rem_salir'));
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or s.estado = 'anulada' then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(s);
  update web.rem_salidas set placa = p_placa, revision_jefe = false, revisada_en = now(), revisada_por_nombre = web.rem_yo(),
    conflicto = estado = 'abierta' and exists (select 1 from web.rem_salidas o where o.id <> p_id and o.estado = 'abierta' and not o.conflicto and (o.placa = p_placa or o.conductor = s.conductor))
    where id = p_id returning * into s;
  update web.rem_remisiones set placa = p_placa, revision_jefe = false, revisada_en = now(), revisada_por_nombre = web.rem_yo() where salida_id = p_id;
  if s.estado = 'cerrada' and not exists (select 1 from web.rem_salidas o where o.placa = p_placa and o.estado <> 'anulada' and o.id <> p_id and o.salio_en > s.salio_en) then
    update web.rem_vehiculos set km = greatest(km, s.km_final) where placa = p_placa;
  end if;
  perform web.rem_anotar('reasignar vehículo', p_id::text, v_motivo, antes, to_jsonb(s));
  return s;
end;
$$;

create or replace function web.rem_revisar_km(p_id uuid, p_nota text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  update web.rem_salidas set km_revisado_en = now(), km_revisado_por_nombre = web.rem_yo() where id = p_id and km_revisado_en is null;
  if found then perform web.rem_anotar('revisar kilometraje', p_id::text, nullif(left(trim(coalesce(p_nota, '')), 200), ''), null, null); end if;
end;
$$;

-- ---------- 8. Vehículo al taller y topes propios. No tocan el kilometraje. ----------
create or replace function web.rem_taller(p_placa text, p_entra boolean, p_motivo text default null) returns web.rem_vehiculos
language plpgsql security definer set search_path = '' as $$
declare v web.rem_vehiculos; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_entra and length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select to_jsonb(x) into antes from web.rem_vehiculos x where x.placa = p_placa for update;
  if antes is null then raise exception 'NO_EXISTE'; end if;
  update web.rem_vehiculos set en_mantenimiento = p_entra, taller_motivo = case when p_entra then v_motivo else '' end, taller_desde = case when p_entra then now() end
    where placa = p_placa returning * into v;
  perform web.rem_anotar(case when p_entra then 'entra a mantenimiento' else 'sale de mantenimiento' end, p_placa, nullif(v_motivo, ''), antes, to_jsonb(v));
  return v;
end;
$$;

create or replace function web.rem_topes_vehiculo(p_placa text, p_salto int, p_salida int) returns web.rem_vehiculos
language plpgsql security definer set search_path = '' as $$
declare v web.rem_vehiculos; antes jsonb;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_salto not between 0 and 100000 or p_salida not between 1 and 100000 then raise exception 'AJUSTE_NO_VALIDO'; end if;
  select to_jsonb(x) into antes from web.rem_vehiculos x where x.placa = p_placa for update;
  if antes is null then raise exception 'NO_EXISTE'; end if;
  update web.rem_vehiculos set tope_salto_km = p_salto, tope_salida_km = p_salida where placa = p_placa returning * into v;
  if antes is distinct from to_jsonb(v) then perform web.rem_anotar('topes de km', p_placa, null, antes, to_jsonb(v)); end if;
  return v;
end;
$$;

-- ---------- 9. Tiquete impreso ----------
-- p_veces: cuántas lleva según el celular. Repetir el mismo envío no cuenta dos veces.
create or replace function web.rem_impresa(p_id uuid, p_veces int) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  update web.rem_remisiones set impresiones_count = greatest(impresiones_count, least(coalesce(p_veces, 1), impresiones_count + 20))
    where id = p_id and (conductor = auth.uid() or web.es_jefe('remisiones')) returning impresiones_count into n;
  if n is null then raise exception 'NO_EXISTE'; end if;
  return n;
end;
$$;

-- ---------- 10. En vivo: todo lo que el jefe necesita, en una sola consulta ----------
create or replace function web.rem_vivo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hoy timestamptz := date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'ahora', now(),
    'abiertas', (select coalesce(jsonb_agg(to_jsonb(s) order by s.salio_en, s.id), '[]') from web.rem_salidas s where s.estado = 'abierta'),
    'ultimas', (select coalesce(jsonb_agg(to_jsonb(u)), '[]') from (select distinct on (placa) * from web.rem_salidas where estado = 'cerrada' order by placa, salio_en desc) u),
    'remisiones', (select coalesce(jsonb_agg(to_jsonb(r) order by r.entregado_en desc, r.id), '[]') from web.rem_remisiones r
      where r.estado = 'vigente' and (r.entregado_en >= v_hoy or r.salida_id in (select id from web.rem_salidas where estado = 'abierta'))),
    'revisar_remisiones', (select coalesce(jsonb_agg(to_jsonb(r) order by r.entregado_en desc, r.id), '[]') from web.rem_remisiones r where r.revision_jefe),
    'revisar_salidas', (select coalesce(jsonb_agg(to_jsonb(s) order by s.salio_en desc, s.id), '[]') from web.rem_salidas s where s.revision_jefe),
    -- Para las alertas de km: lo de los últimos 60 días que nadie ha revisado
    'km', (select coalesce(jsonb_agg(to_jsonb(s) order by s.salio_en desc, s.id), '[]') from web.rem_salidas s
      where s.estado <> 'anulada' and s.km_revisado_en is null and s.salio_en > now() - interval '60 days' and (s.km_salto <> 0 or s.km_final - s.km_inicial > 0)));
end;
$$;

-- ---------- 11. Quién puede llamar cada función ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_ajustes_base', 'rem_items', 'rem_guardar_ajustes', 'rem_salir', 'rem_crear', 'rem_volver', 'rem_reasignar_salida', 'rem_revisar_km',
      'rem_taller', 'rem_topes_vehiculo', 'rem_impresa', 'rem_vivo') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname not in ('rem_ajustes_base', 'rem_items') then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'hay una sola versión de cada función', (select count(*) = count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'web' and p.proname like 'rem\_%')
union all select 'una salida abierta por carro y por conductor', (select count(*) = 2 from pg_indexes where schemaname = 'web' and indexname in ('rem_una_por_conductor', 'rem_una_por_placa') and indexdef like '%conflicto%');
