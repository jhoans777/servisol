-- ============================================================
-- Servisol Group · Llenadero: capacidad del tanque por placa (instalar después del 43)
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra ni cambia despachos, saldos, precios, cupos ni históricos.
--
--   Tanque siempre cilíndrico, con 3 medidas en centímetros (alto, ancho y largo):
--     volumen m³ = π/4 × (alto/100) × (ancho/100) × (largo/100)
--   El volumen calculado lo pone SIEMPRE el servidor (no se confía en el celular).
--   "Recomendado" es el valor que decide el jefe u operador (puede ser menor que el calculado).
--
--   CRÉDITO  → columnas nuevas en web.llen_placas (la tabla que ya tiene una fila por placa).
--              Todo el equipo del llenadero las ve; SOLO administrador y gerente del llenadero
--              (web.es_jefe('llenadero')) registran o cambian medidas y recomendado.
--   CONTADO  → tabla nueva web.llenadero_placas_contado, separada de crédito.
--              Todo el equipo del llenadero ve, crea y edita; solo el jefe desactiva o reactiva.
--              No se borra nunca (sin regla de borrado).
-- ============================================================

-- ---------- Volumen de un tanque cilíndrico (cm → m³) ----------
create or replace function web.llen_volumen_cilindro(p_alto numeric, p_ancho numeric, p_largo numeric)
returns numeric
language sql immutable
set search_path = ''
as $$
  select case when p_alto > 0 and p_ancho > 0 and p_largo > 0
    then round((pi()::numeric / 4) * (p_alto / 100) * (p_ancho / 100) * (p_largo / 100), 4) end;
$$;
revoke all on function web.llen_volumen_cilindro(numeric, numeric, numeric) from public;
grant execute on function web.llen_volumen_cilindro(numeric, numeric, numeric) to authenticated;

-- ============================================================
-- 1 · CRÉDITO: columnas en web.llen_placas
-- ============================================================
alter table web.llen_placas
  add column if not exists alto_cm                   numeric(7,2),
  add column if not exists ancho_cm                  numeric(7,2),
  add column if not exists largo_cm                  numeric(7,2),
  add column if not exists capacidad_calculada_m3    numeric(10,4),
  add column if not exists capacidad_recomendada_m3  numeric(8,2),
  add column if not exists capacidad_actualizada_en  timestamptz,
  add column if not exists capacidad_actualizada_por uuid;

alter table web.llen_placas drop constraint if exists llen_placas_capacidad_check;
alter table web.llen_placas add constraint llen_placas_capacidad_check check (
      (alto_cm  is null or alto_cm  > 0)
  and (ancho_cm is null or ancho_cm > 0)
  and (largo_cm is null or largo_cm > 0)
  and (capacidad_calculada_m3   is null or capacidad_calculada_m3   > 0)
  and (capacidad_recomendada_m3 is null or capacidad_recomendada_m3 > 0)
  -- Las tres medidas van juntas, y sin medidas no hay recomendado
  and ((alto_cm is null) = (ancho_cm is null) and (ancho_cm is null) = (largo_cm is null))
  and (capacidad_recomendada_m3 is null or alto_cm is not null)
);

-- Protege la capacidad: el resto de la placa lo sigue editando todo el equipo como antes.
create or replace function web.llen_placas_capacidad()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  cambio boolean;
begin
  if tg_op = 'INSERT' then
    cambio := new.alto_cm is not null or new.ancho_cm is not null or new.largo_cm is not null
           or new.capacidad_recomendada_m3 is not null;
  else
    cambio := new.alto_cm is distinct from old.alto_cm
           or new.ancho_cm is distinct from old.ancho_cm
           or new.largo_cm is distinct from old.largo_cm
           or new.capacidad_recomendada_m3 is distinct from old.capacidad_recomendada_m3;
  end if;

  if not cambio then
    -- Los campos que calcula el servidor no se tocan desde la página
    if tg_op = 'UPDATE' then
      new.capacidad_calculada_m3    := old.capacidad_calculada_m3;
      new.capacidad_actualizada_en  := old.capacidad_actualizada_en;
      new.capacidad_actualizada_por := old.capacidad_actualizada_por;
    else
      new.capacidad_calculada_m3 := null; new.capacidad_actualizada_en := null; new.capacidad_actualizada_por := null;
    end if;
    return new;
  end if;

  -- auth.uid() nulo = arreglo hecho directamente en el SQL Editor
  if auth.uid() is not null and not web.es_jefe('llenadero') then
    raise exception 'SOLO_JEFE_CAPACIDAD' using errcode = '42501',
      hint = 'Solo el administrador o el gerente del llenadero registran la capacidad de las placas a crédito.';
  end if;
  if new.modo <> 'credito' and new.alto_cm is not null then
    raise exception 'CAPACIDAD_SOLO_CREDITO' using errcode = '23514',
      hint = 'Las placas de contado guardan su capacidad en web.llenadero_placas_contado.';
  end if;

  new.capacidad_calculada_m3 := web.llen_volumen_cilindro(new.alto_cm, new.ancho_cm, new.largo_cm);
  if new.alto_cm is not null and new.capacidad_recomendada_m3 is null then
    new.capacidad_recomendada_m3 := round(new.capacidad_calculada_m3, 2);
  end if;
  new.capacidad_actualizada_en  := now();
  new.capacidad_actualizada_por := auth.uid();
  return new;
