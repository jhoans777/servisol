-- ============================================================
-- Servisol Group · Nómina, paso 1: ficha de los empleados (esquema "web")
-- Ejecutar DESPUÉS de 06-gerentes.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Solo entran el administrador y el gerente que tenga el puesto "nomina" en Usuarios.
--   Los empleados de la nómina NO necesitan cuenta para entrar a la app: es solo su ficha.
--   Nadie escribe directo en la tabla: todo pasa por las funciones de abajo, que revisan el
--   permiso en cada llamada y anotan quién cambió qué (salarios incluidos).
--   Los datos reales (salarios, cuentas) viven solo en Supabase, nunca en el repositorio.
-- ============================================================

-- ---------- Tablas ----------
create table if not exists web.nom_empleados (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null check (length(nombre) between 3 and 80),
  cedula         text check (cedula is null or cedula ~ '^[0-9]{5,12}$'),
  cargo          text not null default '' check (length(cargo) <= 60),
  telefono       text not null default '' check (telefono ~ '^[0-9]{0,15}$'),
  fecha_ingreso  date,
  periodo        text not null default 'quincenal' check (periodo in ('quincenal', 'mensual')),
  salario        bigint not null default 0 check (salario between 0 and 99999999),   -- básico mensual
  bono           bigint not null default 0 check (bono between 0 and 99999999),      -- bono fijo mensual
  bono_salarial  boolean,                                -- null = falta que el contador diga
  forma_pago     text not null default 'banco' check (forma_pago in ('banco', 'daviplata', 'nequi', 'efectivo')),
  banco          text not null default '' check (length(banco) <= 40),
  tipo_cuenta    text not null default '' check (tipo_cuenta in ('', 'ahorros', 'corriente')),
  cuenta         text not null default '' check (cuenta ~ '^[0-9-]{0,24}$'),
  eps            text not null default '' check (length(eps) <= 60),
  pension        text not null default '' check (length(pension) <= 60),
  caja           text not null default '' check (length(caja) <= 60),
  arl_riesgo     smallint check (arl_riesgo between 1 and 5),
  nota           text not null default '' check (length(nota) <= 300),
  por_confirmar  boolean not null default false,         -- datos sacados de un recibo viejo, etc.
  activo         boolean not null default true,
  retiro         date,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
-- Una cédula no se repite (sí puede faltar mientras se consigue)
create unique index if not exists nom_empleados_cedula on web.nom_empleados (cedula) where cedula is not null;

create table if not exists web.nom_auditoria (
  id           bigint generated always as identity primary key,
  cuando       timestamptz not null default now(),
  quien        uuid,
  quien_nombre text,
  accion       text not null,
  empleado_id  uuid,
  motivo       text,
  antes        jsonb,
  despues      jsonb
);
create index if not exists nom_auditoria_empleado on web.nom_auditoria (empleado_id, cuando desc);

-- ---------- Seguridad por filas: solo lectura y solo jefes de nómina ----------
alter table web.nom_empleados enable row level security;
alter table web.nom_auditoria enable row level security;

drop policy if exists nom_empleados_leer on web.nom_empleados;
create policy nom_empleados_leer on web.nom_empleados for select to authenticated using (web.es_jefe('nomina'));
drop policy if exists nom_auditoria_leer on web.nom_auditoria;
create policy nom_auditoria_leer on web.nom_auditoria for select to authenticated using (web.es_jefe('nomina'));

revoke all on web.nom_empleados, web.nom_auditoria from public, anon, authenticated;
grant select on web.nom_empleados, web.nom_auditoria to authenticated;

-- ---------- Ayudas internas ----------
-- '1.750.905' o 1750905 → 1750905. Vacío → 0. Otra cosa → error.
create or replace function web.nom_valor(t text) returns bigint
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(coalesce(t, ''), '[\s.$]', '', 'g');
begin
  if v = '' then return 0; end if;
  if v !~ '^[0-9]{1,8}$' then raise exception 'VALOR_NO_VALIDO'; end if;
  return v::bigint;
end $$;

create or replace function web.nom_anotar(p_accion text, p_empleado uuid, p_motivo text, p_antes jsonb, p_despues jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into web.nom_auditoria (quien, quien_nombre, accion, empleado_id, motivo, antes, despues)
  values (auth.uid(), (select nombre from web.perfiles where id = auth.uid()), p_accion, p_empleado, p_motivo, p_antes, p_despues);
$$;
revoke all on function web.nom_valor(text), web.nom_anotar(text, uuid, text, jsonb, jsonb) from public, anon, authenticated;

-- ---------- Crear o editar un empleado ----------
-- p: {id?, nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
--     forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar,
--     activo, retiro}
create or replace function web.nom_guardar_empleado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid := nullif(p->>'id', '')::uuid;
  v_antes  jsonb;
  v        web.nom_empleados;
  v_nombre text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced    text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel    text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_cuenta text := regexp_replace(coalesce(p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_pago   text := coalesce(nullif(p->>'forma_pago', ''), 'banco');
  v_tipo   text := coalesce(p->>'tipo_cuenta', '');
  v_per    text := coalesce(nullif(p->>'periodo', ''), 'quincenal');
  v_arl    smallint := nullif(p->>'arl_riesgo', '')::smallint;
  v_activo boolean := coalesce((p->>'activo')::boolean, true);
  v_hoy    date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 3 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if length(v_cuenta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;
  if v_pago not in ('banco', 'daviplata', 'nequi', 'efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_tipo not in ('', 'ahorros', 'corriente') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_per not in ('quincenal', 'mensual') then raise exception 'PERIODO_NO_VALIDO'; end if;
  if v_arl is not null and v_arl not between 1 and 5 then raise exception 'ARL_NO_VALIDA'; end if;

  if v_id is null then
    insert into web.nom_empleados (nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
      forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro)
    values (v_nombre, v_ced, left(trim(coalesce(p->>'cargo', '')), 60), v_tel, nullif(p->>'fecha_ingreso', '')::date, v_per,
      web.nom_valor(p->>'salario'), web.nom_valor(p->>'bono'), (p->>'bono_salarial')::boolean,
      v_pago, left(trim(coalesce(p->>'banco', '')), 40), v_tipo, v_cuenta,
      left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60), left(trim(coalesce(p->>'caja', '')), 60),
      v_arl, left(trim(coalesce(p->>'nota', '')), 300), coalesce((p->>'por_confirmar')::boolean, false),
      v_activo, case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end)
    returning * into v;
  else
    select to_jsonb(e) into v_antes from web.nom_empleados e where e.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.nom_empleados set
      nombre = v_nombre, cedula = v_ced, cargo = left(trim(coalesce(p->>'cargo', '')), 60), telefono = v_tel,
      fecha_ingreso = nullif(p->>'fecha_ingreso', '')::date, periodo = v_per,
      salario = web.nom_valor(p->>'salario'), bono = web.nom_valor(p->>'bono'), bono_salarial = (p->>'bono_salarial')::boolean,
      forma_pago = v_pago, banco = left(trim(coalesce(p->>'banco', '')), 40), tipo_cuenta = v_tipo, cuenta = v_cuenta,
      eps = left(trim(coalesce(p->>'eps', '')), 60), pension = left(trim(coalesce(p->>'pension', '')), 60),
      caja = left(trim(coalesce(p->>'caja', '')), 60), arl_riesgo = v_arl, nota = left(trim(coalesce(p->>'nota', '')), 300),
      por_confirmar = coalesce((p->>'por_confirmar')::boolean, false), activo = v_activo,
      retiro = case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.nom_anotar(case when v_antes is null then 'crear' else 'editar' end, v.id, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;

-- ---------- Borrar (solo para fichas creadas por error; a quien se va se le marca "retirado") ----------
create or replace function web.nom_eliminar_empleado(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_motivo text := trim(coalesce(p_motivo, ''));
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  delete from web.nom_empleados e where e.id = p_id returning to_jsonb(e) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.nom_anotar('eliminar', p_id, v_motivo, v_antes, null);
end $$;

revoke all on function web.nom_guardar_empleado(jsonb), web.nom_eliminar_empleado(uuid, text) from public, anon;
grant execute on function web.nom_guardar_empleado(jsonb), web.nom_eliminar_empleado(uuid, text) to authenticated;
