-- ============================================================
-- Servisol Group · EDS Servi 10: pagos persona por persona, préstamos con saldo y enlace del comprobante.
-- Ejecutar DESPUÉS del 109, en Supabase > SQL Editor > New query > Run. Se puede repetir sin dañar ni borrar datos.
--
--   · s10_nom_pagos: el pago de una persona en una quincena, con la liquidación tal como se pagó (ya no cambia).
--     Mientras exista, no se cambian sus casillas del cuadro ni sus otros pagos y descuentos de esa quincena.
--     Solo el administrador lo anula, con motivo: vuelve a quedar pendiente y se devuelve la cuota del préstamo.
--   · s10_prestamos: la cuota se descuenta al marcar el pago, hasta terminar el saldo.
--   · s10_nom_enlaces: el trabajador abre su comprobante con el enlace y su cédula (90 días, 10 intentos), como en Nómina (52 y 54).
-- ============================================================
begin;

alter table web.s10_bomberos add column if not exists correo text not null default '' check (length(correo) <= 120);

create table if not exists web.s10_nom_pagos (
  id          uuid primary key default gen_random_uuid(),
  bombero_id  uuid not null references web.s10_bomberos(id),
  anio        smallint not null check (anio between 2027 and 2100),
  mes         smallint not null check (mes between 1 and 12),
  quincena    smallint not null check (quincena in (1, 2)),
  snapshot    jsonb not null,
  neto        bigint not null check (neto >= 0),
  fecha_pago  date not null,
  metodo_pago text not null check (metodo_pago in ('Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo')),
  pagado_por  uuid,
  pagado_por_nombre text,
  creado_en   timestamptz not null default now(),
  unique (bombero_id, anio, mes, quincena)
);
create index if not exists s10_nom_pagos_q on web.s10_nom_pagos (anio, mes, quincena);

create table if not exists web.s10_prestamos (
  id          uuid primary key default gen_random_uuid(),
  bombero_id  uuid not null references web.s10_bomberos(id),
  concepto    text not null check (length(concepto) between 2 and 80),
  valor       bigint not null check (valor between 1 and 99999999),
  cuota       bigint not null check (cuota >= 1 and cuota <= valor),
  saldo       bigint not null check (saldo >= 0 and saldo <= valor),
  fecha       date not null,                    -- se descuenta desde la quincena de esta fecha
  activo      boolean not null default true,
  terminado_motivo text,                        -- si se terminó a mano antes de pagarlo todo
  creado_por  uuid,
  creado_en   timestamptz not null default now()
);
create index if not exists s10_prestamos_bombero on web.s10_prestamos (bombero_id);

create table if not exists web.s10_nom_enlaces (
  token        uuid primary key default gen_random_uuid(),
  pago_id      uuid not null unique references web.s10_nom_pagos(id) on delete cascade,
  vence        timestamptz not null,
  intentos     smallint not null default 0,
  firma        text,
  firma_nombre text,
  creado_en    timestamptz not null default now()
);

-- Los jefes de Servi 10 leen pagos y préstamos; los enlaces no los lee nadie. Solo se escribe con las funciones de abajo
alter table web.s10_nom_pagos   enable row level security;
alter table web.s10_prestamos   enable row level security;
alter table web.s10_nom_enlaces enable row level security;
drop policy if exists s10_nom_pagos_leer on web.s10_nom_pagos;
create policy s10_nom_pagos_leer on web.s10_nom_pagos for select to authenticated using (web.es_jefe('servi10'));
drop policy if exists s10_prestamos_leer on web.s10_prestamos;
create policy s10_prestamos_leer on web.s10_prestamos for select to authenticated using (web.es_jefe('servi10'));
revoke all on web.s10_nom_pagos, web.s10_prestamos, web.s10_nom_enlaces from public, anon, authenticated;
grant select on web.s10_nom_pagos, web.s10_prestamos to authenticated;

-- ---------- Lo pagado no se cambia ----------
create or replace function web.s10_q_pagada(p_bombero uuid, f date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.s10_nom_pagos g where g.bombero_id = p_bombero
    and g.anio = extract(year from f) and g.mes = extract(month from f) and g.quincena = case when extract(day from f) <= 15 then 1 else 2 end);
$$;

-- La misma del 37, y además la persona ya pagada
create or replace function web.s10_cuadro_bloqueo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and web.s10_q_cerrada(old.fecha) then raise exception 'QUINCENA_CERRADA'; end if;
  if tg_op in ('INSERT', 'UPDATE') and web.s10_q_cerrada(new.fecha) then raise exception 'QUINCENA_CERRADA'; end if;
  if tg_op in ('UPDATE', 'DELETE') and web.s10_q_pagada(old.bombero_id, old.fecha) then raise exception 'PAGO_HECHO'; end if;
  if tg_op in ('INSERT', 'UPDATE') and web.s10_q_pagada(new.bombero_id, new.fecha) then raise exception 'PAGO_HECHO'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function web.s10_novedad_bloqueo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r web.s10_nom_novedades;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if exists (select 1 from web.s10_nom_pagos g where g.bombero_id = r.bombero_id and g.anio = r.anio and g.mes = r.mes and g.quincena = r.quincena) then
    raise exception 'PAGO_HECHO';
  end if;
  return r;
