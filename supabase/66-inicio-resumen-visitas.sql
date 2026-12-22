-- ============================================================
-- Servisol Group · 66 · Inicio del administrador: resumen de todo y visitas a la página
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- Va después del 64. Funciona con el 61, el 62 y el 65 instalados o sin ellos.
-- No borra ni cambia datos, reglas (RLS) ni funciones de otros módulos.
--
--   web.web_visitas        cuántas visitas tuvo la página cada día. Solo el número: sin IP, sin cookies, sin datos de nadie.
--   web.web_sumar_visita   la llama la página pública: suma 1 al día de hoy. No devuelve nada.
--   web.inicio_resumen     todo lo del tablero en una sola respuesta. SOLO administradores.
--
-- Cada módulo se calcula aparte: si a uno le falta instalar algo, ese llega con ok = false y los demás siguen.
-- Todas las fechas y horas son de Colombia. La plata sale de los valores guardados: aquí no se aplican tarifas.
-- ============================================================

-- ---------- Visitas a la página pública ----------
create table if not exists web.web_visitas (
  fecha   date primary key,
  visitas bigint not null default 0 check (visitas >= 0)
);
alter table web.web_visitas enable row level security;
-- Sin reglas y sin permisos: nadie la lee ni la escribe directo, solo las funciones de abajo
revoke all on web.web_visitas from public, anon, authenticated;

create or replace function web.web_sumar_visita()
returns void language sql volatile security definer set search_path = '' as $$
  insert into web.web_visitas as v (fecha, visitas) values ((now() at time zone 'America/Bogota')::date, 1)
  on conflict (fecha) do update set visitas = v.visitas + 1;
$$;
revoke all on function web.web_sumar_visita() from public;
grant execute on function web.web_sumar_visita() to anon, authenticated;

-- ============================================================
-- Partes del resumen (internas: no se pueden llamar desde la página)
-- ============================================================

-- ---------- Página web ----------
create or replace function web.inicio_web(p_desde date, p_hasta date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'visitas', (select coalesce(sum(visitas), 0) from web.web_visitas where fecha between p_desde and p_hasta),
    'visitas_desde', (select min(fecha) from web.web_visitas),   -- desde cuándo se cuentan
    'servicios_visibles', (select count(*) from web.servicios where visible),
    'servicios_ocultos', (select count(*) from web.servicios where not visible),
    'publicado_en', greatest((select max(actualizado_en) from web.servicios), (select max(actualizado_en) from web.ajustes)));
$$;

