-- Servisol Group · Parqueadero: cuentas por día para la pestaña Reportes (solo administrador y gerente).
-- Va después del 88. Solo lee: no crea tablas ni cambia o borra datos. Se puede repetir.
--   * La plata y el carro que pagó cuentan el día en que se cobró (hora de Colombia), no el día en que se abrió el turno.
--   * Mensualidades: las de caja y las que recibió gerencia, el día del pago. Lo anulado no suma; lo corregido va con el valor corregido.
--   * Pico: lo más que hubo adentro al mismo tiempo. Un carro sin salida registrada sigue contando como adentro.
begin;

create or replace function web.parq_reporte(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hoy date := (now() at time zone 'America/Bogota')::date; v_fin date := least(p_hasta, v_hoy); a timestamptz; b timestamptz;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 800 then raise exception 'FECHAS_NO_VALIDAS'; end if;
  a := p_desde::timestamp at time zone 'America/Bogota'; b := (v_fin + 1)::timestamp at time zone 'America/Bogota';
  return jsonb_build_object('hoy', v_hoy,
    -- Desde cuándo se usa la app: los días de antes no cuentan como días malos
    'primero', (select (min(t) at time zone 'America/Bogota')::date from (select min(abierto_en) t from web.parq_turnos union all select min(creado_en) from web.parq_mensualidades) x),
    'dias', coalesce((
      with dias as (select g::date dia from generate_series(p_desde::timestamp, v_fin::timestamp, interval '1 day') g),
      car as (
        select (salida_en at time zone 'America/Bogota')::date dia, count(*) filter (where cobrado > 0) pagaron, coalesce(sum(cobrado), 0)::bigint valor
        from web.parq_estadias where tipo = 'diario' and estado = 'cerrada' and not cobro_anulado and salida_en >= a and salida_en < b group by 1),
      men as (
        select (creado_en at time zone 'America/Bogota')::date dia, count(*) n, sum(valor)::bigint valor
        from web.parq_mensualidades where not anulado and creado_en >= a and creado_en < b group by 1),
      ent as (
        select (entrada_en at time zone 'America/Bogota')::date dia, count(*) n
        from web.parq_estadias where estado <> 'anulada' and entrada_en >= a and entrada_en < b group by 1),
      gas as (
        select (creado_en at time zone 'America/Bogota')::date dia, sum(valor)::bigint valor
        from web.parq_gastos where creado_en >= a and creado_en < b group by 1),
      -- Los que estuvieron adentro en algún momento del período
      est as (
        select greatest(entrada_en, a) en, salida_en sa, (tipo = 'mensual')::int mensual
        from web.parq_estadias where estado <> 'anulada' and entrada_en < b and (salida_en is null or (salida_en > a and salida_en > entrada_en))),
      -- Cada entrada suma, cada salida resta, y la medianoche no cambia nada: es para saber con cuántos empezó el día
      mov as (
        select en t, 1 d, mensual from est union all select sa, -1, mensual from est where sa < b
        union all select dia::timestamp at time zone 'America/Bogota', 0, 0 from dias),
      -- Todo lo que pasa en el mismo instante se cuenta junto: si uno sale y otro entra a la vez, no son dos adentro
      cta as (select t, sum(sum(d)) over (order by t) n, sum(sum(d * mensual)) over (order by t) nm from mov group by t),
      pico as (select distinct on (1) (t at time zone 'America/Bogota')::date dia, t, n, nm from cta order by 1, n desc, t)
      select jsonb_agg(jsonb_build_object('d', x.dia, 'pagaron', coalesce(car.pagaron, 0), 'diarios', coalesce(car.valor, 0),
        'meses_n', coalesce(men.n, 0), 'meses', coalesce(men.valor, 0), 'entraron', coalesce(ent.n, 0), 'gastos', coalesce(gas.valor, 0),
        'pico', coalesce(pico.n, 0), 'pico_m', coalesce(pico.nm, 0), 'pico_en', case when pico.n > 0 then pico.t end) order by x.dia)
      from dias x left join car using (dia) left join men using (dia) left join ent using (dia) left join gas using (dia) left join pico using (dia)), '[]'::jsonb));
end;
$$;
revoke all on function web.parq_reporte(date, date) from public, anon, authenticated;
grant execute on function web.parq_reporte(date, date) to authenticated;
commit;

-- Comprobación: las dos filas deben decir true
select 'los jefes pueden pedir el reporte' as que, has_function_privilege('authenticated', 'web.parq_reporte(date, date)', 'EXECUTE') as bien
union all select 'sin entrar a la cuenta no se puede', not has_function_privilege('anon', 'web.parq_reporte(date, date)', 'EXECUTE');
