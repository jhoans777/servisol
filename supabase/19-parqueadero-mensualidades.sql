-- ============================================================
-- Servisol Group · Parqueadero: pago de las mensualidades.
-- Ejecutar DESPUÉS de 16. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 08, 09, 10, 11 o 16, ejecute también este al final.
--
--   * Cada placa mensual tiene la fecha de su próximo pago (vence). Sin fecha, no se le cobra deuda.
--   * El valor sale de Tarifas según el tipo ($ 350.000 al comenzar) o del valor especial de la placa.
--   * Paga el empleado en su turno (entra a su caja) o gerencia (no entra a ninguna caja).
--   * Anular un pago, dar plazo y cambiar fechas o valores: solo gerente o administrador.
-- ============================================================

-- ---------- Tarifa del mes ----------
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'parq_tarifas' and column_name = 'valor_mes') then
    alter table web.parq_tarifas add column valor_mes bigint check (valor_mes is null or valor_mes > 0);
    update web.parq_tarifas set valor_mes = 350000 where vehiculo <> 'objeto';
  end if;
end $$;

-- ---------- Datos del pago en cada placa ----------
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'parq_mensuales' and column_name = 'vehiculo') then
    alter table web.parq_mensuales add column vehiculo text not null default 'carro' check (vehiculo in ('carro', 'moto', 'mula', 'trailer'));
    update web.parq_mensuales set vehiculo = 'trailer' where placa ~ '^(R|S|RS)[0-9]{4,5}$';
    update web.parq_mensuales set vehiculo = 'moto' where placa ~ '^[A-Z]{3}[0-9]{2}[A-Z]$';
  end if;
end $$;
alter table web.parq_mensuales add column if not exists vence date;                                                  -- próximo pago
alter table web.parq_mensuales add column if not exists dia_pago int check (dia_pago between 1 and 31);              -- para no correrse en meses cortos
alter table web.parq_mensuales add column if not exists valor_mes bigint check (valor_mes is null or valor_mes > 0); -- valor especial
alter table web.parq_mensuales add column if not exists plazo date;                                                  -- prometió pagar ese día

-- ---------- Pagos ----------
create table if not exists web.parq_mensualidades (
  id                uuid primary key,
  placa             text not null,
  empresa           text not null default '',
  meses             int not null check (meses between 1 and 12),
  valor             bigint not null check (valor >= 0),
  calculado         bigint,
  medio             text not null check (medio in ('Efectivo', 'Transferencia', 'Tarjeta')),
  gerencia          boolean not null,
  turno_id          uuid references web.parq_turnos(id),
  vence_antes       date,          -- cómo estaba la placa, por si se anula
  dia_antes         int,
  plazo_antes       date,
  hasta             date not null, -- hasta cuándo quedó pago
  motivo            text not null default '',
  creado_en         timestamptz not null default now(),
  creado_por        uuid not null,
  creado_por_nombre text not null,
  anulado           boolean not null default false,
  anulado_por       text not null default '',
  anulado_motivo    text not null default '',
  check (gerencia = (turno_id is null))
);
create index if not exists parq_mensualidades_placa on web.parq_mensualidades (placa, creado_en);
create index if not exists parq_mensualidades_turno on web.parq_mensualidades (turno_id);
create index if not exists parq_mensualidades_fecha on web.parq_mensualidades (creado_en);
alter table web.parq_mensualidades enable row level security;
drop policy if exists parq_mensualidades_leer on web.parq_mensualidades;
create policy parq_mensualidades_leer on web.parq_mensualidades for select to authenticated using (web.parq_puede());
revoke all on web.parq_mensualidades from public, anon, authenticated;
grant select on web.parq_mensualidades to authenticated;

-- El mismo día, n meses después (si el mes es corto, su último día)
create or replace function web.parq_mas_meses(p_dia date, p_meses int, p_dia_pago int) returns date
language sql immutable set search_path = '' as $$
  select m + least(coalesce(p_dia_pago, extract(day from p_dia)::int), extract(day from m + interval '1 month' - interval '1 day')::int) - 1
  from (select (date_trunc('month', p_dia::timestamp) + make_interval(months => p_meses))::date m) x;
$$;

