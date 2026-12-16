-- ============================================================
-- Servisol Group · Nómina — Fase 2: liquidar la quincena.
-- Ejecutar DESPUÉS de 30-nomina-completo.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Divisor legal: 220 horas/mes. Recargos y horas extra se calculan sobre el valor hora
--   ordinaria (salario o tarifa diaria x 30, dividido en 220), con el porcentaje que le
--   corresponde a cada una (son el recargo o el valor total de la hora, según la ley).
--   Incapacidad común: los primeros 2 días a cargo del empleador y, desde el día 3, al
--   66.67 % (lo paga la EPS). Incapacidad laboral (ARL): el 100 %, desde el día 1.
-- ============================================================

create or replace function web.nom_prestamo_activo(p_empleado uuid)
returns web.nomina_prestamos language sql stable security definer set search_path = '' as $$
  select * from web.nomina_prestamos where empleado_id = p_empleado and activo order by creado_en limit 1;
$$;

-- Días trabajados por defecto: para quien está en parqueadero, cuenta los turnos agendados
-- (no faltados) en la semana corrida dentro del rango de la quincena; identifica a la persona
-- por cédula (nom_empleados.cedula = perfiles.cedula). Quien no tenga turnos agendados, o no
-- esté en esa zona, recibe el valor por defecto según su modalidad.
create or replace function web.nom_dias_defecto(p_empleado web.nom_empleados, p_desde date, p_hasta date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v_dias int;
begin
  if p_empleado.zona_trabajo = 'parqueadero' and p_empleado.cedula is not null then
    select count(distinct a.dia) into v_dias
    from web.parq_agenda a join web.perfiles pf on pf.id = a.persona
    where pf.cedula = p_empleado.cedula and a.tipo = 'turno' and not a.falto and a.dia between p_desde and p_hasta;
    if v_dias > 0 then return v_dias; end if;
  end if;
  return case when p_empleado.tipo_contrato = 'fijo' then 15 else 0 end;
end $$;

-- ---------- Cargar (o traer) el borrador de una quincena ----------
create or replace function web.nom_cargar_borrador_quincena(p_anio int, p_mes int, p_quincena int,
  p_smmlv bigint default null, p_aux bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_q web.nomina_quincenas;
  v_desde date; v_hasta date;
  e web.nom_empleados;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if p_quincena not in (1, 2) then raise exception 'QUINCENA_NO_VALIDA'; end if;
  v_desde := make_date(p_anio, p_mes, 1) + (case when p_quincena = 2 then 15 else 0 end);
  v_hasta := case when p_quincena = 1 then make_date(p_anio, p_mes, 15)
                  else (make_date(p_anio, p_mes, 1) + interval '1 month - 1 day')::date end;

  select * into v_q from web.nomina_quincenas where anio = p_anio and mes = p_mes and quincena = p_quincena;
  if not found then
    insert into web.nomina_quincenas (anio, mes, quincena, smmlv, aux_transporte_base, creado_por)
    values (p_anio, p_mes, p_quincena, coalesce(p_smmlv, 1750905), coalesce(p_aux, 249095), auth.uid())
    returning * into v_q;
  elsif v_q.estado = 'borrador' and (p_smmlv is not null or p_aux is not null) then
    update web.nomina_quincenas set smmlv = coalesce(p_smmlv, smmlv), aux_transporte_base = coalesce(p_aux, aux_transporte_base)
    where id = v_q.id returning * into v_q;
  end if;

  if v_q.estado = 'borrador' then
    for e in select * from web.nom_empleados where activo loop
      insert into web.nomina_liquidaciones (quincena_id, empleado_id, dias_trabajados, anticipo_descuento)
      values (v_q.id, e.id, web.nom_dias_defecto(e, v_desde, v_hasta), coalesce((web.nom_prestamo_activo(e.id)).valor_cuota, 0))
      on conflict (quincena_id, empleado_id) do nothing;
    end loop;
  end if;

  return jsonb_build_object('quincena', to_jsonb(v_q), 'desde', v_desde, 'hasta', v_hasta,
    'liquidaciones', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'empleado_id', l.empleado_id, 'dias_trabajados', l.dias_trabajados,
        'dias_incapacidad', l.dias_incapacidad, 'tipo_incapacidad', l.tipo_incapacidad,
        'horas_recargo_nocturno', l.horas_recargo_nocturno, 'horas_extra_diurna', l.horas_extra_diurna,
        'horas_extra_nocturna', l.horas_extra_nocturna, 'horas_dom_diurna', l.horas_dom_diurna,
        'horas_dom_nocturna', l.horas_dom_nocturna, 'horas_extra_dom_diurna', l.horas_extra_dom_diurna,
        'horas_extra_dom_nocturna', l.horas_extra_dom_nocturna, 'bono_extra', l.bono_extra,
        'anticipo_descuento', l.anticipo_descuento, 'valor_devengado', l.valor_devengado,
        'valor_deducciones', l.valor_deducciones, 'neto_pagar', l.neto_pagar,
        'es_liquidacion_final', l.es_liquidacion_final, 'prima_proporcional', l.prima_proporcional,
        'cesantias_proporcional', l.cesantias_proporcional, 'intereses_cesantias', l.intereses_cesantias,
        'vacaciones_proporcional', l.vacaciones_proporcional, 'detalle_json', l.detalle_json,
        'empleado', jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo,
          'tipo_contrato', e.tipo_contrato, 'zona_trabajo', e.zona_trabajo, 'salario', e.salario,
          'tarifa_diaria', e.tarifa_diaria, 'bono_fijo_mensual', e.bono_fijo_mensual,
          'auxilio_transporte', e.auxilio_transporte, 'aplica_seguridad_social', e.aplica_seguridad_social,
          'medio_pago', e.medio_pago, 'numero_cuenta', e.numero_cuenta, 'nombre_proyecto', e.nombre_proyecto))
      order by e.nombre), '[]'::jsonb)
    from web.nomina_liquidaciones l join web.nom_empleados e on e.id = l.empleado_id where l.quincena_id = v_q.id));
