-- ============================================================
-- Servisol Group · Parqueadero: blindaje de cobros, abonos, permisos y consumo.
-- Ejecutar DESPUÉS de 58. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 08, 09, 10, 11, 14, 16, 33 o del 19 al 27 (parqueadero), ejecute también este al final.
--
--   * Salida: cobrar menos de lo calculado vuelve a ser solo de jefes (se había perdido en el 27).
--   * Abonos: no pasan del saldo, no se duplican, entran a la caja del turno o los recibe gerencia,
--     y se anulan con motivo (no se borran).
--   * Crédito: el empleado solo registra placas autorizadas para esa empresa. Las que ya habían
--     entrado a crédito quedan autorizadas. Si registra un jefe, la placa queda autorizada.
--   * Empresas: sin espacios de más ni repetidas por mayúsculas.
--   * Quitar un gasto pide motivo.
--   * El empleado ya no lee por fuera de la pantalla NIT, teléfonos, valores, saldos ni pagos de gerencia.
--   * La foto reemplazada de una mensualidad se puede borrar del almacenamiento.
-- No toca parq_agenda, parq_horarios ni sus funciones.
-- ============================================================

-- ---------- Nombre de empresa sin espacios de más (interna) ----------
create or replace function web.parq_empresa(p text) returns text
language sql immutable set search_path = '' as $$
  select left(trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), 80);
$$;

-- ============================================================
-- 1 · Tablas
-- ============================================================

-- ---------- Placas autorizadas de cada empresa a crédito ----------
create table if not exists web.parq_empresas_credito_placas (
  empresa_credito_id uuid not null references web.parq_empresas_credito(id) on delete cascade,
  placa              text not null check (placa ~ '^[A-Z0-9]{3,9}$'),
  activa             boolean not null default true,   -- false = se quitó; si se repite este archivo no vuelve
  creado_en          timestamptz not null default now(),
  creado_por         uuid,
  creado_por_nombre  text not null default '',
  primary key (empresa_credito_id, placa)
);
alter table web.parq_empresas_credito_placas enable row level security;
revoke all on web.parq_empresas_credito_placas from public, anon, authenticated; -- solo por las funciones

insert into web.parq_empresas_credito_placas (empresa_credito_id, placa, creado_por_nombre)
  select distinct e.empresa_credito_id, e.placa, 'Historial'
  from web.parq_estadias e
  where e.empresa_credito_id is not null and e.tipo = 'credito' and e.estado <> 'anulada'
on conflict (empresa_credito_id, placa) do nothing;

-- ---------- Abonos: quién recibió la plata y si se anuló ----------
-- Los abonos que ya existen quedan como recibidos por gerencia: ninguna caja cambia.
alter table web.parq_abonos add column if not exists recibido_en text not null default 'gerencia';
alter table web.parq_abonos add column if not exists turno_id uuid references web.parq_turnos(id);
alter table web.parq_abonos add column if not exists estado text not null default 'activo';
alter table web.parq_abonos add column if not exists anulado_en timestamptz;
alter table web.parq_abonos add column if not exists anulado_por uuid;
alter table web.parq_abonos add column if not exists anulado_por_nombre text not null default '';
alter table web.parq_abonos add column if not exists motivo_anulacion text not null default '';
alter table web.parq_abonos drop constraint if exists parq_abonos_recibido_check;
alter table web.parq_abonos add constraint parq_abonos_recibido_check
  check (recibido_en in ('gerencia', 'caja') and (recibido_en = 'caja') = (turno_id is not null));
alter table web.parq_abonos drop constraint if exists parq_abonos_estado_check;
alter table web.parq_abonos add constraint parq_abonos_estado_check
  check (estado in ('activo', 'anulado') and (estado = 'activo' or (anulado_en is not null and length(motivo_anulacion) >= 3)));
create index if not exists parq_abonos_turno on web.parq_abonos (turno_id) where turno_id is not null;

-- ---------- Empresas a crédito: limpiar nombres y no dejar repetir ----------
do $$
declare x record; n int;
begin
  for x in select id, nombre from web.parq_empresas_credito where nombre <> web.parq_empresa(nombre) loop
    if not exists (select 1 from web.parq_empresas_credito y where y.id <> x.id and lower(web.parq_empresa(y.nombre)) = lower(web.parq_empresa(x.nombre))) then
      update web.parq_empresas_credito set nombre = web.parq_empresa(x.nombre) where id = x.id;
    end if;
  end loop;
  select count(*) into n from (select 1 from web.parq_empresas_credito group by lower(web.parq_empresa(nombre)) having count(*) > 1) r;
  if n = 0 then
    create unique index if not exists parq_empresas_credito_nombre_unico on web.parq_empresas_credito (lower(web.parq_empresa(nombre)));
  else
    raise warning 'Hay % empresas a crédito repetidas: no se unen solas porque tienen deuda. Vea la última consulta.', n;
  end if;
