-- ============================================================
-- Servisol Group · Parqueadero, etapa 2: turnos, gastos y cierre
-- Ejecutar DESPUÉS de 08-parqueadero.sql. Se puede repetir sin borrar nada.
--
--   * Un solo turno abierto a la vez; empieza en $ 0.
--   * Para cobrar una salida debe haber turno. Cobra quien lo abrió, o un jefe.
--   * Al cerrar se cuenta el efectivo; si no cuadra, se escribe el motivo.
--   * El cierre del día es la suma de los turnos que se ABRIERON ese día.
-- Las tablas no se leen ni se escriben directo: todo pasa por las funciones.
-- ============================================================

-- ---------- Tablas ----------
create table if not exists web.parq_turnos (
  id                 uuid primary key,
  abierto_en         timestamptz not null default now(),
  abierto_por        uuid not null,
  abierto_por_nombre text not null,
  cerrado_en         timestamptz,
  cerrado_por        uuid,
  cerrado_por_nombre text,
  efectivo           bigint,   -- foto de las cuentas al cerrar
  transferencias     bigint,
  gastos             bigint,
  esperado           bigint,   -- efectivo menos gastos
  contado            bigint check (contado is null or contado >= 0),
  motivo             text not null default '' check (length(motivo) <= 200)
);
create unique index if not exists parq_un_turno_abierto on web.parq_turnos ((true)) where cerrado_en is null;
create index if not exists parq_turnos_abierto on web.parq_turnos (abierto_en);

create table if not exists web.parq_gastos (
  id                uuid primary key,
  turno_id          uuid not null references web.parq_turnos(id),
  concepto          text not null check (length(concepto) between 1 and 80),
  valor             bigint not null check (valor > 0),
  creado_en         timestamptz not null default now(),
  creado_por        uuid not null,
  creado_por_nombre text not null
);
create index if not exists parq_gastos_turno on web.parq_gastos (turno_id);

alter table web.parq_estadias add column if not exists turno_id uuid references web.parq_turnos(id);
create index if not exists parq_estadias_turno on web.parq_estadias (turno_id);

alter table web.parq_turnos enable row level security;
alter table web.parq_gastos enable row level security;
revoke all on web.parq_turnos, web.parq_gastos from public, anon, authenticated;

-- ---------- Cada cobro queda en el turno abierto ----------
create or replace function web.parq_poner_turno() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos;
begin
  -- "for share": mientras se cobra, nadie puede cerrar el turno
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then
    raise exception 'TURNO_DE_OTRO';
  end if;
  new.turno_id := t.id;
  return new;
end;
$$;
drop trigger if exists parq_cobro_turno on web.parq_estadias;
create trigger parq_cobro_turno before update on web.parq_estadias for each row
  when (old.estado = 'abierta' and new.estado = 'cerrada' and new.tipo = 'diario')
  execute function web.parq_poner_turno();

-- El dueño del turno también ve los cobros que un jefe hizo en su turno
create or replace function web.parq_mi_turno(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.parq_turnos where id = p and abierto_por = auth.uid());
$$;
drop policy if exists parq_estadias_turno_leer on web.parq_estadias;
create policy parq_estadias_turno_leer on web.parq_estadias for select to authenticated
  using (web.parq_puede() and web.parq_mi_turno(turno_id));

-- ---------- Cuentas de un turno (interna) ----------
create or replace function web.parq_cuentas(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with c as (
    select coalesce(sum(cobrado) filter (where medio = 'Efectivo'), 0)::bigint ef,
           coalesce(sum(cobrado) filter (where medio = 'Transferencia'), 0)::bigint tr,
           count(*) filter (where medio = 'Efectivo') nef,
           count(*) filter (where medio = 'Transferencia') ntr
    from web.parq_estadias where turno_id = p_turno and estado = 'cerrada' and not cobro_anulado
  ), g as (
    select coalesce(sum(valor), 0)::bigint total,
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'concepto', concepto, 'valor', valor,
             'creado_en', creado_en, 'nombre', creado_por_nombre) order by creado_en desc), '[]'::jsonb) lista
    from web.parq_gastos where turno_id = p_turno
  )
  select jsonb_build_object('efectivo', c.ef, 'transferencias', c.tr, 'carros_ef', c.nef, 'carros_tr', c.ntr,
    'gastos', g.total, 'debe', c.ef - g.total, 'lista', g.lista) from c, g;
$$;

