-- ============================================================
-- Servisol Group · 76 · Llenadero: comprobantes, control de ventas, saldo a favor y cierre del mes
-- Ejecutar DESPUÉS del 75, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos. Los pagos, ventas y consignaciones que ya existen quedan igual.
--   1 · Foto del comprobante en consignaciones y en pagos de empresas (carpeta privada llen-comprobantes).
--   2 · Cierre del mes: en un mes cerrado no cambian ventas, gastos ni pagos. Solo un administrador cierra y reabre.
--   3 · Una venta no se borra: se anula con motivo y queda guardada. Los cambios guardan el antes y el después.
--   4 · Solo gerente y administrador autorizan crédito y cobran menos de la tarifa.
--   5 · Los créditos no se pagan en efectivo. Lo que paguen de más queda como saldo a favor. Nota de ajuste con motivo.
--   6 · Hoja del mes, cobros de hoy, cartera por antigüedad y extracto de una empresa.
-- Una venta hecha sin señal que llega tarde no se rechaza por precio ni por crédito: se recibe y queda anotada para revisar.
-- Si vuelve a ejecutar 55, 56, 66, 67, 68 o 71, ejecute también este al final.
-- ============================================================
do $$ begin
  if to_regclass('web.llen_auditoria') is null or to_regprocedure('web.llen_pagar_viajes(text, text[], date, text, text, text, numeric, numeric)') is null then
    raise exception 'Falta instalar primero los archivos 68 y 71';
  end if;
end $$;

create or replace function web.llen_hoy() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'America/Bogota')::date $$;

-- ============================================================
-- 1 · Fotos de los comprobantes
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('llen-comprobantes', 'llen-comprobantes', false, 3145728, array['image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg', 'image/webp'];

-- "soporte" es la ruta de la imagen ("foto" en las consignaciones son los datos del tiquete)
alter table web.llen_consignaciones add column if not exists soporte text;
alter table web.llen_consignaciones add column if not exists soporte_en timestamptz;
alter table web.llen_pagos_credito  add column if not exists soporte text;
alter table web.llen_pagos_credito  add column if not exists soporte_en timestamptz;

drop policy if exists llen_comprobantes_subir on storage.objects;
create policy llen_comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'llen-comprobantes' and web.llen_puede() and name ~ '^(consignaciones|pagos)/[A-Za-z0-9-]{1,90}\.(jpg|webp)$');
drop policy if exists llen_comprobantes_ver on storage.objects;
create policy llen_comprobantes_ver on storage.objects for select to authenticated
  using (bucket_id = 'llen-comprobantes' and web.llen_puede() and (web.es_jefe('llenadero') or owner_id = auth.uid()::text));
-- Sin políticas de cambiar ni borrar: nadie reemplaza ni borra una foto desde la página

-- La consignación que ve la página dice además si ya tiene la foto
create or replace function web.turnos_consig_json(p_punto text, k jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', k->'id', 'numero', k->'numero', 'codigo', case p_punto when 'llenadero' then 'CON-LLEN-' else 'CON-PARQ-' end || lpad(k->>'numero', greatest(6, length(k->>'numero')), '0'),
    'valor', k->'valor', 'saldo_anterior', k->'saldo_anterior', 'nota', k->'nota', 'medio', k->'medio', 'comprobante', k->'comprobante', 'estado', k->'estado',
    'observacion', k->'observacion', 'verifico', k->'verificado_por_nombre', 'anulado', k->'anulado', 'motivo', k->'motivo_anulacion',
    'creado_en', k->'creado_en', 'nombre', k->'creado_por_nombre', 'foto', k->'foto', 'soporte', k->'soporte');
$$;

-- ============================================================
-- 2 · Meses cerrados
-- ============================================================
create table if not exists web.llen_meses (
  mes            date primary key check (extract(day from mes) = 1),
  cerrado_por    uuid not null,
  cerrado_nombre text not null default '',
  cerrado_en     timestamptz not null default now(),
  resumen        jsonb not null default '{}'::jsonb
);
alter table web.llen_meses enable row level security;
revoke all on web.llen_meses from public, anon, authenticated;

create or replace function web.llen_mes_cerrado(p_fecha date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.llen_meses where mes = date_trunc('month', p_fecha::timestamp)::date) $$;

-- ============================================================
-- 3 · Saldo a favor (lo que pagaron de más o por adelantado)
-- ============================================================
create table if not exists web.llen_anticipos (
  id               uuid primary key,
  empresa_norm     text not null check (length(empresa_norm) between 1 and 90),
  empresa          text not null,
  valor            bigint not null check (valor > 0),
  usado            bigint not null default 0,
  fecha_pago       date not null,
  metodo           text not null,
  referencia       text,
  nota             text,
  pago_id          bigint references web.llen_pagos_credito (id), -- si sobró de un pago
  soporte          text,
  soporte_en       timestamptz,
  estado           text not null default 'activo' check (estado in ('activo', 'anulado')),
  motivo_anulacion text,
  registrado_por   uuid,
  registro         text not null default '',
  registrado_en    timestamptz not null default now(),
  constraint llen_anticipos_usado check (usado between 0 and valor and (estado = 'activo' or usado = 0))
);
create index if not exists llen_anticipos_empresa on web.llen_anticipos (empresa_norm) where estado = 'activo';
alter table web.llen_anticipos enable row level security;
revoke all on web.llen_anticipos from public, anon, authenticated;
grant select on web.llen_anticipos to authenticated;
drop policy if exists llen_anticipos_leer on web.llen_anticipos;
create policy llen_anticipos_leer on web.llen_anticipos for select to authenticated using ((select web.es_jefe('llenadero')));
-- De qué anticipos salió un pago hecho con saldo a favor: [{ id, valor }]
alter table web.llen_pagos_credito add column if not exists anticipos jsonb;

