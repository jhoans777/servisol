-- ============================================================
-- Servisol Group · Llenadero: carga histórica de ventas de días pasados.
-- Solo administrador y gerente (con la app "llenadero"). No usa turnos
-- abiertos: reutiliza el turno cerrado de esa fecha si existe, o crea uno
-- ya cerrado marcado "Carga histórica", así nunca toca el turno activo
-- ni la lectura del medidor de hoy.
-- ============================================================

create or replace function web.llen_jefe()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from web.perfiles p
    where p.id = auth.uid() and p.activo
      and (p.rol = 'admin' or (p.rol = 'gerente' and 'llenadero' = any (p.apps)))
  );
$$;
revoke all on function web.llen_jefe() from public;
grant execute on function web.llen_jefe() to authenticated;

create or replace function web.llen_cargar_historico(p_fecha date, p_filas jsonb)
returns setof text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_turno text;
  v_fila jsonb;
  v_id text;
  v_nombre text;
begin
  if not web.llen_jefe() then raise exception 'Sin permiso para cargar ventas históricas'; end if;
  if p_fecha is null or p_fecha >= (now() at time zone 'America/Bogota')::date then
    raise exception 'La fecha debe ser anterior a hoy';
  end if;
  if jsonb_typeof(p_filas) is distinct from 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'No hay filas para guardar';
  end if;

  select id into v_turno from web.llen_turnos
    where fecha = p_fecha and cerrado_en is not null
    order by cerrado_en desc limit 1;
  if v_turno is null then
    v_turno := 'hist-' || to_char(p_fecha, 'YYYYMMDD') || '-' || substr(md5(random()::text), 1, 6);
    insert into web.llen_turnos (id, fecha, operador, abierto_por, cerrado_en, cerrado_por)
    values (v_turno, p_fecha, 'Carga histórica', auth.uid(), now(), auth.uid());
  end if;

  select nombre into v_nombre from web.perfiles where id = auth.uid();

  for v_fila in select * from jsonb_array_elements(p_filas) loop
    v_id := 'hd' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS') || substr(md5(random()::text), 1, 4);
    insert into web.llen_despachos
      (id, turno_id, creado_en, fecha, placa, empresa, conductor, vale, autorizada,
       ini, fin, m3, modo, medio, valor, operador, editado_por, creado_por)
    values (
      v_id, v_turno,
      (p_fecha::text || ' ' || coalesce(nullif(v_fila->>'hora', ''), '12:00') || ':00')::timestamp at time zone 'America/Bogota',
      p_fecha,
      left(coalesce(nullif(v_fila->>'placa', ''), 'SINPLACA'), 12),
      left(coalesce(nullif(v_fila->>'empresa', ''), 'Particular'), 80),
      '',
      left(coalesce(v_fila->>'vale', ''), 120),
      false,
      0, 0,
      greatest(coalesce((v_fila->>'m3')::int, 0), 1),
      case when v_fila->>'modo' = 'Crédito' then 'Crédito' else 'Contado' end,
      case when v_fila->>'modo' = 'Crédito' then null
           when v_fila->>'medio' = 'Transferencia' then 'Transferencia' else 'Efectivo' end,
      greatest(coalesce((v_fila->>'valor')::bigint, 0), 0),
      'Carga histórica' || coalesce(' · ' || v_nombre, ''),
      null,
      auth.uid()
    );
    return next v_id;
  end loop;
end;
$$;
revoke all on function web.llen_cargar_historico(date, jsonb) from public;
grant execute on function web.llen_cargar_historico(date, jsonb) to authenticated;
