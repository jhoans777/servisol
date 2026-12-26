-- ============================================================
-- Servisol Group · 90 · Parqueadero: transferencias a la vista del gerente, saldos que se corrigen solos y ayudas al empleado
-- Va después del 89. Se puede repetir; no borra datos. Córralo ANTES de publicar la página.
--
--   1. Transferencias: al cobrar se guarda la referencia del comprobante y el gerente marca si la plata llegó al banco.
--   2. Corregir un cobro de un turno ya cerrado corrige también lo que debe el empleado.
--   3. Un mensual que se deja inactivo estando adentro paga como diario desde el día siguiente al último pagado.
--   4. Nómina: compara el horario con quién abrió el turno de verdad.
--   5. Quien llega en la última media hora abre su propio turno, aunque no tenga horario puesto.
--   6. Si el relevo no llega, el que sale puede seguir cobrando 30 minutos más.
--   7. El empleado corrige lo suyo durante 10 minutos (placa, vehículo, medio de pago), con registro.
--   8. Ayudas: cliente conocido, «salió y volvió a entrar» y cambiar la placa de un mensual.
-- ============================================================
begin;

do $$ begin
  if to_regprocedure('web.parq_sin_senal(jsonb)') is null or to_regprocedure('web.parq_reporte(date,date)') is null then
    raise exception 'Primero instale los archivos 86 y 89';
  end if;
end $$;

alter table web.parq_estadias add column if not exists referencia text not null default '' check (length(referencia) <= 40);
alter table web.parq_estadias add column if not exists pago_estado text check (pago_estado in ('llego', 'no_llego'));
alter table web.parq_estadias add column if not exists pago_por text not null default '';
alter table web.parq_estadias add column if not exists pago_en timestamptz;
alter table web.parq_estadias add column if not exists cobra_desde timestamptz;   -- mensual que dejó de serlo estando adentro
alter table web.parq_estadias add column if not exists registrada_en timestamptz; -- hora real del registro: la de entrada se puede cambiar
alter table web.parq_estadias alter column registrada_en set default now();
alter table web.parq_mensualidades add column if not exists pago_estado text check (pago_estado in ('llego', 'no_llego'));
alter table web.parq_mensualidades add column if not exists pago_por text not null default '';
alter table web.parq_mensualidades add column if not exists pago_en timestamptz;

-- ---------- 1 · Transferencias ----------
-- La misma salida de siempre, y además la referencia. Si la página vieja no la manda, funciona igual
drop function if exists web.parq_salida(uuid, bigint, text, bigint, text);
CREATE OR REPLACE FUNCTION web.parq_salida(p_id uuid, p_esperado bigint DEFAULT NULL::bigint, p_medio text DEFAULT NULL::text, p_valor bigint DEFAULT NULL::bigint, p_motivo text DEFAULT NULL::text, p_referencia text DEFAULT NULL::text)
 RETURNS web.parq_estadias
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    referencia = case when p_medio = 'Transferencia' then left(trim(coalesce(p_referencia, '')), 40) else '' end,
    corregido = (p_valor is not null)
  where id = p_id returning * into e;
  if p_valor is not null then
    perform web.parq_anotar('cobro con otro valor', p_id::text, trim(p_motivo), antes, to_jsonb(e));
  end if;
  return e;
