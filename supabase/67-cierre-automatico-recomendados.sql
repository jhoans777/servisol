-- ============================================================
-- Servisol Group · 67 · Turnos que se cierran solos y m³ recomendados según el historial
-- Ejecutar DESPUÉS del 65 y del 66, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos. El servidor revisa cada 5 minutos, aunque nadie tenga la página abierta (pg_cron).
--
--   LLENADERO: el turno que ya tiene ventas de un día anterior se cierra desde las 12 de la noche, SOLO si no queda
--     efectivo por consignar (efectivo − gastos − consignado = 0) y no se está despachando en ese momento (10 minutos quietos).
--     La lectura final se calcula: inicial + m³ despachados, así el turno queda sin descuadre. El turno que sigue empieza con
--     la lectura verdadera del medidor. Si había diferencia, queda escrita en el cierre y el administrador la ve en Inicio.
--   PARQUEADERO: se cierra 1 hora después de terminar el turno que tenía en Horarios quien lo abrió, SOLO si no queda efectivo
--     por consignar. Si esa persona sigue con otro turno pegado, espera a que termine. Sin horario asignado no se cierra solo.
--   RECOMENDADO: los m³ que casi siempre carga una placa a crédito sin medidas (3 viajes o más, y 6 de cada 10 iguales).
-- ============================================================

do $$ begin
  if to_regclass('web.llen_consignaciones') is null or to_regclass('web.parq_consignaciones') is null then
    raise exception 'Primero ejecute 65-cierres-consignaciones.sql';
  end if;
end $$;

-- ---------- Caja del llenadero sin revisar permisos (interna). llen_cuentas la usa y sí los revisa ----------
create or replace function web.llen_caja(p_turno text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with d as (
    select coalesce(sum(valor) filter (where modo = 'Contado' and coalesce(medio, 'Efectivo') <> 'Transferencia'), 0)::bigint ef,
           coalesce(sum(valor) filter (where modo = 'Contado' and medio = 'Transferencia'), 0)::bigint tr,
           coalesce(sum(valor) filter (where modo = 'Crédito'), 0)::bigint cr
    from web.llen_despachos where turno_id = p_turno
  ), g as (
    select coalesce(sum(valor), 0)::bigint total from web.llen_gastos where turno_id = p_turno
  ), k as (
    select coalesce(sum(valor) filter (where not anulado), 0)::bigint total,
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'numero', numero, 'valor', valor, 'nota', nota, 'anulado', anulado,
             'motivo', motivo_anulacion, 'creado_en', creado_en, 'nombre', creado_por_nombre) order by numero desc), '[]'::jsonb) lista
    from web.llen_consignaciones where turno_id = p_turno
  )
  select jsonb_build_object('turno', p_turno, 'efectivo', d.ef, 'transferencias', d.tr, 'credito', d.cr, 'gastos', g.total,
    'debe', d.ef - g.total, 'consignado', k.total, 'pendiente', d.ef - g.total - k.total, 'consignaciones', k.lista) from d, g, k;