end $$;

-- ---------- Mensuales: la misma empresa, escrita siempre igual ----------
drop trigger if exists parq_mensuales_empresa on web.parq_mensuales;
-- Lo que ya está: gana la forma más usada. Queda anotado cómo estaba.
do $$
declare cambios jsonb;
begin
  with formas as (
    select lower(web.parq_empresa(empresa)) k, web.parq_empresa(empresa) forma, count(*) n from web.parq_mensuales group by 1, 2
  ), gana as (
    select distinct on (k) k, forma from formas order by k, n desc, forma
  ), viejo as (
    select m.placa, m.empresa antes, g.forma despues from web.parq_mensuales m join gana g on g.k = lower(web.parq_empresa(m.empresa))
    where m.empresa <> g.forma
  ), hecho as (
    update web.parq_mensuales m set empresa = v.despues from viejo v where v.placa = m.placa returning m.placa
  )
  select jsonb_agg(to_jsonb(v)) into cambios from viejo v where v.placa in (select placa from hecho);
  if cambios is not null then
    insert into web.parq_auditoria (quien_nombre, accion, motivo, antes) values ('Archivo 59', 'unir nombres de empresa', 'Misma empresa escrita distinto', cambios);
  end if;
end $$;
create or replace function web.parq_mensual_empresa() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  new.empresa := web.parq_empresa(new.empresa);
  -- Si otra placa ya tiene esa empresa, se escribe igual
  select m.empresa into v from web.parq_mensuales m
    where m.placa <> new.placa and lower(m.empresa) = lower(new.empresa) group by m.empresa order by count(*) desc, m.empresa limit 1;
  if found then new.empresa := v; end if;
  return new;
end;
$$;
create trigger parq_mensuales_empresa before insert or update of empresa on web.parq_mensuales
  for each row execute function web.parq_mensual_empresa();

-- ============================================================
-- 2 · Crédito: empresas, placas autorizadas, abonos
-- ============================================================

create or replace function web.parq_guardar_empresa_credito(p_id uuid default null, p_nombre text default null,
  p_tarifa numeric default 0, p_contacto text default '', p_activo boolean default true)
returns web.parq_empresas_credito
language plpgsql security definer set search_path = '' as $$
declare emp web.parq_empresas_credito; v web.parq_empresas_credito; v_nombre text := web.parq_empresa(p_nombre);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if v_nombre = '' then raise exception 'FALTA_EMPRESA'; end if;
  if p_tarifa is null or p_tarifa < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  perform pg_advisory_xact_lock(hashtext('parq_empresas_credito')); -- dos personas creando la misma a la vez
  if p_id is not null then
    select * into v from web.parq_empresas_credito where id = p_id for update;
    if not found then raise exception 'EMPRESA_NO_VALIDA'; end if;
  end if;
  -- Si no le cambian el nombre, se puede editar aunque ya estuviera repetida
  if (p_id is null or lower(web.parq_empresa(v.nombre)) <> lower(v_nombre)) and exists (
    select 1 from web.parq_empresas_credito x where x.id is distinct from p_id and lower(web.parq_empresa(x.nombre)) = lower(v_nombre)) then
    raise exception 'EMPRESA_REPETIDA';
  end if;
  begin
    if p_id is not null then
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
  perform web.parq_anotar('guardar empresa a crédito', emp.id::text, null, case when p_id is null then null else to_jsonb(v) end, to_jsonb(emp));
  return emp;
end;
$$;

