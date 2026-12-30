-- ============================================================
-- Servisol Group · 100 · Portal de Clientes, fase 1: perfiles, ingreso y permisos
-- Ejecutar DESPUÉS del 99, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
-- Antes: la fase 0 (supabase/portal-fase-0/LEEME.md).
--
--   * Los clientes NO van en web.perfiles: tienen sus propias tablas. Por eso ninguna función ni regla de la
--     zona de trabajo los deja pasar.
--   * Solo administración y los gerentes con el permiso «Portal» manejan perfiles, y cada gerente solo en los
--     módulos que él mismo maneja. El permiso «Portal» lo asigna únicamente el administrador (en Usuarios).
--   * Un cliente tiene uno o varios módulos (Entregas, Llenadero). Parqueadero ya está anotado, sin encender.
--   * El usuario para entrar es de cada persona, no de la empresa: caben el dueño y el contador.
--   * Lo que ve el cliente sale siempre de su sesión: ninguna función recibe de su celular qué empresa es.
--   * No se elimina: se suspende. Todo queda en web.portal_auditoria (nunca una contraseña).
-- ============================================================
do $$ begin
  if to_regprocedure('web.llen_viajes()') is null then raise exception 'Primero ejecute 99-agua-entregas-llenadero.sql'; end if;
  if to_regclass('web.rem_cuentas') is null then raise exception 'Primero ejecute 97-remisiones-clientes.sql'; end if;
  if to_regprocedure('web.llen_norm_empresa(text)') is null then raise exception 'Primero ejecute 55-llenadero-empresas-pagos.sql'; end if;
end $$;

-- ---------- 1. Tablas ----------
-- puesto: el que debe manejar un gerente para tocar ese módulo
create table if not exists web.portal_modulos (
  modulo text primary key,
  nombre text not null,
  puesto text not null,
  disponible boolean not null default false,
  orden int not null default 0
);
insert into web.portal_modulos (modulo, nombre, puesto, disponible, orden) values
  ('entregas', 'Entregas', 'remisiones', true, 1), ('llenadero', 'Llenadero', 'llenadero', true, 2), ('parqueadero', 'Parqueadero', 'parqueadero', false, 3)
on conflict (modulo) do nothing;

create table if not exists web.portal_clientes (
  id uuid primary key default gen_random_uuid(),
  razon_social text not null check (length(razon_social) between 2 and 120),
  nit text check (nit ~ '^\d{5,12}(-\d)?$'),                 -- vacío: pendiente (solo si no tiene Entregas)
  telefono text not null default '' check (length(telefono) <= 40),
  correo text not null default '' check (length(correo) <= 120),
  nota text not null default '' check (length(nota) <= 300), -- interna: nunca le llega al cliente
  activo boolean not null default true,
  suspendido_en timestamptz,
  suspendido_por text not null default '',
  suspendido_motivo text not null default '' check (length(suspendido_motivo) <= 200),
  creado_en timestamptz not null default now(),
  creado_por uuid,
  creado_por_nombre text not null default '',
  actualizado_en timestamptz not null default now()
);
-- El mismo NIT con o sin dígito de verificación no se repite
create unique index if not exists portal_clientes_nit on web.portal_clientes (split_part(nit, '-', 1)) where nit is not null;

-- Qué cliente es en cada módulo. Para sumar Parqueadero: su columna, su renglón en la regla de abajo y en portal_vincular
create table if not exists web.portal_vinculos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references web.portal_clientes(id),
  modulo text not null references web.portal_modulos(modulo),
  rem_cliente_id uuid references web.rem_clientes(id),
  llen_cliente_id uuid references web.llen_clientes(id),
  activo boolean not null default true,
  confirmado_en timestamptz not null default now(),
  confirmado_por uuid,
  confirmado_por_nombre text not null default '',
  constraint portal_vinculos_uno unique (cliente_id, modulo)
);
alter table web.portal_vinculos drop constraint if exists portal_vinculos_ficha;
alter table web.portal_vinculos add constraint portal_vinculos_ficha check (case modulo
  when 'entregas' then rem_cliente_id is not null and llen_cliente_id is null
  when 'llenadero' then llen_cliente_id is not null and rem_cliente_id is null
  else false end);
-- Una ficha de Entregas o del Llenadero la ve un solo cliente del portal
create unique index if not exists portal_vinculos_rem on web.portal_vinculos (rem_cliente_id) where activo and rem_cliente_id is not null;
create unique index if not exists portal_vinculos_llen on web.portal_vinculos (llen_cliente_id) where activo and llen_cliente_id is not null;

