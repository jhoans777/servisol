-- ============================================================
-- Servisol Group · 78 · Remisiones: trabajos asignados, revisión del carro, comprobante de entrega y correcciones
-- Ejecutar DESPUÉS del 77, en Supabase > SQL Editor > New query > Run. Luego el 79.
-- Se puede ejecutar más de una vez. No borra datos.
--
--   TRABAJOS (rem_asignaciones): el jefe le deja la entrega lista al conductor o al carro. Las entregas libres siguen igual.
--   REVISIÓN (rem_preoperacionales): "Todo bien" o "Reportar falla" antes de salir.
--   COMPROBANTE: quién recibe, firma, foto y ubicación. Se pide según Ajustes o según el cliente. El servidor NUNCA
--     rechaza una entrega porque falte: la pantalla lo exige y el jefe ve lo que faltó.
--   CORRECCIONES (rem_solicitudes_correccion): el conductor pide; solo el jefe cambia. Todo queda en la auditoría.
--   FOTOS: carpeta privada rem-evidencias. Cada conductor ve solo las suyas; las de gastos, solo el administrador.
--   TELÉFONOS: el conductor ya no puede leer rem_clientes. Usa rem_clientes_lista(), que no trae el teléfono.
-- ============================================================

do $$ begin
  if to_regprocedure('web.rem_vivo()') is null then raise exception 'Primero ejecute 77-remisiones-en-vivo.sql'; end if;
end $$;

-- ---------- 1. Carpeta privada de fotos y soportes (5 MB por archivo) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rem-evidencias', 'rem-evidencias', false, 5242880, array['image/jpeg', 'image/webp', 'image/png', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ---------- 2. Tablas y columnas ----------
alter table web.rem_clientes
  add column if not exists pod_firma text check (pod_firma in ('no', 'opcional', 'obligatorio')), -- vacío: lo de Ajustes
  add column if not exists pod_foto text check (pod_foto in ('no', 'opcional', 'obligatorio')),
  add column if not exists pod_gps text check (pod_gps in ('no', 'opcional', 'obligatorio'));

alter table web.rem_remisiones
  add column if not exists recibe_nombre text not null default '' check (length(recibe_nombre) <= 80),
  add column if not exists recibe_cedula text not null default '' check (length(recibe_cedula) <= 20),
  add column if not exists firma_url text,          -- ruta en rem-evidencias, no una dirección pública
  add column if not exists foto_entrega_url text,
  add column if not exists lat numeric(9,6) check (lat between -90 and 90),
  add column if not exists lng numeric(9,6) check (lng between -180 and 180),
  add column if not exists ubicacion_precision int check (ubicacion_precision >= 0), -- metros
  add column if not exists ubicacion_en timestamptz;

create table if not exists web.rem_asignaciones (
  id uuid primary key,
  cliente text not null check (length(cliente) between 2 and 80),
  cliente_id uuid references web.rem_clientes(id),
  direccion text not null default '' check (length(direccion) <= 120),
  ciudad text not null default '' check (length(ciudad) <= 60),
  servicio text not null check (length(servicio) between 2 and 80),
  unidad text not null default '' check (length(unidad) <= 12),
  cantidad numeric(9,2) check (cantidad > 0),       -- sugerida; el conductor escribe la real
  placa text references web.rem_vehiculos(placa),   -- para el carro, para el conductor o para los dos
  conductor uuid,
  conductor_nombre text not null default '',
  prioridad text not null default 'normal' check (prioridad in ('normal', 'alta')),
  nota text not null default '' check (length(nota) <= 300),
  fecha date not null,
  mostrar_telefono boolean not null default false,
  telefono text not null default '',                -- solo se llena si el jefe lo permitió
  estado text not null default 'pendiente' check (estado in ('pendiente', 'en_curso', 'entregada', 'cancelada')),
  remision_id uuid references web.rem_remisiones(id),
  motivo text not null default '',
  creada_en timestamptz not null default now(),
  creada_por_nombre text,
  empezada_en timestamptz,
  terminada_en timestamptz,
  check (conductor is not null or placa is not null),
  check ((estado = 'entregada') = (remision_id is not null))
);
create index if not exists rem_asignaciones_activas on web.rem_asignaciones (fecha) where estado in ('pendiente', 'en_curso');
create index if not exists rem_asignaciones_remision on web.rem_asignaciones (remision_id);

