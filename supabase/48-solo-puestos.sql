-- ============================================================
-- Servisol Group · Solo puestos: ya no se pide ni se muestra zona o proyecto (instalar después del 47).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   El puesto se asigna en Usuarios (perfiles.apps) y Nómina lo copia sola en nom_empleados.puestos.
--   zona_trabajo queda solo por dentro: se llena sola según el puesto, para que la ficha de Nómina nazca.
--   Nómina ya no cambia los puestos de nadie (antes, al retirar o trasladar, los reemplazaba por el de la zona).
--   Los pagos ya hechos no cambian.
-- ============================================================

alter table web.nom_empleados add column if not exists puestos text[] not null default '{}';

-- ---------- Usuarios: la zona interna sale del puesto ----------
-- El celador va como administración: no entra a la app de Parqueadero. Sin puesto, se conserva la que tenía.
create or replace function web.perfil_zona_de_puesto() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.rol = 'admin' then return new; end if;
  new.zona_trabajo := case
    when 'parqueadero' = any (new.apps) then 'parqueadero'
    when 'llenadero' = any (new.apps) then 'llenadero'
    when 'remisiones' = any (new.apps) then 'remisiones'
    when new.apps && array['celador', 'nomina'] then 'administracion'
    else new.zona_trabajo end;
  return new;
end $$;
drop trigger if exists trg_perfil_zona_de_puesto on web.perfiles;
create trigger trg_perfil_zona_de_puesto before insert or update on web.perfiles
for each row execute function web.perfil_zona_de_puesto();

-- ---------- Ficha de Nómina: puestos y zona siempre los de Usuarios ----------
create or replace function web.nom_puestos_de_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  select apps, zona_trabajo into p from web.perfiles where cedula = new.cedula and rol <> 'admin';
  if found then
    new.puestos := p.apps;
    new.zona_trabajo := coalesce(p.zona_trabajo, new.zona_trabajo);
  end if;
  return new;
end $$;
drop trigger if exists trg_nom_puestos_de_usuario on web.nom_empleados;
create trigger trg_nom_puestos_de_usuario before insert or update on web.nom_empleados
for each row execute function web.nom_puestos_de_usuario();

-- ---------- Usuarios → Nómina (ahora también al cambiar el puesto) ----------
create or replace function web.sync_perfil_a_nomina() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cedula is null or new.rol = 'admin' or new.zona_trabajo is null then return new; end if;
  insert into web.nom_empleados (nombre, cedula, telefono, zona_trabajo, tipo_contrato, activo)
  values (new.nombre, new.cedula, coalesce(new.telefono, ''), new.zona_trabajo, 'fijo', new.activo)
  on conflict (cedula) where cedula is not null do update set
    nombre = excluded.nombre,
    telefono = case when web.nom_empleados.telefono = '' then excluded.telefono else web.nom_empleados.telefono end,
    zona_trabajo = excluded.zona_trabajo,
    activo = excluded.activo,
    actualizado_en = now()
  where web.nom_empleados.zona_trabajo is distinct from excluded.zona_trabajo
     or web.nom_empleados.puestos is distinct from new.apps
     or web.nom_empleados.activo is distinct from excluded.activo
     or web.nom_empleados.nombre is distinct from excluded.nombre;
  return new;
end $$;
drop trigger if exists trg_sync_perfil_a_nomina on web.perfiles;
create trigger trg_sync_perfil_a_nomina
after insert or update of nombre, cedula, telefono, zona_trabajo, apps, activo, rol on web.perfiles
for each row execute function web.sync_perfil_a_nomina();

-- ---------- Nómina → Usuarios: solo si está activo o retirado ----------
create or replace function web.sync_nomina_a_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cedula is null then return new; end if;
  update web.perfiles set activo = new.activo
  where perfiles.cedula = new.cedula and perfiles.rol <> 'admin' and perfiles.activo is distinct from new.activo;
  return new;
end $$;