-- ---------- Autorizar o quitar una placa (solo jefes) ----------
create or replace function web.parq_autorizar_placa(p_empresa uuid, p_placa text, p_activa boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_placa text; antes boolean; v_si boolean := coalesce(p_activa, true);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if not exists (select 1 from web.parq_empresas_credito where id = p_empresa) then raise exception 'EMPRESA_NO_VALIDA'; end if;
  v_placa := web.parq_placa(p_placa);
  if v_placa ~ '^OBJ[0-9]{4,}$' then raise exception 'PLACA_NO_VALIDA'; end if;
  if v_si and exists (select 1 from web.parq_mensuales where placa = v_placa) then raise exception 'YA_ES_MENSUAL'; end if;
  select activa into antes from web.parq_empresas_credito_placas where empresa_credito_id = p_empresa and placa = v_placa for update;
  if antes is distinct from v_si and (antes is not null or v_si) then
    insert into web.parq_empresas_credito_placas (empresa_credito_id, placa, activa, creado_por, creado_por_nombre)
    values (p_empresa, v_placa, v_si, auth.uid(), web.parq_yo())
    on conflict (empresa_credito_id, placa) do update set activa = excluded.activa, creado_en = now(),
      creado_por = excluded.creado_por, creado_por_nombre = excluded.creado_por_nombre;
    perform web.parq_anotar(case when v_si then 'autorizar placa a crédito' else 'quitar placa a crédito' end,
      p_empresa::text, null, null, jsonb_build_object('placa', v_placa));
  end if;
  return (select coalesce(jsonb_agg(placa order by placa), '[]'::jsonb) from web.parq_empresas_credito_placas
    where empresa_credito_id = p_empresa and activa);
end;
$$;

-- ---------- Entrada: a crédito, el empleado solo con placa autorizada ----------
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
    if v_placa ~ '^OBJ[0-9]{4,}$' then raise exception 'PLACA_NO_VALIDA'; end if;
    if exists (select 1 from web.parq_mensuales where placa = v_placa) then raise exception 'YA_ES_MENSUAL'; end if;
    select * into e from web.parq_estadias where id = p_id;
    if found then
      if e.entrada_por = auth.uid() and e.placa = v_placa then return e; end if;
      raise exception 'REPETIDO';
    end if;
    if not exists (select 1 from web.parq_empresas_credito_placas where empresa_credito_id = emp.id and placa = v_placa and activa) then
      if not web.es_jefe('parqueadero') then raise exception 'PLACA_NO_AUTORIZADA'; end if;
      perform web.parq_autorizar_placa(emp.id, v_placa, true); -- la registra un jefe: queda autorizada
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

-- ---------- Lo que debe hoy una empresa (interna) ----------
create or replace function web.parq_saldo_credito(p_empresa uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(s.cobrado) from web.parq_estadias s
      where s.empresa_credito_id = p_empresa and s.estado = 'cerrada' and s.tipo = 'credito' and not s.cobro_anulado), 0)
    - coalesce((select sum(b.monto) from web.parq_abonos b where b.empresa_id = p_empresa and b.estado = 'activo'), 0);
$$;

-- ---------- Registrar un abono (solo jefes) ----------
-- p_id lo pone la pantalla al abrir la ventana: si se corta la señal y se repite, no se duplica.
-- p_recibido_en: 'caja' entra al turno abierto (con la hora de ahora); 'gerencia' no toca ninguna caja.
drop function if exists web.parq_registrar_abono(uuid, uuid, numeric, text, text, timestamptz, text);
create or replace function web.parq_registrar_abono(p_id uuid, p_empresa uuid, p_monto numeric, p_medio text,
  p_referencia text default '', p_fecha timestamptz default now(), p_observacion text default '', p_recibido_en text default 'gerencia')
returns web.parq_abonos
language plpgsql security definer set search_path = '' as $$
declare b web.parq_abonos; t web.parq_turnos; v_saldo numeric;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  perform 1 from web.parq_empresas_credito where id = p_empresa for update; -- un abono a la vez por empresa
  if not found then raise exception 'EMPRESA_NO_VALIDA'; end if;
  select * into b from web.parq_abonos where id = p_id;
  if found then -- se repitió el envío
    if b.creado_por is distinct from auth.uid() or b.empresa_id <> p_empresa then raise exception 'REPETIDO'; end if;
    if b.monto = p_monto and b.medio_pago = p_medio and b.recibido_en = p_recibido_en then return b; end if;
    raise exception 'ABONO_YA_GUARDADO'; -- el primero sí quedó, con otros datos
  end if;
  if p_id is null or p_monto is null or p_monto <= 0 or p_monto <> trunc(p_monto) then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
  if p_recibido_en is null or p_recibido_en not in ('gerencia', 'caja') then raise exception 'FALTA_QUIEN_RECIBE'; end if;
  if (p_fecha at time zone 'America/Bogota')::date > web.parq_hoy() then raise exception 'FECHA_FUTURA'; end if;
  if p_recibido_en = 'caja' then
    select * into t from web.parq_turnos where cerrado_en is null for share; -- que no lo cierren a mitad
    if not found then raise exception 'SIN_TURNO'; end if;
  end if;
  v_saldo := web.parq_saldo_credito(p_empresa);
  if p_monto > v_saldo then
    raise exception 'ABONO_MAYOR saldo=%', greatest(0, trunc(v_saldo)) using hint = 'El abono no puede pasar de lo que debe la empresa.';
  end if;
  insert into web.parq_abonos (id, empresa_id, monto, medio_pago, referencia, fecha, observacion, creado_por, creado_por_nombre, recibido_en, turno_id)
  values (p_id, p_empresa, p_monto, p_medio, left(trim(coalesce(p_referencia, '')), 100),
    case when p_recibido_en = 'caja' then now() else least(coalesce(p_fecha, now()), now()) end,
    nullif(left(trim(coalesce(p_observacion, '')), 300), ''), auth.uid(), web.parq_yo(), p_recibido_en, t.id)
  returning * into b;
  perform web.parq_anotar('registrar abono', p_id::text, null, null, to_jsonb(b));
  return b;
