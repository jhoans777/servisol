-- ============================================================
-- Servisol Group · Llenadero: deuda y pagos de las empresas a crédito (instalar después del 54)
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra ni cambia despachos, valores, precios ni turnos.
--
--   * La deuda de una empresa es la suma de sus despachos a crédito que no están en un pago.
--   * Un pago cubre despachos completos: todos los pendientes, o los de algunas placas.
--     El valor lo suma el servidor; la página nunca lo manda.
--   * Un pago no se borra: se anula con motivo y sus despachos vuelven a quedar pendientes.
--   * Todo esto es SOLO de administradores y gerentes del llenadero (web.es_jefe('llenadero')).
-- ============================================================

do $$
begin
  if to_regclass('web.llen_clientes') is null then
    raise exception 'Falta instalar primero 45-llenadero-clientes-correo.sql';
  end if;
end $$;

-- ---------- La misma empresa o placa, aunque la escriban distinto ----------
-- Igual que nombre_norm de web.llen_clientes: "CONCRETEC " y "Concretec" son la misma
create or replace function web.llen_norm_empresa(p text)
returns text
language sql immutable
set search_path = ''
as $$ select lower(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))); $$;

create or replace function web.llen_norm_placa(p text)
returns text
language sql immutable
set search_path = ''
as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')); $$;

-- El operador también las necesita: el índice de abajo usa la primera cada vez que se guarda un despacho
revoke all on function web.llen_norm_empresa(text), web.llen_norm_placa(text) from public, anon;
grant execute on function web.llen_norm_empresa(text), web.llen_norm_placa(text) to authenticated;

-- ---------- Pagos ----------
create table if not exists web.llen_pagos_credito (
  id               bigint generated always as identity primary key,
  numero           bigint generated always as identity,            -- número del comprobante de pago
  empresa_norm     text not null check (length(empresa_norm) between 1 and 90),
  empresa          text not null check (length(btrim(empresa)) between 1 and 90),
  tipo             text not null check (tipo in ('todo', 'placas')),
  placas           text[] not null check (cardinality(placas) > 0),
  valor_total      numeric not null check (valor_total > 0),
  fecha_pago       date not null,
  metodo           text not null check (length(btrim(metodo)) between 2 and 40),
  referencia       text check (length(referencia) <= 80),
  nota             text check (length(nota) <= 200),
  detalle          jsonb not null default '[]'::jsonb,              -- foto de los despachos cubiertos: sirve aunque el pago se anule
  saldo_despues    numeric not null default 0 check (saldo_despues >= 0), -- lo que quedó debiendo al registrar este pago
  estado           text not null default 'activo' check (estado in ('activo', 'anulado')),
  motivo_anulacion text,
  registrado_por   uuid default auth.uid(),
  registrado_en    timestamptz not null default now(),
  anulado_por      uuid,
  anulado_en       timestamptz,
  constraint llen_pagos_credito_numero_key unique (numero),
  constraint llen_pagos_credito_anulado check (
    (estado = 'activo' and motivo_anulacion is null and anulado_en is null)
    or (estado = 'anulado' and length(btrim(motivo_anulacion)) >= 3 and anulado_en is not null))
);
create index if not exists llen_pagos_credito_empresa on web.llen_pagos_credito (empresa_norm, fecha_pago desc);

alter table web.llen_pagos_credito enable row level security;
-- (select ...) hace que el permiso se calcule una vez por consulta y no una vez por fila
drop policy if exists llen_pagos_credito_leer on web.llen_pagos_credito;
create policy llen_pagos_credito_leer on web.llen_pagos_credito for select to authenticated
  using ((select web.es_jefe('llenadero')));
drop policy if exists llen_pagos_credito_crear on web.llen_pagos_credito;
create policy llen_pagos_credito_crear on web.llen_pagos_credito for insert to authenticated
  with check ((select web.es_jefe('llenadero')));
drop policy if exists llen_pagos_credito_cambiar on web.llen_pagos_credito;
create policy llen_pagos_credito_cambiar on web.llen_pagos_credito for update to authenticated
  using ((select web.es_jefe('llenadero'))) with check ((select web.es_jefe('llenadero')));
-- Sin regla de borrado. Y la página solo puede LEER la tabla: se escribe únicamente con las funciones
-- de abajo, para que nadie (ni un gerente) guarde un pago con un valor puesto a mano.
revoke all on web.llen_pagos_credito from public, anon, authenticated;
grant select on web.llen_pagos_credito to authenticated;

-- ---------- Despachos: en qué pago quedaron ----------
alter table web.llen_despachos add column if not exists pago_credito_id bigint references web.llen_pagos_credito(id);
create index if not exists llen_despachos_credito_pendiente on web.llen_despachos (web.llen_norm_empresa(empresa))
  where modo = 'Crédito' and pago_credito_id is null;
