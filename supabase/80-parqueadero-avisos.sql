-- ============================================================
-- Servisol Group · 80 · Parqueadero: avisos de mensualidades
-- Ejecutar DESPUÉS del 59 y del 67, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
-- Después falta poner la función "avisos" (supabase/functions/avisos/index.ts): ver LEEME.md.
--
--   * Un aviso al día en el celular de los jefes que lo encendieron, desde las 7:00 a. m. (hora de Colombia).
--     Solo trae cantidades: sin placas, nombres ni plata, porque se ve con la pantalla bloqueada.
--   * Llega si hoy vence alguna, si a alguna le faltan 5 días justos, o si a una que debe le toca su aviso
--     de la semana (7, 14, 21… días de vencida). Mientras tenga plazo no cuenta para el aviso semanal.
--   * "Avisado hoy": queda quién le escribió al cliente, para que no le escriban dos veces.
--   * Solo gerente del parqueadero y administrador. Nadie lee las tablas directo; las llaves solo las ve el servidor.
-- ============================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------- Tablas ----------
-- Una sola fila. clave: con ella el reloj de la base se identifica ante la función. vapid_*: las llaves de los avisos; las crea la función la primera vez.
create table if not exists web.parq_avisos_config (
  id            int primary key default 1 check (id = 1),
  clave         text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid_publica text,
  vapid_privada jsonb
);
insert into web.parq_avisos_config (id) values (1) on conflict (id) do nothing;