end;
$$;

-- ---------- Anular un abono (solo jefes, con motivo; no se borra) ----------
create or replace function web.parq_anular_abono(p_id uuid, p_motivo text) returns web.parq_abonos
language plpgsql security definer set search_path = '' as $$
declare b web.parq_abonos; antes jsonb; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into b from web.parq_abonos where id = p_id;
  if not found then raise exception 'ABONO_NO_EXISTE'; end if;
  perform 1 from web.parq_empresas_credito where id = b.empresa_id for update;
  perform 1 from web.parq_turnos where id = b.turno_id for share; -- que no lo cierren a mitad
  select * into b from web.parq_abonos where id = p_id for update;
  if b.estado = 'anulado' then return b; end if; -- se repitió el envío
  antes := to_jsonb(b);
  update web.parq_abonos set estado = 'anulado', anulado_en = now(), anulado_por = auth.uid(), anulado_por_nombre = web.parq_yo(), motivo_anulacion = v
  where id = p_id returning * into b;
  perform web.parq_anotar('anular abono', p_id::text, v, antes, to_jsonb(b));
  return b;
end;
$$;

-- ---------- Resumen e historial: ahora solo jefes ----------
create or replace function web.parq_resumen_creditos() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (with c as (
      select s.empresa_credito_id id, sum(s.cobrado)::bigint n from web.parq_estadias s
      where s.empresa_credito_id is not null and s.estado = 'cerrada' and s.tipo = 'credito' and not s.cobro_anulado group by 1
    ), a as (
      select b.empresa_id id, sum(b.monto) n from web.parq_abonos b where b.estado = 'activo' group by 1
    ), p as (
      select x.empresa_credito_id id, jsonb_agg(x.placa order by x.placa) l from web.parq_empresas_credito_placas x where x.activa group by 1
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'tarifa_credito', e.tarifa_credito, 'contacto', e.contacto,
      'activo', e.activo, 'placas', coalesce(p.l, '[]'::jsonb), 'causado', coalesce(c.n, 0), 'abonado', coalesce(a.n, 0),
      'saldo', coalesce(c.n, 0) - coalesce(a.n, 0)) order by e.nombre), '[]'::jsonb)
    from web.parq_empresas_credito e left join c on c.id = e.id left join a on a.id = e.id left join p on p.id = e.id);
end;
$$;

create or replace function web.parq_historial_credito(p_empresa uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(x.j order by (x.j->>'fecha')::timestamptz desc), '[]'::jsonb) from (
    select jsonb_build_object('tipo', 'movimiento', 'fecha', coalesce(s.salida_en, s.entrada_en), 'placa', s.placa,
      'valor', s.cobrado, 'anulado', s.cobro_anulado, 'estado', s.estado,
      'por', case when s.estado = 'abierta' then s.entrada_por_nombre else s.salida_por_nombre end) j
    from web.parq_estadias s where s.empresa_credito_id = p_empresa and s.tipo = 'credito' and s.estado <> 'anulada'
    union all
    select jsonb_build_object('tipo', 'abono', 'id', b.id, 'fecha', b.fecha, 'valor', b.monto, 'medio', b.medio_pago,
      'referencia', b.referencia, 'observacion', b.observacion, 'por', b.creado_por_nombre, 'recibido_en', b.recibido_en,
      'anulado', b.estado = 'anulado', 'anulado_por', b.anulado_por_nombre, 'motivo_anulacion', b.motivo_anulacion) j
    from web.parq_abonos b where b.empresa_id = p_empresa
  ) x);
end;
$$;

-- ============================================================
-- 3 · Salida, caja y gastos
-- ============================================================

-- ---------- Salida: cobrar menos de lo calculado (o $ 0), solo jefes y con motivo ----------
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
    if (r.total is null or p_valor < r.total) and not web.es_jefe('parqueadero') then raise exception 'SOLO_JEFE_MENOS'; end if;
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

-- ---------- Cuentas del turno: carros, mensualidades y abonos recibidos en la caja ----------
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
  )
  select jsonb_build_object('efectivo', c.ef, 'transferencias', c.tr, 'tarjeta', c.tj, 'carros_tj', c.ntj, 'carros_ef', c.nef, 'carros_tr', c.ntr,
    'abonos', (select coalesce(sum(cobrado), 0)::bigint from ab), 'abonos_n', (select count(*) from ab),
    'gastos', g.total, 'debe', c.ef - g.total, 'lista', g.lista) from c, g;
$$;