create index if not exists llen_despachos_pago_credito on web.llen_despachos (pago_credito_id) where pago_credito_id is not null;

-- Un operador puede corregir o borrar despachos del turno abierto. Con esta regla:
--   - nadie marca un despacho como pagado desde la página (solo las funciones de abajo);
--   - un despacho ya pagado no cambia de valor ni se borra: primero se anula el pago.
create or replace function web.llen_despachos_pago()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  directo boolean := current_user in ('authenticated', 'anon'); -- dentro de las funciones de abajo es el dueño
begin
  if tg_op = 'INSERT' then
    if directo and new.pago_credito_id is not null then raise exception 'SOLO_CON_PAGO' using errcode = '42501'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.pago_credito_id is not null then raise exception 'DESPACHO_PAGADO'; end if;
    return old;
  end if;
  if directo and new.pago_credito_id is distinct from old.pago_credito_id then
    raise exception 'SOLO_CON_PAGO' using errcode = '42501';
  end if;
  if old.pago_credito_id is not null and
     (new.valor, new.m3, new.placa, new.empresa, new.modo, new.fecha) is distinct from
     (old.valor, old.m3, old.placa, old.empresa, old.modo, old.fecha) then
    raise exception 'DESPACHO_PAGADO';
  end if;
  return new;
end $$;
revoke all on function web.llen_despachos_pago() from public, anon, authenticated;
drop trigger if exists trg_llen_despachos_pago on web.llen_despachos;
create trigger trg_llen_despachos_pago
  before insert or update or delete on web.llen_despachos
  for each row execute function web.llen_despachos_pago();

-- ---------- Nombre para mostrar de una empresa ----------
create or replace function web.llen_nombre_empresa(p_norm text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select c.nombre from web.llen_clientes c where c.nombre_norm = p_norm),
    (select btrim(regexp_replace(d.empresa, '\s+', ' ', 'g')) from web.llen_despachos d
      where d.modo = 'Crédito' and web.llen_norm_empresa(d.empresa) = p_norm order by d.creado_en desc limit 1),
    (select min(btrim(regexp_replace(p.empresa, '\s+', ' ', 'g'))) from web.llen_placas p where web.llen_norm_empresa(p.empresa) = p_norm));
$$;
revoke all on function web.llen_nombre_empresa(text) from public, anon, authenticated; -- la usan solo las funciones de abajo

-- ---------- Lista de empresas con su deuda ----------
create or replace function web.llen_resumen_empresas()
returns table (empresa_norm text, empresa text, correo text, cantidad_placas int, total_credito numeric,
  total_pagado numeric, saldo_pendiente numeric, despachos_pendientes int, placas text[])
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  return query
  with desp as (
    select web.llen_norm_empresa(d.empresa) as n, sum(d.valor) as total,
      coalesce(sum(d.valor) filter (where d.pago_credito_id is not null), 0) as pagado,
      coalesce(sum(d.valor) filter (where d.pago_credito_id is null), 0) as saldo,
      (count(*) filter (where d.pago_credito_id is null))::int as pend
    from web.llen_despachos d where d.modo = 'Crédito' group by 1
  ), pl as (
    select x.n, array_agg(x.placa order by x.placa) as placas from (
      select web.llen_norm_empresa(d.empresa) as n, web.llen_norm_placa(d.placa) as placa from web.llen_despachos d where d.modo = 'Crédito'
      union
      select web.llen_norm_empresa(p.empresa), web.llen_norm_placa(p.placa) from web.llen_placas p where p.modo = 'credito'
    ) x group by x.n
  ), todas as (
    select n from desp union select n from pl union select c.nombre_norm from web.llen_clientes c where c.activo
  )
  select t.n, coalesce(web.llen_nombre_empresa(t.n), t.n), c.correo, coalesce(cardinality(pl.placas), 0),
    coalesce(desp.total, 0)::numeric, coalesce(desp.pagado, 0)::numeric, coalesce(desp.saldo, 0)::numeric,
    coalesce(desp.pend, 0), coalesce(pl.placas, '{}'::text[])
  from todas t
  left join desp on desp.n = t.n
  left join pl on pl.n = t.n
  left join web.llen_clientes c on c.nombre_norm = t.n and c.activo
  where t.n <> ''
  order by 7 desc, 2;
end;
$$;

