-- ============================================================
-- Servisol Group · Llenadero: teléfono de las empresas y "Nuevo cliente" (instalar después del 57)
-- Ejecutar en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra ni cambia empresas, correos, despachos, precios, placas ni pagos.
--
--   * Columna nueva web.llen_clientes.telefono, opcional: las empresas que ya existen quedan sin teléfono.
--   * llen_resumen_empresas y llen_detalle_empresa también devuelven el teléfono; las sumas son las mismas del 55.
--   * llen_nuevo_cliente crea empresa + precio opcional + placa en un solo paso: se guarda todo o no se guarda nada.
--   * Permisos iguales: el equipo del llenadero ve el teléfono donde ya veía el correo;
--     solo administradores y gerentes (web.es_jefe('llenadero')) lo guardan o cambian.
-- ============================================================

do $$
begin
  if to_regprocedure('web.llen_detalle_empresa(text)') is null then
    raise exception 'Falta instalar primero 55-llenadero-empresas-pagos.sql';
  end if;
  if (select is_nullable from information_schema.columns
      where table_schema = 'web' and table_name = 'llen_clientes' and column_name = 'correo') <> 'YES' then
    raise exception 'Falta instalar primero 57-llenadero-empresa-sin-correo.sql';
  end if;
end $$;

-- ---------- Formato básico de UN teléfono (igual que telefonoOk en js/llenadero/empresa-campo.js) ----------
-- Celular o fijo de 10 números, con o sin +57; fijo corto de 7; u otro país con + adelante
create or replace function web.llen_telefono_ok(p text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select length(p) <= 25 and p ~ '^[+0-9 ().-]+$'
    and regexp_replace(p, '[ ().-]', '', 'g') ~ '^((\+?57)?[0-9]{10}|[0-9]{7}|\+(?!57)[0-9]{8,15})$';
$$;
revoke all on function web.llen_telefono_ok(text) from public, anon;
grant execute on function web.llen_telefono_ok(text) to authenticated;

alter table web.llen_clientes add column if not exists telefono text;
alter table web.llen_clientes drop constraint if exists llen_clientes_telefono_check;
alter table web.llen_clientes add constraint llen_clientes_telefono_check
  check (telefono is null or web.llen_telefono_ok(telefono));

-- El mismo trigger del 45, que ahora también limpia el teléfono (el nombre se limpia igual que antes)
create or replace function web.llen_clientes_antes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.nombre := btrim(regexp_replace(new.nombre, '\s+', ' ', 'g'));
  new.correo := btrim(new.correo);
  new.telefono := nullif(btrim(regexp_replace(new.telefono, '\s+', ' ', 'g')), '');
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  return new;
end $$;

-- ---------- Lista de empresas con su deuda (55) + teléfono ----------
-- Para devolver una columna más hay que quitarla y crearla de nuevo. No toca datos.
drop function if exists web.llen_resumen_empresas();
create or replace function web.llen_resumen_empresas()
returns table (empresa_norm text, empresa text, correo text, cantidad_placas int, total_credito numeric,
  total_pagado numeric, saldo_pendiente numeric, despachos_pendientes int, placas text[], telefono text)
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
    coalesce(desp.pend, 0), coalesce(pl.placas, '{}'::text[]), c.telefono
  from todas t
  left join desp on desp.n = t.n
  left join pl on pl.n = t.n
  left join web.llen_clientes c on c.nombre_norm = t.n and c.activo
  where t.n <> ''
  order by 7 desc, 2;
end;
$$;

-- ---------- Una empresa (55) + teléfono ----------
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
    'telefono', (select c.telefono from web.llen_clientes c where c.nombre_norm = v_norm and c.activo),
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

revoke all on function web.llen_resumen_empresas(), web.llen_detalle_empresa(text) from public, anon;
grant execute on function web.llen_resumen_empresas(), web.llen_detalle_empresa(text) to authenticated;

-- ---------- Nuevo cliente: empresa nueva con su primera placa a crédito ----------
-- Corre con los permisos de quien la llama (no es "security definer"): las reglas RLS de siempre también aplican.
create or replace function web.llen_nuevo_cliente(p_placa text, p_empresa text, p_correo text, p_telefono text, p_precio numeric default null)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_placa  text := web.llen_norm_placa(p_placa);
  v_nombre text := btrim(regexp_replace(coalesce(p_empresa, ''), '\s+', ' ', 'g'));
  v_norm   text := web.llen_norm_empresa(p_empresa);
  v_correo text := btrim(coalesce(p_correo, ''));
  v_tel    text := btrim(regexp_replace(coalesce(p_telefono, ''), '\s+', ' ', 'g'));
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO' using errcode = '42501'; end if;
  if length(v_placa) not between 5 and 6 then raise exception 'PLACA_NO_VALIDA'; end if;
  if length(v_nombre) not between 2 and 80 or v_norm = 'particular' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  if not web.llen_correo_ok(v_correo) then raise exception 'CORREO_NO_VALIDO'; end if;
  if not web.llen_telefono_ok(v_tel) then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if p_precio is not null and (p_precio <= 0 or p_precio > 9999999 or p_precio <> trunc(p_precio)) then raise exception 'PRECIO_NO_VALIDO'; end if;

  -- Dos personas creando a la vez: la segunda espera y recibe el aviso de que ya existe
  perform pg_advisory_xact_lock(hashtextextended('llen_nuevo_cliente', 0));
  if exists (select 1 from web.llen_placas p where web.llen_norm_placa(p.placa) = v_placa) then raise exception 'PLACA_EXISTE'; end if;
  if exists (select 1 from web.llen_clientes c where c.nombre_norm = v_norm)
    or exists (select 1 from web.llen_placas p where p.modo = 'credito' and web.llen_norm_empresa(p.empresa) = v_norm)
    or exists (select 1 from web.llen_despachos d where d.modo = 'Crédito' and web.llen_norm_empresa(d.empresa) = v_norm) then
    raise exception 'EMPRESA_EXISTE';
  end if;

  insert into web.llen_clientes (nombre, correo, telefono) values (v_nombre, v_correo, v_tel);
  if p_precio is not null then
    -- Solo agrega esta empresa a la lista: los precios de las demás quedan igual
    insert into web.llen_config as c (clave, valor)
    values ('precios', jsonb_build_object(v_norm, jsonb_build_object('nombre', v_nombre, 'precio', p_precio)))
    on conflict (clave) do update set valor = c.valor || excluded.valor, actualizado_en = now();
  end if;
  insert into web.llen_placas (placa, empresa, modo, tarifa_m3)
  values (left(v_placa, 3) || '-' || substr(v_placa, 4), v_nombre, 'credito', 8000);
end;
$$;
revoke all on function web.llen_nuevo_cliente(text, text, text, text, numeric) from public, anon;
grant execute on function web.llen_nuevo_cliente(text, text, text, text, numeric) to authenticated;

-- Que la página vea la columna y las funciones de una vez
notify pgrst, 'reload schema';

-- ---------- Comprobar (solo lee) ----------
select
  (select count(*) from information_schema.columns
    where table_schema = 'web' and table_name = 'llen_clientes' and column_name = 'telefono' and is_nullable = 'YES') as telefono_opcional_1,
  (select count(*) from pg_policies where schemaname = 'web' and tablename = 'llen_clientes') as reglas_4,
  (select relrowsecurity from pg_class where oid = 'web.llen_clientes'::regclass) as rls_activo_true,
  (select count(*) from pg_proc p where p.pronamespace = 'web'::regnamespace
    and p.proname in ('llen_resumen_empresas', 'llen_detalle_empresa') and p.prosrc like '%c.telefono%') as con_telefono_2,
  (select not p.prosecdef from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname = 'llen_nuevo_cliente') as respeta_rls_true,
  has_function_privilege('anon', 'web.llen_resumen_empresas()', 'EXECUTE')
    or has_function_privilege('anon', 'web.llen_nuevo_cliente(text, text, text, text, numeric)', 'EXECUTE') as sin_sesion_false,
  web.llen_telefono_ok('+57 300 123 4567') and web.llen_telefono_ok('605 123 4567') and not web.llen_telefono_ok('300 123') as formato_true;
