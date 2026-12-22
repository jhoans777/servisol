-- ============================================================
-- Servisol Group · 68 · Llenadero: pagar solo los viajes escogidos, completos o una parte (abono)
-- Ejecutar DESPUÉS del 67, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos y los pagos ya hechos quedan igual.
--   · La página manda CUÁLES viajes se pagan y, si no los pagan completos, cuánto entregaron. Lo demás lo calcula el servidor.
--   · Un abono cubre primero los viajes más viejos; al último le puede quedar una parte pendiente.
--   · llen_despachos.abonado = lo que ya pagaron de ese viaje. Deuda = valor − abonado, en todas las pantallas.
--   · Si algún viaje ya no está pendiente, o cambió, no se guarda nada y la página avisa (VALOR_CAMBIO).
-- Si vuelve a ejecutar 55, 56, 58, 66 o 67, ejecute también este al final.
-- ============================================================

alter table web.llen_despachos add column if not exists abonado bigint not null default 0;
-- Lo que ya estaba pagado cuenta como abonado completo
update web.llen_despachos set abonado = valor where pago_credito_id is not null and abonado <> valor;
alter table web.llen_despachos drop constraint if exists llen_despachos_abonado_check;
alter table web.llen_despachos add constraint llen_despachos_abonado_check
  check (abonado between 0 and valor and (pago_credito_id is null or abonado = valor));

alter table web.llen_pagos_credito drop constraint if exists llen_pagos_credito_tipo_check;
alter table web.llen_pagos_credito add constraint llen_pagos_credito_tipo_check check (tipo in ('todo', 'placas', 'viajes', 'abono'));

-- ---------- Un viaje con abono se protege igual que uno pagado: no cambia ni se borra sin anular el pago ----------
create or replace function web.llen_despachos_pago()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  directo boolean := current_user in ('authenticated', 'anon'); -- dentro de las funciones de abajo es el dueño
begin
  if tg_op = 'INSERT' then
    if directo and (new.pago_credito_id is not null or new.abonado <> 0) then raise exception 'SOLO_CON_PAGO' using errcode = '42501'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.pago_credito_id is not null or old.abonado > 0 then raise exception 'DESPACHO_PAGADO'; end if;
    return old;
  end if;
  if directo and (new.pago_credito_id, new.abonado) is distinct from (old.pago_credito_id, old.abonado) then
    raise exception 'SOLO_CON_PAGO' using errcode = '42501';
  end if;
  if (old.pago_credito_id is not null or old.abonado > 0) and
     (new.valor, new.m3, new.placa, new.empresa, new.modo, new.fecha) is distinct from
     (old.valor, old.m3, old.placa, old.empresa, old.modo, old.fecha) then
    raise exception 'DESPACHO_PAGADO';
  end if;
  return new;
end $$;
revoke all on function web.llen_despachos_pago() from public, anon, authenticated;

-- ---------- Registrar un pago ----------
-- p_esperado: lo que debían los viajes marcados según la pantalla (solo para avisar si cambió).
-- p_valor: lo que entregaron. null = los viajes completos.
create or replace function web.llen_pagar_viajes(p_empresa_norm text, p_ids text[], p_fecha_pago date, p_metodo text,
  p_referencia text, p_nota text, p_esperado numeric, p_valor numeric default null)