-- ---------- Quitar un gasto: con motivo ----------
drop function if exists web.parq_quitar_gasto(uuid);
create or replace function web.parq_quitar_gasto(p_id uuid, p_motivo text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; g web.parq_gastos; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'TURNO_DE_OTRO'; end if;
  delete from web.parq_gastos where id = p_id and turno_id = t.id returning * into g;
  if found then perform web.parq_anotar('quitar gasto', p_id::text, v, to_jsonb(g), null); end if;
  return web.parq_turno();
end;
$$;

-- ============================================================
-- 4 · Lo que ve cada quien
-- ============================================================

-- Una ficha mensual sin los datos que el empleado no debe ver (interna)
create or replace function web.parq_mensual_para(m web.parq_mensuales) returns web.parq_mensuales
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then
    m.nit := ''; m.tel_cliente := ''; m.conductor := ''; m.tel_conductor := ''; m.nota := '';
    m.ingreso := null; m.valor_mes := null; m.actualizado_por := null;
  end if;
  return m;
end;
$$;

-- ---------- Listas que cambian poco. p_que: las partes que se piden; null = todas ----------
-- Jefes: completas. Empleado: placa, empresa, tipo y si debe; tarifas del día y la hora (las del recibo);
-- empresas a crédito con sus placas autorizadas, sin tarifa ni saldo.
create or replace function web.parq_catalogo(p_que text[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare jefe boolean := web.es_jefe('parqueadero'); r jsonb := '{}'::jsonb; hoy date := web.parq_hoy();
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_que is null or 'mensuales' = any (p_que) then
    r := r || jsonb_build_object('mensuales', (select coalesce(jsonb_agg(case when jefe then to_jsonb(m) - 'actualizado_en' - 'actualizado_por'
        else jsonb_build_object('placa', m.placa, 'empresa', m.empresa, 'vehiculo', m.vehiculo,
          'estado', case when m.vence is null then 'sin' when m.vence < hoy then 'debe' else 'ok' end) end order by m.placa), '[]'::jsonb)
      from web.parq_mensuales m));
  end if;
  if p_que is null or 'tarifas' = any (p_que) then
    r := r || jsonb_build_object('tarifas', (select coalesce(jsonb_agg(jsonb_build_object('vehiculo', t.vehiculo, 'valor_dia', t.valor_dia, 'valor_hora', t.valor_hora)
        || case when jefe then jsonb_build_object('valor_mes', t.valor_mes) else '{}'::jsonb end), '[]'::jsonb) from web.parq_tarifas t));
  end if;
  if p_que is null or 'creditos' = any (p_que) then
    if jefe then
      r := r || jsonb_build_object('creditos', web.parq_resumen_creditos());
    else
      r := r || jsonb_build_object('creditos', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'activo', e.activo,
          'placas', coalesce((select jsonb_agg(p.placa order by p.placa) from web.parq_empresas_credito_placas p where p.empresa_credito_id = e.id and p.activa), '[]'::jsonb))
          order by e.nombre), '[]'::jsonb) from web.parq_empresas_credito e));
    end if;
  end if;
  if jefe and (p_que is null or 'inactivos' = any (p_que)) then
    r := r || jsonb_build_object('inactivos', (select coalesce(jsonb_agg(to_jsonb(i) - 'retirado_por' order by i.placa), '[]'::jsonb) from web.parq_mensuales_inactivos i));
  end if;
  if jefe and (p_que is null or 'ultimos' = any (p_que)) then
    r := r || jsonb_build_object('ultimos', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'placa', u.placa, 'valor', u.valor, 'medio', u.medio,
        'gerencia', u.gerencia, 'creado_en', u.creado_en, 'creado_por', u.creado_por, 'creado_por_nombre', u.creado_por_nombre,
        'foto', u.foto, 'foto_por', u.foto_por, 'foto_en', u.foto_en, 'grupo', u.grupo)), '[]'::jsonb) from web.parq_ultimos_pagos() u));
  end if;
  return r;
end;
$$;

-- ---------- Lo necesario para cobrar una mensualidad, al momento de cobrarla ----------
-- Una placa o las de una empresa. El empleado, solo con su turno abierto.
create or replace function web.parq_para_cobrar(p_placa text default null, p_empresa text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t web.parq_turnos; v_placa text;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if not web.es_jefe('parqueadero') then
    select * into t from web.parq_turnos where cerrado_en is null;
    if not found then raise exception 'SIN_TURNO'; end if;
    if t.abierto_por is distinct from auth.uid() then raise exception 'TURNO_DE_OTRO'; end if;
  end if;
  if p_placa is not null then v_placa := web.parq_placa(p_placa);
  elsif web.parq_empresa(p_empresa) = '' then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('placa', m.placa, 'empresa', m.empresa, 'vehiculo', m.vehiculo, 'vence', m.vence,
      'dia_pago', m.dia_pago, 'plazo', m.plazo, 'valor_mes', coalesce(m.valor_mes, f.valor_mes)) order by m.placa), '[]'::jsonb)
    from web.parq_mensuales m left join web.parq_tarifas f on f.vehiculo = m.vehiculo
    where case when v_placa is not null then m.placa = v_placa else lower(web.parq_empresa(m.empresa)) = lower(web.parq_empresa(p_empresa)) end);
