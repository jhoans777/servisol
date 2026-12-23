-- ============================================================
-- Servisol Group · 82 · Remisiones: avisos al celular del jefe
-- Ejecutar DESPUÉS del 80 y del 81, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
-- Después hay que volver a poner la función "avisos" (supabase/functions/avisos/index.ts): ver LEEME.md.
--
--   * Avisa: una falla o un problema en ruta, una entrega urgente ya hecha y un carro con mucho tiempo sin entregar.
--   * El aviso solo dice la placa y qué pasó: sin clientes, conductores ni plata, porque se ve con la pantalla bloqueada.
--   * Sale en el momento. Si falla, el reloj lo intenta otra vez cada 10 minutos, hasta 3 veces y máximo 2 horas.
--   * Un aviso que falla nunca frena lo que hizo el conductor.
--   * Solo gerente de Remisiones y administrador, cada uno en el celular donde lo encendió. Usa las mismas llaves del 80.
-- ============================================================
do $$ begin
  if to_regprocedure('web.parq_avisos_llaves(text,jsonb)') is null then raise exception 'Primero ejecute 80-parqueadero-avisos.sql'; end if;
  if to_regprocedure('web.rem_entregas_carros()') is null then raise exception 'Primero ejecute 81-remisiones-facil.sql'; end if;
end $$;

create table if not exists web.rem_avisos_celulares (
  id        uuid primary key default gen_random_uuid(),
  persona   uuid not null references web.perfiles (id) on delete cascade,
  endpoint  text not null unique,
  p256dh    text not null,
  auth      text not null,
  creado_en timestamptz not null default now()
);
create index if not exists rem_avisos_celulares_persona on web.rem_avisos_celulares (persona);

-- clave: lo mismo no se avisa dos veces
create table if not exists web.rem_avisos_cola (
  id        bigint generated always as identity primary key,
  clave     text not null unique,
  titulo    text not null check (length(titulo) <= 80),
  texto     text not null check (length(texto) <= 200),
  creado_en timestamptz not null default now(),
  tomado_en timestamptz,
  intentos  int not null default 0,
  listo_en  timestamptz
);
create index if not exists rem_avisos_cola_pendientes on web.rem_avisos_cola (creado_en) where listo_en is null;
alter table web.rem_avisos_celulares enable row level security;
alter table web.rem_avisos_cola enable row level security;
revoke all on web.rem_avisos_celulares, web.rem_avisos_cola from public, anon, authenticated;

create or replace function web.rem_avisos_jefes() returns setof web.rem_avisos_celulares
language sql stable security definer set search_path = '' as $$
  select c.* from web.rem_avisos_celulares c join web.perfiles p on p.id = c.persona where p.activo and (p.rol = 'admin' or (p.rol = 'gerente' and 'remisiones' = any (p.apps)));
$$;

create or replace function web.rem_avisos_faltan() returns setof web.rem_avisos_cola
language sql stable security definer set search_path = '' as $$
  select * from web.rem_avisos_cola where listo_en is null and intentos < 3 and creado_en > now() - interval '2 hours' and (tomado_en is null or tomado_en < now() - interval '5 minutes');
$$;

-- ---------- Llamar a la función "avisos" ----------
create or replace function web.rem_avisos_llamar() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from web.rem_avisos_faltan()) or not exists (select 1 from web.rem_avisos_jefes()) then return; end if;
  perform net.http_post(url := 'https://rzgrzjzkhzyhqsweiofa.supabase.co/functions/v1/avisos', body := '{"accion":"remisiones"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-avisos-clave', (select clave from web.parq_avisos_config where id = 1)), timeout_milliseconds := 30000);
end;
$$;