returns web.llen_pagos_credito
language plpgsql security definer
set search_path = ''
as $$
declare
  v_norm text := web.llen_norm_empresa(p_empresa_norm);
  v_pedidos text[];
  v_cuantos bigint;
  v_total numeric;
  v_valor bigint;
  v_placas text[];
  v_saldo numeric;
  v_quedan bigint;
  v_detalle jsonb;
  g web.llen_pagos_credito;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if v_norm = '' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  select array_agg(distinct x) into v_pedidos from unnest(p_ids) x where x is not null;
  if v_pedidos is null then raise exception 'FALTA_VIAJE'; end if;
  if p_fecha_pago is null or p_fecha_pago > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_NO_VALIDA'; end if;
  if length(btrim(coalesce(p_metodo, ''))) not between 2 and 40 then raise exception 'FALTA_METODO'; end if;

  -- Un pago a la vez por empresa (el mismo candado del 55), y los viajes quedan bloqueados hasta terminar
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || v_norm, 0));
  with f as (
    select d.valor - d.abonado as debe from web.llen_despachos d
    where d.id = any (v_pedidos) and d.modo = 'Crédito' and d.pago_credito_id is null and web.llen_norm_empresa(d.empresa) = v_norm
    order by d.id
    for update
  )
  select count(*), coalesce(sum(f.debe), 0) into v_cuantos, v_total from f;

  -- Tienen que estar TODOS los viajes que la persona marcó, y deber lo que vio
  if v_cuantos <> cardinality(v_pedidos) or p_esperado is distinct from v_total then raise exception 'VALOR_CAMBIO'; end if;
  if v_total <= 0 then raise exception 'SIN_DEUDA'; end if;
  if p_valor is not null and (p_valor <= 0 or p_valor > v_total or p_valor <> trunc(p_valor)) then raise exception 'VALOR_NO_VALIDO'; end if;
  v_valor := coalesce(p_valor, v_total);

  -- Se reparte del viaje más viejo al más nuevo
  with f as (
    select d.*, d.valor - d.abonado as debia,
      coalesce(sum(d.valor - d.abonado) over (order by d.fecha, d.creado_en, d.id rows between unbounded preceding and 1 preceding), 0) as antes
    from web.llen_despachos d where d.id = any (v_pedidos)
  ), r as (
    select f.*, least(f.debia, v_valor - f.antes)::bigint as puso from f where f.antes < v_valor
  )
  select array_agg(distinct web.llen_norm_placa(r.placa)),
    jsonb_agg(jsonb_build_object('id', r.id, 'numero', r.numero, 'fecha', r.fecha, 'placa', r.placa, 'm3', r.m3, 'valor', r.valor,
      'pagado', r.puso, 'debe', r.debia - r.puso) order by r.fecha, r.creado_en, r.id)
    into v_placas, v_detalle from r;

  select coalesce(sum(d.valor - d.abonado), 0) - v_valor into v_saldo from web.llen_despachos d
    where d.modo = 'Crédito' and web.llen_norm_empresa(d.empresa) = v_norm;
  select count(*) into v_quedan from web.llen_despachos d
    where d.modo = 'Crédito' and d.pago_credito_id is null and web.llen_norm_empresa(d.empresa) = v_norm and not (d.id = any (v_pedidos));

  insert into web.llen_pagos_credito (empresa_norm, empresa, tipo, placas, valor_total, fecha_pago, metodo, referencia, nota, detalle, saldo_despues, registrado_por)
  values (v_norm, left(web.llen_nombre_empresa(v_norm), 90), case when v_valor < v_total then 'abono' when v_quedan = 0 then 'todo' else 'viajes' end,
    v_placas, v_valor, p_fecha_pago, btrim(p_metodo),
    nullif(left(btrim(coalesce(p_referencia, '')), 80), ''), nullif(left(btrim(coalesce(p_nota, '')), 200), ''), v_detalle, v_saldo, auth.uid())
  returning * into g;
  update web.llen_despachos d set abonado = d.abonado + x.puso, pago_credito_id = case when d.abonado + x.puso = d.valor then g.id end
    from (select e->>'id' as id, (e->>'pagado')::bigint as puso from jsonb_array_elements(v_detalle) e) x
    where d.id = x.id;
  return g;
end;
$$;

-- La función anterior (una página que quedó abierta sin actualizar) usa la nueva: así las cuentas son las mismas
create or replace function web.llen_registrar_pago_credito(p_empresa_norm text, p_tipo text, p_placas text[], p_fecha_pago date,
  p_metodo text, p_referencia text default null, p_nota text default null, p_esperado numeric default null)
