-- ============================================================
-- Servisol Group · Tipos de vehículo, objetos y pago con tarjeta.
-- Ejecutar DESPUÉS de 14. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 08, 09, 10 u 11, ejecute también este al final.
--
--   * Carro, moto, mula y tráiler: cada uno con su valor del día y de la hora (Tarifas).
--     Empiezan con la tarifa que había. Objetos y carpas: $5.000 por día, siempre días completos.
--   * Un objeto no tiene placa: se anota qué es y quién lo deja, y recibe un número (OBJ0001).
--   * Medio de pago Tarjeta (crédito o débito): no suma al efectivo de la caja.
-- ============================================================

-- ---------- Tarifa de cada tipo ----------
create table if not exists web.parq_tarifas (
  vehiculo   text primary key check (vehiculo in ('carro', 'moto', 'mula', 'trailer', 'objeto')),
  valor_dia  bigint not null check (valor_dia > 0),
  valor_hora bigint check (valor_hora is null or valor_hora > 0),
  actualizado_en timestamptz not null default now()
);
insert into web.parq_tarifas (vehiculo, valor_dia, valor_hora)
  select v, c.valor_dia, c.valor_hora from web.parq_config c, unnest(array['carro', 'moto', 'mula', 'trailer']) v
  on conflict (vehiculo) do nothing;
insert into web.parq_tarifas (vehiculo, valor_dia) values ('objeto', 5000) on conflict (vehiculo) do nothing;
alter table web.parq_tarifas enable row level security;
drop policy if exists parq_tarifas_leer on web.parq_tarifas;
create policy parq_tarifas_leer on web.parq_tarifas for select to authenticated using (web.parq_puede());
revoke all on web.parq_tarifas from public, anon, authenticated;
grant select on web.parq_tarifas to authenticated;

-- ---------- Columnas nuevas ----------
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'parq_estadias' and column_name = 'vehiculo') then
    alter table web.parq_estadias add column vehiculo text not null default 'carro'
      check (vehiculo in ('carro', 'moto', 'mula', 'trailer', 'objeto'));
    -- Lo que ya estaba: por la forma de la placa
    update web.parq_estadias set vehiculo = 'trailer' where placa ~ '^(R|S|RS)[0-9]{4,5}$';
    update web.parq_estadias set vehiculo = 'moto' where placa ~ '^[A-Z]{3}[0-9]{2}[A-Z]$';
  end if;
end $$;
alter table web.parq_estadias add column if not exists objeto text not null default '' check (length(objeto) <= 60);
alter table web.parq_estadias drop constraint if exists parq_estadias_medio_check;
alter table web.parq_estadias add constraint parq_estadias_medio_check check (medio is null or medio in ('Efectivo', 'Transferencia', 'Tarjeta'));
alter table web.parq_turnos add column if not exists tarjeta bigint; -- foto al cerrar
create sequence if not exists web.parq_objeto_num;
revoke all on sequence web.parq_objeto_num from public, anon, authenticated;

-- ---------- La cuenta según el tipo (interna) ----------
-- Objetos: días completos, mínimo uno. Lo demás: por horas y días, como siempre.
create or replace function web.parq_cuenta(p_vehiculo text, p_entrada timestamptz, p_salida timestamptz, p_dia bigint, p_hora bigint,
  out dias int, out horas int, out total bigint)
language plpgsql immutable set search_path = '' as $$
begin
  if p_vehiculo = 'objeto' then
    dias := greatest(1, ceil(floor(extract(epoch from (p_salida - p_entrada))) / 86400.0))::int;
    horas := 0; total := dias * p_dia;
  else
    select c.dias, c.horas, c.total into dias, horas, total from web.parq_calcular(p_entrada, p_salida, p_dia, p_hora) c;
  end if;
end;
$$;