create table if not exists web.portal_usuarios (
  id uuid primary key references auth.users(id),
  cliente_id uuid not null references web.portal_clientes(id),
  usuario text not null check (usuario ~ '^[a-z0-9][a-z0-9._-]{3,39}$'), -- cédula, NIT o uno propio
  nombre text not null check (length(nombre) between 3 and 80),
  telefono text not null default '' check (length(telefono) <= 40),
  correo text not null default '' check (length(correo) <= 120),
  activo boolean not null default true,
  clave_temporal boolean not null default true,
  clave_vence timestamptz,
  clave_cambiada_en timestamptz,
  ultimo_ingreso timestamptz,
  creado_en timestamptz not null default now(),
  creado_por_nombre text not null default '',
  constraint portal_usuarios_usuario unique (usuario)
);
create index if not exists portal_usuarios_cliente on web.portal_usuarios (cliente_id);

create table if not exists web.portal_auditoria (
  id bigint generated always as identity primary key,
  en timestamptz not null default now(),
  quien uuid,
  quien_nombre text not null default '',
  cliente_id uuid,
  usuario_id uuid,
  accion text not null,
  detalle jsonb not null default '{}'
);
create index if not exists portal_auditoria_cliente on web.portal_auditoria (cliente_id, id desc);

-- Nadie las toca directo: ni el cliente, ni el gerente, ni el administrador. Todo pasa por las funciones.
alter table web.portal_modulos enable row level security;
alter table web.portal_clientes enable row level security;
alter table web.portal_vinculos enable row level security;
alter table web.portal_usuarios enable row level security;
alter table web.portal_auditoria enable row level security;
revoke all on web.portal_modulos, web.portal_clientes, web.portal_vinculos, web.portal_usuarios, web.portal_auditoria from public, anon, authenticated;

-- ---------- 2. Quién manda ----------
-- ¿Esa persona maneja perfiles del portal? Con módulo: ¿y además ese módulo?
create or replace function web.portal_manda(p_quien uuid, p_modulo text default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.perfiles p where p.id = p_quien and p.activo and (p.rol = 'admin' or (p.rol = 'gerente' and 'portal' = any (p.apps)
    and (p_modulo is null or exists (select 1 from web.portal_modulos m where m.modulo = p_modulo and m.puesto = any (p.apps))))));