end;
$$;

-- ---------- Pagar: igual que antes, pero al empleado no se le devuelven NIT, teléfonos ni valores ----------
create or replace function web.parq_pagar_mes_foto(p_id uuid, p_placa text, p_meses int, p_vence date, p_esperado bigint, p_medio text,
  p_foto text, p_gerencia boolean default false, p_valor bigint default null, p_motivo text default '')
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; x web.parq_mensualidades;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_foto is null or p_foto = '' then raise exception 'FALTA_FOTO'; end if;
  select * into x from web.parq_mensualidades where id = p_id;
  if found and x.creado_por = auth.uid() and x.foto = p_foto then -- el celular repitió el envío
    select * into m from web.parq_mensuales where placa = x.placa;
    if found then return web.parq_mensual_para(m); end if;
  end if;
  if not web.parq_foto_valida(p_id, p_foto, false) then raise exception 'FOTO_NO_VALIDA'; end if;
  m := web.parq_pagar_mes(p_id, p_placa, p_meses, p_vence, p_esperado, p_medio, p_gerencia, p_valor, p_motivo);
  update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = p_id;
  return web.parq_mensual_para(m);
end;
$$;

create or replace function web.parq_pagar_grupo(p_grupo uuid, p_items jsonb, p_pagado bigint, p_medio text, p_foto text, p_gerencia boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare it jsonb; m web.parq_mensuales; v_total bigint := 0; v_empresa text; out jsonb := '[]'::jsonb; n int; v_valor bigint;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_foto is null or p_foto = '' then raise exception 'FALTA_FOTO'; end if;
  -- El celular repitió el envío: se devuelve lo que ya quedó guardado
  if exists (select 1 from web.parq_mensualidades where grupo = p_grupo) then
    if exists (select 1 from web.parq_mensualidades where grupo = p_grupo and (creado_por is distinct from auth.uid() or foto is distinct from p_foto)) then
      raise exception 'REPETIDO';
    end if;
    for m in select * from web.parq_mensuales x where x.placa in (select placa from web.parq_mensualidades where grupo = p_grupo) order by placa loop
      out := out || to_jsonb(web.parq_mensual_para(m));
    end loop;
    return out;
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'FALTAN_CARROS'; end if;
  n := jsonb_array_length(p_items);
  if n < 1 then raise exception 'FALTAN_CARROS'; end if;
  if n > 40 then raise exception 'DEMASIADOS_CARROS'; end if;
  if (select count(distinct web.parq_placa(e->>'placa')) from jsonb_array_elements(p_items) e) <> n then raise exception 'PLACA_REPETIDA'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where e ? 'valor' and jsonb_typeof(e->'valor') <> 'null') and not web.es_jefe('parqueadero') then
    raise exception 'SIN_PERMISO';
  end if;
  if not web.parq_foto_valida(p_grupo, p_foto, false) then raise exception 'FOTO_NO_VALIDA'; end if;
  if p_pagado is null or p_pagado <> (select sum(coalesce((e->>'valor')::bigint, (e->>'esperado')::bigint)) from jsonb_array_elements(p_items) e) then
    raise exception 'PAGO_NO_CUADRA';
  end if;

  for it in select e from jsonb_array_elements(p_items) e order by web.parq_placa(e->>'placa') loop -- siempre en el mismo orden: sin bloqueos cruzados
    v_valor := (it->>'valor')::bigint;
    -- con otro valor, parq_pagar_mes revisa que sea jefe, que el valor no sea negativo y que haya motivo
    m := web.parq_pagar_mes((it->>'id')::uuid, it->>'placa', (it->>'meses')::int, nullif(it->>'vence', '')::date, (it->>'esperado')::bigint,
      p_medio, p_gerencia, v_valor, coalesce(it->>'motivo', ''));
    if v_empresa is null then v_empresa := m.empresa; end if;
    update web.parq_mensualidades set grupo = p_grupo, foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = (it->>'id')::uuid;
    v_total := v_total + coalesce(v_valor, (it->>'esperado')::bigint);
    out := out || to_jsonb(web.parq_mensual_para(m));
  end loop;
  perform web.parq_anotar('pago de varios carros', p_grupo::text, null, null,
    jsonb_build_object('empresa', v_empresa, 'carros', n, 'valor', v_total, 'placas', (select jsonb_agg(e->>'placa') from jsonb_array_elements(p_items) e),
      'otro_valor', (select jsonb_agg(jsonb_build_object('placa', e->>'placa', 'valor', (e->>'valor')::bigint, 'motivo', e->>'motivo'))
                     from jsonb_array_elements(p_items) e where e ? 'valor' and jsonb_typeof(e->'valor') <> 'null')));
  return out;