create table if not exists web.parq_avisos_celulares (
  id         uuid primary key default gen_random_uuid(),
  persona    uuid not null references web.perfiles (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  creado_en  timestamptz not null default now(),
  ultimo_dia date          -- último día que se le envió (o se intentó) el aviso
);
create index if not exists parq_avisos_celulares_persona on web.parq_avisos_celulares (persona);

create table if not exists web.parq_avisos_clientes (
  placa      text not null,
  dia        date not null,
  por        uuid,
  por_nombre text not null default '',
  en         timestamptz not null default now(),
  primary key (placa, dia)
);

alter table web.parq_avisos_config    enable row level security;
alter table web.parq_avisos_celulares enable row level security;
alter table web.parq_avisos_clientes  enable row level security;
revoke all on web.parq_avisos_config, web.parq_avisos_celulares, web.parq_avisos_clientes from public, anon, authenticated;

-- ---------- Lo que se cuenta ----------
create or replace function web.parq_avisos_resumen(p_dia date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('hoy', count(*) filter (where vence = p_dia), 'pronto', count(*) filter (where vence = p_dia + 5),
    'deben', count(*) filter (where vence < p_dia),
    'semana', count(*) filter (where vence < p_dia and (p_dia - vence) % 7 = 0 and (plazo is null or plazo < p_dia)))
  from web.parq_mensuales where vence is not null;
$$;

create or replace function web.parq_avisos_toca(p_dia date) returns boolean
language sql stable security definer set search_path = '' as $$
  select (r->>'hoy')::int + (r->>'pronto')::int + (r->>'semana')::int > 0 from (select web.parq_avisos_resumen(p_dia) r) x;
$$;

-- Los celulares de quienes siguen siendo jefes activos del parqueadero
create or replace function web.parq_avisos_pendientes(p_dia date) returns setof web.parq_avisos_celulares
language sql stable security definer set search_path = '' as $$
  select c.* from web.parq_avisos_celulares c join web.perfiles p on p.id = c.persona
  where p.activo and (p.rol = 'admin' or (p.rol = 'gerente' and 'parqueadero' = any (p.apps))) and c.ultimo_dia is distinct from p_dia;
$$;

-- ---------- Para la página (solo jefes) ----------
create or replace function web.parq_avisos_estado(p_endpoint text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'mio', exists (select 1 from web.parq_avisos_celulares where endpoint = p_endpoint and persona = auth.uid()),
    'avisados', (select coalesce(jsonb_agg(jsonb_build_object('placa', placa, 'por', por_nombre)), '[]'::jsonb) from web.parq_avisos_clientes where dia = web.parq_hoy()));
end;
$$;

-- Solo direcciones de los servicios de avisos de los navegadores (Chrome/Android, iPhone, Firefox y Edge)
create or replace function web.parq_avisos_encender(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_endpoint is null or length(p_endpoint) > 1000
    or p_endpoint !~ '^https://(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^\s]+$'
    or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{16,40}$' then
    raise exception 'CELULAR_NO_VALIDO';
  end if;
  insert into web.parq_avisos_celulares (persona, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set persona = excluded.persona, p256dh = excluded.p256dh, auth = excluded.auth;
  -- Máximo 10 por persona: se van los más viejos
  delete from web.parq_avisos_celulares where persona = auth.uid() and id not in
    (select id from web.parq_avisos_celulares where persona = auth.uid() order by (endpoint = p_endpoint) desc, creado_en desc limit 10);
end;
$$;

-- Apagar: quien tiene el celular en la mano conoce su dirección; nadie más la puede leer
create or replace function web.parq_avisos_apagar(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  delete from web.parq_avisos_celulares where endpoint = p_endpoint;
end;
$$;

create or replace function web.parq_avisos_avisado(p_placa text) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := web.parq_placa(p_placa);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if not exists (select 1 from web.parq_mensuales where placa = v) then raise exception 'YA_NO_ES_MENSUAL'; end if;
  insert into web.parq_avisos_clientes (placa, dia, por, por_nombre) values (v, web.parq_hoy(), auth.uid(), coalesce(web.parq_yo(), ''))
  on conflict (placa, dia) do nothing;
end;
$$;

-- ---------- Para la función "avisos" (solo el servidor) ----------
-- Guarda las llaves la primera vez y siempre devuelve las que quedaron. Cambiarlas apagaría todos los celulares.
create or replace function web.parq_avisos_llaves(p_publica text default null, p_privada jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_publica is not null and p_privada is not null then
    update web.parq_avisos_config set vapid_publica = p_publica, vapid_privada = p_privada where id = 1 and vapid_publica is null;
  end if;
  return (select jsonb_build_object('clave', clave, 'publica', vapid_publica, 'privada', vapid_privada) from web.parq_avisos_config where id = 1);
end;
$$;

-- Aparta los celulares de hoy: si el reloj llama dos veces, el segundo no encuentra nada y nadie recibe el aviso repetido
create or replace function web.parq_avisos_tomar() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_dia date := web.parq_hoy(); v jsonb;
begin
  if not web.parq_avisos_toca(v_dia) then return jsonb_build_object('celulares', '[]'::jsonb); end if;
  with t as (
    update web.parq_avisos_celulares c set ultimo_dia = v_dia
    where c.ultimo_dia is distinct from v_dia and c.id in (select id from web.parq_avisos_pendientes(v_dia)) returning c.id, c.endpoint, c.p256dh, c.auth)
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into v from t;
  return jsonb_build_object('celulares', v, 'resumen', web.parq_avisos_resumen(v_dia));
end;
$$;

-- El celular de prueba: solo si es de quien lo pide
create or replace function web.parq_avisos_celular(p_persona uuid, p_endpoint text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'endpoint', c.endpoint, 'p256dh', c.p256dh, 'auth', c.auth)
  from web.parq_avisos_celulares c where c.persona = p_persona and c.endpoint = p_endpoint;
$$;

-- Cómo salió: los que ya no existen se borran; los que fallaron se intentan otra vez en la próxima vuelta
create or replace function web.parq_avisos_resultado(p_muertos uuid[], p_fallaron uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from web.parq_avisos_celulares where id = any (coalesce(p_muertos, '{}'));
  update web.parq_avisos_celulares set ultimo_dia = null where id = any (coalesce(p_fallaron, '{}'));
end;
$$;

-- ---------- El reloj ----------
create or replace function web.parq_avisos_reloj() returns void
language plpgsql security definer set search_path = '' as $$
declare v_dia date := web.parq_hoy();
begin
  if not web.parq_avisos_toca(v_dia) or not exists (select 1 from web.parq_avisos_pendientes(v_dia)) then return; end if;
  perform net.http_post(
    url := 'https://rzgrzjzkhzyhqsweiofa.supabase.co/functions/v1/avisos',
    body := '{"accion":"diario"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-avisos-clave', (select clave from web.parq_avisos_config where id = 1)),
    timeout_milliseconds := 30000);
end;
$$;

-- 7:00 a. m. en Colombia son las 12:00 UTC. Hasta las 7:50 vuelve a intentar los que fallaron
select cron.schedule('servisol-avisos-parqueadero', '*/10 12 * * *', 'select web.parq_avisos_reloj()');

-- ---------- Permisos ----------
revoke all on function web.parq_avisos_resumen(date), web.parq_avisos_toca(date), web.parq_avisos_pendientes(date), web.parq_avisos_reloj(),
  web.parq_avisos_llaves(text, jsonb), web.parq_avisos_tomar(), web.parq_avisos_celular(uuid, text), web.parq_avisos_resultado(uuid[], uuid[]),
  web.parq_avisos_estado(text), web.parq_avisos_encender(text, text, text), web.parq_avisos_apagar(text), web.parq_avisos_avisado(text)
  from public, anon, authenticated;
grant execute on function web.parq_avisos_estado(text), web.parq_avisos_encender(text, text, text), web.parq_avisos_apagar(text), web.parq_avisos_avisado(text) to authenticated;
grant usage on schema web to service_role;
grant execute on function web.parq_avisos_llaves(text, jsonb), web.parq_avisos_tomar(), web.parq_avisos_celular(uuid, text), web.parq_avisos_resultado(uuid[], uuid[]) to service_role;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en las cinco filas
select 'el reloj de avisos está puesto' as que, exists (select 1 from cron.job where jobname = 'servisol-avisos-parqueadero' and active) as bien
union all select 'nadie lee las llaves ni los celulares', not has_table_privilege('authenticated', 'web.parq_avisos_config', 'SELECT')
  and not has_table_privilege('authenticated', 'web.parq_avisos_celulares', 'SELECT') and not has_table_privilege('anon', 'web.parq_avisos_config', 'SELECT')
union all select 'lo del servidor no se puede llamar desde la página', not has_function_privilege('authenticated', 'web.parq_avisos_llaves(text, jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'web.parq_avisos_tomar()', 'EXECUTE') and not has_function_privilege('authenticated', 'web.parq_avisos_reloj()', 'EXECUTE')
union all select 'la función avisos sí puede', has_function_privilege('service_role', 'web.parq_avisos_tomar()', 'EXECUTE') and has_function_privilege('service_role', 'web.parq_avisos_llaves(text, jsonb)', 'EXECUTE')
union all select 'la página puede encender y apagar', has_function_privilege('authenticated', 'web.parq_avisos_encender(text, text, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'web.parq_avisos_apagar(text)', 'EXECUTE');
