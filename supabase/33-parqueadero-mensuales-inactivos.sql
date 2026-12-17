-- ============================================================
-- Servisol Group · Parqueadero: mensuales inactivos (no siguen el próximo mes).
-- Ejecutar DESPUÉS de 27. Se puede repetir sin borrar nada.
--
--   * "Dejar inactivo" saca la placa de los mensuales (desde su próxima entrada paga
--     como diario) pero guarda su ficha completa, quién la dejó inactiva, cuándo y por qué.
--   * No se puede dejar inactiva una placa que debe: primero tiene que pagar.
--   * Los pagos (parq_mensualidades) y sus fotos no se tocan: siguen en su tabla.
--   * "Reactivar" la devuelve a mensuales con todos sus datos y una nueva fecha de pago.
--   * Solo gerente o administrador.
-- ============================================================

create table if not exists web.parq_mensuales_inactivos (
  placa               text primary key,
  datos               jsonb not null,          -- la ficha tal como estaba en parq_mensuales
  retirado_en         timestamptz not null default now(),
  retirado_por        uuid,
  retirado_por_nombre text not null default '',
  motivo              text not null default ''
);
alter table web.parq_mensuales_inactivos enable row level security;
drop policy if exists parq_mensuales_inactivos_leer on web.parq_mensuales_inactivos;
create policy parq_mensuales_inactivos_leer on web.parq_mensuales_inactivos for select to authenticated using (web.parq_puede());
revoke all on web.parq_mensuales_inactivos from public, anon, authenticated;
grant select on web.parq_mensuales_inactivos to authenticated;

-- Si la placa vuelve a mensuales (por reactivar o porque la agregan otra vez), deja de estar inactiva
create or replace function web.parq_mensual_sale_de_inactivos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from web.parq_mensuales_inactivos where placa = new.placa;
  return new;
end;
$$;
revoke all on function web.parq_mensual_sale_de_inactivos() from public, anon, authenticated;
drop trigger if exists parq_mensuales_sale_de_inactivos on web.parq_mensuales;
create trigger parq_mensuales_sale_de_inactivos after insert on web.parq_mensuales
  for each row execute function web.parq_mensual_sale_de_inactivos();

-- ---------- Dejar inactivo (no sigue) ----------
create or replace function web.parq_retirar_mensual(p_placa text, p_motivo text)
returns web.parq_mensuales_inactivos
language plpgsql security definer set search_path = '' as $$
declare
  m web.parq_mensuales; r web.parq_mensuales_inactivos;
  v text := left(trim(coalesce(p_motivo, '')), 200);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into m from web.parq_mensuales where placa = web.parq_placa(p_placa) for update;
  if not found then raise exception 'YA_NO_ES_MENSUAL'; end if;
  if m.vence is not null and m.vence < v_hoy then raise exception 'DEBE_MENSUALIDAD'; end if;
  insert into web.parq_mensuales_inactivos (placa, datos, retirado_por, retirado_por_nombre, motivo)
  values (m.placa, to_jsonb(m), auth.uid(), web.parq_yo(), v)
  on conflict (placa) do update set datos = excluded.datos, retirado_en = now(), retirado_por = excluded.retirado_por,
    retirado_por_nombre = excluded.retirado_por_nombre, motivo = excluded.motivo
  returning * into r;
  delete from web.parq_mensuales where placa = m.placa;
  perform web.parq_anotar('dejar inactivo mensual', m.placa, v, to_jsonb(m), to_jsonb(r));
  return r;
end;
$$;

-- ---------- Reactivar (vuelve a ser mensual con sus datos) ----------
create or replace function web.parq_reactivar_mensual(p_placa text, p_vence date)
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare r web.parq_mensuales_inactivos; m web.parq_mensuales;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_vence is null then raise exception 'FALTA_FECHA_PAGO'; end if;
  select * into r from web.parq_mensuales_inactivos where placa = web.parq_placa(p_placa) for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if exists (select 1 from web.parq_mensuales where placa = r.placa) then raise exception 'YA_ES_MENSUAL'; end if;
  insert into web.parq_mensuales
  select (jsonb_populate_record(null::web.parq_mensuales, r.datos || jsonb_build_object(
    'vence', p_vence, 'dia_pago', extract(day from p_vence)::int, 'plazo', null,
    'actualizado_en', now(), 'actualizado_por', auth.uid()))).*
  returning * into m;
  perform web.parq_anotar('reactivar mensual', m.placa, null, to_jsonb(r), to_jsonb(m));
  return m;
end;
$$;

-- Borrar un mensual ya no se usa: se deja inactivo para no perder su registro
revoke all on function web.parq_quitar_mensual(text) from public, anon, authenticated;

revoke all on function web.parq_retirar_mensual(text, text), web.parq_reactivar_mensual(text, date) from public, anon, authenticated;
grant execute on function web.parq_retirar_mensual(text, text), web.parq_reactivar_mensual(text, date) to authenticated;

notify pgrst, 'reload schema';
