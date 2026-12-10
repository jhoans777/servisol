-- ============================================================
-- Servisol Group · Parqueadero, etapa 4: salidas de días anteriores
-- Ejecutar DESPUÉS de 08, 09 y 10. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 08, 09 o 10, ejecute también este al final.
--
--   * Solo gerente y administrador, siempre con motivo (queda en parq_auditoria).
--   * Agregar una salida ya cobrada que no se anotó, o cerrar un carro que sigue "adentro".
--   * Cambiar las fechas de una salida. El valor cobrado no cambia solo.
--   * La plata va al turno que estaba abierto a la hora de la salida. Lo que se contó
--     al cerrar ese turno no se toca: la diferencia se ve en el cierre del día.
-- ============================================================

alter table web.parq_estadias add column if not exists agregada boolean not null default false;
alter table web.parq_estadias add column if not exists fechas_por text not null default '';
alter table web.parq_estadias add column if not exists fechas_motivo text not null default '';

-- ---------- El turno que le toca a una salida (interna) ----------
-- El que estaba abierto a esa hora; si no había, el último abierto en las 24 horas
-- anteriores; si tampoco, el primero que se abrió ese mismo día.
create or replace function web.parq_turno_de(p_salida timestamptz) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from (
    select t.id, 1 as orden, t.abierto_en as a, null::timestamptz as b from web.parq_turnos t
      where t.abierto_en <= p_salida and (t.cerrado_en is null or t.cerrado_en > p_salida)
    union all
    select t.id, 2, t.abierto_en, null from web.parq_turnos t
      where t.abierto_en <= p_salida and t.abierto_en > p_salida - interval '24 hours'
    union all
    select t.id, 3, null, t.abierto_en from web.parq_turnos t
      where t.abierto_en > p_salida
        and (t.abierto_en at time zone 'America/Bogota')::date = (p_salida at time zone 'America/Bogota')::date
  ) x order by orden, a desc nulls last, b limit 1;
$$;

