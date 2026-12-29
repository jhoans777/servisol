-- ============================================================
-- Servisol Group · 99 · El agua potable de Entregas sale del Llenadero
-- Ejecutar DESPUÉS del 98, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * En Entregas > Ajustes > Servicios se marca cuál se carga en el Llenadero (queda marcado «agua potable»).
--   * Al asignar ese servicio, el viaje le sale al Llenadero. Al cargar el carro se anota con el medidor, en $ 0.
--   * Un viaje se carga una sola vez. Al anular el despacho, el viaje vuelve a salir por cargar.
--   * Al gerente de Entregas le avisa si el carro salió sin anotar la carga o si entregó otra cantidad.
--   * Si vuelve a correr el 76, corra otra vez este al final.
-- ============================================================
do $$ begin
  if to_regprocedure('web.rem_salir(uuid, text, text, int, timestamptz, boolean, text)') is null then raise exception 'Primero ejecute 98-remisiones-km-por-servicio.sql'; end if;
  if to_regprocedure('web.llen_despacho_control()') is null then raise exception 'Primero ejecute 76-llenadero-control.sql'; end if;
end $$;

-- ---------- 1. Qué servicio se carga en el Llenadero ----------
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 'rem_servicios' and column_name = 'del_llenadero') then
    alter table web.rem_servicios add column del_llenadero boolean not null default false;
    update web.rem_servicios set del_llenadero = true where nombre ilike '%agua potable%' and lower(unidad) in ('m³', 'm3');
  end if;
end $$;
-- El medidor cuenta en m³: no sirve para galones ni viajes
alter table web.rem_servicios drop constraint if exists rem_servicios_llenadero_m3;
alter table web.rem_servicios add constraint rem_servicios_llenadero_m3 check (not del_llenadero or lower(unidad) in ('m³', 'm3'));

alter table web.rem_asignaciones add column if not exists del_llenadero boolean not null default false;
alter table web.rem_asignaciones add column if not exists carga_revisada_en timestamptz;
alter table web.rem_asignaciones add column if not exists carga_revisada_por text not null default '';

create or replace function web.rem_asignacion_llenadero() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.servicio is distinct from old.servicio then
    new.del_llenadero := exists (select 1 from web.rem_servicios where nombre = new.servicio and del_llenadero);
  end if;
  return new;
end;
$$;
drop trigger if exists trg_rem_asignacion_llenadero on web.rem_asignaciones;
create trigger trg_rem_asignacion_llenadero before insert or update on web.rem_asignaciones for each row execute function web.rem_asignacion_llenadero();

create or replace function web.rem_servicio_llenadero(p_id uuid, p_si boolean) returns web.rem_servicios
language plpgsql security definer set search_path = '' as $$
declare s web.rem_servicios; antes jsonb;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  select * into s from web.rem_servicios where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if coalesce(p_si, false) and lower(s.unidad) not in ('m³', 'm3') then raise exception 'LLENADERO_SOLO_M3'; end if;
  if s.del_llenadero is distinct from coalesce(p_si, false) then
    antes := to_jsonb(s);
    update web.rem_servicios set del_llenadero = coalesce(p_si, false) where id = p_id returning * into s;
    update web.rem_asignaciones set del_llenadero = s.del_llenadero where servicio = s.nombre and estado in ('pendiente', 'en_curso');
    perform web.rem_anotar('servicio del llenadero', s.nombre, null, antes, to_jsonb(s));
  end if;
  return s;
end;
$$;
-- Lo que ya estaba asignado y sin entregar
update web.rem_asignaciones a set del_llenadero = true where estado in ('pendiente', 'en_curso') and not del_llenadero
  and exists (select 1 from web.rem_servicios s where s.nombre = a.servicio and s.del_llenadero);

