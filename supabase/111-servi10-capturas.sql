-- ============================================================
-- Servisol Group · EDS Servi 10: captura del pago (Nequi, Bancolombia…), para verla en la página y en el enlace del trabajador.
-- Ejecutar DESPUÉS del 110. Se puede repetir sin dañar ni borrar datos. Si vuelve a correr el 110, corra otra vez este.
--
--   La página la achica antes de guardarla (unos 25 a 80 KB). Se borra sola si el pago se anula.
-- ============================================================
begin;

create table if not exists web.s10_nom_capturas (
  pago_id    uuid primary key references web.s10_nom_pagos(id) on delete cascade,
  datos      text not null check (length(datos) between 100 and 700000 and left(datos, 23) = 'data:image/jpeg;base64,'),
  subida_por uuid,
  creado_en  timestamptz not null default now()
);
alter table web.s10_nom_capturas enable row level security;
drop policy if exists s10_nom_capturas_leer on web.s10_nom_capturas;
create policy s10_nom_capturas_leer on web.s10_nom_capturas for select to authenticated using (web.es_jefe('servi10'));
revoke all on web.s10_nom_capturas from public, anon, authenticated;
grant select on web.s10_nom_capturas to authenticated;

-- p_datos vacío: quita la captura
create or replace function web.s10_guardar_captura(p_pago uuid, p_datos text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_b uuid;
begin
  if not coalesce(web.es_jefe('servi10'), false) then raise exception 'SIN_PERMISO'; end if;
  select bombero_id into v_b from web.s10_nom_pagos where id = p_pago;
  if v_b is null then raise exception 'NO_EXISTE'; end if;
  if coalesce(p_datos, '') = '' then
    delete from web.s10_nom_capturas where pago_id = p_pago;
  else
    if length(p_datos) > 700000 or p_datos !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then raise exception 'CAPTURA_NO_VALIDA'; end if;
    insert into web.s10_nom_capturas as c (pago_id, datos, subida_por) values (p_pago, p_datos, auth.uid())
    on conflict (pago_id) do update set datos = excluded.datos, subida_por = excluded.subida_por, creado_en = now();
  end if;
  perform web.s10_anotar(case when coalesce(p_datos, '') = '' then 'quitar_captura_pago' else 'captura_pago' end, v_b::text, null, null, jsonb_build_object('pago', p_pago));
exception when check_violation then raise exception 'CAPTURA_NO_VALIDA';
end $$;

-- La misma del 110, y además la captura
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
      'firma', x.firma, 'firma_nombre', x.firma_nombre, 'captura', (select c.datos from web.s10_nom_capturas c where c.pago_id = g.id))
    into r from web.s10_nom_pagos g where g.id = x.pago_id and g.snapshot->>'cedula' = v_ced;
  if r is null then
    update web.s10_nom_enlaces set intentos = intentos + 1 where token = x.token;
    return jsonb_build_object('error', 'CEDULA');
  end if;
  update web.s10_nom_enlaces set intentos = 0 where token = x.token and intentos > 0;
  return r;
end $$;

revoke all on function web.s10_guardar_captura(uuid, text), web.s10_ver_certificado(uuid, text) from public, anon, authenticated;
grant execute on function web.s10_guardar_captura(uuid, text) to authenticated;
grant execute on function web.s10_ver_certificado(uuid, text) to anon, authenticated;
commit;
notify pgrst, 'reload schema';

-- Las 3 filas deben decir true
select 'tabla protegida' as que, (select relrowsecurity from pg_catalog.pg_class where oid = 'web.s10_nom_capturas'::regclass) as ok
union all select 'anónimo no lee ni guarda capturas', not has_table_privilege('anon', 'web.s10_nom_capturas', 'select') and not has_function_privilege('anon', 'web.s10_guardar_captura(uuid, text)', 'execute')
union all select 'el enlace trae la captura', pg_get_functiondef('web.s10_ver_certificado(uuid, text)'::regprocedure) like '%s10_nom_capturas%';
