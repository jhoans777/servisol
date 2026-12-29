-- ============================================================
-- Servisol Group · 94 · Llenadero: el cierre del día
-- Ejecutar DESPUÉS del 93, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos ni cambia ventas, consignaciones o cierres. Córralo ANTES de publicar la página.
--   1 · Cierre del día (administradores y gerentes): efectivo, gastos, lo consignado y lo que falta, sumando los turnos de ese día.
--   2 · El administrador o gerente que cobró en efectivo anota que metió esa plata en la caja fuerte. No entra a la caja de ningún turno.
-- ============================================================
begin;

do $$ begin
  if to_regprocedure('web.llen_favores()') is null or to_regprocedure('web.llen_recibido_jefes(date, date)') is null then
    raise exception 'Primero instale los archivos 84 y 93';
  end if;
end $$;

-- ---------- Lo que los administradores y gerentes metieron en la caja fuerte ----------
create table if not exists web.llen_guardado_jefes (
  id         uuid primary key,
  dia        date not null,
  persona    uuid not null references web.perfiles (id),
  valor      bigint not null check (valor > 0),
  creado_en  timestamptz not null default now(),
  anulado    boolean not null default false,
  motivo     text not null default ''
);
create index if not exists llen_guardado_jefes_dia on web.llen_guardado_jefes (dia);
alter table web.llen_guardado_jefes enable row level security;
revoke all on web.llen_guardado_jefes from public, anon, authenticated; -- solo por las funciones de abajo

-- Efectivo que recibió cada administrador o gerente ese día (igual que llen_recibido_jefes) y cuánto ya guardó
create or replace function web.llen_efectivo_jefes(p_dia date) returns table (persona uuid, efectivo bigint, guardado bigint)
language sql stable security definer set search_path = '' as $$
  with m as (
    select creado_por quien, valor::bigint v from web.llen_despachos
      where fecha = p_dia and (por_admin or turno_id like 'hist-adm-%') and modo = 'Contado' and coalesce(medio, 'Efectivo') <> 'Transferencia'
    union all
    select registrado_por, valor_total::bigint from web.llen_pagos_credito where estado = 'activo' and metodo = 'Efectivo' and fecha_pago = p_dia
    union all
    select registrado_por, valor::bigint from web.llen_anticipos where estado = 'activo' and metodo = 'Efectivo' and fecha_pago = p_dia
  ), r as (select quien, sum(v)::bigint v from m where quien is not null group by quien),
  g as (select x.persona, sum(x.valor)::bigint v from web.llen_guardado_jefes x where x.dia = p_dia and not x.anulado group by x.persona)
  select coalesce(r.quien, g.persona), coalesce(r.v, 0), coalesce(g.v, 0) from r full join g on g.persona = r.quien
  where coalesce(r.v, 0) <> 0 or coalesce(g.v, 0) <> 0;
$$;

