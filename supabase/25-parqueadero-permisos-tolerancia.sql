-- ============================================================
-- Servisol Group · Parqueadero: permisos para bajar el cobro y tolerancia de 15 minutos.
-- Ejecutar DESPUÉS de 24. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 08, 10 o 16, ejecute también este al final.
--
--   * Cobrar menos de lo calculado ("Otro valor") solo lo hacen gerente y administrador.
--     El empleado puede cobrar lo calculado, o más con motivo, pero nunca menos.
--   * Cambiar la hora de entrada: el empleado solo la puede poner MÁS TEMPRANO (el carro
--     paga igual o más). Ponerla más tarde baja el cobro: solo gerente y administrador.
--   * Tolerancia de 15 minutos en cada hora y en cada día: 2 h 15 min se cobran como 2 horas;
--     2 h 16 min ya son 3. Un día y 15 minutos es un día. No se muestra en ninguna pantalla.
-- ============================================================

-- ---------- La cuenta, con 15 minutos de tolerancia (interna) ----------
create or replace function web.parq_calcular(p_entrada timestamptz, p_salida timestamptz, p_dia bigint, p_hora bigint,
  out dias int, out horas int, out total bigint)
language plpgsql immutable set search_path = '' as $$
declare seg bigint := greatest(0, floor(extract(epoch from (p_salida - p_entrada))))::bigint;
  sobra bigint := seg % 86400;
begin
  dias := seg / 86400;
  -- La hora empezada cuenta completa, pero los primeros 15 minutos de cada hora no se cobran
  horas := ceil(greatest(0, sobra - 900) / 3600.0);
  -- Desde las 10 horas ya se cobra el día (también con las horas que sobran tras un día)
  if sobra >= 36000 then dias := dias + 1; horas := 0; end if;
  if dias = 0 and horas = 0 then horas := 1; end if;
  total := dias * p_dia + case when horas = 0 then 0 else
    case when p_hora is null then null else least(horas * p_hora, p_dia) end end;
end;
$$;

create or replace function web.parq_cuenta(p_vehiculo text, p_entrada timestamptz, p_salida timestamptz, p_dia bigint, p_hora bigint,
  out dias int, out horas int, out total bigint)
language plpgsql immutable set search_path = '' as $$
begin
  if p_vehiculo = 'objeto' then
    dias := greatest(1, ceil(greatest(0, floor(extract(epoch from (p_salida - p_entrada))) - 900) / 86400.0))::int;
    horas := 0; total := dias * p_dia;
  else
    select c.dias, c.horas, c.total into dias, horas, total from web.parq_calcular(p_entrada, p_salida, p_dia, p_hora) c;
  end if;
end;
$$;

-- ---------- Hora de entrada: más tarde, solo jefes ----------
create or replace function web.parq_cambiar_entrada(p_id uuid, p_entrada timestamptz, p_motivo text)
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_entrada is null or p_entrada > now() then raise exception 'HORA_FUTURA'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
  if e.entrada_en = p_entrada and e.entrada_motivo = v then return e; end if; -- el celular repitió el envío
  -- Una hora más tarde hace pagar menos: eso solo lo decide un jefe
  if p_entrada > e.entrada_en and not web.es_jefe('parqueadero') then raise exception 'SOLO_MAS_TEMPRANO'; end if;
  -- No puede quedar antes de una salida anterior del mismo carro: se cobraría dos veces
  if exists (select 1 from web.parq_estadias x where x.placa = e.placa and x.estado = 'cerrada' and x.salida_en > p_entrada) then
    raise exception 'HORA_CRUZADA';
  end if;
  antes := to_jsonb(e);
  update web.parq_estadias set entrada_en = p_entrada, entrada_motivo = v, entrada_editada_por = web.parq_yo()
  where id = p_id returning * into e;
  perform web.parq_anotar('cambiar hora de entrada', p_id::text, v, antes, to_jsonb(e));
  return e;
end;
$$;

-- ---------- Salida: cobrar menos de lo calculado, solo jefes ----------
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
    if (r.total is null or p_valor < r.total) and not web.es_jefe('parqueadero') then raise exception 'SOLO_JEFE_MENOS'; end if;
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

notify pgrst, 'reload schema';
