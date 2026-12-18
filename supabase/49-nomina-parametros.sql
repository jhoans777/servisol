-- ============================================================
-- Servisol Group · Nómina: parámetros con fecha, como los de Servi 10, y salario mínimo por defecto (instalar después del 48).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Cada juego de valores vale desde una fecha: salario mínimo, auxilio de transporte, salud y pensión.
--   Cada quincena usa los vigentes en su último día. Lo ya pagado no cambia.
--   Fijo mensual con salario 0 = gana el mínimo, y sube solo cuando se cambia el mínimo. Con otro valor, gana ese.
--   Reemplaza a web.nomina_parametros (46), que queda guardada pero ya no se usa.
-- ============================================================

create table if not exists web.nomina_valores (
  desde           date primary key check (desde between '2020-01-01' and '2100-12-31'), -- vigentes desde este día
  smmlv           bigint not null check (smmlv between 1 and 99999999),
  auxilio_mensual bigint not null check (auxilio_mensual between 0 and 99999999),
  auxilio_tope    bigint not null check (auxilio_tope between 0 and 99999999), -- 0 = sin tope
  salud_pct       numeric(5,2) not null check (salud_pct between 0 and 50),
  pension_pct     numeric(5,2) not null check (pension_pct between 0 and 50),
  nota            text not null default '' check (length(nota) <= 200),
  creado_por      uuid,
  creado_en       timestamptz not null default now()
);

-- Arranca con lo que ya estaba puesto en "Porcentajes y valores" y el mínimo de 2026. Solo la primera vez:
-- quien tenía escrito justo el mínimo pasa a "gana el mínimo" (el valor es el mismo).
do $$
begin
  if exists (select 1 from web.nomina_valores) then return; end if;
  insert into web.nomina_valores (desde, smmlv, auxilio_mensual, auxilio_tope, salud_pct, pension_pct, nota)
  select date '2026-01-01', 1750905, auxilio_mensual, auxilio_tope, salud_pct, pension_pct, 'Valores iniciales'
  from web.nomina_parametros where id = 1;
  update web.nom_empleados set salario = 0 where tipo_contrato = 'fijo' and salario = 1750905;
end $$;

alter table web.nomina_valores enable row level security;
drop policy if exists nomina_valores_leer on web.nomina_valores;
create policy nomina_valores_leer on web.nomina_valores for select to authenticated using ((select web.es_jefe('nomina')));
revoke all on web.nomina_valores from public, anon, authenticated;
grant select on web.nomina_valores to authenticated;

-- Los vigentes en una fecha; antes de los primeros, valen los primeros
create or replace function web.nom_valores_en(p_fecha date)
returns web.nomina_valores language sql stable security definer set search_path = '' as $$
  select v from web.nomina_valores v order by v.desde <= p_fecha desc, abs(v.desde - p_fecha) limit 1;
$$;