end;
$function$;
CREATE OR REPLACE FUNCTION web.parq_sin_senal(p_op jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s web.sin_senal; e web.parq_estadias; t web.parq_turnos; c web.parq_tarifas; r record; antes jsonb;
  v_id uuid; v_est uuid; v_tipo text := p_op->>'tipo'; v_hecho timestamptz; v_en timestamptz; v_origen text := p_op->>'origen';
  v_codigo text := nullif(p_op->>'codigo', ''); v_cobro bigint; v_ced text; v_nom text; v_error text; v_guardada boolean := false;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if jsonb_typeof(p_op) is distinct from 'object' or length(p_op::text) > 4000 then raise exception 'DATOS_NO_VALIDOS'; end if;
  begin
    v_id := (p_op->>'id')::uuid; v_est := (p_op->>'estadia')::uuid; v_hecho := (p_op->>'hecho')::timestamptz;
  exception when data_exception then raise exception 'DATOS_NO_VALIDOS';
  end;
  if v_id is null or v_est is null or v_hecho is null or v_tipo is null or v_tipo not in ('entrada', 'salida')
    or v_origen is null or v_origen not in ('turno', 'administracion') or (v_codigo is not null and v_codigo !~ '^OFF-[A-Z0-9]{4}$') then raise exception 'DATOS_NO_VALIDOS'; end if;

  -- El mismo envío dos veces a la vez: el segundo espera y encuentra el primero
  perform pg_advisory_xact_lock(hashtextextended('sin_senal:' || v_id::text, 0));
  select * into s from web.sin_senal where punto = 'parqueadero' and id = v_id;
  if found then
    if s.usuario_id <> auth.uid() then raise exception 'REPETIDO'; end if;
    select * into e from web.parq_estadias where id = v_est;
    return jsonb_build_object('estado', case when s.estado = 'revision' and not coalesce((s.datos->>'guardada')::boolean, false) then 'revision' else 'recibida' end,
      'error', s.error, 'estadia', case when e.id is not null then to_jsonb(e) end);
  end if;

  begin
    if v_hecho > now() + interval '5 minutes' then raise exception 'HECHO_FUTURO'; end if;
    if v_hecho < now() - interval '7 days' then raise exception 'HECHO_MUY_VIEJO'; end if;
    v_en := least(v_hecho, now());

    -- En qué turno cayó
    if v_origen = 'administracion' then
      if not web.es_jefe('parqueadero') then raise exception 'SIN_TURNO'; end if;
      perform set_config('web.parq_turno', 'admin', true);
    else
      select * into t from web.parq_turnos where id = nullif(p_op->>'turno', '')::uuid for share; -- que no lo cierren a mitad
      if t.id is null then raise exception 'SIN_TURNO'; end if;
      if not web.parq_es_parte(t.id) then raise exception 'TURNO_DE_OTRO'; end if;
      if v_en < t.abierto_en - interval '5 minutes' or v_en >= t.franja_fin + interval '30 minutes' then raise exception 'TURNO_VENCIDO'; end if;
      perform set_config('web.parq_turno', t.id::text, true);
    end if;

    if v_tipo = 'entrada' then
      if p_op->>'vehiculo' = 'objeto' then raise exception 'FALTA_TIPO'; end if;
      select * into e from web.parq_estadias where id = v_est;
      if e.id is null then
        -- Ese carro salió después de la hora de esta entrada: las horas se cruzan
        if exists (select 1 from web.parq_estadias x where x.placa = web.parq_placa(p_op->>'placa') and x.estado = 'cerrada' and x.salida_en > v_en) then raise exception 'HORA_CRUZADA'; end if;
        perform web.parq_entrar(p_id => v_est, p_vehiculo => p_op->>'vehiculo', p_placa => p_op->>'placa',
          p_nombre => coalesce(p_op->>'nombre', ''), p_telefono => coalesce(p_op->>'telefono', ''));
        update web.parq_estadias set entrada_en = v_en, codigo_sin_senal = v_codigo where id = v_est returning * into e;
      else -- la entrada sí había llegado y solo se perdió la respuesta
        if e.entrada_por is distinct from auth.uid() or e.placa <> web.parq_placa(p_op->>'placa') then raise exception 'REPETIDO'; end if;
        update web.parq_estadias set codigo_sin_senal = v_codigo where id = v_est and codigo_sin_senal is null returning * into e;
        if not found then select * into e from web.parq_estadias where id = v_est; end if;
      end if;

    else
      select * into e from web.parq_estadias where id = v_est for update;
      if e.id is null then raise exception 'NO_EXISTE'; end if;
      v_cobro := (p_op->>'cobrado')::bigint;
      if e.estado = 'cerrada' and e.salida_por = auth.uid() and abs(extract(epoch from e.salida_en - v_en)) <= 600
        and coalesce(e.cobrado, 0) = coalesce(v_cobro, 0) and e.medio is not distinct from nullif(p_op->>'medio', '') then
        null; -- la salida sí había llegado y solo se perdió la respuesta
      else
        if e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
        if e.tipo = 'credito' then raise exception 'ES_CREDITO'; end if;
        if v_en < e.entrada_en then raise exception 'HORA_CRUZADA'; end if;
        if e.tipo = 'mensual' then
          if not coalesce((p_op->>'mensual')::boolean, false) then raise exception 'ES_MENSUAL'; end if; -- se le cobró a un mensual
          update web.parq_estadias set estado = 'cerrada', salida_en = v_en, salida_por = auth.uid(), salida_por_nombre = web.parq_yo(), calculado = 0, cobrado = 0
          where id = v_est returning * into e;
        else
          if coalesce((p_op->>'mensual')::boolean, false) then raise exception 'FALTA_COBRO'; end if;
          if t.estado = 'cerrado' then raise exception 'TURNO_CERRADO'; end if; -- esa caja ya se cuadró: la plata la revisa el administrador
          if p_op->>'medio' is null or p_op->>'medio' not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
          if v_cobro is null or v_cobro < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
          v_ced := upper(regexp_replace(coalesce(p_op->>'cedula', ''), '[\s.,-]', '', 'g')); v_nom := left(trim(coalesce(p_op->>'retira', '')), 60);
          if v_ced <> '' and v_ced !~ '^[0-9A-Z]{5,15}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
          antes := to_jsonb(e);
          select * into c from web.parq_tarifas where vehiculo = e.vehiculo;
          select * into r from web.parq_cuenta(e.vehiculo, e.entrada_en, v_en, c.valor_dia, c.valor_hora);
          -- Se guarda lo que de verdad se recibió. Si la cuenta de hoy da otra cosa, queda anotado
          update web.parq_estadias set estado = 'cerrada', salida_en = v_en, salida_por = auth.uid(), salida_por_nombre = web.parq_yo(), dias = r.dias, horas = r.horas,
            valor_dia = c.valor_dia, valor_hora = c.valor_hora, calculado = r.total, cobrado = v_cobro, medio = p_op->>'medio', referencia = case when p_op->>'medio' = 'Transferencia' then left(trim(coalesce(p_op->>'referencia', '')), 40) else '' end, corregido = (v_cobro is distinct from r.total),
            recibo_perdido = recibo_perdido or v_ced <> '', retira_cedula = case when v_ced <> '' then v_ced else retira_cedula end, retira_nombre = case when v_ced <> '' then v_nom else retira_nombre end
          where id = v_est returning * into e;
          if e.corregido then perform web.parq_anotar('cobro con otro valor', v_est::text, 'Se cobró sin señal, con las tarifas guardadas en el equipo', antes, to_jsonb(e)); end if;
          if v_ced <> '' then perform web.parq_anotar('recibo perdido', v_est::text, 'Sin señal', antes, to_jsonb(e)); end if;
          -- Un empleado no puede cobrar de menos (59): la salida queda, y el administrador se entera
          if (r.total is null or v_cobro < r.total) and not web.es_jefe('parqueadero') then v_guardada := true; v_error := 'COBRO_MENOR'; end if;
        end if;
      end if;
    end if;
  exception when raise_exception or data_exception or integrity_constraint_violation then
    v_error := left(sqlerrm, 200); v_guardada := false; e := null; -- lo de este bloque se deshizo completo
  end;
  perform set_config('web.parq_turno', '', true);

  insert into web.sin_senal (punto, id, tipo, referencia, placa, codigo, usuario_id, usuario_nombre, origen, turno_id, hecho_en, datos, estado, error)
  values ('parqueadero', v_id, v_tipo, v_est::text, left(coalesce(p_op->>'placa', ''), 20), coalesce(v_codigo, ''), auth.uid(), coalesce(web.parq_yo(), ''), v_origen, left(p_op->>'turno', 80), v_hecho,
    case when v_error is null then '{}'::jsonb else (p_op - 'id') || jsonb_build_object('guardada', v_guardada) end, case when v_error is null then 'recibida' else 'revision' end, v_error);
  if v_error is not null then perform web.parq_anotar('sin señal: por revisar', v_est::text, v_error, null, p_op); end if;

  return jsonb_build_object('estado', case when v_error is null or v_guardada then 'recibida' else 'revision' end, 'error', v_error,
    'estadia', case when e.id is not null then to_jsonb(e) end);
end;
$function$;

-- Las del día de los turnos (como el Cierre del día) y las que recibió la administración ese día.
-- Un pago de varios carros es una sola transferencia. "repetida": la misma referencia ya se usó en otro cobro
create or replace function web.parq_transferencias(p_dia date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := p_dia::timestamp at time zone 'America/Bogota'; b timestamptz := (p_dia + 1)::timestamp at time zone 'America/Bogota';
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_dia is null then raise exception 'FECHAS_NO_VALIDAS'; end if;
  return (
    with t as (select id from web.parq_turnos where abierto_en >= a and abierto_en < b),
    todo as (
      select 'carro' que, e.id, e.placa, 1 carros, e.cobrado::bigint valor, e.salida_en en, e.salida_por_nombre por, e.referencia, null::text foto,
        e.pago_estado estado, e.pago_por, e.turno_id
      from web.parq_estadias e where e.estado = 'cerrada' and e.medio = 'Transferencia' and not e.cobro_anulado and e.cobrado > 0
      union all
      select 'mes', (array_agg(m.id order by m.placa))[1], min(m.placa), count(*)::int, sum(m.valor)::bigint, min(m.creado_en), min(m.creado_por_nombre), '', min(m.foto),
        min(m.pago_estado), min(m.pago_por), (array_agg(m.turno_id))[1]
      from web.parq_mensualidades m where m.medio = 'Transferencia' and not m.anulado and m.valor > 0 group by coalesce(m.grupo, m.id)
    ), dia as (
      select x.*, exists (select 1 from web.parq_estadias o where x.que = 'carro' and length(x.referencia) >= 4 and o.id <> x.id and o.estado = 'cerrada' and not o.cobro_anulado
          and o.medio = 'Transferencia' and upper(o.referencia) = upper(x.referencia)) repetida
      from todo x where x.turno_id in (select id from t) or (x.turno_id is null and x.en >= a and x.en < b)
    )
    select jsonb_build_object('lista', (select coalesce(jsonb_agg(to_jsonb(d) - 'turno_id' order by d.en desc), '[]'::jsonb) from dia d),
      'atrasadas', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(x.valor), 0), 'desde', min((x.en at time zone 'America/Bogota')::date))
        from todo x where x.estado is null and x.en < a and x.en >= greatest(a - interval '60 days', '2026-12-27 00:00-05'::timestamptz) and x.id not in (select d.id from dia d))));
