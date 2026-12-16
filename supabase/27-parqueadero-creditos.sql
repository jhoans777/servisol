-- ============================================================
-- Servisol Group · Parqueadero: Empresas a crédito y abonos.
-- Ejecutar DESPUÉS de 26. Se puede repetir sin borrar nada.
--
--   * Una empresa a crédito tiene su propia tarifa (editable) y una deuda que crece con
--     cada movimiento a crédito y baja con los abonos que le registren.
--   * Crear o editar empresas, y registrar abonos: solo administrador o gerente.
--   * Un movimiento a crédito no entra al efectivo, transferencias ni tarjeta del cierre
--     de caja: no tiene turno y su medio de pago es 'Credito', aparte de esas tres.
-- ============================================================

-- ---------- Empresas a crédito ----------
create table if not exists web.parq_empresas_credito (
  id             uuid primary key default gen_random_uuid(),
  nombre         text unique not null check (length(trim(nombre)) > 0 and length(nombre) <= 80),
  tarifa_credito numeric(12,2) not null default 0 check (tarifa_credito >= 0),
  contacto       text,
  activo         boolean not null default true,
  creado_por     uuid references auth.users(id),
  created_at     timestamptz default now()
);
alter table web.parq_empresas_credito enable row level security;
drop policy if exists parq_empresas_credito_leer on web.parq_empresas_credito;
create policy parq_empresas_credito_leer on web.parq_empresas_credito for select to authenticated using (web.parq_puede());
revoke all on web.parq_empresas_credito from public, anon, authenticated;
grant select on web.parq_empresas_credito to authenticated;

-- ---------- Abonos ----------
create table if not exists web.parq_abonos (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references web.parq_empresas_credito(id) on delete restrict,
  monto             numeric(12,2) not null check (monto > 0),
  medio_pago        text not null check (medio_pago in ('Efectivo', 'Transferencia', 'Tarjeta')),
  referencia        text,
  fecha             timestamptz not null default now(),
  observacion       text,
  creado_por        uuid references auth.users(id),
  creado_por_nombre text not null default ''
);
create index if not exists parq_abonos_empresa on web.parq_abonos (empresa_id, fecha);
alter table web.parq_abonos enable row level security;
drop policy if exists parq_abonos_leer on web.parq_abonos;
create policy parq_abonos_leer on web.parq_abonos for select to authenticated using (web.parq_puede());
revoke all on web.parq_abonos from public, anon, authenticated;
grant select on web.parq_abonos to authenticated;

-- ---------- Modalidad "crédito" en los registros del parqueadero ----------
alter table web.parq_estadias add column if not exists empresa_credito_id uuid references web.parq_empresas_credito(id);
create index if not exists parq_estadias_empresa_credito on web.parq_estadias (empresa_credito_id) where empresa_credito_id is not null;
alter table web.parq_estadias drop constraint if exists parq_estadias_tipo_check;
alter table web.parq_estadias add constraint parq_estadias_tipo_check check (tipo in ('diario', 'mensual', 'credito'));
alter table web.parq_estadias drop constraint if exists parq_estadias_medio_check;
alter table web.parq_estadias add constraint parq_estadias_medio_check check (medio is null or medio in ('Efectivo', 'Transferencia', 'Tarjeta', 'Credito'));

-- ---------- Guardar (crear o editar) una empresa a crédito ----------
create or replace function web.parq_guardar_empresa_credito(p_id uuid default null, p_nombre text default null,
  p_tarifa numeric default 0, p_contacto text default '', p_activo boolean default true)
returns web.parq_empresas_credito
language plpgsql security definer set search_path = '' as $$
declare emp web.parq_empresas_credito; antes jsonb; v_nombre text := left(trim(coalesce(p_nombre, '')), 80);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if v_nombre = '' then raise exception 'FALTA_EMPRESA'; end if;
  if p_tarifa is null or p_tarifa < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  begin
    if p_id is not null then
      select to_jsonb(x) into antes from web.parq_empresas_credito x where x.id = p_id;
      if antes is null then raise exception 'EMPRESA_NO_VALIDA'; end if;
      update web.parq_empresas_credito set nombre = v_nombre, tarifa_credito = p_tarifa,
        contacto = nullif(left(trim(coalesce(p_contacto, '')), 80), ''), activo = coalesce(p_activo, true)
      where id = p_id returning * into emp;
    else
      insert into web.parq_empresas_credito (nombre, tarifa_credito, contacto, creado_por)
      values (v_nombre, p_tarifa, nullif(left(trim(coalesce(p_contacto, '')), 80), ''), auth.uid())
      returning * into emp;
    end if;
  exception when unique_violation then raise exception 'EMPRESA_REPETIDA';
  end;
  perform web.parq_anotar('guardar empresa a crédito', emp.id::text, null, antes, to_jsonb(emp));
  return emp;