-- Plata que de verdad entró por créditos: los pagos y los anticipos. Usar el saldo a favor y las notas de ajuste no son plata nueva
create or replace view web.llen_recaudo with (security_invoker = true) as
  select g.id::text as id, g.numero, g.fecha_pago, g.empresa_norm, g.empresa, g.placas, g.metodo, g.referencia, g.valor_total, g.estado
    from web.llen_pagos_credito g where g.metodo not in ('Saldo a favor', 'Nota de ajuste')
  union all
  select a.id::text, null::bigint, a.fecha_pago, a.empresa_norm, a.empresa, '{}'::text[], a.metodo, coalesce(a.referencia, 'Saldo a favor'), a.valor::numeric, a.estado
    from web.llen_anticipos a;
revoke all on web.llen_recaudo from public, anon, authenticated;
grant select on web.llen_recaudo to authenticated;

-- Las cifras de Reportes y del Inicio suman ese recaudo
do $$
declare f regprocedure; d text; n text;
begin
  foreach f in array array['web.llen_estadisticas_periodo(text,date,text)'::regprocedure, 'web.inicio_llenadero(date,date,date)'::regprocedure] loop
    d := pg_get_functiondef(f);
    n := replace(d, 'from web.llen_pagos_credito', 'from web.llen_recaudo');
    if n like '%web.llen_recaudo%' then execute n; else raise exception 'No se encontró el recaudo en %', f; end if;
  end loop;
end $$;

-- ============================================================
-- 4 · Ventas: anular en vez de borrar, permisos y registro de cambios
-- ============================================================
create table if not exists web.llen_anulados (
  id          text primary key,
  despacho    jsonb not null,           -- la venta completa, como estaba
  fecha       date not null,
  turno_id    text not null,
  motivo      text not null,
  anulado_por uuid,
  anulo       text not null default '',
  anulado_en  timestamptz not null default now()
);
create index if not exists llen_anulados_fecha on web.llen_anulados (fecha);
create index if not exists llen_anulados_turno on web.llen_anulados (turno_id);
alter table web.llen_anulados enable row level security;
revoke all on web.llen_anulados from public, anon, authenticated;
grant select on web.llen_anulados to authenticated;
drop policy if exists llen_anulados_leer on web.llen_anulados;
create policy llen_anulados_leer on web.llen_anulados for select to authenticated
  using ((select web.es_jefe('llenadero')) or anulado_por = (select auth.uid()) or despacho->>'creado_por' = (select auth.uid())::text);

alter table web.llen_despachos add column if not exists motivo_valor text not null default ''; -- por qué se cobró menos de la tarifa

-- Todo lo que sale de llen_despachos queda aquí, venga de donde venga (también de una página sin actualizar)
create or replace function web.llen_despacho_borrado() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into web.llen_anulados (id, despacho, fecha, turno_id, motivo, anulado_por, anulo)
  values (old.id, to_jsonb(old), old.fecha, old.turno_id, coalesce(nullif(current_setting('web.motivo', true), ''), 'Sin motivo'), auth.uid(),
    coalesce((select nombre from web.perfiles where id = auth.uid()), 'Sistema'))
  on conflict (id) do nothing;
  return null;
end;
$$;
drop trigger if exists trg_llen_despachos_borrado on web.llen_despachos;
create trigger trg_llen_despachos_borrado after delete on web.llen_despachos for each row execute function web.llen_despacho_borrado();

-- Corre con los permisos de la persona: valen las mismas reglas de antes (su turno abierto; el administrador, cualquiera abierto)
create or replace function web.llen_anular_despacho(p_id text, p_motivo text) returns void
language plpgsql security invoker set search_path = '' as $$
declare v text := left(btrim(coalesce(p_motivo, '')), 200); v_ok text;
begin
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  perform set_config('web.motivo', v, true);
  delete from web.llen_despachos where id = p_id returning id into v_ok;
  perform set_config('web.motivo', '', true);
  if v_ok is null and not exists (select 1 from web.llen_anulados where id = p_id) then raise exception 'TURNO_CERRADO'; end if;
end;
$$;

-- Lo que vale una venta según la regla de la página (js/llenadero/precios.js)
create or replace function web.llen_valor_esperado(p_m3 numeric, p_modo text, p_empresa text) returns bigint
language sql stable security definer set search_path = '' as $$
  select case when p_modo = 'Crédito' then p_m3 * coalesce(
      (select nullif((e.value->>'precio')::numeric, 0) from web.llen_config c, jsonb_each(c.valor) e
        where c.clave = 'precios' and web.llen_norm_empresa(coalesce(e.value->>'nombre', e.key)) = web.llen_norm_empresa(p_empresa) limit 1), 8000)
    else (select p_m3 * case when p_m3 < (c.valor->>'umbralM3')::numeric then (c.valor->>'tarifaMenor')::numeric else (c.valor->>'tarifaMayor')::numeric end
        from web.llen_config c where c.clave = 'tarifas') end::bigint;
$$;