-- ---------- Pagar ----------
-- p_vence y p_esperado: lo que se vio en pantalla; si ya cambió, se avisa (por ejemplo, si otra persona lo acaba de cobrar).
-- p_valor: solo jefes, con motivo, para cobrar otro valor.
create or replace function web.parq_pagar_mes(p_id uuid, p_placa text, p_meses int, p_vence date, p_esperado bigint, p_medio text,
  p_gerencia boolean default false, p_valor bigint default null, p_motivo text default '')
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; x web.parq_mensualidades; t web.parq_turnos; v_total bigint; v_base date; v_dia int; v_hasta date;
  jefe boolean := web.es_jefe('parqueadero'); v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into m from web.parq_mensuales where placa = web.parq_placa(p_placa) for update;
  if not found then raise exception 'YA_NO_ES_MENSUAL'; end if;
  select * into x from web.parq_mensualidades where id = p_id;
  if found then -- el celular repitió el envío
    if x.creado_por = auth.uid() and x.placa = m.placa then return m; end if;
    raise exception 'REPETIDO';
  end if;
  if p_meses is null or p_meses not between 1 and 12 then raise exception 'MESES_NO_VALIDOS'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
  if m.vence is distinct from p_vence then raise exception 'PAGO_CAMBIO'; end if;
  if coalesce(p_gerencia, false) then
    if not jefe then raise exception 'SIN_PERMISO'; end if;
  else
    select * into t from web.parq_turnos where cerrado_en is null for share; -- que no lo cierren a mitad
    if not found then raise exception 'SIN_TURNO'; end if;
    if t.abierto_por is distinct from auth.uid() and not jefe then raise exception 'TURNO_DE_OTRO'; end if;
  end if;
  select p_meses * coalesce(m.valor_mes, f.valor_mes) into v_total from web.parq_tarifas f where f.vehiculo = m.vehiculo;
  if p_valor is not null then
    if not jefe then raise exception 'SIN_PERMISO'; end if;
    if p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
    if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  else
    if v_total is null then raise exception 'FALTA_VALOR_MES'; end if;
    if p_esperado is distinct from v_total then raise exception 'VALOR_CAMBIO'; end if;
    v := '';
  end if;
  v_base := coalesce(m.vence, web.parq_hoy());
  v_dia := coalesce(m.dia_pago, extract(day from v_base)::int);
  v_hasta := web.parq_mas_meses(v_base, p_meses, v_dia);
  insert into web.parq_mensualidades (id, placa, empresa, meses, valor, calculado, medio, gerencia, turno_id, vence_antes, dia_antes,
    plazo_antes, hasta, motivo, creado_por, creado_por_nombre)
  values (p_id, m.placa, m.empresa, p_meses, coalesce(p_valor, v_total), v_total, p_medio, t.id is null, t.id, m.vence, m.dia_pago,
    m.plazo, v_hasta, v, auth.uid(), web.parq_yo());
  update web.parq_mensuales set vence = v_hasta, dia_pago = v_dia, plazo = null where placa = m.placa returning * into m;
  return m;
end;
$$;

-- ---------- Anular un pago (solo jefes; el último de la placa) ----------
create or replace function web.parq_anular_mes(p_id uuid, p_motivo text) returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; x web.parq_mensualidades; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into x from web.parq_mensualidades where id = p_id;
  if not found then raise exception 'NO_EXISTE'; end if;
  select * into m from web.parq_mensuales where placa = x.placa for update;
  perform 1 from web.parq_turnos where id = x.turno_id for share; -- que no lo cierren a mitad
  select * into x from web.parq_mensualidades where id = p_id for update;
  if x.anulado then return m; end if;
  if exists (select 1 from web.parq_mensualidades y where y.placa = x.placa and not y.anulado and y.creado_en > x.creado_en) then
    raise exception 'ANULE_EL_ULTIMO';
  end if;
  update web.parq_mensualidades set anulado = true, anulado_por = web.parq_yo(), anulado_motivo = v where id = p_id;
  -- Si un jefe cambió la fecha después de este pago, se respeta
  if m.placa is not null and m.vence = x.hasta then
    update web.parq_mensuales set vence = x.vence_antes, dia_pago = x.dia_antes, plazo = x.plazo_antes where placa = m.placa returning * into m;
  end if;
  perform web.parq_anotar('anular mensualidad', p_id::text, v, to_jsonb(x), to_jsonb(m));
  return m;
end;
$$;

