-- ============================================================
-- Servisol Group · EDS Servi 10, etapa 3: vacaciones de los bomberos (esquema "web")
-- Ejecutar DESPUÉS de 35-servi10-cuadro.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Días ganados: 15 días hábiles por año trabajado (se calcula en la app con la fecha de ingreso,
--   año de 360 días, sin contar los días no remunerados).
--   Días tomados: las casillas VAC del cuadro que caen en día hábil (lunes a sábado, sin festivos).
--   Ajustes: para vacaciones que se tomaron antes de usar la app, o correcciones. Suman o restan
--   días al saldo y quedan con su motivo.
-- ============================================================

create table if not exists web.s10_vac_ajustes (
  id          uuid primary key default gen_random_uuid(),
  bombero_id  uuid not null references web.s10_bomberos(id) on delete cascade,
  dias        numeric(5,2) not null check (dias <> 0 and dias between -200 and 200),  -- + suma al saldo, − resta
  motivo      text not null check (length(motivo) between 3 and 200),
  creado_por  uuid,
  creado_por_nombre text,
  creado_en   timestamptz not null default now()
);
create index if not exists s10_vac_ajustes_bombero on web.s10_vac_ajustes (bombero_id, creado_en desc);

alter table web.s10_vac_ajustes enable row level security;
drop policy if exists s10_vac_ajustes_leer on web.s10_vac_ajustes;
create policy s10_vac_ajustes_leer on web.s10_vac_ajustes for select to authenticated using (web.es_jefe('servi10'));
revoke all on web.s10_vac_ajustes from public, anon, authenticated;
grant select on web.s10_vac_ajustes to authenticated;

create or replace function web.s10_ajustar_vacaciones(p_bombero uuid, p_dias text, p_motivo text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v web.s10_vac_ajustes; v_dias numeric; v_motivo text := trim(coalesce(p_motivo, ''));
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  begin v_dias := replace(trim(coalesce(p_dias, '')), ',', '.')::numeric; exception when others then raise exception 'DIAS_NO_VALIDOS'; end;
  if v_dias is null or v_dias = 0 or abs(v_dias) > 200 then raise exception 'DIAS_NO_VALIDOS'; end if;
  insert into web.s10_vac_ajustes (bombero_id, dias, motivo, creado_por, creado_por_nombre)
  values (p_bombero, round(v_dias, 2), left(v_motivo, 200), auth.uid(), (select nombre from web.perfiles where id = auth.uid()))
  returning * into v;
  perform web.s10_anotar('ajuste_vacaciones', p_bombero::text, v_motivo, null, to_jsonb(v));
  return v.id;
exception when foreign_key_violation then raise exception 'NO_EXISTE';
end $$;

create or replace function web.s10_eliminar_ajuste_vacaciones(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  delete from web.s10_vac_ajustes a where a.id = p_id returning to_jsonb(a) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('eliminar_ajuste_vacaciones', v_antes->>'bombero_id', null, v_antes, null);
end $$;

revoke all on function web.s10_ajustar_vacaciones(uuid, text, text), web.s10_eliminar_ajuste_vacaciones(uuid) from public, anon;
grant execute on function web.s10_ajustar_vacaciones(uuid, text, text), web.s10_eliminar_ajuste_vacaciones(uuid) to authenticated;

notify pgrst, 'reload schema';
