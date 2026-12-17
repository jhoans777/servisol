-- ============================================================
-- Servisol Group · EDS Servi 10, etapa 4: nómina quincenal de los bomberos (esquema "web")
-- Ejecutar DESPUÉS de 36-servi10-vacaciones.sql, en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   La liquidación se calcula en la app con el cuadro de la quincena y los valores vigentes.
--   Aquí se guardan:
--     · s10_nom_novedades: otros pagos y descuentos de una quincena (préstamo, faltante, anticipo, bono…)
--     · s10_nom_cierres:   la quincena cerrada, con la liquidación tal como quedó (ya no cambia)
--   Con la quincena cerrada no se pueden cambiar sus casillas del cuadro ni sus novedades.
--   Solo el administrador puede reabrirla, con motivo.
-- ============================================================

create table if not exists web.s10_nom_novedades (
  id          uuid primary key default gen_random_uuid(),
  anio        smallint not null check (anio between 2020 and 2100),
  mes         smallint not null check (mes between 1 and 12),
  quincena    smallint not null check (quincena in (1, 2)),
  bombero_id  uuid not null references web.s10_bomberos(id) on delete cascade,
  tipo        text not null check (tipo in ('pago', 'descuento')),
  concepto    text not null check (length(concepto) between 2 and 80),
  valor       bigint not null check (valor between 1 and 99999999),
  creado_por  uuid,
  creado_en   timestamptz not null default now()
);
create index if not exists s10_nom_novedades_q on web.s10_nom_novedades (anio, mes, quincena);

create table if not exists web.s10_nom_cierres (
  anio        smallint not null,
  mes         smallint not null,
  quincena    smallint not null,
  resultado   jsonb not null,           -- liquidación de cada bombero tal como se cerró
  parametros  jsonb,                    -- valores de nómina que se usaron
  total_neto  bigint not null default 0,
  cerrada_por uuid,
  cerrada_por_nombre text,
  cerrada_en  timestamptz not null default now(),
  primary key (anio, mes, quincena)
);

alter table web.s10_nom_novedades enable row level security;
alter table web.s10_nom_cierres   enable row level security;
drop policy if exists s10_nom_novedades_leer on web.s10_nom_novedades;
create policy s10_nom_novedades_leer on web.s10_nom_novedades for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_nom_cierres_leer on web.s10_nom_cierres;
create policy s10_nom_cierres_leer on web.s10_nom_cierres for select to authenticated using (web.es_jefe('servi10'));
revoke all on web.s10_nom_novedades, web.s10_nom_cierres from public, anon, authenticated;
grant select on web.s10_nom_novedades, web.s10_nom_cierres to authenticated;

-- ¿La quincena de esta fecha ya está cerrada?
create or replace function web.s10_q_cerrada(f date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.s10_nom_cierres c
    where c.anio = extract(year from f) and c.mes = extract(month from f) and c.quincena = case when extract(day from f) <= 15 then 1 else 2 end);
$$;
revoke all on function web.s10_q_cerrada(date) from public, anon, authenticated;

-- El cuadro: no se cambian casillas de una quincena cerrada
create or replace function web.s10_cuadro_bloqueo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and web.s10_q_cerrada(old.fecha) then raise exception 'QUINCENA_CERRADA'; end if;
  if tg_op in ('INSERT', 'UPDATE') and web.s10_q_cerrada(new.fecha) then raise exception 'QUINCENA_CERRADA'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists s10_cuadro_bloqueo on web.s10_cuadro;
create trigger s10_cuadro_bloqueo before insert or update or delete on web.s10_cuadro
  for each row execute function web.s10_cuadro_bloqueo();
-- Al borrar un bombero (ficha creada por error) sí se borra todo lo suyo: el borrado en cascada
-- pasa por el trigger, así que solo se puede borrar si no tiene casillas en quincenas cerradas.

