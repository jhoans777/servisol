-- ============================================================
-- Servisol Group · Llenadero de agua (tablas en el esquema "web")
-- Ejecutar en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez sin dañar nada.
--
-- Quién entra:
--   - Administradores activos: ven y gestionan todo.
--   - Empleados activos con la app "llenadero" asignada (Usuarios → apps):
--     registran despachos y gastos del turno abierto, agregan placas y
--     ven solo los turnos que ellos abrieron o cerraron.
--   - Un turno cerrado ya no se puede modificar (ni sus despachos ni sus gastos).
-- ============================================================

-- ---------- ¿Puede usar el llenadero? ----------
create or replace function web.llen_puede()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from web.perfiles p
    where p.id = auth.uid() and p.activo
      and (p.rol = 'admin' or 'llenadero' = any (p.apps))
  );
$$;
revoke all on function web.llen_puede() from public;
grant execute on function web.llen_puede() to authenticated;

-- ---------- Tablas ----------
create table if not exists web.llen_placas (
  placa           text primary key check (placa ~ '^[A-Z0-9]{1,4}(-[A-Z0-9]{1,4})?$'),
  empresa         text not null default 'Particular' check (length(empresa) <= 80),
  color           text not null default '' check (length(color) <= 30),
  vol             int  check (vol is null or vol between 0 and 100),   -- m³ que lleva normalmente
  modo            text not null default 'contado' check (modo in ('credito', 'contado')),
  sugerido        int  check (sugerido is null or sugerido >= 0),       -- valor sugerido por viaje
  tarifa_m3       numeric not null default 7000 check (tarifa_m3 >= 0), -- precio por m³ de este cliente
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid default auth.uid()
);
alter table web.llen_placas add column if not exists tarifa_m3 numeric not null default 7000 check (tarifa_m3 >= 0);

create table if not exists web.llen_turnos (
  id           text primary key check (length(id) between 1 and 60),
  fecha        date not null,
  ini          bigint check (ini is null or ini >= 0),     -- lectura del medidor al abrir
  fin          bigint check (fin is null or fin >= 0),     -- lectura REAL al cerrar
  operador     text,
  abierto_en   timestamptz not null default now(),
  abierto_por  uuid default auth.uid(),
  cerrado_en   timestamptz,
  cerrado_por  uuid,
  resumen      jsonb                                       -- foto del cierre (totales)
);
-- Solo puede haber UN turno abierto a la vez
create unique index if not exists llen_un_turno_abierto on web.llen_turnos ((true)) where cerrado_en is null;

create table if not exists web.llen_despachos (
  id             text primary key check (length(id) between 1 and 60),
  turno_id       text not null references web.llen_turnos(id),
  creado_en      timestamptz not null default now(),
  fecha          date not null,
  placa          text not null check (length(placa) between 1 and 12),
  empresa        text not null default 'Particular' check (length(empresa) <= 80),
  conductor      text not null default '' check (length(conductor) <= 80),
  vale           text not null default '' check (length(vale) <= 120),
  autorizada     boolean not null default false,
  ini            bigint not null check (ini >= 0),
  fin            bigint not null check (fin >= 0),
  m3             int not null check (m3 > 0),
  modo           text not null check (modo in ('Crédito', 'Contado')),
  medio          text check (medio is null or medio in ('Efectivo', 'Transferencia')),
  valor          bigint not null default 0 check (valor >= 0),
  operador       text not null default 'Sin registrar',
  creado_por     uuid default auth.uid(),
  editado_por    text,
  actualizado_en timestamptz not null default now()
);
create index if not exists llen_despachos_turno on web.llen_despachos (turno_id);
create index if not exists llen_despachos_fecha on web.llen_despachos (fecha);

create table if not exists web.llen_gastos (
  id         text primary key check (length(id) between 1 and 60),
  turno_id   text not null references web.llen_turnos(id),
  creado_en  timestamptz not null default now(),
  fecha      date not null,
  concepto   text not null default 'Gasto' check (length(concepto) <= 120),
  valor      bigint not null check (valor > 0),
  operador   text not null default 'Sin registrar',
  creado_por uuid default auth.uid()
);
create index if not exists llen_gastos_turno on web.llen_gastos (turno_id);

