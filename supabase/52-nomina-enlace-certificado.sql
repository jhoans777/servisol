-- ============================================================
-- Servisol Group · Nómina: enlace para que el trabajador abra su certificado (instalar después del 51).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   El correo o WhatsApp lleva un enlace a comprobante.html con un código al azar, imposible de adivinar.
--   Para verlo hay que escribir además la cédula del trabajador. Vence a los 90 días de enviado (al reenviar, se renueva)
--   y se bloquea a los 10 intentos con cédula equivocada (al reenviar, se desbloquea).
--   No se guarda el PDF: se arma en el navegador con la foto de los valores que quedó al pagar.
-- ============================================================

create table if not exists web.nomina_enlaces (
  token          uuid primary key default gen_random_uuid(),
  liquidacion_id uuid not null unique references web.nomina_liquidaciones (id) on delete cascade,
  vence          timestamptz not null,
  intentos       smallint not null default 0,
  creado_en      timestamptz not null default now()
);
-- Nadie la lee ni la escribe directamente: solo las dos funciones de abajo
alter table web.nomina_enlaces enable row level security;
revoke all on web.nomina_enlaces from public, anon, authenticated;

-- El jefe de Nómina pide el enlace de un pago hecho
create or replace function web.nom_enlace_certificado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_liq uuid; v_token uuid;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select l.id into v_liq from web.nomina_liquidaciones l join web.nomina_quincenas q on q.id = l.quincena_id
  where l.empleado_id = (p->>'empleado_id')::uuid and q.anio = (p->>'anio')::int and q.mes = (p->>'mes')::int
    and q.quincena = (p->>'quincena')::int and l.pagado_en is not null and coalesce(l.snapshot->>'cedula', '') <> '';
  if v_liq is null then raise exception 'NO_EXISTE'; end if;
  insert into web.nomina_enlaces as x (liquidacion_id, vence) values (v_liq, now() + interval '90 days')
  on conflict (liquidacion_id) do update set vence = excluded.vence, intentos = 0
  returning x.token into v_token;
  return v_token;
end $$;

-- El trabajador lo abre sin cuenta: código del enlace + su cédula. Devuelve {error} en vez de fallar, para que el intento quede contado.
create or replace function web.nom_ver_certificado(p_token uuid, p_cedula text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare x web.nomina_enlaces; r jsonb; v_ced text := regexp_replace(coalesce(p_cedula, ''), '[^0-9]', '', 'g');
begin
  select * into x from web.nomina_enlaces where token = p_token for update;
  if x.token is null or x.vence < now() then return jsonb_build_object('error', 'VENCIDO'); end if;
  if x.intentos >= 10 then return jsonb_build_object('error', 'BLOQUEADO'); end if;
  select jsonb_build_object('anio', q.anio, 'mes', q.mes, 'quincena', q.quincena, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago,
      'puestos', e.puestos, 'snapshot', l.snapshot - 'parametros_aplicados')
    into r
    from web.nomina_liquidaciones l join web.nomina_quincenas q on q.id = l.quincena_id join web.nom_empleados e on e.id = l.empleado_id
    where l.id = x.liquidacion_id and l.pagado_en is not null and l.snapshot->>'cedula' = v_ced;
  if r is null then
    update web.nomina_enlaces set intentos = intentos + 1 where token = x.token;
    return jsonb_build_object('error', 'CEDULA');
  end if;
  update web.nomina_enlaces set intentos = 0 where token = x.token and intentos > 0;
  return r;
end $$;

revoke all on function web.nom_enlace_certificado(jsonb), web.nom_ver_certificado(uuid, text) from public, anon, authenticated;
grant execute on function web.nom_enlace_certificado(jsonb) to authenticated;
grant execute on function web.nom_ver_certificado(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Verificación: true, false, false
select
  (select relrowsecurity from pg_catalog.pg_class where oid = 'web.nomina_enlaces'::regclass) as rls_activo_true,
  has_table_privilege('anon', 'web.nomina_enlaces', 'select') as anon_lee_false,
  has_function_privilege('anon', 'web.nom_enlace_certificado(jsonb)', 'execute') as anon_crea_false;