create or replace function web.llen_guardar_efectivo(p_id uuid, p_dia date, p_valor bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare v_falta bigint; g web.llen_guardado_jefes;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if p_id is null or p_valor is null or p_valor <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_dia is null or p_dia > web.llen_hoy() then raise exception 'FECHA_NO_VALIDA'; end if;
  perform pg_advisory_xact_lock(hashtextextended('guardado:' || auth.uid()::text, 0));
  select * into g from web.llen_guardado_jefes where id = p_id;
  if found then -- se repitió el envío
    if g.persona is distinct from auth.uid() or g.dia <> p_dia or g.valor <> p_valor then raise exception 'CONSIGNACION_REPETIDA'; end if;
    return;
  end if;
  select x.efectivo - x.guardado into v_falta from web.llen_efectivo_jefes(p_dia) x where x.persona = auth.uid();
  if p_valor > coalesce(v_falta, 0) then raise exception 'CONSIGNACION_MAYOR pendiente=%', greatest(coalesce(v_falta, 0), 0); end if;
  insert into web.llen_guardado_jefes (id, dia, persona, valor) values (p_id, p_dia, auth.uid(), p_valor);
end;
$$;

-- La anula quien la hizo o un administrador. No se borra
create or replace function web.llen_guardado_anular(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare g web.llen_guardado_jefes; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into g from web.llen_guardado_jefes where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if g.persona is distinct from auth.uid() and not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if g.anulado then raise exception 'YA_ANULADA'; end if;
  update web.llen_guardado_jefes set anulado = true, motivo = v where id = p_id;
  perform web.turnos_anotar('llenadero', 'efectivo de administración: anulado', p_id::text, v, jsonb_build_object('valor', g.valor, 'dia', g.dia), null);
end;
$$;

-- ---------- El día completo: turnos que se abrieron ese día y lo de administradores y gerentes ----------
-- falta: lo que HOY sigue sin consignar de ese día; baja sola cuando la persona paga su saldo después
create or replace function web.llen_cierre_dia(p_dia date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_turnos jsonb; v_jefes jsonb;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if p_dia is null or p_dia > web.llen_hoy() then raise exception 'FECHA_NO_VALIDA'; end if;
  select coalesce(jsonb_agg(to_jsonb(y) order by y.abierto_en desc), '[]'::jsonb) into v_turnos from (
    select t.id, t.numero, coalesce(p.nombre, t.operador, 'Sin nombre') nombre, t.abierto_en, t.cerrado_en, t.estado = 'cerrado' cerrado, coalesce(t.motivo_caja, '') motivo,
      (c.j->>'efectivo')::bigint efectivo, (c.j->>'gastos')::bigint gastos,
      (c.j->>'consignado')::bigint + coalesce((select sum(a.valor) from web.turnos_abonos_saldo a join web.llen_consignaciones k on k.id = a.consignacion_id and not k.anulado
        where a.punto = 'llenadero' and a.turno_id = t.id), 0)::bigint consignado,
      greatest(0, case when t.estado <> 'cerrado' then (c.j->>'pendiente')::bigint
        when t.saldo_de is null then coalesce(t.pendiente, 0) else coalesce((select s.saldo from web.turnos_saldos('llenadero', t.saldo_de) s where s.turno = t.id), 0) end) falta
    from web.llen_turnos t cross join lateral (select web.llen_caja(t.id) j) c left join web.perfiles p on p.id = t.abierto_por
    where t.id not like 'hist-%' and t.abierto_en >= p_dia::timestamp at time zone 'America/Bogota' and t.abierto_en < (p_dia + 1)::timestamp at time zone 'America/Bogota') y;
  select coalesce(jsonb_agg(jsonb_build_object('nombre', coalesce(p.nombre, 'Sin nombre'), 'yo', x.persona = auth.uid(), 'efectivo', x.efectivo, 'consignado', x.guardado, 'falta', greatest(0, x.efectivo - x.guardado),
      'guardados', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'valor', g.valor, 'creado_en', g.creado_en) order by g.creado_en), '[]'::jsonb)
        from web.llen_guardado_jefes g where g.dia = p_dia and g.persona = x.persona and not g.anulado)) order by p.nombre), '[]'::jsonb) into v_jefes
    from web.llen_efectivo_jefes(p_dia) x left join web.perfiles p on p.id = x.persona;
  return jsonb_build_object('dia', p_dia, 'turnos', v_turnos, 'jefes', v_jefes);
end;
$$;

revoke all on function web.llen_efectivo_jefes(date), web.llen_guardar_efectivo(uuid, date, bigint), web.llen_guardado_anular(uuid, text), web.llen_cierre_dia(date) from public, anon, authenticated;
grant execute on function web.llen_guardar_efectivo(uuid, date, bigint), web.llen_guardado_anular(uuid, text), web.llen_cierre_dia(date) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el cierre del día está' as que, has_function_privilege('authenticated', 'web.llen_cierre_dia(date)', 'EXECUTE') as bien
union all select 'administradores y gerentes guardan su efectivo', has_function_privilege('authenticated', 'web.llen_guardar_efectivo(uuid, date, bigint)', 'EXECUTE')
union all select 'el público no entra', not has_function_privilege('anon', 'web.llen_cierre_dia(date)', 'EXECUTE') and not has_table_privilege('authenticated', 'web.llen_guardado_jefes', 'SELECT');