-- ---------- Lista y pago: con puestos, sin zona ni proyecto ----------
create or replace function web.nom_quincena(p_anio int, p_mes int, p_quincena int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f record;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  select * into f from web.nom_fechas(p_anio, p_mes, p_quincena);
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'quincena', p_quincena,
    'desde', f.desde, 'hasta', f.hasta, 'pago', f.pago,
    'parametros', (select jsonb_build_object('auxilio_mensual', auxilio_mensual, 'auxilio_tope', auxilio_tope,
        'salud_pct', salud_pct, 'pension_pct', pension_pct) from web.nomina_parametros where id = 1),
    'filas', (select coalesce(jsonb_agg(jsonb_build_object(
        'empleado_id', e.id, 'nombre', e.nombre, 'cedula', e.cedula, 'puestos', e.puestos,
        'tipo', e.tipo_contrato, 'periodo', e.periodo, 'correo', coalesce(nullif(e.correo, ''), (select p.correo from web.perfiles p where p.cedula = e.cedula), ''), 'telefono', e.telefono, 'medio_pago', e.medio_pago,
        'numero_cuenta', e.numero_cuenta, 'salario', e.salario, 'tarifa_diaria', round(e.tarifa_diaria),
        'bono', e.bono_fijo_mensual, 'bono_junto', e.bono_junto, 'bono_salarial', e.bono_salarial, 'auxilio', e.auxilio_transporte, 'seguridad', e.aplica_seguridad_social,
        'dias', case when e.tipo_contrato = 'fijo' then null
                     when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados
                     else web.nom_dias_defecto(e, f.desde, f.hasta) end,
        'valor_diario', l.valor_diario, 'nota', coalesce(l.nota, ''),
        'prestamo', case when l.detalle_json <> '{}'::jsonb then l.anticipo_descuento
                         else coalesce((select least(pr.valor_cuota, pr.saldo_pendiente) from web.nomina_prestamos pr
                           where pr.empleado_id = e.id and pr.activo and (pr.creado_en at time zone 'America/Bogota')::date <= f.hasta
                           order by pr.creado_en limit 1), 0) end,
        'pagado', l.pagado_en is not null, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot)
      order by e.nombre, e.id), '[]'::jsonb)
      from web.nom_empleados e
      left join web.nomina_liquidaciones l on l.empleado_id = e.id and l.quincena_id =
        (select q.id from web.nomina_quincenas q where q.anio = p_anio and q.mes = p_mes and q.quincena = p_quincena)
      where not web.nom_excluido(e.cedula)
        and (l.pagado_en is not null -- lo ya pagado se sigue viendo aunque la persona se haya ido
          or (e.activo and web.nom_registrado(e.cedula) and (e.fecha_ingreso is null or e.fecha_ingreso <= f.hasta)))));
end $$;