create table if not exists web.rem_preoperacionales (
  id uuid primary key,
  salida_id uuid,                                   -- vacío si no salió por la falla
  placa text not null references web.rem_vehiculos(placa),
  conductor uuid not null,
  conductor_nombre text not null,
  hecho_en timestamptz not null default now(),
  todo_bien boolean not null,
  fallas text[] not null default '{}',
  nota text not null default '' check (length(nota) <= 300),
  foto_url text,
  grave boolean not null default false,
  atendida_en timestamptz,
  atendida_por_nombre text,
  atendida_nota text not null default '',
  check (todo_bien = (cardinality(fallas) = 0))
);
create index if not exists rem_preoperacionales_fecha on web.rem_preoperacionales (hecho_en);
create index if not exists rem_preoperacionales_abiertas on web.rem_preoperacionales (hecho_en) where not todo_bien and atendida_en is null;

create table if not exists web.rem_solicitudes_correccion (
  id uuid primary key,
  remision_id uuid not null references web.rem_remisiones(id),
  numero bigint not null,
  conductor uuid not null,
  conductor_nombre text not null,
  que text not null check (que in ('cliente', 'direccion', 'servicio', 'cantidad', 'repetida', 'otro')),
  nota text not null check (length(nota) between 3 and 300),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada')),
  respuesta text not null default '' check (length(respuesta) <= 300),
  creada_en timestamptz not null default now(),
  resuelta_en timestamptz,
  resuelta_por_nombre text
);
create unique index if not exists rem_una_correccion on web.rem_solicitudes_correccion (remision_id) where estado = 'pendiente';
create index if not exists rem_correcciones_fecha on web.rem_solicitudes_correccion (creada_en);

-- ---------- 3. Ayudas internas ----------
-- El carro que lleva ahora: así ve los trabajos que el jefe le dejó al carro
create or replace function web.rem_mi_placa() returns text
language sql stable security definer set search_path = '' as $$
  select placa from web.rem_salidas where conductor = auth.uid() and estado = 'abierta' order by conflicto, salio_en desc limit 1;
$$;

-- ¿Ya está en una factura? El 79 la cambia para mirar en la tabla de facturación.
do $$ begin
  if to_regclass('web.rem_facturacion') is null then
    execute $f$ create or replace function web.rem_facturada(p_id uuid) returns boolean language sql stable security definer set search_path = '' as
      $x$ select exists (select 1 from web.rem_remisiones where id = p_id and estado_facturacion = 'facturada') $x$ $f$;
  end if;
end $$;