$$;
-- Los datos de la empresa, sus usuarios, las claves y la suspensión abren o cierran TODOS sus módulos:
-- solo los toca quien los maneje todos
create or replace function web.portal_maneja_todo(p_quien uuid, p_cliente uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select web.portal_manda(p_quien) and not exists (select 1 from web.portal_vinculos v where v.cliente_id = p_cliente and v.activo and not web.portal_manda(p_quien, v.modulo));
$$;

create or replace function web.portal_anotar(p_quien uuid, p_cliente uuid, p_usuario uuid, p_accion text, p_detalle jsonb default '{}') returns void
language sql security definer set search_path = '' as $$
  insert into web.portal_auditoria (quien, quien_nombre, cliente_id, usuario_id, accion, detalle)
  values (p_quien, coalesce((select nombre from web.perfiles where id = p_quien), (select nombre from web.portal_usuarios where id = p_quien), ''), p_cliente, p_usuario, p_accion, coalesce(p_detalle, '{}'));
$$;

create or replace function web.portal_nit(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(coalesce(p, ''), '[\s.]', '', 'g');
begin
  if v = '' then return null; end if;
  if v !~ '^\d{5,12}(-\d)?$' then raise exception 'NIT_NO_VALIDO'; end if;
  return v;
end;
$$;

-- Deja al cliente conectado con su ficha en un módulo. p: {"ref": id} o {"nuevo": "nombre"}
create or replace function web.portal_vincular(p_quien uuid, p_cliente uuid, p_modulo text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_ref uuid := nullif(p ->> 'ref', '')::uuid; v_nombre text := btrim(regexp_replace(coalesce(p ->> 'nuevo', ''), '\s+', ' ', 'g')); v_antes web.portal_vinculos; v_creada boolean := false;
begin
  if not exists (select 1 from web.portal_modulos where modulo = p_modulo and disponible) then raise exception 'MODULO_NO_DISPONIBLE'; end if;
  if not web.portal_manda(p_quien, p_modulo) then raise exception 'MODULO_AJENO'; end if;
  if v_ref is null and v_nombre = '' then raise exception 'FALTA_FICHA'; end if;

  if p_modulo = 'entregas' then
    if v_ref is null then
      if length(v_nombre) not between 2 and 80 then raise exception 'FICHA_NOMBRE'; end if;
      select id into v_ref from web.rem_clientes where lower(nombre) = lower(v_nombre);
      if v_ref is null then insert into web.rem_clientes (nombre) values (v_nombre) returning id into v_ref; v_creada := true; end if;
    end if;
    if not exists (select 1 from web.rem_clientes where id = v_ref) then raise exception 'FICHA_NO_EXISTE'; end if;
    if exists (select 1 from web.portal_vinculos where rem_cliente_id = v_ref and activo and cliente_id <> p_cliente) then raise exception 'FICHA_OCUPADA'; end if;
  elsif p_modulo = 'llenadero' then
    if v_ref is null then
      -- "Particular" y "Entregas" no son empresas: los comparten muchos carros
      if length(v_nombre) not between 2 and 90 or web.llen_norm_empresa(v_nombre) in ('particular', 'entregas') then raise exception 'FICHA_NOMBRE'; end if;
      select id into v_ref from web.llen_clientes where nombre_norm = web.llen_norm_empresa(v_nombre);
      if v_ref is null then insert into web.llen_clientes (nombre) values (v_nombre) returning id into v_ref; v_creada := true; end if;
    end if;
    if not exists (select 1 from web.llen_clientes where id = v_ref) then raise exception 'FICHA_NO_EXISTE'; end if;
    if exists (select 1 from web.portal_vinculos where llen_cliente_id = v_ref and activo and cliente_id <> p_cliente) then raise exception 'FICHA_OCUPADA'; end if;
  else raise exception 'MODULO_NO_DISPONIBLE';
  end if;

  select * into v_antes from web.portal_vinculos where cliente_id = p_cliente and modulo = p_modulo for update;
  if v_antes.activo and coalesce(v_antes.rem_cliente_id, v_antes.llen_cliente_id) = v_ref then return; end if; -- ya estaba igual
  insert into web.portal_vinculos as x (cliente_id, modulo, rem_cliente_id, llen_cliente_id, confirmado_por, confirmado_por_nombre)
  values (p_cliente, p_modulo, case when p_modulo = 'entregas' then v_ref end, case when p_modulo = 'llenadero' then v_ref end, p_quien, (select nombre from web.perfiles where id = p_quien))
  on conflict (cliente_id, modulo) do update set rem_cliente_id = excluded.rem_cliente_id, llen_cliente_id = excluded.llen_cliente_id, activo = true,
    confirmado_en = now(), confirmado_por = excluded.confirmado_por, confirmado_por_nombre = excluded.confirmado_por_nombre;
  perform web.portal_anotar(p_quien, p_cliente, null, 'activar módulo', jsonb_build_object('modulo', p_modulo, 'ficha', v_ref, 'antes', coalesce(v_antes.rem_cliente_id, v_antes.llen_cliente_id), 'ficha_creada', v_creada));
end;
$$;

-- ---------- 3. Pantalla de Perfiles (administración y gerencia) ----------
create or replace function web.portal_lista() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_yo uuid := auth.uid();
begin
  if not web.portal_manda(v_yo) then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'modulos', (select jsonb_agg(jsonb_build_object('modulo', m.modulo, 'nombre', m.nombre, 'mio', web.portal_manda(v_yo, m.modulo)) order by m.orden) from web.portal_modulos m where m.disponible),
    'clientes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'razon_social', c.razon_social, 'nit', c.nit, 'activo', c.activo, 'creado_en', c.creado_en, 'creado_por', c.creado_por_nombre,
        'suspendido_en', c.suspendido_en, 'suspendido_por', c.suspendido_por, 'suspendido_motivo', c.suspendido_motivo, 'puede', t.puede,
        'modulos', (select coalesce(jsonb_agg(jsonb_build_object('modulo', v.modulo, 'activo', v.activo, 'confirmado_en', v.confirmado_en, 'confirmado_por', v.confirmado_por_nombre)
            || case when web.portal_manda(v_yo, v.modulo) then jsonb_build_object('ref', coalesce(v.rem_cliente_id, v.llen_cliente_id), 'ficha', coalesce(r.nombre, l.nombre)) else '{}' end order by m.orden), '[]')
          from web.portal_vinculos v join web.portal_modulos m on m.modulo = v.modulo left join web.rem_clientes r on r.id = v.rem_cliente_id left join web.llen_clientes l on l.id = v.llen_cliente_id where v.cliente_id = c.id),
        'n_usuarios', (select count(*) from web.portal_usuarios u where u.cliente_id = c.id))
      -- Contacto, nota y personas: solo a quien maneja todos los módulos de ese cliente
      || case when t.puede then jsonb_build_object('telefono', c.telefono, 'correo', c.correo, 'nota', c.nota,
        'usuarios', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'usuario', u.usuario, 'nombre', u.nombre, 'telefono', u.telefono, 'correo', u.correo, 'activo', u.activo,
            'temporal', u.clave_temporal, 'vence', u.clave_vence, 'ultimo_ingreso', u.ultimo_ingreso, 'creado_en', u.creado_en) order by u.creado_en), '[]') from web.portal_usuarios u where u.cliente_id = c.id)) else '{}' end
      order by lower(c.razon_social)), '[]')
      from web.portal_clientes c cross join lateral (select web.portal_maneja_todo(v_yo, c.id) puede) t));
