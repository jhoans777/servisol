-- ============================================================
-- Servisol Group · Pasar los datos del llenadero VIEJO a las tablas nuevas
-- Ejecutar UNA vez, DESPUÉS de 04-llenadero.sql, en Supabase > SQL Editor.
--
-- Lee el documento viejo (public.agua_servicom, id 'agua_compartida') y copia:
--   placas, turnos y cierres, despachos, gastos, tarifas y nombres por placa.
-- No borra ni cambia el documento viejo. Si se ejecuta dos veces, no duplica nada
-- (lo que ya existe se deja igual).
-- Los usuarios y contraseñas viejos NO se copian: cada operador se crea en
-- Usuarios (página Servisol) con su cédula y la app "Llenadero de agua".
-- ============================================================

do $$
declare
  raw   jsonb;
  s     jsonb;
  tomb_d jsonb; tomb_g jsonb; tomb_p jsonb;
  x     jsonb;
  n_p int := 0; n_t int := 0; n_d int := 0; n_g int := 0;
  abierto text;
  cerrado timestamptz;
begin
  select payload into raw from public.agua_servicom where id = 'agua_compartida';
  if raw is null then raise notice 'No hay datos viejos para pasar.'; return; end if;
  if jsonb_typeof(raw) = 'string' then raw := (raw #>> '{}')::jsonb; end if;
  s := case when raw ? 'data' and jsonb_typeof(raw->'data') = 'object' then raw->'data' else raw end;

  tomb_d := coalesce(s #> '{tombstones,disp}', '{}');
  tomb_g := coalesce(s #> '{tombstones,gastos}', '{}');
  tomb_p := coalesce(s #> '{tombstones,plates}', '{}');

  -- ---------- Placas ----------
  for x in select * from jsonb_array_elements(coalesce(s->'plates', '[]')) loop
    declare
      limpia text := upper(regexp_replace(coalesce(x->>'placa', ''), '[^A-Za-z0-9]', '', 'g'));
      v_placa text;
    begin
      limpia := left(limpia, 6);
      if limpia = '' then continue; end if;
      v_placa := case when length(limpia) > 3 then left(limpia, 3) || '-' || substr(limpia, 4) else limpia end;
      if tomb_p ? v_placa then continue; end if;
      insert into web.llen_placas (placa, empresa, color, vol, modo, sugerido, actualizado_por)
      values (v_placa,
              left(coalesce(nullif(x->>'empresa', ''), 'Particular'), 80),
              left(coalesce(x->>'color', ''), 30),
              nullif(least(greatest(coalesce(nullif(regexp_replace(coalesce(x->>'vol', ''), '[^0-9]', '', 'g'), '')::int, 0), 0), 100), 0),
              case when x->>'modo' = 'contado' then 'contado' else 'credito' end,
              nullif(regexp_replace(coalesce(x->>'sugerido', ''), '[^0-9]', '', 'g'), '')::int,
              null)
      on conflict (placa) do nothing;
      if found then n_p := n_p + 1; end if;
    end;
  end loop;

  -- ---------- Turnos cerrados (cierres archivados) ----------
  for x in select * from jsonb_array_elements(coalesce(s->'cierres', '[]')) loop
    continue when coalesce(x->>'turnoId', '') = '';
    cerrado := case when (x->>'cerradoEn') ~ '^\d+$' then to_timestamp((x->>'cerradoEn')::numeric / 1000) else now() end;
    insert into web.llen_turnos (id, fecha, ini, fin, operador, abierto_en, abierto_por, cerrado_en, cerrado_por, resumen)
    values (
      left(x->>'turnoId', 60),
      case when x->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' then (x->>'fecha')::date
           else (cerrado at time zone 'America/Bogota')::date end,
      nullif(regexp_replace(coalesce(x->>'ini', ''), '[^0-9]', '', 'g'), '')::bigint,
      case when coalesce(x->>'hasEnd', x->>'endReal', 'true') = 'false' then null
           else nullif(regexp_replace(coalesce(x->>'last', ''), '[^0-9]', '', 'g'), '')::bigint end,
      left(x->>'operador', 80),
      cerrado,
      null,
      cerrado,
      null,
      (x - 'gastosDetalle') || jsonb_build_object('migrado', true)
    )
    on conflict (id) do nothing;
    if found then n_t := n_t + 1; end if;
  end loop;

  -- ---------- Turno abierto ----------
  abierto := s #>> '{turno,id}';
  if abierto is not null and not exists (select 1 from web.llen_turnos where id = abierto) then
    if not exists (select 1 from web.llen_turnos where cerrado_en is null) then
      insert into web.llen_turnos (id, fecha, ini, fin, operador, abierto_en, abierto_por)
      values (left(abierto, 60),
              case when s #>> '{turno,fecha}' ~ '^\d{4}-\d{2}-\d{2}$' then (s #>> '{turno,fecha}')::date else (now() at time zone 'America/Bogota')::date end,
              nullif(regexp_replace(coalesce(s #>> '{turno,ini}', ''), '[^0-9]', '', 'g'), '')::bigint,
              nullif(regexp_replace(coalesce(s #>> '{turno,end}', ''), '[^0-9]', '', 'g'), '')::bigint,
              left(s #>> '{turno,operador}', 80),
              case when (s #>> '{turno,abiertoEn}') ~ '^\d+$' then to_timestamp((s #>> '{turno,abiertoEn}')::numeric / 1000) else now() end,
              null);
      n_t := n_t + 1;
    end if;
  end if;

  -- ---------- Turnos que solo aparecen en despachos o gastos (se crean cerrados) ----------
  insert into web.llen_turnos (id, fecha, operador, abierto_en, cerrado_en, resumen)
  select left(coalesce(nullif(r->>'turnoId', ''), 'MIG-' || coalesce(r->>'fecha', 'sin-fecha')), 60),
         min(case when r->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' then (r->>'fecha')::date
                  else (to_timestamp((r->>'ts')::numeric / 1000) at time zone 'America/Bogota')::date end),
         'Sin registrar',
         min(to_timestamp((r->>'ts')::numeric / 1000)),
         max(to_timestamp((r->>'ts')::numeric / 1000)),
         jsonb_build_object('migrado', true, 'reconstruido', true)
  from (
    select * from jsonb_array_elements(coalesce(s->'disp', '[]')) r
    union all
    select * from jsonb_array_elements(coalesce(s->'gastos', '[]')) r
  ) q(r)
  where (r->>'ts') ~ '^\d+$'
  group by 1
  on conflict (id) do nothing;

  -- ---------- Despachos ----------
  for x in select * from jsonb_array_elements(coalesce(s->'disp', '[]')) loop
    declare
      v_ini bigint := nullif(regexp_replace(coalesce(x->>'ini', ''), '[^0-9]', '', 'g'), '')::bigint;
      v_fin bigint := nullif(regexp_replace(coalesce(x->>'fin', ''), '[^0-9]', '', 'g'), '')::bigint;
      v_m3  int    := nullif(regexp_replace(coalesce(x->>'m3', ''), '[^0-9]', '', 'g'), '')::int;
      v_ts  numeric := case when (x->>'ts') ~ '^\d+$' then (x->>'ts')::numeric end;
      credito boolean := coalesce(x->>'modo', '') ~* '^cr[eé]dito$';
      limpia text := left(upper(regexp_replace(coalesce(x->>'placa', ''), '[^A-Za-z0-9]', '', 'g')), 6);
    begin
      continue when v_ts is null or coalesce(x->>'id', '') = '' or tomb_d ? (x->>'id');
      v_m3 := coalesce(nullif(v_m3, 0), case when v_fin > v_ini then (v_fin - v_ini)::int end);
      continue when v_ini is null or v_fin is null or v_m3 is null or v_m3 <= 0;
      insert into web.llen_despachos (id, turno_id, creado_en, fecha, placa, empresa, conductor, vale, autorizada,
                                      ini, fin, m3, modo, medio, valor, operador, creado_por, editado_por, actualizado_en)
      values (
        left(x->>'id', 60),
        left(coalesce(nullif(x->>'turnoId', ''), 'MIG-' || coalesce(x->>'fecha', 'sin-fecha')), 60),
        to_timestamp(v_ts / 1000),
        case when x->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' then (x->>'fecha')::date
             else (to_timestamp(v_ts / 1000) at time zone 'America/Bogota')::date end,
        coalesce(nullif(case when length(limpia) > 3 then left(limpia, 3) || '-' || substr(limpia, 4) else limpia end, ''), 'SIN-PLACA'),
        left(coalesce(nullif(x->>'emp', ''), nullif(x->>'ec', ''), 'Particular'), 80),
        left(coalesce(nullif(x->>'ec', ''), ''), 80),
        left(coalesce(x->>'vale', ''), 120),
        coalesce((x->>'auth')::boolean, false),
        v_ini, v_fin, v_m3,
        case when credito then 'Crédito' else 'Contado' end,
        case when credito then null when x->>'medio' = 'Transferencia' then 'Transferencia' else 'Efectivo' end,
        coalesce(nullif(regexp_replace(coalesce(x->>'valor', ''), '[^0-9]', '', 'g'), '')::bigint, 0),
        left(coalesce(nullif(x->>'operador', ''), 'Sin registrar'), 80),
        null,
        left(x->>'editadoPor', 80),
        to_timestamp(v_ts / 1000)
      )
      on conflict (id) do nothing;
      if found then n_d := n_d + 1; end if;
    end;
  end loop;

  -- ---------- Gastos ----------
  for x in select * from jsonb_array_elements(coalesce(s->'gastos', '[]')) loop
    declare
      v_ts numeric := case when (x->>'ts') ~ '^\d+$' then (x->>'ts')::numeric end;
      v  bigint  := nullif(regexp_replace(coalesce(x->>'valor', ''), '[^0-9]', '', 'g'), '')::bigint;
    begin
      continue when v_ts is null or coalesce(x->>'id', '') = '' or tomb_g ? (x->>'id') or coalesce(v, 0) <= 0;
      insert into web.llen_gastos (id, turno_id, creado_en, fecha, concepto, valor, operador, creado_por)
      values (
        left(x->>'id', 60),
        left(coalesce(nullif(x->>'turnoId', ''), 'MIG-' || coalesce(x->>'fecha', 'sin-fecha')), 60),
        to_timestamp(v_ts / 1000),
        case when x->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' then (x->>'fecha')::date
             else (to_timestamp(v_ts / 1000) at time zone 'America/Bogota')::date end,
        left(coalesce(nullif(x->>'desc', ''), 'Gasto'), 120),
        v,
        left(coalesce(nullif(x->>'operador', ''), 'Sin registrar'), 80),
        null
      )
      on conflict (id) do nothing;
      if found then n_g := n_g + 1; end if;
    end;
  end loop;

  -- ---------- Tarifas y nombres por placa ----------
  if jsonb_typeof(s->'tarifas') = 'object' then
    update web.llen_config set valor = jsonb_build_object(
      'umbralM3',    greatest(1, coalesce(nullif(regexp_replace(coalesce(s #>> '{tarifas,umbralM3}', ''), '[^0-9]', '', 'g'), '')::int, 4)),
      'tarifaMenor', coalesce(nullif(regexp_replace(coalesce(s #>> '{tarifas,tarifaMenor}', ''), '[^0-9]', '', 'g'), '')::int, 10000),
      'tarifaMayor', coalesce(nullif(regexp_replace(coalesce(s #>> '{tarifas,tarifaMayor}', ''), '[^0-9]', '', 'g'), '')::int, 8000)),
      actualizado_en = now()
    where clave = 'tarifas';
  end if;
  if jsonb_typeof(s->'nombres') = 'object' then
    update web.llen_config set valor = s->'nombres' || valor, actualizado_en = now() where clave = 'nombres';
  end if;

  -- Si no quedó ningún turno abierto, se abre uno con la última lectura conocida
  if not exists (select 1 from web.llen_turnos where cerrado_en is null) then
    insert into web.llen_turnos (id, fecha, ini, operador, abierto_por)
    values ('T-MIG-' || to_char(now(), 'YYYYMMDDHH24MISS'), (now() at time zone 'America/Bogota')::date,
            (select fin from web.llen_despachos order by creado_en desc limit 1), null, null);
    n_t := n_t + 1;
  end if;

  raise notice 'Listo. Placas: %, turnos: %, despachos: %, gastos: %.', n_p, n_t, n_d, n_g;
end $$;

-- Para comprobar:
select
  (select count(*) from web.llen_placas)    as placas,
  (select count(*) from web.llen_turnos)    as turnos,
  (select count(*) from web.llen_despachos) as despachos,
  (select count(*) from web.llen_gastos)    as gastos;