end;
$$;

-- ---------- Entrada a crédito: mismo "parq_entrar", con la empresa que asume el cobro ----------
drop function if exists web.parq_entrar(uuid, text, text, text, text, text);
create or replace function web.parq_entrar(p_id uuid, p_vehiculo text, p_placa text default '', p_objeto text default '',
  p_nombre text default '', p_telefono text default '', p_empresa_credito_id uuid default null)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; v_que text := left(trim(coalesce(p_objeto, '')), 60); v_nombre text := left(trim(coalesce(p_nombre, '')), 60);
  v_placa text; emp web.parq_empresas_credito;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_vehiculo is null or p_vehiculo not in ('carro', 'moto', 'mula', 'trailer', 'objeto') then raise exception 'FALTA_TIPO'; end if;

  if p_empresa_credito_id is not null then
    if p_vehiculo = 'objeto' then raise exception 'FALTA_TIPO'; end if;
    select * into emp from web.parq_empresas_credito where id = p_empresa_credito_id and activo;
    if not found then raise exception 'EMPRESA_NO_VALIDA'; end if;
    v_placa := web.parq_placa(p_placa);
    if exists (select 1 from web.parq_mensuales where placa = v_placa) then raise exception 'YA_ES_MENSUAL'; end if;
    select * into e from web.parq_estadias where id = p_id;
    if found then
      if e.entrada_por = auth.uid() and e.placa = v_placa then return e; end if;
      raise exception 'REPETIDO';
    end if;
    begin
      insert into web.parq_estadias (id, placa, vehiculo, tipo, empresa_credito_id, entrada_por, entrada_por_nombre)
      values (p_id, v_placa, p_vehiculo, 'credito', p_empresa_credito_id, auth.uid(), web.parq_yo())
      returning * into e;
    exception when unique_violation then
      select * into e from web.parq_estadias where id = p_id and entrada_por = auth.uid() and placa = v_placa;
      if found then return e; end if;
      raise exception 'YA_ESTA_ADENTRO';
    end;
    return e;
  end if;

  if p_vehiculo <> 'objeto' then
    if web.parq_placa(p_placa) ~ '^OBJ[0-9]{4,}$' then raise exception 'PLACA_NO_VALIDA'; end if;
    select * into e from web.parq_estadias where id = p_id;
    if found then return web.parq_entrada(p_id, p_placa, p_nombre, p_telefono); end if; -- el celular repitió el envío
    perform web.parq_entrada(p_id, p_placa, p_nombre, p_telefono);
    update web.parq_estadias set vehiculo = p_vehiculo where id = p_id returning * into e;
    return e;
  end if;
  if length(v_que) < 3 then raise exception 'FALTA_OBJETO'; end if;
  if length(v_nombre) < 3 then raise exception 'FALTA_DUENO'; end if;
  begin
    select * into e from web.parq_estadias where id = p_id;
    if not found then
      insert into web.parq_estadias (id, placa, vehiculo, tipo, objeto, nombre, telefono, entrada_por, entrada_por_nombre)
      values (p_id, 'OBJ' || lpad(nextval('web.parq_objeto_num')::text, greatest(4, length(currval('web.parq_objeto_num')::text)), '0'),
        'objeto', 'diario', v_que, v_nombre, left(trim(coalesce(p_telefono, '')), 20), auth.uid(), web.parq_yo())
      returning * into e;
      return e;
    end if;
  exception when unique_violation then
    select * into e from web.parq_estadias where id = p_id;
  end;
  if e.id is null or e.entrada_por <> auth.uid() or e.vehiculo <> 'objeto' then raise exception 'REPETIDO'; end if;
  return e;
end;
$$;

