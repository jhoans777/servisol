-- ============================================================
-- 105 · Nómina cuenta desde el 1 de enero de 2027
-- Después del 62. No borra ni cambia datos: solo reemplaza la función que dice qué se debe. Se puede repetir.
--   · La primera quincena que cuenta es la del 1 al 15 de enero, con pago el 15. Lo anterior se pagó por fuera de la página.
--   · Si vuelve a ejecutar el 51 o el 62, ejecute también este al final.
-- ============================================================
begin;
create or replace function web.nom_debe(e web.nom_empleados, p_hoy date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('anio', x.anio, 'mes', x.mes, 'quincena', x.quincena, 'pago', x.pago, 'vence', x.vence,
      'neto', case when e.tipo_contrato = 'por_turno'
        then (web.nom_calcular_turnos(coalesce((web.nom_reporte(e, x.anio, x.mes, x.quincena)).turnos, 0), e.valor_turno, x.ajuste)->>'neto')::bigint
        else (web.nom_calcular(e, coalesce(x.dias, 0), x.valor_diario, 0, e.bono_junto, web.nom_valores_en(x.hasta))->>'neto')::bigint end) order by x.pago), '[]'::jsonb)
  from (
    select c.anio, c.mes, c.quincena, f.hasta, f.pago, l.valor_diario, coalesce(l.ajuste_manual, 0) as ajuste,
      case when c.quincena = 1 then (web.nom_fechas(c.anio, c.mes, 2)).pago else (make_date(c.anio, c.mes, 15) + interval '1 month')::date end as vence,
      case when e.tipo_contrato = 'fijo' then null
           -- por turno: los reportados; si no se ha enviado, los de Horarios (solo para saber si se le debe algo)
           when e.tipo_contrato = 'por_turno' then coalesce((web.nom_reporte(e, c.anio, c.mes, c.quincena)).turnos,
             (select sum(t.turnos) from web.parq_turnos_entre(f.desde, f.hasta) t join web.perfiles p on p.id = t.persona where p.cedula = e.cedula))
           when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados
           else web.nom_dias_defecto(e, f.desde, f.hasta) end as dias
    from (select extract(year from g)::int as anio, extract(month from g)::int as mes, n as quincena
          from generate_series(timestamp '2026-12-01', p_hoy::timestamp, interval '1 month') g cross join generate_series(1, 2) n) c
    cross join lateral web.nom_fechas(c.anio, c.mes, c.quincena) f
    left join web.nomina_quincenas q on q.anio = c.anio and q.mes = c.mes and q.quincena = c.quincena
    left join web.nomina_liquidaciones l on l.quincena_id = q.id and l.empleado_id = e.id
    where f.pago between date '2027-01-15' and p_hoy and l.pagado_en is null
      -- no se le debe lo de antes de entrar (si no tiene fecha de ingreso, lo de antes de registrarlo)
      and f.hasta >= coalesce(e.fecha_ingreso, (e.creado_en at time zone 'America/Bogota')::date)
  ) x
  -- Por días: si ya pasó la siguiente fecha y no tiene días, es que no trabajó esa quincena
  where e.tipo_contrato = 'fijo' or x.dias > 0 or x.vence > p_hoy;
$$;
revoke all on function web.nom_debe(web.nom_empleados, date) from public, anon, authenticated;
commit;

-- Revisión: debe mostrar true en todas las filas
select 'diciembre no sale pendiente' as que, not exists (select 1 from web.nom_empleados e where web.nom_debe(e, date '2027-01-14') <> '[]'::jsonb) as bien
union all select 'el primer pago es el del 15 de enero', not exists (select 1 from web.nom_empleados e, jsonb_array_elements(web.nom_debe(e, date '2027-01-15')) d where d->>'pago' <> '2027-01-15')
union all select 'nadie la llama por fuera', not has_function_privilege('authenticated', 'web.nom_debe(web.nom_empleados, date)', 'EXECUTE') and not has_function_privilege('anon', 'web.nom_debe(web.nom_empleados, date)', 'EXECUTE');