end;
$$;

-- El gerente dice si la plata está en el banco. No cambia la caja ni lo cobrado. p_estado null: vuelve a quedar por revisar
create or replace function web.parq_transferencia_revisar(p_que text, p_id uuid, p_estado text) returns void
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; m web.parq_mensualidades; v_quien text := case when p_estado is null then '' else web.parq_yo() end; v_en timestamptz := case when p_estado is not null then now() end;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_estado is not null and p_estado not in ('llego', 'no_llego') then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_que = 'carro' then
    select * into e from web.parq_estadias where id = p_id and estado = 'cerrada' and medio = 'Transferencia' for update;
    if not found then raise exception 'NO_EXISTE'; end if;
    update web.parq_estadias set pago_estado = p_estado, pago_por = v_quien, pago_en = v_en where id = p_id;
    perform web.parq_anotar('revisar transferencia', p_id::text, null, jsonb_build_object('estado', e.pago_estado), jsonb_build_object('estado', p_estado));
  else
    select * into m from web.parq_mensualidades where id = p_id and medio = 'Transferencia' for update;
    if not found then raise exception 'PAGO_NO_EXISTE'; end if;
    update web.parq_mensualidades set pago_estado = p_estado, pago_por = v_quien, pago_en = v_en where id = p_id or (m.grupo is not null and grupo = m.grupo);
    perform web.parq_anotar('revisar transferencia', p_id::text, null, jsonb_build_object('estado', m.pago_estado), jsonb_build_object('estado', p_estado));
  end if;
