-- ============================================================
-- Servisol Group · 84 · Los gerentes tampoco abren turno
-- Llenadero y Parqueadero. Ejecutar DESPUÉS del 83, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez. No borra datos. Si vuelve a ejecutar el 66, 67, 68, 71 o 76, ejecute también este al final.
--
--   Solo los empleados abren turno. El gerente, en su puesto, registra igual que el administrador: sin turno, queda como
--     administración, no entra a la caja de ningún empleado y queda en la auditoría con su nombre.
--   Si un gerente tiene un turno abierto al instalar, lo termina normal: cobra, consigna y cierra. Sus saldos no cambian.
--   Verificar, anular, ajustar saldos y forzar cierres sigue siendo solo del administrador.
--   Medidor: lo que despacha un jefe con un turno abierto entra a ese turno (m³, no plata), aunque su página esté atrasada.
--     Lo que despacha entre dos turnos ya no sale como diferencia del medidor.
--   Totales: cuánto recibió cada administrador o gerente, por nombre, en Llenadero, Parqueadero e Inicio.
-- ============================================================

-- Todo o nada: si algo falla, no queda ningún cambio
begin;

do $$
declare
  f record; d text; n text;
begin
  if to_regprocedure('web.parq_turno_activo()') is null or to_regprocedure('web.llen_despacho_cambio()') is null then
    raise exception 'Primero ejecute 71-turnos-obligatorios-saldos.sql y 76-llenadero-control.sql'; end if;
  -- En estas funciones, "administrador" pasa a ser "administrador o gerente de ese puesto". Lo demás queda igual
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'web' and p.proname in ('parq_en_turno', 'parq_turno_activo', 'parq_abrir_turno',
      'llen_abrir_turno', 'llen_revisar_turno', 'llen_registro_despues', 'llen_despacho_cambio') loop
    d := pg_get_functiondef(f.oid);
    n := replace(d, 'web.es_admin()', format('web.es_jefe(%L)', case when f.proname like 'parq%' then 'parqueadero' else 'llenadero' end));
    if n <> d then execute n; end if;
  end loop;
end $$;

-- Llenadero: qué filas puede tocar (las mismas reglas del 71, con el gerente)
drop policy if exists llen_turnos_cambiar on web.llen_turnos;
create policy llen_turnos_cambiar on web.llen_turnos for update to authenticated
  using (web.llen_puede() and cerrado_en is null and (abierto_por = auth.uid() or web.es_jefe('llenadero')))
  with check (web.llen_puede() and cerrado_en is null and (abierto_por = auth.uid() or web.es_jefe('llenadero')));
drop policy if exists llen_despachos_cambiar on web.llen_despachos;
create policy llen_despachos_cambiar on web.llen_despachos for update to authenticated
  using ((web.llen_turno_mio(turno_id) and web.llen_puede() and not por_admin) or (web.es_jefe('llenadero') and (web.llen_turno_abierto(turno_id) or turno_id like 'hist-adm-%')))
  with check ((web.llen_turno_mio(turno_id) and web.llen_puede() and not por_admin) or (web.es_jefe('llenadero') and (web.llen_turno_abierto(turno_id) or turno_id like 'hist-adm-%')));
drop policy if exists llen_despachos_borrar on web.llen_despachos;
create policy llen_despachos_borrar on web.llen_despachos for delete to authenticated
  using ((web.llen_turno_mio(turno_id) and web.llen_puede() and not por_admin) or (web.es_jefe('llenadero') and (web.llen_turno_abierto(turno_id) or turno_id like 'hist-adm-%')));
drop policy if exists llen_gastos_borrar on web.llen_gastos;
create policy llen_gastos_borrar on web.llen_gastos for delete to authenticated
  using ((web.llen_turno_mio(turno_id) and web.llen_puede()) or (web.es_jefe('llenadero') and web.llen_turno_abierto(turno_id)));

