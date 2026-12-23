-- ============================================================
-- Servisol Group · 81 · Remisiones: más fácil para el conductor y más completo para el jefe
-- Ejecutar DESPUÉS del 77, 78 y 79, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * El km de salida mal escrito se puede corregir con la salida abierta (el conductor la suya; el jefe, cualquiera).
--     Antes, con un km inflado, nadie podía terminar el día. Queda en la auditoría.
--   * "Tengo un problema": el conductor avisa en plena ruta, con foto y ubicación si el celular la da.
--   * Cada servicio puede tener una cantidad normal: si el conductor pasa de ahí, se le pregunta.
--   * El conductor sabe cuántas entregas esperan a cada carro antes de escogerlo. Solo el número: ni clientes ni direcciones.
--   * El jefe recibe el teléfono de sus conductores, los problemas de las salidas abiertas y las que volvieron con 0 km y sí entregaron.
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_vivo_operacion()') is null then raise exception 'Primero ejecute 78-remisiones-operacion.sql'; end if;
  if to_regclass('web.rem_facturacion') is null then raise exception 'Primero ejecute 79-remisiones-ventas.sql'; end if;
end $$;

-- ---------- 1. Columnas ----------
alter table web.rem_preoperacionales
  add column if not exists en_ruta boolean not null default false, -- lo avisó andando, no antes de salir
  add column if not exists lat numeric(9,6) check (lat between -90 and 90),
  add column if not exists lng numeric(9,6) check (lng between -180 and 180);
create index if not exists rem_preoperacionales_salida on web.rem_preoperacionales (salida_id) where en_ruta;
alter table web.rem_servicios add column if not exists tope_cantidad numeric(9,2) check (tope_cantidad > 0); -- vacío: no se pregunta

-- ---------- 2. Corregir el km de una salida abierta ----------
create or replace function web.rem_corregir_km_salida(p_id uuid, p_km int, p_motivo text) returns web.rem_salidas
language plpgsql security definer set search_path = '' as $$
declare s web.rem_salidas; antes jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_km is null or p_km not between 0 and 9999999 then raise exception 'FALTA_KM'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into s from web.rem_salidas where id = p_id for update;
  if not found or (s.conductor <> auth.uid() and not web.es_jefe('remisiones')) then raise exception 'SIN_SALIDA'; end if;
  if s.estado <> 'abierta' then raise exception 'SALIDA_CERRADA'; end if;
  if s.km_inicial = p_km then return s; end if;
  antes := to_jsonb(s);
  -- El salto se vuelve a calcular solo; si sigue raro, le vuelve a salir al jefe
  update web.rem_salidas set km_inicial = p_km, km_revisado_en = null, km_revisado_por_nombre = null where id = p_id returning * into s;
  perform web.rem_anotar('corregir km de salida', p_id::text, v_motivo, antes, to_jsonb(s));
  return s;
end;
$$;

-- ---------- 3. Un problema en plena ruta ----------
create or replace function web.rem_problema(p_id uuid, p_salida uuid, p_fallas text[], p_nota text default null, p_grave boolean default false, p_hora timestamptz default null,
  p_lat numeric default null, p_lng numeric default null) returns web.rem_preoperacionales
language plpgsql security definer set search_path = '' as $$
declare x web.rem_preoperacionales; s web.rem_salidas; v_fallas text[]; v_gps boolean := coalesce(p_lat between -90 and 90 and p_lng between -180 and 180, false);
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.rem_preoperacionales where id = p_id;
  if found then if x.conductor = auth.uid() then return x; end if; raise exception 'REPETIDO'; end if;
  select * into s from web.rem_salidas where id = p_salida and conductor = auth.uid();
  if not found then raise exception 'SIN_SALIDA'; end if;
  select coalesce(array_agg(left(trim(f), 40)), '{}') into v_fallas from (select f from unnest(coalesce(p_fallas, '{}')) f where length(trim(f)) > 1 limit 8) t;
  if cardinality(v_fallas) = 0 then raise exception 'FALTA_FALLA'; end if;
  insert into web.rem_preoperacionales (id, salida_id, placa, conductor, conductor_nombre, hecho_en, todo_bien, fallas, nota, foto_url, grave, en_ruta, lat, lng)
  values (p_id, s.id, s.placa, auth.uid(), web.rem_yo(), web.rem_hora(p_hora), false, v_fallas, left(trim(coalesce(p_nota, '')), 300),
    web.rem_archivo('fallas/' || p_id || '/foto.jpg'), coalesce(p_grave, false), true, case when v_gps then p_lat end, case when v_gps then p_lng end) returning * into x;
  perform web.rem_anotar('problema en ruta', s.placa, array_to_string(v_fallas, ', '), null, to_jsonb(x));
  return x;
end;
$$;

-- ---------- 4. Cantidad normal de un servicio ----------
create or replace function web.rem_tope_servicio(p_id uuid, p_tope numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_tope is not null and p_tope not between 0.01 and 9999999 then raise exception 'AJUSTE_NO_VALIDO'; end if;
  update web.rem_servicios set tope_cantidad = p_tope where id = p_id; -- la auditoría la pone el disparador del 72
  if not found then raise exception 'NO_EXISTE'; end if;
end;
$$;

-- ---------- 5. Cuántas entregas esperan a cada carro ----------
create or replace function web.rem_entregas_carros() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when web.rem_puede() then coalesce((select jsonb_object_agg(placa, n) from (select placa, count(*) n from web.rem_asignaciones
    where conductor is null and placa is not null and estado in ('pendiente', 'en_curso') and fecha <= (now() at time zone 'America/Bogota')::date group by placa) t), '{}') else '{}' end;
$$;

-- ---------- 6. En vivo ----------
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
    -- Para las alertas de km: lo de los últimos 60 días que nadie ha revisado. entregas: para saber si volvió con 0 km y sí entregó
    'km', (select coalesce(jsonb_agg(to_jsonb(t) order by t.salio_en desc, t.id), '[]') from (
      select s.*, (select count(*) from web.rem_remisiones r where r.salida_id = s.id and r.estado = 'vigente') as entregas from web.rem_salidas s
      where s.estado <> 'anulada' and s.km_revisado_en is null and s.salio_en > now() - interval '60 days') t
      where t.km_salto <> 0 or t.km_final - t.km_inicial > 0 or (t.estado = 'cerrada' and t.entregas > 0)));
end;
$$;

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
    'conductores', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'telefono', coalesce(p.telefono, '')) order by p.nombre), '[]') from web.perfiles p
      where p.activo and (p.rol = 'admin' or 'remisiones' = any(p.apps))));
end;
$$;

-- ---------- 7. Permisos ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and p.proname in ('rem_corregir_km_salida', 'rem_problema', 'rem_tope_servicio', 'rem_entregas_carros', 'rem_vivo', 'rem_vivo_operacion') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    execute format('grant execute on function %s to authenticated', f.firma);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'la página puede usar lo nuevo', (select count(*) = 4 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'web'
  and p.proname in ('rem_corregir_km_salida', 'rem_problema', 'rem_tope_servicio', 'rem_entregas_carros') and has_function_privilege('authenticated', p.oid, 'EXECUTE'))
union all select 'están las columnas nuevas', (select count(*) = 4 from information_schema.columns where table_schema = 'web'
  and (table_name, column_name) in (('rem_preoperacionales', 'en_ruta'), ('rem_preoperacionales', 'lat'), ('rem_preoperacionales', 'lng'), ('rem_servicios', 'tope_cantidad')));