end;
$$;

-- Si cambia el valor, el medio o la referencia, lo revisado ya no vale
create or replace function web.parq_transferencia_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.pago_estado := null; new.pago_por := ''; new.pago_en := null;
  if new.medio is distinct from 'Transferencia' then new.referencia := ''; end if;
  return new;
end;
$$;
drop trigger if exists trg_parq_transferencia_cambio on web.parq_estadias;
create trigger trg_parq_transferencia_cambio before update on web.parq_estadias for each row
  when (old.estado = 'cerrada' and (old.medio is distinct from new.medio or old.cobrado is distinct from new.cobrado or old.referencia is distinct from new.referencia))
  execute function web.parq_transferencia_cambio();

-- ---------- 2 · Lo que se corrige después de cerrar también corrige el saldo ----------
create or replace function web.parq_efectivo_de(p_tabla text, r jsonb) returns bigint
language sql immutable set search_path = '' as $$
  select case p_tabla
    when 'parq_estadias' then case when r->>'estado' = 'cerrada' and r->>'medio' = 'Efectivo' and not (r->>'cobro_anulado')::boolean then (r->>'cobrado')::bigint end
    when 'parq_mensualidades' then case when r->>'medio' = 'Efectivo' and not (r->>'anulado')::boolean then (r->>'valor')::bigint end
    when 'parq_abonos' then case when r->>'medio_pago' = 'Efectivo' and r->>'estado' = 'activo' then round((r->>'monto')::numeric)::bigint end
  end;
$$;
create or replace function web.parq_saldo_corregido() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; d jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; x record; v_estado text;
begin
  for x in select s.turno, sum(s.v)::bigint v from (values
      (nullif(a->>'turno_id', '')::uuid, -coalesce(web.parq_efectivo_de(tg_table_name, a), 0)),
      (nullif(d->>'turno_id', '')::uuid, coalesce(web.parq_efectivo_de(tg_table_name, d), 0))) s(turno, v)
    where s.turno is not null group by s.turno having sum(s.v) <> 0 order by s.turno
  loop
    -- Si se está cerrando en este momento, espera a que termine. Un turno sin cerrar todavía cuenta todo: no se toca
    select estado into v_estado from web.parq_turnos where id = x.turno for share;
    if v_estado = 'cerrado' then update web.parq_turnos set ajuste = ajuste + x.v where id = x.turno and neto is not null; end if;
  end loop;
  return null;
end;
$$;
drop trigger if exists trg_parq_saldo_corregido on web.parq_estadias;
create trigger trg_parq_saldo_corregido after insert or update or delete on web.parq_estadias for each row execute function web.parq_saldo_corregido();
drop trigger if exists trg_parq_saldo_corregido on web.parq_mensualidades;
create trigger trg_parq_saldo_corregido after insert or update or delete on web.parq_mensualidades for each row execute function web.parq_saldo_corregido();
drop trigger if exists trg_parq_saldo_corregido on web.parq_abonos;
create trigger trg_parq_saldo_corregido after insert or update or delete on web.parq_abonos for each row execute function web.parq_saldo_corregido();