end;
$$;

-- ============================================================
-- 5 · Lectura directa (RLS): permisos una vez por consulta, no fila por fila
-- ============================================================

-- Los turnos que abrió quien pregunta
create or replace function web.parq_mis_turnos_caja() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}'::uuid[]) from web.parq_turnos where abierto_por = auth.uid();
$$;

drop policy if exists parq_estadias_turno_leer on web.parq_estadias;
drop policy if exists parq_estadias_leer on web.parq_estadias;
create policy parq_estadias_leer on web.parq_estadias for select to authenticated using (
  (select web.es_jefe('parqueadero'))
  or ((select web.parq_puede()) and (estado = 'abierta' or salida_por = (select auth.uid()) or turno_id = any ((select web.parq_mis_turnos_caja())::uuid[]))));

-- Fichas, tarifas, empresas y abonos: solo jefes. El empleado recibe lo suyo por parq_catalogo y parq_para_cobrar.
drop policy if exists parq_mensuales_leer on web.parq_mensuales;
create policy parq_mensuales_leer on web.parq_mensuales for select to authenticated using ((select web.es_jefe('parqueadero')));
drop policy if exists parq_mensuales_inactivos_leer on web.parq_mensuales_inactivos;
create policy parq_mensuales_inactivos_leer on web.parq_mensuales_inactivos for select to authenticated using ((select web.es_jefe('parqueadero')));
drop policy if exists parq_tarifas_leer on web.parq_tarifas;
create policy parq_tarifas_leer on web.parq_tarifas for select to authenticated using ((select web.es_jefe('parqueadero')));
drop policy if exists parq_empresas_credito_leer on web.parq_empresas_credito;
create policy parq_empresas_credito_leer on web.parq_empresas_credito for select to authenticated using ((select web.es_jefe('parqueadero')));
drop policy if exists parq_abonos_leer on web.parq_abonos;
create policy parq_abonos_leer on web.parq_abonos for select to authenticated using ((select web.es_jefe('parqueadero')));
drop policy if exists parq_auditoria_leer on web.parq_auditoria;
create policy parq_auditoria_leer on web.parq_auditoria for select to authenticated using ((select web.es_jefe('parqueadero')));

-- Pagos: el empleado ve los que entraron a una caja; los que recibió gerencia, no
drop policy if exists parq_mensualidades_leer on web.parq_mensualidades;
create policy parq_mensualidades_leer on web.parq_mensualidades for select to authenticated
  using ((select web.es_jefe('parqueadero')) or ((select web.parq_puede()) and not gerencia));

-- parq_config ya no la lee nadie (las tarifas viven en parq_tarifas). La tabla se deja: el archivo 16 la usa si se repite.
drop policy if exists parq_config_leer on web.parq_config;
revoke all on web.parq_config from public, anon, authenticated;
-- Función vieja que ninguna pantalla llama
drop function if exists web.parq_entrada_antes(uuid, text, text, text, timestamptz, text);

-- ============================================================
-- 6 · Fotos: borrar la que se reemplazó
-- ============================================================

-- Solo una foto que ya fue reemplazada, que ningún pago usa, y solo quien la reemplazó o un jefe
create or replace function web.parq_foto_borrable(p_nombre text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from web.parq_mensualidades where foto = p_nombre)
    and exists (select 1 from web.parq_auditoria a where a.accion = 'foto de mensualidad' and a.antes->>'foto' = p_nombre
      and (a.quien = auth.uid() or web.es_jefe('parqueadero')));
$$;
create index if not exists parq_auditoria_foto on web.parq_auditoria ((antes->>'foto')) where accion = 'foto de mensualidad';
create index if not exists parq_mensualidades_foto_buscar on web.parq_mensualidades (foto) where foto is not null;

drop policy if exists parq_comprobantes_subir on storage.objects;
create policy parq_comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'parq-comprobantes' and (select web.parq_puede())
    and name ~ '^pagos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-[0-9a-z]{1,12})?\.jpg$');
drop policy if exists parq_comprobantes_ver on storage.objects;
create policy parq_comprobantes_ver on storage.objects for select to authenticated
  using (bucket_id = 'parq-comprobantes' and (select web.parq_puede())
    and ((select web.es_jefe('parqueadero')) or owner_id = (select auth.uid())::text or web.parq_foto_mia(name) or web.parq_foto_borrable(name)));
drop policy if exists parq_comprobantes_borrar on storage.objects;
create policy parq_comprobantes_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'parq-comprobantes' and (select web.parq_puede()) and web.parq_foto_borrable(name));

