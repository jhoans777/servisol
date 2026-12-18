-- ============================================================
-- Servisol Group · Firma de cada gerente o administrador (instalar después del 53).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Cada uno dibuja su firma en "Mi firma" (menú de su cuenta) y sale en la factura del Llenadero y en el certificado
--   de Nómina que genere con su usuario. Se guarda el trazo como texto (M x y L x y...), no una imagen.
--   Nadie, ni el administrador, puede leer, poner o usar desde la página la firma de otro.
-- ============================================================

create table if not exists web.firmas (
  usuario        uuid primary key references web.perfiles (id) on delete cascade,
  trazos         text not null check (length(trazos) <= 20000 and trazos ~ '^(M[0-9]{1,4} [0-9]{1,4}(L[0-9]{1,4} [0-9]{1,4})*)+$'),
  actualizado_en timestamptz not null default now()
);
-- Solo se usa por las funciones de abajo, que siempre trabajan con la firma de quien está conectado
alter table web.firmas enable row level security;
revoke all on web.firmas from public, anon, authenticated;

create or replace function web.mi_firma()
returns text language sql stable security definer set search_path = '' as $$
  select f.trazos from web.firmas f join web.perfiles p on p.id = f.usuario
  where f.usuario = (select auth.uid()) and p.activo and p.rol in ('admin', 'gerente');
$$;

-- p_trazos vacío = quitar la firma
create or replace function web.guardar_mi_firma(p_trazos text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from web.perfiles where id = auth.uid() and activo and rol in ('admin', 'gerente')) then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p_trazos, '') = '' then
    delete from web.firmas where usuario = auth.uid();
    return;
  end if;
  insert into web.firmas (usuario, trazos) values (auth.uid(), p_trazos)
  on conflict (usuario) do update set trazos = excluded.trazos, actualizado_en = now();
exception when check_violation then raise exception 'FIRMA_NO_VALIDA';
end $$;

revoke all on function web.mi_firma(), web.guardar_mi_firma(text) from public, anon;
grant execute on function web.mi_firma(), web.guardar_mi_firma(text) to authenticated;

-- ---------- El certificado que abre el trabajador lleva la firma de quien se lo envió ----------
alter table web.nomina_enlaces add column if not exists firma text;
alter table web.nomina_enlaces add column if not exists firma_nombre text;

create or replace function web.nom_enlace_certificado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_liq uuid; v_token uuid; v_firma text := web.mi_firma(); v_nombre text;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select l.id into v_liq from web.nomina_liquidaciones l join web.nomina_quincenas q on q.id = l.quincena_id
  where l.empleado_id = (p->>'empleado_id')::uuid and q.anio = (p->>'anio')::int and q.mes = (p->>'mes')::int
    and q.quincena = (p->>'quincena')::int and l.pagado_en is not null and coalesce(l.snapshot->>'cedula', '') <> '';
  if v_liq is null then raise exception 'NO_EXISTE'; end if;
  if v_firma is not null then select nombre into v_nombre from web.perfiles where id = auth.uid(); end if;
  insert into web.nomina_enlaces as x (liquidacion_id, vence, firma, firma_nombre) values (v_liq, now() + interval '90 days', v_firma, v_nombre)
  on conflict (liquidacion_id) do update set vence = excluded.vence, intentos = 0, firma = excluded.firma, firma_nombre = excluded.firma_nombre
  returning x.token into v_token;
  return v_token;
end $$;

create or replace function web.nom_ver_certificado(p_token uuid, p_cedula text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare x web.nomina_enlaces; r jsonb; v_ced text := regexp_replace(coalesce(p_cedula, ''), '[^0-9]', '', 'g');
begin
  select * into x from web.nomina_enlaces where token = p_token for update;
  if x.token is null or x.vence < now() then return jsonb_build_object('error', 'VENCIDO'); end if;
  if x.intentos >= 10 then return jsonb_build_object('error', 'BLOQUEADO'); end if;
  select jsonb_build_object('anio', q.anio, 'mes', q.mes, 'quincena', q.quincena, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago,
      'puestos', e.puestos, 'snapshot', l.snapshot - 'parametros_aplicados', 'firma', x.firma, 'firma_nombre', x.firma_nombre)
    into r
    from web.nomina_liquidaciones l join web.nomina_quincenas q on q.id = l.quincena_id join web.nom_empleados e on e.id = l.empleado_id
    where l.id = x.liquidacion_id and l.pagado_en is not null and l.snapshot->>'cedula' = v_ced;
  if r is null then
    update web.nomina_enlaces set intentos = intentos + 1 where token = x.token;
    return jsonb_build_object('error', 'CEDULA');
  end if;
  update web.nomina_enlaces set intentos = 0 where token = x.token and intentos > 0;
  return r;
end $$;

revoke all on function web.nom_enlace_certificado(jsonb), web.nom_ver_certificado(uuid, text) from public, anon, authenticated;
grant execute on function web.nom_enlace_certificado(jsonb) to authenticated;
grant execute on function web.nom_ver_certificado(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Verificación: true, false, false, true
select
  (select relrowsecurity from pg_catalog.pg_class where oid = 'web.firmas'::regclass) as rls_true,
  has_table_privilege('authenticated', 'web.firmas', 'select') as tabla_se_lee_false,
  has_function_privilege('anon', 'web.guardar_mi_firma(text)', 'execute') as anon_firma_false,
  has_function_privilege('anon', 'web.nom_ver_certificado(uuid, text)', 'execute') as certificado_abre_true;