-- ---------- 3 · Mensual que no sigue y está adentro ----------
CREATE OR REPLACE FUNCTION web.parq_retirar_mensual(p_placa text, p_motivo text)
 RETURNS web.parq_mensuales_inactivos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m web.parq_mensuales; r web.parq_mensuales_inactivos;
  v text := left(trim(coalesce(p_motivo, '')), 200);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into m from web.parq_mensuales where placa = web.parq_placa(p_placa) for update;
  if not found then raise exception 'YA_NO_ES_MENSUAL'; end if;
  if m.vence is not null and m.vence < v_hoy then raise exception 'DEBE_MENSUALIDAD'; end if;
  insert into web.parq_mensuales_inactivos (placa, datos, retirado_por, retirado_por_nombre, motivo)
  values (m.placa, to_jsonb(m), auth.uid(), web.parq_yo(), v)
  on conflict (placa) do update set datos = excluded.datos, retirado_en = now(), retirado_por = excluded.retirado_por,
    retirado_por_nombre = excluded.retirado_por_nombre, motivo = excluded.motivo
  returning * into r;
  delete from web.parq_mensuales where placa = m.placa;
  -- Si está adentro: lo que ya pagó se respeta; desde el día siguiente cuenta como diario
  update web.parq_estadias set cobra_desde = greatest(now(), (m.vence + 1)::timestamp at time zone 'America/Bogota') where placa = m.placa and estado = 'abierta' and tipo = 'mensual';
  perform web.parq_anotar('dejar inactivo mensual', m.placa, v, to_jsonb(m), to_jsonb(r));
  return r;