-- ---------- Una empresa: placas, despachos pendientes e historial de pagos ----------
create or replace function web.llen_detalle_empresa(p_empresa_norm text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_norm text := web.llen_norm_empresa(p_empresa_norm);
  v jsonb;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if v_norm = '' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  with d as (
    select x.*, web.llen_norm_placa(x.placa) as pn from web.llen_despachos x
    where x.modo = 'Crédito' and web.llen_norm_empresa(x.empresa) = v_norm
  ), viajes as (
    select d.pn, count(*) as viajes, sum(d.m3) as m3,
      count(*) filter (where d.pago_credito_id is null) as viajes_pendientes,
      coalesce(sum(d.m3) filter (where d.pago_credito_id is null), 0) as m3_pendientes,
      coalesce(sum(d.valor) filter (where d.pago_credito_id is null), 0) as pendiente
    from d group by d.pn
  ), pl as (
    select pn from viajes
    union select web.llen_norm_placa(p.placa) from web.llen_placas p where p.modo = 'credito' and web.llen_norm_empresa(p.empresa) = v_norm
  )
  select jsonb_build_object(
    'empresa_norm', v_norm,
    'empresa', coalesce(web.llen_nombre_empresa(v_norm), v_norm),
    'correo', (select c.correo from web.llen_clientes c where c.nombre_norm = v_norm and c.activo),
    'total_credito', (select coalesce(sum(valor), 0) from d),
    'total_pagado', (select coalesce(sum(valor), 0) from d where pago_credito_id is not null),
    'saldo_pendiente', (select coalesce(sum(valor), 0) from d where pago_credito_id is null),
    'placas', (select coalesce(jsonb_agg(jsonb_build_object('placa', pl.pn,
        'capacidad', (select max(p.capacidad_recomendada_m3) from web.llen_placas p where web.llen_norm_placa(p.placa) = pl.pn),
        'viajes', coalesce(v1.viajes, 0), 'm3', coalesce(v1.m3, 0), 'viajes_pendientes', coalesce(v1.viajes_pendientes, 0),
        'm3_pendientes', coalesce(v1.m3_pendientes, 0), 'pendiente', coalesce(v1.pendiente, 0))
        order by coalesce(v1.pendiente, 0) desc, pl.pn), '[]'::jsonb)
      from pl left join viajes v1 on v1.pn = pl.pn),
    'despachos', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'creado_en', d.creado_en, 'fecha', d.fecha,
        'turno_id', d.turno_id, 'placa', d.placa, 'empresa', d.empresa, 'conductor', d.conductor, 'vale', d.vale, 'autorizada', d.autorizada,
        'ini', d.ini, 'fin', d.fin, 'm3', d.m3, 'modo', d.modo, 'medio', d.medio, 'valor', d.valor, 'operador', d.operador, 'editado_por', d.editado_por)
        order by d.fecha, d.creado_en), '[]'::jsonb)
      from d where d.pago_credito_id is null),
    'pagos', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'numero', g.numero, 'tipo', g.tipo, 'placas', g.placas,
        'valor_total', g.valor_total, 'fecha_pago', g.fecha_pago, 'metodo', g.metodo, 'referencia', g.referencia, 'nota', g.nota,
        'estado', g.estado, 'motivo_anulacion', g.motivo_anulacion, 'registrado_en', g.registrado_en, 'anulado_en', g.anulado_en,
        'registro', (select f.nombre from web.perfiles f where f.id = g.registrado_por),
        'anulo', (select f.nombre from web.perfiles f where f.id = g.anulado_por))
        order by g.fecha_pago desc, g.numero desc), '[]'::jsonb)
      from web.llen_pagos_credito g where g.empresa_norm = v_norm)
  ) into v;
  return v;
end;
$$;

-- ---------- Registrar un pago ----------
-- p_esperado es lo que la persona vio en pantalla. NO se usa como valor: solo sirve para avisar (VALOR_CAMBIO)
-- si mientras tanto entró un despacho nuevo u otra persona registró un pago.
create or replace function web.llen_registrar_pago_credito(p_empresa_norm text, p_tipo text, p_placas text[], p_fecha_pago date,
  p_metodo text, p_referencia text default null, p_nota text default null, p_esperado numeric default null)
