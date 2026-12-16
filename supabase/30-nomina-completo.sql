-- ============================================================
-- Servisol Group · Nómina — Fase 1 completa (empleados, modalidades,
-- proyectos, seguridad social) + tablas base de la Fase 2 (quincenas,
-- liquidaciones, préstamos).
-- Ejecutar DESPUÉS de 27-nomina-empleados.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
-- ============================================================

-- ---------- Empleados: modalidad de vinculación, zona y medio de pago ----------
alter table web.nom_empleados
  add column if not exists tipo_contrato text not null default 'fijo' check (tipo_contrato in ('fijo', 'diario', 'proyecto')),
  add column if not exists auxilio_transporte boolean not null default false,
  add column if not exists aplica_seguridad_social boolean not null default true,
  add column if not exists bono_fijo_mensual numeric(12,2) not null default 0 check (bono_fijo_mensual >= 0),
  add column if not exists tarifa_diaria numeric(12,2) not null default 0 check (tarifa_diaria >= 0),
  add column if not exists nombre_proyecto text not null default '' check (length(nombre_proyecto) <= 120),
  add column if not exists fecha_inicio date,
  add column if not exists fecha_fin date,
  add column if not exists medio_pago text check (medio_pago in ('Bancolombia', 'Nequi', 'Efectivo')),
  add column if not exists numero_cuenta text check (numero_cuenta ~ '^[0-9-]{0,24}$'),
  add column if not exists zona_trabajo text not null default 'administracion'
    check (zona_trabajo in ('parqueadero', 'llenadero', 'remisiones', 'proyecto', 'administracion'));

alter table web.nom_empleados
  add constraint nom_empleados_proyecto_fechas check (fecha_fin is null or fecha_inicio is null or fecha_fin >= fecha_inicio) not valid;
alter table web.nom_empleados validate constraint nom_empleados_proyecto_fechas;

-- Datos existentes: se traen al nuevo medio de pago y número de cuenta
update web.nom_empleados set
  medio_pago = coalesce(medio_pago, case forma_pago when 'banco' then 'Bancolombia' when 'daviplata' then 'Nequi' when 'nequi' then 'Nequi' else 'Efectivo' end),
  numero_cuenta = coalesce(numero_cuenta, nullif(cuenta, ''))
where medio_pago is null or numero_cuenta is null;

-- ---------- Fase 2: quincenas, liquidaciones y préstamos ----------
create table if not exists web.nomina_quincenas (
  id                 uuid primary key default gen_random_uuid(),
  anio               smallint not null check (anio between 2020 and 2100),
  mes                smallint not null check (mes between 1 and 12),
  quincena           smallint not null check (quincena in (1, 2)),
  smmlv              bigint not null check (smmlv > 0),
  aux_transporte_base bigint not null default 0 check (aux_transporte_base >= 0),
  estado             text not null default 'borrador' check (estado in ('borrador', 'cerrada')),
  creado_por         uuid,
  cerrada_en         timestamptz,
  creado_en          timestamptz not null default now()
);
create unique index if not exists nomina_quincenas_periodo on web.nomina_quincenas (anio, mes, quincena);

create table if not exists web.nomina_liquidaciones (
  id                        uuid primary key default gen_random_uuid(),
  quincena_id               uuid not null references web.nomina_quincenas (id) on delete cascade,
  empleado_id               uuid not null references web.nom_empleados (id) on delete cascade,
  dias_trabajados           numeric(5,2) not null default 0,
  dias_incapacidad          numeric(5,2) not null default 0,
  tipo_incapacidad          text check (tipo_incapacidad in ('comun', 'laboral')),
  horas_recargo_nocturno    numeric(6,2) not null default 0,
  horas_extra_diurna        numeric(6,2) not null default 0,
  horas_extra_nocturna      numeric(6,2) not null default 0,
  horas_dom_diurna          numeric(6,2) not null default 0,
  horas_dom_nocturna        numeric(6,2) not null default 0,
  horas_extra_dom_diurna    numeric(6,2) not null default 0,
  horas_extra_dom_nocturna  numeric(6,2) not null default 0,
  bono_extra                bigint not null default 0,
  anticipo_descuento        bigint not null default 0,
  valor_devengado           bigint not null default 0,
  valor_deducciones         bigint not null default 0,
  neto_pagar                bigint not null default 0,
  es_liquidacion_final      boolean not null default false,
  prima_proporcional        numeric(14,2) not null default 0,
  cesantias_proporcional    numeric(14,2) not null default 0,
  intereses_cesantias       numeric(14,2) not null default 0,
  vacaciones_proporcional   numeric(14,2) not null default 0,
  detalle_json              jsonb not null default '{}'::jsonb,
  creado_en                 timestamptz not null default now(),
  actualizado_en            timestamptz not null default now()
);
create unique index if not exists nomina_liquidaciones_unica on web.nomina_liquidaciones (quincena_id, empleado_id);
create index if not exists nomina_liquidaciones_empleado on web.nomina_liquidaciones (empleado_id);

create table if not exists web.nomina_prestamos (
  id              uuid primary key default gen_random_uuid(),
  empleado_id     uuid not null references web.nom_empleados (id) on delete cascade,
  concepto        text not null default '' check (length(concepto) <= 120),
  monto_total     bigint not null check (monto_total > 0),
  valor_cuota     bigint not null check (valor_cuota > 0),
  cuotas_totales  smallint not null check (cuotas_totales > 0),
  cuotas_pagadas  smallint not null default 0 check (cuotas_pagadas >= 0),
  saldo_pendiente bigint not null default 0,
  activo          boolean not null default true,
  creado_en       timestamptz not null default now()
);
create index if not exists nomina_prestamos_empleado on web.nomina_prestamos (empleado_id);

