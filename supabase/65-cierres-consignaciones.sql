-- ============================================================
-- Servisol Group · Consignaciones a caja fuerte y cierre de turno con tirilla (esquema "web")
-- Parqueadero y Llenadero. Ejecutar DESPUÉS de 61 (parqueadero) y de 04/55 (llenadero),
-- en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez sin borrar datos.
--
--   Efectivo neto = efectivo cobrado − gastos.
--   La consignación NO se resta del efectivo cobrado: va aparte.
--   Pendiente en mano = efectivo neto − consignado (lo que debe contar al cerrar).
--   Cada consignación tiene su número consecutivo (para graparla con la plata en la caja fuerte).
--   Nunca se borran: el jefe las anula con motivo, mientras el turno siga abierto.
--   Llenadero: efectivo = despachos de contado que no son transferencia.
--   Los abonos de empresas a crédito (llen_pagos_credito) NO entran a la caja del turno.
--   Nadie escribe directo en las tablas: todo pasa por las funciones de abajo.
-- ============================================================

-- ---------- Tablas ----------
create table if not exists web.parq_consignaciones (
  id                uuid primary key,
  turno_id          uuid not null references web.parq_turnos(id),
  numero            bigint generated always as identity unique,
  valor             bigint not null check (valor > 0),
  nota              text not null default '' check (length(nota) <= 200),
  anulado           boolean not null default false,
  motivo_anulacion  text not null default '' check (length(motivo_anulacion) <= 200),
  anulado_por       uuid,
  anulado_en        timestamptz,
  creado_en         timestamptz not null default now(),
  creado_por        uuid not null default auth.uid(),
  creado_por_nombre text not null default ''
);
create index if not exists parq_consignaciones_turno on web.parq_consignaciones (turno_id);

create table if not exists web.llen_consignaciones (
  id                text primary key check (length(id) between 1 and 60),
  turno_id          text not null references web.llen_turnos(id),
  numero            bigint generated always as identity unique,
  valor             bigint not null check (valor > 0),
  nota              text not null default '' check (length(nota) <= 200),
  anulado           boolean not null default false,
  motivo_anulacion  text not null default '' check (length(motivo_anulacion) <= 200),
  anulado_por       uuid,
  anulado_en        timestamptz,
  creado_en         timestamptz not null default now(),
  creado_por        uuid not null default auth.uid(),
  creado_por_nombre text not null default ''
);
create index if not exists llen_consignaciones_turno on web.llen_consignaciones (turno_id);

alter table web.parq_consignaciones enable row level security;
alter table web.llen_consignaciones enable row level security;
-- Sin SELECT directo: todo se lee y se escribe por las funciones
revoke all on web.parq_consignaciones, web.llen_consignaciones from public, anon, authenticated;

-- Foto de la caja al cerrar
alter table web.parq_turnos add column if not exists consignado bigint, add column if not exists pendiente bigint;
alter table web.llen_turnos add column if not exists consignado bigint, add column if not exists pendiente bigint,
  add column if not exists contado bigint, add column if not exists motivo_caja text not null default '';
-- (esperado en parq_turnos ahora es el pendiente en mano: efectivo neto − consignado)

-- ============================================================
-- Parqueadero
-- ============================================================

-- Igual a la del 59, más consignado, pendiente y la lista de consignaciones
create or replace function web.parq_cuentas(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with ab as (
    select monto::bigint cobrado, medio_pago medio from web.parq_abonos where turno_id = p_turno and estado = 'activo'
  ), cobros as (
    select cobrado, medio from web.parq_estadias where turno_id = p_turno and estado = 'cerrada' and not cobro_anulado
    union all
    select valor, medio from web.parq_mensualidades where turno_id = p_turno and not anulado
    union all
    select cobrado, medio from ab
  ), c as (
    select coalesce(sum(cobrado) filter (where medio = 'Efectivo'), 0)::bigint ef,
           coalesce(sum(cobrado) filter (where medio = 'Transferencia'), 0)::bigint tr,
           coalesce(sum(cobrado) filter (where medio = 'Tarjeta'), 0)::bigint tj,
           count(*) filter (where medio = 'Tarjeta') ntj,
           count(*) filter (where medio = 'Efectivo') nef,
           count(*) filter (where medio = 'Transferencia') ntr
    from cobros
  ), g as (
    select coalesce(sum(valor), 0)::bigint total,
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'concepto', concepto, 'valor', valor,
             'creado_en', creado_en, 'nombre', creado_por_nombre) order by creado_en desc), '[]'::jsonb) lista
    from web.parq_gastos where turno_id = p_turno
  ), k as (
    select coalesce(sum(valor) filter (where not anulado), 0)::bigint total,
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'numero', numero, 'valor', valor, 'nota', nota, 'anulado', anulado,
             'motivo', motivo_anulacion, 'creado_en', creado_en, 'nombre', creado_por_nombre) order by numero desc), '[]'::jsonb) lista
    from web.parq_consignaciones where turno_id = p_turno
  )
  select jsonb_build_object('efectivo', c.ef, 'transferencias', c.tr, 'tarjeta', c.tj, 'carros_tj', c.ntj, 'carros_ef', c.nef, 'carros_tr', c.ntr,
    'abonos', (select coalesce(sum(cobrado), 0)::bigint from ab), 'abonos_n', (select count(*) from ab),
    'gastos', g.total, 'debe', c.ef - g.total, 'lista', g.lista,
    'consignado', k.total, 'pendiente', c.ef - g.total - k.total, 'consignaciones', k.lista) from c, g, k;
