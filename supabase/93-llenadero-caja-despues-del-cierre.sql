-- ============================================================
-- Servisol Group · 93 · Llenadero: la caja después de cerrar el turno
-- Ejecutar DESPUÉS del 92, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos ni cambia ventas, consignaciones o cierres. Córralo ANTES de publicar la página.
--   1 · El empleado ve sus consignaciones de los últimos 31 días aunque ya haya cerrado: sube la foto que faltó y reimprime.
--   2 · Si los gastos pasaron el efectivo del turno, queda en una lista hasta que el administrador anote cómo se arregló.
--   3 · Inicio: «Cierres por revisar» cuenta solo los turnos cerrados que TODAVÍA deben, y dice cuánto.
-- Si vuelve a ejecutar el 66, 67, 68 o 71, ejecute también este al final (después del 76, 84, 86, 90 y 91).
-- ============================================================
begin;

do $$ begin
  if to_regprocedure('web.turnos_estado(text)') is null or to_regprocedure('web.llen_hoja_mes(date)') is null then
    raise exception 'Primero instale los archivos 71 y 76';
  end if;
end $$;

-- ---------- 1 · Mis consignaciones (las del turno abierto ya se ven en su caja): las 10 últimas y todas las que les falta la foto (la caja fuerte no da comprobante) ----------
create or replace function web.llen_mis_consignaciones() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(web.turnos_consig_json('llenadero', to_jsonb(x)) order by x.numero desc), '[]'::jsonb) from (
    select k.*, row_number() over (order by k.numero desc) puesto from web.llen_consignaciones k
    where k.creado_por = auth.uid() and k.creado_en > now() - interval '31 days'
      and not exists (select 1 from web.llen_turnos t where t.id = k.turno_id and t.cerrado_en is null)) x
  where x.puesto <= 10 or (x.soporte is null and not x.anulado and x.medio <> 'Buzón / Caja fuerte');
$$;

-- ---------- 2 · Turnos cerrados donde los gastos pasaron el efectivo ----------
-- Lo que se consignó de más al cerrar (queda < 0) es un sobrante, no plata que se le deba a la persona: por eso no cuenta aquí
create or replace function web.llen_favores() returns table (turno text, persona uuid, numero bigint, abierto_en timestamptz, motivo text, valor bigint)
language sql stable security definer set search_path = '' as $$
  select * from (
    select t.id, t.saldo_de, t.numero, t.abierto_en, t.motivo_caja, (coalesce((select sum(k.valor - k.saldo_anterior) from web.llen_consignaciones k
        where k.turno_id = t.id and not k.anulado and coalesce((k.foto->>'queda')::bigint, 0) >= 0), 0) - t.neto - t.ajuste)::bigint v
    from web.llen_turnos t where t.estado = 'cerrado' and t.saldo_de is not null and t.neto is not null) x
  where x.v > 0 order by x.abierto_en, x.id;
$$;
create or replace function web.llen_favores_json() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(f) - 'persona' || jsonb_build_object('nombre', coalesce(p.nombre, 'Sin nombre')) order by f.abierto_en), '[]'::jsonb)
  from web.llen_favores() f left join web.perfiles p on p.id = f.persona;
$$;

-- El administrador anota cómo se arregló. Usa el mismo "ajuste" de los saldos: las ventas y los gastos no cambian
create or replace function web.llen_favor_arreglado(p_turno text, p_esperado bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := left(trim(coalesce(p_motivo, '')), 200); f record;
begin
  if not web.llen_puede() or not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  perform 1 from web.llen_turnos where id = p_turno for update;
  select * into f from web.llen_favores() x where x.turno = p_turno;
  if f.turno is null then raise exception 'YA_ARREGLADO'; end if;
  if f.valor is distinct from p_esperado then raise exception 'CAMBIO_EL_VALOR'; end if;
  update web.llen_turnos set ajuste = ajuste + f.valor where id = p_turno;
  perform web.turnos_anotar('llenadero', 'gastos sobre el efectivo: arreglado', p_turno, v, jsonb_build_object('valor', f.valor), jsonb_build_object('valor', 0));
end;
$$;

-- ---------- 3 · Cambios de un renglón en funciones que ya existen; lo demás queda igual ----------
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('web.turnos_estado(text)'::regprocedure);
  if d not like '%llen_mis_consignaciones%' then
    n := replace(d, '''por_verificar'', v_revisar,', '''por_verificar'', v_revisar, ''mias'', case when p_punto = ''llenadero'' then web.llen_mis_consignaciones() end,');
    execute n;
  end if;
  d := pg_get_functiondef('web.turnos_revisar(text, boolean)'::regprocedure);
  if d not like '%llen_favores_json%' then
    n := replace(d, '''turnos'', v_turnos,', '''turnos'', v_turnos, ''favores'', case when p_punto = ''llenadero'' then web.llen_favores_json() end,');
    execute n;
  end if;
  d := pg_get_functiondef('web.inicio_llenadero(date, date, date)'::regprocedure);
  if d not like '%saldo_cerrados%' then
    n := replace(d, '(x.cerrado_en at time zone ''America/Bogota'')::date between p_hoy - 29 and p_hoy', 'x.cerrado_en is not null');
    n := replace(n, '(j->>''contado'')::bigint <> (j->>''pendiente'')::bigint) end', 'x.id in (select s.turno from web.turnos_saldos(''llenadero'') s)) end,
    ''saldo_cerrados'', (select coalesce(sum(s.saldo), 0) from web.turnos_saldos(''llenadero'') s)');
    execute n;
  end if;
  -- Si algún cambio no quedó puesto, se deshace todo
  if pg_get_functiondef('web.turnos_estado(text)'::regprocedure) not like '%llen_mis_consignaciones%'
    or pg_get_functiondef('web.turnos_revisar(text, boolean)'::regprocedure) not like '%llen_favores_json%'
    or pg_get_functiondef('web.inicio_llenadero(date, date, date)'::regprocedure) not like '%x.cerrado_en is not null%saldo_cerrados%' then
    raise exception 'El 93 no se instaló: alguna función no es la esperada. No quedó ningún cambio.';
  end if;
end $$;

revoke all on function web.llen_mis_consignaciones(), web.llen_favores(), web.llen_favores_json(), web.llen_favor_arreglado(text, bigint, text) from public, anon, authenticated;
grant execute on function web.llen_favor_arreglado(text, bigint, text) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el empleado ve sus consignaciones después de cerrar' as que, pg_get_functiondef('web.turnos_estado(text)'::regprocedure) like '%llen_mis_consignaciones%' as bien
union all select 'quedan anotados los gastos sobre el efectivo', pg_get_functiondef('web.turnos_revisar(text, boolean)'::regprocedure) like '%llen_favores_json%' and has_function_privilege('authenticated', 'web.llen_favor_arreglado(text, bigint, text)', 'EXECUTE')
union all select 'el Inicio cuenta solo lo que todavía se debe', pg_get_functiondef('web.inicio_llenadero(date, date, date)'::regprocedure) like '%saldo_cerrados%'
union all select 'el público no entra', not has_function_privilege('anon', 'web.llen_favor_arreglado(text, bigint, text)', 'EXECUTE') and not has_function_privilege('authenticated', 'web.llen_favores()', 'EXECUTE');
