-- ============================================================
-- Servisol Group · Página web (esquema "web")
-- Ejecutar UNA vez en Supabase > SQL Editor > New query > Run.
-- No toca las tablas del llenadero (public.agua_servicom).
-- ============================================================

create schema if not exists web;

-- ---------- Perfiles: quién es admin o empleado ----------
-- Cada perfil apunta a una cuenta de Supabase Auth.
--   Administradores: entran con su CORREO real (pueden recuperar la clave con un código).
--   Empleados: entran con su CÉDULA; la página la convierte en <cedula>@personal.servisol.com.
create table if not exists web.perfiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  cedula     text unique check (cedula ~ '^[0-9]{5,12}$'),
  correo     text unique,
  nombre     text not null,
  rol        text not null default 'empleado' check (rol in ('admin', 'empleado')),
  apps       text[] not null default '{}',   -- ej. {llenadero, parqueadero}
  activo     boolean not null default true,
  creado_en  timestamptz not null default now(),
  constraint perfiles_identidad check (cedula is not null or correo is not null)
);
-- Por si ya se ejecutó la primera versión de este archivo
alter table web.perfiles alter column cedula drop not null;
alter table web.perfiles add column if not exists correo text unique;

-- ---------- Catálogo de servicios ----------
create table if not exists web.servicios (
  id             text primary key,
  orden          int not null default 100,
  nombre         text not null,
  foto           text,                       -- nombre base en img/fotos o URL de Storage
  descripcion    text not null default '',
  etiquetas      text[] not null default '{}',
  precio_valor   text,
  precio_unidad  text,
  mostrar_precio boolean not null default false,
  visible        boolean not null default true,
  actualizado_en timestamptz not null default now()
);

-- ---------- Ajustes: empresa, WhatsApp, correos, textos ----------
create table if not exists web.ajustes (
  clave          text primary key,
  valor          jsonb not null,
  actualizado_en timestamptz not null default now()
);

-- ---------- ¿El usuario actual es administrador activo? ----------
create or replace function web.es_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from web.perfiles p
    where p.id = auth.uid() and p.rol = 'admin' and p.activo
  );
$$;
revoke all on function web.es_admin() from public;
grant execute on function web.es_admin() to anon, authenticated;

-- ---------- Seguridad por filas (RLS) ----------
alter table web.perfiles  enable row level security;
alter table web.servicios enable row level security;
alter table web.ajustes   enable row level security;

-- Perfiles: cada quien ve el suyo; el admin ve y gestiona todos.
drop policy if exists perfiles_leer on web.perfiles;
create policy perfiles_leer on web.perfiles for select to authenticated
  using (id = auth.uid() or web.es_admin());
drop policy if exists perfiles_admin on web.perfiles;
create policy perfiles_admin on web.perfiles for all to authenticated
  using (web.es_admin()) with check (web.es_admin());

-- Servicios: el público ve los visibles; el admin ve y edita todos.
drop policy if exists servicios_publico on web.servicios;
create policy servicios_publico on web.servicios for select to anon, authenticated
  using (visible or web.es_admin());
drop policy if exists servicios_admin on web.servicios;
create policy servicios_admin on web.servicios for all to authenticated
  using (web.es_admin()) with check (web.es_admin());

-- Ajustes: lectura pública (son los datos de contacto de la página); solo el admin edita.
drop policy if exists ajustes_publico on web.ajustes;
create policy ajustes_publico on web.ajustes for select to anon, authenticated using (true);
drop policy if exists ajustes_admin on web.ajustes;
create policy ajustes_admin on web.ajustes for all to authenticated
  using (web.es_admin()) with check (web.es_admin());

-- Permisos de acceso a las tablas (RLS decide qué filas).
grant usage on schema web to anon, authenticated;
grant select on web.servicios, web.ajustes to anon, authenticated;
grant select on web.perfiles to authenticated;
grant insert, update, delete on web.servicios, web.ajustes, web.perfiles to authenticated;