returns web.llen_pagos_credito
language plpgsql security definer
set search_path = ''
as $$
declare v_ids text[]; v_debe numeric; v_pedidas text[];
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if p_tipo is null or p_tipo not in ('todo', 'placas') then raise exception 'TIPO_NO_VALIDO'; end if;
  if p_tipo = 'placas' then
    select array_agg(distinct web.llen_norm_placa(x)) into v_pedidas from unnest(p_placas) x where web.llen_norm_placa(x) <> '';
    if v_pedidas is null then raise exception 'FALTA_PLACA'; end if;
  end if;
  select array_agg(d.id), sum(d.valor - d.abonado) into v_ids, v_debe from web.llen_despachos d
    where d.modo = 'Crédito' and d.pago_credito_id is null and web.llen_norm_empresa(d.empresa) = web.llen_norm_empresa(p_empresa_norm)
      and (p_tipo = 'todo' or web.llen_norm_placa(d.placa) = any (v_pedidas));
  if v_ids is null then raise exception 'SIN_DEUDA'; end if;
  return web.llen_pagar_viajes(p_empresa_norm, v_ids, p_fecha_pago, p_metodo, p_referencia, p_nota, coalesce(p_esperado, v_debe));
end;
$$;

-- ---------- Anular: igual a la del 55, pero devuelve solo lo que puso ese pago ----------
create or replace function web.llen_anular_pago_credito(p_pago_id bigint, p_motivo text)
returns web.llen_pagos_credito
language plpgsql security definer
set search_path = ''
as $$
declare
  g web.llen_pagos_credito;
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into g from web.llen_pagos_credito where id = p_pago_id;
  if not found then raise exception 'NO_EXISTE'; end if;
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || g.empresa_norm, 0));
  select * into g from web.llen_pagos_credito where id = p_pago_id for update;
  if g.estado <> 'activo' then raise exception 'YA_ANULADO'; end if;
  -- Se devuelve lo que ESTE pago puso en cada viaje; los abonos de otros pagos quedan
  update web.llen_despachos d set abonado = d.abonado - x.puso, pago_credito_id = null
    from (select e->>'id' as id, coalesce(e->>'pagado', e->>'valor')::bigint as puso from jsonb_array_elements(g.detalle) e) x
    where d.id = x.id;
  update web.llen_pagos_credito set estado = 'anulado', motivo_anulacion = v_motivo, anulado_por = auth.uid(), anulado_en = now()
    where id = g.id returning * into g;
  return g;
end;
$$;

-- ============================================================
-- Las mismas consultas de siempre, con la deuda = valor − abonado
-- ============================================================