-- ============================================================
-- Llenadero: a qué turno va lo que despacha un jefe
-- ============================================================
-- El empleado no cambia: vale el turno que mandó. El jefe, con un turno abierto cuando despachó, va a ese turno.
-- Si lo hizo antes de que se abriera, o es de una fecha anterior, queda en el registro de administración de su día.
create or replace function web.llen_turno_para(p_turno text, p_creado timestamptz, p_fecha date, p_ini bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare t web.llen_turnos;
begin
  if p_turno is null or not web.es_jefe('llenadero') then return p_turno; end if;
  if p_turno not like 'hist-adm-%' then
    select * into t from web.llen_turnos where id = p_turno;
    if t.id is null or t.abierto_por = auth.uid() then return p_turno; end if; -- su propio turno, de antes del 84
  end if;
  select * into t from web.llen_turnos where cerrado_en is null for share; -- que no lo cierren a mitad
  -- 5 minutos: el reloj del celular puede ir atrasado; en ese caso manda la lectura del medidor
  if t.id is not null and p_fecha >= (t.abierto_en at time zone 'America/Bogota')::date
    and (p_creado >= t.abierto_en or (p_creado >= t.abierto_en - interval '5 minutes' and p_ini >= t.ini)) then return t.id; end if;
  return 'hist-adm-' || to_char(p_fecha, 'YYYYMMDD');
end;
$$;

-- La misma del 71, y antes de revisar escoge el turno
create or replace function web.llen_registro_con_turno() returns trigger
language plpgsql set search_path = '' as $$
declare v boolean;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if; -- la carga histórica y las demás funciones revisan por su cuenta
  if tg_table_name = 'llen_gastos' then perform web.llen_revisar_turno(new.turno_id, new.creado_en, new.fecha, true); return new; end if;
  if tg_op = 'UPDATE' then new.por_admin := old.por_admin; return new; end if;
  new.turno_id := web.llen_turno_para(new.turno_id, new.creado_en, new.fecha, new.ini);
  v := web.llen_revisar_turno(new.turno_id, new.creado_en, new.fecha, false);
  new.por_admin := v;
  return new;
end;
$$;

-- Agua que despachó administración sin turno entre dos lecturas del medidor
create or replace function web.llen_m3_entre(p_cerro bigint, p_abrio bigint, p_dia date) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(m3), 0)::bigint from web.llen_despachos
  where turno_id like 'hist-adm-%' and fin > 0 and ini >= p_cerro and fin <= p_abrio and fecha between p_dia - 31 and p_dia;
$$;

