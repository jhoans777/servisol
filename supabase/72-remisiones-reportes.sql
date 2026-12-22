-- ============================================================
-- Servisol Group · 72 · Remisiones: reportes, facturación, mantenimiento y arreglos del flujo del conductor
-- Ejecutar DESPUÉS del 17 y el 18, en Supabase > SQL Editor > New query > Run. No depende del 71.
-- Se puede ejecutar más de una vez. No borra datos.
-- Primero este SQL y enseguida publique la página: la nueva lo necesita. La vieja sigue sirviendo con él.
--
--   SALIDAS: se pueden cerrar sin remisiones. El km del carro solo lo cambia la salida más nueva.
--   REMISIÓN QUE LLEGA TARDE: si el jefe ya cerró (o anuló) la salida, se guarda igual y queda "por revisar".
--   CÓDIGO PROVISIONAL (PROV-7F3A): sale del UUID cuando no había señal. Si dos coinciden, la segunda guarda más
--     letras del mismo UUID (PROV-7F3A12): al buscar PROV-7F3A aparecen las dos.
--   KM DEL CARRO: ya no se cambia al editar el vehículo. Se corrige aparte, con motivo.
--   Nadie escribe directo en las tablas: todo pasa por funciones que revisan el permiso.
--
-- Si vuelve a ejecutar el 17 o el 18, ejecute también este al final.
-- ============================================================

do $$ begin
  if to_regclass('web.rem_remisiones') is null then raise exception 'Primero ejecute 17-remisiones.sql'; end if;
  if to_regprocedure('web.rem_cliente_nuevo(text,text,text,text)') is null then raise exception 'Primero ejecute 18-remisiones-clientes.sql'; end if;
end $$;

-- ---------- 1. Columnas nuevas ----------
alter table web.rem_vehiculos
  add column if not exists mant_cada_km int check (mant_cada_km between 100 and 500000),
  add column if not exists mant_ultimo_km int check (mant_ultimo_km between 0 and 9999999),
  add column if not exists mant_ultima_fecha date,
  add column if not exists mant_nota text not null default '' check (length(mant_nota) <= 200);

alter table web.rem_salidas
  -- Lo que el carro marcaba de más (o de menos) frente a lo último registrado. Se calcula solo, también al corregir.
  add column if not exists km_salto int generated always as (case when km_sugerido > 0 then km_inicial - km_sugerido end) stored,
  add column if not exists nota_cierre text not null default '' check (length(nota_cierre) <= 200),
  add column if not exists cerrada_en timestamptz,        -- hora del servidor
  add column if not exists cerrada_por uuid,              -- si no es el conductor, la cerró un jefe
  add column if not exists cerrada_por_nombre text,
  add column if not exists anulada_en timestamptz,
  add column if not exists anulada_por uuid,
  add column if not exists anulada_por_nombre text,
  add column if not exists revision_jefe boolean not null default false,
  add column if not exists revision_nota text not null default '',
  add column if not exists revisada_en timestamptz,
  add column if not exists revisada_por_nombre text;

alter table web.rem_remisiones
  add column if not exists cliente_id uuid references web.rem_clientes(id),
  add column if not exists codigo_provisional text,
  add column if not exists revision_jefe boolean not null default false,
  add column if not exists revision_nota text not null default '',
  add column if not exists revisada_en timestamptz,
  add column if not exists revisada_por_nombre text,
  add column if not exists anulada_en timestamptz,
  add column if not exists anulada_por uuid,
  add column if not exists anulada_por_nombre text,
  add column if not exists estado_facturacion text not null default 'pendiente' check (estado_facturacion in ('pendiente', 'facturada', 'no_facturable')),
  add column if not exists numero_factura text check (length(numero_factura) <= 30),
  add column if not exists fecha_factura date;

create unique index if not exists rem_remisiones_provisional on web.rem_remisiones (codigo_provisional) where codigo_provisional is not null;
create index if not exists rem_remisiones_conductor on web.rem_remisiones (conductor, entregado_en);
create index if not exists rem_remisiones_placa on web.rem_remisiones (placa, entregado_en);
create index if not exists rem_remisiones_cliente on web.rem_remisiones (cliente_id, entregado_en);
create index if not exists rem_salidas_conductor on web.rem_salidas (conductor, salio_en);
create index if not exists rem_salidas_placa on web.rem_salidas (placa, salio_en);