end;
$$;

-- Fichas que ya existen en un módulo, para vincular sin crear repetidas
create or replace function web.portal_buscar(p_modulo text, p_texto text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_t text := web.llen_norm_empresa(p_texto);
begin
  if not web.portal_manda(auth.uid(), p_modulo) then raise exception 'SIN_PERMISO'; end if;
  if p_modulo = 'entregas' then
    return (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select r.id ref, r.nombre, coalesce(q.nit, '') nit, r.telefono, c.razon_social ocupada, c.id ocupada_id
      from web.rem_clientes r left join web.rem_cuentas q on q.cliente_id = r.id left join web.portal_vinculos v on v.rem_cliente_id = r.id and v.activo left join web.portal_clientes c on c.id = v.cliente_id
      where r.activo and (v_t = '' or position(v_t in lower(r.nombre)) > 0 or (v_t ~ '^\d{4,}$' and position(v_t in regexp_replace(coalesce(q.nit, ''), '\D', '', 'g')) > 0))
      order by position(v_t in lower(r.nombre)), lower(r.nombre) limit 20) x);
  elsif p_modulo = 'llenadero' then
    -- También las empresas que tienen placas o viajes a crédito y nadie les ha hecho ficha: van sin ref
    return (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select e.ref, e.nombre, '' nit, e.telefono, c.razon_social ocupada, c.id ocupada_id from (
        select l.id ref, l.nombre, coalesce(l.telefono, '') telefono, l.nombre_norm norm from web.llen_clientes l where l.activo
        union all select null, min(s.empresa), '', web.llen_norm_empresa(s.empresa) from (select p.empresa from web.llen_placas p where p.modo = 'credito'
            union all select d.empresa from web.llen_despachos d where d.modo = 'Crédito' and d.entrega_id is null) s
          where web.llen_norm_empresa(s.empresa) not in ('', 'particular', 'entregas') and length(btrim(s.empresa)) >= 2 and not exists (select 1 from web.llen_clientes l where l.nombre_norm = web.llen_norm_empresa(s.empresa)) group by web.llen_norm_empresa(s.empresa)) e
      left join web.portal_vinculos v on v.llen_cliente_id = e.ref and v.activo left join web.portal_clientes c on c.id = v.cliente_id
      where v_t = '' or position(v_t in e.norm) > 0 order by position(v_t in e.norm), e.norm limit 20) x);
  end if;
  raise exception 'MODULO_NO_DISPONIBLE';
end;
$$;

