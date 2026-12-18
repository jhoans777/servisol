-- ============================================================
-- Servisol Group · Nómina: bono por empleado, junto con la quincena o por separado (instalar después del 46).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   El bono es por persona y al mes (ya existía: bono_fijo_mensual). Aquí se agrega cómo se paga:
--     · junto:    la mitad entra en el neto de cada quincena y sale en el certificado
--     · separado: no entra en el neto (así quedan los que ya tenían bono)
--   Al marcar un pago se puede cambiar solo por esa vez (con_bono).
--   Salud y pensión se descuentan también del bono solo si la ficha dice que es salarial.
--   Lo ya pagado no cambia.
--   Además, para enviar el certificado: si la ficha no tiene correo, se propone el de Usuarios.
-- ============================================================

alter table web.nom_empleados add column if not exists bono_junto boolean not null default false;

drop function if exists web.nom_calcular(web.nom_empleados, numeric, bigint, bigint, web.nomina_parametros); -- la reemplaza la de abajo, con el bono
create or replace function web.nom_calcular(e web.nom_empleados, p_dias numeric, p_valor_diario bigint, p_prestamo bigint, p_con_bono boolean, par web.nomina_parametros)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_fijo boolean := e.tipo_contrato = 'fijo';
  v_dia bigint := coalesce(p_valor_diario, round(e.tarifa_diaria)::bigint);
  v_mes bigint; v_sub bigint; v_aux bigint := 0; v_salud bigint := 0; v_pension bigint := 0;
  v_bono bigint := case when p_con_bono then round(e.bono_fijo_mensual / 2) else 0 end; v_base bigint;
begin
  v_mes := case when v_fijo then e.salario else v_dia * 30 end;
  v_sub := case when v_fijo then round(e.salario / 2.0) else round(p_dias * v_dia) end;
  if e.auxilio_transporte and (par.auxilio_tope = 0 or v_mes <= par.auxilio_tope) then
    v_aux := case when v_fijo then round(par.auxilio_mensual / 2.0) else round(par.auxilio_mensual * p_dias / 30) end;
  end if;
  v_base := v_sub + case when e.bono_salarial then v_bono else 0 end;
  if e.aplica_seguridad_social then
    v_salud := round(v_base * par.salud_pct / 100); v_pension := round(v_base * par.pension_pct / 100);
  end if;
  return jsonb_build_object('sueldo_mensual', case when v_fijo then e.salario end, 'sueldo', v_sub, 'subtotal', v_sub,
    'dias', case when v_fijo then null else p_dias end, 'valor_diario', case when v_fijo then null else v_dia end,
    'transporte', v_aux, 'bono', v_bono, 'otros', 0, 'salud', v_salud, 'pension', v_pension,
    'salud_pct', case when e.aplica_seguridad_social then par.salud_pct else 0 end,
    'pension_pct', case when e.aplica_seguridad_social then par.pension_pct else 0 end,
    'prestamo', p_prestamo, 'descuentos', v_salud + v_pension + p_prestamo,
    'neto', v_sub + v_aux + v_bono - v_salud - v_pension - p_prestamo);
end $$;