returns web.llen_pagos_credito
language plpgsql security definer
set search_path = ''
as $$
declare
  v_norm text := web.llen_norm_empresa(p_empresa_norm);
  v_pedidas text[];
  v_ids text[];
  v_placas text[];
  v_total numeric;
  v_saldo numeric;
  v_detalle jsonb;
  g web.llen_pagos_credito;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if v_norm = '' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  if p_tipo is null or p_tipo not in ('todo', 'placas') then raise exception 'TIPO_NO_VALIDO'; end if;
  if p_fecha_pago is null or p_fecha_pago > (now() at time zone 'America/Bogota')::date then raise exception 'FECHA_NO_VALIDA'; end if;
  if length(btrim(coalesce(p_metodo, ''))) not between 2 and 40 then raise exception 'FALTA_METODO'; end if;
  if p_tipo = 'placas' then
    select array_agg(distinct web.llen_norm_placa(x)) into v_pedidas from unnest(p_placas) x where web.llen_norm_placa(x) <> '';
    if v_pedidas is null then raise exception 'FALTA_PLACA'; end if;
  end if;

  -- Un pago a la vez por empresa, y los despachos quedan bloqueados hasta terminar
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || v_norm, 0));
  with f as (
    select d.id, d.numero, d.fecha, d.creado_en, d.placa, d.m3, d.valor from web.llen_despachos d
    where d.modo = 'Crédito' and d.pago_credito_id is null and web.llen_norm_empresa(d.empresa) = v_norm
      and (p_tipo = 'todo' or web.llen_norm_placa(d.placa) = any (v_pedidas))
    order by d.id
    for update
  )
  select array_agg(f.id), array_agg(distinct web.llen_norm_placa(f.placa)), sum(f.valor),
    jsonb_agg(jsonb_build_object('id', f.id, 'numero', f.numero, 'fecha', f.fecha, 'placa', f.placa, 'm3', f.m3, 'valor', f.valor) order by f.fecha, f.creado_en)
    into v_ids, v_placas, v_total, v_detalle from f;

  if v_ids is null or v_total <= 0 then raise exception 'SIN_DEUDA'; end if;
  if p_esperado is not null and p_esperado <> v_total then raise exception 'VALOR_CAMBIO'; end if;

  select coalesce(sum(d.valor), 0) into v_saldo from web.llen_despachos d
    where d.modo = 'Crédito' and d.pago_credito_id is null and web.llen_norm_empresa(d.empresa) = v_norm and not (d.id = any (v_ids));

  insert into web.llen_pagos_credito (empresa_norm, empresa, tipo, placas, valor_total, fecha_pago, metodo, referencia, nota, detalle, saldo_despues, registrado_por)
  values (v_norm, left(web.llen_nombre_empresa(v_norm), 90), p_tipo, v_placas, v_total, p_fecha_pago, btrim(p_metodo),
    nullif(left(btrim(coalesce(p_referencia, '')), 80), ''), nullif(left(btrim(coalesce(p_nota, '')), 200), ''), v_detalle, v_saldo, auth.uid())
  returning * into g;
  update web.llen_despachos set pago_credito_id = g.id where id = any (v_ids);
  return g;
end;
$$;

-- ---------- Anular un pago: sus despachos vuelven a quedar pendientes ----------
create or replace function web.llen_anular_pago_credito(p_pago_id bigint, p_motivo text)
returns web.llen_pagos_credito
language plpgsql security definer
set search_path = ''
as $$
declare
  g web.llen_pagos_credito;
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into g from web.llen_pagos_credito where id = p_pago_id;
  if not found then raise exception 'NO_EXISTE'; end if;
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || g.empresa_norm, 0));
  select * into g from web.llen_pagos_credito where id = p_pago_id for update;
  if g.estado <> 'activo' then raise exception 'YA_ANULADO'; end if;
  update web.llen_despachos set pago_credito_id = null where pago_credito_id = g.id;
  update web.llen_pagos_credito set estado = 'anulado', motivo_anulacion = v_motivo, anulado_por = auth.uid(), anulado_en = now()
    where id = g.id returning * into g;
  return g;
end;
$$;

revoke all on function web.llen_resumen_empresas(), web.llen_detalle_empresa(text),
  web.llen_registrar_pago_credito(text, text, text[], date, text, text, text, numeric),
  web.llen_anular_pago_credito(bigint, text) from public, anon;
grant execute on function web.llen_resumen_empresas(), web.llen_detalle_empresa(text),
  web.llen_registrar_pago_credito(text, text, text[], date, text, text, text, numeric),
  web.llen_anular_pago_credito(bigint, text) to authenticated;

-- Que la página vea la tabla y las funciones nuevas de una vez
notify pgrst, 'reload schema';

-- ---------- Comprobar (solo lee) ----------
select
  (select count(*) from pg_policies where schemaname = 'web' and tablename = 'llen_pagos_credito') as reglas_3,
  (select relrowsecurity from pg_class where oid = 'web.llen_pagos_credito'::regclass) as rls_activo_true,
  has_table_privilege('authenticated', 'web.llen_pagos_credito', 'INSERT, UPDATE, DELETE') as escribe_directo_false,
  (select count(*) from information_schema.columns
    where table_schema = 'web' and table_name = 'llen_despachos' and column_name = 'pago_credito_id') as columna_1,
  (select count(*) from pg_proc p where p.pronamespace = 'web'::regnamespace
    and p.proname in ('llen_resumen_empresas', 'llen_detalle_empresa', 'llen_registrar_pago_credito', 'llen_anular_pago_credito')) as funciones_4,
  (select count(*) from web.llen_despachos d left join web.llen_pagos_credito g on g.id = d.pago_credito_id
    where d.pago_credito_id is not null and g.estado <> 'activo') as mal_enlazados_0,
  (select coalesce(sum(valor), 0) from web.llen_despachos where modo = 'Crédito' and pago_credito_id is null) as deuda_total;
