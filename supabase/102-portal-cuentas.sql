-- ============================================================
-- Servisol Group · 102 · Portal de clientes, fase 2: el cliente ve sus servicios, viajes, deuda y abonos
-- Ejecutar DESPUÉS del 101, en Supabase > SQL Editor > New query > Run. Se puede repetir; no borra datos.
--
--   * El cliente solo mira. Qué empresa es sale de su sesión: nunca lo dice la página.
--   * Precios, deuda y abonos no salen del servidor hasta que un encargado de ese módulo apruebe la cuenta.
--   * Si le cambian la ficha, le quitan y le vuelven a poner el módulo, o le cambian el nombre a la ficha del
--     Llenadero, la aprobación se pierde y hay que revisarla otra vez.
--   * Lo que se debe no se guarda aquí: sale de las mismas cuentas que usan Servicios (97) y Llenadero (68 y 76).
--   * La fila «con sesión solo se llaman las 8 previstas» del 100 ya no aplica: ahora son 13 (se revisa abajo).
--   * Si vuelve a correr el 100, corra otra vez el 101 y este.
-- ============================================================
do $$ begin
  if to_regprocedure('web.portal_mi_vinculo(text)') is null or to_regprocedure('web.rem_cuenta_filas(uuid)') is null or to_regprocedure('web.llen_saldo_favor(text)') is null then raise exception 'Primero ejecute el 76, el 97 y el 100'; end if;
end $$;
begin;

-- ---------- 1. Quién aprobó mostrar la cuenta ----------
alter table web.portal_vinculos
  add column if not exists revisada_en timestamptz,
  add column if not exists revisada_por_nombre text not null default '',
  add column if not exists revisada_ficha text not null default ''; -- cómo se llamaba la ficha del Llenadero: sus viajes van por el nombre

create or replace function web.portal_vinculo_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.rem_cliente_id, new.llen_cliente_id) is distinct from (old.rem_cliente_id, old.llen_cliente_id) or new.activo is distinct from old.activo then
    new.revisada_en := null; new.revisada_por_nombre := ''; new.revisada_ficha := '';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_portal_vinculo_cambio on web.portal_vinculos;
create trigger trg_portal_vinculo_cambio before update on web.portal_vinculos for each row execute function web.portal_vinculo_cambio();

-- El nombre con que se buscan sus viajes. «Particular» y «Servicios» los comparten muchos carros: nunca son de un cliente
create or replace function web.portal_norma(p_llen uuid) returns text
language sql stable security definer set search_path = '' as $$
  select nombre_norm from web.llen_clientes where id = p_llen and nombre_norm not in ('', 'particular', 'entregas', 'servicios');
$$;

create or replace function web.portal_revisada(v web.portal_vinculos) returns boolean
language sql stable security definer set search_path = '' as $$
  select v.activo and v.revisada_en is not null and (v.modulo <> 'llenadero' or v.revisada_ficha = web.portal_norma(v.llen_cliente_id)) is true;
$$;