end $$;
drop trigger if exists s10_novedad_bloqueo on web.s10_nom_novedades;
create trigger s10_novedad_bloqueo before insert or update or delete on web.s10_nom_novedades
  for each row execute function web.s10_novedad_bloqueo();

-- ---------- Marcar pagado ----------
-- p: {bombero_id, anio, mes, quincena, fecha_pago, metodo_pago, snapshot}. La liquidación llega de la app, como al cerrar la quincena;
-- aquí se revisa que sume y que las cuotas de préstamo sean de esa persona y no pasen del saldo.
create or replace function web.s10_marcar_pagado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s jsonb := p->'snapshot'; v_b uuid; v_a smallint; v_m smallint; v_q smallint; v_fecha date; v_neto bigint; v_suma bigint := 0;
  v_hoy date := (now() at time zone 'America/Bogota')::date; v_lista jsonb := '[]'::jsonb; x jsonb; pr web.s10_prestamos; v_valor bigint; v_id uuid;
begin
  if not coalesce(web.es_jefe('servi10'), false) then raise exception 'SIN_PERMISO'; end if;
  begin
    v_b := (p->>'bombero_id')::uuid; v_a := (p->>'anio')::smallint; v_m := (p->>'mes')::smallint; v_q := (p->>'quincena')::smallint;
    v_fecha := nullif(p->>'fecha_pago', '')::date; v_neto := (s->>'neto')::bigint;
  exception when others then raise exception 'DATOS_NO_VALIDOS'; end;
  if v_b is null or v_neto is null or v_a is null or v_m is null or v_q is null or v_m not between 1 and 12 or v_q not in (1, 2)
    or s->>'bombero_id' is distinct from v_b::text then raise exception 'DATOS_NO_VALIDOS'; end if;
  if v_fecha is null or v_fecha > v_hoy then raise exception 'FECHA_PAGO'; end if;
  if make_date(v_a, v_m, case v_q when 1 then 1 else 16 end) > v_hoy then raise exception 'AUN_NO_EMPIEZA'; end if;
  if v_neto < 0 then raise exception 'NETO_NO_VALIDO'; end if;
  if coalesce((s->>'total_pagos')::bigint - (s->>'total_desc')::bigint, -1) <> v_neto then raise exception 'DATOS_NO_VALIDOS'; end if;

  perform 1 from web.s10_bomberos b where b.id = v_b for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if exists (select 1 from web.s10_nom_pagos g where g.bombero_id = v_b and g.anio = v_a and g.mes = v_m and g.quincena = v_q) then raise exception 'YA_PAGADO'; end if;

  for x in select * from jsonb_array_elements(coalesce(s->'prestamos', '[]'::jsonb)) loop
    v_valor := coalesce((x->>'valor')::bigint, 0);
    select * into pr from web.s10_prestamos where id = (x->>'id')::uuid and bombero_id = v_b and activo for update;
    if pr.id is null or v_valor < 1 or v_valor > pr.saldo then raise exception 'PRESTAMO_MAYOR'; end if;
    update web.s10_prestamos set saldo = saldo - v_valor, activo = saldo - v_valor > 0 where id = pr.id;
    v_suma := v_suma + v_valor;
    v_lista := v_lista || jsonb_build_object('id', pr.id, 'concepto', pr.concepto, 'valor', v_valor, 'saldo', pr.saldo - v_valor);
  end loop;
  if v_suma <> coalesce((s->>'prestamo')::bigint, 0) then raise exception 'DATOS_NO_VALIDOS'; end if;

  insert into web.s10_nom_pagos (bombero_id, anio, mes, quincena, snapshot, neto, fecha_pago, metodo_pago, pagado_por, pagado_por_nombre)
  values (v_b, v_a, v_m, v_q, s || jsonb_build_object('prestamos', v_lista), v_neto, v_fecha, p->>'metodo_pago', auth.uid(),
    (select nombre from web.perfiles where id = auth.uid()))
  returning id into v_id;
  perform web.s10_anotar('pagar_nomina', v_b::text, null, null, jsonb_build_object('pago', v_id, 'quincena', format('%s-%s-Q%s', v_a, v_m, v_q), 'neto', v_neto));
  return v_id;