end $$;

drop trigger if exists trg_llen_placas_capacidad on web.llen_placas;
create trigger trg_llen_placas_capacidad
  before insert or update on web.llen_placas
  for each row execute function web.llen_placas_capacidad();

-- ============================================================
-- 2 · CONTADO: tabla propia
-- ============================================================
create table if not exists web.llenadero_placas_contado (
  id                        uuid primary key default gen_random_uuid(),
  placa_normalizada         text not null unique check (placa_normalizada ~ '^[A-Z0-9]{5,7}$'),
  placa_display             text not null check (length(placa_display) between 5 and 12),
  nota_corta                text check (nota_corta is null or length(nota_corta) <= 60),
  alto_cm                   numeric(7,2) not null check (alto_cm  > 0),
  ancho_cm                  numeric(7,2) not null check (ancho_cm > 0),
  largo_cm                  numeric(7,2) not null check (largo_cm > 0),
  capacidad_calculada_m3    numeric(10,4) not null check (capacidad_calculada_m3   > 0),
  capacidad_recomendada_m3  numeric(8,2)  not null check (capacidad_recomendada_m3 > 0),
  activo                    boolean not null default true,
  creado_por                uuid default auth.uid(),
  actualizado_por           uuid default auth.uid(),
  creado_en                 timestamptz not null default now(),
  actualizado_en            timestamptz not null default now()
);

create or replace function web.llen_contado_antes()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  jefe boolean := auth.uid() is null or web.es_jefe('llenadero');
begin
  new.placa_normalizada := upper(regexp_replace(coalesce(new.placa_normalizada, ''), '[^A-Za-z0-9]', '', 'g'));
  new.nota_corta := nullif(btrim(new.nota_corta), '');

  if tg_op = 'INSERT' or new.placa_normalizada is distinct from old.placa_normalizada then
    -- Crédito y contado nunca se mezclan
    if exists (select 1 from web.llen_placas p
               where p.modo = 'credito'
                 and upper(regexp_replace(p.placa, '[^A-Za-z0-9]', '', 'g')) = new.placa_normalizada) then
      raise exception 'PLACA_DE_CREDITO' using errcode = '23514',
        hint = 'Esa placa es de crédito: su capacidad se registra en Placas → Crédito.';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if not new.activo and not jefe then
      raise exception 'SOLO_JEFE_DESACTIVAR' using errcode = '42501';
    end if;
    new.creado_en := now();
    new.creado_por := coalesce(auth.uid(), new.creado_por);
  else
    new.id := old.id;
    new.creado_en := old.creado_en;
    new.creado_por := old.creado_por;
    if new.activo is distinct from old.activo and not jefe then
      raise exception 'SOLO_JEFE_DESACTIVAR' using errcode = '42501',
        hint = 'Solo el administrador o el gerente del llenadero desactivan o reactivan placas de contado.';
    end if;
    if not old.activo and not new.activo and not jefe then
      raise exception 'PLACA_INACTIVA' using errcode = '42501';
    end if;
  end if;

  new.capacidad_calculada_m3 := web.llen_volumen_cilindro(new.alto_cm, new.ancho_cm, new.largo_cm);
  if new.capacidad_recomendada_m3 is null then
    new.capacidad_recomendada_m3 := round(new.capacidad_calculada_m3, 2);
  end if;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  return new;
end $$;

drop trigger if exists trg_llen_contado_antes on web.llenadero_placas_contado;
create trigger trg_llen_contado_antes
  before insert or update on web.llenadero_placas_contado
  for each row execute function web.llen_contado_antes();

alter table web.llenadero_placas_contado enable row level security;

drop policy if exists llen_contado_leer on web.llenadero_placas_contado;
create policy llen_contado_leer on web.llenadero_placas_contado for select to authenticated
  using (web.llen_puede());
drop policy if exists llen_contado_crear on web.llenadero_placas_contado;
create policy llen_contado_crear on web.llenadero_placas_contado for insert to authenticated
  with check (web.llen_puede());
drop policy if exists llen_contado_cambiar on web.llenadero_placas_contado;
create policy llen_contado_cambiar on web.llenadero_placas_contado for update to authenticated
  using (web.llen_puede()) with check (web.llen_puede());
-- Sin regla de borrado: no se borra, se desactiva (activo = false).

grant select, insert, update on web.llenadero_placas_contado to authenticated;
revoke delete on web.llenadero_placas_contado from authenticated;

-- ---------- Comprobar ----------
select
  (select count(*) from information_schema.columns
    where table_schema = 'web' and table_name = 'llen_placas'
      and column_name in ('alto_cm', 'ancho_cm', 'largo_cm', 'capacidad_calculada_m3', 'capacidad_recomendada_m3',
                          'capacidad_actualizada_en', 'capacidad_actualizada_por')) as columnas_credito_7,
  (select count(*) from pg_policies where schemaname = 'web' and tablename = 'llenadero_placas_contado') as reglas_contado_3,
  web.llen_volumen_cilindro(200, 200, 600) as prueba_redondo_18_8496;
