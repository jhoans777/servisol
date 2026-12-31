-- EDS Servi 10: dominical y festivo nocturno, como valor TOTAL de la hora (215 = 100 del sueldo + 115 de recargo). Repetible.
-- Va después del 34. Si vuelve a correr el 34, corra otra vez este.
begin;
alter table web.s10_parametros add column if not exists dominical_nocturno numeric(5,2) not null default 215
  check (dominical_nocturno between 100 and 400);

create or replace function web.s10_guardar_parametros(p jsonb)
returns date language plpgsql security definer set search_path = '' as $$
declare
  v_desde date;
  v_antes jsonb;
  v       web.s10_parametros;
  v_nd    smallint; v_nh smallint;
  v_dn    numeric; -- si la página no lo manda, sigue el que ya había
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  begin v_desde := (p->>'desde')::date; exception when others then raise exception 'FALTA_FECHA'; end;
  if v_desde is null then raise exception 'FALTA_FECHA'; end if;
  begin
    v_nd := (p->>'nocturno_desde')::smallint; v_nh := (p->>'nocturno_hasta')::smallint;
  exception when others then raise exception 'HORA_NO_VALIDA'; end;
  if v_nd is null or v_nh is null or v_nd not between 0 and 23 or v_nh not between 0 and 23 then raise exception 'HORA_NO_VALIDA'; end if;

  select to_jsonb(x) into v_antes from web.s10_parametros x where x.desde = v_desde;
  select x.dominical_nocturno into v_dn from web.s10_parametros x where x.desde <= v_desde order by x.desde desc limit 1;
  v_dn := coalesce(v_dn, 215);
  insert into web.s10_parametros as x (desde, smmlv, aux_transporte, jornada_semanal, nocturno_desde, nocturno_hasta,
    recargo_nocturno, extra_diurna, extra_nocturna, dominical, dominical_nocturno, salud, pension, nota, creado_por)
  values (v_desde, web.s10_valor(p->>'smmlv'), web.s10_valor(p->>'aux_transporte'), web.s10_pct(p->>'jornada_semanal'),
    v_nd, v_nh, web.s10_pct(p->>'recargo_nocturno'), web.s10_pct(p->>'extra_diurna'), web.s10_pct(p->>'extra_nocturna'),
    web.s10_pct(p->>'dominical'), case when coalesce(p->>'dominical_nocturno', '') = '' then v_dn else web.s10_pct(p->>'dominical_nocturno') end, web.s10_pct(p->>'salud'), web.s10_pct(p->>'pension'),
    left(trim(coalesce(p->>'nota', '')), 200), auth.uid())
  on conflict (desde) do update set
    smmlv = excluded.smmlv, aux_transporte = excluded.aux_transporte, jornada_semanal = excluded.jornada_semanal,
    nocturno_desde = excluded.nocturno_desde, nocturno_hasta = excluded.nocturno_hasta,
    recargo_nocturno = excluded.recargo_nocturno, extra_diurna = excluded.extra_diurna, extra_nocturna = excluded.extra_nocturna,
    dominical = excluded.dominical, dominical_nocturno = excluded.dominical_nocturno, salud = excluded.salud, pension = excluded.pension, nota = excluded.nota,
    creado_por = excluded.creado_por, creado_en = now()
  returning * into v;
  if v.jornada_semanal < 1 or v.jornada_semanal > 60 then raise exception 'JORNADA_NO_VALIDA'; end if;
  perform web.s10_anotar(case when v_antes is null then 'crear_valores' else 'editar_valores' end, v_desde::text, null, v_antes, to_jsonb(v));
  return v.desde;
exception when check_violation then raise exception 'VALOR_FUERA_DE_RANGO';
end $$;

revoke all on function web.s10_guardar_parametros(jsonb) from public, anon;
grant execute on function web.s10_guardar_parametros(jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Debe decir true en las dos filas
select 'columna' as que, exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 's10_parametros' and column_name = 'dominical_nocturno') as ok
union all
select 'función', pg_get_functiondef('web.s10_guardar_parametros(jsonb)'::regprocedure) like '%dominical_nocturno%';