-- ---------- Contenido inicial (el mismo que tiene la página hoy) ----------
insert into web.servicios (id, orden, nombre, foto, descripcion, etiquetas, precio_valor, precio_unidad, mostrar_precio, visible) values
  ('combustibles', 10, 'Distribución de combustibles', 'carrotanques-refineria',
   'Suministramos diésel, gasolina y combustibles industriales a empresas, estaciones de servicio y flotas, con entregas programadas o suministro continuo según su operación.',
   array['Entregas programadas', 'Suministro continuo', 'Transporte certificado']::text[], null, null, false, true),
  ('transporte', 20, 'Transporte de líquidos y carga seca', 'cama-plana-llantas',
   'Carrotanques cisterna de 10, 22 y 35 m³, carrocería de estaca y cama baja de 2, 3 y 4 ejes para carga extralarga y extradimensionada.',
   array['Cisternas 10–35 m³', 'Cama baja 2–4 ejes', 'Tractocamión y doble troque', 'Cabezote de enganche']::text[], null, null, false, true),
  ('residuos', 30, 'Gestión de residuos', 'canecas',
   'Recolectamos, transportamos y entregamos a disposición final residuos industriales y especiales, con plantas y rellenos autorizados.',
   array['Aguas residuales y ARD', 'Agua de producción', 'Salmueras', 'Lodos y cortes base agua', 'Residuos peligrosos']::text[], null, null, false, true),
  ('banos', 40, 'Baños portátiles', 'banos-portatiles',
   'Baños portátiles para obras, campamentos y eventos.',
   array['Obras', 'Campamentos', 'Eventos']::text[], null, null, false, true),
  ('maquinaria', 50, 'Maquinaria pesada', 'excavadora',
   'Equipos para obra y movimiento de tierra, como excavadoras.',
   array['Excavadoras', 'Movimiento de tierra']::text[], null, null, false, true),
  ('tanques', 60, 'Tanques de almacenamiento', 'tanque-frac',
   'Tanques metálicos para almacenar líquidos en campo o en planta.',
   array['Almacenamiento temporal', 'En campo o planta']::text[], null, null, false, true),
  ('llenadero', 70, 'Llenadero de agua', null,
   'Punto de cargue de agua para carrotanques.',
   array['Cargue de carrotanques']::text[], null, null, false, true),
  ('parqueadero', 80, 'Parqueadero', null,
   'Parqueadero para vehículos de carga y tractocamiones.',
   array['Vehículos de carga', 'Tractocamiones']::text[], null, null, false, true),
  ('estacion', 90, 'Estación de gasolina', null,
   'Estación de servicio con diésel y gasolina.',
   array['Diésel', 'Gasolina']::text[], null, null, false, true)
on conflict (id) do nothing;

insert into web.ajustes (clave, valor) values
  ('empresa',  '{"nombre":"Servisol Group","razonSocial":"Servicom Industriales S.A.S.","ciudad":"Cartagena de Indias","nit":""}'::jsonb),
  ('whatsapp', '[{"id":"gerencia","area":"Gerencia","numero":"573105017944","visible":"310 501 79 44","mensaje":"Hola, quiero comunicarme con gerencia.","icono":"edificio"},{"id":"servicios","area":"Servicios y cotizaciones","numero":"573105036080","visible":"310 503 60 80","mensaje":"Hola, quiero cotizar un servicio con Servisol.","icono":"camion"},{"id":"facturacion","area":"Facturación","numero":"573105016930","visible":"310 501 69 30","mensaje":"Hola, tengo una consulta de facturación.","icono":"factura"}]'::jsonb),
  ('correos',  '[{"id":"gerencia","area":"Gerencia","correo":"gerencia@servicomindustriales.com","clave":"97428081-4f89-43f2-923e-06b72eb1da68"},{"id":"servicios","area":"Servicios y cotizaciones","correo":"servicios@servicomindustriales.com","clave":"PENDIENTE"},{"id":"facturacion","area":"Facturación","correo":"facturacion@servicomindustriales.com","clave":"PENDIENTE"}]'::jsonb)
on conflict (clave) do nothing;