-- ---------- Dar plazo (solo jefes; sin fecha = quitarlo) ----------
create or replace function web.parq_dar_plazo(p_placa text, p_hasta date) returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; antes jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_hasta < web.parq_hoy() then raise exception 'PLAZO_NO_VALIDO'; end if;
  select * into m from web.parq_mensuales where placa = web.parq_placa(p_placa) for update;
  if not found then raise exception 'YA_NO_ES_MENSUAL'; end if;
  antes := to_jsonb(m);
  update web.parq_mensuales set plazo = p_hasta where placa = m.placa returning * into m;
  perform web.parq_anotar('dar plazo', m.placa, null, antes, to_jsonb(m));
  return m;
end;
$$;

-- ---------- Guardar la placa con sus datos de pago (solo jefes) ----------
create or replace function web.parq_guardar_mensual_pago(p_placa text, p_empresa text, p_convertir boolean, p_vehiculo text, p_vence date, p_valor bigint)
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; antes jsonb;
begin
  if p_vehiculo is null or p_vehiculo not in ('carro', 'moto', 'mula', 'trailer') then raise exception 'FALTA_TIPO'; end if;
  if p_valor <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  m := web.parq_guardar_mensual(p_placa, p_empresa, p_convertir); -- revisa el permiso
  antes := to_jsonb(m);
  update web.parq_mensuales set vehiculo = p_vehiculo, valor_mes = p_valor, vence = p_vence,
    dia_pago = case when vence is distinct from p_vence then extract(day from p_vence)::int else dia_pago end,
    plazo = case when vence is distinct from p_vence then null else plazo end
  where placa = m.placa returning * into m;
  if to_jsonb(m) is distinct from antes then perform web.parq_anotar('datos de pago mensual', m.placa, null, antes, to_jsonb(m)); end if;
  return m;
end;
$$;

-- ---------- Tarifas: ahora también el mes ----------
create or replace function web.parq_guardar_tarifas_tipos(p_tarifas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x record; antes jsonb; despues jsonb;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  select jsonb_agg(to_jsonb(t)) into antes from web.parq_tarifas t;
  for x in select * from jsonb_to_recordset(p_tarifas) as r(vehiculo text, dia bigint, hora bigint, mes bigint) loop
    if x.dia is null or x.dia <= 0 or x.mes <= 0 or (x.vehiculo <> 'objeto' and (x.hora is null or x.hora <= 0)) then raise exception 'VALOR_NO_VALIDO'; end if;
    update web.parq_tarifas set valor_dia = x.dia, valor_hora = case when x.vehiculo = 'objeto' then null else x.hora end,
      valor_mes = case when x.vehiculo = 'objeto' then null else coalesce(x.mes, valor_mes) end, actualizado_en = now()
    where vehiculo = x.vehiculo;
    if not found then raise exception 'FALTA_TIPO'; end if;
  end loop;
  select jsonb_agg(to_jsonb(t)) into despues from web.parq_tarifas t;
  perform web.parq_anotar('cambiar tarifas', null, null, antes, despues);
  return despues;
end;
$$;

-- ---------- Cuentas del turno: carros y mensualidades ----------
create or replace function web.parq_cuentas(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with cobros as (
    select cobrado, medio from web.parq_estadias where turno_id = p_turno and estado = 'cerrada' and not cobro_anulado
    union all
    select valor, medio from web.parq_mensualidades where turno_id = p_turno and not anulado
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
  )
  select jsonb_build_object('efectivo', c.ef, 'transferencias', c.tr, 'tarjeta', c.tj, 'carros_tj', c.ntj, 'carros_ef', c.nef, 'carros_tr', c.ntr,
    'gastos', g.total, 'debe', c.ef - g.total, 'lista', g.lista) from c, g;
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_mas_meses(date, int, int), web.parq_cuentas(uuid), web.parq_guardar_tarifas_tipos(jsonb),
  web.parq_pagar_mes(uuid, text, int, date, bigint, text, boolean, bigint, text), web.parq_anular_mes(uuid, text),
  web.parq_dar_plazo(text, date), web.parq_guardar_mensual_pago(text, text, boolean, text, date, bigint)
  from public, anon, authenticated;
grant execute on function
  web.parq_guardar_tarifas_tipos(jsonb),
  web.parq_pagar_mes(uuid, text, int, date, bigint, text, boolean, bigint, text), web.parq_anular_mes(uuid, text),
  web.parq_dar_plazo(text, date), web.parq_guardar_mensual_pago(text, text, boolean, text, date, bigint)
  to authenticated;

notify pgrst, 'reload schema';