-- ---------- Entrada, diciendo qué es ----------
create or replace function web.parq_entrar(p_id uuid, p_vehiculo text, p_placa text default '', p_objeto text default '',
  p_nombre text default '', p_telefono text default '')
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; v_que text := left(trim(coalesce(p_objeto, '')), 60); v_nombre text := left(trim(coalesce(p_nombre, '')), 60);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_vehiculo is null or p_vehiculo not in ('carro', 'moto', 'mula', 'trailer', 'objeto') then raise exception 'FALTA_TIPO'; end if;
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

-- Corregir el tipo de un vehículo que está adentro (cambia lo que paga: solo jefes, y queda anotado)
create or replace function web.parq_cambiar_vehiculo(p_id uuid, p_vehiculo text) returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_vehiculo is null or p_vehiculo not in ('carro', 'moto', 'mula', 'trailer') then raise exception 'FALTA_TIPO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'abierta' or e.vehiculo = 'objeto' then raise exception 'YA_SALIO'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set vehiculo = p_vehiculo where id = p_id returning * into e;
  perform web.parq_anotar('cambiar tipo de vehículo', p_id::text, null, antes, to_jsonb(e));
  return e;
end;
$$;

-- ---------- Guardar las tarifas: [{ "vehiculo": "carro", "dia": 20000, "hora": 2000 }, ...] ----------
drop function if exists web.parq_guardar_tarifas(bigint, bigint);
create or replace function web.parq_guardar_tarifas_tipos(p_tarifas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x record; antes jsonb; despues jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  select jsonb_agg(to_jsonb(t)) into antes from web.parq_tarifas t;
  for x in select * from jsonb_to_recordset(p_tarifas) as r(vehiculo text, dia bigint, hora bigint) loop
    if x.dia is null or x.dia <= 0 or (x.vehiculo <> 'objeto' and (x.hora is null or x.hora <= 0)) then raise exception 'VALOR_NO_VALIDO'; end if;
    update web.parq_tarifas set valor_dia = x.dia, valor_hora = case when x.vehiculo = 'objeto' then null else x.hora end, actualizado_en = now()
    where vehiculo = x.vehiculo;
    if not found then raise exception 'FALTA_TIPO'; end if;
  end loop;
  select jsonb_agg(to_jsonb(t)) into despues from web.parq_tarifas t;
  perform web.parq_anotar('cambiar tarifas', null, null, antes, despues);
  return despues;
end;
$$;

-- ---------- Lo de siempre, ahora con la tarifa de cada tipo y con tarjeta ----------
drop function if exists web.parq_salida_antes(uuid, text, text, timestamptz, timestamptz, bigint, text, text);
create or replace function web.parq_cotizar(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e web.parq_estadias; c web.parq_tarifas; r record;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id and estado = 'abierta';
  if not found then raise exception 'YA_SALIO'; end if;
  select * into c from web.parq_tarifas where vehiculo = e.vehiculo;
  select * into r from web.parq_cuenta(e.vehiculo, e.entrada_en, now(), c.valor_dia, c.valor_hora);
  return jsonb_build_object('tipo', e.tipo, 'vehiculo', e.vehiculo, 'ahora', now(), 'dias', r.dias, 'horas', r.horas,
    'valor_dia', c.valor_dia, 'valor_hora', c.valor_hora,
    'total', case when e.tipo = 'mensual' then 0 else r.total end);
end;
$$;


create or replace function web.parq_salida(p_id uuid, p_esperado bigint default null, p_medio text default null,
  p_valor bigint default null, p_motivo text default null)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  e web.parq_estadias; antes jsonb; c web.parq_tarifas; r record; v_cobro bigint;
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


create or replace function web.parq_corregir_cobro(p_id uuid, p_valor bigint, p_medio text, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_valor is null or p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'cerrada' or e.tipo <> 'diario' then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set cobrado = p_valor, medio = p_medio, corregido = true, cobro_anulado = false
  where id = p_id returning * into e;
  perform web.parq_anotar('corregir cobro', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  return e;
end;
$$;


create or replace function web.parq_salida_antes(p_id uuid, p_placa text, p_nombre text, p_entrada timestamptz,
  p_salida timestamptz, p_valor bigint, p_medio text, p_motivo text,
  p_vehiculo text default 'carro')
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  e web.parq_estadias; antes jsonb; c web.parq_tarifas; v_vehiculo text := p_vehiculo; r record; v_turno uuid; existe boolean;
  v_placa text; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_valor is null or p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
  v_placa := web.parq_placa(p_placa);

  select * into e from web.parq_estadias where id = p_id for update;
  existe := found;
  if existe then
    if e.placa <> v_placa then raise exception 'REPETIDO'; end if;
    v_vehiculo := e.vehiculo;
    if e.estado = 'cerrada' and e.agregada and e.salida_en = p_salida then return e; end if; -- se repitió el envío
    if e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
    if e.tipo = 'mensual' then raise exception 'ES_MENSUAL'; end if;
    antes := to_jsonb(e);
  elsif v_placa ~ '^OBJ[0-9]{4,}$' or v_vehiculo = 'objeto' then
    raise exception 'PLACA_NO_VALIDA';
  elsif exists (select 1 from web.parq_mensuales where placa = v_placa) then
    raise exception 'ES_MENSUAL';
  end if;
  perform web.parq_revisar_fechas(p_id, v_placa, p_entrada, p_salida);
  v_turno := web.parq_turno_de(p_salida);
  if v_turno is null then raise exception 'SIN_CAJA_ESE_DIA'; end if;
  perform 1 from web.parq_turnos where id = v_turno for share; -- que no lo cierren a mitad
  select * into c from web.parq_tarifas where vehiculo = v_vehiculo;
  if not found then raise exception 'FALTA_TIPO'; end if;
  select * into r from web.parq_cuenta(v_vehiculo, p_entrada, p_salida, c.valor_dia, c.valor_hora);

  if not existe then
    begin
      insert into web.parq_estadias (id, placa, vehiculo, tipo, nombre, estado, entrada_en, entrada_por, entrada_por_nombre,
        salida_en, salida_por, salida_por_nombre, dias, horas, valor_dia, valor_hora, calculado, cobrado, medio,
        corregido, turno_id, agregada, fechas_por, fechas_motivo)
      values (p_id, v_placa, v_vehiculo, 'diario', left(trim(coalesce(p_nombre, '')), 60), 'cerrada', p_entrada, auth.uid(), web.parq_yo(),
        p_salida, auth.uid(), web.parq_yo(), r.dias, r.horas, c.valor_dia, c.valor_hora, r.total, p_valor, p_medio,
        p_valor is distinct from r.total, v_turno, true, web.parq_yo(), v)
      returning * into e;
    exception when unique_violation then raise exception 'REPETIDO';
    end;
  else
    update web.parq_estadias set estado = 'cerrada', entrada_en = p_entrada, salida_en = p_salida, salida_por = auth.uid(),
      salida_por_nombre = web.parq_yo(), dias = r.dias, horas = r.horas, valor_dia = c.valor_dia, valor_hora = c.valor_hora,
      calculado = r.total, cobrado = p_valor, medio = p_medio, corregido = p_valor is distinct from r.total,
      turno_id = v_turno, agregada = true, fechas_por = web.parq_yo(), fechas_motivo = v
    where id = p_id returning * into e;
  end if;
  perform web.parq_anotar('agregar salida de otro día', p_id::text, v, antes, to_jsonb(e));
  return e;
end;
$$;


create or replace function web.parq_cambiar_fechas(p_id uuid, p_entrada timestamptz, p_salida timestamptz, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  e web.parq_estadias; antes jsonb; r record; v_turno uuid;
  v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'cerrada' or e.tipo <> 'diario' then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(e);
  perform web.parq_revisar_fechas(p_id, e.placa, p_entrada, p_salida);
  v_turno := e.turno_id;
  if p_salida <> e.salida_en then
    v_turno := web.parq_turno_de(p_salida);
    if v_turno is null then raise exception 'SIN_CAJA_ESE_DIA'; end if;
    perform 1 from web.parq_turnos where id in (v_turno, e.turno_id) order by id for share;
  end if;
  select * into r from web.parq_cuenta(e.vehiculo, p_entrada, p_salida, e.valor_dia, e.valor_hora); -- con las tarifas de ese cobro
  update web.parq_estadias set entrada_en = p_entrada, salida_en = p_salida, dias = r.dias, horas = r.horas,
    calculado = r.total, turno_id = v_turno, fechas_por = web.parq_yo(), fechas_motivo = v
  where id = p_id returning * into e;
  perform web.parq_anotar('cambiar fechas', p_id::text, v, antes, to_jsonb(e));
  return e;
end;
$$;


create or replace function web.parq_cuentas(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with c as (
    select coalesce(sum(cobrado) filter (where medio = 'Efectivo'), 0)::bigint ef,
           coalesce(sum(cobrado) filter (where medio = 'Transferencia'), 0)::bigint tr,
           coalesce(sum(cobrado) filter (where medio = 'Tarjeta'), 0)::bigint tj,
           count(*) filter (where medio = 'Tarjeta') ntj,
           count(*) filter (where medio = 'Efectivo') nef,
           count(*) filter (where medio = 'Transferencia') ntr
    from web.parq_estadias where turno_id = p_turno and estado = 'cerrada' and not cobro_anulado
  ), g as (
    select coalesce(sum(valor), 0)::bigint total,
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'concepto', concepto, 'valor', valor,
             'creado_en', creado_en, 'nombre', creado_por_nombre) order by creado_en desc), '[]'::jsonb) lista
    from web.parq_gastos where turno_id = p_turno
  )
  select jsonb_build_object('efectivo', c.ef, 'transferencias', c.tr, 'tarjeta', c.tj, 'carros_tj', c.ntj, 'carros_ef', c.nef, 'carros_tr', c.ntr,
    'gastos', g.total, 'debe', c.ef - g.total, 'lista', g.lista) from c, g;
$$;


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
    efectivo = (c->>'efectivo')::bigint, transferencias = (c->>'transferencias')::bigint, tarjeta = (c->>'tarjeta')::bigint, gastos = (c->>'gastos')::bigint,
    esperado = p_esperado, contado = p_contado, motivo = case when p_contado <> p_esperado then v_motivo else '' end
  where id = p_id returning * into t;
  if t.abierto_por <> auth.uid() then
    perform web.parq_anotar('cerrar turno de otro', p_id::text, nullif(v_motivo, ''), null, to_jsonb(t));
  end if;
  return to_jsonb(t);
end;
$$;


-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_cuenta(text, timestamptz, timestamptz, bigint, bigint), web.parq_cuentas(uuid),
  web.parq_entrar(uuid, text, text, text, text, text), web.parq_cambiar_vehiculo(uuid, text), web.parq_guardar_tarifas_tipos(jsonb),
  web.parq_cotizar(uuid), web.parq_salida(uuid, bigint, text, bigint, text), web.parq_corregir_cobro(uuid, bigint, text, text),
  web.parq_salida_antes(uuid, text, text, timestamptz, timestamptz, bigint, text, text, text),
  web.parq_cambiar_fechas(uuid, timestamptz, timestamptz, text), web.parq_cerrar_turno(uuid, bigint, bigint, text)
  from public, anon, authenticated;
grant execute on function
  web.parq_entrar(uuid, text, text, text, text, text), web.parq_cambiar_vehiculo(uuid, text), web.parq_guardar_tarifas_tipos(jsonb),
  web.parq_cotizar(uuid), web.parq_salida(uuid, bigint, text, bigint, text), web.parq_corregir_cobro(uuid, bigint, text, text),
  web.parq_salida_antes(uuid, text, text, timestamptz, timestamptz, bigint, text, text, text),
  web.parq_cambiar_fechas(uuid, timestamptz, timestamptz, text), web.parq_cerrar_turno(uuid, bigint, bigint, text)
  to authenticated;

notify pgrst, 'reload schema';