$$;
create or replace function web.llen_cuentas(p_turno text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  return web.llen_caja(p_turno);
end;
$$;

-- ---------- Totales del turno: lo mismo que arma statsFor en js/llenadero/medidor.js al cerrar a mano ----------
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
      coalesce(sum(valor) filter (where modo = 'Crédito'), 0) crval, coalesce(sum(valor) filter (where modo = 'Crédito' and pago_credito_id is not null), 0) crpag,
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

-- ---------- Llenadero: cierra el turno que quedó abierto de un día para otro. Devuelve el turno cerrado, o null ----------
create or replace function web.llen_autocierre(p_ahora timestamptz default now()) returns text
language plpgsql security definer set search_path = '' as $$
declare
  t web.llen_turnos; c jsonb; v_hoy date := (p_ahora at time zone 'America/Bogota')::date;
  v_ini bigint; v_m3 bigint; v_fin bigint; v_real bigint; v_dif bigint; v_nota text := '';
begin
  select * into t from web.llen_turnos where cerrado_en is null for update skip locked;
  if t.id is null or not exists (select 1 from web.llen_despachos where turno_id = t.id and fecha < v_hoy) then return null; end if;
  if exists (select 1 from web.llen_despachos where turno_id = t.id and greatest(creado_en, actualizado_en) > p_ahora - interval '10 minutes') then return null; end if;
  c := web.llen_caja(t.id);
  if (c->>'pendiente')::bigint <> 0 then return null; end if; -- falta consignar: queda abierto

  select coalesce(t.ini, (array_agg(ini order by creado_en, id))[1]), coalesce(sum(m3), 0), greatest(t.fin, max(fin))
    into v_ini, v_m3, v_real from web.llen_despachos where turno_id = t.id and not (ini = 0 and fin = 0);
  v_fin := v_ini + v_m3;
  v_dif := coalesce(v_real - v_fin, 0);
  if v_dif <> 0 then v_nota := format('Cierre automático: el medidor marcaba %s m³ %s de lo despachado.', abs(v_dif), case when v_dif > 0 then 'más' else 'menos' end); end if;

  update web.llen_turnos set ini = v_ini, fin = v_fin, cerrado_en = p_ahora, cerrado_por = null,
    consignado = (c->>'consignado')::bigint, pendiente = 0, contado = 0, motivo_caja = v_nota,
    resumen = web.llen_resumen_turno(t.id, v_ini, v_fin) || jsonb_build_object('operador', 'Cierre automático',
      'automatico', jsonb_build_object('lectura_medidor', v_real, 'diferencia', v_dif),
      'caja', (c - 'turno' - 'consignaciones') || jsonb_build_object('contado', 0, 'motivo', v_nota, 'cerradoPor', 'Cierre automático'),
      'consignaciones', c->'consignaciones')
  where id = t.id;
  insert into web.llen_turnos (id, fecha, ini, operador, abierto_en, abierto_por)
  values ('auto-' || replace(gen_random_uuid()::text, '-', ''), v_hoy, coalesce(v_real, v_fin), t.operador, p_ahora, t.abierto_por);
  return t.id;
end;
$$;

-- ---------- El turno de Horarios que cubre ese momento: copia exacta de la del 61, para que funcione con el 61 instalado o sin él ----------
create or replace function web.parq_turno_agendado(p_persona uuid, p_momento timestamptz, out ini timestamptz, out fin timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.ini, x.fin from (
    select (a.dia + a.inicia) at time zone 'America/Bogota' as ini,
      (a.dia + a.termina + case when a.termina <= a.inicia then interval '1 day' else interval '0' end) at time zone 'America/Bogota' as fin
    from web.parq_agenda a
    where a.persona = p_persona and a.tipo = 'turno' and not a.falto
      and (a.como = 'empleado' or coalesce(a.puesto, 'parqueadero') = 'parqueadero')
      and a.dia between (p_momento at time zone 'America/Bogota')::date - 1 and (p_momento at time zone 'America/Bogota')::date + 1
  ) x
  where p_momento >= x.ini - interval '30 minutes' and p_momento < x.fin
  order by x.ini desc limit 1;
$$;
revoke all on function web.parq_turno_agendado(uuid, timestamptz) from public, anon, authenticated;

-- ---------- Parqueadero: 1 hora después de terminar el turno de Horarios ----------
create or replace function web.parq_autocierre(p_ahora timestamptz default now()) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos; c jsonb; v_fin timestamptz;
begin
  select * into t from web.parq_turnos where cerrado_en is null for update skip locked;
  if t.id is null then return null; end if;
  select x.fin into v_fin from web.parq_turno_agendado(t.abierto_por, t.abierto_en) x;
  if v_fin is null or v_fin + interval '1 hour' > p_ahora then return null; end if;
  -- ¿Sigue de turno, o terminó otro turno pegado hace menos de una hora?
  if exists (select 1 from web.parq_turno_agendado(t.abierto_por, p_ahora) x where x.fin is not null)
    or exists (select 1 from web.parq_turno_agendado(t.abierto_por, p_ahora - interval '1 hour') x where x.fin is not null) then return null; end if;
  c := web.parq_cuentas(t.id);
  if (c->>'pendiente')::bigint <> 0 then return null; end if; -- falta consignar: queda abierto
  update web.parq_turnos set cerrado_en = p_ahora, cerrado_por = null, cerrado_por_nombre = 'Cierre automático',
    efectivo = (c->>'efectivo')::bigint, transferencias = (c->>'transferencias')::bigint, tarjeta = (c->>'tarjeta')::bigint, gastos = (c->>'gastos')::bigint,
    consignado = (c->>'consignado')::bigint, pendiente = 0, esperado = 0, contado = 0, motivo = ''
  where id = t.id;
  return t.id;
end;
$$;

-- Los dos, por separado: si uno falla, el otro sigue
create or replace function web.turnos_autocierre() returns void
language plpgsql security definer set search_path = '' as $$
begin
  begin perform web.llen_autocierre(); exception when others then raise warning 'cierre automático del llenadero: % (%)', sqlerrm, sqlstate; end;
  begin perform web.parq_autocierre(); exception when others then raise warning 'cierre automático del parqueadero: % (%)', sqlerrm, sqlstate; end;
end;
$$;

-- ---------- m³ recomendados según el historial ----------
create or replace function web.llen_recomendados() returns table (placa text, m3 int, veces bigint, viajes bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.llen_puede() then raise exception 'SIN_PERMISO'; end if;
  return query
  with p as (select distinct web.llen_norm_placa(x.placa) pn from web.llen_placas x where x.modo = 'credito' and x.capacidad_recomendada_m3 is null),
  c as (select p.pn, d.m3 v, count(*) n, max(d.creado_en) ult from p join web.llen_despachos d on web.llen_norm_placa(d.placa) = p.pn group by p.pn, d.m3),
  r as (select c.*, sum(c.n) over (partition by c.pn)::bigint tot, row_number() over (partition by c.pn order by c.n desc, c.ult desc) k from c)
  select r.pn, r.v, r.n, r.tot from r where r.k = 1 and r.n >= 3 and r.n * 10 >= r.tot * 6 order by r.pn;
end;
$$;

-- ---------- Inicio: igual a la del 66, pero si el último turno se cerró solo muestra la diferencia verdadera del medidor ----------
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

-- ---------- Permisos ----------
revoke all on function web.llen_caja(text), web.llen_cuentas(text), web.llen_resumen_turno(text, bigint, bigint), web.llen_autocierre(timestamptz),
  web.parq_autocierre(timestamptz), web.turnos_autocierre(), web.llen_recomendados(), web.inicio_llenadero(date, date, date) from public, anon, authenticated;
grant execute on function web.llen_cuentas(text), web.llen_recomendados() to authenticated;

-- ---------- Reloj: cada 5 minutos ----------
create extension if not exists pg_cron;
select cron.schedule('servisol-cierre-turnos', '*/5 * * * *', 'select web.turnos_autocierre()');

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en las cuatro filas
select 'el reloj está puesto' as que, exists (select 1 from cron.job where jobname = 'servisol-cierre-turnos' and active) as bien
union all select 'nadie cierra turnos por fuera', not has_function_privilege('authenticated', 'web.llen_autocierre(timestamptz)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'web.parq_autocierre(timestamptz)', 'EXECUTE') and not has_function_privilege('authenticated', 'web.turnos_autocierre()', 'EXECUTE')
union all select 'la caja del llenadero sigue disponible', has_function_privilege('authenticated', 'web.llen_cuentas(text)', 'EXECUTE')
union all select 'los recomendados están disponibles', has_function_privilege('authenticated', 'web.llen_recomendados()', 'EXECUTE');