-- Qué puede subir cada quien. Las rutas van con el UUID del registro: nadie puede adivinar ni pisar otra.
create or replace function web.rem_puede_subir(p text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare u constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
  if not web.rem_puede() then return false; end if;
  if p ~ ('^entregas/' || u || '/(firma|foto)[.]jpg$') then
    return exists (select 1 from web.rem_remisiones where id = split_part(p, '/', 2)::uuid and (conductor = auth.uid() or web.es_jefe('remisiones')));
  end if;
  if p ~ ('^fallas/' || u || '/foto[.]jpg$') then
    return not exists (select 1 from web.rem_preoperacionales where id = split_part(p, '/', 2)::uuid and conductor <> auth.uid());
  end if;
  if p ~ ('^documentos/' || u || '[.](jpg|pdf)$') then return web.es_jefe('remisiones'); end if;
  if p ~ ('^gastos/' || u || '[.](jpg|pdf)$') then return web.es_admin(); end if;
  return false;
end;
$$;

create or replace function web.rem_puede_ver_archivo(p text, p_dueno text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p like 'gastos/%' then web.es_admin()
    when p like 'documentos/%' then web.es_jefe('remisiones')
    else web.rem_puede() and (p_dueno = auth.uid()::text or web.es_jefe('remisiones')) end;
$$;

drop policy if exists rem_evidencias_subir on storage.objects;
create policy rem_evidencias_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'rem-evidencias' and web.rem_puede_subir(name));
drop policy if exists rem_evidencias_ver on storage.objects;
create policy rem_evidencias_ver on storage.objects for select to authenticated
  using (bucket_id = 'rem-evidencias' and web.rem_puede_ver_archivo(name, owner_id));
-- Sin política para cambiar ni borrar: una evidencia no se reemplaza.

create or replace function web.rem_archivo(p text) returns text
language sql stable security definer set search_path = '' as $$
  select name from storage.objects where bucket_id = 'rem-evidencias' and name = p;
$$;

-- ---------- 4. Quién lee qué ----------
alter table web.rem_asignaciones enable row level security;
alter table web.rem_preoperacionales enable row level security;
alter table web.rem_solicitudes_correccion enable row level security;
revoke all on web.rem_asignaciones, web.rem_preoperacionales, web.rem_solicitudes_correccion from public, anon, authenticated;
grant select on web.rem_asignaciones, web.rem_preoperacionales, web.rem_solicitudes_correccion to authenticated;

drop policy if exists rem_asignaciones_leer on web.rem_asignaciones;
create policy rem_asignaciones_leer on web.rem_asignaciones for select to authenticated
  using (web.es_jefe('remisiones') or (web.rem_puede() and (conductor = auth.uid() or (conductor is null and placa = web.rem_mi_placa()))));
drop policy if exists rem_preoperacionales_leer on web.rem_preoperacionales;
create policy rem_preoperacionales_leer on web.rem_preoperacionales for select to authenticated
  using (web.rem_puede() and (conductor = auth.uid() or web.es_jefe('remisiones')));
drop policy if exists rem_correcciones_leer on web.rem_solicitudes_correccion;
create policy rem_correcciones_leer on web.rem_solicitudes_correccion for select to authenticated
  using (web.rem_puede() and (conductor = auth.uid() or web.es_jefe('remisiones')));

-- El conductor deja de leer los clientes directo: ahí está el teléfono
drop policy if exists rem_clientes_leer on web.rem_clientes;
create policy rem_clientes_leer on web.rem_clientes for select to authenticated using (web.es_jefe('remisiones'));

create or replace function web.rem_clientes_lista() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(case when web.es_jefe('remisiones') then to_jsonb(c) else to_jsonb(c) - 'telefono' end order by c.nombre, c.id), '[]') from web.rem_clientes c);
end;
$$;

-- Los teléfonos que quedaron copiados en remisiones viejas pasan a la auditoría (solo la lee un jefe). El del cliente sigue en el cliente.
do $$ declare v jsonb; begin
  select jsonb_object_agg(coalesce(numero::text, id::text), telefono) into v from web.rem_remisiones where telefono <> '';
  if v is not null then
    perform web.rem_anotar('teléfonos fuera de las remisiones', null, 'Para que el conductor no los vea', v, null);
    update web.rem_remisiones set telefono = '' where telefono <> '';
  end if;
end $$;

-- Igual que en el 18, pero al conductor no se le devuelve el teléfono que ya estaba
create or replace function web.rem_cliente_nuevo(p_nombre text, p_direccion text, p_ciudad text, p_telefono text)
returns web.rem_clientes
language plpgsql security definer set search_path = '' as $$
declare c web.rem_clientes; v_nombre text := left(trim(coalesce(p_nombre, '')), 80);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  insert into web.rem_clientes as x (nombre, direccion, ciudad, telefono)
  values (v_nombre, left(trim(coalesce(p_direccion, '')), 120), left(trim(coalesce(p_ciudad, '')), 60), left(trim(coalesce(p_telefono, '')), 40))
  on conflict ((lower(nombre))) do update set
    direccion = case when x.direccion = '' then excluded.direccion else x.direccion end,
    ciudad    = case when x.ciudad = ''    then excluded.ciudad    else x.ciudad end,
    telefono  = case when x.telefono = ''  then excluded.telefono  else x.telefono end
  returning * into c;
  if not web.es_jefe('remisiones') then c.telefono := ''; end if;
  return c;
end;
$$;