end;
$function$;
-- Llegada la hora, esa estadía pasa a diario y empieza a contar desde ahí
create or replace function web.parq_inactivos_a_diario(p_ahora timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; d web.parq_estadias; v_num bigint;
begin
  for e in select * from web.parq_estadias x where x.estado = 'abierta' and x.tipo = 'mensual' and x.cobra_desde <= p_ahora
      and not exists (select 1 from web.parq_mensuales m where m.placa = x.placa) for update skip locked loop
    v_num := e.numero;
    if v_num is null then update web.parq_contador set n = n + 1 where id returning n into v_num; end if;
    update web.parq_estadias set tipo = 'diario', nombre = left(e.empresa, 60), entrada_en = e.cobra_desde, numero = v_num, entrada_editada_por = 'la página',
      entrada_motivo = 'Era mensual y no siguió: paga como diario desde aquí. Entró el ' || to_char(e.entrada_en at time zone 'America/Bogota', 'DD/MM/YYYY')
    where id = e.id returning * into d;
    perform web.parq_anotar('mensual inactivo pasa a diario', e.id::text, null, to_jsonb(e), to_jsonb(d));
  end loop;
end;
$$;

-- ---------- 5 y 6 · Abrir temprano y esperar al relevo ----------
CREATE OR REPLACE FUNCTION web.parq_autocierre(p_ahora timestamp with time zone DEFAULT now())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x uuid; ultimo uuid;
begin
  perform web.parq_inactivos_a_diario(p_ahora);
  -- Terminó la franja y pasó la media hora de espera del relevo: deja de recibir cobros y queda para consignar y cerrar
  update web.parq_turnos set estado = 'en_gracia', cerrado_en = franja_fin + interval '30 minutes' where cerrado_en is null and franja_fin + interval '30 minutes' <= p_ahora;
  -- Se acabó el plazo: se cierra, con saldo o sin saldo
  for x in select id from web.parq_turnos where estado = 'en_gracia' and vence_en <= p_ahora order by vence_en for update skip locked loop
    perform web.parq_liquidar(x, (select vence_en from web.parq_turnos where id = x), null, 'Cierre automático', 'Cierre automático: quedó plata sin consignar.');
    ultimo := x;
  end loop;
  return ultimo;
end;
$function$;
CREATE OR REPLACE FUNCTION web.parq_turno_activo()
 RETURNS web.parq_turnos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t web.parq_turnos; nada web.parq_turnos; v text := nullif(current_setting('web.parq_turno', true), '');
begin
  if v = 'admin' then return nada; end if;
  if v is not null then select * into t from web.parq_turnos where id = v::uuid for share; return t; end if;
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if t.id is not null and web.parq_es_parte(t.id) then
    if t.franja_fin + interval '30 minutes' <= now() then raise exception 'TURNO_VENCIDO'; end if;
    return t;
  end if;
  if web.es_jefe('parqueadero') then return nada; end if;
  if t.id is null then raise exception 'SIN_TURNO'; end if;
  raise exception 'TURNO_DE_OTRO';
end;
$function$;
CREATE OR REPLACE FUNCTION web.parq_abrir_turno(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t web.parq_turnos; x record; h record; sigue timestamp;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if web.es_jefe('parqueadero') then raise exception 'ADMIN_NO_ABRE'; end if;
  perform web.parq_autocierre(now()); -- por si el reloj no corrió
  select * into t from web.parq_turnos where cerrado_en is null for update;
  if t.id is not null and web.parq_es_parte(t.id) and t.franja_fin > now() then return web.parq_turno(); end if; -- ya está en el turno, o se repitió el envío
  select * into h from web.parq_turno_agendado(auth.uid(), now());
  -- Regla del 61, si está instalado: el empleado abre desde media hora antes de su turno en Horarios
  if to_regprocedure('web.parq_turno_hasta(uuid,timestamptz)') is not null and not web.es_jefe('parqueadero') and h.fin is null then
    select min(a.dia + a.inicia) into sigue from web.parq_agenda a
      where a.persona = auth.uid() and a.tipo = 'turno' and not a.falto
        and (a.como = 'empleado' or coalesce(a.puesto, 'parqueadero') = 'parqueadero')
        and a.dia >= web.parq_hoy() and a.dia + a.inicia > now() at time zone 'America/Bogota';
    if sigue is null then raise exception 'SIN_HORARIO'; end if;
    raise exception 'TURNO_TEMPRANO sigue=%', to_char(sigue, 'YYYY-MM-DD"T"HH24:MI');
  end if;
  -- Quien llega hasta media hora antes de su turno abre la franja que sigue
  select * into x from web.parq_franja(greatest(now(), h.ini));
  -- Sin horario puesto y en la última media hora: viene a recibir, no a entrar a la caja del que sale
  if h.fin is null and x.fin - now() <= interval '30 minutes' then select * into x from web.parq_franja(x.fin); end if;
  if t.id is not null then
    if t.franja_fin >= x.fin then -- misma franja: entra al turno que ya está abierto
      if (select count(*) from web.parq_turno_participantes where turno_id = t.id) >= 2 then raise exception 'TURNO_LLENO'; end if;
      insert into web.parq_turno_participantes (turno_id, usuario_id, nombre) values (t.id, auth.uid(), web.parq_yo());
      return web.parq_turno();
    end if;
    update web.parq_turnos set estado = 'en_gracia', cerrado_en = now() where id = t.id; -- el que sale solo consigna y cierra
  end if;
  begin
    insert into web.parq_turnos (id, abierto_por, abierto_por_nombre, franja, franja_fin, vence_en, base)
    values (p_id, auth.uid(), web.parq_yo(), x.franja, x.fin, x.fin + interval '2 hours', (select base from web.turnos_config where punto = 'parqueadero'));
  exception when unique_violation then raise exception 'TURNO_ABIERTO';
  end;
  insert into web.parq_turno_participantes (turno_id, usuario_id, nombre) values (p_id, auth.uid(), web.parq_yo());
  return web.parq_turno();
end;
$function$;

-- ---------- 4 · Nómina: el horario contra quien trabajó ----------
create or replace function web.parq_quincena_revisar(p_anio int, p_mes int, p_quincena int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare x record; v_primero timestamptz;
begin
  if not coalesce(web.es_jefe('parqueadero'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.nom_fechas(p_anio, p_mes, p_quincena);
  select min(abierto_en) into v_primero from web.parq_turnos;
  return (
    with ag as (
      select a.persona, a.persona_nombre, a.dia, a.orden, a.horario, (a.dia + a.inicia) at time zone 'America/Bogota' ini,
        (a.dia + a.termina + case when a.termina <= a.inicia then interval '1 day' else interval '0' end) at time zone 'America/Bogota' fin
      from web.parq_agenda a where a.dia between x.desde and x.hasta and a.tipo = 'turno' and not a.falto
        and (a.como = 'empleado' or coalesce(a.puesto, 'parqueadero') = 'parqueadero')
    ), tr as ( -- quién estuvo en cada turno; el que llega antes cuenta en su franja
      select t.id, t.franja_fin - interval '12 hours' ini, t.franja_fin fin, p.usuario_id persona, p.nombre
      from web.parq_turnos t join web.parq_turno_participantes p on p.turno_id = t.id where t.franja_fin is not null
    ), no as (
      select ag.* from ag where ag.fin <= now() and ag.ini >= v_primero and not web.parq_dia_pagado(ag.persona, ag.dia)
        and not exists (select 1 from tr where tr.persona = ag.persona and tr.ini < ag.fin and tr.fin > ag.ini)
    )
    select coalesce(jsonb_agg(jsonb_build_object('persona', no.persona, 'nombre', no.persona_nombre, 'dia', no.dia, 'orden', no.orden, 'horario', no.horario,
      'cubrieron', (select coalesce(jsonb_agg(distinct jsonb_build_object('persona', tr.persona, 'nombre', tr.nombre)), '[]'::jsonb) from tr
        where tr.ini < no.fin and tr.fin > no.ini and not exists (select 1 from ag o where o.persona = tr.persona and o.ini < tr.fin and o.fin > tr.ini))) order by no.dia, no.ini, no.persona_nombre), '[]'::jsonb)
    from no);
end;
$$;

-- Al que no vino le queda la falta y el turno pasa a quien lo cubrió
create or replace function web.parq_cubrio(p_persona uuid, p_dia date, p_orden int, p_quien uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a web.parq_agenda; b web.parq_agenda; v_como text;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_quien = p_persona then raise exception 'PERSONA_NO_VALIDA'; end if;
  select * into a from web.parq_agenda where persona = p_persona and dia = p_dia and orden = p_orden and tipo = 'turno' and not falto for update;
  if not found then raise exception 'HORARIO_CAMBIO'; end if;
  if p_dia > web.parq_hoy() then raise exception 'FECHA_FUTURA'; end if;
  select case when a.como = any (array['celador', 'empleado']) and (case a.como when 'celador' then 'celador' else 'parqueadero' end) = any (apps) then a.como when 'parqueadero' = any (apps) then 'empleado' end
    into v_como from web.perfiles where id = p_quien and activo and rol = 'empleado';
  if v_como is null then raise exception 'PERSONA_NO_VALIDA'; end if;
  update web.parq_agenda set falto = true, actualizado_por = auth.uid() where persona = p_persona and dia = p_dia and orden = p_orden;
  select * into b from web.parq_agenda where persona = p_quien and dia = p_dia and orden = 1 for update;
  if b.persona is not null and b.tipo = 'turno' then
    perform web.parq_agendar_segundo(p_persona => p_quien, p_dia => p_dia, p_horario => a.horario_id, p_como => v_como, p_puesto => case when v_como = 'celador' then a.puesto end);
  else
    perform web.parq_agendar(p_persona => p_quien, p_dia => p_dia, p_tipo => 'turno', p_horario => a.horario_id, p_como => v_como, p_nota => 'Cubrió a ' || a.persona_nombre, p_puesto => case when v_como = 'celador' then a.puesto end);
  end if;
  perform web.parq_anotar('cubrió el turno', p_dia::text, null, to_jsonb(a), jsonb_build_object('cubrio', p_quien));
end;
$$;

-- ---------- 7 · El empleado corrige lo suyo (10 minutos) ----------
-- Adentro: placa y vehículo. Ya cobrado: medio de pago y referencia, con el turno sin cerrar. El valor no se toca
create or replace function web.parq_corregir_mio(p_id uuid, p_placa text default null, p_vehiculo text default null, p_medio text default null, p_referencia text default null) returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb; m web.parq_mensuales; v_placa text; v_num bigint; v_estado text;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado = 'anulada' then raise exception 'NO_EXISTE'; end if;
  antes := to_jsonb(e);
  if e.estado = 'abierta' then
    if e.entrada_por <> auth.uid() or e.tipo = 'credito' or e.vehiculo = 'objeto' then raise exception 'SIN_PERMISO'; end if;
    if e.registrada_en is null or now() > e.registrada_en + interval '10 minutes' then raise exception 'PASARON_10'; end if;
    perform web.parq_turno_activo(); -- con turno, como cualquier registro
    if p_vehiculo is null or p_vehiculo not in ('carro', 'moto', 'mula', 'trailer') then raise exception 'FALTA_TIPO'; end if;
    v_placa := web.parq_placa(p_placa);
    if v_placa ~ '^OBJ[0-9]{4,}$' then raise exception 'PLACA_NO_VALIDA'; end if;
    select * into m from web.parq_mensuales where placa = v_placa;
    v_num := e.numero;
    if m.placa is null and v_num is null then update web.parq_contador set n = n + 1 where id returning n into v_num; end if;
    begin
      update web.parq_estadias set placa = v_placa, vehiculo = p_vehiculo, tipo = case when m.placa is null then 'diario' else 'mensual' end, empresa = coalesce(m.empresa, ''),
        nombre = case when m.placa is null then e.nombre else '' end, telefono = case when m.placa is null then e.telefono else '' end, numero = v_num, cobra_desde = null
      where id = p_id returning * into e;
    exception when unique_violation then raise exception 'YA_ESTA_ADENTRO';
    end;
  else
    if e.salida_por <> auth.uid() or e.tipo <> 'diario' or e.cobro_anulado then raise exception 'SIN_PERMISO'; end if;
    if now() > e.salida_en + interval '10 minutes' then raise exception 'PASARON_10'; end if;
    if p_medio is null or p_medio not in ('Efectivo', 'Transferencia', 'Tarjeta') then raise exception 'FALTA_MEDIO'; end if;
    select estado into v_estado from web.parq_turnos where id = e.turno_id for share;
    if v_estado = 'cerrado' then raise exception 'TURNO_CERRADO'; end if;
    update web.parq_estadias set medio = p_medio, referencia = case when p_medio = 'Transferencia' then left(trim(coalesce(p_referencia, '')), 40) else '' end where id = p_id returning * into e;
  end if;
  if to_jsonb(e) is distinct from antes then perform web.parq_anotar('corrigió lo suyo', p_id::text, null, antes, to_jsonb(e)); end if;
  return e;
end;
$$;

-- ---------- 8 · Ayudas ----------
-- Lo que se escribió la última vez que vino ese carro
create or replace function web.parq_cliente(p_placa text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_placa text := web.parq_placa(p_placa);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  return (select jsonb_build_object('vehiculo', e.vehiculo, 'nombre', e.nombre, 'telefono', e.telefono, 'veces', (select count(*) from web.parq_estadias x where x.placa = v_placa and x.estado = 'cerrada'))
    from web.parq_estadias e where e.placa = v_placa and e.estado = 'cerrada' and e.tipo = 'diario' and e.vehiculo <> 'objeto' order by e.entrada_en desc limit 1);
end;
$$;
create index if not exists parq_estadias_placa on web.parq_estadias (placa, entrada_en desc);

-- A un mensual no se le anotó la salida y vuelve a entrar
create or replace function web.parq_reentrar(p_id uuid, p_nueva uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; n web.parq_estadias; antes jsonb;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  select * into n from web.parq_estadias where id = p_nueva;
  if found then -- se repitió el envío
    if n.placa = e.placa and n.entrada_por = auth.uid() then return jsonb_build_object('salio', to_jsonb(e), 'entro', to_jsonb(n)); end if;
    raise exception 'REPETIDO';
  end if;
  if e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
  if e.tipo <> 'mensual' or not exists (select 1 from web.parq_mensuales where placa = e.placa) then raise exception 'YA_NO_ES_MENSUAL'; end if;
  antes := to_jsonb(e);
  e := web.parq_salida(p_id => p_id);
  perform web.parq_anotar('salida que no se anotó', p_id::text, 'Volvió a entrar', antes, to_jsonb(e));
  n := web.parq_entrar(p_id => p_nueva, p_vehiculo => e.vehiculo, p_placa => e.placa);
  return jsonb_build_object('salio', to_jsonb(e), 'entro', to_jsonb(n));
end;
$$;

-- El cliente cambió de carro: la ficha, la fecha de pago y los pagos pasan a la placa nueva
create or replace function web.parq_cambiar_placa_mensual(p_placa text, p_nueva text, p_motivo text) returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; r web.parq_mensuales; v_vieja text := web.parq_placa(p_placa); v_nueva text := web.parq_placa(p_nueva); v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if v_nueva ~ '^OBJ[0-9]{4,}$' then raise exception 'PLACA_NO_VALIDA'; end if;
  select * into m from web.parq_mensuales where placa = v_vieja for update;
  if not found then raise exception 'YA_NO_ES_MENSUAL'; end if;
  if v_nueva = v_vieja then return m; end if;
  if exists (select 1 from web.parq_mensuales where placa = v_nueva) then raise exception 'YA_ES_MENSUAL'; end if;
  if exists (select 1 from web.parq_mensuales_inactivos where placa = v_nueva) then raise exception 'ESTA_INACTIVA'; end if;
  if exists (select 1 from web.parq_estadias where placa in (v_vieja, v_nueva) and estado = 'abierta') then raise exception 'PLACA_ADENTRO'; end if;
  update web.parq_mensuales set placa = v_nueva, actualizado_en = now(), actualizado_por = auth.uid() where placa = v_vieja returning * into r;
  update web.parq_mensualidades set placa = v_nueva where placa = v_vieja;
  perform web.parq_anotar('cambiar placa de mensual', v_nueva, v, to_jsonb(m), to_jsonb(r));
  return r;
end;
$$;

-- ---------- Permisos ----------
revoke all on function web.parq_transferencia_cambio(), web.parq_efectivo_de(text, jsonb), web.parq_saldo_corregido(), web.parq_inactivos_a_diario(timestamptz),
  web.parq_autocierre(timestamptz), web.parq_turno_activo() from public, anon, authenticated;
revoke all on function web.parq_salida(uuid, bigint, text, bigint, text, text), web.parq_transferencias(date), web.parq_transferencia_revisar(text, uuid, text), web.parq_quincena_revisar(int, int, int),
  web.parq_cubrio(uuid, date, int, uuid), web.parq_corregir_mio(uuid, text, text, text, text), web.parq_cliente(text), web.parq_reentrar(uuid, uuid), web.parq_cambiar_placa_mensual(text, text, text) from public, anon;
grant execute on function web.parq_salida(uuid, bigint, text, bigint, text, text), web.parq_transferencias(date), web.parq_transferencia_revisar(text, uuid, text), web.parq_quincena_revisar(int, int, int),
  web.parq_cubrio(uuid, date, int, uuid), web.parq_corregir_mio(uuid, text, text, text, text), web.parq_cliente(text), web.parq_reentrar(uuid, uuid), web.parq_cambiar_placa_mensual(text, text, text) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Comprobación: las cinco filas deben decir true
select 'la salida guarda la referencia' as que, has_function_privilege('authenticated', 'web.parq_salida(uuid, bigint, text, bigint, text, text)', 'EXECUTE') and to_regprocedure('web.parq_salida(uuid, bigint, text, bigint, text)') is null as bien
union all select 'el gerente ve las transferencias', has_function_privilege('authenticated', 'web.parq_transferencias(date)', 'EXECUTE')
union all select 'corregir también corrige el saldo', (select count(*) = 3 from pg_trigger where tgname = 'trg_parq_saldo_corregido')
union all select 'siguen las reglas de turnos del 84', pg_get_functiondef('web.parq_turno_activo()'::regprocedure) like '%web.es_jefe(''parqueadero'')%'
union all select 'sin entrar a la cuenta no se puede', not has_function_privilege('anon', 'web.parq_transferencias(date)', 'EXECUTE') and not has_function_privilege('anon', 'web.parq_corregir_mio(uuid, text, text, text, text)', 'EXECUTE');