create or replace function web.portal_guardar_cliente(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_antes web.portal_clientes; v_yo uuid := auth.uid(); v_nit text := web.portal_nit(p ->> 'nit'); v_nombre text := btrim(regexp_replace(coalesce(p ->> 'razon_social', ''), '\s+', ' ', 'g'));
begin
  if not web.portal_manda(v_yo) then raise exception 'SIN_PERMISO'; end if;
  select * into v_antes from web.portal_clientes where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if not web.portal_maneja_todo(v_yo, p_id) then raise exception 'MODULO_AJENO'; end if;
  if length(v_nombre) not between 2 and 120 then raise exception 'FALTA_RAZON'; end if;
  if v_nit is null and exists (select 1 from web.portal_vinculos where cliente_id = p_id and activo and modulo = 'entregas') then raise exception 'NIT_FALTA'; end if;
  if exists (select 1 from web.portal_clientes where id <> p_id and split_part(nit, '-', 1) = split_part(v_nit, '-', 1)) then raise exception 'NIT_REPETIDO'; end if;
  update web.portal_clientes set razon_social = v_nombre, nit = v_nit, telefono = left(btrim(coalesce(p ->> 'telefono', '')), 40), correo = left(lower(btrim(coalesce(p ->> 'correo', ''))), 120),
    nota = left(btrim(coalesce(p ->> 'nota', '')), 300), actualizado_en = now() where id = p_id;
  perform web.portal_anotar(v_yo, p_id, null, 'editar datos', jsonb_build_object('antes', jsonb_build_object('razon_social', v_antes.razon_social, 'nit', v_antes.nit, 'telefono', v_antes.telefono, 'correo', v_antes.correo),
    'ahora', jsonb_build_object('razon_social', v_nombre, 'nit', v_nit, 'telefono', p ->> 'telefono', 'correo', p ->> 'correo')));
end;
$$;

-- Marcar o quitar la casilla de un módulo. No toca sus usuarios ni borra el vínculo anterior.
-- p: {"ref"|"nuevo"} al activar, y {"nit"} si estaba pendiente y se activa Entregas
create or replace function web.portal_guardar_modulo(p_cliente uuid, p_modulo text, p_activo boolean, p jsonb default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare c web.portal_clientes; v_yo uuid := auth.uid(); v_nit text;
begin
  if not web.portal_manda(v_yo) then raise exception 'SIN_PERMISO'; end if;
  if not web.portal_manda(v_yo, p_modulo) then raise exception 'MODULO_AJENO'; end if;
  select * into c from web.portal_clientes where id = p_cliente for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if coalesce(p_activo, false) then
    if p_modulo = 'entregas' and c.nit is null then
      v_nit := web.portal_nit(p ->> 'nit');
      if v_nit is null then raise exception 'NIT_FALTA'; end if;
      if exists (select 1 from web.portal_clientes where id <> p_cliente and split_part(nit, '-', 1) = split_part(v_nit, '-', 1)) then raise exception 'NIT_REPETIDO'; end if;
      update web.portal_clientes set nit = v_nit, actualizado_en = now() where id = p_cliente;
      perform web.portal_anotar(v_yo, p_cliente, null, 'poner NIT', jsonb_build_object('nit', v_nit));
    end if;
    perform web.portal_vincular(v_yo, p_cliente, p_modulo, coalesce(p, '{}'));
  else
    if not exists (select 1 from web.portal_vinculos where cliente_id = p_cliente and modulo = p_modulo and activo) then return; end if;
    if not exists (select 1 from web.portal_vinculos where cliente_id = p_cliente and modulo <> p_modulo and activo) then raise exception 'MODULO_MINIMO'; end if;
    update web.portal_vinculos set activo = false where cliente_id = p_cliente and modulo = p_modulo;
    perform web.portal_anotar(v_yo, p_cliente, null, 'quitar módulo', jsonb_build_object('modulo', p_modulo));
  end if;
end;
$$;

-- Nombre y contacto de una persona. El usuario con que entra no se cambia: se crea otro acceso y se suspende el viejo
create or replace function web.portal_guardar_usuario(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare u web.portal_usuarios; v_yo uuid := auth.uid(); v_nombre text := btrim(regexp_replace(coalesce(p ->> 'nombre', ''), '\s+', ' ', 'g'));
begin
  if not web.portal_manda(v_yo) then raise exception 'SIN_PERMISO'; end if;
  select * into u from web.portal_usuarios where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if not web.portal_maneja_todo(v_yo, u.cliente_id) then raise exception 'MODULO_AJENO'; end if;
  if length(v_nombre) not between 3 and 80 then raise exception 'FALTA_NOMBRE'; end if;
  update web.portal_usuarios set nombre = v_nombre, telefono = left(btrim(coalesce(p ->> 'telefono', '')), 40), correo = left(lower(btrim(coalesce(p ->> 'correo', ''))), 120) where id = p_id;
  perform web.portal_anotar(v_yo, u.cliente_id, p_id, 'editar persona', jsonb_build_object('antes', u.nombre, 'ahora', v_nombre));
end;
$$;

create or replace function web.portal_historial(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not web.portal_manda(auth.uid()) then raise exception 'SIN_PERMISO'; end if;
  if not web.portal_maneja_todo(auth.uid(), p_cliente) then raise exception 'MODULO_AJENO'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('en', a.en, 'quien', a.quien_nombre, 'accion', a.accion, 'modulo', a.detalle ->> 'modulo', 'motivo', a.detalle ->> 'motivo',
      'persona', (select u.nombre from web.portal_usuarios u where u.id = a.usuario_id)) order by a.id desc), '[]') from (select * from web.portal_auditoria where cliente_id = p_cliente order by id desc limit 40) a);
end;
$$;

-- ---------- 4. Para la Edge Function «portal» (service_role) ----------
-- Reciben quién pide (p_quien, sacado de su sesión) y vuelven a revisar el permiso aquí.
create or replace function web.portal_srv_permiso(p_quien uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select web.portal_manda(p_quien); $$;

create or replace function web.portal_srv_meter_usuario(p_quien uuid, p_uid uuid, p_cliente uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_nombre text := btrim(regexp_replace(coalesce(p ->> 'nombre', ''), '\s+', ' ', 'g'));
begin
  if exists (select 1 from web.perfiles where id = p_uid) then raise exception 'ES_EMPLEADO'; end if;
  if coalesce(p ->> 'usuario', '') !~ '^[a-z0-9][a-z0-9._-]{3,39}$' then raise exception 'USUARIO_NO_VALIDO'; end if;
  if length(v_nombre) not between 3 and 80 then raise exception 'FALTA_NOMBRE'; end if;
  if exists (select 1 from web.portal_usuarios where usuario = p ->> 'usuario') then raise exception 'USUARIO_REPETIDO'; end if;
  insert into web.portal_usuarios (id, cliente_id, usuario, nombre, telefono, correo, clave_vence, creado_por_nombre)
  values (p_uid, p_cliente, p ->> 'usuario', v_nombre, left(btrim(coalesce(p ->> 'telefono', '')), 40), left(lower(btrim(coalesce(p ->> 'correo', ''))), 120), now() + interval '72 hours', (select nombre from web.perfiles where id = p_quien));
  perform web.portal_anotar(p_quien, p_cliente, p_uid, 'crear acceso', jsonb_build_object('usuario', p ->> 'usuario'));
end;
$$;

-- Cliente nuevo completo: empresa, módulos y su primera persona. Todo o nada.
create or replace function web.portal_srv_crear(p_quien uuid, p_uid uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_nit text := web.portal_nit(p ->> 'nit'); v_nombre text := btrim(regexp_replace(coalesce(p ->> 'razon_social', ''), '\s+', ' ', 'g')); m record;
begin
  if not web.portal_manda(p_quien) then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) not between 2 and 120 then raise exception 'FALTA_RAZON'; end if;
  if jsonb_typeof(p -> 'modulos') is distinct from 'object' or p -> 'modulos' = '{}'::jsonb then raise exception 'MODULO_MINIMO'; end if;
  if v_nit is null and p -> 'modulos' ? 'entregas' then raise exception 'NIT_FALTA'; end if;
  if exists (select 1 from web.portal_clientes where split_part(nit, '-', 1) = split_part(v_nit, '-', 1)) then raise exception 'NIT_REPETIDO'; end if;
  insert into web.portal_clientes (razon_social, nit, telefono, correo, nota, creado_por, creado_por_nombre)
  values (v_nombre, v_nit, left(btrim(coalesce(p ->> 'telefono', '')), 40), left(lower(btrim(coalesce(p ->> 'correo', ''))), 120), left(btrim(coalesce(p ->> 'nota', '')), 300), p_quien, (select nombre from web.perfiles where id = p_quien))
  returning id into v_id;
  perform web.portal_anotar(p_quien, v_id, null, 'crear cliente', jsonb_build_object('razon_social', v_nombre, 'nit', v_nit));
  for m in select key, value from jsonb_each(p -> 'modulos') loop perform web.portal_vincular(p_quien, v_id, m.key, m.value); end loop;
  perform web.portal_srv_meter_usuario(p_quien, p_uid, v_id, coalesce(p -> 'persona', '{}'));
  return v_id;
end;
$$;

create or replace function web.portal_srv_crear_usuario(p_quien uuid, p_uid uuid, p_cliente uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare c web.portal_clientes;
begin
  if not web.portal_manda(p_quien) then raise exception 'SIN_PERMISO'; end if;
  select * into c from web.portal_clientes where id = p_cliente for update; -- no se cruza con una suspensión
  if not found then raise exception 'NO_EXISTE'; end if;
  if not web.portal_maneja_todo(p_quien, p_cliente) then raise exception 'MODULO_AJENO'; end if;
  if not c.activo then raise exception 'CLIENTE_SUSPENDIDO'; end if;
  perform web.portal_srv_meter_usuario(p_quien, p_uid, p_cliente, p);
end;
$$;

-- Deja la cuenta pidiendo contraseña nueva. La temporal la inventa y la pone la Edge Function; aquí no llega
create or replace function web.portal_srv_restablecer(p_quien uuid, p_usuario uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u web.portal_usuarios;
begin
  if not web.portal_manda(p_quien) then raise exception 'SIN_PERMISO'; end if;
  select * into u from web.portal_usuarios where id = p_usuario for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if not web.portal_maneja_todo(p_quien, u.cliente_id) then raise exception 'MODULO_AJENO'; end if;
  if not u.activo or not (select activo from web.portal_clientes where id = u.cliente_id) then raise exception 'CLIENTE_SUSPENDIDO'; end if;
  update web.portal_usuarios set clave_temporal = true, clave_vence = now() + interval '72 hours' where id = p_usuario returning * into u;
  perform web.portal_anotar(p_quien, u.cliente_id, p_usuario, 'restablecer contraseña');
  return jsonb_build_object('usuario', u.usuario, 'nombre', u.nombre, 'vence', u.clave_vence);
end;
$$;

-- Suspender o reactivar a la empresa (p_usuario null) o a una persona. Devuelve las cuentas que hay que
-- bloquear o desbloquear en Auth. Con p_solo_ver no cambia nada: así, al reactivar, primero se abre Auth.
create or replace function web.portal_srv_estado(p_quien uuid, p_cliente uuid, p_usuario uuid, p_activo boolean, p_motivo text, p_solo_ver boolean default false) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare c web.portal_clientes; u web.portal_usuarios; v_cliente uuid := p_cliente; v_motivo text := left(btrim(coalesce(p_motivo, '')), 200);
begin
  if not web.portal_manda(p_quien) then raise exception 'SIN_PERMISO'; end if;
  if p_usuario is not null then select cliente_id into v_cliente from web.portal_usuarios where id = p_usuario; end if;
  select * into c from web.portal_clientes where id = v_cliente for update;
  if not found or p_activo is null then raise exception 'NO_EXISTE'; end if;
  if not web.portal_maneja_todo(p_quien, c.id) then raise exception 'MODULO_AJENO'; end if;
  if p_usuario is not null then
    select * into u from web.portal_usuarios where id = p_usuario for update;
    if not p_solo_ver and u.activo is distinct from p_activo then
      update web.portal_usuarios set activo = p_activo where id = p_usuario;
      perform web.portal_anotar(p_quien, c.id, p_usuario, case when p_activo then 'reactivar persona' else 'suspender persona' end, jsonb_build_object('motivo', v_motivo));
    end if;
    -- Si la empresa sigue suspendida, reactivar a la persona no le abre la puerta
    return case when p_activo and not c.activo then array[]::uuid[] else array[p_usuario] end;
  end if;
  if not p_solo_ver and c.activo is distinct from p_activo then
    update web.portal_clientes set activo = p_activo, suspendido_en = case when not p_activo then now() end, suspendido_motivo = case when p_activo then '' else v_motivo end,
      suspendido_por = case when p_activo then '' else (select nombre from web.perfiles where id = p_quien) end, actualizado_en = now() where id = c.id;
    perform web.portal_anotar(p_quien, c.id, null, case when p_activo then 'reactivar cliente' else 'suspender cliente' end, jsonb_build_object('motivo', v_motivo));
  end if;
  -- Al reactivar la empresa, la persona suspendida aparte sigue suspendida
  return array(select id from web.portal_usuarios where cliente_id = c.id and (activo or not p_activo));
end;
$$;

-- Cierra las sesiones abiertas de esas cuentas del portal (nunca las de un empleado)
create or replace function web.portal_srv_cortar(p_uids uuid[]) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.sessions s where s.user_id = any (p_uids) and exists (select 1 from web.portal_usuarios u where u.id = s.user_id);
  return true;
exception when insufficient_privilege or undefined_table then return false; -- igual quedan sin datos: cada función revisa el estado
end;
$$;

-- Estado de la propia cuenta para cambiar la contraseña; con p_listo queda cambiada
create or replace function web.portal_srv_mi_clave(p_uid uuid, p_listo boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u web.portal_usuarios; c web.portal_clientes;
begin
  select * into u from web.portal_usuarios where id = p_uid for update;
  if not found then raise exception 'NO_ES_CLIENTE'; end if;
  select * into c from web.portal_clientes where id = u.cliente_id;
  if not u.activo or not c.activo then raise exception 'PORTAL_SUSPENDIDO'; end if;
  if u.clave_temporal and u.clave_vence < now() then raise exception 'CLAVE_VENCIDA'; end if;
  if p_listo then
    update web.portal_usuarios set clave_temporal = false, clave_vence = null, clave_cambiada_en = now() where id = p_uid;
    perform web.portal_anotar(p_uid, u.cliente_id, p_uid, 'cambiar su contraseña');
  end if;
  return jsonb_build_object('usuario', u.usuario, 'temporal', u.clave_temporal, 'nit', regexp_replace(coalesce(c.nit, ''), '\D', '', 'g'));
end;
$$;

-- ---------- 5. Para el cliente ----------
-- Su cuenta, sacada de la sesión. Sin esto ninguna función portal_* le entrega nada.
create or replace function web.portal_yo() returns web.portal_usuarios
language plpgsql stable security definer set search_path = '' as $$
declare u web.portal_usuarios;
begin
  select * into u from web.portal_usuarios where id = auth.uid();
  if not found then raise exception 'NO_ES_CLIENTE'; end if;
  if not u.activo or not exists (select 1 from web.portal_clientes where id = u.cliente_id and activo) then raise exception 'PORTAL_SUSPENDIDO'; end if;
  if u.clave_temporal and u.clave_vence < now() then raise exception 'CLAVE_VENCIDA'; end if;
  if u.clave_temporal then raise exception 'CAMBIE_CLAVE'; end if;
  return u;
end;
$$;

-- El módulo tiene que estar activo y vinculado para SU empresa. Toda función de un módulo (fase 2 en adelante) empieza aquí.
create or replace function web.portal_mi_vinculo(p_modulo text) returns web.portal_vinculos
language plpgsql stable security definer set search_path = '' as $$
declare u web.portal_usuarios := web.portal_yo(); v web.portal_vinculos;
begin
  select x.* into v from web.portal_vinculos x join web.portal_modulos m on m.modulo = x.modulo and m.disponible where x.cliente_id = u.cliente_id and x.modulo = p_modulo and x.activo;
  if not found then raise exception 'MODULO_NO_ACTIVO'; end if;
  return v;
end;
$$;

create or replace function web.portal_inicio() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u web.portal_usuarios;
begin
  begin u := web.portal_yo();
  exception when raise_exception then
    if sqlerrm = 'CAMBIE_CLAVE' then return jsonb_build_object('debe_cambiar', true); end if; -- ni el nombre de la empresa todavía
    raise;
  end;
  update web.portal_usuarios set ultimo_ingreso = now() where id = u.id and (ultimo_ingreso is null or ultimo_ingreso < now() - interval '10 minutes');
  return (select jsonb_build_object('debe_cambiar', false, 'nombre', u.nombre, 'usuario', u.usuario, 'empresa', c.razon_social, 'nit', c.nit,
      'modulos', (select coalesce(jsonb_agg(jsonb_build_object('modulo', m.modulo, 'nombre', m.nombre) order by m.orden), '[]') from web.portal_vinculos v join web.portal_modulos m on m.modulo = v.modulo and m.disponible where v.cliente_id = c.id and v.activo))
    from web.portal_clientes c where c.id = u.cliente_id);
end;
$$;

-- Con qué nombre está registrado en ese módulo
create or replace function web.portal_modulo(p_modulo text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v web.portal_vinculos := web.portal_mi_vinculo(p_modulo);
begin
  return jsonb_build_object('modulo', v.modulo, 'registrado_como', coalesce((select nombre from web.rem_clientes where id = v.rem_cliente_id), (select nombre from web.llen_clientes where id = v.llen_cliente_id)), 'desde', v.confirmado_en);
end;
$$;

-- ---------- 6. Quién puede llamar cada función ----------
revoke all on function web.portal_manda(uuid, text), web.portal_maneja_todo(uuid, uuid), web.portal_anotar(uuid, uuid, uuid, text, jsonb), web.portal_nit(text), web.portal_vincular(uuid, uuid, text, jsonb),
  web.portal_yo(), web.portal_mi_vinculo(text) from public, anon, authenticated;
revoke all on function web.portal_srv_permiso(uuid), web.portal_srv_meter_usuario(uuid, uuid, uuid, jsonb), web.portal_srv_crear(uuid, uuid, jsonb), web.portal_srv_crear_usuario(uuid, uuid, uuid, jsonb), web.portal_srv_restablecer(uuid, uuid),
  web.portal_srv_estado(uuid, uuid, uuid, boolean, text, boolean), web.portal_srv_cortar(uuid[]), web.portal_srv_mi_clave(uuid, boolean) from public, anon, authenticated;
grant execute on function web.portal_srv_permiso(uuid), web.portal_srv_crear(uuid, uuid, jsonb), web.portal_srv_crear_usuario(uuid, uuid, uuid, jsonb), web.portal_srv_restablecer(uuid, uuid),
  web.portal_srv_estado(uuid, uuid, uuid, boolean, text, boolean), web.portal_srv_cortar(uuid[]), web.portal_srv_mi_clave(uuid, boolean) to service_role;
revoke all on function web.portal_lista(), web.portal_buscar(text, text), web.portal_guardar_cliente(uuid, jsonb), web.portal_guardar_modulo(uuid, text, boolean, jsonb), web.portal_guardar_usuario(uuid, jsonb), web.portal_historial(uuid),
  web.portal_inicio(), web.portal_modulo(text) from public, anon, authenticated;
grant execute on function web.portal_lista(), web.portal_buscar(text, text), web.portal_guardar_cliente(uuid, jsonb), web.portal_guardar_modulo(uuid, text, boolean, jsonb), web.portal_guardar_usuario(uuid, jsonb), web.portal_historial(uuid),
  web.portal_inicio(), web.portal_modulo(text) to authenticated;
grant usage on schema web to service_role;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no llama nada del portal' as que, not exists (select 1 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'portal\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'con sesión solo se llaman las 8 previstas', (select count(*) = 8 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'portal\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE'))
union all select 'nadie lee las tablas directo', not exists (select 1 from pg_class c where c.relnamespace = 'web'::regnamespace and c.relkind = 'r' and c.relname like 'portal\_%' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') or has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')))
union all select 'Entregas y Llenadero encendidos, Parqueadero todavía no', (select array_agg(modulo order by orden) = array['entregas', 'llenadero'] from web.portal_modulos where disponible)
union all select 'las cuentas no se borran con la empresa', (select count(*) = 1 from pg_constraint where conrelid = 'web.portal_usuarios'::regclass and confrelid = 'auth.users'::regclass and confdeltype = 'a');
