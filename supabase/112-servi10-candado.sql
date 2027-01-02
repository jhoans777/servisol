-- ============================================================
-- Servisol Group · EDS Servi 10: candado del horario (esquema "web")
-- Ejecutar DESPUÉS de 111-servi10-capturas.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Con el candado puesto en una quincena, nadie cambia sus casillas del cuadro (tampoco desde
--   Personal o desde otro equipo) hasta que se desbloquee. Lo ponen y lo quitan el administrador
--   y los gerentes de Servi 10; queda anotado quién.
-- ============================================================
begin;
create table if not exists web.s10_candados (
  anio       smallint not null check (anio between 2020 and 2100),
  mes        smallint not null check (mes between 1 and 12),
  quincena   smallint not null check (quincena in (1, 2)),
  puesto_por uuid,
  puesto_por_nombre text,
  puesto_en  timestamptz not null default now(),
  primary key (anio, mes, quincena)
);
alter table web.s10_candados enable row level security;
drop policy if exists s10_candados_leer on web.s10_candados;
create policy s10_candados_leer on web.s10_candados for select to authenticated using (web.es_jefe('servi10'));
revoke all on web.s10_candados from public, anon, authenticated;
grant select on web.s10_candados to authenticated;

-- Va en su propio trigger: volver a correr el 37 o el 110 no lo quita
create or replace function web.s10_cuadro_candado() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f date;
begin
  foreach f in array case tg_op when 'INSERT' then array[new.fecha] when 'DELETE' then array[old.fecha] else array[old.fecha, new.fecha] end loop
    if exists (select 1 from web.s10_candados c where c.anio = extract(year from f) and c.mes = extract(month from f)
        and c.quincena = case when extract(day from f) <= 15 then 1 else 2 end) then
      raise exception 'HORARIO_BLOQUEADO';
    end if;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists s10_cuadro_candado on web.s10_cuadro;
create trigger s10_cuadro_candado before insert or update or delete on web.s10_cuadro
  for each row execute function web.s10_cuadro_candado();

-- p_poner: true bloquea, false desbloquea
create or replace function web.s10_candado(p_anio smallint, p_mes smallint, p_quincena smallint, p_poner boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if p_poner is null or p_anio is null or p_mes is null or p_quincena is null
    or p_anio not between 2020 and 2100 or p_mes not between 1 and 12 or p_quincena not in (1, 2) then raise exception 'DATOS_NO_VALIDOS'; end if;
  if p_poner then
    insert into web.s10_candados (anio, mes, quincena, puesto_por, puesto_por_nombre)
    values (p_anio, p_mes, p_quincena, auth.uid(), (select nombre from web.perfiles where id = auth.uid())) on conflict do nothing;
  else
    delete from web.s10_candados where anio = p_anio and mes = p_mes and quincena = p_quincena;
  end if;
  get diagnostics n = row_count;
  if n > 0 then
    perform web.s10_anotar(case when p_poner then 'bloquear_horario' else 'desbloquear_horario' end, p_anio || '-' || p_mes || '-' || p_quincena, null, null, null);
  end if;
end $$;
revoke all on function web.s10_cuadro_candado(), web.s10_candado(smallint, smallint, smallint, boolean) from public, anon, authenticated;
grant execute on function web.s10_candado(smallint, smallint, smallint, boolean) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Las 3 filas deben decir true
select 'tabla protegida' as que, (select relrowsecurity from pg_catalog.pg_class where oid = 'web.s10_candados'::regclass)
  and not has_table_privilege('anon', 'web.s10_candados', 'select') and not has_table_privilege('authenticated', 'web.s10_candados', 'insert') as ok
union all select 'el cuadro respeta el candado', exists (select 1 from pg_catalog.pg_trigger where tgname = 's10_cuadro_candado' and tgrelid = 'web.s10_cuadro'::regclass and tgenabled = 'O')
union all select 'anónimo no lo mueve', not has_function_privilege('anon', 'web.s10_candado(smallint, smallint, smallint, boolean)', 'execute');