-- ---------- 2. La cuenta de una ficha ----------
-- La usan el cliente y el encargado que la revisa, para que los dos vean lo mismo. p_plata: si van los valores.
-- p_ver: todo, debe (lo que falta por pagar o no tiene precio) o abonos. De a 30.
create or replace function web.portal_cuenta_de(v web.portal_vinculos, p_plata boolean, p_ver text, p_saltar int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_filas jsonb; v_res jsonb; v_norm text; v_nombre text; n constant int := 30; s int := least(greatest(coalesce(p_saltar, 0), 0), 100000);
begin
  if p_ver is null or p_ver not in ('todo', 'debe', 'abonos') then raise exception 'VISTA_NO_VALIDA'; end if;
  if not p_plata and p_ver <> 'todo' then raise exception 'EN_REVISION'; end if;

  if v.modulo = 'entregas' then
    select nombre into v_nombre from web.rem_clientes where id = v.rem_cliente_id;
    if p_ver = 'abonos' then
      select jsonb_agg(to_jsonb(t) order by t.fecha desc, t.orden desc) into v_filas from (
        select g.fecha, g.valor, g.medio, g.referencia, r.numero, g.creado_en as orden from web.rem_pagos g left join web.rem_remisiones r on r.id = g.remision_id
        where g.cliente_id = v.rem_cliente_id and not g.anulado order by g.fecha desc, g.creado_en desc, g.id limit n + 1 offset s) t;
    elsif p_plata then
      select jsonb_agg(to_jsonb(t) order by t.fecha desc, t.numero desc nulls last, t.id) into v_filas from (
        select f.remision_id as id, r.numero, r.codigo_provisional as provisional, f.fecha, r.items, r.ciudad, r.placa, (r.foto_entrega_url is not null) as foto, f.valor, f.saldo, case when q.tipo = 'credito' then f.vence end as vence
        from web.rem_cuenta_filas(v.rem_cliente_id) f left join web.rem_remisiones r on r.id = f.remision_id left join web.rem_cuentas q on q.cliente_id = f.cliente_id
        where f.fecha is not null and (p_ver = 'todo' or f.saldo > 0 or f.valor is null) order by f.fecha desc, r.numero desc nulls last, f.remision_id limit n + 1 offset s) t;
    else
      select jsonb_agg(to_jsonb(t) order by t.fecha desc, t.numero desc nulls last, t.id) into v_filas from (
        select r.id, r.numero, r.codigo_provisional as provisional, (r.entregado_en at time zone 'America/Bogota')::date as fecha, r.items, r.ciudad, r.placa, (r.foto_entrega_url is not null) as foto
        from web.rem_remisiones r where r.cliente_id = v.rem_cliente_id and r.estado = 'vigente' order by 4 desc, r.numero desc nulls last, r.id limit n + 1 offset s) t;
    end if;
    if p_plata then select jsonb_build_object('debe', x -> 'debe', 'vencido', x -> 'vencido', 'favor', x -> 'favor', 'sin_precio', x -> 'sin_valor') into v_res from web.rem_cuenta_resumen(v.rem_cliente_id) x; end if;

  elsif v.modulo = 'llenadero' then
    select nombre into v_nombre from web.llen_clientes where id = v.llen_cliente_id;
    v_norm := web.portal_norma(v.llen_cliente_id);
    if p_ver = 'abonos' then
      select jsonb_agg(to_jsonb(t) order by t.fecha desc, t.orden desc) into v_filas from (
        select * from (
          select g.fecha_pago as fecha, g.valor_total as valor, g.metodo as medio, coalesce(g.referencia, '') as referencia, g.numero, g.registrado_en as orden from web.llen_pagos_credito g
            where g.empresa_norm = v_norm and g.estado = 'activo' and g.metodo <> 'Saldo a favor' -- esa plata ya salió cuando la entregaron
          union all
          select a.fecha_pago, a.valor, a.metodo, coalesce(a.referencia, ''), null, a.registrado_en from web.llen_anticipos a where a.empresa_norm = v_norm and a.estado = 'activo') u
        order by u.fecha desc, u.orden desc limit n + 1 offset s) t;
    else
      select jsonb_agg((to_jsonb(t) - 'orden') - case when p_plata then '{}'::text[] else array['valor', 'saldo'] end order by t.fecha desc, t.orden desc, t.id) into v_filas from (
        select d.id, d.numero, d.fecha, d.placa, d.m3, d.valor, d.valor - d.abonado as saldo, d.creado_en as orden from web.llen_despachos d
        where d.modo = 'Crédito' and d.entrega_id is null and web.llen_norm_empresa(d.empresa) = v_norm and (p_ver = 'todo' or d.valor > d.abonado) order by d.fecha desc, d.creado_en desc, d.id limit n + 1 offset s) t;
    end if;
    if p_plata then
      select jsonb_build_object('debe', coalesce(sum(d.valor - d.abonado), 0), 'vencido', 0, 'favor', web.llen_saldo_favor(v_norm), 'sin_precio', count(*) filter (where d.valor = 0)) into v_res
      from web.llen_despachos d where d.modo = 'Crédito' and d.entrega_id is null and web.llen_norm_empresa(d.empresa) = v_norm;
    end if;
  else raise exception 'MODULO_NO_DISPONIBLE';
  end if;

  v_filas := coalesce(v_filas, '[]');
  return jsonb_build_object('modulo', v.modulo, 'registrado_como', v_nombre, 'resumen', v_res, 'hay_mas', jsonb_array_length(v_filas) > n,
    'filas', (select coalesce(jsonb_agg(x order by i), '[]') from jsonb_array_elements(v_filas) with ordinality e(x, i) where i <= n));
end;
$$;

-- ---------- 3. Para el cliente ----------
create or replace function web.portal_cuenta(p_modulo text, p_ver text default 'todo', p_saltar int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v web.portal_vinculos := web.portal_mi_vinculo(p_modulo); si boolean := web.portal_revisada(v);
begin
  return web.portal_cuenta_de(v, si, p_ver, p_saltar) || jsonb_build_object('revisada', si);
end;
$$;

-- El mismo tiquete que recibió en papel (no lleva precios) y las rutas de su foto y su firma
create or replace function web.portal_tiquete(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v web.portal_vinculos := web.portal_mi_vinculo('entregas'); r web.rem_remisiones;
begin
  select * into r from web.rem_remisiones where id = p_id and cliente_id = v.rem_cliente_id and estado = 'vigente';
  if not found then raise exception 'NO_EXISTE'; end if;
  return jsonb_build_object('id', r.id, 'numero', r.numero, 'codigo_provisional', r.codigo_provisional, 'entregado_en', r.entregado_en, 'salio_en', r.salio_en, 'cliente', r.cliente, 'direccion', r.direccion, 'ciudad', r.ciudad, 'telefono', r.telefono,
    'transportador', r.transportador, 'conductor_nombre', r.conductor_nombre, 'placa', r.placa, 'items', r.items, 'observaciones', r.observaciones, 'recibe_nombre', r.recibe_nombre, 'recibe_cedula', r.recibe_cedula, 'estado', r.estado,
    'firma_url', r.firma_url, 'foto_url', r.foto_entrega_url,
    'ajustes', (select coalesce(jsonb_object_agg(k.key, k.value), '{}') from web.rem_config c, jsonb_each(c.ajustes) k where k.key in ('tiquete_lineas', 'tiquete_qr')));
end;
$$;

-- Fotos: solo la ruta guardada en un servicio suyo. No avisa por qué no: simplemente no la ve
create or replace function web.portal_ve_foto(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p like 'entregas/%' and exists (select 1 from web.portal_usuarios u
    join web.portal_clientes c on c.id = u.cliente_id and c.activo
    join web.portal_vinculos v on v.cliente_id = c.id and v.modulo = 'entregas' and v.activo
    join web.portal_modulos m on m.modulo = v.modulo and m.disponible
    join web.rem_remisiones r on r.cliente_id = v.rem_cliente_id and r.estado = 'vigente' and p in (r.foto_entrega_url, r.firma_url)
    where u.id = auth.uid() and u.activo and not u.clave_temporal);
$$;
drop policy if exists portal_fotos_ver on storage.objects;
create policy portal_fotos_ver on storage.objects for select to authenticated using (bucket_id = 'rem-evidencias' and web.portal_ve_foto(name));

-- ---------- 4. Para quien revisa ----------
create or replace function web.portal_revisar(p_cliente uuid, p_modulo text, p_ver text default 'debe', p_saltar int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v web.portal_vinculos;
begin
  if not web.portal_manda(auth.uid(), p_modulo) then raise exception 'SIN_PERMISO'; end if;
  select * into v from web.portal_vinculos where cliente_id = p_cliente and modulo = p_modulo and activo;
  if not found then raise exception 'MODULO_NO_ACTIVO'; end if;
  return web.portal_cuenta_de(v, true, p_ver, p_saltar) || jsonb_build_object('revisada', web.portal_revisada(v), 'revisada_en', v.revisada_en, 'revisada_por', v.revisada_por_nombre,
    'ultimo_abono', case p_modulo when 'entregas' then (select max(fecha) from web.rem_pagos where cliente_id = v.rem_cliente_id and not anulado)
      else (select max(fecha_pago) from web.llen_recaudo where empresa_norm = web.portal_norma(v.llen_cliente_id) and estado = 'activo') end);
end;
$$;

-- p_debe: lo que tenía en pantalla. Si la cuenta se movió mientras la miraba, tiene que verla otra vez
create or replace function web.portal_mostrar_cuenta(p_cliente uuid, p_modulo text, p_si boolean, p_debe numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v web.portal_vinculos; v_debe numeric;
begin
  if not web.portal_manda(auth.uid(), p_modulo) then raise exception 'SIN_PERMISO'; end if;
  select * into v from web.portal_vinculos where cliente_id = p_cliente and modulo = p_modulo and activo for update;
  if not found then raise exception 'MODULO_NO_ACTIVO'; end if;
  if coalesce(p_si, false) = web.portal_revisada(v) then return; end if;
  if coalesce(p_si, false) then
    if p_modulo = 'llenadero' and web.portal_norma(v.llen_cliente_id) is null then raise exception 'FICHA_NOMBRE'; end if;
    v_debe := (web.portal_cuenta_de(v, true, 'debe', 0) #>> '{resumen,debe}')::numeric;
    if p_debe is distinct from v_debe then raise exception 'CUENTA_CAMBIO'; end if;
    update web.portal_vinculos set revisada_en = now(), revisada_por_nombre = coalesce((select nombre from web.perfiles where id = auth.uid()), ''), revisada_ficha = coalesce(web.portal_norma(v.llen_cliente_id), '') where id = v.id;
    perform web.portal_anotar(auth.uid(), p_cliente, null, 'mostrar cuenta', jsonb_build_object('modulo', p_modulo, 'debe', v_debe));
  else
    update web.portal_vinculos set revisada_en = null, revisada_por_nombre = '', revisada_ficha = '' where id = v.id;
    perform web.portal_anotar(auth.uid(), p_cliente, null, 'ocultar cuenta', jsonb_build_object('modulo', p_modulo));
  end if;
end;
$$;

-- Igual que en el 100, más «revisada»
create or replace function web.portal_lista() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_yo uuid := auth.uid();
begin
  if not web.portal_manda(v_yo) then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'modulos', (select jsonb_agg(jsonb_build_object('modulo', m.modulo, 'nombre', m.nombre, 'mio', web.portal_manda(v_yo, m.modulo)) order by m.orden) from web.portal_modulos m where m.disponible),
    'clientes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'razon_social', c.razon_social, 'nit', c.nit, 'activo', c.activo, 'creado_en', c.creado_en, 'creado_por', c.creado_por_nombre,
        'suspendido_en', c.suspendido_en, 'suspendido_por', c.suspendido_por, 'suspendido_motivo', c.suspendido_motivo, 'puede', t.puede,
        'modulos', (select coalesce(jsonb_agg(jsonb_build_object('modulo', v.modulo, 'activo', v.activo, 'confirmado_en', v.confirmado_en, 'confirmado_por', v.confirmado_por_nombre, 'revisada', web.portal_revisada(v))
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

-- ---------- 5. Quién puede llamar cada función ----------
revoke all on function web.portal_vinculo_cambio(), web.portal_norma(uuid), web.portal_revisada(web.portal_vinculos), web.portal_cuenta_de(web.portal_vinculos, boolean, text, int) from public, anon, authenticated;
revoke all on function web.portal_cuenta(text, text, int), web.portal_tiquete(uuid), web.portal_ve_foto(text), web.portal_revisar(uuid, text, text, int), web.portal_mostrar_cuenta(uuid, text, boolean, numeric), web.portal_lista() from public, anon, authenticated;
grant execute on function web.portal_cuenta(text, text, int), web.portal_tiquete(uuid), web.portal_ve_foto(text), web.portal_revisar(uuid, text, text, int), web.portal_mostrar_cuenta(uuid, text, boolean, numeric), web.portal_lista() to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el público no llama nada del portal' as que, not exists (select 1 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'portal\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) as bien
union all select 'con sesión solo se llaman las 13 previstas', (select count(*) = 13 from pg_proc p where p.pronamespace = 'web'::regnamespace and p.proname like 'portal\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE'))
union all select 'nadie lee las tablas directo', not exists (select 1 from pg_class c where c.relnamespace = 'web'::regnamespace and c.relkind = 'r' and c.relname like 'portal\_%' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')))
union all select 'las fotos siguen privadas y el cliente no sube ni borra', (select not public from storage.buckets where id = 'rem-evidencias') and (select count(*) = 1 from pg_policies where schemaname = 'storage' and policyname = 'portal_fotos_ver' and cmd = 'SELECT')
union all select 'cambiar la ficha quita la aprobación', exists (select 1 from pg_trigger where tgname = 'trg_portal_vinculo_cambio');
