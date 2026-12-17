-- ============================================================
-- Servisol Group · EDS Servi 10, etapa 2: cuadro quincenal de turnos (esquema "web")
-- Ejecutar DESPUÉS de 34-servi10-personal.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Cada casilla del cuadro es un bombero en un día: un turno o una novedad
--     DES descanso · VAC vacaciones · INC incapacidad · NR no remunerado · PER permiso
--   Al poner un turno se guarda una copia de su horario: si después se cambia el turno,
--   las quincenas ya armadas no cambian sus horas.
--   Aseo: quién hace el aseo cada día.
-- ============================================================

create table if not exists web.s10_cuadro (
  bombero_id   uuid not null references web.s10_bomberos(id) on delete cascade,
  fecha        date not null,
  turno_id     uuid references web.s10_turnos(id) on delete restrict,
  novedad      text check (novedad in ('DES', 'VAC', 'INC', 'NR', 'PER')),
  tramos       jsonb,                       -- copia del horario del turno al momento de ponerlo
  horas        numeric(4,2) not null default 0,
  actualizado_por uuid,
  actualizado_en  timestamptz not null default now(),
  primary key (bombero_id, fecha),
  check ((turno_id is null) <> (novedad is null))
);
create index if not exists s10_cuadro_fecha on web.s10_cuadro (fecha);

create table if not exists web.s10_aseo (
  fecha      date primary key,
  bombero_id uuid not null references web.s10_bomberos(id) on delete cascade,
  actualizado_en timestamptz not null default now()
);

alter table web.s10_cuadro enable row level security;
alter table web.s10_aseo   enable row level security;
drop policy if exists s10_cuadro_leer on web.s10_cuadro;
create policy s10_cuadro_leer on web.s10_cuadro for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_aseo_leer on web.s10_aseo;
create policy s10_aseo_leer on web.s10_aseo for select to authenticated using (web.es_jefe('servi10'));
revoke all on web.s10_cuadro, web.s10_aseo from public, anon, authenticated;
grant select on web.s10_cuadro, web.s10_aseo to authenticated;

-- ---------- Guardar varias casillas de una vez ----------
-- p: [{bombero_id, fecha, valor}]  valor = id de un turno, 'DES' | 'VAC' | 'INC' | 'NR' | 'PER', o vacío para borrar
-- Devuelve cuántas casillas cambió. Si una falla, no se guarda ninguna.
create or replace function web.s10_guardar_cuadro(p jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  x jsonb; v_b uuid; v_f date; v_val text; t web.s10_turnos; n integer := 0;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 500 then raise exception 'DATOS_NO_VALIDOS'; end if;
  for x in select * from jsonb_array_elements(p) loop
    begin
      v_b := (x->>'bombero_id')::uuid; v_f := (x->>'fecha')::date;
    exception when others then raise exception 'DATOS_NO_VALIDOS'; end;
    if v_b is null or v_f is null then raise exception 'DATOS_NO_VALIDOS'; end if;
    if not exists (select 1 from web.s10_bomberos where id = v_b) then raise exception 'NO_EXISTE'; end if;
    v_val := upper(trim(coalesce(x->>'valor', '')));

    if v_val = '' then
      delete from web.s10_cuadro c where c.bombero_id = v_b and c.fecha = v_f;
    elsif v_val in ('DES', 'VAC', 'INC', 'NR', 'PER') then
      insert into web.s10_cuadro (bombero_id, fecha, turno_id, novedad, tramos, horas, actualizado_por)
      values (v_b, v_f, null, v_val, null, 0, auth.uid())
      on conflict (bombero_id, fecha) do update set turno_id = null, novedad = excluded.novedad, tramos = null, horas = 0,
        actualizado_por = excluded.actualizado_por, actualizado_en = now();
    else
      select * into t from web.s10_turnos where id = (x->>'valor')::uuid;
      if t.id is null then raise exception 'TURNO_NO_EXISTE'; end if;
      insert into web.s10_cuadro (bombero_id, fecha, turno_id, novedad, tramos, horas, actualizado_por)
      values (v_b, v_f, t.id, null, t.tramos, t.horas, auth.uid())
      on conflict (bombero_id, fecha) do update set turno_id = excluded.turno_id, novedad = null, tramos = excluded.tramos,
        horas = excluded.horas, actualizado_por = excluded.actualizado_por, actualizado_en = now();
    end if;
    n := n + 1;
  end loop;
  if n > 0 then perform web.s10_anotar('cuadro', null, null, null, jsonb_build_object('casillas', p)); end if;
  return n;
exception when invalid_text_representation then raise exception 'TURNO_NO_EXISTE';
end $$;

-- ---------- Aseo: quién lo hace un día (vacío = nadie) ----------
create or replace function web.s10_guardar_aseo(p_fecha date, p_bombero uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if p_fecha is null then raise exception 'DATOS_NO_VALIDOS'; end if;
  if p_bombero is null then
    delete from web.s10_aseo a where a.fecha = p_fecha;
  else
    insert into web.s10_aseo (fecha, bombero_id) values (p_fecha, p_bombero)
    on conflict (fecha) do update set bombero_id = excluded.bombero_id, actualizado_en = now();
  end if;
exception when foreign_key_violation then raise exception 'NO_EXISTE';
end $$;

-- Un turno que ya está en algún cuadro no se borra (se puede marcar "sin usar")
create or replace function web.s10_eliminar_turno(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  delete from web.s10_turnos t where t.id = p_id returning to_jsonb(t) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('eliminar_turno', p_id::text, null, v_antes, null);
exception when foreign_key_violation then raise exception 'TURNO_EN_USO';
end $$;

revoke all on function web.s10_guardar_cuadro(jsonb), web.s10_guardar_aseo(date, uuid) from public, anon;
grant execute on function web.s10_guardar_cuadro(jsonb), web.s10_guardar_aseo(date, uuid) to authenticated;

notify pgrst, 'reload schema';