-- ============================================================
-- 7 · Quién puede llamar cada función
-- ============================================================
revoke all on function
  web.parq_empresa(text), web.parq_mensual_empresa(), web.parq_saldo_credito(uuid), web.parq_mensual_para(web.parq_mensuales), web.parq_cuentas(uuid),
  web.parq_guardar_empresa_credito(uuid, text, numeric, text, boolean), web.parq_autorizar_placa(uuid, text, boolean),
  web.parq_entrar(uuid, text, text, text, text, text, uuid), web.parq_salida(uuid, bigint, text, bigint, text),
  web.parq_registrar_abono(uuid, uuid, numeric, text, text, timestamptz, text, text), web.parq_anular_abono(uuid, text),
  web.parq_resumen_creditos(), web.parq_historial_credito(uuid), web.parq_quitar_gasto(uuid, text),
  web.parq_catalogo(text[]), web.parq_para_cobrar(text, text), web.parq_mis_turnos_caja(), web.parq_foto_borrable(text),
  web.parq_pagar_mes_foto(uuid, text, int, date, bigint, text, text, boolean, bigint, text),
  web.parq_pagar_grupo(uuid, jsonb, bigint, text, text, boolean)
  from public, anon, authenticated;
grant execute on function
  web.parq_guardar_empresa_credito(uuid, text, numeric, text, boolean), web.parq_autorizar_placa(uuid, text, boolean),
  web.parq_entrar(uuid, text, text, text, text, text, uuid), web.parq_salida(uuid, bigint, text, bigint, text),
  web.parq_registrar_abono(uuid, uuid, numeric, text, text, timestamptz, text, text), web.parq_anular_abono(uuid, text),
  web.parq_resumen_creditos(), web.parq_historial_credito(uuid), web.parq_quitar_gasto(uuid, text),
  web.parq_catalogo(text[]), web.parq_para_cobrar(text, text), web.parq_mis_turnos_caja(), web.parq_foto_borrable(text),
  web.parq_pagar_mes_foto(uuid, text, int, date, bigint, text, text, boolean, bigint, text),
  web.parq_pagar_grupo(uuid, jsonb, bigint, text, text, boolean)
  to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- Comprobación: la columna "bien" debe decir true en todas las filas
-- ============================================================
select * from (values
  ('1 cobrar menos: solo jefes', (select prosrc like '%SOLO_JEFE_MENOS%' from pg_proc where oid = 'web.parq_salida(uuid,bigint,text,bigint,text)'::regprocedure), ''),
  ('2 abonos: columnas nuevas', (select count(*) = 7 from information_schema.columns where table_schema = 'web' and table_name = 'parq_abonos'
      and column_name in ('recibido_en', 'turno_id', 'estado', 'anulado_en', 'anulado_por', 'anulado_por_nombre', 'motivo_anulacion')), ''),
  ('3 una sola función de abono y una de gasto', (select count(*) = 2 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'web' and p.proname in ('parq_registrar_abono', 'parq_quitar_gasto')), ''),
  ('4 placas con historial a crédito, cargadas', (select not exists (select 1 from web.parq_estadias e where e.tipo = 'credito' and e.estado <> 'anulada' and e.empresa_credito_id is not null
      and not exists (select 1 from web.parq_empresas_credito_placas p where p.empresa_credito_id = e.empresa_credito_id and p.placa = e.placa))),
    (select count(*)::text || ' placas' from web.parq_empresas_credito_placas)),
  ('5 empresas a crédito sin repetir', (select to_regclass('web.parq_empresas_credito_nombre_unico') is not null),
    (select coalesce(string_agg(n, ' | '), '') from (select string_agg(nombre, ' = ') n from web.parq_empresas_credito group by lower(web.parq_empresa(nombre)) having count(*) > 1) r)),
  ('6 ocho reglas de lectura, con (select ...)', (select count(*) = 8 and bool_and(qual ~* 'select web\.es_jefe') from pg_policies where schemaname = 'web' and tablename like 'parq\_%'), ''),
  ('7 nadie escribe directo en las tablas', (select not exists (select 1 from information_schema.role_table_grants where table_schema = 'web' and table_name like 'parq\_%'
      and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type <> 'SELECT')), ''),
  ('8 sin sesión no se puede llamar nada', (select not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'web'
      and p.proname in ('parq_catalogo', 'parq_para_cobrar', 'parq_anular_abono', 'parq_registrar_abono', 'parq_autorizar_placa', 'parq_salida', 'parq_entrar')
      and has_function_privilege('anon', p.oid, 'execute'))), ''),
  ('9 fotos: subir, ver y borrar la reemplazada', (select count(*) = 3 from pg_policies where schemaname = 'storage' and policyname like 'parq\_comprobantes\_%'), '')
) as t(revision, bien, detalle);