-- ---------- Llenadero ----------
create or replace function web.inicio_llenadero(p_desde date, p_hasta date, p_hoy date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t web.llen_turnos; u web.llen_turnos;
  v_turno jsonb; v_medidor jsonb; v_consignado bigint; v_efectivo bigint; v_gastos bigint; v_m3 bigint;
  hay_caja boolean := to_regclass('web.llen_consignaciones') is not null;   -- 65
begin
  -- Turno abierto. Al cerrar uno, el siguiente se abre solo: por eso "de ayer" es que ya tiene ventas de días anteriores
  select * into t from web.llen_turnos where cerrado_en is null limit 1;
  if t.id is not null then
    if hay_caja then
      execute 'select coalesce(sum(valor), 0)::bigint from web.llen_consignaciones where turno_id = $1 and not anulado' into v_consignado using t.id;
      select coalesce(sum(valor), 0)::bigint into v_efectivo from web.llen_despachos
        where turno_id = t.id and modo = 'Contado' and coalesce(medio, 'Efectivo') <> 'Transferencia';
      select coalesce(sum(valor), 0)::bigint into v_gastos from web.llen_gastos where turno_id = t.id;
    end if;
    v_turno := jsonb_build_object('abierto_en', t.abierto_en, 'operador', coalesce(nullif(btrim(t.operador), ''), 'Sin registrar'),
      'despachos', (select count(*) from web.llen_despachos where turno_id = t.id),
      'de_ayer', exists (select 1 from web.llen_despachos where turno_id = t.id and fecha < p_hoy),
      'por_consignar', case when hay_caja then v_efectivo - v_gastos - v_consignado end);
  end if;

  -- Último turno cerrado que tiene las dos lecturas. La carga histórica (0 y 0) no pasó por el medidor
  select * into u from web.llen_turnos where cerrado_en is not null and ini is not null and fin is not null order by cerrado_en desc limit 1;
  if u.id is not null then
    select coalesce(sum(m3), 0) into v_m3 from web.llen_despachos where turno_id = u.id and not (ini = 0 and fin = 0);
    v_medidor := jsonb_build_object('cerrado_en', u.cerrado_en, 'medidor', u.fin - u.ini, 'despachado', v_m3, 'diferencia', u.fin - u.ini - v_m3);
  end if;

  return (select jsonb_build_object(
      'despachos', count(*), 'm3', coalesce(sum(m3), 0), 'total', coalesce(sum(valor), 0),
      'contado', coalesce(sum(valor) filter (where modo = 'Contado'), 0), 'contado_m3', coalesce(sum(m3) filter (where modo = 'Contado'), 0),
      'credito', coalesce(sum(valor) filter (where modo = 'Crédito'), 0), 'credito_m3', coalesce(sum(m3) filter (where modo = 'Crédito'), 0))
    from web.llen_despachos where fecha between p_desde and p_hasta)
  || jsonb_build_object(
    'abonos', (select coalesce(sum(valor_total), 0) from web.llen_pagos_credito where estado = 'activo' and fecha_pago between p_desde and p_hasta),
    'deuda', (select coalesce(sum(valor), 0) from web.llen_despachos where modo = 'Crédito' and pago_credito_id is null),
    'vendido_30', (select coalesce(sum(valor), 0) from web.llen_despachos where fecha between p_hoy - 29 and p_hoy),
    'turno', v_turno,
    'medidor', v_medidor,
    -- Cierres de los últimos 30 días donde lo contado no dio lo que debía haber en caja. null = falta instalar el 65
    'cierres_revisar', case when hay_caja then (
      select count(*) from web.llen_turnos x cross join lateral to_jsonb(x) j
      where (x.cerrado_en at time zone 'America/Bogota')::date between p_hoy - 29 and p_hoy
        and (j->>'contado')::bigint <> (j->>'pendiente')::bigint) end);
end $$;

-- ---------- Parqueadero ----------
create or replace function web.inicio_parqueadero(p_ini timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t web.parq_turnos; c jsonb; v_turno jsonb;
begin
  select * into t from web.parq_turnos where cerrado_en is null limit 1;
  if t.id is not null then
    c := web.parq_cuentas(t.id);
    v_turno := jsonb_build_object('abierto_en', t.abierto_en, 'nombre', t.abierto_por_nombre,
      'debe_haber', coalesce((c->>'pendiente')::bigint, (c->>'debe')::bigint));   -- con el 65 ya descuenta lo consignado
  end if;
  return jsonb_build_object(
    'adentro', (select count(*) from web.parq_estadias where estado = 'abierta'),
    'turno', v_turno,
    -- Efectivo que entró a la caja en el período (carros, mensualidades y abonos) menos los gastos. Lo de gerencia no entra a la caja
    'efectivo_periodo',
        (select coalesce(sum(cobrado), 0) from web.parq_estadias
          where estado = 'cerrada' and not cobro_anulado and medio = 'Efectivo' and salida_en >= p_ini and salida_en < p_fin)
      + (select coalesce(sum(valor), 0) from web.parq_mensualidades
          where not anulado and not gerencia and medio = 'Efectivo' and creado_en >= p_ini and creado_en < p_fin)
      + (select coalesce(sum(a.monto), 0)::bigint from web.parq_abonos a
          where a.estado = 'activo' and a.turno_id is not null and a.medio_pago = 'Efectivo' and a.fecha >= p_ini and a.fecha < p_fin)
      - (select coalesce(sum(valor), 0) from web.parq_gastos where creado_en >= p_ini and creado_en < p_fin),
    'mensuales_valor', (select coalesce(sum(valor), 0) from web.parq_mensualidades where not anulado and creado_en >= p_ini and creado_en < p_fin),
    'mensuales_placas', (select count(distinct placa) from web.parq_mensualidades where not anulado and creado_en >= p_ini and creado_en < p_fin));
end $$;

-- ---------- Remisiones ----------
create or replace function web.inicio_remisiones(p_ini timestamptz, p_fin timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'conductores', (select count(*) from web.perfiles where activo and rol = 'empleado' and 'remisiones' = any (apps)),
    'viajes', (select count(*) from web.rem_salidas where estado = 'cerrada' and volvio_en >= p_ini and volvio_en < p_fin));
$$;

-- ---------- Empleados: quién está en turno ahora y cuántos hay ----------
create or replace function web.inicio_personal(p_ahora timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with hoy as (
    select (p_ahora at time zone 'America/Bogota')::date as d, p_ahora at time zone 'America/Bogota' as l
  ), gente as ( -- los administradores no se cuentan
    select id, coalesce(cedula, id::text) as quien from web.perfiles where activo and rol <> 'admin'
  ), llen as ( -- el llenadero no tiene horario: quien ha despachado hoy en el turno abierto
    select distinct g.quien from hoy, web.llen_turnos t join web.llen_despachos x on x.turno_id = t.id join gente g on g.id = x.creado_por
    where t.cerrado_en is null and x.fecha = hoy.d
  ), parq as ( -- los programados en Horarios a esta hora (con celadores) y quien tiene la caja abierta
    select g.quien from hoy, web.parq_agenda a join gente g on g.id = a.persona
    where a.tipo = 'turno' and not a.falto and a.dia between hoy.d - 1 and hoy.d
      and hoy.l >= a.dia + a.inicia
      and hoy.l < a.dia + a.termina + case when a.termina <= a.inicia then interval '1 day' else interval '0' end
    union
    select g.quien from web.parq_turnos t join gente g on g.id = t.abierto_por where t.cerrado_en is null
  ), ruta as (
    select distinct g.quien from web.rem_salidas s join gente g on g.id = s.conductor where s.estado = 'abierta'
  ), bomba as ( -- según el cuadro de Servi 10
    select distinct coalesce(b.cedula, b.id::text) as quien
    from hoy, web.s10_cuadro c join web.s10_bomberos b on b.id = c.bombero_id and b.activo
      cross join lateral jsonb_array_elements(case when jsonb_typeof(c.tramos) = 'array' then c.tramos else '[]'::jsonb end) r
    where c.turno_id is not null and c.fecha between hoy.d - 1 and hoy.d
      and hoy.l >= c.fecha + (r->>'desde')::time
      and hoy.l < c.fecha + (r->>'hasta')::time + case when (r->>'hasta')::time <= (r->>'desde')::time then interval '1 day' else interval '0' end
  )
  select jsonb_build_object(
    'en_turno', jsonb_build_object('llenadero', (select count(*) from llen), 'parqueadero', (select count(*) from parq),
      'ruta', (select count(*) from ruta), 'servi10', (select count(*) from bomba),
      'total', (select count(*) from (select quien from llen union select quien from parq union select quien from ruta union select quien from bomba) x)),
    -- nom_registrado ya deja por fuera a los administradores y a los bomberos: no se cuenta a nadie dos veces
    'nomina', (select count(*) from web.nom_empleados where activo and web.nom_registrado(cedula)),
    'bomberos', (select count(*) from web.s10_bomberos where activo),
    'novedades', (
      with n as (
        select distinct g.quien, case a.tipo when 'vacaciones' then 'VAC' else 'INC' end as tipo
          from hoy, web.parq_agenda a join gente g on g.id = a.persona where a.dia = hoy.d and a.tipo in ('vacaciones', 'incapacidad')
        union
        select coalesce(b.cedula, b.id::text), a.tipo from hoy, web.s10_ausencias a join web.s10_bomberos b on b.id = a.bombero_id and b.activo
          where not a.cancelada and a.tipo in ('VAC', 'INC') and hoy.d between a.desde and a.hasta
        union
        select coalesce(b.cedula, b.id::text), c.novedad from hoy, web.s10_cuadro c join web.s10_bomberos b on b.id = c.bombero_id and b.activo
          where c.fecha = hoy.d and c.novedad in ('VAC', 'INC')
      ) select jsonb_build_object('vacaciones', count(*) filter (where tipo = 'VAC'), 'incapacidades', count(*) filter (where tipo = 'INC')) from n));
$$;

-- ---------- Nómina general: la quincena de hoy ----------
-- Usa la misma lista y el mismo cálculo de la página de Nómina. Los bomberos se pagan aparte (Servi 10).
create or replace function web.inicio_nomina(p_hoy date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_a int := extract(year from p_hoy); v_m int := extract(month from p_hoy); v_n int := case when extract(day from p_hoy) <= 15 then 1 else 2 end;
  f record; v_pago date; q jsonb; v jsonb; v_cierre bigint;
begin
  select * into f from web.nom_fechas(v_a, v_m, v_n);
  -- El 31 ya pasó el pago del 30: la próxima fecha es el 15 siguiente
  v_pago := f.pago;
  if v_pago < p_hoy then select x.pago into v_pago from web.nom_fechas(extract(year from f.hasta + 1)::int, extract(month from f.hasta + 1)::int, 1) x; end if;
  q := web.nom_quincena(v_a, v_m, v_n);
  with filas as (
    select x, coalesce(x->'debe', '[]'::jsonb) as debe, (x->>'pagado')::boolean as pagado,
      greatest(0, case
        when (x->>'pagado')::boolean then coalesce((x->'snapshot'->>'neto')::bigint, 0)
        when x->>'tipo' = 'por_turno' then case when coalesce((x->'reporte'->>'turnos')::int, 0) > 0
          then (x->'reporte'->>'turnos')::int * (x->>'valor_turno')::bigint + coalesce((x->>'ajuste')::bigint, 0) else 0 end
        when x->>'tipo' <> 'fijo' and coalesce((x->>'dias')::numeric, 0) <= 0 then 0
        else (web.nom_calcular(e, coalesce((x->>'dias')::numeric, 0), (x->>'valor_diario')::bigint, coalesce((x->>'prestamo')::numeric, 0)::bigint,
          e.bono_junto, web.nom_valores_en(f.hasta))->>'neto')::bigint end) as neto
    from jsonb_array_elements(q->'filas') x join web.nom_empleados e on e.id = (x->>'empleado_id')::uuid
  ), est as (
    select *, exists (select 1 from jsonb_array_elements(debe) d where (d->>'vence')::date <= p_hoy) as vencida from filas
  )
  select jsonb_build_object('total', coalesce(sum(neto), 0), 'pagado', coalesce(sum(neto) filter (where pagado), 0),
    'personas', count(*), 'sin_valor', count(*) filter (where neto = 0),
    'al_dia', count(*) filter (where jsonb_array_length(debe) = 0),
    'pendientes', count(*) filter (where jsonb_array_length(debe) > 0 and not vencida),
    'con_deuda', count(*) filter (where vencida),
    'quincenas_debidas', coalesce(sum(jsonb_array_length(debe)) filter (where vencida), 0)) into v from est;
  select total_neto into v_cierre from web.s10_nom_cierres where anio = v_a and mes = v_m and quincena = v_n;
  return v || jsonb_build_object('desde', f.desde, 'hasta', f.hasta, 'proximo_pago', v_pago,
    'bomberos_total', v_cierre);   -- null = la quincena de Servi 10 no se ha cerrado
end $$;

-- ---------- EDS Servi 10 ----------
create or replace function web.inicio_servi10()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := jsonb_build_object('bomberos', (select count(*) from web.s10_bomberos where activo), 'inv_disponible', false);
begin
  if to_regclass('web.s10_inv_productos') is null or to_regclass('web.s10_inv_movimientos') is null then return v; end if;
  return v || (
    with p as ( -- el stock es la suma de los movimientos; sin ningún movimiento queda en null: nunca se ha contado
      select btrim(x.nombre || case when x.presentacion <> '' then ' · ' || x.presentacion else '' end) as nombre, x.stock_minimo,
        (select sum(case m.tipo when 'salida' then -m.cantidad else m.cantidad end) from web.s10_inv_movimientos m
          where m.producto_id = x.id and not m.anulado) as stock
      from web.s10_inv_productos x where x.activo
    )
    select jsonb_build_object('inv_disponible', true, 'productos', count(*),
      'agotados', coalesce(jsonb_agg(nombre order by nombre) filter (where stock <= 0), '[]'::jsonb),
      'bajos', coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'stock', stock, 'minimo', stock_minimo) order by nombre)
        filter (where stock > 0 and stock_minimo > 0 and stock <= stock_minimo), '[]'::jsonb),
      'sin_conteo', coalesce(jsonb_agg(nombre order by nombre) filter (where stock is null), '[]'::jsonb))
    from p);
end $$;

-- ---------- Usuarios ----------
create or replace function web.inicio_usuarios()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('activas', count(*) filter (where activo), 'bloqueadas', count(*) filter (where not activo),
    'admin', count(*) filter (where activo and rol = 'admin'), 'gerente', count(*) filter (where activo and rol = 'gerente'),
    'empleado', count(*) filter (where activo and rol = 'empleado'))
  from web.perfiles;
$$;

-- ============================================================
-- Todo junto: lo único que llama la página
-- ============================================================
create or replace function web.inicio_resumen(p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_hoy   date := (now() at time zone 'America/Bogota')::date;
  v_desde date := coalesce(p_desde, v_hoy);
  v_hasta date := coalesce(p_hasta, v_desde);
  v_ini   timestamptz := v_desde::timestamp at time zone 'America/Bogota';
  v_fin   timestamptz := (v_hasta + 1)::timestamp at time zone 'America/Bogota';
  r jsonb; x jsonb; k text;
begin
  if not coalesce(web.es_admin(), false) then raise exception 'SIN_PERMISO' using errcode = '42501'; end if;
  if v_desde > v_hasta or v_desde < date '2020-01-01' or v_hasta > date '2100-12-31' or v_hasta - v_desde > 1100 then raise exception 'RANGO_NO_VALIDO'; end if;
  r := jsonb_build_object('desde', v_desde, 'hasta', v_hasta, 'hoy', v_hoy, 'generado_en', now());

  foreach k in array array['web', 'llenadero', 'parqueadero', 'remisiones', 'personal', 'nomina', 'servi10', 'usuarios'] loop
    begin
      x := case k
        when 'web' then web.inicio_web(v_desde, v_hasta)
        when 'llenadero' then web.inicio_llenadero(v_desde, v_hasta, v_hoy)
        when 'parqueadero' then web.inicio_parqueadero(v_ini, v_fin)
        when 'remisiones' then web.inicio_remisiones(v_ini, v_fin)
        when 'personal' then web.inicio_personal(now())
        when 'nomina' then web.inicio_nomina(v_hoy)
        when 'servi10' then web.inicio_servi10()
        else web.inicio_usuarios() end || jsonb_build_object('ok', true);
    exception when others then -- un módulo sin instalar o con un dato raro no tumba a los demás
      raise warning 'inicio_resumen · %: % (%)', k, sqlerrm, sqlstate;
      x := jsonb_build_object('ok', false, 'error', sqlstate);
    end;
    r := r || jsonb_build_object(k, x);
  end loop;
  return r;
end $$;

-- ---------- Permisos ----------
revoke all on function web.inicio_web(date, date), web.inicio_llenadero(date, date, date), web.inicio_parqueadero(timestamptz, timestamptz),
  web.inicio_remisiones(timestamptz, timestamptz), web.inicio_personal(timestamptz), web.inicio_nomina(date), web.inicio_servi10(),
  web.inicio_usuarios(), web.inicio_resumen(date, date) from public, anon, authenticated;
grant execute on function web.inicio_resumen(date, date) to authenticated;

notify pgrst, 'reload schema';

-- ---------- Revisión: debe mostrar true en las siete filas ----------
select 'tabla web_visitas con RLS' as que, (select relrowsecurity from pg_class where oid = 'web.web_visitas'::regclass) as bien
union all select 'el público no lee las visitas', not has_table_privilege('anon', 'web.web_visitas', 'SELECT')
union all select 'el público sí suma una visita', has_function_privilege('anon', 'web.web_sumar_visita()', 'EXECUTE')
union all select 'sin sesión no se ve el resumen', not has_function_privilege('anon', 'web.inicio_resumen(date, date)', 'EXECUTE')
union all select 'con sesión se puede pedir (y ahí revisa que sea administrador)', has_function_privilege('authenticated', 'web.inicio_resumen(date, date)', 'EXECUTE')
union all select 'las partes no se pueden llamar sueltas', not exists (select 1 from pg_proc p where p.pronamespace = 'web'::regnamespace
  and p.proname like 'inicio\_%' and p.proname <> 'inicio_resumen' and has_function_privilege('authenticated', p.oid, 'EXECUTE'))
union all select 'el inventario de Servi 10 está instalado', to_regclass('web.s10_inv_productos') is not null;