-- ---------- Seguridad por filas: solo Gerente de Nómina y Administrador ----------
alter table web.nomina_quincenas enable row level security;
alter table web.nomina_liquidaciones enable row level security;
alter table web.nomina_prestamos enable row level security;

drop policy if exists nomina_quincenas_jefe on web.nomina_quincenas;
create policy nomina_quincenas_jefe on web.nomina_quincenas for all to authenticated
  using (web.es_jefe('nomina')) with check (web.es_jefe('nomina'));

drop policy if exists nomina_liquidaciones_jefe on web.nomina_liquidaciones;
create policy nomina_liquidaciones_jefe on web.nomina_liquidaciones for all to authenticated
  using (web.es_jefe('nomina')) with check (web.es_jefe('nomina'));

drop policy if exists nomina_prestamos_jefe on web.nomina_prestamos;
create policy nomina_prestamos_jefe on web.nomina_prestamos for all to authenticated
  using (web.es_jefe('nomina')) with check (web.es_jefe('nomina'));

revoke all on web.nomina_quincenas, web.nomina_liquidaciones, web.nomina_prestamos from public, anon, authenticated;
grant select, insert, update, delete on web.nomina_quincenas, web.nomina_liquidaciones, web.nomina_prestamos to authenticated;

-- ---------- Guardar empleado: ahora con modalidad, zona y seguridad social ----------
-- p: {id?, nombre, cedula, cargo, telefono, fecha_ingreso, zona_trabajo, tipo_contrato,
--     periodo, salario, bono, bono_salarial, auxilio_transporte, aplica_seguridad_social,
--     bono_fijo_mensual, tarifa_diaria, nombre_proyecto, fecha_inicio, fecha_fin,
--     medio_pago, numero_cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro}
create or replace function web.nom_guardar_empleado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id       uuid := nullif(p->>'id', '')::uuid;
  v_antes    jsonb;
  v          web.nom_empleados;
  v_nombre   text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced      text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel      text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_cuenta   text := regexp_replace(coalesce(p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_numcta   text := regexp_replace(coalesce(p->>'numero_cuenta', p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_pago     text := coalesce(nullif(p->>'forma_pago', ''), 'banco');
  v_medio    text := nullif(p->>'medio_pago', '');
  v_tipo     text := coalesce(p->>'tipo_cuenta', '');
  v_per      text := coalesce(nullif(p->>'periodo', ''), 'quincenal');
  v_arl      smallint := nullif(p->>'arl_riesgo', '')::smallint;
  v_activo   boolean := coalesce((p->>'activo')::boolean, true);
  v_contrato text := coalesce(nullif(p->>'tipo_contrato', ''), 'fijo');
  v_zona     text := coalesce(nullif(p->>'zona_trabajo', ''), 'administracion');
  v_fini     date := nullif(p->>'fecha_inicio', '')::date;
  v_ffin     date := nullif(p->>'fecha_fin', '')::date;
  v_hoy      date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 3 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if length(v_cuenta) > 24 or length(v_numcta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;
  if v_pago not in ('banco', 'daviplata', 'nequi', 'efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_tipo not in ('', 'ahorros', 'corriente') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_per not in ('quincenal', 'mensual') then raise exception 'PERIODO_NO_VALIDO'; end if;
  if v_arl is not null and v_arl not between 1 and 5 then raise exception 'ARL_NO_VALIDA'; end if;
  if v_contrato not in ('fijo', 'diario', 'proyecto') then raise exception 'CONTRATO_NO_VALIDO'; end if;
  if v_zona not in ('parqueadero', 'llenadero', 'remisiones', 'proyecto', 'administracion') then raise exception 'ZONA_NO_VALIDA'; end if;
  if v_medio is not null and v_medio not in ('Bancolombia', 'Nequi', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_contrato = 'proyecto' and v_fini is not null and v_ffin is not null and v_ffin < v_fini then raise exception 'FECHAS_NO_VALIDAS'; end if;

  if v_id is null then
    insert into web.nom_empleados (nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
      forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro,
      tipo_contrato, zona_trabajo, auxilio_transporte, aplica_seguridad_social, bono_fijo_mensual, tarifa_diaria,
      nombre_proyecto, fecha_inicio, fecha_fin, medio_pago, numero_cuenta)
    values (v_nombre, v_ced, left(trim(coalesce(p->>'cargo', '')), 60), v_tel, nullif(p->>'fecha_ingreso', '')::date, v_per,
      web.nom_valor(p->>'salario'), web.nom_valor(p->>'bono'), (p->>'bono_salarial')::boolean,
      v_pago, left(trim(coalesce(p->>'banco', '')), 40), v_tipo, v_cuenta,
      left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60), left(trim(coalesce(p->>'caja', '')), 60),
      v_arl, left(trim(coalesce(p->>'nota', '')), 300), coalesce((p->>'por_confirmar')::boolean, false),
      v_activo, case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      v_contrato, v_zona, coalesce((p->>'auxilio_transporte')::boolean, false),
      coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0), coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      left(trim(coalesce(p->>'nombre_proyecto', '')), 120), v_fini, v_ffin, v_medio, v_numcta)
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
      tipo_contrato = v_contrato, zona_trabajo = v_zona,
      auxilio_transporte = coalesce((p->>'auxilio_transporte')::boolean, false),
      aplica_seguridad_social = coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      bono_fijo_mensual = coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0),
      tarifa_diaria = coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      nombre_proyecto = left(trim(coalesce(p->>'nombre_proyecto', '')), 120),
      fecha_inicio = v_fini, fecha_fin = v_ffin, medio_pago = v_medio, numero_cuenta = v_numcta,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.nom_anotar(case when v_antes is null then 'crear' else 'editar' end, v.id, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;