create or replace function web.nom_marcar_pagado(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l web.nomina_liquidaciones; e web.nom_empleados; par web.nomina_parametros; pr web.nomina_prestamos; f record; c jsonb;
  v_dias numeric; v_prestamo bigint := web.nom_valor(p->>'prestamo'); v_fecha date := nullif(p->>'fecha_pago', '')::date;
  v_hoy date := (now() at time zone 'America/Bogota')::date; v_metodo text := p->>'metodo_pago'; v_cerrada boolean;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  if v_fecha is null or v_fecha > v_hoy or v_fecha < date '2020-01-01' then raise exception 'FECHA_PAGO_NO_VALIDA'; end if;
  if coalesce(v_metodo, '') not in ('Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  l := web.nom_fila_quincena(p);
  select * into e from web.nom_empleados where id = l.empleado_id for share;
  select * into par from web.nomina_parametros where id = 1 for share;
  select * into f from web.nom_fechas((p->>'anio')::int, (p->>'mes')::int, (p->>'quincena')::int);
  if e.tipo_contrato = 'fijo' then
    if e.salario <= 0 then raise exception 'FALTA_SUELDO'; end if;
  else
    if coalesce(l.valor_diario, e.tarifa_diaria, 0) <= 0 then raise exception 'FALTA_VALOR_DIARIO'; end if;
    v_dias := case when l.dias_editados or l.detalle_json <> '{}'::jsonb then l.dias_trabajados else web.nom_dias_defecto(e, f.desde, f.hasta) end;
    if v_dias <= 0 then raise exception 'FALTAN_DIAS'; end if;
  end if;
  c := web.nom_calcular(e, coalesce(v_dias, 0), l.valor_diario, v_prestamo, coalesce((p->>'con_bono')::boolean, e.bono_junto), par);
  if (c->>'neto')::bigint <= 0 then raise exception 'NETO_NO_VALIDO'; end if;
  if (c->>'neto')::bigint is distinct from web.nom_valor(p->>'neto') then raise exception 'VALORES_CAMBIARON'; end if;

  -- La cuota baja el saldo del préstamo (salvo que esa quincena ya se hubiera cerrado con el sistema anterior)
  select estado = 'cerrada' into v_cerrada from web.nomina_quincenas where id = l.quincena_id;
  if v_prestamo > 0 and not v_cerrada then
    select * into pr from web.nomina_prestamos where empleado_id = e.id and activo order by creado_en limit 1 for update;
    if pr.id is not null then
      if v_prestamo > pr.saldo_pendiente then raise exception 'PRESTAMO_MAYOR'; end if;
      update web.nomina_prestamos set cuotas_pagadas = cuotas_pagadas + 1, saldo_pendiente = saldo_pendiente - v_prestamo,
        activo = saldo_pendiente - v_prestamo > 0 where id = pr.id;
    end if;
  end if;

  update web.nomina_liquidaciones set
    dias_trabajados = case when e.tipo_contrato = 'fijo' then 15 else v_dias end,
    anticipo_descuento = v_prestamo,
    valor_devengado = (c->>'subtotal')::bigint + (c->>'transporte')::bigint + (c->>'bono')::bigint, valor_deducciones = (c->>'descuentos')::bigint,
    neto_pagar = (c->>'neto')::bigint, fecha_pago = v_fecha, metodo_pago = v_metodo, pagado_en = now(), pagado_por = auth.uid(),
    snapshot = c || jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo, 'puestos', e.puestos,
      'tipo', e.tipo_contrato, 'nota', l.nota, 'fecha_programada', f.pago, 'fecha_pago', v_fecha,
      'metodo_pago', v_metodo, 'parametros_aplicados', to_jsonb(par) - 'id' - 'actualizado_por'),
    actualizado_en = now()
  where id = l.id returning * into l;
  perform web.nom_anotar('pagar', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'), null, l.snapshot);
  return jsonb_build_object('pagado', true, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot);
end $$;

revoke all on function web.perfil_zona_de_puesto(), web.nom_puestos_de_usuario() from public, anon, authenticated;
revoke all on function web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb) from public, anon;
grant execute on function web.nom_quincena(int, int, int), web.nom_marcar_pagado(jsonb) to authenticated;

-- ---------- Poner al día a los que ya están ----------
update web.perfiles set apps = apps where rol <> 'admin' and apps <> '{}'
  and not exists (select 1 from web.nom_empleados e where e.cedula = perfiles.cedula and e.puestos = perfiles.apps);
update web.nom_empleados e set puestos = p.apps from web.perfiles p
where p.cedula = e.cedula and p.rol <> 'admin' and e.puestos is distinct from p.apps;

notify pgrst, 'reload schema';

-- Verificación: sin_copiar debe ser 0
select
  (select count(*) from web.nom_empleados e join web.perfiles p on p.cedula = e.cedula and p.rol <> 'admin' where e.puestos is distinct from p.apps) as sin_copiar_0,
  (select count(*) from web.nom_empleados e join web.perfiles p on p.cedula = e.cedula and p.rol <> 'admin' where e.activo and not web.nom_excluido(e.cedula)) as en_nomina,
  (select count(*) from web.nom_empleados e join web.perfiles p on p.cedula = e.cedula and p.rol <> 'admin' where e.activo and not web.nom_excluido(e.cedula) and e.puestos = '{}') as sin_puesto;