-- ---------- Guardar y borrar ----------
-- p: {desde, smmlv, auxilio_mensual, auxilio_tope, salud_pct, pension_pct, nota}. Con la misma fecha, se reemplazan.
create or replace function web.nom_guardar_parametros(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_desde date; v_antes jsonb; v web.nomina_valores;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  begin v_desde := (p->>'desde')::date; exception when others then raise exception 'FALTA_FECHA'; end;
  if v_desde is null then raise exception 'FALTA_FECHA'; end if;
  if coalesce(web.nom_valor(p->>'smmlv'), 0) <= 0 then raise exception 'FALTA_MINIMO'; end if;
  if coalesce(p->>'salud_pct', '') !~ '^[0-9]{1,2}([.][0-9]{1,2})?$' or coalesce(p->>'pension_pct', '') !~ '^[0-9]{1,2}([.][0-9]{1,2})?$'
    then raise exception 'PORCENTAJE_NO_VALIDO'; end if;
  if (p->>'salud_pct')::numeric > 50 or (p->>'pension_pct')::numeric > 50 then raise exception 'PORCENTAJE_NO_VALIDO'; end if;
  select to_jsonb(x) into v_antes from web.nomina_valores x where x.desde = v_desde for update;
  insert into web.nomina_valores as x (desde, smmlv, auxilio_mensual, auxilio_tope, salud_pct, pension_pct, nota, creado_por)
  values (v_desde, web.nom_valor(p->>'smmlv'), web.nom_valor(p->>'auxilio_mensual'), web.nom_valor(p->>'auxilio_tope'),
    (p->>'salud_pct')::numeric, (p->>'pension_pct')::numeric, left(trim(coalesce(p->>'nota', '')), 200), auth.uid())
  on conflict (desde) do update set smmlv = excluded.smmlv, auxilio_mensual = excluded.auxilio_mensual, auxilio_tope = excluded.auxilio_tope,
    salud_pct = excluded.salud_pct, pension_pct = excluded.pension_pct, nota = excluded.nota, creado_por = excluded.creado_por, creado_en = now()
  returning * into v;
  perform web.nom_anotar('parametros', null, null, v_antes, to_jsonb(v));
exception when check_violation then raise exception 'FALTA_FECHA'; -- lo demás ya se revisó arriba
end $$;

create or replace function web.nom_eliminar_parametros(p_desde date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  perform 1 from web.nomina_valores for update;
  if (select count(*) from web.nomina_valores) <= 1 then raise exception 'ULTIMOS_VALORES'; end if;
  delete from web.nomina_valores x where x.desde = p_desde returning to_jsonb(x) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.nom_anotar('parametros', null, null, v_antes, null);
end $$;

-- ---------- Cálculo, lista y pago con los valores de cada quincena ----------
drop function if exists web.nom_calcular(web.nom_empleados, numeric, bigint, bigint, boolean, web.nomina_parametros); -- la reemplaza la de abajo
create or replace function web.nom_calcular(e web.nom_empleados, p_dias numeric, p_valor_diario bigint, p_prestamo bigint, p_con_bono boolean, par web.nomina_valores)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_fijo boolean := e.tipo_contrato = 'fijo';
  v_dia bigint := coalesce(p_valor_diario, round(e.tarifa_diaria)::bigint);
  v_mes bigint; v_sub bigint; v_aux bigint := 0; v_salud bigint := 0; v_pension bigint := 0;
  v_bono bigint := case when p_con_bono then round(e.bono_fijo_mensual / 2) else 0 end; v_base bigint;
begin
  v_mes := case when not v_fijo then v_dia * 30 when e.salario > 0 then e.salario else par.smmlv end;
  v_sub := case when v_fijo then round(v_mes / 2.0) else round(p_dias * v_dia) end;
  if e.auxilio_transporte and (par.auxilio_tope = 0 or v_mes <= par.auxilio_tope) then
    v_aux := case when v_fijo then round(par.auxilio_mensual / 2.0) else round(par.auxilio_mensual * p_dias / 30) end;
  end if;
  v_base := v_sub + case when e.bono_salarial then v_bono else 0 end;
  if e.aplica_seguridad_social then
    v_salud := round(v_base * par.salud_pct / 100); v_pension := round(v_base * par.pension_pct / 100);
  end if;
  return jsonb_build_object('sueldo_mensual', case when v_fijo then v_mes end, 'sueldo', v_sub, 'subtotal', v_sub,
    'dias', case when v_fijo then null else p_dias end, 'valor_diario', case when v_fijo then null else v_dia end,
    'transporte', v_aux, 'bono', v_bono, 'otros', 0, 'salud', v_salud, 'pension', v_pension,
    'salud_pct', case when e.aplica_seguridad_social then par.salud_pct else 0 end,
    'pension_pct', case when e.aplica_seguridad_social then par.pension_pct else 0 end,
    'prestamo', p_prestamo, 'descuentos', v_salud + v_pension + p_prestamo,
    'neto', v_sub + v_aux + v_bono - v_salud - v_pension - p_prestamo);
end $$;

create or replace function web.nom_fila_quincena(p jsonb)
returns web.nomina_liquidaciones language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := nullif(p->>'empleado_id', '')::uuid; v_a int := (p->>'anio')::int; v_m int := (p->>'mes')::int; v_n int := (p->>'quincena')::int;
  v_q uuid; e web.nom_empleados; l web.nomina_liquidaciones;
begin
  perform web.nom_fechas(v_a, v_m, v_n);
  select * into e from web.nom_empleados where id = v_emp;
  if e.id is null then raise exception 'NO_EXISTE'; end if;
  if not e.activo or web.nom_excluido(e.cedula) or not web.nom_registrado(e.cedula) then raise exception 'NO_REGISTRADO'; end if;
  insert into web.nomina_quincenas (anio, mes, quincena, aux_transporte_base, creado_por)
  values (v_a, v_m, v_n, (web.nom_valores_en((select x.hasta from web.nom_fechas(v_a, v_m, v_n) x))).auxilio_mensual, auth.uid())
  on conflict (anio, mes, quincena) do nothing;
  select id into v_q from web.nomina_quincenas where anio = v_a and mes = v_m and quincena = v_n;
  insert into web.nomina_liquidaciones (quincena_id, empleado_id) values (v_q, v_emp) on conflict (quincena_id, empleado_id) do nothing;
  select * into l from web.nomina_liquidaciones where quincena_id = v_q and empleado_id = v_emp for update;
  if l.pagado_en is not null then raise exception 'YA_PAGADO'; end if;
  return l;
end $$;

create or replace function web.nom_quincena(p_anio int, p_mes int, p_quincena int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f record; par web.nomina_valores;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into f from web.nom_fechas(p_anio, p_mes, p_quincena);
  par := web.nom_valores_en(f.hasta);
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'quincena', p_quincena,
    'desde', f.desde, 'hasta', f.hasta, 'pago', f.pago,
    'parametros', jsonb_build_object('desde', par.desde, 'smmlv', par.smmlv, 'auxilio_mensual', par.auxilio_mensual,
        'auxilio_tope', par.auxilio_tope, 'salud_pct', par.salud_pct, 'pension_pct', par.pension_pct),
    'filas', (select coalesce(jsonb_agg(jsonb_build_object(
        'empleado_id', e.id, 'nombre', e.nombre, 'cedula', e.cedula, 'puestos', e.puestos,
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

create or replace function web.nom_marcar_pagado(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l web.nomina_liquidaciones; e web.nom_empleados; par web.nomina_valores; pr web.nomina_prestamos; f record; c jsonb;
  v_dias numeric; v_prestamo bigint := web.nom_valor(p->>'prestamo'); v_fecha date := nullif(p->>'fecha_pago', '')::date;
  v_hoy date := (now() at time zone 'America/Bogota')::date; v_metodo text := p->>'metodo_pago'; v_cerrada boolean;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  if v_fecha is null or v_fecha > v_hoy or v_fecha < date '2020-01-01' then raise exception 'FECHA_PAGO_NO_VALIDA'; end if;
  if coalesce(v_metodo, '') not in ('Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  l := web.nom_fila_quincena(p);
  select * into e from web.nom_empleados where id = l.empleado_id for share;
  select * into f from web.nom_fechas((p->>'anio')::int, (p->>'mes')::int, (p->>'quincena')::int);
  par := web.nom_valores_en(f.hasta);
  if e.tipo_contrato <> 'fijo' then -- el fijo sin sueldo propio gana el mínimo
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
    snapshot = c || jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo, 'puestos', e.puestos,
      'tipo', e.tipo_contrato, 'nota', l.nota, 'fecha_programada', f.pago, 'fecha_pago', v_fecha,
      'metodo_pago', v_metodo, 'parametros_aplicados', to_jsonb(par) - 'creado_por' - 'creado_en' - 'nota'),
    actualizado_en = now()
  where id = l.id returning * into l;
  perform web.nom_anotar('pagar', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'), null, l.snapshot);
  return jsonb_build_object('pagado', true, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot);
end $$;

revoke all on function web.nom_calcular(web.nom_empleados, numeric, bigint, bigint, boolean, web.nomina_valores),
  web.nom_valores_en(date), web.nom_fila_quincena(jsonb) from public, anon, authenticated;
revoke all on function web.nom_guardar_parametros(jsonb), web.nom_eliminar_parametros(date), web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb) from public, anon;
grant execute on function web.nom_guardar_parametros(jsonb), web.nom_eliminar_parametros(date), web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- Verificación
select
  (select count(*) from web.nomina_valores) as valores,
  (select count(*) from pg_catalog.pg_proc where pronamespace = 'web'::regnamespace and proname = 'nom_calcular') as calcular_1,
  (select relrowsecurity from pg_catalog.pg_class where oid = 'web.nomina_valores'::regclass) as rls_activo_true,
  (select count(*) from web.nom_empleados e where e.activo and e.tipo_contrato = 'fijo' and e.salario = 0 and web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula)) as ganan_minimo;