create or replace function web.llen_despacho_control() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_jefe boolean; v_tarde boolean := false; v_precio boolean := false; v_esperado bigint; v_placa text;
begin
  if auth.uid() is null then return new; end if; -- el sistema
  v_jefe := web.es_jefe('llenadero');
  if v_jefe and new.id like 'hd%' then return new; end if; -- la carga histórica
  if tg_op = 'INSERT' then
    if exists (select 1 from web.llen_anulados where id = new.id) then raise exception 'DESPACHO_ANULADO'; end if;
    -- Se hizo sin señal, o le cambiaron el precio cuando el celular todavía no lo sabía: el agua ya salió, se recibe y se anota
    v_tarde := new.creado_en < now() - interval '10 minutes';
    v_precio := v_tarde or exists (select 1 from web.llen_config where clave in ('precios', 'tarifas') and actualizado_en >= new.creado_en - interval '2 minutes');
  else
    if (new.valor, new.m3, new.modo, new.empresa, new.placa) is not distinct from (old.valor, old.m3, old.modo, old.empresa, old.placa) then return new; end if;
  end if;
  if new.modo = 'Crédito' and not v_jefe then
    v_placa := web.llen_norm_placa(new.placa);
    if not exists (select 1 from web.llen_placas p where web.llen_norm_placa(p.placa) = v_placa and p.modo = 'credito' and web.llen_norm_empresa(p.empresa) = web.llen_norm_empresa(new.empresa)) then
      if not v_tarde then raise exception 'SOLO_JEFE_CREDITO'; end if;
      perform web.turnos_anotar('llenadero', 'crédito sin autorizar', new.id, 'Llegó tarde, sin señal', null, to_jsonb(new));
    end if;
  end if;
  v_esperado := web.llen_valor_esperado(new.m3, new.modo, new.empresa);
  if new.valor < v_esperado then
    if v_jefe or v_precio then
      perform web.turnos_anotar('llenadero', 'menos de la tarifa', new.id, case when v_jefe then new.motivo_valor else 'Llegó tarde o el precio acababa de cambiar' end,
        jsonb_build_object('valor', v_esperado), to_jsonb(new));
    else raise exception 'SOLO_JEFE_VALOR';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_llen_despachos_z_control on web.llen_despachos;
create trigger trg_llen_despachos_z_control before insert or update on web.llen_despachos for each row execute function web.llen_despacho_control();

-- Cada corrección guarda el antes y el después (las del administrador ya las guarda el 71)
create or replace function web.llen_despacho_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not web.es_admin() and (new.valor, new.m3, new.placa, new.empresa, new.modo, new.medio, new.ini, new.fin, new.vale)
      is distinct from (old.valor, old.m3, old.placa, old.empresa, old.modo, old.medio, old.ini, old.fin, old.vale) then
    perform web.turnos_anotar('llenadero', 'venta corregida', new.id, null, to_jsonb(old), to_jsonb(new));
  end if;
  return null;
end;
$$;
drop trigger if exists trg_llen_despachos_cambio on web.llen_despachos;
create trigger trg_llen_despachos_cambio after update on web.llen_despachos for each row execute function web.llen_despacho_cambio();

-- Autorizar crédito a una placa, o pasarla a otra empresa a crédito: solo gerente y administrador
create or replace function web.llen_placa_control() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v web.llen_placas;
begin
  if auth.uid() is null then return new; end if;
  select * into v from web.llen_placas where placa = new.placa; -- al guardar una que ya existe también pasa por "insert"
  if new.modo <> 'credito' or (v.modo = 'credito' and web.llen_norm_empresa(v.empresa) = web.llen_norm_empresa(new.empresa)) then return new; end if;
  if not web.es_jefe('llenadero') then raise exception 'SOLO_JEFE_CREDITO'; end if;
  if tg_op = 'UPDATE' or v.placa is null then
    perform web.turnos_anotar('llenadero', 'placa autorizada a crédito', new.placa, null, case when v.placa is not null then to_jsonb(v) end, to_jsonb(new));
  end if;
  return new;
end;
$$;
drop trigger if exists trg_llen_placas_control on web.llen_placas;
create trigger trg_llen_placas_control before insert or update on web.llen_placas for each row execute function web.llen_placa_control();

create or replace function web.llen_config_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.clave in ('precios', 'tarifas') and new.valor is distinct from old.valor then
    perform web.turnos_anotar('llenadero', 'cambio de ' || new.clave, new.clave, null, old.valor, new.valor);
  end if;
  return null;
end;
$$;
drop trigger if exists trg_llen_config_cambio on web.llen_config;
create trigger trg_llen_config_cambio after update on web.llen_config for each row execute function web.llen_config_cambio();

-- ============================================================
-- 5 · Candado de los meses cerrados
-- ============================================================
create or replace function web.llen_mes_candado() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; b jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; v_campo text := tg_argv[0];
begin
  -- Pagar hoy una venta de un mes cerrado, o ponerle la foto a un pago, no cambia ese mes
  if tg_op = 'UPDATE' and (a - '{abonado,pago_credito_id,actualizado_en,soporte,soporte_en,usado,anticipos}'::text[]) = (b - '{abonado,pago_credito_id,actualizado_en,soporte,soporte_en,usado,anticipos}'::text[]) then return new; end if;
  if web.llen_mes_cerrado((a->>v_campo)::date) or web.llen_mes_cerrado((b->>v_campo)::date) then raise exception 'MES_CERRADO'; end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists trg_llen_despachos_mes on web.llen_despachos;
create trigger trg_llen_despachos_mes before insert or update or delete on web.llen_despachos for each row execute function web.llen_mes_candado('fecha');
drop trigger if exists trg_llen_gastos_mes on web.llen_gastos;
create trigger trg_llen_gastos_mes before insert or update or delete on web.llen_gastos for each row execute function web.llen_mes_candado('fecha');
drop trigger if exists trg_llen_pagos_mes on web.llen_pagos_credito;
create trigger trg_llen_pagos_mes before insert or update on web.llen_pagos_credito for each row execute function web.llen_mes_candado('fecha_pago');
drop trigger if exists trg_llen_anticipos_mes on web.llen_anticipos;
create trigger trg_llen_anticipos_mes before insert or update on web.llen_anticipos for each row execute function web.llen_mes_candado('fecha_pago');

create or replace function web.llen_consig_candado() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.anulado and not old.anulado and web.llen_mes_cerrado((old.creado_en at time zone 'America/Bogota')::date) then raise exception 'MES_CERRADO'; end if;
  return new;
end;
$$;
drop trigger if exists trg_llen_consig_mes on web.llen_consignaciones;
create trigger trg_llen_consig_mes before update on web.llen_consignaciones for each row execute function web.llen_consig_candado();

