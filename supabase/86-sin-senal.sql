-- ============================================================
-- Servisol Group · 86 · Llenadero y Parqueadero sin internet
-- Ejecutar DESPUÉS del 85, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez. No borra datos. Si vuelve a ejecutar el 71 o el 84, ejecute también este al final.
--
--   Parqueadero: recibe las entradas y las salidas de contado que se hicieron sin señal, con su hora real y en el turno de quien
--     las hizo (o en administración, si fue un administrador o gerente: reglas del 84). Repetir el envío no duplica nada.
--   Bandeja de revisión: lo que no se puede guardar (el carro ya salió en otro equipo, el turno ya cerró…) NO se pierde. Queda en
--     web.sin_senal para que un administrador o gerente del puesto lo resuelva. Lo que está en la bandeja no suma en ninguna caja.
--   Llenadero: usa la misma bandeja. Lo demás no cambia: el servidor ya aceptaba despachos atrasados (76 y 84).
-- ============================================================

-- Todo o nada: si algo falla, no queda ningún cambio
begin;

do $$
begin
  if to_regprocedure('web.parq_turno_activo()') is null or to_regprocedure('web.llen_turno_para(text,timestamptz,date,bigint)') is null then
    raise exception 'Primero ejecute 71-turnos-obligatorios-saldos.sql y 84-gerentes-sin-turno.sql'; end if;
end $$;

-- ---------- Lo recibido y lo que está por revisar ----------
create table if not exists web.sin_senal (
  punto          text not null check (punto in ('llenadero', 'parqueadero')),
  id             uuid not null,                      -- lo pone el equipo: si el envío se repite, es el mismo
  tipo           text not null check (length(tipo) between 1 and 20),
  referencia     text not null default '' check (length(referencia) <= 80),
  placa          text not null default '' check (length(placa) <= 20),
  codigo         text not null default '' check (length(codigo) <= 12),
  usuario_id     uuid not null,
  usuario_nombre text not null default '',
  origen         text not null check (origen in ('turno', 'administracion')),
  turno_id       text,
  hecho_en       timestamptz not null,               -- cuándo pasó de verdad
  recibido_en    timestamptz not null default now(), -- cuándo volvió la señal
  datos          jsonb not null default '{}',
  estado         text not null check (estado in ('recibida', 'revision', 'resuelta')),
  error          text,
  resuelto_en    timestamptz,
  resuelto_por   uuid,
  resuelto_por_nombre text,
  nota           text,
  primary key (punto, id)
);
create index if not exists sin_senal_por_revisar on web.sin_senal (punto, hecho_en) where estado = 'revision';
alter table web.sin_senal enable row level security;
revoke all on web.sin_senal from public, anon, authenticated; -- solo se llega por las funciones de abajo

-- El código que salió en el recibo provisional, para encontrar el carro cuando el dueño lo traiga
alter table web.parq_estadias add column if not exists codigo_sin_senal text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'parq_estadias_codigo_sin_senal' and conrelid = 'web.parq_estadias'::regclass) then
    alter table web.parq_estadias add constraint parq_estadias_codigo_sin_senal check (codigo_sin_senal is null or codigo_sin_senal ~ '^OFF-[A-Z0-9]{4}$');
  end if;
end $$;

-- ---------- El turno de lo que se hizo sin señal ----------
-- La misma del 71 y el 84. Lo único nuevo: mientras parq_sin_senal guarda algo atrasado, vale el turno en que se hizo.
-- web.parq_turno solo lo pone esa función, y solo dura esa operación.
create or replace function web.parq_turno_activo() returns web.parq_turnos
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; nada web.parq_turnos; v text := nullif(current_setting('web.parq_turno', true), '');
begin
  if v = 'admin' then return nada; end if;
  if v is not null then select * into t from web.parq_turnos where id = v::uuid for share; return t; end if;
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if t.id is not null and web.parq_es_parte(t.id) then
    if t.franja_fin <= now() then raise exception 'TURNO_VENCIDO'; end if;
    return t;
  end if;
  if web.es_jefe('parqueadero') then return nada; end if;
  if t.id is null then raise exception 'SIN_TURNO'; end if;
  raise exception 'TURNO_DE_OTRO';
end;
$$;

