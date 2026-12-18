-- ============================================================
-- Servisol Group · Llenadero: correo de los clientes (instalar después del 44)
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra ni cambia despachos, valores, saldos, precios, capacidades ni históricos.
--
--   CRÉDITO → tabla nueva web.llen_clientes: un correo por empresa (sirve para todas sus placas).
--   CONTADO → columna nueva "correo" en web.llenadero_placas_contado: un correo por placa.
--
--   Todo el equipo del llenadero VE los correos (los necesita para enviar la remisión).
--   SOLO administrador y gerente del llenadero (web.es_jefe('llenadero')) los guardan o cambian.
-- ============================================================

do $$
begin
  if to_regclass('web.llenadero_placas_contado') is null then
    raise exception 'Falta instalar primero 44-llenadero-capacidad-tanques.sql';
  end if;
end $$;

-- ---------- Formato básico de UN correo ----------
create or replace function web.llen_correo_ok(p text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select length(p) <= 254 and p ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$';
$$;
revoke all on function web.llen_correo_ok(text) from public;
grant execute on function web.llen_correo_ok(text) to authenticated;

-- ============================================================
-- 1 · CRÉDITO: correo por empresa
-- ============================================================
create table if not exists web.llen_clientes (
  id              uuid primary key default gen_random_uuid(),
  nombre          text not null check (length(btrim(nombre)) between 2 and 90),
  -- La misma empresa escrita con otras mayúsculas o espacios dobles no se repite
  nombre_norm     text generated always as (lower(btrim(regexp_replace(nombre, '\s+', ' ', 'g')))) stored,
  correo          text not null,
  activo          boolean not null default true,
  actualizado_por uuid default auth.uid(),
  actualizado_en  timestamptz not null default now(),
  constraint llen_clientes_nombre_norm_key unique (nombre_norm),
  constraint llen_clientes_correo_check check (web.llen_correo_ok(correo)),
  -- "Particular" lo comparten muchas placas: no es una empresa
  constraint llen_clientes_no_particular check (lower(btrim(nombre)) <> 'particular')
);

create or replace function web.llen_clientes_antes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.nombre := btrim(regexp_replace(new.nombre, '\s+', ' ', 'g'));
  new.correo := btrim(new.correo);
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  return new;
end $$;

drop trigger if exists trg_llen_clientes_antes on web.llen_clientes;
create trigger trg_llen_clientes_antes
  before insert or update on web.llen_clientes
  for each row execute function web.llen_clientes_antes();

alter table web.llen_clientes enable row level security;

-- (select ...) hace que el permiso se calcule una vez por consulta y no una vez por fila
drop policy if exists llen_clientes_leer on web.llen_clientes;
create policy llen_clientes_leer on web.llen_clientes for select to authenticated
  using ((select web.llen_puede()));
drop policy if exists llen_clientes_crear on web.llen_clientes;
create policy llen_clientes_crear on web.llen_clientes for insert to authenticated
  with check ((select web.es_jefe('llenadero')));
drop policy if exists llen_clientes_cambiar on web.llen_clientes;
create policy llen_clientes_cambiar on web.llen_clientes for update to authenticated
  using ((select web.es_jefe('llenadero'))) with check ((select web.es_jefe('llenadero')));
drop policy if exists llen_clientes_borrar on web.llen_clientes;
create policy llen_clientes_borrar on web.llen_clientes for delete to authenticated
  using ((select web.es_jefe('llenadero')));

revoke all on web.llen_clientes from anon;
grant select, insert, update, delete on web.llen_clientes to authenticated;

-- ============================================================
-- 2 · CONTADO: correo por placa (opcional)
-- ============================================================
alter table web.llenadero_placas_contado add column if not exists correo text;
alter table web.llenadero_placas_contado drop constraint if exists llenadero_placas_contado_correo_check;
alter table web.llenadero_placas_contado add constraint llenadero_placas_contado_correo_check
  check (correo is null or web.llen_correo_ok(correo));

-- El operador sigue creando y editando placa, nota y capacidad; el correo guardado solo lo toca el jefe.
create or replace function web.llen_contado_correo()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  antes text := null;
begin
  new.correo := nullif(btrim(new.correo), '');
  if tg_op = 'UPDATE' then antes := old.correo; end if;
  -- auth.uid() nulo = arreglo hecho directamente en el SQL Editor
  if new.correo is distinct from antes and auth.uid() is not null and not web.es_jefe('llenadero') then
    raise exception 'SOLO_JEFE_CORREO' using errcode = '42501',
      hint = 'Solo el administrador o el gerente del llenadero guardan el correo de los clientes.';
  end if;
  return new;
end $$;

drop trigger if exists trg_llen_contado_correo on web.llenadero_placas_contado;
create trigger trg_llen_contado_correo
  before insert or update on web.llenadero_placas_contado
  for each row execute function web.llen_contado_correo();

-- Mismos permisos de la 44, escritos con (select ...)
alter policy llen_contado_leer on web.llenadero_placas_contado using ((select web.llen_puede()));
alter policy llen_contado_crear on web.llenadero_placas_contado with check ((select web.llen_puede()));
alter policy llen_contado_cambiar on web.llenadero_placas_contado
  using ((select web.llen_puede())) with check ((select web.llen_puede()));

-- Que la página vea la tabla y la columna nuevas de una vez
notify pgrst, 'reload schema';

-- ---------- Comprobar (solo lee) ----------
select
  (select count(*) from pg_policies where schemaname = 'web' and tablename = 'llen_clientes') as reglas_clientes_4,
  (select count(*) from pg_policies where schemaname = 'web' and tablename = 'llenadero_placas_contado') as reglas_contado_3,
  (select count(*) from information_schema.columns
    where table_schema = 'web' and table_name = 'llenadero_placas_contado' and column_name = 'correo') as correo_contado_1,
  (select relrowsecurity from pg_class where oid = 'web.llen_clientes'::regclass) as rls_activo_true,
  web.llen_correo_ok('pagos@empresa.com') and not web.llen_correo_ok('pagos@empresa') as formato_true;