-- ============================================================
-- 6 · Pagos de empresas
-- ============================================================
create or replace function web.llen_pago_control() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  if tg_op = 'INSERT' then
    if lower(new.metodo) = 'efectivo' then raise exception 'SIN_EFECTIVO'; end if;
    if new.metodo in ('Saldo a favor', 'Nota de ajuste') and coalesce(current_setting('web.interno', true), '') <> 'si' then raise exception 'FALTA_METODO'; end if;
    return new;
  end if;
  if new.estado = 'anulado' and old.estado = 'activo' then
    -- Lo que sobró de este pago también se anula, si no se ha usado
    if exists (select 1 from web.llen_anticipos where pago_id = old.id and estado = 'activo' and usado > 0) then raise exception 'ANTICIPO_USADO'; end if;
    update web.llen_anticipos set estado = 'anulado', motivo_anulacion = new.motivo_anulacion where pago_id = old.id and estado = 'activo';
    -- Si se había pagado con saldo a favor, ese saldo vuelve
    for x in select (e->>'id')::uuid as id, (e->>'valor')::bigint as valor from jsonb_array_elements(coalesce(old.anticipos, '[]'::jsonb)) e loop
      update web.llen_anticipos set usado = usado - x.valor where id = x.id;
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_llen_pagos_control on web.llen_pagos_credito;
create trigger trg_llen_pagos_control before insert or update on web.llen_pagos_credito for each row execute function web.llen_pago_control();

create or replace function web.llen_saldo_favor(p_empresa_norm text) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(valor - usado), 0)::bigint from web.llen_anticipos where empresa_norm = p_empresa_norm and estado = 'activo' $$;

-- Paga los viajes marcados. Si entregaron más, lo que sobra queda a favor. Sin viajes, todo queda a favor (anticipo).
-- p_id: identifica el envío; si se repite, no se guarda dos veces
create or replace function web.llen_registrar_pago(p_id uuid, p_empresa_norm text, p_ids text[], p_fecha_pago date, p_metodo text,
  p_referencia text, p_nota text, p_esperado numeric, p_valor numeric default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_norm text := web.llen_norm_empresa(p_empresa_norm); g web.llen_pagos_credito; a web.llen_anticipos; v_sobra numeric; v_viajes boolean := coalesce(cardinality(p_ids), 0) > 0; v_nombre text;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if p_id is null then raise exception 'VALOR_NO_VALIDO'; end if;
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || v_norm, 0));
  select * into a from web.llen_anticipos where id = p_id;
  if a.id is not null then
    select * into g from web.llen_pagos_credito where id = a.pago_id;
    return jsonb_build_object('pago', case when g.id is not null then to_jsonb(g) end, 'anticipo', to_jsonb(a));
  end if;
  v_nombre := coalesce(web.llen_nombre_empresa(v_norm), '');
  if v_norm in ('', 'particular') or v_nombre = '' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  if p_valor is not null and (p_valor <= 0 or p_valor > 9999999999 or p_valor <> trunc(p_valor)) then raise exception 'VALOR_NO_VALIDO'; end if;
  if p_fecha_pago is null or p_fecha_pago > web.llen_hoy() then raise exception 'FECHA_NO_VALIDA'; end if;
  if length(btrim(coalesce(p_metodo, ''))) not between 2 and 40 or p_metodo in ('Saldo a favor', 'Nota de ajuste') then raise exception 'FALTA_METODO'; end if;
  if lower(btrim(p_metodo)) = 'efectivo' then raise exception 'SIN_EFECTIVO'; end if;
  v_sobra := case when v_viajes then greatest(coalesce(p_valor, 0) - p_esperado, 0) else p_valor end;
  if v_viajes then
    g := web.llen_pagar_viajes(v_norm, p_ids, p_fecha_pago, p_metodo, p_referencia, p_nota, p_esperado, case when v_sobra > 0 then null else p_valor end);
  end if;
  if v_sobra is null then raise exception 'VALOR_NO_VALIDO'; end if;
  if v_sobra > 0 then
    insert into web.llen_anticipos (id, empresa_norm, empresa, valor, fecha_pago, metodo, referencia, nota, pago_id, registrado_por, registro)
    values (p_id, v_norm, left(v_nombre, 90), v_sobra, p_fecha_pago, btrim(p_metodo), nullif(left(btrim(coalesce(p_referencia, '')), 80), ''),
      nullif(left(btrim(coalesce(p_nota, '')), 200), ''), g.id, auth.uid(), coalesce((select nombre from web.perfiles where id = auth.uid()), ''))
    returning * into a;
  end if;
  return jsonb_build_object('pago', case when g.id is not null then to_jsonb(g) end, 'anticipo', case when a.id is not null then to_jsonb(a) end);
end;
$$;

-- Paga con el saldo a favor los viajes pendientes, del más viejo al más nuevo
create or replace function web.llen_usar_favor(p_empresa_norm text) returns web.llen_pagos_credito
language plpgsql security definer set search_path = '' as $$
declare v_norm text := web.llen_norm_empresa(p_empresa_norm); v_ids text[]; v_debe numeric; v_favor bigint; v_falta bigint; v_toma bigint; v_de jsonb := '[]'::jsonb; x record; g web.llen_pagos_credito;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || v_norm, 0));
  v_favor := web.llen_saldo_favor(v_norm);
  select array_agg(d.id), sum(d.valor - d.abonado) into v_ids, v_debe from web.llen_despachos d
    where d.modo = 'Crédito' and d.pago_credito_id is null and web.llen_norm_empresa(d.empresa) = v_norm;
  if v_favor <= 0 then raise exception 'SIN_FAVOR'; end if;
  if v_ids is null or v_debe <= 0 then raise exception 'SIN_DEUDA'; end if;
  v_falta := least(v_favor, v_debe);
  perform set_config('web.interno', 'si', true);
  g := web.llen_pagar_viajes(v_norm, v_ids, web.llen_hoy(), 'Saldo a favor', null, null, v_debe, v_falta);
  perform set_config('web.interno', '', true);
  for x in select id, valor - usado as queda from web.llen_anticipos where empresa_norm = v_norm and estado = 'activo' and usado < valor order by fecha_pago, registrado_en, id for update loop
    exit when v_falta = 0;
    v_toma := least(v_falta, x.queda);
    update web.llen_anticipos set usado = usado + v_toma where id = x.id;
    v_de := v_de || jsonb_build_object('id', x.id, 'valor', v_toma); v_falta := v_falta - v_toma;
  end loop;
  update web.llen_pagos_credito set anticipos = v_de where id = g.id returning * into g;
  return g;