-- ---------- Salida: a crédito, el cobro se suma a la deuda de la empresa (no entra a caja) ----------
create or replace function web.parq_salida(p_id uuid, p_esperado bigint default null, p_medio text default null,
  p_valor bigint default null, p_motivo text default null)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  e web.parq_estadias; antes jsonb; c web.parq_tarifas; r record; v_cobro bigint; emp web.parq_empresas_credito; v_tarifa bigint;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if e.estado <> 'abierta' then
    if e.estado = 'cerrada' and e.salida_por = auth.uid() then return e; end if;
    raise exception 'YA_SALIO';
  end if;
  antes := to_jsonb(e);

  if e.tipo = 'mensual' then
    update web.parq_estadias set estado = 'cerrada', salida_en = now(), salida_por = auth.uid(),
      salida_por_nombre = web.parq_yo(), calculado = 0, cobrado = 0
    where id = p_id returning * into e;
    return e;
  end if;

  if e.tipo = 'credito' then
    select * into emp from web.parq_empresas_credito where id = e.empresa_credito_id;
    v_tarifa := round(coalesce(emp.tarifa_credito, 0))::bigint;
    if p_valor is not null then
      if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
      if p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
      if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
      v_cobro := p_valor;
    else
      v_cobro := v_tarifa;
    end if;
    update web.parq_estadias set estado = 'cerrada', salida_en = now(), salida_por = auth.uid(),
      salida_por_nombre = web.parq_yo(), calculado = v_tarifa, cobrado = v_cobro, medio = 'Credito',
      corregido = (p_valor is not null)
    where id = p_id returning * into e;
    if p_valor is not null then
      perform web.parq_anotar('cobro a crédito con otro valor', p_id::text, trim(p_motivo), antes, to_jsonb(e));
    end if;
    return e;
  end if;

  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
  select * into c from web.parq_tarifas where vehiculo = e.vehiculo;
  select * into r from web.parq_cuenta(e.vehiculo, e.entrada_en, now(), c.valor_dia, c.valor_hora);
  if p_valor is not null then
    if p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
    if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
    v_cobro := p_valor;
  else
    if r.total is null then raise exception 'FALTA_TARIFA'; end if;
    if p_esperado is distinct from r.total then raise exception 'VALOR_CAMBIO'; end if;
    v_cobro := r.total;
  end if;

  update web.parq_estadias set estado = 'cerrada', salida_en = now(), salida_por = auth.uid(),
    salida_por_nombre = web.parq_yo(), dias = r.dias, horas = r.horas, valor_dia = c.valor_dia,
    valor_hora = c.valor_hora, calculado = r.total, cobrado = v_cobro, medio = p_medio,
    corregido = (p_valor is not null)
  where id = p_id returning * into e;
  if p_valor is not null then
    perform web.parq_anotar('cobro con otro valor', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  end if;
  return e;
end;
$$;

-- ---------- Corregir o anular un cobro: ahora también para los de crédito ----------
create or replace function web.parq_corregir_cobro(p_id uuid, p_valor bigint, p_medio text, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_valor is null or p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'cerrada' or e.tipo not in ('diario', 'credito') then raise exception 'NO_EXISTE'; end if;
  if e.tipo = 'credito' then p_medio := 'Credito'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta', 'Credito') then raise exception 'FALTA_MEDIO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set cobrado = p_valor, medio = p_medio, corregido = true, cobro_anulado = false
  where id = p_id returning * into e;
  perform web.parq_anotar('corregir cobro', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  return e;
end;
$$;

create or replace function web.parq_anular_cobro(p_id uuid, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'cerrada' or e.tipo not in ('diario', 'credito') then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set cobrado = 0, cobro_anulado = true where id = p_id returning * into e;
  perform web.parq_anotar('anular cobro', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  return e;
end;
$$;

-- ---------- Registrar un abono (jefe) ----------
create or replace function web.parq_registrar_abono(p_id uuid, p_empresa uuid, p_monto numeric, p_medio text,
  p_referencia text default '', p_fecha timestamptz default now(), p_observacion text default '')
returns web.parq_abonos
language plpgsql security definer set search_path = '' as $$
declare b web.parq_abonos; emp web.parq_empresas_credito;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  select * into b from web.parq_abonos where id = p_id;
  if found then
    if b.creado_por = auth.uid() and b.empresa_id = p_empresa then return b; end if;
    raise exception 'REPETIDO';
  end if;
  select * into emp from web.parq_empresas_credito where id = p_empresa;
  if not found then raise exception 'EMPRESA_NO_VALIDA'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
  insert into web.parq_abonos (id, empresa_id, monto, medio_pago, referencia, fecha, observacion, creado_por, creado_por_nombre)
  values (p_id, p_empresa, p_monto, p_medio, left(trim(coalesce(p_referencia, '')), 100), coalesce(p_fecha, now()),
    nullif(left(trim(coalesce(p_observacion, '')), 300), ''), auth.uid(), web.parq_yo())
  returning * into b;
  perform web.parq_anotar('registrar abono', p_id::text, null, null, to_jsonb(b));
  return b;
end;
$$;

-- ---------- Resumen por empresa: placas vinculadas, causado, abonado y saldo ----------
create or replace function web.parq_resumen_creditos() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'nombre', e.nombre, 'tarifa_credito', e.tarifa_credito, 'contacto', e.contacto, 'activo', e.activo,
    'placas', coalesce(pl.placas, '[]'::jsonb),
    'causado', coalesce(c.causado, 0), 'abonado', coalesce(a.abonado, 0),
    'saldo', coalesce(c.causado, 0) - coalesce(a.abonado, 0)
  ) order by e.nombre), '[]'::jsonb) into r
  from web.parq_empresas_credito e
  left join lateral (
    select jsonb_agg(distinct s.placa) placas from web.parq_estadias s where s.empresa_credito_id = e.id and s.estado <> 'anulada'
  ) pl on true
  left join lateral (
    select sum(s.cobrado)::bigint causado from web.parq_estadias s
    where s.empresa_credito_id = e.id and s.estado = 'cerrada' and s.tipo = 'credito' and not s.cobro_anulado
  ) c on true
  left join lateral (
    select sum(b.monto)::numeric abonado from web.parq_abonos b where b.empresa_id = e.id
  ) a on true;
  return r;
end;
$$;

-- ---------- Historial de una empresa: movimientos a crédito y abonos, mezclados por fecha ----------
create or replace function web.parq_historial_credito(p_empresa uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select coalesce(jsonb_agg(x.j order by (x.j->>'fecha')::timestamptz desc), '[]'::jsonb) into r from (
    select jsonb_build_object('tipo', 'movimiento', 'fecha', coalesce(s.salida_en, s.entrada_en), 'placa', s.placa,
      'valor', s.cobrado, 'anulado', s.cobro_anulado, 'estado', s.estado,
      'por', case when s.estado = 'abierta' then s.entrada_por_nombre else s.salida_por_nombre end) j
    from web.parq_estadias s where s.empresa_credito_id = p_empresa and s.tipo = 'credito'
    union all
    select jsonb_build_object('tipo', 'abono', 'fecha', b.fecha, 'valor', b.monto, 'medio', b.medio_pago,
      'referencia', b.referencia, 'observacion', b.observacion, 'por', b.creado_por_nombre) j
    from web.parq_abonos b where b.empresa_id = p_empresa
  ) x;
  return r;
end;
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_guardar_empresa_credito(uuid, text, numeric, text, boolean),
  web.parq_entrar(uuid, text, text, text, text, text, uuid), web.parq_salida(uuid, bigint, text, bigint, text),
  web.parq_corregir_cobro(uuid, bigint, text, text), web.parq_anular_cobro(uuid, text),
  web.parq_registrar_abono(uuid, uuid, numeric, text, text, timestamptz, text),
  web.parq_resumen_creditos(), web.parq_historial_credito(uuid)
  from public, anon, authenticated;
grant execute on function
  web.parq_guardar_empresa_credito(uuid, text, numeric, text, boolean),
  web.parq_entrar(uuid, text, text, text, text, text, uuid), web.parq_salida(uuid, bigint, text, bigint, text),
  web.parq_corregir_cobro(uuid, bigint, text, text), web.parq_anular_cobro(uuid, text),
  web.parq_registrar_abono(uuid, uuid, numeric, text, text, timestamptz, text),
  web.parq_resumen_creditos(), web.parq_historial_credito(uuid)
  to authenticated;

notify pgrst, 'reload schema';