exception
  when unique_violation then raise exception 'YA_PAGADO';
  when check_violation or not_null_violation then raise exception 'DATOS_NO_VALIDOS';
end $$;

-- Anular: solo el administrador. Devuelve las cuotas a los préstamos
create or replace function web.s10_anular_pago(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v web.s10_nom_pagos; x jsonb;
begin
  if not coalesce(web.es_admin(), false) then raise exception 'SOLO_ADMIN'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  delete from web.s10_nom_pagos where id = p_id returning * into v;
  if v.id is null then raise exception 'NO_EXISTE'; end if;
  for x in select * from jsonb_array_elements(coalesce(v.snapshot->'prestamos', '[]'::jsonb)) loop
    update web.s10_prestamos set saldo = least(valor, saldo + (x->>'valor')::bigint), activo = terminado_motivo is null where id = (x->>'id')::uuid;
  end loop;
  perform web.s10_anotar('anular_pago_nomina', v.bombero_id::text, trim(p_motivo), to_jsonb(v), null);
end $$;

-- ---------- Préstamos ----------
-- p: {bombero_id, concepto, valor, cuota, fecha} para uno nuevo; {id, cuota} para cambiar la cuota
create or replace function web.s10_guardar_prestamo(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v web.s10_prestamos; v_antes jsonb; v_valor bigint; v_cuota bigint := web.s10_valor(p->>'cuota');
begin
  if not coalesce(web.es_jefe('servi10'), false) then raise exception 'SIN_PERMISO'; end if;
  if v_id is not null then
    select to_jsonb(r) into v_antes from web.s10_prestamos r where r.id = v_id and r.activo for update;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    if v_cuota < 1 or v_cuota > (v_antes->>'saldo')::bigint then raise exception 'CUOTA_NO_VALIDA'; end if;
    update web.s10_prestamos set cuota = v_cuota where id = v_id returning * into v;
  else
    v_valor := web.s10_valor(p->>'valor');
    if length(trim(coalesce(p->>'concepto', ''))) < 2 then raise exception 'FALTA_CONCEPTO'; end if;
    if v_valor < 1 then raise exception 'VALOR_NO_VALIDO'; end if;
    if v_cuota < 1 or v_cuota > v_valor then raise exception 'CUOTA_NO_VALIDA'; end if;
    insert into web.s10_prestamos (bombero_id, concepto, valor, cuota, saldo, fecha, creado_por)
    values ((p->>'bombero_id')::uuid, left(trim(p->>'concepto'), 80), v_valor, v_cuota, v_valor,
      coalesce(nullif(p->>'fecha', '')::date, (now() at time zone 'America/Bogota')::date), auth.uid())
    returning * into v;
  end if;
  perform web.s10_anotar(case when v_antes is null then 'crear_prestamo' else 'editar_prestamo' end, v.bombero_id::text, null, v_antes, to_jsonb(v));
  return v.id;
exception
  when check_violation or not_null_violation then raise exception 'VALOR_NO_VALIDO';
  when foreign_key_violation then raise exception 'NO_EXISTE';
end $$;

-- Deja de descontarse (lo pagó por fuera, se le perdonó o se registró por error)
create or replace function web.s10_terminar_prestamo(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v web.s10_prestamos;
begin
  if not coalesce(web.es_jefe('servi10'), false) then raise exception 'SIN_PERMISO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update web.s10_prestamos set activo = false, terminado_motivo = left(trim(p_motivo), 200) where id = p_id and activo returning * into v;
  if v.id is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('terminar_prestamo', v.bombero_id::text, trim(p_motivo), null, to_jsonb(v));
end $$;

-- ---------- Correo del empleado (para enviarle el comprobante) ----------
create or replace function web.s10_guardar_correo(p_id uuid, p_correo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes text; v text := lower(trim(coalesce(p_correo, '')));
begin
  if not coalesce(web.es_jefe('servi10'), false) then raise exception 'SIN_PERMISO'; end if;
  if v <> '' and (length(v) > 120 or v !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then raise exception 'CORREO_NO_VALIDO'; end if;
  select correo into v_antes from web.s10_bomberos where id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  update web.s10_bomberos set correo = v, actualizado_en = now() where id = p_id;
  perform web.s10_anotar('correo_bombero', p_id::text, null, jsonb_build_object('correo', v_antes), jsonb_build_object('correo', v));
end $$;

-- Una ficha con pagos o préstamos no se borra: se marca como retirada
create or replace function web.s10_eliminar_bombero(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_motivo text := trim(coalesce(p_motivo, ''));
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_motivo) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if exists (select 1 from web.s10_nom_pagos where bombero_id = p_id) or exists (select 1 from web.s10_prestamos where bombero_id = p_id) then
    raise exception 'TIENE_PAGOS';
  end if;
  delete from web.s10_bomberos b where b.id = p_id returning to_jsonb(b) into v_antes;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  perform web.s10_anotar('eliminar_bombero', p_id::text, v_motivo, v_antes, null);
end $$;

-- ---------- Enlace del comprobante ----------
create or replace function web.s10_enlace_certificado(p_pago uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_token uuid; v_firma text := web.mi_firma(); v_nombre text;
begin
  if not coalesce(web.es_jefe('servi10'), false) then raise exception 'SIN_PERMISO'; end if;
  if not exists (select 1 from web.s10_nom_pagos where id = p_pago and coalesce(snapshot->>'cedula', '') <> '') then raise exception 'NO_EXISTE'; end if;
  if v_firma is not null then select nombre into v_nombre from web.perfiles where id = auth.uid(); end if;
  insert into web.s10_nom_enlaces as x (pago_id, vence, firma, firma_nombre) values (p_pago, now() + interval '90 days', v_firma, v_nombre)
  on conflict (pago_id) do update set vence = excluded.vence, intentos = 0, firma = excluded.firma, firma_nombre = excluded.firma_nombre
  returning x.token into v_token;
  return v_token;
end $$;

-- Sin cuenta: código del enlace + cédula. Solo entrega lo que sale en el comprobante (sin número de cuenta)
create or replace function web.s10_ver_certificado(p_token uuid, p_cedula text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare x web.s10_nom_enlaces; r jsonb; v_ced text := regexp_replace(coalesce(p_cedula, ''), '[^0-9]', '', 'g');
begin
  select * into x from web.s10_nom_enlaces where token = p_token for update;
  if x.token is null or x.vence < now() then return jsonb_build_object('error', 'VENCIDO'); end if;
  if x.intentos >= 10 then return jsonb_build_object('error', 'BLOQUEADO'); end if;
  select jsonb_build_object('anio', g.anio, 'mes', g.mes, 'quincena', g.quincena, 'fecha_pago', g.fecha_pago, 'metodo_pago', g.metodo_pago,
      'snapshot', jsonb_build_object('nombre', g.snapshot->'nombre', 'cedula', g.snapshot->'cedula', 'cargo', g.snapshot->'cargo', 'puestos', '["servi10"]'::jsonb,
        'renglones', g.snapshot->'renglones', 'descuentos', g.snapshot->'total_desc', 'neto', g.neto),
      'firma', x.firma, 'firma_nombre', x.firma_nombre)
    into r from web.s10_nom_pagos g where g.id = x.pago_id and g.snapshot->>'cedula' = v_ced;
  if r is null then
    update web.s10_nom_enlaces set intentos = intentos + 1 where token = x.token;
    return jsonb_build_object('error', 'CEDULA');
  end if;
  update web.s10_nom_enlaces set intentos = 0 where token = x.token and intentos > 0;
  return r;
end $$;

revoke all on function web.s10_q_pagada(uuid, date), web.s10_cuadro_bloqueo(), web.s10_novedad_bloqueo() from public, anon, authenticated;
revoke all on function web.s10_marcar_pagado(jsonb), web.s10_anular_pago(uuid, text), web.s10_guardar_prestamo(jsonb), web.s10_terminar_prestamo(uuid, text),
  web.s10_guardar_correo(uuid, text), web.s10_eliminar_bombero(uuid, text), web.s10_enlace_certificado(uuid), web.s10_ver_certificado(uuid, text) from public, anon, authenticated;
grant execute on function web.s10_marcar_pagado(jsonb), web.s10_anular_pago(uuid, text), web.s10_guardar_prestamo(jsonb), web.s10_terminar_prestamo(uuid, text),
  web.s10_guardar_correo(uuid, text), web.s10_eliminar_bombero(uuid, text), web.s10_enlace_certificado(uuid) to authenticated;
grant execute on function web.s10_ver_certificado(uuid, text) to anon, authenticated;
commit;
notify pgrst, 'reload schema';

-- Las 4 filas deben decir true
select 'tablas protegidas' as que, (select bool_and(relrowsecurity) from pg_catalog.pg_class
  where oid in ('web.s10_nom_pagos'::regclass, 'web.s10_prestamos'::regclass, 'web.s10_nom_enlaces'::regclass)) as ok
union all select 'anónimo no lee pagos', not has_table_privilege('anon', 'web.s10_nom_pagos', 'select') and not has_table_privilege('anon', 'web.s10_prestamos', 'select')
union all select 'nadie lee los enlaces', not has_table_privilege('authenticated', 'web.s10_nom_enlaces', 'select')
union all select 'anónimo solo abre su comprobante', has_function_privilege('anon', 'web.s10_ver_certificado(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'web.s10_marcar_pagado(jsonb)', 'execute') and not has_function_privilege('anon', 'web.s10_enlace_certificado(uuid)', 'execute');