-- ============================================================
-- Cuánto recibió cada administrador o gerente, por nombre
-- ============================================================
-- Llenadero: ventas fuera de la caja de los turnos, por fecha de despacho, y pagos de crédito que registró, por fecha de pago
create or replace function web.llen_recibido_jefes(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  return (with m as (
      select creado_por quien, operador nombre, 1 viajes, m3, case when modo = 'Contado' and coalesce(medio, 'Efectivo') <> 'Transferencia' then valor else 0 end ef,
        case when modo = 'Contado' and medio = 'Transferencia' then valor else 0 end tr, case when modo = 'Crédito' then valor else 0 end cr, 0::numeric pef, 0::numeric pot
      from web.llen_despachos where fecha between p_desde and p_hasta and (por_admin or turno_id like 'hist-adm-%')
      union all
      select registrado_por, null, 0, 0, 0, 0, 0, case when metodo = 'Efectivo' then valor_total else 0 end, case when metodo = 'Efectivo' then 0 else valor_total end
      from web.llen_pagos_credito where estado = 'activo' and metodo not in ('Saldo a favor', 'Nota de ajuste') and fecha_pago between p_desde and p_hasta
      union all
      select registrado_por, null, 0, 0, 0, 0, 0, case when metodo = 'Efectivo' then valor else 0 end, case when metodo = 'Efectivo' then 0 else valor end
      from web.llen_anticipos where estado = 'activo' and fecha_pago between p_desde and p_hasta
    ), q as (
      select coalesce(max(p.nombre), max(m.nombre), 'Sin nombre') nombre, sum(viajes) viajes, sum(m3) m3, sum(ef) efectivo, sum(tr) transferencia, sum(cr) credito, sum(pef) pagos_efectivo, sum(pot) pagos_banco
      from m left join web.perfiles p on p.id = m.quien group by m.quien
    ) select coalesce(jsonb_agg(to_jsonb(q) order by q.nombre), '[]'::jsonb) from q);
end;
$$;

-- Parqueadero: carros diarios cobrados sin turno, mensualidades de gerencia y abonos de empresas de gerencia
create or replace function web.parq_recibido_jefes(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := p_desde::timestamp at time zone 'America/Bogota'; b timestamptz := (p_hasta + 1)::timestamp at time zone 'America/Bogota';
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  return (with m as (
      select salida_por quien, salida_por_nombre nombre, 'carros' que, medio, cobrado::bigint valor from web.parq_estadias
        where turno_id is null and tipo = 'diario' and estado = 'cerrada' and not cobro_anulado and salida_en >= a and salida_en < b
      union all
      select creado_por, creado_por_nombre, 'meses', medio, valor::bigint from web.parq_mensualidades where gerencia and not anulado and creado_en >= a and creado_en < b
      union all
      select creado_por, creado_por_nombre, 'abonos', medio_pago, monto::bigint from web.parq_abonos where turno_id is null and estado = 'activo' and fecha >= a and fecha < b
    ), q as (
      select coalesce(max(p.nombre), max(m.nombre), 'Sin nombre') nombre,
        count(*) filter (where que = 'carros') carros, coalesce(sum(valor) filter (where que = 'carros' and medio = 'Efectivo'), 0) carros_efectivo,
        coalesce(sum(valor) filter (where que = 'carros' and medio = 'Transferencia'), 0) carros_transferencia, coalesce(sum(valor) filter (where que = 'carros' and medio = 'Tarjeta'), 0) carros_tarjeta,
        count(*) filter (where que = 'meses') meses, coalesce(sum(valor) filter (where que = 'meses' and medio = 'Efectivo'), 0) meses_efectivo,
        coalesce(sum(valor) filter (where que = 'meses' and medio = 'Transferencia'), 0) meses_transferencia, coalesce(sum(valor) filter (where que = 'meses' and medio = 'Tarjeta'), 0) meses_tarjeta,
        count(*) filter (where que = 'abonos') abonos, coalesce(sum(valor) filter (where que = 'abonos' and medio = 'Efectivo'), 0) abonos_efectivo,
        coalesce(sum(valor) filter (where que = 'abonos' and medio = 'Transferencia'), 0) abonos_transferencia, coalesce(sum(valor) filter (where que = 'abonos' and medio = 'Tarjeta'), 0) abonos_tarjeta,
        coalesce(sum(valor) filter (where medio = 'Efectivo'), 0) efectivo, coalesce(sum(valor) filter (where medio = 'Transferencia'), 0) transferencia, coalesce(sum(valor) filter (where medio = 'Tarjeta'), 0) tarjeta
      from m left join web.perfiles p on p.id = m.quien group by m.quien
    ) select coalesce(jsonb_agg(to_jsonb(q) order by q.nombre), '[]'::jsonb) from q);
end;
$$;

-- Inicio: carros diarios que cobró administración en el período. Interna: solo la usa el resumen del administrador
create or replace function web.parq_admin_periodo(p_ini timestamptz, p_fin timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('carros', count(*), 'efectivo', coalesce(sum(cobrado) filter (where medio = 'Efectivo'), 0),
    'transferencia', coalesce(sum(cobrado) filter (where medio = 'Transferencia'), 0), 'tarjeta', coalesce(sum(cobrado) filter (where medio = 'Tarjeta'), 0))
  from web.parq_estadias where turno_id is null and tipo = 'diario' and estado = 'cerrada' and not cobro_anulado and salida_en >= p_ini and salida_en < p_fin;
$$;

-- Cambios de un renglón en funciones que ya existen; lo demás queda igual
do $$
declare
  f record; d text; n text;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'web' and p.proname in ('llen_hoja_mes', 'llen_liquidar', 'llen_resumen_turno', 'inicio_parqueadero') loop
    d := pg_get_functiondef(f.oid); n := d;
    if f.proname = 'llen_hoja_mes' and d not like '%llen_m3_entre%' then
      n := replace(n, 'm.ini <> m.antes)', 'm.ini - m.antes <> web.llen_m3_entre(m.antes, m.ini, m.fecha))');
      n := replace(n, '''abrio'', m.ini)', '''abrio'', m.ini, ''administracion'', web.llen_m3_entre(m.antes, m.ini, m.fecha))');
      n := replace(n, '''administracion'', v_adm,', '''administracion'', v_adm, ''administracion_quien'', web.llen_recibido_jefes(a, b),');
    elsif f.proname = 'llen_liquidar' and d not like '%endReal%' then
      -- Al cerrar, las cuentas las hace el servidor: la página del empleado puede no haber visto el último despacho de un jefe
      n := replace(n, '  update web.llen_turnos set estado = ''cerrado'', ini = v_ini,', '  if p_resumen is not null then
    v_ini := coalesce(v_ini, (select x.ini from web.llen_despachos x where x.turno_id = p_id and x.fin > 0 order by x.creado_en, x.id limit 1));
    r := p_resumen || web.llen_resumen_turno(p_id, v_ini, v_fin) || jsonb_build_object(''endReal'', v_fin is not null);
  end if;
  update web.llen_turnos set estado = ''cerrado'', ini = v_ini,');
    elsif f.proname = 'llen_resumen_turno' and d not like '%por_admin%' then
      n := replace(n, '''efn'', t.coval - t.tr - g.gas', '''efn'', t.coval - t.tr - g.gas - (select coalesce(sum(valor), 0) from d where por_admin and modo <> ''Crédito'' and coalesce(medio, ''Efectivo'') <> ''Transferencia'')');
    elsif f.proname = 'inicio_parqueadero' and d not like '%parq_admin_periodo%' then
      n := replace(n, '''turno'', v_turno,', '''turno'', v_turno, ''administracion'', web.parq_admin_periodo(p_ini, p_fin),');
    end if;
    if n <> d then execute n; end if;
  end loop;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'web' and p.proname in ('llen_turno_para', 'llen_m3_entre', 'llen_recibido_jefes', 'parq_recibido_jefes', 'parq_admin_periodo') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname in ('llen_turno_para', 'llen_recibido_jefes', 'parq_recibido_jefes') then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Si algún cambio no quedó puesto, se deshace todo
do $$
begin
  if (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'web' and (
      (p.proname in ('parq_en_turno', 'parq_turno_activo', 'parq_abrir_turno', 'llen_abrir_turno', 'llen_revisar_turno', 'llen_registro_despues', 'llen_despacho_cambio')
        and p.prosrc like '%web.es_jefe(%' and p.prosrc not like '%web.es_admin()%')
      or (p.proname = 'llen_registro_con_turno' and p.prosrc like '%llen_turno_para%') or (p.proname = 'llen_liquidar' and p.prosrc like '%endReal%')
      or (p.proname = 'llen_hoja_mes' and p.prosrc like '%<> web.llen_m3_entre(%' and p.prosrc like '%''administracion'', web.llen_m3_entre(%' and p.prosrc like '%llen_recibido_jefes%')
      or (p.proname = 'llen_resumen_turno' and p.prosrc like '%por_admin%') or (p.proname = 'inicio_parqueadero' and p.prosrc like '%parq_admin_periodo%'))) <> 12
  then raise exception 'El 84 no se instaló: alguna función no es la esperada. No quedó ningún cambio.'; end if;
end $$;
commit;

-- Revisión: debe mostrar true en todas las filas
select 'el gerente registra sin turno (7 funciones)' as que, (select count(*) = 7 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'web' and p.proname in ('parq_en_turno', 'parq_turno_activo', 'parq_abrir_turno', 'llen_abrir_turno', 'llen_revisar_turno', 'llen_registro_despues', 'llen_despacho_cambio')
    and p.prosrc like '%web.es_jefe(%' and p.prosrc not like '%web.es_admin()%') as bien
union all select 'reglas del llenadero (4)', (select count(*) = 4 from pg_policies where schemaname = 'web'
  and policyname in ('llen_turnos_cambiar', 'llen_despachos_cambiar', 'llen_despachos_borrar', 'llen_gastos_borrar') and qual like '%es_jefe%')
union all select 'el medidor cuenta lo de administración', (select count(*) = 3 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'web'
  and ((p.proname = 'llen_registro_con_turno' and p.prosrc like '%llen_turno_para%') or (p.proname = 'llen_liquidar' and p.prosrc like '%endReal%')
    or (p.proname = 'llen_hoja_mes' and p.prosrc like '%<> web.llen_m3_entre(%' and p.prosrc like '%''administracion'', web.llen_m3_entre(%')))
union all select 'totales por nombre', (select count(*) = 3 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'web'
  and ((p.proname = 'llen_hoja_mes' and p.prosrc like '%llen_recibido_jefes%') or (p.proname = 'llen_resumen_turno' and p.prosrc like '%por_admin%')
    or (p.proname = 'inicio_parqueadero' and p.prosrc like '%parq_admin_periodo%')))
union all select 'verificar sigue siendo solo del administrador', pg_get_functiondef('web.turnos_verificar(text, text, text, text)'::regprocedure) like '%web.es_admin()%'
union all select 'el público no entra', not has_function_privilege('anon', 'web.parq_abrir_turno(uuid)', 'EXECUTE') and not has_function_privilege('anon', 'web.llen_abrir_turno(text, bigint)', 'EXECUTE')
  and not has_function_privilege('anon', 'web.llen_recibido_jefes(date, date)', 'EXECUTE') and not has_function_privilege('anon', 'web.parq_recibido_jefes(date, date)', 'EXECUTE');