-- ---------- 5. Trabajos asignados ----------
-- p: { cliente, direccion, ciudad, servicio, unidad, cantidad, placa, conductor, prioridad, nota, fecha, mostrar_telefono }
create or replace function web.rem_guardar_asignacion(p_id uuid, p jsonb) returns web.rem_asignaciones
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones; antes jsonb; v_cli text := left(trim(coalesce(p ->> 'cliente', '')), 80); v_id uuid; v_con uuid := nullif(p ->> 'conductor', '')::uuid; v_nom text := '';
  v_placa text := nullif(p ->> 'placa', ''); v_ver boolean := coalesce((p ->> 'mostrar_telefono')::boolean, false);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_cli) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  if length(trim(coalesce(p ->> 'servicio', ''))) < 2 then raise exception 'FALTA_SERVICIO'; end if;
  if nullif(p ->> 'cantidad', '') is not null and ((p ->> 'cantidad') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' or (p ->> 'cantidad')::numeric <= 0) then raise exception 'FALTA_CANTIDAD'; end if;
  if v_con is null and v_placa is null then raise exception 'FALTA_QUIEN'; end if;
  if v_con is not null then
    select nombre into v_nom from web.perfiles where id = v_con and activo and (rol = 'admin' or 'remisiones' = any(apps));
    if v_nom is null then raise exception 'FALTA_QUIEN'; end if;
  end if;
  if v_placa is not null and not exists (select 1 from web.rem_vehiculos where placa = v_placa and activo) then raise exception 'SIN_VEHICULO'; end if;
  select * into a from web.rem_asignaciones where id = p_id for update;
  if found and a.estado not in ('pendiente', 'en_curso') then raise exception 'TRABAJO_CERRADO'; end if;
  antes := case when a.id is not null then to_jsonb(a) end;
  v_id := web.rem_cliente_de(v_cli);
  insert into web.rem_asignaciones as x (id, cliente, cliente_id, direccion, ciudad, servicio, unidad, cantidad, placa, conductor, conductor_nombre, prioridad, nota, fecha, mostrar_telefono, telefono, creada_por_nombre)
  values (p_id, v_cli, v_id, left(trim(coalesce(p ->> 'direccion', '')), 120), left(trim(coalesce(p ->> 'ciudad', '')), 60), left(trim(p ->> 'servicio'), 80), left(trim(coalesce(p ->> 'unidad', '')), 12),
    nullif(p ->> 'cantidad', '')::numeric, v_placa, v_con, v_nom, case when p ->> 'prioridad' = 'alta' then 'alta' else 'normal' end, left(trim(coalesce(p ->> 'nota', '')), 300),
    coalesce(nullif(p ->> 'fecha', '')::date, (now() at time zone 'America/Bogota')::date), v_ver, case when v_ver then coalesce((select telefono from web.rem_clientes where id = v_id), '') else '' end, web.rem_yo())
  on conflict (id) do update set cliente = excluded.cliente, cliente_id = excluded.cliente_id, direccion = excluded.direccion, ciudad = excluded.ciudad, servicio = excluded.servicio, unidad = excluded.unidad,
    cantidad = excluded.cantidad, placa = excluded.placa, conductor = excluded.conductor, conductor_nombre = excluded.conductor_nombre, prioridad = excluded.prioridad, nota = excluded.nota, fecha = excluded.fecha,
    mostrar_telefono = excluded.mostrar_telefono, telefono = excluded.telefono,
    -- Si cambia de conductor o de carro, el nuevo lo empieza de cero
    estado = case when x.conductor is distinct from excluded.conductor or x.placa is distinct from excluded.placa then 'pendiente' else x.estado end
  returning * into a;
  if antes is distinct from to_jsonb(a) then perform web.rem_anotar(case when antes is null then 'asignar trabajo' else 'cambiar trabajo' end, a.cliente, null, antes, to_jsonb(a)); end if;
  return a;
end;
$$;

create or replace function web.rem_cancelar_asignacion(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into a from web.rem_asignaciones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if a.estado = 'cancelada' then return; end if;
  if a.estado = 'entregada' then raise exception 'TRABAJO_CERRADO'; end if;
  update web.rem_asignaciones set estado = 'cancelada', motivo = v_motivo, terminada_en = now() where id = p_id;
  perform web.rem_anotar('cancelar trabajo', a.cliente, v_motivo, to_jsonb(a), null);
end;
$$;

-- El conductor lo empieza (sin remisión) o lo entrega (con la remisión que ya hizo)
create or replace function web.rem_trabajo(p_id uuid, p_remision uuid default null) returns web.rem_asignaciones
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones; r web.rem_remisiones;
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into a from web.rem_asignaciones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if p_remision is null then
    if not (a.conductor is not distinct from auth.uid() or (a.conductor is null and a.placa = web.rem_mi_placa())) then raise exception 'NO_EXISTE'; end if;
    if a.estado = 'pendiente' then update web.rem_asignaciones set estado = 'en_curso', empezada_en = now() where id = p_id returning * into a; end if;
    return a;
  end if;
  select * into r from web.rem_remisiones where id = p_remision and conductor = auth.uid() and estado = 'vigente';
  if not found or not (a.conductor is not distinct from auth.uid() or (a.conductor is null and a.placa = r.placa)) then raise exception 'NO_EXISTE'; end if;
  if a.estado = 'entregada' then return a; end if;
  -- Aunque el jefe lo hubiera cancelado: si se entregó, se entregó
  if a.estado = 'cancelada' then perform web.rem_anotar('trabajo cancelado que sí se entregó', r.numero::text, a.motivo, to_jsonb(a), null); end if;
  update web.rem_asignaciones set estado = 'entregada', remision_id = p_remision, terminada_en = r.entregado_en where id = p_id returning * into a;
  return a;
end;
$$;

-- ---------- 6. Revisión del carro antes de salir ----------
create or replace function web.rem_preoperacional(p_id uuid, p_placa text, p_todo_bien boolean, p_fallas text[] default '{}', p_nota text default null, p_grave boolean default false,
  p_salida uuid default null, p_hora timestamptz default null) returns web.rem_preoperacionales
language plpgsql security definer set search_path = '' as $$
declare x web.rem_preoperacionales; v_fallas text[];
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.rem_preoperacionales where id = p_id;
  if found then if x.conductor = auth.uid() then return x; end if; raise exception 'REPETIDO'; end if;
  if not exists (select 1 from web.rem_vehiculos where placa = p_placa) then raise exception 'SIN_VEHICULO'; end if;
  select coalesce(array_agg(left(trim(f), 40)), '{}') into v_fallas from (select f from unnest(coalesce(p_fallas, '{}')) f where length(trim(f)) > 1 limit 8) t;
  if not coalesce(p_todo_bien, false) and cardinality(v_fallas) = 0 then raise exception 'FALTA_FALLA'; end if;
  insert into web.rem_preoperacionales (id, salida_id, placa, conductor, conductor_nombre, hecho_en, todo_bien, fallas, nota, foto_url, grave)
  values (p_id, p_salida, p_placa, auth.uid(), web.rem_yo(), web.rem_hora(p_hora), p_todo_bien, case when p_todo_bien then '{}' else v_fallas end, left(trim(coalesce(p_nota, '')), 300),
    web.rem_archivo('fallas/' || p_id || '/foto.jpg'), coalesce(p_grave, false) and not p_todo_bien) returning * into x;
  if not x.todo_bien then perform web.rem_anotar('reportar falla', p_placa, array_to_string(v_fallas, ', '), null, to_jsonb(x)); end if;
  return x;
end;
$$;

-- Con p_taller el carro pasa a mantenimiento en el mismo toque
create or replace function web.rem_atender_falla(p_id uuid, p_taller boolean default false, p_nota text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare x web.rem_preoperacionales; v_nota text := left(trim(coalesce(p_nota, '')), 200);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.rem_preoperacionales where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if x.atendida_en is null then
    update web.rem_preoperacionales set atendida_en = now(), atendida_por_nombre = web.rem_yo(), atendida_nota = v_nota where id = p_id;
    perform web.rem_anotar('atender falla', x.placa, nullif(v_nota, ''), to_jsonb(x), null);
  end if;
  if p_taller then perform web.rem_taller(x.placa, true, left(concat_ws('. ', array_to_string(x.fallas, ', '), nullif(x.nota, '')), 200)); end if;
end;
$$;

-- ---------- 7. Comprobante de entrega ----------
-- Llega después de la remisión. Lo que ya estaba no se reemplaza. Un dato malo de ubicación se ignora: nunca frena la entrega.
create or replace function web.rem_evidencia(p_id uuid, p_recibe text default null, p_cedula text default null, p_lat numeric default null, p_lng numeric default null,
  p_precision numeric default null, p_ubicacion_en timestamptz default null) returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; v_gps boolean := coalesce(p_lat between -90 and 90 and p_lng between -180 and 180, false);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into r from web.rem_remisiones where id = p_id and (conductor = auth.uid() or web.es_jefe('remisiones')) for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  update web.rem_remisiones set
    recibe_nombre = coalesce(nullif(recibe_nombre, ''), left(trim(coalesce(p_recibe, '')), 80)),
    recibe_cedula = coalesce(nullif(recibe_cedula, ''), left(regexp_replace(coalesce(p_cedula, ''), '[^0-9A-Za-z-]', '', 'g'), 20)),
    firma_url = coalesce(firma_url, web.rem_archivo('entregas/' || p_id || '/firma.jpg')),
    foto_entrega_url = coalesce(foto_entrega_url, web.rem_archivo('entregas/' || p_id || '/foto.jpg')),
    ubicacion_precision = case when lat is null and v_gps then least(greatest(round(coalesce(p_precision, 0)), 0), 1000000)::int else ubicacion_precision end,
    ubicacion_en = case when lat is null and v_gps then web.rem_hora(p_ubicacion_en) else ubicacion_en end,
    lng = case when lat is null and v_gps then p_lng else lng end,
    lat = case when lat is null and v_gps then p_lat else lat end
    where id = p_id returning * into r;
  return r;
end;
$$;

create or replace function web.rem_pod_cliente(p_id uuid, p_firma text, p_foto text, p_gps text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if exists (select 1 from unnest(array[p_firma, p_foto, p_gps]) x where x not in ('no', 'opcional', 'obligatorio')) then raise exception 'AJUSTE_NO_VALIDO'; end if;
  update web.rem_clientes set pod_firma = p_firma, pod_foto = p_foto, pod_gps = p_gps where id = p_id; -- la auditoría la pone el disparador del 72
  if not found then raise exception 'NO_EXISTE'; end if;
end;
$$;

-- ---------- 8. Correcciones ----------
create or replace function web.rem_pedir_correccion(p_id uuid, p_remision uuid, p_que text, p_nota text) returns web.rem_solicitudes_correccion
language plpgsql security definer set search_path = '' as $$
declare c web.rem_solicitudes_correccion; r web.rem_remisiones; v_nota text := left(trim(coalesce(p_nota, '')), 300);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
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

create or replace function web.rem_resolver_correccion(p_id uuid, p_aprobar boolean, p_respuesta text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c web.rem_solicitudes_correccion; v_resp text := left(trim(coalesce(p_respuesta, '')), 300);
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if not p_aprobar and length(v_resp) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.rem_solicitudes_correccion set estado = case when p_aprobar then 'aprobada' else 'rechazada' end, respuesta = v_resp, resuelta_en = now(), resuelta_por_nombre = web.rem_yo()
    where id = p_id and estado = 'pendiente' returning * into c;
  if found then perform web.rem_anotar(case when p_aprobar then 'aprobar corrección' else 'rechazar corrección' end, c.numero::text, nullif(v_resp, ''), null, to_jsonb(c));
  elsif not exists (select 1 from web.rem_solicitudes_correccion where id = p_id) then raise exception 'NO_EXISTE'; end if;
end;
$$;

-- El jefe corrige los datos. No toca número, hora, conductor ni vehículo. Si había una solicitud, queda aprobada.
create or replace function web.rem_corregir_remision(p_id uuid, p_cliente text, p_direccion text, p_ciudad text, p_items jsonb, p_observaciones text, p_motivo text) returns web.rem_remisiones
language plpgsql security definer set search_path = '' as $$
declare r web.rem_remisiones; antes jsonb; v_cli text := left(trim(coalesce(p_cliente, '')), 80); v_motivo text := left(trim(coalesce(p_motivo, '')), 200); v_id uuid;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if length(v_cli) < 2 then raise exception 'FALTA_CLIENTE'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into r from web.rem_remisiones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if r.estado = 'anulada' then raise exception 'ESTA_ANULADA'; end if;
  if web.rem_facturada(p_id) then raise exception 'YA_FACTURADA'; end if;
  v_id := web.rem_cliente_de(v_cli);
  if v_id is null then raise exception 'CLIENTE_NO_ESTA'; end if;
  antes := to_jsonb(r);
  update web.rem_remisiones set cliente = v_cli, cliente_id = v_id, direccion = left(trim(coalesce(p_direccion, '')), 120), ciudad = left(trim(coalesce(p_ciudad, '')), 60),
    items = web.rem_items(p_items), observaciones = left(trim(coalesce(p_observaciones, '')), 300) where id = p_id returning * into r;
  if antes is distinct from to_jsonb(r) then perform web.rem_anotar('corregir remisión', r.numero::text, v_motivo, antes, to_jsonb(r)); end if;
  perform web.rem_resolver_correccion(c.id, true, v_motivo) from web.rem_solicitudes_correccion c where c.remision_id = p_id and c.estado = 'pendiente';
  return r;
end;
$$;

-- Al anular una remisión: el trabajo vuelve a quedar pendiente y la solicitud de corrección queda resuelta
create or replace function web.rem_al_anular() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update web.rem_asignaciones set estado = 'pendiente', remision_id = null, terminada_en = null where remision_id = new.id;
  update web.rem_solicitudes_correccion set estado = 'aprobada', respuesta = 'Se anuló: ' || left(new.motivo, 250), resuelta_en = now(), resuelta_por_nombre = web.rem_yo()
    where remision_id = new.id and estado = 'pendiente';
  return new;
end;
$$;
drop trigger if exists rem_remisiones_al_anular on web.rem_remisiones;
create trigger rem_remisiones_al_anular after update of estado on web.rem_remisiones for each row
  when (old.estado = 'vigente' and new.estado = 'anulada') execute function web.rem_al_anular();

-- ---------- 9. En vivo: lo de esta migración ----------
create or replace function web.rem_vivo_operacion() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hoy timestamptz := date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'fallas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.grave desc, x.hecho_en desc), '[]') from web.rem_preoperacionales x where not x.todo_bien and x.atendida_en is null),
    'correcciones', (select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('remision', to_jsonb(r)) order by c.creada_en), '[]')
      from web.rem_solicitudes_correccion c join web.rem_remisiones r on r.id = c.remision_id where c.estado = 'pendiente'),
    'asignaciones', (select coalesce(jsonb_agg(to_jsonb(a) order by a.fecha, a.prioridad, a.creada_en), '[]') from web.rem_asignaciones a
      where a.estado in ('pendiente', 'en_curso') or a.terminada_en >= v_hoy),
    'conductores', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre) order by p.nombre), '[]') from web.perfiles p
      where p.activo and (p.rol = 'admin' or 'remisiones' = any(p.apps))));