-- ---------- Otros pagos y descuentos ----------
create or replace function web.s10_guardar_novedad_nomina(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v web.s10_nom_novedades; v_a smallint; v_m smallint; v_q smallint; v_tipo text := p->>'tipo';
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  begin v_a := (p->>'anio')::smallint; v_m := (p->>'mes')::smallint; v_q := (p->>'quincena')::smallint;
  exception when others then raise exception 'DATOS_NO_VALIDOS'; end;
  if exists (select 1 from web.s10_nom_cierres where anio = v_a and mes = v_m and quincena = v_q) then raise exception 'QUINCENA_CERRADA'; end if;
  if v_tipo not in ('pago', 'descuento') then raise exception 'DATOS_NO_VALIDOS'; end if;
  if length(trim(coalesce(p->>'concepto', ''))) < 2 then raise exception 'FALTA_CONCEPTO'; end if;
  insert into web.s10_nom_novedades (anio, mes, quincena, bombero_id, tipo, concepto, valor, creado_por)
  values (v_a, v_m, v_q, (p->>'bombero_id')::uuid, v_tipo, left(trim(p->>'concepto'), 80), web.s10_valor(p->>'valor'), auth.uid())
  returning * into v;
  perform web.s10_anotar('novedad_nomina', v.bombero_id::text, null, null, to_jsonb(v));
  return v.id;
exception
  when check_violation then raise exception 'VALOR_NO_VALIDO';
  when foreign_key_violation then raise exception 'NO_EXISTE';
end $$;

create or replace function web.s10_eliminar_novedad_nomina(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v web.s10_nom_novedades;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  select * into v from web.s10_nom_novedades where id = p_id;
  if v.id is null then raise exception 'NO_EXISTE'; end if;
  if exists (select 1 from web.s10_nom_cierres where anio = v.anio and mes = v.mes and quincena = v.quincena) then raise exception 'QUINCENA_CERRADA'; end if;
  delete from web.s10_nom_novedades where id = p_id;
  perform web.s10_anotar('eliminar_novedad_nomina', v.bombero_id::text, null, to_jsonb(v), null);
end $$;

-- ---------- Cerrar y reabrir ----------
create or replace function web.s10_cerrar_quincena(p_anio smallint, p_mes smallint, p_quincena smallint, p_resultado jsonb, p_parametros jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_total bigint;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if p_quincena not in (1, 2) or p_mes not between 1 and 12 then raise exception 'DATOS_NO_VALIDOS'; end if;
  if jsonb_typeof(p_resultado) <> 'array' or jsonb_array_length(p_resultado) = 0 then raise exception 'NADA_QUE_CERRAR'; end if;
  if exists (select 1 from web.s10_nom_cierres where anio = p_anio and mes = p_mes and quincena = p_quincena) then raise exception 'QUINCENA_CERRADA'; end if;
  select coalesce(sum((x->>'neto')::bigint), 0) into v_total from jsonb_array_elements(p_resultado) x;
  insert into web.s10_nom_cierres (anio, mes, quincena, resultado, parametros, total_neto, cerrada_por, cerrada_por_nombre)
  values (p_anio, p_mes, p_quincena, p_resultado, p_parametros, v_total, auth.uid(), (select nombre from web.perfiles where id = auth.uid()));
  perform web.s10_anotar('cerrar_quincena', format('%s-%s-Q%s', p_anio, p_mes, p_quincena), null, null, jsonb_build_object('total_neto', v_total));
end $$;

create or replace function web.s10_reabrir_quincena(p_anio smallint, p_mes smallint, p_quincena smallint, p_motivo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_admin() then raise exception 'SOLO_ADMIN'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  delete from web.s10_nom_cierres c where c.anio = p_anio and c.mes = p_mes and c.quincena = p_quincena returning to_jsonb(c) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('reabrir_quincena', format('%s-%s-Q%s', p_anio, p_mes, p_quincena), trim(p_motivo), v_antes, null);
end $$;

revoke all on function web.s10_guardar_novedad_nomina(jsonb), web.s10_eliminar_novedad_nomina(uuid),
  web.s10_cerrar_quincena(smallint, smallint, smallint, jsonb, jsonb), web.s10_reabrir_quincena(smallint, smallint, smallint, text) from public, anon;
grant execute on function web.s10_guardar_novedad_nomina(jsonb), web.s10_eliminar_novedad_nomina(uuid),
  web.s10_cerrar_quincena(smallint, smallint, smallint, jsonb, jsonb), web.s10_reabrir_quincena(smallint, smallint, smallint, text) to authenticated;

notify pgrst, 'reload schema';