end $$;

-- ---------- Guardar novedades y calcular una liquidación ----------
-- p: {id, dias_trabajados, dias_incapacidad, tipo_incapacidad, horas_recargo_nocturno,
--     horas_extra_diurna, horas_extra_nocturna, horas_dom_diurna, horas_dom_nocturna,
--     horas_extra_dom_diurna, horas_extra_dom_nocturna, bono_extra, anticipo_descuento,
--     es_liquidacion_final}
create or replace function web.nom_guardar_liquidacion(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l web.nomina_liquidaciones; q web.nomina_quincenas; e web.nom_empleados;
  n numeric; -- helper para leer números del jsonb (vacío → 0)
  v_dias numeric; v_inc numeric; v_tipo_inc text; v_final boolean;
  v_base numeric; v_vh numeric; v_devengado_base numeric; v_aux numeric; v_bono_prop numeric;
  v_extras numeric; v_incapacidad numeric; v_prima numeric; v_ces numeric; v_int numeric; v_vac numeric;
  v_devengado numeric; v_ibc numeric; v_segsoc numeric; v_deducciones numeric; v_neto numeric;
  v_anticipo numeric; v_bono_extra numeric;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  select * into l from web.nomina_liquidaciones where id = (p->>'id')::uuid;
  if not found then raise exception 'NO_EXISTE'; end if;
  select * into q from web.nomina_quincenas where id = l.quincena_id;
  if q.estado = 'cerrada' then raise exception 'QUINCENA_CERRADA'; end if;
  select * into e from web.nom_empleados where id = l.empleado_id;

  n := coalesce(nullif(p->>'dias_trabajados', '')::numeric, 0); v_dias := greatest(n, 0);
  v_inc := greatest(coalesce(nullif(p->>'dias_incapacidad', '')::numeric, 0), 0);
  v_tipo_inc := nullif(p->>'tipo_incapacidad', '');
  v_final := coalesce((p->>'es_liquidacion_final')::boolean, false) and e.tipo_contrato = 'proyecto';
  v_bono_extra := greatest(coalesce(nullif(p->>'bono_extra', '')::numeric, 0), 0);
  v_anticipo := greatest(coalesce(nullif(p->>'anticipo_descuento', '')::numeric, 0), 0);

  v_base := case when e.tipo_contrato = 'fijo' then e.salario else e.tarifa_diaria * 30 end;
  v_vh := v_base / 220.0;
  v_devengado_base := case when e.tipo_contrato = 'fijo' then e.salario / 30.0 * v_dias else e.tarifa_diaria * v_dias end;
  v_aux := case when e.auxilio_transporte and v_base <= q.smmlv * 2 then q.aux_transporte_base / 30.0 * v_dias else 0 end;
  v_bono_prop := e.bono_fijo_mensual / 30.0 * v_dias;

  v_extras :=
      coalesce(nullif(p->>'horas_recargo_nocturno', '')::numeric, 0) * v_vh * 0.35
    + coalesce(nullif(p->>'horas_extra_diurna', '')::numeric, 0) * v_vh * 1.25
    + coalesce(nullif(p->>'horas_extra_nocturna', '')::numeric, 0) * v_vh * 1.75
    + coalesce(nullif(p->>'horas_dom_diurna', '')::numeric, 0) * v_vh * 1.75
    + coalesce(nullif(p->>'horas_dom_nocturna', '')::numeric, 0) * v_vh * 2.10
    + coalesce(nullif(p->>'horas_extra_dom_diurna', '')::numeric, 0) * v_vh * 2.00
    + coalesce(nullif(p->>'horas_extra_dom_nocturna', '')::numeric, 0) * v_vh * 2.50;

  v_incapacidad := case
    when v_tipo_inc = 'laboral' then v_inc * (v_base / 30.0)
    when v_tipo_inc = 'comun' then least(v_inc, 2) * (v_base / 30.0) + greatest(v_inc - 2, 0) * (v_base / 30.0) * 0.6667
    else 0 end;

  v_prima := 0; v_ces := 0; v_int := 0; v_vac := 0;
  if v_final then
    v_prima := (v_devengado_base + v_aux + v_bono_prop + v_extras) * 0.0833;
    v_ces := (v_devengado_base + v_aux + v_bono_prop + v_extras) * 0.0833;
    v_int := v_ces * 0.12;
    v_vac := (v_devengado_base + v_aux + v_bono_prop + v_extras) * 0.0417;
  end if;

  v_devengado := round(v_devengado_base + v_aux + v_bono_prop + v_extras + v_incapacidad + v_bono_extra + v_prima + v_ces + v_int + v_vac);
  v_ibc := v_devengado_base + v_bono_prop;
  v_segsoc := case when e.aplica_seguridad_social and e.tipo_contrato <> 'diario' then round(v_ibc * 0.08) else 0 end;
  v_deducciones := v_segsoc + v_anticipo;
  v_neto := v_devengado - v_deducciones;

  update web.nomina_liquidaciones set
    dias_trabajados = v_dias, dias_incapacidad = v_inc, tipo_incapacidad = v_tipo_inc,
    horas_recargo_nocturno = coalesce(nullif(p->>'horas_recargo_nocturno', '')::numeric, 0),
    horas_extra_diurna = coalesce(nullif(p->>'horas_extra_diurna', '')::numeric, 0),
    horas_extra_nocturna = coalesce(nullif(p->>'horas_extra_nocturna', '')::numeric, 0),
    horas_dom_diurna = coalesce(nullif(p->>'horas_dom_diurna', '')::numeric, 0),
    horas_dom_nocturna = coalesce(nullif(p->>'horas_dom_nocturna', '')::numeric, 0),
    horas_extra_dom_diurna = coalesce(nullif(p->>'horas_extra_dom_diurna', '')::numeric, 0),
    horas_extra_dom_nocturna = coalesce(nullif(p->>'horas_extra_dom_nocturna', '')::numeric, 0),
    bono_extra = v_bono_extra, anticipo_descuento = v_anticipo, es_liquidacion_final = v_final,
    prima_proporcional = round(v_prima), cesantias_proporcional = round(v_ces),
    intereses_cesantias = round(v_int), vacaciones_proporcional = round(v_vac),
    valor_devengado = v_devengado, valor_deducciones = v_deducciones, neto_pagar = v_neto,
    detalle_json = jsonb_build_object('valor_hora', round(v_vh), 'devengado_base', round(v_devengado_base),
      'auxilio_transporte', round(v_aux), 'bono_proporcional', round(v_bono_prop), 'extras', round(v_extras),
      'incapacidad', round(v_incapacidad), 'seguridad_social', v_segsoc, 'ibc', round(v_ibc)),
    actualizado_en = now()
  where id = l.id returning * into l;
  return to_jsonb(l);
end $$;

-- ---------- Cerrar la quincena: ya no se puede editar y se descuentan los préstamos ----------
create or replace function web.nom_cerrar_quincena(p_quincena_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l record; pr web.nomina_prestamos;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  for l in select * from web.nomina_liquidaciones where quincena_id = p_quincena_id and anticipo_descuento > 0 loop
    select * into pr from web.nom_prestamo_activo(l.empleado_id);
    if found then
      update web.nomina_prestamos set cuotas_pagadas = cuotas_pagadas + 1,
        saldo_pendiente = greatest(saldo_pendiente - valor_cuota, 0),
        activo = (saldo_pendiente - valor_cuota) > 0
      where id = pr.id;
    end if;
  end loop;
  update web.nomina_quincenas set estado = 'cerrada', cerrada_en = now() where id = p_quincena_id;
  return (select to_jsonb(q) from web.nomina_quincenas q where id = p_quincena_id);
end $$;

-- ---------- Préstamos / anticipos por cuotas ----------
create or replace function web.nom_guardar_prestamo(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_monto bigint; v_cuota bigint; v_cuotas smallint; v jsonb;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  v_monto := web.nom_valor(p->>'monto_total'); v_cuota := web.nom_valor(p->>'valor_cuota');
  v_cuotas := nullif(p->>'cuotas_totales', '')::smallint;
  if v_monto <= 0 or v_cuota <= 0 or coalesce(v_cuotas, 0) <= 0 then raise exception 'VALOR_NO_VALIDO'; end if;
  if v_id is null then
    insert into web.nomina_prestamos (empleado_id, concepto, monto_total, valor_cuota, cuotas_totales, saldo_pendiente)
    values ((p->>'empleado_id')::uuid, left(trim(coalesce(p->>'concepto', '')), 120), v_monto, v_cuota, v_cuotas, v_monto)
    returning id into v_id;
  else
    update web.nomina_prestamos set concepto = left(trim(coalesce(p->>'concepto', '')), 120),
      monto_total = v_monto, valor_cuota = v_cuota, cuotas_totales = v_cuotas,
      activo = coalesce((p->>'activo')::boolean, true)
    where id = v_id;
  end if;
  return v_id;
end $$;

revoke all on function web.nom_dias_defecto(web.nom_empleados, date, date), web.nom_prestamo_activo(uuid),
  web.nom_cargar_borrador_quincena(int, int, int, bigint, bigint), web.nom_guardar_liquidacion(jsonb),
  web.nom_cerrar_quincena(uuid), web.nom_guardar_prestamo(jsonb) from public, anon;
grant execute on function web.nom_cargar_borrador_quincena(int, int, int, bigint, bigint), web.nom_guardar_liquidacion(jsonb),
  web.nom_cerrar_quincena(uuid), web.nom_guardar_prestamo(jsonb) to authenticated;