-- Tarifas y nombres recordados por placa
create table if not exists web.llen_config (
  clave          text primary key,
  valor          jsonb not null,
  actualizado_en timestamptz not null default now()
);
insert into web.llen_config (clave, valor) values
  ('tarifas', '{"umbralM3":4,"tarifaMenor":10000,"tarifaMayor":8000}'::jsonb),
  ('nombres', '{}'::jsonb)
on conflict (clave) do nothing;

-- ---------- Ayudas para las reglas ----------
create or replace function web.llen_turno_abierto(t text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.llen_turnos where id = t and cerrado_en is null);
$$;
create or replace function web.llen_turno_visible(t text)
returns boolean language sql stable security definer set search_path = '' as $$
  select web.es_admin() or exists (
    select 1 from web.llen_turnos
    where id = t and (cerrado_en is null or abierto_por = auth.uid() or cerrado_por = auth.uid())
  );
$$;
revoke all on function web.llen_turno_abierto(text), web.llen_turno_visible(text) from public;
grant execute on function web.llen_turno_abierto(text), web.llen_turno_visible(text) to authenticated;

-- ---------- Seguridad por filas (RLS) ----------
alter table web.llen_placas    enable row level security;
alter table web.llen_turnos    enable row level security;
alter table web.llen_despachos enable row level security;
alter table web.llen_gastos    enable row level security;
alter table web.llen_config    enable row level security;

-- Placas: todo el equipo las ve, agrega y corrige; solo el admin las borra.
drop policy if exists llen_placas_leer on web.llen_placas;
create policy llen_placas_leer on web.llen_placas for select to authenticated using (web.llen_puede());
drop policy if exists llen_placas_crear on web.llen_placas;
create policy llen_placas_crear on web.llen_placas for insert to authenticated with check (web.llen_puede());
drop policy if exists llen_placas_cambiar on web.llen_placas;
create policy llen_placas_cambiar on web.llen_placas for update to authenticated
  using (web.llen_puede()) with check (web.llen_puede());
drop policy if exists llen_placas_borrar on web.llen_placas;
create policy llen_placas_borrar on web.llen_placas for delete to authenticated using (web.es_admin());

-- Turnos: el abierto lo ve todo el equipo; los cerrados, quien los abrió o cerró, y el admin.
drop policy if exists llen_turnos_leer on web.llen_turnos;
create policy llen_turnos_leer on web.llen_turnos for select to authenticated
  using (web.llen_puede() and (cerrado_en is null or abierto_por = auth.uid() or cerrado_por = auth.uid() or web.es_admin()));
drop policy if exists llen_turnos_abrir on web.llen_turnos;
create policy llen_turnos_abrir on web.llen_turnos for insert to authenticated
  with check (web.llen_puede() and cerrado_en is null and abierto_por = auth.uid());
drop policy if exists llen_turnos_cambiar on web.llen_turnos;
create policy llen_turnos_cambiar on web.llen_turnos for update to authenticated
  using (web.llen_puede() and cerrado_en is null)
  with check (web.llen_puede() and cerrado_en is null);
-- (Cerrar un turno se hace solo con la función web.llen_cerrar_turno, más abajo.)

-- Despachos y gastos: se ven si su turno se ve; se crean, cambian o borran solo en el turno abierto.
drop policy if exists llen_despachos_leer on web.llen_despachos;
create policy llen_despachos_leer on web.llen_despachos for select to authenticated
  using (web.llen_puede() and web.llen_turno_visible(turno_id));
drop policy if exists llen_despachos_crear on web.llen_despachos;
create policy llen_despachos_crear on web.llen_despachos for insert to authenticated
  with check (web.llen_puede() and web.llen_turno_abierto(turno_id) and creado_por = auth.uid());