-- Para mostrar en la pantalla a qué caja va a entrar la plata
create or replace function web.parq_turno_para(p_salida timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (select jsonb_build_object('id', t.id, 'nombre', t.abierto_por_nombre, 'abierto_en', t.abierto_en, 'cerrado_en', t.cerrado_en)
    from web.parq_turnos t where t.id = web.parq_turno_de(p_salida));
end;
$$;

-- El cobro entra al turno abierto, menos cuando la función ya dijo a cuál va
create or replace function web.parq_poner_turno() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos;
begin
  if new.turno_id is not null then return new; end if; -- salida de otro día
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

-- ---------- Revisiones comunes (interna) ----------
create or replace function web.parq_revisar_fechas(p_id uuid, p_placa text, p_entrada timestamptz, p_salida timestamptz) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_entrada is null or p_salida is null then raise exception 'FALTA_HORA'; end if;
  if p_salida > now() then raise exception 'HORA_FUTURA'; end if;
  if p_salida <= p_entrada then raise exception 'FECHAS_AL_REVES'; end if;
  -- Un carro no puede estar adentro dos veces al mismo tiempo: se cobraría doble
  if exists (select 1 from web.parq_estadias x where x.placa = p_placa and x.id <> p_id and x.estado <> 'anulada'
      and x.entrada_en < p_salida and coalesce(x.salida_en, 'infinity'::timestamptz) > p_entrada) then
    raise exception 'FECHAS_CRUZADAS';
  end if;
end;
$$;

-- ---------- Agregar una salida ya cobrada ----------
-- p_id nuevo = carro que nunca se anotó. p_id de un carro que está adentro = se cierra ese registro.
create or replace function web.parq_salida_antes(p_id uuid, p_placa text, p_nombre text, p_entrada timestamptz,
  p_salida timestamptz, p_valor bigint, p_medio text, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare
  e web.parq_estadias; antes jsonb; c web.parq_config; r record; v_turno uuid; existe boolean;
  v_placa text; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_valor is null or p_valor < 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_medio is null or p_medio not in ('Efectivo', 'Transferencia') then raise exception 'FALTA_MEDIO'; end if;
  v_placa := web.parq_placa(p_placa);

  select * into e from web.parq_estadias where id = p_id for update;
  existe := found;
  if existe then
    if e.placa <> v_placa then raise exception 'REPETIDO'; end if;
    if e.estado = 'cerrada' and e.agregada and e.salida_en = p_salida then return e; end if; -- se repitió el envío
    if e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
    if e.tipo = 'mensual' then raise exception 'ES_MENSUAL'; end if;
    antes := to_jsonb(e);
  elsif exists (select 1 from web.parq_mensuales where placa = v_placa) then
    raise exception 'ES_MENSUAL';
  end if;
  perform web.parq_revisar_fechas(p_id, v_placa, p_entrada, p_salida);
  v_turno := web.parq_turno_de(p_salida);
  if v_turno is null then raise exception 'SIN_CAJA_ESE_DIA'; end if;
  perform 1 from web.parq_turnos where id = v_turno for share; -- que no lo cierren a mitad
  select * into c from web.parq_config;
  select * into r from web.parq_calcular(p_entrada, p_salida, c.valor_dia, c.valor_hora);

  if not existe then
    begin
      insert into web.parq_estadias (id, placa, tipo, nombre, estado, entrada_en, entrada_por, entrada_por_nombre,
        salida_en, salida_por, salida_por_nombre, dias, horas, valor_dia, valor_hora, calculado, cobrado, medio,
        corregido, turno_id, agregada, fechas_por, fechas_motivo)
      values (p_id, v_placa, 'diario', left(trim(coalesce(p_nombre, '')), 60), 'cerrada', p_entrada, auth.uid(), web.parq_yo(),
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

-- ---------- Cambiar las fechas de una salida ya registrada ----------
-- Lo cobrado queda igual. Si la salida cambia de hora, la plata pasa al turno de esa hora.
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
  select * into r from web.parq_calcular(p_entrada, p_salida, e.valor_dia, e.valor_hora); -- con las tarifas de ese cobro
  update web.parq_estadias set entrada_en = p_entrada, salida_en = p_salida, dias = r.dias, horas = r.horas,
    calculado = r.total, turno_id = v_turno, fechas_por = web.parq_yo(), fechas_motivo = v
  where id = p_id returning * into e;
  perform web.parq_anotar('cambiar fechas', p_id::text, v, antes, to_jsonb(e));
  return e;
end;
$$;

-- ---------- Cierre del día: también avisa lo agregado después ----------
create or replace function web.parq_especiales(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('placa', e.placa, 'calculado', e.calculado, 'cobrado', e.cobrado,
      'corregido', e.corregido, 'anulado', e.cobro_anulado, 'hora_motivo', e.entrada_motivo, 'hora_por', e.entrada_editada_por,
      'agregada', e.agregada, 'fechas_por', e.fechas_por, 'fechas_motivo', e.fechas_motivo,
      'motivo', (select a.motivo from web.parq_auditoria a where a.referencia = e.id::text
        and a.accion in ('cobro con otro valor', 'corregir cobro', 'anular cobro') order by a.id desc limit 1))
    order by e.salida_en desc), '[]'::jsonb)
  from web.parq_estadias e
  where e.turno_id = p_turno and e.estado = 'cerrada'
    and (e.corregido or e.cobro_anulado or e.entrada_motivo <> '' or e.fechas_motivo <> '');
$$;

-- ---------- Quién puede llamar cada función ----------
revoke all on function
  web.parq_poner_turno(), web.parq_especiales(uuid), web.parq_turno_de(timestamptz), web.parq_turno_para(timestamptz),
  web.parq_revisar_fechas(uuid, text, timestamptz, timestamptz),
  web.parq_salida_antes(uuid, text, text, timestamptz, timestamptz, bigint, text, text),
  web.parq_cambiar_fechas(uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function
  web.parq_turno_para(timestamptz),
  web.parq_salida_antes(uuid, text, text, timestamptz, timestamptz, bigint, text, text),
  web.parq_cambiar_fechas(uuid, timestamptz, timestamptz, text)
  to authenticated;

notify pgrst, 'reload schema';