-- ---------- El turno abierto ----------
-- Las cuentas solo las ve quien lo abrió y los jefes.
create or replace function web.parq_turno() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t web.parq_turnos; j jsonb;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into t from web.parq_turnos where cerrado_en is null;
  if not found then return null; end if;
  j := jsonb_build_object('id', t.id, 'abierto_en', t.abierto_en, 'abierto_por', t.abierto_por, 'nombre', t.abierto_por_nombre);
  if t.abierto_por = auth.uid() or web.es_jefe('parqueadero') then j := j || web.parq_cuentas(t.id); end if;
  return j;
end;
$$;

create or replace function web.parq_abrir_turno(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  begin
    insert into web.parq_turnos (id, abierto_por, abierto_por_nombre) values (p_id, auth.uid(), web.parq_yo());
  exception when unique_violation then
    -- Si el celular repite el envío, no es un error
    if not exists (select 1 from web.parq_turnos where id = p_id and abierto_por = auth.uid() and cerrado_en is null) then
      raise exception 'TURNO_ABIERTO';
    end if;
  end;
  return web.parq_turno();
end;
$$;

-- ---------- Gastos del turno abierto ----------
create or replace function web.parq_agregar_gasto(p_id uuid, p_concepto text, p_valor bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; v text := left(trim(coalesce(p_concepto, '')), 80);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if v = '' then raise exception 'FALTA_CONCEPTO'; end if;
  if p_valor is null or p_valor <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'TURNO_DE_OTRO'; end if;
  insert into web.parq_gastos (id, turno_id, concepto, valor, creado_por, creado_por_nombre)
  values (p_id, t.id, v, p_valor, auth.uid(), web.parq_yo()) on conflict (id) do nothing;
  return web.parq_turno();
end;
$$;

create or replace function web.parq_quitar_gasto(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; g web.parq_gastos;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'TURNO_DE_OTRO'; end if;
  delete from web.parq_gastos where id = p_id and turno_id = t.id returning * into g;
  if found then perform web.parq_anotar('quitar gasto', p_id::text, null, to_jsonb(g), null); end if;
  return web.parq_turno();
end;
$$;

-- ---------- Cerrar ----------
-- p_esperado: lo que se vio en pantalla. Si ya cambió, se avisa antes de cerrar.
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
    if t.cerrado_por = auth.uid() then return to_jsonb(t); end if;
    raise exception 'TURNO_CERRADO';
  end if;
  if p_contado is null or p_contado < 0 then raise exception 'FALTA_CONTADO'; end if;
  c := web.parq_cuentas(p_id);
  if p_esperado is distinct from (c->>'debe')::bigint then raise exception 'VALOR_CAMBIO'; end if;
  if p_contado <> p_esperado and length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.parq_turnos set cerrado_en = now(), cerrado_por = auth.uid(), cerrado_por_nombre = web.parq_yo(),
    efectivo = (c->>'efectivo')::bigint, transferencias = (c->>'transferencias')::bigint, gastos = (c->>'gastos')::bigint,
    esperado = p_esperado, contado = p_contado, motivo = case when p_contado <> p_esperado then v_motivo else '' end
  where id = p_id returning * into t;
  if t.abierto_por <> auth.uid() then
    perform web.parq_anotar('cerrar turno de otro', p_id::text, nullif(v_motivo, ''), null, to_jsonb(t));
  end if;
  return to_jsonb(t);
end;
$$;

-- ---------- Cierre del día (solo jefes) ----------
-- Cada turno trae la foto del cierre y, en "cuentas", lo que da hoy: si un jefe
-- corrigió un cobro después, se nota la diferencia.
create or replace function web.parq_cierres(p_dia date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('cuentas', web.parq_cuentas(t.id)) order by t.abierto_en desc), '[]'::jsonb)
    from web.parq_turnos t
    where t.abierto_en >= p_dia::timestamp at time zone 'America/Bogota'
      and t.abierto_en < (p_dia + 1)::timestamp at time zone 'America/Bogota');
end;
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_poner_turno(), web.parq_mi_turno(uuid), web.parq_cuentas(uuid), web.parq_turno(), web.parq_abrir_turno(uuid),
  web.parq_agregar_gasto(uuid, text, bigint), web.parq_quitar_gasto(uuid),
  web.parq_cerrar_turno(uuid, bigint, bigint, text), web.parq_cierres(date)
  from public, anon, authenticated;
grant execute on function
  web.parq_mi_turno(uuid), web.parq_turno(), web.parq_abrir_turno(uuid),
  web.parq_agregar_gasto(uuid, text, bigint), web.parq_quitar_gasto(uuid),
  web.parq_cerrar_turno(uuid, bigint, bigint, text), web.parq_cierres(date)
  to authenticated;

notify pgrst, 'reload schema';