create or replace function web.rem_avisar(p_clave text, p_titulo text, p_texto text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into web.rem_avisos_cola (clave, titulo, texto) values (p_clave, left(p_titulo, 80), left(p_texto, 200)) on conflict (clave) do nothing;
  if found then perform web.rem_avisos_llamar(); end if;
exception when others then raise warning 'Aviso de Remisiones: %', sqlerrm; -- el trabajo del conductor va primero
end;
$$;

-- ---------- Qué se avisa ----------
create or replace function web.rem_al_avisar_falla() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- "Otro" lo escribe el conductor y puede traer nombres: aquí solo va lo marcado
  perform web.rem_avisar('falla:' || new.id, new.placa || case when new.en_ruta and new.grave then ': no puede seguir' when new.en_ruta then ': problema en ruta' when new.grave then ': falla grave' else ': falla' end,
    array_to_string(new.fallas, ', ') || '. Toque para ver.');
  return new;
end;
$$;
drop trigger if exists rem_preoperacionales_avisar on web.rem_preoperacionales;
create trigger rem_preoperacionales_avisar after insert on web.rem_preoperacionales for each row when (not new.todo_bien) execute function web.rem_al_avisar_falla();

create or replace function web.rem_al_avisar_entrega() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform web.rem_avisar('urgente:' || new.id || ':' || new.remision_id, 'Entrega urgente hecha', coalesce((select placa from web.rem_remisiones where id = new.remision_id), 'Un carro') || ' ya entregó. Toque para ver.');
  return new;
end;
$$;
drop trigger if exists rem_asignaciones_avisar on web.rem_asignaciones;
create trigger rem_asignaciones_avisar after update of estado on web.rem_asignaciones for each row
  when (old.estado <> 'entregada' and new.estado = 'entregada' and new.prioridad = 'alta') execute function web.rem_al_avisar_entrega();

-- El reloj: carros demorados (de 5 a. m. a 10 p. m.) y lo que no salió antes
create or replace function web.rem_avisos_reloj() returns void
language plpgsql security definer set search_path = '' as $$
declare s record; v_h int; v_hora int := extract(hour from now() at time zone 'America/Bogota');
begin
  select coalesce((ajustes ->> 'horas_sin_entrega')::int, 4) into v_h from web.rem_config;
  if v_hora between 5 and 21 then
    for s in select x.id, x.placa, greatest(x.salio_en, coalesce((select max(entregado_en) from web.rem_remisiones r where r.salida_id = x.id and r.estado = 'vigente'), x.salio_en)) ult
      from web.rem_salidas x where x.estado = 'abierta' loop
      if s.ult < now() - make_interval(hours => coalesce(v_h, 4)) then
        perform web.rem_avisar('demora:' || s.id || ':' || extract(epoch from s.ult)::bigint, s.placa || ': mucho tiempo sin entregar', 'Lleva más de ' || coalesce(v_h, 4) || ' horas. Toque para ver.');
      end if;
    end loop;
  end if;
  delete from web.rem_avisos_cola where creado_en < now() - interval '30 days';
  perform web.rem_avisos_llamar();
end;
$$;
select cron.schedule('servisol-avisos-remisiones', '*/10 * * * *', 'select web.rem_avisos_reloj()');

-- ---------- Para la página ----------
create or replace function web.rem_avisos_estado(p_endpoint text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object('mio', exists (select 1 from web.rem_avisos_celulares where endpoint = p_endpoint and persona = auth.uid()));
end;
$$;

create or replace function web.rem_avisos_encender(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  if p_endpoint is null or length(p_endpoint) > 1000
    or p_endpoint !~ '^https://(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^\s]+$'
    or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{16,40}$' then raise exception 'CELULAR_NO_VALIDO'; end if;
  insert into web.rem_avisos_celulares (persona, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set persona = excluded.persona, p256dh = excluded.p256dh, auth = excluded.auth;
  delete from web.rem_avisos_celulares where persona = auth.uid() and id not in -- máximo 10 por persona
    (select id from web.rem_avisos_celulares where persona = auth.uid() order by (endpoint = p_endpoint) desc, creado_en desc limit 10);
end;
$$;

create or replace function web.rem_avisos_apagar(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.rem_puede() then raise exception 'SIN_PERMISO'; end if;
  delete from web.rem_avisos_celulares where endpoint = p_endpoint;
end;
$$;

-- ---------- Para la función "avisos" (solo el servidor) ----------
-- Aparta lo pendiente: si la llaman dos veces a la vez, la segunda no repite
create or replace function web.rem_avisos_tomar() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; c jsonb;
begin
  with t as (update web.rem_avisos_cola q set tomado_en = now(), intentos = intentos + 1 where q.id in (select id from web.rem_avisos_faltan())
    and q.listo_en is null and (q.tomado_en is null or q.tomado_en < now() - interval '5 minutes') returning q.id, q.titulo, q.texto)
  select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]') into v from t;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]') into c from web.rem_avisos_jefes();
  return jsonb_build_object('avisos', v, 'celulares', c);
end;
$$;

-- p_listos: los que le llegaron al menos a un celular. Los demás se intentan otra vez
create or replace function web.rem_avisos_resultado(p_listos bigint[], p_muertos uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update web.rem_avisos_cola set listo_en = now() where id = any (coalesce(p_listos, '{}'));
  delete from web.rem_avisos_celulares where id = any (coalesce(p_muertos, '{}'));
end;
$$;

create or replace function web.rem_avisos_celular(p_persona uuid, p_endpoint text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', id, 'endpoint', endpoint, 'p256dh', p256dh, 'auth', auth) from web.rem_avisos_celulares where persona = p_persona and endpoint = p_endpoint;
$$;

-- ---------- Permisos ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'web' and (p.proname like 'rem\_avisos\_%' or p.proname in ('rem_avisar', 'rem_al_avisar_falla', 'rem_al_avisar_entrega')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname in ('rem_avisos_estado', 'rem_avisos_encender', 'rem_avisos_apagar') then execute format('grant execute on function %s to authenticated', f.firma); end if;
    if f.proname in ('rem_avisos_tomar', 'rem_avisos_resultado', 'rem_avisos_celular') then execute format('grant execute on function %s to service_role', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el reloj de avisos está puesto' as que, exists (select 1 from cron.job where jobname = 'servisol-avisos-remisiones' and active) as bien
union all select 'nadie lee los celulares ni los avisos', not has_table_privilege('authenticated', 'web.rem_avisos_celulares', 'SELECT') and not has_table_privilege('authenticated', 'web.rem_avisos_cola', 'SELECT')
union all select 'lo del servidor no se puede llamar desde la página', not has_function_privilege('authenticated', 'web.rem_avisos_tomar()', 'EXECUTE') and not has_function_privilege('authenticated', 'web.rem_avisar(text, text, text)', 'EXECUTE')
union all select 'la función avisos sí puede', has_function_privilege('service_role', 'web.rem_avisos_tomar()', 'EXECUTE') and has_function_privilege('service_role', 'web.rem_avisos_resultado(bigint[], uuid[])', 'EXECUTE')
union all select 'el público no entra', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'web' and p.proname like 'rem\_%' and has_function_privilege('anon', p.oid, 'EXECUTE'));
