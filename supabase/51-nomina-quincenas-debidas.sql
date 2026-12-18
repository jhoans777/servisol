-- ============================================================
-- Servisol Group · Nómina: cuántas quincenas se le deben a cada persona (instalar después del 50).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Antes del 15 o del 30: al día. Desde ese día y hasta la siguiente fecha de pago: pendiente.
--   Si llega la siguiente fecha de pago y sigue sin pagar: se le deben tantas quincenas.
--   Se cuenta desde la quincena del 30 de diciembre de 2026: las anteriores se pagaron sin esta página.
--   Solo lee: no cambia fichas ni pagos.
-- ============================================================

-- Quincenas sin pagar cuya fecha de pago ya llegó: [{anio, mes, quincena, pago, vence, neto}]
--   vence: la siguiente fecha de pago · neto: lo que se debe, sin descontar préstamos
create or replace function web.nom_debe(e web.nom_empleados, p_hoy date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('anio', x.anio, 'mes', x.mes, 'quincena', x.quincena, 'pago', x.pago, 'vence', x.vence,
      'neto', (web.nom_calcular(e, coalesce(x.dias, 0), x.valor_diario, 0, e.bono_junto, web.nom_valores_en(x.hasta))->>'neto')::bigint) order by x.pago), '[]'::jsonb)
  from (
    select c.anio, c.mes, c.quincena, f.hasta, f.pago, l.valor_diario,
      case when c.quincena = 1 then (web.nom_fechas(c.anio, c.mes, 2)).pago else (make_date(c.anio, c.mes, 15) + interval '1 month')::date end as vence,
      case when e.tipo_contrato = 'fijo' then null
           when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados
           else web.nom_dias_defecto(e, f.desde, f.hasta) end as dias
    from (select extract(year from g)::int as anio, extract(month from g)::int as mes, n as quincena
          from generate_series(timestamp '2026-12-01', p_hoy::timestamp, interval '1 month') g cross join generate_series(1, 2) n) c
    cross join lateral web.nom_fechas(c.anio, c.mes, c.quincena) f
    left join web.nomina_quincenas q on q.anio = c.anio and q.mes = c.mes and q.quincena = c.quincena
    left join web.nomina_liquidaciones l on l.quincena_id = q.id and l.empleado_id = e.id
    where f.pago between date '2026-12-30' and p_hoy and l.pagado_en is null
      -- no se le debe lo de antes de entrar (si no tiene fecha de ingreso, lo de antes de registrarlo)
      and f.hasta >= coalesce(e.fecha_ingreso, (e.creado_en at time zone 'America/Bogota')::date)
  ) x
  -- Por días: si ya pasó la siguiente fecha y no tiene días, es que no trabajó esa quincena
  where e.tipo_contrato = 'fijo' or x.dias > 0 or x.vence > p_hoy;
$$;

-- ---------- Lista: igual que en el 49, con lo que se debe ----------
create or replace function web.nom_quincena(p_anio int, p_mes int, p_quincena int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f record; v_hoy date := (now() at time zone 'America/Bogota')::date; par web.nomina_valores;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into f from web.nom_fechas(p_anio, p_mes, p_quincena);
  par := web.nom_valores_en(f.hasta);
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'quincena', p_quincena,
    'desde', f.desde, 'hasta', f.hasta, 'pago', f.pago,
    'parametros', jsonb_build_object('desde', par.desde, 'smmlv', par.smmlv, 'auxilio_mensual', par.auxilio_mensual,
        'auxilio_tope', par.auxilio_tope, 'salud_pct', par.salud_pct, 'pension_pct', par.pension_pct),
    'filas', (select coalesce(jsonb_agg(jsonb_build_object(
        'empleado_id', e.id, 'debe', case when e.activo and web.nom_registrado(e.cedula) then web.nom_debe(e, v_hoy) else '[]'::jsonb end, 'nombre', e.nombre, 'cedula', e.cedula, 'puestos', e.puestos,
        'tipo', e.tipo_contrato, 'periodo', e.periodo, 'correo', coalesce(nullif(e.correo, ''), (select p.correo from web.perfiles p where p.cedula = e.cedula), ''), 'telefono', e.telefono, 'medio_pago', e.medio_pago,
        'numero_cuenta', e.numero_cuenta, 'salario', case when e.tipo_contrato = 'fijo' and e.salario = 0 then par.smmlv else e.salario end, 'es_minimo', e.tipo_contrato = 'fijo' and e.salario = 0, 'tarifa_diaria', round(e.tarifa_diaria),
        'bono', e.bono_fijo_mensual, 'bono_junto', e.bono_junto, 'bono_salarial', e.bono_salarial, 'auxilio', e.auxilio_transporte, 'seguridad', e.aplica_seguridad_social,
        'dias', case when e.tipo_contrato = 'fijo' then null
                     when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados
                     else web.nom_dias_defecto(e, f.desde, f.hasta) end,
        'valor_diario', l.valor_diario, 'nota', coalesce(l.nota, ''),
        'prestamo', case when l.detalle_json <> '{}'::jsonb then l.anticipo_descuento
                         else coalesce((select least(pr.valor_cuota, pr.saldo_pendiente) from web.nomina_prestamos pr
                           where pr.empleado_id = e.id and pr.activo and (pr.creado_en at time zone 'America/Bogota')::date <= f.hasta
                           order by pr.creado_en limit 1), 0) end,
        'pagado', l.pagado_en is not null, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot)
      order by e.nombre, e.id), '[]'::jsonb)
      from web.nom_empleados e
      left join web.nomina_liquidaciones l on l.empleado_id = e.id and l.quincena_id =
        (select q.id from web.nomina_quincenas q where q.anio = p_anio and q.mes = p_mes and q.quincena = p_quincena)
      where not web.nom_excluido(e.cedula)
        and (l.pagado_en is not null -- lo ya pagado se sigue viendo aunque la persona se haya ido
          or (e.activo and web.nom_registrado(e.cedula) and (e.fecha_ingreso is null or e.fecha_ingreso <= f.hasta)))));
end $$;

revoke all on function web.nom_debe(web.nom_empleados, date) from public, anon, authenticated;
revoke all on function web.nom_quincena(int, int, int) from public, anon;
grant execute on function web.nom_quincena(int, int, int) to authenticated;

notify pgrst, 'reload schema';

-- Verificación: hasta el 29 de diciembre de 2026, con_deuda debe dar 0
select
  (select count(*) from pg_catalog.pg_proc where pronamespace = 'web'::regnamespace and proname = 'nom_debe') as debe_1,
  (select count(*) from web.nom_empleados e where e.activo and web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula)
     and web.nom_debe(e, (now() at time zone 'America/Bogota')::date) <> '[]'::jsonb) as con_deuda;