drop policy if exists llen_despachos_cambiar on web.llen_despachos;
create policy llen_despachos_cambiar on web.llen_despachos for update to authenticated
  using (web.llen_puede() and web.llen_turno_abierto(turno_id))
  with check (web.llen_puede() and web.llen_turno_abierto(turno_id));
drop policy if exists llen_despachos_borrar on web.llen_despachos;
create policy llen_despachos_borrar on web.llen_despachos for delete to authenticated
  using (web.llen_puede() and web.llen_turno_abierto(turno_id));

drop policy if exists llen_gastos_leer on web.llen_gastos;
create policy llen_gastos_leer on web.llen_gastos for select to authenticated
  using (web.llen_puede() and web.llen_turno_visible(turno_id));
drop policy if exists llen_gastos_crear on web.llen_gastos;
create policy llen_gastos_crear on web.llen_gastos for insert to authenticated
  with check (web.llen_puede() and web.llen_turno_abierto(turno_id) and creado_por = auth.uid());
drop policy if exists llen_gastos_borrar on web.llen_gastos;
create policy llen_gastos_borrar on web.llen_gastos for delete to authenticated
  using (web.llen_puede() and web.llen_turno_abierto(turno_id));

-- Configuración: el equipo la lee; las tarifas solo las cambia el admin.
-- Los nombres por placa los actualiza cualquiera del equipo (los recuerda al despachar).
drop policy if exists llen_config_leer on web.llen_config;
create policy llen_config_leer on web.llen_config for select to authenticated using (web.llen_puede());
drop policy if exists llen_config_admin on web.llen_config;
create policy llen_config_admin on web.llen_config for all to authenticated
  using (web.es_admin()) with check (web.es_admin());
drop policy if exists llen_config_nombres on web.llen_config;
create policy llen_config_nombres on web.llen_config for update to authenticated
  using (web.llen_puede() and clave = 'nombres') with check (web.llen_puede() and clave = 'nombres');

grant select, insert, update, delete on
  web.llen_placas, web.llen_turnos, web.llen_despachos, web.llen_gastos, web.llen_config
  to authenticated;

-- ---------- Cerrar el turno y abrir el siguiente (en un solo paso) ----------
-- Guarda la lectura REAL, la foto del cierre y abre el turno nuevo con esa lectura.
create or replace function web.llen_cerrar_turno(p_turno text, p_fin bigint, p_resumen jsonb, p_nuevo text, p_operador text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  t web.llen_turnos;
  hay boolean;
begin
  if not web.llen_puede() then raise exception 'Sin permiso para el llenadero'; end if;
  select * into t from web.llen_turnos where id = p_turno for update;
  if not found or t.cerrado_en is not null then raise exception 'El turno ya fue cerrado'; end if;
  select exists (select 1 from web.llen_despachos where turno_id = p_turno) into hay;
  if (hay or t.ini is not null) and p_fin is null then raise exception 'Falta la lectura final REAL del medidor'; end if;
  if p_fin is not null and t.ini is not null and p_fin < t.ini then raise exception 'La lectura final no puede ser menor que la inicial'; end if;
  if p_nuevo is null or length(p_nuevo) not between 1 and 60 then raise exception 'Identificador de turno no válido'; end if;

  update web.llen_turnos
     set fin = p_fin, cerrado_en = now(), cerrado_por = auth.uid(), resumen = p_resumen
   where id = p_turno;

  insert into web.llen_turnos (id, fecha, ini, operador, abierto_por)
  values (p_nuevo, (now() at time zone 'America/Bogota')::date,
          coalesce(p_fin, (select max(fin) from web.llen_despachos where turno_id = p_turno), t.ini),
          left(p_operador, 80), auth.uid());
  return p_nuevo;
end;
$$;
revoke all on function web.llen_cerrar_turno(text, bigint, jsonb, text, text) from public;
grant execute on function web.llen_cerrar_turno(text, bigint, jsonb, text, text) to authenticated;
