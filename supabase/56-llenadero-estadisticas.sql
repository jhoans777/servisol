-- ============================================================
-- Servisol Group · Llenadero: estadísticas de 15 días, 1 mes y 1 año (instalar después del 55)
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- SOLO LEE: no crea tablas, no borra ni cambia despachos, gastos, pagos ni turnos.
--
--   * Las sumas se hacen aquí: la página recibe una sola respuesta ya resumida, no miles de filas.
--   * No se mezclan fechas: contado y crédito van por la fecha del DESPACHO; recaudo_pagos, por la fecha del PAGO.
--     Por eso credito_pagado (ventas del período que ya se cobraron) y recaudo_pagos (plata que entró) no tienen que ser iguales.
--   * Es SOLO de administradores y gerentes del llenadero (web.es_jefe('llenadero')).
-- ============================================================

do $$
begin
  if to_regclass('web.llen_pagos_credito') is null then
    raise exception 'Falta instalar primero 55-llenadero-empresas-pagos.sql';
  end if;
end $$;

-- p_modo: '15d' (15 días hasta p_referencia) | 'mes' (el mes de p_referencia) | 'anio' (enero a diciembre de su año)
-- p_empresa_norm: null = todas. Con empresa, gastos y caja_neta van en null: los gastos son de todo el llenadero.
create or replace function web.llen_estadisticas_periodo(p_modo text, p_referencia date, p_empresa_norm text default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_ref   date := coalesce(p_referencia, (now() at time zone 'America/Bogota')::date);
  v_emp   text := nullif(web.llen_norm_empresa(p_empresa_norm), '');
  v_desde date;
  v_hasta date;
  v_paso  text := case when p_modo = 'anio' then 'month' else 'day' end;
  v_salto interval := case when p_modo = 'anio' then interval '1 month' else interval '1 day' end;
  v       jsonb;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO' using errcode = '42501'; end if;
  if p_modo is null or p_modo not in ('15d', 'mes', 'anio') then raise exception 'MODO_NO_VALIDO'; end if;
  if v_ref not between date '2000-01-01' and date '2100-12-31' then raise exception 'FECHA_NO_VALIDA'; end if;

  if p_modo = '15d' then
    v_desde := v_ref - 14;
    v_hasta := v_ref;
  elsif p_modo = 'mes' then
    v_desde := date_trunc('month', v_ref::timestamp)::date;
    v_hasta := (v_desde + interval '1 month')::date - 1;
  else
    v_desde := make_date(extract(year from v_ref)::int, 1, 1);
    v_hasta := make_date(extract(year from v_ref)::int, 12, 31);
  end if;

  with ventas as materialized (
    select date_trunc(v_paso, d.fecha::timestamp)::date as periodo, d.creado_en, d.placa, web.llen_norm_placa(d.placa) as placa_norm,
      coalesce(nullif(web.llen_norm_empresa(d.empresa), ''), 'particular') as emp,
      btrim(regexp_replace(d.empresa, '\s+', ' ', 'g')) as nombre,
      coalesce(nullif(btrim(d.operador), ''), 'Sin registrar') as operador,
      d.m3, d.valor, d.medio,
      case when d.modo <> 'Crédito' then d.valor else 0 end as contado,
      case when d.modo = 'Crédito' and d.pago_credito_id is not null then d.valor else 0 end as pagado,
      case when d.modo = 'Crédito' and d.pago_credito_id is null then d.valor else 0 end as pendiente
    from web.llen_despachos d
    where d.fecha between v_desde and v_hasta
      and (v_emp is null or coalesce(nullif(web.llen_norm_empresa(d.empresa), ''), 'particular') = v_emp)
  ), por_venta as (
    select periodo, count(*) as despachos, sum(m3) as m3, sum(contado) as contado, sum(pagado) as pagado, sum(pendiente) as pendiente
    from ventas group by periodo
  ), por_pago as (
    select date_trunc(v_paso, g.fecha_pago::timestamp)::date as periodo, sum(g.valor_total) as valor
    from web.llen_pagos_credito g
    where g.estado = 'activo' and g.fecha_pago between v_desde and v_hasta and (v_emp is null or g.empresa_norm = v_emp)
    group by 1
  ), por_gasto as (
    select date_trunc(v_paso, x.fecha::timestamp)::date as periodo, sum(x.valor) as valor
    from web.llen_gastos x where v_emp is null and x.fecha between v_desde and v_hasta
    group by 1
  ), serie as ( -- todos los días o los 12 meses, aunque no haya ventas
    select s.p::date as periodo, coalesce(a.despachos, 0) as despachos, coalesce(a.m3, 0) as m3, coalesce(a.contado, 0) as contado,
      coalesce(a.pagado, 0) as credito_pagado, coalesce(a.pendiente, 0) as credito_pendiente, coalesce(b.valor, 0) as recaudo_pagos,
      case when v_emp is null then coalesce(c.valor, 0) end as gastos,
      case when v_emp is null then coalesce(a.contado, 0) + coalesce(b.valor, 0) - coalesce(c.valor, 0) end as caja_neta
    from generate_series(v_desde::timestamp, v_hasta::timestamp, v_salto) as s(p)
      left join por_venta a on a.periodo = s.p::date
      left join por_pago b on b.periodo = s.p::date
      left join por_gasto c on c.periodo = s.p::date
  ), empresas as (
    select v1.emp as empresa_norm, coalesce(max(c.nombre), (array_agg(nullif(v1.nombre, '') order by v1.creado_en desc))[1], 'Particular') as empresa,
      sum(v1.m3) as m3, count(*) as viajes, sum(v1.contado) as contado, sum(v1.pagado) as credito_pagado, sum(v1.pendiente) as credito_pendiente
    from ventas v1 left join web.llen_clientes c on c.nombre_norm = v1.emp
    group by v1.emp
  ), placas as (
    select v1.placa_norm, (array_agg(v1.placa order by v1.creado_en desc))[1] as placa, (array_agg(nullif(v1.nombre, '') order by v1.creado_en desc))[1] as empresa,
      sum(v1.m3) as m3, count(*) as viajes, sum(v1.valor) as valor
    from ventas v1 group by v1.placa_norm order by 4 desc, 1 limit 20
  ), operadores as (
    select operador, sum(m3) as m3, count(*) as viajes, sum(valor) as valor from ventas group by operador order by 2 desc, 1 limit 20
  )
  select jsonb_build_object(
    'modo', p_modo, 'desde', v_desde, 'hasta', v_hasta, 'empresa_norm', v_emp,
    'series', (select jsonb_agg(to_jsonb(s) order by s.periodo) from serie s),
    'totales', (select jsonb_build_object('despachos', sum(s.despachos), 'm3', sum(s.m3), 'contado', sum(s.contado), 'credito_pagado', sum(s.credito_pagado),
        'credito_pendiente', sum(s.credito_pendiente), 'recaudo_pagos', sum(s.recaudo_pagos), 'gastos', sum(s.gastos), 'caja_neta', sum(s.caja_neta),
        'transferencia', (select coalesce(sum(contado), 0) from ventas where medio = 'Transferencia'),
        'empresas', (select count(*) from empresas), 'placas', (select count(distinct placa_norm) from ventas)) from serie s),
    'resumen_empresas', (select coalesce(jsonb_agg(to_jsonb(e) order by e.m3 desc, e.empresa), '[]'::jsonb)
        from (select * from empresas order by m3 desc, empresa limit 20) e),
    'resumen_placas_operadores', jsonb_build_object(
      'placas', (select coalesce(jsonb_agg(jsonb_build_object('placa', p.placa, 'empresa', coalesce(p.empresa, 'Particular'), 'm3', p.m3, 'viajes', p.viajes, 'valor', p.valor,
          'capacidad_m3', coalesce(
            (select max(x.capacidad_recomendada_m3) from web.llen_placas x where web.llen_norm_placa(x.placa) = p.placa_norm),
            (select max(x.capacidad_recomendada_m3) from web.llenadero_placas_contado x where x.placa_normalizada = p.placa_norm and x.activo)))
          order by p.m3 desc, p.placa), '[]'::jsonb) from placas p),
      'operadores', (select coalesce(jsonb_agg(to_jsonb(o) order by o.m3 desc, o.operador), '[]'::jsonb) from operadores o))
  ) into v;
  return v;
end;
$$;

revoke all on function web.llen_estadisticas_periodo(text, date, text) from public, anon;
grant execute on function web.llen_estadisticas_periodo(text, date, text) to authenticated;

-- Que la página vea la función nueva de una vez
notify pgrst, 'reload schema';

-- ---------- Comprobar (solo lee) ----------
select
  count(*) as funcion_1,
  bool_and(p.prosecdef and p.provolatile = 's') as segura_y_solo_lee_true,
  bool_and(exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')) as search_path_fijo_true,
  bool_and(p.prosrc like '%web.es_jefe(''llenadero'')%') as valida_jefe_true,
  bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) as sin_sesion_false,
  bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) as con_sesion_true
from pg_proc p
where p.pronamespace = 'web'::regnamespace and p.proname = 'llen_estadisticas_periodo';