-- ---------- Parqueadero: guardar una entrada o una salida hecha sin señal ----------
-- Devuelve {estado: recibida | revision, error, estadia}. Un error de verdad (sin permiso, datos incompletos) no guarda nada
-- y el equipo se queda con el registro.
create or replace function web.parq_sin_senal(p_op jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
      if v_en < t.abierto_en - interval '5 minutes' or v_en >= t.franja_fin then raise exception 'TURNO_VENCIDO'; end if;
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
            valor_dia = c.valor_dia, valor_hora = c.valor_hora, calculado = r.total, cobrado = v_cobro, medio = p_op->>'medio', corregido = (v_cobro is distinct from r.total),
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
$$;

-- ---------- Llenadero: dejar en revisión lo que el servidor no aceptó ----------
create or replace function web.llen_a_revision(p_op jsonb, p_error text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s web.sin_senal; v_id uuid; v_hecho timestamptz; v_yo text;
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  if jsonb_typeof(p_op) is distinct from 'object' or length(p_op::text) > 6000 then raise exception 'DATOS_NO_VALIDOS'; end if;
  begin v_id := (p_op->>'id')::uuid; v_hecho := (p_op->>'hecho')::timestamptz;
  exception when data_exception then raise exception 'DATOS_NO_VALIDOS';
  end;
  if v_id is null or v_hecho is null or p_op->>'origen' is null or p_op->>'origen' not in ('turno', 'administracion') or coalesce(length(p_op->>'tipo'), 0) not between 1 and 20 then raise exception 'DATOS_NO_VALIDOS'; end if;
  select nombre into v_yo from web.perfiles where id = auth.uid();
  insert into web.sin_senal (punto, id, tipo, referencia, placa, usuario_id, usuario_nombre, origen, turno_id, hecho_en, datos, estado, error)
  values ('llenadero', v_id, p_op->>'tipo', left(coalesce(p_op->'datos'->>'id', ''), 80), left(coalesce(p_op->>'placa', ''), 20), auth.uid(), coalesce(v_yo, ''), p_op->>'origen', left(p_op->>'turno', 80), v_hecho,
    coalesce(p_op->'datos', '{}'::jsonb), 'revision', left(coalesce(nullif(trim(p_error), ''), 'NO_GUARDADO'), 200))
  on conflict (punto, id) do nothing returning * into s;
  if s.id is null then -- se repitió el envío
    select * into s from web.sin_senal where punto = 'llenadero' and id = v_id;
    if s.usuario_id <> auth.uid() then raise exception 'REPETIDO'; end if;
  else
    perform web.turnos_anotar('llenadero', 'sin señal: por revisar', s.referencia, s.error, null, p_op);
  end if;
  return jsonb_build_object('estado', s.estado);
end;
$$;

-- ---------- La bandeja: solo el administrador y los gerentes del puesto ----------
create or replace function web.sin_senal_lista(p_punto text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_punto is null or p_punto not in ('llenadero', 'parqueadero') or not web.es_jefe(p_punto) then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.hecho_en), '[]'::jsonb) from (
    select id, tipo, placa, codigo, hecho_en, recibido_en, usuario_nombre, origen, turno_id, error, datos from web.sin_senal
    where punto = p_punto and estado = 'revision' order by hecho_en limit 200) x);
end;
$$;

create or replace function web.sin_senal_resolver(p_punto text, p_id uuid, p_nota text) returns void
language plpgsql security definer set search_path = '' as $$
declare s web.sin_senal; v text := left(trim(coalesce(p_nota, '')), 200);
begin
  if p_punto is null or p_punto not in ('llenadero', 'parqueadero') or not web.es_jefe(p_punto) then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into s from web.sin_senal where punto = p_punto and id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if s.estado <> 'revision' then return; end if; -- ya lo resolvieron
  update web.sin_senal set estado = 'resuelta', resuelto_en = now(), resuelto_por = auth.uid(), nota = v,
    resuelto_por_nombre = (select nombre from web.perfiles where id = auth.uid()) where punto = p_punto and id = p_id;
  perform web.turnos_anotar(p_punto, 'sin señal: revisado', s.referencia, v, to_jsonb(s), null);
end;
$$;

revoke all on function web.parq_turno_activo() from public, anon, authenticated;
revoke all on function web.parq_sin_senal(jsonb), web.llen_a_revision(jsonb, text), web.sin_senal_lista(text), web.sin_senal_resolver(text, uuid, text) from public, anon, authenticated;
grant execute on function web.parq_sin_senal(jsonb), web.llen_a_revision(jsonb, text), web.sin_senal_lista(text), web.sin_senal_resolver(text, uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'recibe lo hecho sin señal' as que, to_regprocedure('web.parq_sin_senal(jsonb)') is not null and to_regprocedure('web.llen_a_revision(jsonb,text)') is not null as bien
union all select 'la bandeja solo se ve por sus funciones', not has_table_privilege('authenticated', 'web.sin_senal', 'select')
  and (select relrowsecurity from pg_class where oid = 'web.sin_senal'::regclass)
union all select 'el recibo guarda el código provisional', exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'parq_estadias' and column_name = 'codigo_sin_senal')
union all select 'siguen las reglas de turnos del 84', pg_get_functiondef('web.parq_turno_activo()'::regprocedure) like '%web.es_jefe(''parqueadero'')%'
union all select 'el público no entra', not has_function_privilege('anon', 'web.parq_sin_senal(jsonb)', 'execute') and not has_function_privilege('anon', 'web.sin_senal_lista(text)', 'execute');