-- ---------- Del 58: lista de empresas ----------
create or replace function web.llen_resumen_empresas()
returns table (empresa_norm text, empresa text, correo text, cantidad_placas int, total_credito numeric,
  total_pagado numeric, saldo_pendiente numeric, despachos_pendientes int, placas text[], telefono text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  return query
  with desp as (
    select web.llen_norm_empresa(d.empresa) as n, sum(d.valor) as total,
      coalesce(sum(d.abonado), 0) as pagado,
      coalesce(sum(d.valor - d.abonado), 0) as saldo,
      (count(*) filter (where d.pago_credito_id is null))::int as pend
    from web.llen_despachos d where d.modo = 'Crédito' group by 1
  ), pl as (
    select x.n, array_agg(x.placa order by x.placa) as placas from (
      select web.llen_norm_empresa(d.empresa) as n, web.llen_norm_placa(d.placa) as placa from web.llen_despachos d where d.modo = 'Crédito'
      union
      select web.llen_norm_empresa(p.empresa), web.llen_norm_placa(p.placa) from web.llen_placas p where p.modo = 'credito'
    ) x group by x.n
  ), todas as (
    select n from desp union select n from pl union select c.nombre_norm from web.llen_clientes c where c.activo
  )
  select t.n, coalesce(web.llen_nombre_empresa(t.n), t.n), c.correo, coalesce(cardinality(pl.placas), 0),
    coalesce(desp.total, 0)::numeric, coalesce(desp.pagado, 0)::numeric, coalesce(desp.saldo, 0)::numeric,
    coalesce(desp.pend, 0), coalesce(pl.placas, '{}'::text[]), c.telefono
  from todas t
  left join desp on desp.n = t.n
  left join pl on pl.n = t.n
  left join web.llen_clientes c on c.nombre_norm = t.n and c.activo
  where t.n <> ''
  order by 7 desc, 2;
end;
$$;

-- ---------- Del 58: una empresa. Cada pago dice además cuántos viajes cubrió y de qué fechas ----------
create or replace function web.llen_detalle_empresa(p_empresa_norm text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_norm text := web.llen_norm_empresa(p_empresa_norm);
  v jsonb;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if v_norm = '' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  with d as (
    select x.*, web.llen_norm_placa(x.placa) as pn from web.llen_despachos x
    where x.modo = 'Crédito' and web.llen_norm_empresa(x.empresa) = v_norm
  ), viajes as (
    select d.pn, count(*) as viajes, sum(d.m3) as m3,
      count(*) filter (where d.pago_credito_id is null) as viajes_pendientes,
      coalesce(sum(d.m3) filter (where d.pago_credito_id is null), 0) as m3_pendientes,
      coalesce(sum(d.valor - d.abonado), 0) as pendiente
    from d group by d.pn
  ), pl as (
    select pn from viajes
    union select web.llen_norm_placa(p.placa) from web.llen_placas p where p.modo = 'credito' and web.llen_norm_empresa(p.empresa) = v_norm
  )
  select jsonb_build_object(
    'empresa_norm', v_norm,
    'empresa', coalesce(web.llen_nombre_empresa(v_norm), v_norm),
    'correo', (select c.correo from web.llen_clientes c where c.nombre_norm = v_norm and c.activo),
    'telefono', (select c.telefono from web.llen_clientes c where c.nombre_norm = v_norm and c.activo),
    'total_credito', (select coalesce(sum(valor), 0) from d),
    'total_pagado', (select coalesce(sum(abonado), 0) from d),
    'saldo_pendiente', (select coalesce(sum(valor - abonado), 0) from d),
    'placas', (select coalesce(jsonb_agg(jsonb_build_object('placa', pl.pn,
        'capacidad', (select max(p.capacidad_recomendada_m3) from web.llen_placas p where web.llen_norm_placa(p.placa) = pl.pn),
        'viajes', coalesce(v1.viajes, 0), 'm3', coalesce(v1.m3, 0), 'viajes_pendientes', coalesce(v1.viajes_pendientes, 0),
        'm3_pendientes', coalesce(v1.m3_pendientes, 0), 'pendiente', coalesce(v1.pendiente, 0))
        order by coalesce(v1.pendiente, 0) desc, pl.pn), '[]'::jsonb)
      from pl left join viajes v1 on v1.pn = pl.pn),
    'despachos', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'creado_en', d.creado_en, 'fecha', d.fecha,
        'turno_id', d.turno_id, 'placa', d.placa, 'empresa', d.empresa, 'conductor', d.conductor, 'vale', d.vale, 'autorizada', d.autorizada,
        'ini', d.ini, 'fin', d.fin, 'm3', d.m3, 'modo', d.modo, 'medio', d.medio, 'valor', d.valor, 'abonado', d.abonado, 'operador', d.operador, 'editado_por', d.editado_por)
        order by d.fecha, d.creado_en, d.id), '[]'::jsonb)
      from d where d.pago_credito_id is null),
    'pagos', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'numero', g.numero, 'tipo', g.tipo, 'placas', g.placas,
        'valor_total', g.valor_total,
        'viajes', jsonb_array_length(g.detalle), 'desde', (select min(x->>'fecha') from jsonb_array_elements(g.detalle) x),
        'hasta', (select max(x->>'fecha') from jsonb_array_elements(g.detalle) x), 'fecha_pago', g.fecha_pago, 'metodo', g.metodo, 'referencia', g.referencia, 'nota', g.nota,
        'estado', g.estado, 'motivo_anulacion', g.motivo_anulacion, 'registrado_en', g.registrado_en, 'anulado_en', g.anulado_en,
        'registro', (select f.nombre from web.perfiles f where f.id = g.registrado_por),
        'anulo', (select f.nombre from web.perfiles f where f.id = g.anulado_por))
        order by g.fecha_pago desc, g.numero desc), '[]'::jsonb)
      from web.llen_pagos_credito g where g.empresa_norm = v_norm)
  ) into v;
  return v;