end;
$$;

create or replace function web.llen_anular_anticipo(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare a web.llen_anticipos; v text := left(btrim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into a from web.llen_anticipos where id = p_id;
  if a.id is null then raise exception 'NO_EXISTE'; end if;
  perform pg_advisory_xact_lock(hashtextextended('llen_pago_credito:' || a.empresa_norm, 0));
  select * into a from web.llen_anticipos where id = p_id for update;
  if a.estado <> 'activo' then raise exception 'YA_ANULADO'; end if;
  if a.usado > 0 then raise exception 'ANTICIPO_USADO'; end if;
  update web.llen_anticipos set estado = 'anulado', motivo_anulacion = v where id = p_id;
  perform web.turnos_anotar('llenadero', 'saldo a favor anulado', a.empresa, v, to_jsonb(a), null);
end;
$$;

-- Nota de ajuste: baja la deuda de los viajes marcados sin que haya entrado plata. Sirve para corregir algo de un mes ya cerrado
create or replace function web.llen_nota_ajuste(p_empresa_norm text, p_ids text[], p_esperado numeric, p_valor numeric, p_motivo text) returns web.llen_pagos_credito
language plpgsql security definer set search_path = '' as $$
declare g web.llen_pagos_credito; v text := left(btrim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  perform set_config('web.interno', 'si', true);
  g := web.llen_pagar_viajes(p_empresa_norm, p_ids, web.llen_hoy(), 'Nota de ajuste', null, v, p_esperado, p_valor);
  perform set_config('web.interno', '', true);
  perform web.turnos_anotar('llenadero', 'nota de ajuste', g.empresa, v, null, to_jsonb(g) - 'detalle');
  return g;
end;
$$;

-- Lo del detalle de siempre, más el saldo a favor y las fotos de los pagos
create or replace function web.llen_ficha_empresa(p_empresa_norm text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_norm text := web.llen_norm_empresa(p_empresa_norm);
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  return web.llen_detalle_empresa(p_empresa_norm) || jsonb_build_object('favor', web.llen_saldo_favor(v_norm),
    'anticipos', (select coalesce(jsonb_agg(to_jsonb(a) order by a.fecha_pago desc, a.registrado_en desc), '[]'::jsonb) from web.llen_anticipos a where a.empresa_norm = v_norm),
    'soportes', (select coalesce(jsonb_object_agg(g.id, g.soporte), '{}'::jsonb) from web.llen_pagos_credito g where g.empresa_norm = v_norm and g.soporte is not null));
end;
$$;

-- Deja puesta la foto que se acaba de subir. p_tipo: consignacion | pago | anticipo
create or replace function web.llen_poner_soporte(p_tipo text, p_id text, p_ruta text) returns void
language plpgsql security definer set search_path = '' as $$
declare tab text := case p_tipo when 'consignacion' then 'llen_consignaciones' when 'pago' then 'llen_pagos_credito' when 'anticipo' then 'llen_anticipos' end; k jsonb; v_jefe boolean := web.es_jefe('llenadero');
begin
  if not web.llen_puede() or tab is null or (p_tipo <> 'consignacion' and not v_jefe) then raise exception 'SIN_PERMISO'; end if;
  if p_ruta is null or p_ruta !~ '^(consignaciones|pagos)/[A-Za-z0-9-]{1,90}\.(jpg|webp)$'
    or not exists (select 1 from storage.objects o where o.bucket_id = 'llen-comprobantes' and o.name = p_ruta and o.owner_id = auth.uid()::text) then raise exception 'FOTO_NO_VALIDA'; end if;
  execute format('select to_jsonb(t) from web.%I t where t.id::text = $1 for update', tab) into k using p_id;
  if k is null then raise exception 'NO_EXISTE'; end if;
  if not v_jefe and k->>'creado_por' is distinct from auth.uid()::text then raise exception 'SIN_PERMISO'; end if;
  if k->>'soporte' = p_ruta then return; end if;
  -- Ya verificada: la foto que miró el administrador no se cambia por otra
  if k->>'soporte' is not null and not web.es_admin() and (p_tipo <> 'consignacion' or k->>'estado' <> 'pendiente') then raise exception 'FOTO_YA_ESTA'; end if;
  execute format('update web.%I t set soporte = $2, soporte_en = now() where t.id::text = $1', tab) using p_id, p_ruta;
  -- La misma transferencia cubre el pago y lo que sobró
  if p_tipo = 'pago' then update web.llen_anticipos set soporte = p_ruta, soporte_en = now() where pago_id = p_id::bigint and soporte is null; end if;
  if k->>'soporte' is not null then perform web.turnos_anotar('llenadero', 'foto cambiada', p_tipo || ' ' || coalesce(k->>'numero', p_id), null, jsonb_build_object('foto', k->'soporte'), jsonb_build_object('foto', p_ruta)); end if;
end;
$$;

-- ============================================================
-- 7 · Hoja del mes y cierre
-- ============================================================
-- Efectivo de turnos que faltaba por consignar al terminar ese día
create or replace function web.llen_saldos_al(p_dia date) returns table (turno text, persona uuid, saldo bigint)
language sql stable security definer set search_path = '' as $$
  select t.id, coalesce(t.saldo_de, t.abierto_por), greatest(0, coalesce(t.neto, (web.llen_caja(t.id)->>'debe')::bigint) + coalesce(t.ajuste, 0)
      - coalesce((select sum(k.valor - k.saldo_anterior) from web.llen_consignaciones k where k.turno_id = t.id and not k.anulado and (k.creado_en at time zone 'America/Bogota')::date <= p_dia), 0)
      - coalesce((select sum(a.valor) from web.turnos_abonos_saldo a join web.llen_consignaciones k on k.id = a.consignacion_id and not k.anulado
          where a.punto = 'llenadero' and a.turno_id = t.id and (k.creado_en at time zone 'America/Bogota')::date <= p_dia), 0))::bigint
  from web.llen_turnos t
  where t.fecha <= p_dia and t.id not like 'hist-%' and (t.saldo_de is not null or t.cerrado_en is null) and not web.turnos_persona_admin(t.abierto_por);
$$;

create or replace function web.llen_hoja_mes(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a date := date_trunc('month', p_mes::timestamp)::date; b date; c web.llen_meses;
  v_antes bigint; v_falta bigint; v_ef bigint; v_gas bigint; v_adm bigint; v_con bigint; v_cobro numeric; r jsonb;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if a is null or a < date '2020-01-01' or a > web.llen_hoy() then raise exception 'FECHA_NO_VALIDA'; end if;
  b := (a + interval '1 month')::date - 1;
  select * into c from web.llen_meses where mes = a;
  select coalesce(sum(saldo), 0) into v_antes from web.llen_saldos_al(a - 1);
  select coalesce(sum(saldo), 0) into v_falta from web.llen_saldos_al(b);
  select coalesce(sum((x.c->>'efectivo')::bigint), 0), coalesce(sum((x.c->>'gastos')::bigint), 0) into v_ef, v_gas
    from (select web.llen_caja(t.id) c from web.llen_turnos t where t.fecha between a and b and t.id not like 'hist-%' and (t.neto is not null or t.cerrado_en is null)) x;
  select coalesce(sum(valor), 0) into v_adm from web.llen_despachos where fecha between a and b and modo = 'Contado' and coalesce(medio, 'Efectivo') <> 'Transferencia' and (por_admin or turno_id like 'hist-adm-%');
  select coalesce(sum(valor), 0) into v_con from web.llen_consignaciones where not anulado and (creado_en at time zone 'America/Bogota')::date between a and b;
  select coalesce(sum(valor_total), 0) into v_cobro from web.llen_recaudo where estado = 'activo' and fecha_pago between a and b;

  r := jsonb_build_object('mes', a, 'antes', v_antes, 'efectivo', v_ef, 'gastos', v_gas, 'consignado', v_con, 'falta', v_falta,
    'otros', v_falta - (v_antes + v_ef - v_gas - v_con), -- ajustes de saldo y sobrantes: con esto la cuenta siempre cierra
    'administracion', v_adm, 'cobrado', v_cobro,
    'quien', (select coalesce(jsonb_agg(jsonb_build_object('nombre', q.nombre, 'valor', q.valor) order by q.valor desc), '[]'::jsonb)
      from (select coalesce(p.nombre, 'Sin nombre') nombre, sum(s.saldo)::bigint valor from web.llen_saldos_al(b) s left join web.perfiles p on p.id = s.persona group by 1 having sum(s.saldo) > 0) q),
    'consignaciones', (select coalesce(jsonb_agg(web.turnos_consig_json('llenadero', to_jsonb(k)) - 'foto' order by k.creado_en, k.numero), '[]'::jsonb)
      from web.llen_consignaciones k where (k.creado_en at time zone 'America/Bogota')::date between a and b),
    'pagos', (select coalesce(jsonb_agg(x.j order by x.f, x.n), '[]'::jsonb) from (
        select g.fecha_pago f, g.numero n, jsonb_build_object('tipo', 'pago', 'id', g.id, 'numero', g.numero, 'fecha', g.fecha_pago, 'empresa', g.empresa, 'metodo', g.metodo, 'referencia', g.referencia, 'nota', g.nota,
          'valor', g.valor_total, 'soporte', g.soporte, 'estado', g.estado, 'motivo', g.motivo_anulacion, 'viajes', jsonb_array_length(g.detalle), 'clase', g.tipo,
          'desde', (select min(e->>'fecha') from jsonb_array_elements(g.detalle) e), 'hasta', (select max(e->>'fecha') from jsonb_array_elements(g.detalle) e),
          'interno', g.metodo in ('Saldo a favor', 'Nota de ajuste')) j
          from web.llen_pagos_credito g where g.fecha_pago between a and b
        union all
        select t.fecha_pago, 9e15::bigint, jsonb_build_object('tipo', 'anticipo', 'id', t.id, 'fecha', t.fecha_pago, 'empresa', t.empresa, 'metodo', t.metodo, 'referencia', t.referencia, 'nota', t.nota,
          'valor', t.valor, 'soporte', t.soporte, 'estado', t.estado, 'motivo', t.motivo_anulacion, 'interno', false)
          from web.llen_anticipos t where t.fecha_pago between a and b) x),
    'turnos_abiertos', (select count(*) from web.llen_turnos where fecha between a and b and cerrado_en is null),
    'medidor', (select coalesce(jsonb_agg(jsonb_build_object('fecha', m.fecha, 'nombre', m.operador, 'cerro', m.antes, 'abrio', m.ini) order by m.abierto_en), '[]'::jsonb)
      from (select t.fecha, t.operador, t.ini, t.abierto_en, lag(t.fin) over (order by t.abierto_en) antes from web.llen_turnos t
        where t.id not like 'hist-%' and t.fecha between a - 31 and b and (t.ini is not null or t.fin is not null)) m
      where m.fecha >= a and m.antes is not null and m.ini is not null and m.ini <> m.antes),
    'anulados', (select coalesce(jsonb_agg(jsonb_build_object('fecha', n.fecha, 'hora', n.despacho->'creado_en', 'numero', n.despacho->'numero', 'placa', n.despacho->'placa', 'empresa', n.despacho->'empresa', 'm3', n.despacho->'m3', 'modo', n.despacho->'modo',
        'valor', n.despacho->'valor', 'vendio', n.despacho->'operador', 'motivo', n.motivo, 'anulo', n.anulo, 'cuando', n.anulado_en) order by n.anulado_en), '[]'::jsonb)
      from web.llen_anulados n where n.fecha between a and b),
    'cambios', (select coalesce(jsonb_agg(jsonb_build_object('cuando', h.creado_en, 'quien', h.quien_nombre, 'accion', h.accion, 'referencia', h.referencia, 'motivo', h.motivo, 'antes', h.antes, 'despues', h.despues) order by h.creado_en desc), '[]'::jsonb)
      from (select * from web.llen_auditoria h where (h.creado_en at time zone 'America/Bogota')::date between a and b and h.accion not like 'consignación%' and h.accion not in ('despacho de administrador: nuevo', 'despacho de administrador: borrado')
        order by h.creado_en desc limit 300) h),
    'cierre', case when c.mes is not null then jsonb_build_object('nombre', c.cerrado_nombre, 'cuando', c.cerrado_en) end);
  -- Mes cerrado: las cifras son las que quedaron al cerrar
  return r || coalesce(c.resumen, '{}'::jsonb);
end;
$$;

create or replace function web.llen_confirmar_varias(p_ids text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare x text; n int := 0;
begin
  if not web.es_admin() then raise exception 'SIN_PERMISO'; end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then raise exception 'VALOR_NO_VALIDO'; end if;
  for x in select distinct u from unnest(p_ids) u order by u loop perform web.turnos_verificar('llenadero', x, 'confirmada', ''); n := n + 1; end loop;
  return n;
end;
$$;

create or replace function web.llen_cerrar_mes(p_mes date) returns void
language plpgsql security definer set search_path = '' as $$
declare a date := date_trunc('month', p_mes::timestamp)::date; b date := (date_trunc('month', p_mes::timestamp) + interval '1 month')::date - 1; h jsonb;
begin
  if not web.es_admin() then raise exception 'SOLO_ADMIN'; end if;
  if a is null then raise exception 'FECHA_NO_VALIDA'; end if;
  perform pg_advisory_xact_lock(hashtextextended('llen_mes', 0));
  if web.llen_mes_cerrado(a) then return; end if;
  -- Las ventas sin señal del último turno se reciben hasta 12 horas después
  if now() < ((b + 1)::timestamp + interval '12 hours') at time zone 'America/Bogota' then raise exception 'MES_SIN_TERMINAR'; end if;
  if exists (select 1 from web.llen_turnos where fecha between a and b and cerrado_en is null) then raise exception 'MES_CON_TURNO'; end if;
  if exists (select 1 from web.llen_consignaciones where estado = 'pendiente' and (creado_en at time zone 'America/Bogota')::date between a and b) then raise exception 'MES_POR_VERIFICAR'; end if;
  h := web.llen_hoja_mes(a);
  insert into web.llen_meses (mes, cerrado_por, cerrado_nombre, resumen)
  values (a, auth.uid(), coalesce((select nombre from web.perfiles where id = auth.uid()), ''),
    jsonb_build_object('antes', h->'antes', 'efectivo', h->'efectivo', 'gastos', h->'gastos', 'consignado', h->'consignado', 'otros', h->'otros', 'falta', h->'falta', 'quien', h->'quien', 'administracion', h->'administracion', 'cobrado', h->'cobrado',
      'cartera', (select coalesce(sum(valor - abonado), 0) from web.llen_despachos where modo = 'Crédito' and fecha <= b)));
  perform web.turnos_anotar('llenadero', 'mes cerrado', to_char(a, 'YYYY-MM'), null, null, null);
end;
$$;

create or replace function web.llen_reabrir_mes(p_mes date, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare a date := date_trunc('month', p_mes::timestamp)::date; v text := left(btrim(coalesce(p_motivo, '')), 200); m web.llen_meses;
begin
  if not web.es_admin() then raise exception 'SOLO_ADMIN'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  delete from web.llen_meses where mes = a returning * into m;
  if m.mes is not null then perform web.turnos_anotar('llenadero', 'mes reabierto', to_char(a, 'YYYY-MM'), v, to_jsonb(m), null); end if;
end;
$$;

-- ============================================================
-- 8 · Cobros de hoy, cartera y extracto
-- ============================================================
create or replace function web.llen_cartera() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h date := web.llen_hoy();
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  return (with d as (
    select web.llen_norm_empresa(x.empresa) n, x.fecha, x.valor - x.abonado debe from web.llen_despachos x where x.modo = 'Crédito' and x.pago_credito_id is null and x.valor > x.abonado
  ), s as (
    select n, sum(debe) saldo, coalesce(sum(debe) filter (where fecha >= h), 0) hoy, coalesce(sum(debe) filter (where fecha = h - 1), 0) ayer, count(*) filter (where fecha = h - 1) viajes_ayer,
      coalesce(sum(debe) filter (where fecha < h - 1), 0) antes, min(fecha) desde,
      coalesce(sum(debe) filter (where fecha > h - 15), 0) d0, coalesce(sum(debe) filter (where fecha between h - 30 and h - 15), 0) d15, coalesce(sum(debe) filter (where fecha < h - 30), 0) d30
    from d group by n
  ), f as (
    select empresa_norm n, sum(valor - usado) favor from web.llen_anticipos where estado = 'activo' and usado < valor group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('empresa_norm', n, 'empresa', coalesce(web.llen_nombre_empresa(n), n), 'telefono', c.telefono, 'correo', c.correo,
      'saldo', coalesce(s.saldo, 0), 'hoy', coalesce(s.hoy, 0), 'ayer', coalesce(s.ayer, 0), 'viajes_ayer', coalesce(s.viajes_ayer, 0), 'antes', coalesce(s.antes, 0), 'desde', s.desde,
      'd0', coalesce(s.d0, 0), 'd15', coalesce(s.d15, 0), 'd30', coalesce(s.d30, 0), 'favor', coalesce(f.favor, 0),
      'ultimo_pago', (select max(r.fecha_pago) from web.llen_recaudo r where r.empresa_norm = n and r.estado = 'activo')) order by coalesce(s.saldo, 0) desc, n), '[]'::jsonb)
  from s full join f using (n) left join web.llen_clientes c on c.nombre_norm = n and c.activo);
end;
$$;

-- Saldo anterior + compras − pagos = saldo final. Se cuenta hacia atrás desde lo que debe hoy, para que siempre coincida con la deuda.
-- El saldo a favor resta (puede dar negativo)
create or replace function web.llen_extracto(p_empresa_norm text, p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_norm text := web.llen_norm_empresa(p_empresa_norm); v jsonb;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if v_norm = '' then raise exception 'EMPRESA_NO_VALIDA'; end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then raise exception 'FECHA_NO_VALIDA'; end if;
  with d as (
    select x.fecha, x.m3, x.valor, x.abonado, x.placa from web.llen_despachos x where x.modo = 'Crédito' and web.llen_norm_empresa(x.empresa) = v_norm
  ), mov as (
    select fecha, 1 orden, 0::bigint numero, sum(valor)::numeric compra, 0::numeric pago, jsonb_build_object('tipo', 'viajes', 'viajes', count(*), 'm3', sum(m3), 'placas', (select jsonb_agg(distinct web.llen_norm_placa(z.placa)) from d z where z.fecha = d.fecha)) j from d group by fecha
    union all
    select g.fecha_pago, 2, g.numero, 0, g.valor_total, jsonb_build_object('tipo', case when g.metodo = 'Nota de ajuste' then 'nota' else 'pago' end, 'numero', g.numero, 'metodo', g.metodo, 'referencia', g.referencia, 'nota', g.nota)
      from web.llen_pagos_credito g where g.empresa_norm = v_norm and g.estado = 'activo' and g.metodo <> 'Saldo a favor'
    union all
    select a.fecha_pago, 3, 0, 0, a.valor, jsonb_build_object('tipo', 'anticipo', 'metodo', a.metodo, 'referencia', a.referencia) from web.llen_anticipos a where a.empresa_norm = v_norm and a.estado = 'activo'
  ), t as (
    select (select coalesce(sum(valor - abonado), 0) from d) - web.llen_saldo_favor(v_norm) - coalesce((select sum(compra - pago) from mov where fecha > p_hasta), 0) as fin,
      coalesce((select sum(compra) from mov where fecha between p_desde and p_hasta), 0) as compras, coalesce((select sum(pago) from mov where fecha between p_desde and p_hasta), 0) as pagos
  )
  select jsonb_build_object('empresa', coalesce(web.llen_nombre_empresa(v_norm), v_norm), 'desde', p_desde, 'hasta', p_hasta,
    'anterior', t.fin - t.compras + t.pagos, 'compras', t.compras, 'pagos', t.pagos, 'final', t.fin,
    'movimientos', (select coalesce(jsonb_agg(m.j || jsonb_build_object('fecha', m.fecha, 'compra', m.compra, 'pago', m.pago) order by m.fecha, m.orden, m.numero), '[]'::jsonb) from mov m where m.fecha between p_desde and p_hasta))
  into v from t;
  return v;
end;
$$;

-- ============================================================
-- 9 · Permisos
-- ============================================================
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'web' and p.proname in ('llen_hoy', 'turnos_consig_json', 'llen_mes_cerrado', 'llen_despacho_borrado', 'llen_anular_despacho', 'llen_valor_esperado', 'llen_despacho_control', 'llen_despacho_cambio', 'llen_placa_control',
      'llen_config_cambio', 'llen_mes_candado', 'llen_consig_candado', 'llen_pago_control', 'llen_saldo_favor', 'llen_registrar_pago', 'llen_usar_favor', 'llen_anular_anticipo', 'llen_nota_ajuste', 'llen_ficha_empresa',
      'llen_poner_soporte', 'llen_saldos_al', 'llen_hoja_mes', 'llen_confirmar_varias', 'llen_cerrar_mes', 'llen_reabrir_mes', 'llen_cartera', 'llen_extracto') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname in ('llen_anular_despacho', 'llen_registrar_pago', 'llen_usar_favor', 'llen_anular_anticipo', 'llen_nota_ajuste', 'llen_ficha_empresa', 'llen_poner_soporte', 'llen_hoja_mes', 'llen_confirmar_varias',
      'llen_cerrar_mes', 'llen_reabrir_mes', 'llen_cartera', 'llen_extracto') then
      execute format('grant execute on function %s to authenticated', f.firma);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'la carpeta de fotos es privada' as que, exists (select 1 from storage.buckets where id = 'llen-comprobantes' and not public) as bien
union all select 'las cifras usan el recaudo nuevo', pg_get_functiondef('web.llen_estadisticas_periodo(text,date,text)'::regprocedure) like '%web.llen_recaudo%'
  and pg_get_functiondef('web.inicio_llenadero(date,date,date)'::regprocedure) like '%web.llen_recaudo%'
union all select 'lo borrado queda guardado', exists (select 1 from pg_trigger where tgname = 'trg_llen_despachos_borrado')
union all select 'el público no entra', not has_function_privilege('anon', 'web.llen_hoja_mes(date)', 'EXECUTE') and not has_table_privilege('anon', 'web.llen_recaudo', 'SELECT')
union all select 'nadie cambia los meses por fuera', not has_table_privilege('authenticated', 'web.llen_meses', 'INSERT') and not has_table_privilege('authenticated', 'web.llen_anticipos', 'INSERT');