$$;

-- Consignar a la caja fuerte. Idempotente por p_id (si se repite por mala señal, no se duplica).
create or replace function web.parq_consignar(p_id uuid, p_valor bigint, p_nota text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; k web.parq_consignaciones; c jsonb; v_nota text := left(trim(coalesce(p_nota, '')), 200);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_id is null or p_valor is null or p_valor <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  select * into t from web.parq_turnos where cerrado_en is null for update;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'TURNO_DE_OTRO'; end if;
  select * into k from web.parq_consignaciones where id = p_id;
  if found then
    if k.valor <> p_valor or k.turno_id <> t.id then raise exception 'CONSIGNACION_REPETIDA'; end if;
    return jsonb_build_object('consignacion', to_jsonb(k), 'turno', web.parq_turno());
  end if;
  c := web.parq_cuentas(t.id);
  if (c->>'pendiente')::bigint <= 0 then raise exception 'NADA_PENDIENTE'; end if;
  if p_valor > (c->>'pendiente')::bigint then raise exception 'CONSIGNACION_MAYOR pendiente=%', (c->>'pendiente')::bigint; end if;
  insert into web.parq_consignaciones (id, turno_id, valor, nota, creado_por, creado_por_nombre)
  values (p_id, t.id, p_valor, v_nota, auth.uid(), coalesce(web.parq_yo(), ''))
  returning * into k;
  return jsonb_build_object('consignacion', to_jsonb(k), 'turno', web.parq_turno());
end;
$$;

-- Anular (nunca borrar): solo el jefe, con motivo, con el turno abierto
create or replace function web.parq_anular_consignacion(p_id uuid, p_motivo text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k web.parq_consignaciones; n web.parq_consignaciones; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.parq_puede() or not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into k from web.parq_consignaciones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if k.anulado then return web.parq_turno(); end if;
  perform 1 from web.parq_turnos where id = k.turno_id and cerrado_en is null for update;
  if not found then raise exception 'TURNO_CERRADO'; end if;
  update web.parq_consignaciones set anulado = true, motivo_anulacion = v_motivo, anulado_por = auth.uid(), anulado_en = now()
  where id = p_id returning * into n;
  perform web.parq_anotar('anular consignacion', 'N.° ' || k.numero, v_motivo, to_jsonb(k), to_jsonb(n));
  return web.parq_turno();
end;
$$;

-- Igual a la del 16, pero el contado se compara contra el PENDIENTE en mano (no contra el efectivo neto)
create or replace function web.parq_cerrar_turno(p_id uuid, p_esperado bigint, p_contado bigint, p_motivo text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; c jsonb; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into t from web.parq_turnos where id = p_id for update;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'TURNO_DE_OTRO'; end if;
  if t.cerrado_en is not null then
    if t.cerrado_por = auth.uid() then
      return to_jsonb(t) || jsonb_build_object('consignaciones', web.parq_cuentas(p_id)->'consignaciones');
    end if;
    raise exception 'TURNO_CERRADO';
  end if;
  if p_contado is null or p_contado < 0 then raise exception 'FALTA_CONTADO'; end if;
  c := web.parq_cuentas(p_id);
  if p_esperado is distinct from (c->>'pendiente')::bigint then raise exception 'VALOR_CAMBIO'; end if;
  if p_contado <> p_esperado and length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.parq_turnos set cerrado_en = now(), cerrado_por = auth.uid(), cerrado_por_nombre = web.parq_yo(),
    efectivo = (c->>'efectivo')::bigint, transferencias = (c->>'transferencias')::bigint, tarjeta = (c->>'tarjeta')::bigint, gastos = (c->>'gastos')::bigint,
    consignado = (c->>'consignado')::bigint, pendiente = (c->>'pendiente')::bigint,
    esperado = p_esperado, contado = p_contado, motivo = case when p_contado <> p_esperado then v_motivo else '' end
  where id = p_id returning * into t;
  if t.abierto_por <> auth.uid() then
    perform web.parq_anotar('cerrar turno de otro', p_id::text, nullif(v_motivo, ''), null, to_jsonb(t));
  end if;
  return to_jsonb(t) || jsonb_build_object('consignaciones', c->'consignaciones');
end;
$$;

-- ============================================================
-- Llenadero
-- ============================================================

create or replace function web.llen_cuentas(p_turno text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  with d as (
    select coalesce(sum(valor) filter (where modo = 'Contado' and coalesce(medio, 'Efectivo') <> 'Transferencia'), 0)::bigint ef,
           coalesce(sum(valor) filter (where modo = 'Contado' and medio = 'Transferencia'), 0)::bigint tr,
           coalesce(sum(valor) filter (where modo = 'Crédito'), 0)::bigint cr
    from web.llen_despachos where turno_id = p_turno
  ), g as (
    select coalesce(sum(valor), 0)::bigint total from web.llen_gastos where turno_id = p_turno
  ), k as (
    select coalesce(sum(valor) filter (where not anulado), 0)::bigint total,
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'numero', numero, 'valor', valor, 'nota', nota, 'anulado', anulado,
             'motivo', motivo_anulacion, 'creado_en', creado_en, 'nombre', creado_por_nombre) order by numero desc), '[]'::jsonb) lista
    from web.llen_consignaciones where turno_id = p_turno
  )
  select jsonb_build_object('turno', p_turno, 'efectivo', d.ef, 'transferencias', d.tr, 'credito', d.cr, 'gastos', g.total,
    'debe', d.ef - g.total, 'consignado', k.total, 'pendiente', d.ef - g.total - k.total, 'consignaciones', k.lista)
  into r from d, g, k;
  return r;
end;
$$;

-- En el llenadero el turno pasa de mano en mano: consigna cualquiera con permiso del llenadero
create or replace function web.llen_consignar(p_id text, p_valor bigint, p_nota text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t web.llen_turnos; k web.llen_consignaciones; c jsonb; v_nota text := left(trim(coalesce(p_nota, '')), 200);
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_id is null or length(p_id) not between 1 and 60 or p_valor is null or p_valor <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  select * into t from web.llen_turnos where cerrado_en is null for update;
  if not found then raise exception 'SIN_TURNO'; end if;
  select * into k from web.llen_consignaciones where id = p_id;
  if found then
    if k.valor <> p_valor or k.turno_id <> t.id then raise exception 'CONSIGNACION_REPETIDA'; end if;
    return jsonb_build_object('consignacion', to_jsonb(k), 'cuentas', web.llen_cuentas(t.id));
  end if;
  c := web.llen_cuentas(t.id);
  if (c->>'pendiente')::bigint <= 0 then raise exception 'NADA_PENDIENTE'; end if;
  if p_valor > (c->>'pendiente')::bigint then raise exception 'CONSIGNACION_MAYOR pendiente=%', (c->>'pendiente')::bigint; end if;
  insert into web.llen_consignaciones (id, turno_id, valor, nota, creado_por, creado_por_nombre)
  values (p_id, t.id, p_valor, v_nota, auth.uid(), coalesce((select nombre from web.perfiles where id = auth.uid()), ''))
  returning * into k;
  return jsonb_build_object('consignacion', to_jsonb(k), 'cuentas', web.llen_cuentas(t.id));
end;
$$;

create or replace function web.llen_anular_consignacion(p_id text, p_motivo text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k web.llen_consignaciones; v_motivo text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.llen_puede() or not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into k from web.llen_consignaciones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if k.anulado then return web.llen_cuentas(k.turno_id); end if;
  perform 1 from web.llen_turnos where id = k.turno_id and cerrado_en is null for update;
  if not found then raise exception 'TURNO_CERRADO'; end if;
  update web.llen_consignaciones set anulado = true, motivo_anulacion = v_motivo, anulado_por = auth.uid(), anulado_en = now()
  where id = p_id;
  return web.llen_cuentas(k.turno_id);
end;
$$;

-- Igual a la del 04, más la caja: si llegan p_esperado y p_contado, se valida y se guarda el conteo.
-- (La versión vieja de 5 datos se quita para que no haya dos con el mismo nombre; la página vieja sigue funcionando.)
drop function if exists web.llen_cerrar_turno(text, bigint, jsonb, text, text);
create or replace function web.llen_cerrar_turno(p_turno text, p_fin bigint, p_resumen jsonb, p_nuevo text, p_operador text,
  p_esperado bigint default null, p_contado bigint default null, p_motivo_caja text default '')
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  t web.llen_turnos;
  hay boolean;
  c jsonb;
  v_motivo text := left(trim(coalesce(p_motivo_caja, '')), 200);
begin
  if not web.llen_puede() then raise exception 'Sin permiso para el llenadero'; end if;
  select * into t from web.llen_turnos where id = p_turno for update;
  if not found or t.cerrado_en is not null then raise exception 'El turno ya fue cerrado'; end if;
  select exists (select 1 from web.llen_despachos where turno_id = p_turno) into hay;
  if (hay or t.ini is not null) and p_fin is null then raise exception 'Falta la lectura final REAL del medidor'; end if;
  if p_fin is not null and t.ini is not null and p_fin < t.ini then raise exception 'La lectura final no puede ser menor que la inicial'; end if;
  if p_nuevo is null or length(p_nuevo) not between 1 and 60 then raise exception 'Identificador de turno no válido'; end if;

  c := web.llen_cuentas(p_turno);
  if p_esperado is not null or p_contado is not null then
    if p_esperado is distinct from (c->>'pendiente')::bigint then raise exception 'VALOR_CAMBIO'; end if;
    if p_contado is null or p_contado < 0 then raise exception 'FALTA_CONTADO'; end if;
    if p_contado <> p_esperado and length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  end if;
  if p_contado is null or p_contado = p_esperado then v_motivo := ''; end if;

  update web.llen_turnos
     set fin = p_fin, cerrado_en = now(), cerrado_por = auth.uid(),
         consignado = (c->>'consignado')::bigint, pendiente = (c->>'pendiente')::bigint, contado = p_contado, motivo_caja = v_motivo,
         resumen = coalesce(p_resumen, '{}'::jsonb) || jsonb_build_object(
           'caja', jsonb_build_object('efectivo', c->'efectivo', 'transferencias', c->'transferencias', 'credito', c->'credito',
             'gastos', c->'gastos', 'debe', c->'debe', 'consignado', c->'consignado', 'pendiente', c->'pendiente',
             'contado', p_contado, 'motivo', v_motivo, 'cerradoPor', (select nombre from web.perfiles where id = auth.uid())),
           'consignaciones', c->'consignaciones')
   where id = p_turno;

  insert into web.llen_turnos (id, fecha, ini, operador, abierto_por)
  values (p_nuevo, (now() at time zone 'America/Bogota')::date,
          coalesce(p_fin, (select max(fin) from web.llen_despachos where turno_id = p_turno), t.ini),
          left(p_operador, 80), auth.uid());
  return p_nuevo;
end;
$$;

-- ---------- Permisos: solo las funciones públicas ----------
revoke all on function web.parq_cuentas(uuid), web.parq_consignar(uuid, bigint, text), web.parq_anular_consignacion(uuid, text),
  web.parq_cerrar_turno(uuid, bigint, bigint, text), web.llen_cuentas(text), web.llen_consignar(text, bigint, text),
  web.llen_anular_consignacion(text, text), web.llen_cerrar_turno(text, bigint, jsonb, text, text, bigint, bigint, text)
  from public, anon, authenticated;
grant execute on function web.parq_consignar(uuid, bigint, text), web.parq_anular_consignacion(uuid, text),
  web.parq_cerrar_turno(uuid, bigint, bigint, text), web.llen_cuentas(text), web.llen_consignar(text, bigint, text),
  web.llen_anular_consignacion(text, text), web.llen_cerrar_turno(text, bigint, jsonb, text, text, bigint, bigint, text)
  to authenticated;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en las cuatro filas
select 'tabla parq_consignaciones' que, to_regclass('web.parq_consignaciones') is not null ok
union all select 'tabla llen_consignaciones', to_regclass('web.llen_consignaciones') is not null
union all select 'parq_turnos.pendiente', exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'parq_turnos' and column_name = 'pendiente')
union all select 'llen_turnos.contado', exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'llen_turnos' and column_name = 'contado');
