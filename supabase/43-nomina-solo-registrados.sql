-- ============================================================
-- Servisol Group · Nómina muestra solo a quien está registrado en Usuarios (instalar después del 42).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar fichas.
--
--   Una ficha de Nómina cuenta solo si su cédula es la de una cuenta de Usuarios. Las fichas sin
--   cuenta NO se borran: quedan guardadas y ocultas, y vuelven solas cuando se registra la persona
--   en Usuarios con la misma cédula (o, si la ficha no tenía cédula, con el mismo nombre exacto).
--   Los bomberos de la EDS Servi 10 tienen su propia nómina (web.s10_bomberos): nunca entran aquí.
--   Los administradores (los jefes) tampoco: no se les paga por esta nómina.
--   Nómina ya no crea empleados: se crean en Usuarios (con su zona de trabajo) y la ficha nace sola.
-- ============================================================

-- ---------- ¿La ficha es de alguien registrado? ----------
create or replace function web.nom_registrado(p_cedula text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_cedula is not null
     and exists (select 1 from web.perfiles p where p.cedula = p_cedula and p.rol <> 'admin')
     and not exists (select 1 from web.s10_bomberos b where b.cedula = p_cedula);
$$;

-- Solo se leen las fichas de registrados (lista, conteos y búsquedas de la página)
drop policy if exists nom_empleados_leer on web.nom_empleados;
create policy nom_empleados_leer on web.nom_empleados for select to authenticated
  using (web.es_jefe('nomina') and web.nom_registrado(cedula));

create or replace function web.nom_con_usuario()
returns setof uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  return query select e.id from web.nom_empleados e where web.nom_registrado(e.cedula);
end $$;

-- ---------- Nómina no crea ni edita fichas de no registrados ----------
create or replace function web.nom_exige_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.cedula is null or not exists (select 1 from web.perfiles p where p.cedula = new.cedula) then
      raise exception 'CREAR_EN_USUARIOS';
    end if;
  elsif old.cedula is not null and new.cedula is distinct from old.cedula
        and exists (select 1 from web.perfiles p where p.cedula = old.cedula) then
    raise exception 'CEDULA_EN_USUARIOS';
  end if;
  return new;
end $$;

-- Guardar desde la página: solo fichas que ya existen y son de registrados
create or replace function web.nom_solo_registrados() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Pasan las sincronizaciones con Usuarios (corren dentro de otro trigger) y los arreglos hechos
  -- directamente en Supabase (sin usuario de la página)
  if pg_trigger_depth() > 1 or auth.uid() is null then return new; end if;
  if not web.nom_registrado(coalesce(new.cedula, old.cedula)) then raise exception 'NO_REGISTRADO'; end if;
  return new;
end $$;

drop trigger if exists trg_nom_solo_registrados on web.nom_empleados;
create trigger trg_nom_solo_registrados
before update on web.nom_empleados
for each row execute function web.nom_solo_registrados();

-- ---------- Ficha vieja sin cédula: se une por nombre exacto al registrar a la persona ----------
create or replace function web.unir_ficha_por_nombre() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if new.cedula is null or new.rol = 'admin' then return new; end if;
  if exists (select 1 from web.nom_empleados where cedula = new.cedula) then return new; end if;
  select min(id::text)::uuid into v_id from web.nom_empleados
  where cedula is null and lower(trim(nombre)) = lower(trim(new.nombre))
  having count(*) = 1;
  if v_id is not null then
    update web.nom_empleados set cedula = new.cedula, actualizado_en = now() where id = v_id;
  end if;
  return new;
end $$;

-- Corre antes que la sincronización general (orden alfabético de los triggers)
drop trigger if exists trg_a_unir_ficha_por_nombre on web.perfiles;
create trigger trg_a_unir_ficha_por_nombre
after insert or update of cedula, nombre, zona_trabajo on web.perfiles
for each row execute function web.unir_ficha_por_nombre();

-- ---------- Quincena: solo registrados ----------
-- En un borrador se quitan las filas de quien ya no está registrado (se vuelven a armar solas).
create or replace function web.nom_cargar_borrador_quincena(p_anio int, p_mes int, p_quincena int,
  p_smmlv bigint default null, p_aux bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_q web.nomina_quincenas;
  v_desde date; v_hasta date;
  v_e web.nom_empleados;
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
    delete from web.nomina_liquidaciones l using web.nom_empleados x
    where l.quincena_id = v_q.id and x.id = l.empleado_id and not web.nom_registrado(x.cedula);
    for v_e in select * from web.nom_empleados where activo and web.nom_registrado(cedula) loop
      insert into web.nomina_liquidaciones (quincena_id, empleado_id, dias_trabajados, anticipo_descuento)
      values (v_q.id, v_e.id, web.nom_dias_defecto(v_e, v_desde, v_hasta), coalesce((web.nom_prestamo_activo(v_e.id)).valor_cuota, 0))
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

revoke all on function web.nom_registrado(text) from public, anon;
grant execute on function web.nom_registrado(text) to authenticated;
revoke all on function web.nom_solo_registrados(), web.unir_ficha_por_nombre() from public, anon, authenticated;

select 'ok' as listo;