end;
$$;

-- ---------- 10. Quién puede llamar cada función ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_mi_placa', 'rem_facturada', 'rem_puede_subir', 'rem_puede_ver_archivo', 'rem_archivo', 'rem_clientes_lista', 'rem_cliente_nuevo', 'rem_guardar_asignacion',
      'rem_cancelar_asignacion', 'rem_trabajo', 'rem_preoperacional', 'rem_atender_falla', 'rem_evidencia', 'rem_pod_cliente', 'rem_pedir_correccion', 'rem_resolver_correccion', 'rem_corregir_remision',
      'rem_al_anular', 'rem_vivo_operacion') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    -- rem_mi_placa y las dos de archivos las necesitan las políticas; no dicen nada que el usuario no sepa
    if f.proname not in ('rem_facturada', 'rem_archivo', 'rem_al_anular') then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'nadie escribe directo en las tablas', not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'web' and c.relkind = 'r' and c.relname like 'rem\_%' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT')
    or has_table_privilege('authenticated', c.oid, 'UPDATE') or has_table_privilege('authenticated', c.oid, 'DELETE') or has_table_privilege('anon', c.oid, 'SELECT')))
union all select 'la carpeta de fotos es privada', exists (select 1 from storage.buckets where id = 'rem-evidencias' and not public)
union all select 'el teléfono del cliente solo lo lee un jefe', (select count(*) = 1 from pg_policies where schemaname = 'web' and tablename = 'rem_clientes' and qual like '%es_jefe%')
  and not exists (select 1 from web.rem_remisiones where telefono <> '');