create or replace function web.nom_quincena(p_anio int, p_mes int, p_quincena int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f record;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into f from web.nom_fechas(p_anio, p_mes, p_quincena);
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'quincena', p_quincena,
    'desde', f.desde, 'hasta', f.hasta, 'pago', f.pago,
    'parametros', (select jsonb_build_object('auxilio_mensual', auxilio_mensual, 'auxilio_tope', auxilio_tope,
        'salud_pct', salud_pct, 'pension_pct', pension_pct) from web.nomina_parametros where id = 1),
    'filas', (select coalesce(jsonb_agg(jsonb_build_object(
        'empleado_id', e.id, 'nombre', e.nombre, 'cedula', e.cedula, 'zona', e.zona_trabajo, 'proyecto', e.nombre_proyecto,
        'tipo', e.tipo_contrato, 'periodo', e.periodo, 'correo', coalesce(nullif(e.correo, ''), (select p.correo from web.perfiles p where p.cedula = e.cedula), ''), 'telefono', e.telefono, 'medio_pago', e.medio_pago,
        'numero_cuenta', e.numero_cuenta, 'salario', e.salario, 'tarifa_diaria', round(e.tarifa_diaria),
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

create or replace function web.nom_marcar_pagado(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l web.nomina_liquidaciones; e web.nom_empleados; par web.nomina_parametros; pr web.nomina_prestamos; f record; c jsonb;
  v_dias numeric; v_prestamo bigint := web.nom_valor(p->>'prestamo'); v_fecha date := nullif(p->>'fecha_pago', '')::date;
  v_hoy date := (now() at time zone 'America/Bogota')::date; v_metodo text := p->>'metodo_pago'; v_cerrada boolean;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  if v_fecha is null or v_fecha > v_hoy or v_fecha < date '2020-01-01' then raise exception 'FECHA_PAGO_NO_VALIDA'; end if;
  if coalesce(v_metodo, '') not in ('Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  l := web.nom_fila_quincena(p);
  select * into e from web.nom_empleados where id = l.empleado_id for share;
  select * into par from web.nomina_parametros where id = 1 for share;
  select * into f from web.nom_fechas((p->>'anio')::int, (p->>'mes')::int, (p->>'quincena')::int);
  if e.tipo_contrato = 'fijo' then
    if e.salario <= 0 then raise exception 'FALTA_SUELDO'; end if;
  else
    if coalesce(l.valor_diario, e.tarifa_diaria, 0) <= 0 then raise exception 'FALTA_VALOR_DIARIO'; end if;
    v_dias := case when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados else web.nom_dias_defecto(e, f.desde, f.hasta) end;
    if v_dias <= 0 then raise exception 'FALTAN_DIAS'; end if;
  end if;
  c := web.nom_calcular(e, coalesce(v_dias, 0), l.valor_diario, v_prestamo, coalesce((p->>'con_bono')::boolean, e.bono_junto), par);
  if (c->>'neto')::bigint <= 0 then raise exception 'NETO_NO_VALIDO'; end if;
  if (c->>'neto')::bigint is distinct from web.nom_valor(p->>'neto') then raise exception 'VALORES_CAMBIARON'; end if;

  -- La cuota baja el saldo del préstamo (salvo que esa quincena ya se hubiera cerrado con el sistema anterior)
  select estado = 'cerrada' into v_cerrada from web.nomina_quincenas where id = l.quincena_id;
  if v_prestamo > 0 and not v_cerrada then
    select * into pr from web.nomina_prestamos where empleado_id = e.id and activo order by creado_en limit 1 for update;
    if pr.id is not null then
      if v_prestamo > pr.saldo_pendiente then raise exception 'PRESTAMO_MAYOR'; end if;
      update web.nomina_prestamos set cuotas_pagadas = cuotas_pagadas + 1, saldo_pendiente = saldo_pendiente - v_prestamo,
        activo = saldo_pendiente - v_prestamo > 0 where id = pr.id;
    end if;
  end if;

  update web.nomina_liquidaciones set
    dias_trabajados = case when e.tipo_contrato = 'fijo' then 15 else v_dias end,
    anticipo_descuento = v_prestamo,
    valor_devengado = (c->>'subtotal')::bigint + (c->>'transporte')::bigint + (c->>'bono')::bigint, valor_deducciones = (c->>'descuentos')::bigint,
    neto_pagar = (c->>'neto')::bigint, fecha_pago = v_fecha, metodo_pago = v_metodo, pagado_en = now(), pagado_por = auth.uid(),
    snapshot = c || jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo, 'zona', e.zona_trabajo,
      'proyecto', e.nombre_proyecto, 'tipo', e.tipo_contrato, 'nota', l.nota, 'fecha_programada', f.pago, 'fecha_pago', v_fecha,
      'metodo_pago', v_metodo, 'parametros_aplicados', to_jsonb(par) - 'id' - 'actualizado_por'),
    actualizado_en = now()
  where id = l.id returning * into l;
  perform web.nom_anotar('pagar', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'), null, l.snapshot);
  return jsonb_build_object('pagado', true, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot);
end $$;

create or replace function web.nom_guardar_empleado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id       uuid := nullif(p->>'id', '')::uuid;
  v_antes    jsonb;
  v          web.nom_empleados;
  v_nombre   text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced      text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel      text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_cuenta   text := regexp_replace(coalesce(p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_numcta   text := regexp_replace(coalesce(p->>'numero_cuenta', p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_pago     text := coalesce(nullif(p->>'forma_pago', ''), 'banco');
  v_medio    text := nullif(p->>'medio_pago', '');
  v_tipo     text := coalesce(p->>'tipo_cuenta', '');
  v_per      text := coalesce(nullif(p->>'periodo', ''), 'quincenal');
  v_arl      smallint := nullif(p->>'arl_riesgo', '')::smallint;
  v_activo   boolean := coalesce((p->>'activo')::boolean, true);
  v_contrato text := coalesce(nullif(p->>'tipo_contrato', ''), 'fijo');
  v_zona     text := coalesce(nullif(p->>'zona_trabajo', ''), 'administracion');
  v_fini     date := nullif(p->>'fecha_inicio', '')::date;
  v_ffin     date := nullif(p->>'fecha_fin', '')::date;
  v_correo   text := lower(trim(coalesce(p->>'correo', '')));
  v_hoy      date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 3 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if length(v_cuenta) > 24 or length(v_numcta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;
  if length(v_correo) > 120 or (v_correo <> '' and v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then raise exception 'CORREO_NO_VALIDO'; end if;
  if v_pago not in ('banco', 'daviplata', 'nequi', 'efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_tipo not in ('', 'ahorros', 'corriente') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_per not in ('quincenal', 'mensual') then raise exception 'PERIODO_NO_VALIDO'; end if;
  if v_arl is not null and v_arl not between 1 and 5 then raise exception 'ARL_NO_VALIDA'; end if;
  if v_contrato not in ('fijo', 'diario', 'proyecto') then raise exception 'CONTRATO_NO_VALIDO'; end if;
  if v_zona not in ('parqueadero', 'llenadero', 'remisiones', 'proyecto', 'administracion') then raise exception 'ZONA_NO_VALIDA'; end if;
  if v_medio is not null and v_medio not in ('Bancolombia', 'Nequi', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_contrato = 'proyecto' and v_fini is not null and v_ffin is not null and v_ffin < v_fini then raise exception 'FECHAS_NO_VALIDAS'; end if;

  if v_id is null then
    insert into web.nom_empleados (nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
      forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro,
      tipo_contrato, zona_trabajo, auxilio_transporte, aplica_seguridad_social, bono_fijo_mensual, tarifa_diaria,
      nombre_proyecto, fecha_inicio, fecha_fin, medio_pago, numero_cuenta, correo, bono_junto)
    values (v_nombre, v_ced, left(trim(coalesce(p->>'cargo', '')), 60), v_tel, nullif(p->>'fecha_ingreso', '')::date, v_per,
      web.nom_valor(p->>'salario'), web.nom_valor(p->>'bono'), (p->>'bono_salarial')::boolean,
      v_pago, left(trim(coalesce(p->>'banco', '')), 40), v_tipo, v_cuenta,
      left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60), left(trim(coalesce(p->>'caja', '')), 60),
      v_arl, left(trim(coalesce(p->>'nota', '')), 300), coalesce((p->>'por_confirmar')::boolean, false),
      v_activo, case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      v_contrato, v_zona, coalesce((p->>'auxilio_transporte')::boolean, false),
      coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0), coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      left(trim(coalesce(p->>'nombre_proyecto', '')), 120), v_fini, v_ffin, v_medio, v_numcta, v_correo, coalesce((p->>'bono_junto')::boolean, false))
    returning * into v;
  else
    select to_jsonb(e) into v_antes from web.nom_empleados e where e.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.nom_empleados set
      nombre = v_nombre, cedula = v_ced, cargo = left(trim(coalesce(p->>'cargo', '')), 60), telefono = v_tel,
      fecha_ingreso = nullif(p->>'fecha_ingreso', '')::date, periodo = v_per,
      salario = web.nom_valor(p->>'salario'), bono = web.nom_valor(p->>'bono'), bono_salarial = (p->>'bono_salarial')::boolean,
      forma_pago = v_pago, banco = left(trim(coalesce(p->>'banco', '')), 40), tipo_cuenta = v_tipo, cuenta = v_cuenta,
      eps = left(trim(coalesce(p->>'eps', '')), 60), pension = left(trim(coalesce(p->>'pension', '')), 60),
      caja = left(trim(coalesce(p->>'caja', '')), 60), arl_riesgo = v_arl, nota = left(trim(coalesce(p->>'nota', '')), 300),
      por_confirmar = coalesce((p->>'por_confirmar')::boolean, false), activo = v_activo,
      retiro = case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      tipo_contrato = v_contrato, zona_trabajo = v_zona,
      auxilio_transporte = coalesce((p->>'auxilio_transporte')::boolean, false),
      aplica_seguridad_social = coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      bono_fijo_mensual = coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0),
      tarifa_diaria = coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      nombre_proyecto = left(trim(coalesce(p->>'nombre_proyecto', '')), 120),
      fecha_inicio = v_fini, fecha_fin = v_ffin, medio_pago = v_medio, numero_cuenta = v_numcta,
      bono_junto = coalesce((p->>'bono_junto')::boolean, web.nom_empleados.bono_junto),
      correo = case when p ? 'correo' then v_correo else web.nom_empleados.correo end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.nom_anotar(case when v_antes is null then 'crear' else 'editar' end, v.id, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;

revoke all on function web.nom_calcular(web.nom_empleados, numeric, bigint, bigint, boolean, web.nomina_parametros) from public, anon, authenticated;
revoke all on function web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb), web.nom_guardar_empleado(jsonb) from public, anon;
grant execute on function web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb), web.nom_guardar_empleado(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- Verificación
select
  (select count(*) from information_schema.columns where table_schema = 'web' and table_name = 'nom_empleados' and column_name = 'bono_junto') as bono_junto_1,
  (select count(*) from pg_catalog.pg_proc where pronamespace = 'web'::regnamespace and proname = 'nom_calcular') as calcular_1;