-- ---------- 2. El despacho del Llenadero que es para una entrega ----------
alter table web.llen_despachos add column if not exists entrega_id uuid references web.rem_asignaciones(id);
create unique index if not exists llen_despachos_entrega on web.llen_despachos (entrega_id) where entrega_id is not null;

create or replace function web.llen_despacho_entrega() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones;
begin
  if tg_op = 'UPDATE' then new.entrega_id := old.entrega_id; end if; -- no se cambia: se anula y se vuelve a anotar
  if new.entrega_id is null then return new; end if;
  select * into a from web.rem_asignaciones where id = new.entrega_id for update; -- dos celulares a la vez: el segundo espera
  if tg_op = 'INSERT' then
    if a.id is null or not a.del_llenadero then raise exception 'VIAJE_NO_EXISTE'; end if;
    if exists (select 1 from web.llen_despachos where entrega_id = new.entrega_id and id <> new.id) then raise exception 'VIAJE_YA_CARGADO'; end if;
  end if;
  -- El agua ya salió: aunque el gerente lo haya cancelado, se recibe y a él le sale el aviso
  new.valor := 0; new.modo := 'Contado'; new.medio := null; new.motivo_valor := ''; new.empresa := 'Entregas';
  if tg_op = 'INSERT' then new.conductor := a.cliente; else new.conductor := old.conductor; end if;
  return new;
end;
$$;
drop trigger if exists trg_llen_despachos_entrega on web.llen_despachos;
create trigger trg_llen_despachos_entrega before insert or update on web.llen_despachos for each row execute function web.llen_despacho_entrega();

-- Igual que en el 76, menos la tarifa cuando es de una entrega
create or replace function web.llen_despacho_control() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_jefe boolean; v_tarde boolean := false; v_precio boolean := false; v_esperado bigint; v_placa text;
begin
  if auth.uid() is null then return new; end if; -- el sistema
  v_jefe := web.es_jefe('llenadero');
  if v_jefe and new.id like 'hd%' then return new; end if; -- la carga histórica
  if tg_op = 'INSERT' then
    if exists (select 1 from web.llen_anulados where id = new.id) then raise exception 'DESPACHO_ANULADO'; end if;
    -- Se hizo sin señal, o le cambiaron el precio cuando el celular todavía no lo sabía: el agua ya salió, se recibe y se anota
    v_tarde := new.creado_en < now() - interval '10 minutes';
    v_precio := v_tarde or exists (select 1 from web.llen_config where clave in ('precios', 'tarifas') and actualizado_en >= new.creado_en - interval '2 minutes');
  else
    if (new.valor, new.m3, new.modo, new.empresa, new.placa) is not distinct from (old.valor, old.m3, old.modo, old.empresa, old.placa) then return new; end if;
  end if;
  if new.entrega_id is not null then return new; end if; -- agua de una entrega: va en $ 0 y se cobra en Entregas (99)
  if new.modo = 'Crédito' and not v_jefe then
    v_placa := web.llen_norm_placa(new.placa);
    if not exists (select 1 from web.llen_placas p where web.llen_norm_placa(p.placa) = v_placa and p.modo = 'credito' and web.llen_norm_empresa(p.empresa) = web.llen_norm_empresa(new.empresa)) then
      if not v_tarde then raise exception 'SOLO_JEFE_CREDITO'; end if;
      perform web.turnos_anotar('llenadero', 'crédito sin autorizar', new.id, 'Llegó tarde, sin señal', null, to_jsonb(new));
    end if;
  end if;
  v_esperado := web.llen_valor_esperado(new.m3, new.modo, new.empresa);
  if new.valor < v_esperado then
    if v_jefe or v_precio then
      perform web.turnos_anotar('llenadero', 'menos de la tarifa', new.id, case when v_jefe then new.motivo_valor else 'Llegó tarde o el precio acababa de cambiar' end,
        jsonb_build_object('valor', v_esperado), to_jsonb(new));
    else raise exception 'SOLO_JEFE_VALOR';
    end if;
  end if;
  return new;