end;
$$;

-- ---------- Del 56: estadísticas ----------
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
      case when d.modo = 'Crédito' then d.abonado else 0 end as pagado,
      case when d.modo = 'Crédito' then d.valor - d.abonado else 0 end as pendiente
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

-- ---------- Del 67: totales del turno que se cierra solo ----------
create or replace function web.llen_resumen_turno(p_turno text, p_ini bigint, p_fin bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  with d as (
    select x.*, coalesce(nullif(web.llen_norm_empresa(x.empresa), ''), 'particular') as norm, (x.ini = 0 and x.fin = 0) as sin_medidor
    from web.llen_despachos x where x.turno_id = p_turno
  ), n as ( -- la empresa se llama como en su primer despacho
    select distinct on (norm) norm, coalesce(nullif(btrim(regexp_replace(empresa, '\s+', ' ', 'g')), ''), 'Particular') as emp from d order by norm, creado_en, id
  ), e as (
    select n.emp, d.* from d join n using (norm)
  ), be as (
    select emp, jsonb_build_object('t', sum(m3), 'cr', coalesce(sum(m3) filter (where modo = 'Crédito'), 0), 'co', coalesce(sum(m3) filter (where modo <> 'Crédito'), 0),
      'crVal', coalesce(sum(valor) filter (where modo = 'Crédito'), 0), 'coVal', coalesce(sum(valor) filter (where modo <> 'Crédito'), 0), 'val', sum(valor), 'count', count(*)) j
    from e group by emp
  ), pl as (
    select emp, placa, sum(m3) m3, sum(valor) valor from e where modo = 'Crédito' group by emp, placa
  ), saltos as (
    select greatest(ini - lag(fin) over (order by creado_en, id), 0) s from d where not sin_medidor
  ), g as (
    select coalesce(sum(valor), 0) gas, coalesce(jsonb_agg(jsonb_build_object('desc', concepto, 'valor', valor) order by creado_en), '[]'::jsonb) lista from web.llen_gastos where turno_id = p_turno
  ), t as (
    select count(*) n, coalesce(sum(m3), 0) reg, coalesce(sum(m3) filter (where sin_medidor), 0) hist,
      coalesce(sum(m3) filter (where modo = 'Crédito'), 0) cr, coalesce(sum(m3) filter (where modo <> 'Crédito'), 0) co,
      coalesce(sum(valor) filter (where modo = 'Crédito'), 0) crval, coalesce(sum(abonado) filter (where modo = 'Crédito'), 0) crpag,
      coalesce(sum(valor) filter (where modo <> 'Crédito'), 0) coval, coalesce(sum(valor) filter (where modo <> 'Crédito' and medio = 'Transferencia'), 0) tr
    from d
  )
  select jsonb_build_object('count', t.n, 'hasIni', p_ini is not null, 'hasEnd', p_fin is not null, 'endReal', false, 'ti', p_ini, 'last', p_fin,
      'dif', coalesce(p_fin - p_ini, 0), 'reg', t.reg, 'hist', t.hist, 'desc', case when p_ini is null then 0 else coalesce(p_fin - p_ini, 0) - (t.reg - t.hist) end,
      'gap', (select coalesce(sum(s), 0) from saltos), 'cr', t.cr, 'co', t.co, 'crVal', t.crval, 'crPag', t.crpag, 'coVal', t.coval, 'cartera', t.crval - t.crpag)
    || jsonb_build_object('ef', t.coval - t.tr, 'tr', t.tr, 'gas', g.gas, 'efn', t.coval - t.tr - g.gas, 'total', t.coval, 'gastosDetalle', g.lista,
      'be', (select coalesce(jsonb_object_agg(emp, j), '{}'::jsonb) from be),
      'by', (select coalesce(jsonb_object_agg(emp, j), '{}'::jsonb) from (select emp, jsonb_object_agg(placa, m3) j from pl group by emp) x),
      'byVal', (select coalesce(jsonb_object_agg(emp, j), '{}'::jsonb) from (select emp, jsonb_object_agg(placa, valor) j from pl group by emp) x),
      'operadores', (select coalesce(jsonb_object_agg(operador, c), '{}'::jsonb) from (select operador, count(*) c from d group by operador) x))
  from t, g;
$$;

-- ---------- Del 67: tarjeta del Llenadero en el Inicio ----------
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
    v_medidor := jsonb_build_object('cerrado_en', u.cerrado_en, 'automatico', u.resumen ? 'automatico', 'despachado', v_m3,
      'medidor', coalesce((u.resumen->'automatico'->>'lectura_medidor')::bigint, u.fin) - u.ini,
      'diferencia', coalesce((u.resumen->'automatico'->>'lectura_medidor')::bigint, u.fin) - u.ini - v_m3);
  end if;

  return (select jsonb_build_object(
      'despachos', count(*), 'm3', coalesce(sum(m3), 0), 'total', coalesce(sum(valor), 0),
      'contado', coalesce(sum(valor) filter (where modo = 'Contado'), 0), 'contado_m3', coalesce(sum(m3) filter (where modo = 'Contado'), 0),
      'credito', coalesce(sum(valor) filter (where modo = 'Crédito'), 0), 'credito_m3', coalesce(sum(m3) filter (where modo = 'Crédito'), 0))
    from web.llen_despachos where fecha between p_desde and p_hasta)
  || jsonb_build_object(
    'abonos', (select coalesce(sum(valor_total), 0) from web.llen_pagos_credito where estado = 'activo' and fecha_pago between p_desde and p_hasta),
    'deuda', (select coalesce(sum(valor - abonado), 0) from web.llen_despachos where modo = 'Crédito'),
    'vendido_30', (select coalesce(sum(valor), 0) from web.llen_despachos where fecha between p_hoy - 29 and p_hoy),
    'turno', v_turno,
    'medidor', v_medidor,
    -- Cierres de los últimos 30 días donde lo contado no dio lo que debía haber en caja. null = falta instalar el 65
    'cierres_revisar', case when hay_caja then (
      select count(*) from web.llen_turnos x cross join lateral to_jsonb(x) j
      where (x.cerrado_en at time zone 'America/Bogota')::date between p_hoy - 29 and p_hoy
        and (j->>'contado')::bigint <> (j->>'pendiente')::bigint) end);
end $$;

-- ---------- Permisos ----------
revoke all on function web.llen_pagar_viajes(text, text[], date, text, text, text, numeric, numeric),
  web.llen_registrar_pago_credito(text, text, text[], date, text, text, text, numeric), web.llen_anular_pago_credito(bigint, text),
  web.llen_resumen_empresas(), web.llen_detalle_empresa(text), web.llen_estadisticas_periodo(text, date, text),
  web.llen_resumen_turno(text, bigint, bigint), web.inicio_llenadero(date, date, date) from public, anon, authenticated;
grant execute on function web.llen_pagar_viajes(text, text[], date, text, text, text, numeric, numeric),
  web.llen_registrar_pago_credito(text, text, text[], date, text, text, text, numeric), web.llen_anular_pago_credito(bigint, text),
  web.llen_resumen_empresas(), web.llen_detalle_empresa(text), web.llen_estadisticas_periodo(text, date, text) to authenticated;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en las cuatro filas
select 'se pueden pagar viajes escogidos' as que, has_function_privilege('authenticated', 'web.llen_pagar_viajes(text, text[], date, text, text, text, numeric, numeric)', 'EXECUTE') as bien
union all select 'el público no puede', not has_function_privilege('anon', 'web.llen_pagar_viajes(text, text[], date, text, text, text, numeric, numeric)', 'EXECUTE')
union all select 'ningún viaje quedó mal enlazado', not exists (select 1 from web.llen_despachos d join web.llen_pagos_credito g on g.id = d.pago_credito_id where g.estado <> 'activo')
union all select 'lo abonado es igual a los pagos', (select coalesce(sum(abonado), 0) from web.llen_despachos) = (select coalesce(sum(valor_total), 0) from web.llen_pagos_credito where estado = 'activo');