-- ---------- 2. Ayudas internas ----------
-- "  Ágape  S.A.S " y "agape s.a.s" son el mismo cliente
create or replace function web.rem_normal(p text) returns text
language sql immutable set search_path = '' as $$
  select trim(regexp_replace(translate(lower(coalesce(p, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou'), '\s+', ' ', 'g'));
$$;

-- El cliente de la lista con ese nombre: primero el igual; si no, el único que se parece
create or replace function web.rem_cliente_de(p_nombre text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select id from web.rem_clientes where lower(nombre) = lower(trim(coalesce(p_nombre, '')))),
    (select (array_agg(id))[1] from web.rem_clientes where web.rem_normal(nombre) = web.rem_normal(p_nombre) having count(*) = 1));
$$;

-- PROV- y las primeras letras del UUID que no estén usadas. El servidor lo calcula: no confía en el celular.
create or replace function web.rem_codigo(p_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare n int; c text;
begin
  perform 1 from web.rem_config for update; -- de a uno
  foreach n in array array[4, 6, 8, 12, 32] loop
    c := 'PROV-' || upper(left(replace(p_id::text, '-', ''), n));
    if not exists (select 1 from web.rem_remisiones where codigo_provisional = c and id <> p_id) then return c; end if;
  end loop;
  return null;
end;
$$;

-- La hora viene del celular, que puede enviar después. Nunca futura ni de hace más de 30 días.
create or replace function web.rem_hora(p timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select greatest(least(coalesce(p, now()), now()), now() - interval '30 days');
$$;

-- ---------- 3. Datos de antes ----------
update web.rem_remisiones r set cliente_id = web.rem_cliente_de(r.cliente)
  where r.cliente_id is null and web.rem_cliente_de(r.cliente) is not null;
update web.rem_remisiones r set anulada_en = a.cuando, anulada_por = a.quien, anulada_por_nombre = a.quien_nombre
  from (select distinct on (referencia) * from web.rem_auditoria where accion = 'anular remisión' order by referencia, cuando desc) a
  where r.estado = 'anulada' and r.anulada_en is null and a.referencia = r.numero::text;
update web.rem_salidas s set anulada_en = a.cuando, anulada_por = a.quien, anulada_por_nombre = a.quien_nombre
  from (select distinct on (referencia) * from web.rem_auditoria where accion = 'anular salida' order by referencia, cuando desc) a
  where s.estado = 'anulada' and s.anulada_en is null and a.referencia = s.id::text;
update web.rem_salidas s set cerrada_en = a.cuando, cerrada_por = a.quien, cerrada_por_nombre = a.quien_nombre
  from (select distinct on (referencia) * from web.rem_auditoria where accion = 'cerrar salida de otro' order by referencia, cuando desc) a
  where s.volvio_en is not null and s.cerrada_por is null and a.referencia = s.id::text;
update web.rem_salidas set cerrada_en = volvio_en, cerrada_por = conductor, cerrada_por_nombre = conductor_nombre
  where volvio_en is not null and cerrada_por is null;

-- ---------- 4. Auditoría de clientes y servicios: todo cambio, venga de donde venga ----------
create or replace function web.rem_auditar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_que text := case tg_table_name when 'rem_clientes' then 'cliente' else 'servicio' end;
begin
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then return new; end if;
  perform web.rem_anotar(case tg_op when 'INSERT' then 'crear ' else 'cambiar ' end || v_que, new.nombre, null,
    case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end;
$$;
drop trigger if exists rem_clientes_auditar on web.rem_clientes;
create trigger rem_clientes_auditar after insert or update on web.rem_clientes for each row execute function web.rem_auditar();
drop trigger if exists rem_servicios_auditar on web.rem_servicios;
create trigger rem_servicios_auditar after insert or update on web.rem_servicios for each row execute function web.rem_auditar();

-- ---------- 5. Carros en ruta: solo la placa, sin decir quién lo lleva ----------
create or replace function web.rem_en_ruta() returns text[]
language sql stable security definer set search_path = '' as $$
  select case when web.rem_puede() then coalesce((select array_agg(placa order by placa) from web.rem_salidas where estado = 'abierta'), '{}') else '{}' end;
$$;

-- ---------- 6. Hacer una remisión ----------
drop function if exists web.rem_crear(uuid, uuid, text, text, text, text, text, jsonb, text, timestamptz);
create or replace function web.rem_crear(p_id uuid, p_salida uuid, p_cliente text, p_direccion text, p_ciudad text,
  p_telefono text, p_transportador text, p_items jsonb, p_observaciones text, p_hora timestamptz default null, p_codigo text default null)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare
  s web.rem_salidas; r web.rem_remisiones; x jsonb; v_items jsonb := '[]'::jsonb; v_num bigint; v_hora timestamptz; v_cliente uuid; v_nota text := '';
  v_cli text := left(trim(coalesce(p_cliente, '')), 80);
  v_dir text := left(trim(coalesce(p_direccion, '')), 120);
  v_ciu text := left(trim(coalesce(p_ciudad, '')), 60);
  v_tel text := left(trim(coalesce(p_telefono, '')), 40);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  -- Se bloquea la salida: dos envíos a la vez del mismo celular no hacen dos remisiones
  select * into s from web.rem_salidas where id = p_salida and conductor = auth.uid() for update;
  if not found then raise exception 'SIN_SALIDA'; end if;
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
  if coalesce(jsonb_typeof(p_items), '') <> 'array' or jsonb_array_length(p_items) not between 1 and 5 then raise exception 'FALTA_SERVICIO'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    if length(trim(coalesce(x->>'servicio', ''))) < 2 then raise exception 'FALTA_SERVICIO'; end if;
    if coalesce(x->>'cantidad', '') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' or (x->>'cantidad')::numeric <= 0 then raise exception 'FALTA_CANTIDAD'; end if;
    v_items := v_items || jsonb_build_object('servicio', left(trim(x->>'servicio'), 80),
      'cantidad', (x->>'cantidad')::numeric, 'unidad', left(trim(coalesce(x->>'unidad', '')), 12));
  end loop;
  -- La hora de esta entrega. Si el reloj del celular da antes de salir, vale la de llegada al servidor: nunca la de salida.
  v_hora := web.rem_hora(p_hora);
  if v_hora < s.salio_en then v_hora := now(); end if;
  -- Se hizo sin señal y mientras tanto cerraron la salida: no se pierde, queda por revisar
  if s.estado <> 'abierta' then v_nota := 'Llegó cuando la salida ya estaba ' || s.estado; end if;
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
    telefono, transportador, items, observaciones, salio_en, entregado_en, codigo_provisional, revision_jefe, revision_nota)
  values (p_id, v_num, s.id, s.conductor, s.conductor_nombre, s.placa, v_cli, v_cliente, v_dir, v_ciu, v_tel,
    left(trim(coalesce(p_transportador, '')), 80), v_items, left(trim(coalesce(p_observaciones, '')), 300),
    s.salio_en, v_hora, case when p_codigo is not null then web.rem_codigo(p_id) end, v_nota <> '', v_nota)
  returning * into r;
  if v_nota <> '' then perform web.rem_anotar('remisión por revisar', v_num::text, v_nota, null, to_jsonb(r)); end if;
  return r;
end;
$$;

-- ---------- 7. Volver a la base ----------
drop function if exists web.rem_volver(uuid, int, timestamptz);
create or replace function web.rem_volver(p_id uuid, p_km int, p_hora timestamptz default null, p_nota text default null)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; v_nota text := left(trim(coalesce(p_nota, '')), 200); v_dice text;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or (s.conductor <> auth.uid() and not web.es_jefe('remisiones')) then raise exception 'SIN_SALIDA'; end if;
  if s.estado <> 'abierta' then
    -- Un jefe la cerró antes de que llegara lo del conductor: se conserva el km del conductor para revisarlo
    if s.conductor = auth.uid() and coalesce(s.anulada_por, s.cerrada_por) is distinct from auth.uid() and p_km is distinct from s.km_final then
      v_dice := format('El conductor anotó %s km al llegar', coalesce(p_km::text, '?')) || case when v_nota <> '' then ': ' || v_nota else '' end;
      if position(v_dice in s.revision_nota) = 0 then
        update web.rem_salidas set revision_jefe = true, revision_nota = v_dice where id = p_id returning * into s;
        perform web.rem_anotar('salida por revisar', p_id::text, v_dice, null, to_jsonb(s));
      end if;
      return s;
    end if;
    if s.estado = 'cerrada' or s.conductor = auth.uid() then return s; end if;
    raise exception 'SALIDA_CERRADA';
  end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if p_km < s.km_inicial then raise exception 'KM_MENOR'; end if;
  update web.rem_salidas set estado = 'cerrada', km_final = p_km, volvio_en = greatest(web.rem_hora(p_hora), salio_en), nota_cierre = v_nota,
    cerrada_en = now(), cerrada_por = auth.uid(), cerrada_por_nombre = web.rem_yo() where id = p_id returning * into s;
  -- Si se envió tarde y el carro ya volvió a salir, no se le devuelve el km
  if not exists (select 1 from web.rem_salidas o where o.placa = s.placa and o.estado <> 'anulada' and o.id <> s.id and o.salio_en > s.salio_en) then
    update web.rem_vehiculos set km = p_km where placa = s.placa;
  end if;
  if s.conductor <> auth.uid() then perform web.rem_anotar('cerrar salida de otro', p_id::text, nullif(v_nota, ''), null, to_jsonb(s)); end if;
  return s;
end;
$$;

-- ---------- 8. Anular (queda quién y cuándo en la misma fila) ----------
create or replace function web.rem_anular_salida(p_id uuid, p_motivo text)
returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or (not web.es_jefe('remisiones') and (s.conductor <> auth.uid() or s.estado <> 'abierta')) then raise exception 'SIN_SALIDA'; end if;
  if s.estado = 'anulada' then return s; end if;
  if exists (select 1 from web.rem_remisiones where salida_id = p_id and estado = 'vigente') then raise exception 'TIENE_REMISIONES'; end if;
  antes := to_jsonb(s);
  update web.rem_salidas set estado = 'anulada', motivo = v_motivo, anulada_en = now(), anulada_por = auth.uid(), anulada_por_nombre = web.rem_yo()
    where id = p_id returning * into s;
  perform web.rem_anotar('anular salida', p_id::text, v_motivo, antes, to_jsonb(s));
  return s;
end;
$$;

create or replace function web.rem_anular(p_id uuid, p_motivo text)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into r from web.rem_remisiones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if r.estado = 'anulada' then return r; end if;
  if r.estado_facturacion = 'facturada' then raise exception 'YA_FACTURADA'; end if;
  antes := to_jsonb(r);
  update web.rem_remisiones set estado = 'anulada', motivo = v_motivo, anulada_en = now(), anulada_por = auth.uid(), anulada_por_nombre = web.rem_yo()
    where id = p_id returning * into r;
  perform web.rem_anotar('anular remisión', r.numero::text, v_motivo, antes, to_jsonb(r));
  return r;
end;
$$;

-- ---------- 9. Vehículos: datos, kilometraje y mantenimiento van por separado ----------
-- p_km solo cuenta al crear el vehículo. En uno que ya existe se ignora.
create or replace function web.rem_guardar_vehiculo(p_placa text, p_descripcion text, p_km int, p_activo boolean)
returns web.rem_vehiculos
language plpgsql security definer set search_path = '' as $$
declare v web.rem_vehiculos; antes jsonb; v_placa text := regexp_replace(upper(coalesce(p_placa, '')), '[^A-Z0-9]', '', 'g');
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if v_placa !~ '^[A-Z0-9]{3,9}$' then raise exception 'PLACA_NO_VALIDA'; end if;
  select to_jsonb(x) into antes from web.rem_vehiculos x where x.placa = v_placa for update;
  if antes is null and (p_km is null or p_km not between 0 and 9999999) then raise exception 'FALTA_KM'; end if;
  insert into web.rem_vehiculos (placa, descripcion, km, activo)
  values (v_placa, left(trim(coalesce(p_descripcion, '')), 60), case when p_km between 0 and 9999999 then p_km else 0 end, coalesce(p_activo, true))
  on conflict (placa) do update set descripcion = excluded.descripcion, activo = excluded.activo
  returning * into v;
  if antes is distinct from to_jsonb(v) then perform web.rem_anotar('guardar vehículo', v_placa, null, antes, to_jsonb(v)); end if;
  return v;
end;
$$;

create or replace function web.rem_corregir_km_vehiculo(p_placa text, p_km int, p_motivo text)
returns web.rem_vehiculos
language plpgsql security definer set search_path = '' as $$
declare v web.rem_vehiculos; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  select to_jsonb(x) into antes from web.rem_vehiculos x where x.placa = p_placa for update;
  if antes is null then raise exception 'NO_EXISTE'; end if;
  update web.rem_vehiculos set km = p_km where placa = p_placa returning * into v;
  perform web.rem_anotar('corregir km del vehículo', p_placa, v_motivo, antes, to_jsonb(v));
  return v;
end;
$$;

-- p_cada vacío: deja de avisar
create or replace function web.rem_guardar_mantenimiento(p_placa text, p_cada int, p_ultimo_km int, p_ultima_fecha date, p_nota text default null)
returns web.rem_vehiculos
language plpgsql security definer set search_path = '' as $$
declare v web.rem_vehiculos; antes jsonb;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_cada is not null and (p_cada not between 100 and 500000 or p_ultimo_km is null) then raise exception 'FALTA_MANTENIMIENTO'; end if;
  if p_ultimo_km is not null and p_ultimo_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if p_ultima_fecha > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_NO_VALIDA'; end if;
  select to_jsonb(x) into antes from web.rem_vehiculos x where x.placa = p_placa for update;
  if antes is null then raise exception 'NO_EXISTE'; end if;
  update web.rem_vehiculos set mant_cada_km = p_cada, mant_ultimo_km = p_ultimo_km, mant_ultima_fecha = p_ultima_fecha,
    mant_nota = left(trim(coalesce(p_nota, '')), 200) where placa = p_placa returning * into v;
  perform web.rem_anotar('mantenimiento', p_placa, nullif(v.mant_nota, ''), antes, to_jsonb(v));
  return v;
end;
$$;

-- ---------- 10. Facturación ----------
create or replace function web.rem_facturar(p_id uuid, p_estado text, p_numero text default null, p_fecha date default null)
returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; antes jsonb; v_num text := left(trim(coalesce(p_numero, '')), 30); v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p_estado, '') not in ('pendiente', 'facturada', 'no_facturable') then raise exception 'ESTADO_NO_VALIDO'; end if;
  if p_estado = 'facturada' and v_num = '' then raise exception 'FALTA_FACTURA'; end if;
  if p_fecha > v_hoy then raise exception 'FECHA_NO_VALIDA'; end if;
  select * into r from web.rem_remisiones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if r.estado = 'anulada' then raise exception 'ESTA_ANULADA'; end if;
  antes := to_jsonb(r);
  update web.rem_remisiones set estado_facturacion = p_estado,
    numero_factura = case when p_estado = 'facturada' then v_num end,
    fecha_factura = case when p_estado = 'facturada' then coalesce(p_fecha, v_hoy) end
    where id = p_id returning * into r;
  if antes is distinct from to_jsonb(r) then perform web.rem_anotar('facturación', r.numero::text, null, antes, to_jsonb(r)); end if;
  return r;
end;
$$;

-- ---------- 11. El jefe ya revisó (sirve para una remisión o una salida) ----------
create or replace function web.rem_revisar(p_id uuid, p_nota text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_ref text; v_nota text := left(trim(coalesce(p_nota, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  update web.rem_remisiones set revision_jefe = false, revisada_en = now(), revisada_por_nombre = web.rem_yo()
    where id = p_id and revision_jefe returning numero::text into v_ref;
  if v_ref is null then
    update web.rem_salidas set revision_jefe = false, revisada_en = now(), revisada_por_nombre = web.rem_yo()
      where id = p_id and revision_jefe returning id::text into v_ref;
  end if;
  if v_ref is not null then perform web.rem_anotar('revisar', v_ref, nullif(v_nota, ''), null, null); end if;
end;
$$;

-- ---------- 12. Quién puede llamar cada función ----------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname like 'rem\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname in ('rem_puede', 'rem_salir', 'rem_crear', 'rem_volver', 'rem_anular_salida', 'rem_anular', 'rem_corregir_km', 'rem_guardar_vehiculo',
      'rem_guardar_cliente', 'rem_guardar_servicio', 'rem_poner_ultimo', 'rem_cliente_nuevo', 'rem_en_ruta', 'rem_corregir_km_vehiculo',
      'rem_guardar_mantenimiento', 'rem_facturar', 'rem_revisar') then
      execute format('grant execute on function %s to authenticated', f.firma);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'nadie escribe directo en las tablas', not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'web' and c.relkind = 'r' and c.relname like 'rem\_%' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT')
    or has_table_privilege('authenticated', c.oid, 'UPDATE') or has_table_privilege('authenticated', c.oid, 'DELETE') or has_table_privilege('anon', c.oid, 'SELECT')))
union all select 'hay una sola versión de cada función', (select count(*) = count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'web' and p.proname like 'rem\_%')
union all select 'clientes y servicios quedan en la auditoría', (select count(*) = 2 from pg_trigger where tgname in ('rem_clientes_auditar', 'rem_servicios_auditar') and tgenabled <> 'D')
union all select 'cada anulación dice quién y cuándo', not exists (select 1 from web.rem_remisiones where estado = 'anulada' and anulada_en is null)
union all select 'el Inicio sigue contando viajes', to_regprocedure('web.inicio_remisiones(timestamptz,timestamptz)') is null
  or (web.inicio_remisiones('-infinity'::timestamptz, 'infinity'::timestamptz) ->> 'viajes')::int = (select count(*) from web.rem_salidas where estado = 'cerrada');