end;
$$;

-- Lo que falta por cargar. El Llenadero solo ve cliente, cantidad, carro y conductor: ni teléfono ni dirección.
create or replace function web.llen_viajes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'cliente', a.cliente, 'm3', a.cantidad, 'placa', coalesce(a.placa, ''), 'descripcion', coalesce(v.descripcion, ''),
      'conductor', a.conductor_nombre, 'fecha', a.fecha, 'urgente', a.prioridad = 'alta', 'entregada', a.estado = 'entregada') order by a.estado = 'entregada', a.fecha, a.prioridad, a.creada_en), '[]')
    from web.rem_asignaciones a left join web.rem_vehiculos v on v.placa = a.placa
    where a.del_llenadero and a.placa is not null and not exists (select 1 from web.llen_despachos d where d.entrega_id = a.id)
      and ((a.estado in ('pendiente', 'en_curso') and a.fecha <= v_hoy + 1) or (a.estado = 'entregada' and a.carga_revisada_en is null and a.terminada_en > now() - interval '7 days')));
end;
$$;

-- ---------- 3. Lo cargado contra lo entregado, para el gerente de Entregas ----------
create or replace function web.rem_cargas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'cliente', a.cliente, 'placa', coalesce(a.placa, ''), 'conductor', a.conductor_nombre, 'estado', a.estado, 'asignado', a.cantidad,
      'cargado', d.m3, 'cargado_en', d.creado_en, 'cargo_placa', d.placa, 'anoto', d.operador, 'numero', r.numero,
      'entregado', (select sum((i ->> 'cantidad')::numeric) from jsonb_array_elements(r.items) i where lower(i ->> 'unidad') in ('m³', 'm3'))) order by a.creada_en), '[]')
    from web.rem_asignaciones a left join web.llen_despachos d on d.entrega_id = a.id left join web.rem_remisiones r on r.id = a.remision_id
    where (a.del_llenadero or d.id is not null) and (a.estado in ('pendiente', 'en_curso') or (a.carga_revisada_en is null and a.terminada_en > now() - interval '7 days')));
end;
$$;

create or replace function web.rem_carga_revisada(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a web.rem_asignaciones;
begin
  if not web.es_jefe('remisiones') then raise exception 'SIN_PERMISO'; end if;
  select * into a from web.rem_asignaciones where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if a.carga_revisada_en is not null then return; end if;
  if a.estado in ('pendiente', 'en_curso') then raise exception 'CARGA_SIN_TERMINAR'; end if;
  update web.rem_asignaciones set carga_revisada_en = now(), carga_revisada_por = web.rem_yo() where id = p_id;
  perform web.rem_anotar('revisar carga de agua', a.cliente, null, null, jsonb_build_object('asignacion', p_id));
end;
$$;

revoke all on function web.rem_asignacion_llenadero(), web.llen_despacho_entrega(), web.llen_despacho_control() from public, anon, authenticated;
revoke all on function web.rem_servicio_llenadero(uuid, boolean), web.llen_viajes(), web.rem_cargas(), web.rem_carga_revisada(uuid) from public, anon, authenticated;
grant execute on function web.rem_servicio_llenadero(uuid, boolean), web.llen_viajes(), web.rem_cargas(), web.rem_carga_revisada(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no entra' as que, not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'web' and p.proname in ('rem_servicio_llenadero', 'llen_viajes', 'rem_cargas', 'rem_carga_revisada') and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'el agua potable se carga en el Llenadero', exists (select 1 from web.rem_servicios where del_llenadero)
union all select 'un viaje se carga una sola vez', to_regclass('web.llen_despachos_entrega') is not null
union all select 'el agua de una entrega va en $ 0', (select count(*) = 1 from pg_trigger where tgname = 'trg_llen_despachos_entrega') and (select prosrc like '%entrega_id%' from pg_proc where oid = 'web.llen_despacho_control()'::regprocedure);
