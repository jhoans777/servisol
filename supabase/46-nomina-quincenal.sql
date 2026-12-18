-- ============================================================
-- Servisol Group · Nómina quincenal: control de pagos del 15 y del 30 (instalar después del 45).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Reutiliza web.nomina_quincenas y web.nomina_liquidaciones (30): no crea otra tabla de pagos.
--   Fijo:              salario mensual / 2  + (auxilio / 2)         - descuentos
--   Diario y proyecto: días x valor diario  + (auxilio / 30 x días) - descuentos
--   Descuentos: salud % y pensión % sobre el sueldo o los días (nunca sobre el transporte), solo si la
--   ficha tiene "aplica seguridad social", y la cuota de préstamo. Sin recargos ni provisiones.
--   Al marcar "Pagado" la fila queda congelada con todos sus valores (columna snapshot).
--   Nunca entran los administradores ni el personal de la EDS Servi 10.
-- ============================================================

-- ---------- Columnas nuevas ----------
alter table web.nom_empleados
  add column if not exists correo text not null default ''
    check (length(correo) <= 120 and (correo = '' or correo ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'));

alter table web.nomina_quincenas alter column smmlv drop not null; -- ya no se usa para calcular

alter table web.nomina_liquidaciones
  add column if not exists valor_diario  bigint check (valor_diario between 1 and 99999999), -- null = el de la ficha
  add column if not exists nota          text not null default '' check (length(nota) <= 120),
  add column if not exists dias_editados boolean not null default false,
  add column if not exists fecha_pago    date,
  add column if not exists metodo_pago   text check (metodo_pago in ('Bancolombia', 'Nequi', 'Daviplata', 'Transferencia', 'Efectivo')),
  add column if not exists pagado_en     timestamptz,
  add column if not exists pagado_por    uuid,
  add column if not exists snapshot      jsonb;

-- ---------- Porcentajes y valores (una sola fila) ----------
create table if not exists web.nomina_parametros (
  id              smallint primary key default 1 check (id = 1),
  auxilio_mensual bigint not null check (auxilio_mensual between 0 and 99999999),
  auxilio_tope    bigint not null check (auxilio_tope between 0 and 99999999), -- 0 = sin tope
  salud_pct       numeric(5,2) not null check (salud_pct between 0 and 50),
  pension_pct     numeric(5,2) not null check (pension_pct between 0 and 50),
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid
);
-- Arranca con los valores de la última quincena guardada; si no hay, con los que traía el archivo 31
insert into web.nomina_parametros (id, auxilio_mensual, auxilio_tope, salud_pct, pension_pct)
select 1, coalesce(q.aux_transporte_base, 249095), coalesce(q.smmlv, 1750905) * 2, 4, 4
from (select 1) uno left join lateral
  (select aux_transporte_base, smmlv from web.nomina_quincenas where smmlv is not null order by anio desc, mes desc, quincena desc limit 1) q on true
on conflict (id) do nothing;

alter table web.nomina_parametros enable row level security;
drop policy if exists nomina_parametros_leer on web.nomina_parametros;
create policy nomina_parametros_leer on web.nomina_parametros for select to authenticated
  using ((select web.es_jefe('nomina')));
revoke all on web.nomina_parametros from public, anon, authenticated;
grant select on web.nomina_parametros to authenticated;

-- ---------- Quincenas y pagos: se leen, pero solo se escriben por las funciones de abajo ----------
drop policy if exists nomina_quincenas_jefe on web.nomina_quincenas;
create policy nomina_quincenas_jefe on web.nomina_quincenas for select to authenticated
  using ((select web.es_jefe('nomina')));
drop policy if exists nomina_liquidaciones_jefe on web.nomina_liquidaciones;
create policy nomina_liquidaciones_jefe on web.nomina_liquidaciones for select to authenticated
  using ((select web.es_jefe('nomina')));
revoke insert, update, delete on web.nomina_quincenas, web.nomina_liquidaciones from authenticated;

-- ---------- Quincenas cerradas con el sistema anterior: pasan a "Pagado" con los valores de ese día ----------
with d as (
  select l.id, coalesce(q.cerrada_en, l.actualizado_en) as cuando, coalesce(e.medio_pago, 'Efectivo') as medio,
    l.dias_trabajados, l.valor_devengado, l.valor_deducciones, l.anticipo_descuento, l.neto_pagar,
    e.nombre, e.cedula, e.cargo, e.zona_trabajo, e.nombre_proyecto, e.tipo_contrato,
    coalesce((l.detalle_json->>'devengado_base')::numeric, l.valor_devengado) as base,
    coalesce((l.detalle_json->>'auxilio_transporte')::numeric, 0) as aux,
    coalesce((l.detalle_json->>'seguridad_social')::numeric, 0) as ss
  from web.nomina_liquidaciones l
  join web.nomina_quincenas q on q.id = l.quincena_id
  join web.nom_empleados e on e.id = l.empleado_id
  where q.estado = 'cerrada' and l.pagado_en is null and l.neto_pagar > 0
)
update web.nomina_liquidaciones l set
  pagado_en = d.cuando, fecha_pago = (d.cuando at time zone 'America/Bogota')::date, metodo_pago = d.medio,
  snapshot = jsonb_build_object('nombre', d.nombre, 'cedula', d.cedula, 'cargo', d.cargo, 'zona', d.zona_trabajo,
    'proyecto', d.nombre_proyecto, 'tipo', d.tipo_contrato, 'cierre_anterior', true,
    'sueldo', d.base, 'subtotal', d.base, 'dias', d.dias_trabajados,
    'valor_diario', case when d.dias_trabajados > 0 then round(d.base / d.dias_trabajados) else 0 end,
    'transporte', d.aux, 'otros', d.valor_devengado - d.base - d.aux,
    'salud', round(d.ss / 2), 'pension', d.ss - round(d.ss / 2),
    'salud_pct', case when d.ss > 0 then 4 else 0 end, 'pension_pct', case when d.ss > 0 then 4 else 0 end,
    'prestamo', d.anticipo_descuento, 'descuentos', d.valor_deducciones, 'neto', d.neto_pagar, 'nota', '')
from d where d.id = l.id;

-- ---------- Un pago hecho ya no cambia ni se borra ----------
-- (Un arreglo hecho directamente en Supabase, sin usuario de la página, sí pasa.)
create or replace function web.nom_pago_congelado() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.pagado_en is not null and auth.uid() is not null then raise exception 'PAGO_CONGELADO'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists trg_nom_pago_congelado on web.nomina_liquidaciones;
create trigger trg_nom_pago_congelado before update or delete on web.nomina_liquidaciones
for each row execute function web.nom_pago_congelado();

-- ---------- Quién nunca entra: administradores y personal de la EDS Servi 10 ----------
create or replace function web.nom_excluido(p_cedula text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from web.perfiles p where p.cedula = p_cedula and (p.rol = 'admin' or p.apps = array['servi10']::text[]))
      or exists (select 1 from web.s10_bomberos b where b.cedula = p_cedula);
$$;

-- Primer día, último día y fecha de pago (15, 30 o el último de febrero)
create or replace function web.nom_fechas(p_anio int, p_mes int, p_quincena int, out desde date, out hasta date, out pago date)
language plpgsql immutable set search_path = '' as $$
declare v_fin date;
begin
  if p_anio is null or p_mes is null or p_quincena is null or p_anio not between 2020 and 2100
     or p_mes not between 1 and 12 or p_quincena not in (1, 2) then raise exception 'QUINCENA_NO_VALIDA'; end if;
  v_fin := (make_date(p_anio, p_mes, 1) + interval '1 month - 1 day')::date;
  desde := make_date(p_anio, p_mes, case when p_quincena = 1 then 1 else 16 end);
  hasta := case when p_quincena = 1 then make_date(p_anio, p_mes, 15) else v_fin end;
  pago  := case when p_quincena = 1 then hasta else least(v_fin, make_date(p_anio, p_mes, 1) + 29) end;
end $$;

-- ---------- El cálculo (el mismo de js/nomina/calculo.js) ----------
create or replace function web.nom_calcular(e web.nom_empleados, p_dias numeric, p_valor_diario bigint, p_prestamo bigint, par web.nomina_parametros)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_fijo boolean := e.tipo_contrato = 'fijo';
  v_dia bigint := coalesce(p_valor_diario, round(e.tarifa_diaria)::bigint);
  v_mes bigint; v_sub bigint; v_aux bigint := 0; v_salud bigint := 0; v_pension bigint := 0;
begin
  v_mes := case when v_fijo then e.salario else v_dia * 30 end;
  v_sub := case when v_fijo then round(e.salario / 2.0) else round(p_dias * v_dia) end;
  if e.auxilio_transporte and (par.auxilio_tope = 0 or v_mes <= par.auxilio_tope) then
    v_aux := case when v_fijo then round(par.auxilio_mensual / 2.0) else round(par.auxilio_mensual * p_dias / 30) end;
  end if;
  if e.aplica_seguridad_social then
    v_salud := round(v_sub * par.salud_pct / 100); v_pension := round(v_sub * par.pension_pct / 100);
  end if;
  return jsonb_build_object('sueldo_mensual', case when v_fijo then e.salario end, 'sueldo', v_sub, 'subtotal', v_sub,
    'dias', case when v_fijo then null else p_dias end, 'valor_diario', case when v_fijo then null else v_dia end,
    'transporte', v_aux, 'otros', 0, 'salud', v_salud, 'pension', v_pension,
    'salud_pct', case when e.aplica_seguridad_social then par.salud_pct else 0 end,
    'pension_pct', case when e.aplica_seguridad_social then par.pension_pct else 0 end,
    'prestamo', p_prestamo, 'descuentos', v_salud + v_pension + p_prestamo,
    'neto', v_sub + v_aux - v_salud - v_pension - p_prestamo);
end $$;

-- ---------- La lista de una quincena (solo lee: abrir una quincena no crea nada) ----------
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
        'empleado_id', e.id, 'nombre', e.nombre, 'cedula', e.cedula, 'zona', e.zona_trabajo, 'proyecto', e.nombre_proyecto,
        'tipo', e.tipo_contrato, 'periodo', e.periodo, 'correo', e.correo, 'telefono', e.telefono, 'medio_pago', e.medio_pago,
        'numero_cuenta', e.numero_cuenta, 'salario', e.salario, 'tarifa_diaria', round(e.tarifa_diaria),
        'bono', e.bono_fijo_mensual, 'auxilio', e.auxilio_transporte, 'seguridad', e.aplica_seguridad_social,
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

-- Busca (o crea) la fila de una persona en una quincena y la deja bloqueada para cambiarla
create or replace function web.nom_fila_quincena(p jsonb)
returns web.nomina_liquidaciones language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := nullif(p->>'empleado_id', '')::uuid; v_a int := (p->>'anio')::int; v_m int := (p->>'mes')::int; v_n int := (p->>'quincena')::int;
  v_q uuid; e web.nom_empleados; l web.nomina_liquidaciones;
begin
  perform web.nom_fechas(v_a, v_m, v_n);
  select * into e from web.nom_empleados where id = v_emp;
  if e.id is null then raise exception 'NO_EXISTE'; end if;
  if not e.activo or web.nom_excluido(e.cedula) or not web.nom_registrado(e.cedula) then raise exception 'NO_REGISTRADO'; end if;
  insert into web.nomina_quincenas (anio, mes, quincena, aux_transporte_base, creado_por)
  values (v_a, v_m, v_n, (select auxilio_mensual from web.nomina_parametros where id = 1), auth.uid())
  on conflict (anio, mes, quincena) do nothing;
  select id into v_q from web.nomina_quincenas where anio = v_a and mes = v_m and quincena = v_n;
  insert into web.nomina_liquidaciones (quincena_id, empleado_id) values (v_q, v_emp) on conflict (quincena_id, empleado_id) do nothing;
  select * into l from web.nomina_liquidaciones where quincena_id = v_q and empleado_id = v_emp for update;
  if l.pagado_en is not null then raise exception 'YA_PAGADO'; end if;
  return l;
end $$;

-- ---------- Días, valor diario de esta quincena y nota (solo diario y proyecto, sin pagar) ----------
-- p: {empleado_id, anio, mes, quincena, dias, valor_diario (vacío = el de la ficha), nota}
create or replace function web.nom_guardar_dias(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare l web.nomina_liquidaciones; e web.nom_empleados; f record; v_dias numeric; v_valor bigint;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  l := web.nom_fila_quincena(p);
  select * into e from web.nom_empleados where id = l.empleado_id;
  if e.tipo_contrato = 'fijo' then raise exception 'SOLO_POR_DIAS'; end if;
  select * into f from web.nom_fechas((p->>'anio')::int, (p->>'mes')::int, (p->>'quincena')::int);
  if coalesce(p->>'dias', '') !~ '^([0-9]{1,2}([.][0-9]{1,2})?)?$' then raise exception 'DIAS_NO_VALIDOS'; end if;
  v_dias := coalesce(nullif(p->>'dias', '')::numeric, 0);
  if v_dias > f.hasta - f.desde + 1 then raise exception 'DIAS_NO_VALIDOS'; end if;
  v_valor := nullif(web.nom_valor(p->>'valor_diario'), 0);
  if v_valor = round(e.tarifa_diaria) then v_valor := null; end if; -- igual al de la ficha: la sigue
  update web.nomina_liquidaciones set dias_trabajados = v_dias, dias_editados = true, valor_diario = v_valor,
    nota = left(trim(coalesce(p->>'nota', '')), 120), actualizado_en = now()
  where id = l.id;
  if v_valor is distinct from l.valor_diario then
    perform web.nom_anotar('valor_diario', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'),
      jsonb_build_object('valor_diario', l.valor_diario), jsonb_build_object('valor_diario', v_valor));
  end if;
end $$;

-- ---------- Marcar pagado: calcula aquí, guarda todo y congela ----------
-- p: {empleado_id, anio, mes, quincena, prestamo, fecha_pago, metodo_pago, neto}
--    neto = el que vio la persona en pantalla; si aquí da otro, no se paga y se pide actualizar.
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
  c := web.nom_calcular(e, coalesce(v_dias, 0), l.valor_diario, v_prestamo, par);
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
    valor_devengado = (c->>'subtotal')::bigint + (c->>'transporte')::bigint, valor_deducciones = (c->>'descuentos')::bigint,
    neto_pagar = (c->>'neto')::bigint, fecha_pago = v_fecha, metodo_pago = v_metodo, pagado_en = now(), pagado_por = auth.uid(),
    snapshot = c || jsonb_build_object('nombre', e.nombre, 'cedula', e.cedula, 'cargo', e.cargo, 'zona', e.zona_trabajo,
      'proyecto', e.nombre_proyecto, 'tipo', e.tipo_contrato, 'nota', l.nota, 'fecha_programada', f.pago, 'fecha_pago', v_fecha,
      'metodo_pago', v_metodo, 'parametros_aplicados', to_jsonb(par) - 'id' - 'actualizado_por'),
    actualizado_en = now()
  where id = l.id returning * into l;
  perform web.nom_anotar('pagar', e.id, format('%s-%s-%sQ', p->>'anio', p->>'mes', p->>'quincena'), null, l.snapshot);
  return jsonb_build_object('pagado', true, 'fecha_pago', l.fecha_pago, 'metodo_pago', l.metodo_pago, 'snapshot', l.snapshot);
end $$;

-- ---------- Guardar porcentajes y valores ----------
create or replace function web.nom_guardar_parametros(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb; v_despues jsonb;
begin
  if not coalesce(web.es_jefe('nomina'), false) then raise exception 'SIN_PERMISO'; end if;
  if coalesce(p->>'salud_pct', '') !~ '^[0-9]{1,2}([.][0-9]{1,2})?$' or coalesce(p->>'pension_pct', '') !~ '^[0-9]{1,2}([.][0-9]{1,2})?$'
    then raise exception 'PORCENTAJE_NO_VALIDO'; end if;
  if (p->>'salud_pct')::numeric > 50 or (p->>'pension_pct')::numeric > 50 then raise exception 'PORCENTAJE_NO_VALIDO'; end if;
  select to_jsonb(x) into v_antes from web.nomina_parametros x where id = 1 for update;
  update web.nomina_parametros x set auxilio_mensual = web.nom_valor(p->>'auxilio_mensual'), auxilio_tope = web.nom_valor(p->>'auxilio_tope'),
    salud_pct = (p->>'salud_pct')::numeric, pension_pct = (p->>'pension_pct')::numeric, actualizado_en = now(), actualizado_por = auth.uid()
  where id = 1 returning to_jsonb(x) into v_despues;
  perform web.nom_anotar('parametros', null, null, v_antes, v_despues);
end $$;

-- ---------- Guardar la ficha: igual que en el 30, ahora también con el correo ----------
create or replace function web.nom_guardar_empleado(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id       uuid := nullif(p->>'id', '')::uuid;
  v_antes    jsonb;
  v          web.nom_empleados;
  v_nombre   text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced      text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel      text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_cuenta   text := regexp_replace(coalesce(p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_numcta   text := regexp_replace(coalesce(p->>'numero_cuenta', p->>'cuenta', ''), '[^0-9-]', '', 'g');
  v_pago     text := coalesce(nullif(p->>'forma_pago', ''), 'banco');
  v_medio    text := nullif(p->>'medio_pago', '');
  v_tipo     text := coalesce(p->>'tipo_cuenta', '');
  v_per      text := coalesce(nullif(p->>'periodo', ''), 'quincenal');
  v_arl      smallint := nullif(p->>'arl_riesgo', '')::smallint;
  v_activo   boolean := coalesce((p->>'activo')::boolean, true);
  v_contrato text := coalesce(nullif(p->>'tipo_contrato', ''), 'fijo');
  v_zona     text := coalesce(nullif(p->>'zona_trabajo', ''), 'administracion');
  v_fini     date := nullif(p->>'fecha_inicio', '')::date;
  v_ffin     date := nullif(p->>'fecha_fin', '')::date;
  v_correo   text := lower(trim(coalesce(p->>'correo', '')));
  v_hoy      date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('nomina') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 3 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if length(v_cuenta) > 24 or length(v_numcta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;
  if length(v_correo) > 120 or (v_correo <> '' and v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then raise exception 'CORREO_NO_VALIDO'; end if;
  if v_pago not in ('banco', 'daviplata', 'nequi', 'efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_tipo not in ('', 'ahorros', 'corriente') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_per not in ('quincenal', 'mensual') then raise exception 'PERIODO_NO_VALIDO'; end if;
  if v_arl is not null and v_arl not between 1 and 5 then raise exception 'ARL_NO_VALIDA'; end if;
  if v_contrato not in ('fijo', 'diario', 'proyecto') then raise exception 'CONTRATO_NO_VALIDO'; end if;
  if v_zona not in ('parqueadero', 'llenadero', 'remisiones', 'proyecto', 'administracion') then raise exception 'ZONA_NO_VALIDA'; end if;
  if v_medio is not null and v_medio not in ('Bancolombia', 'Nequi', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_contrato = 'proyecto' and v_fini is not null and v_ffin is not null and v_ffin < v_fini then raise exception 'FECHAS_NO_VALIDAS'; end if;

  if v_id is null then
    insert into web.nom_empleados (nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
      forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro,
      tipo_contrato, zona_trabajo, auxilio_transporte, aplica_seguridad_social, bono_fijo_mensual, tarifa_diaria,
      nombre_proyecto, fecha_inicio, fecha_fin, medio_pago, numero_cuenta, correo)
    values (v_nombre, v_ced, left(trim(coalesce(p->>'cargo', '')), 60), v_tel, nullif(p->>'fecha_ingreso', '')::date, v_per,
      web.nom_valor(p->>'salario'), web.nom_valor(p->>'bono'), (p->>'bono_salarial')::boolean,
      v_pago, left(trim(coalesce(p->>'banco', '')), 40), v_tipo, v_cuenta,
      left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60), left(trim(coalesce(p->>'caja', '')), 60),
      v_arl, left(trim(coalesce(p->>'nota', '')), 300), coalesce((p->>'por_confirmar')::boolean, false),
      v_activo, case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      v_contrato, v_zona, coalesce((p->>'auxilio_transporte')::boolean, false),
      coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0), coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      left(trim(coalesce(p->>'nombre_proyecto', '')), 120), v_fini, v_ffin, v_medio, v_numcta, v_correo)
    returning * into v;
  else
    select to_jsonb(e) into v_antes from web.nom_empleados e where e.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    update web.nom_empleados set
      nombre = v_nombre, cedula = v_ced, cargo = left(trim(coalesce(p->>'cargo', '')), 60), telefono = v_tel,
      fecha_ingreso = nullif(p->>'fecha_ingreso', '')::date, periodo = v_per,
      salario = web.nom_valor(p->>'salario'), bono = web.nom_valor(p->>'bono'), bono_salarial = (p->>'bono_salarial')::boolean,
      forma_pago = v_pago, banco = left(trim(coalesce(p->>'banco', '')), 40), tipo_cuenta = v_tipo, cuenta = v_cuenta,
      eps = left(trim(coalesce(p->>'eps', '')), 60), pension = left(trim(coalesce(p->>'pension', '')), 60),
      caja = left(trim(coalesce(p->>'caja', '')), 60), arl_riesgo = v_arl, nota = left(trim(coalesce(p->>'nota', '')), 300),
      por_confirmar = coalesce((p->>'por_confirmar')::boolean, false), activo = v_activo,
      retiro = case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      tipo_contrato = v_contrato, zona_trabajo = v_zona,
      auxilio_transporte = coalesce((p->>'auxilio_transporte')::boolean, false),
      aplica_seguridad_social = coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      bono_fijo_mensual = coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0),
      tarifa_diaria = coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      nombre_proyecto = left(trim(coalesce(p->>'nombre_proyecto', '')), 120),
      fecha_inicio = v_fini, fecha_fin = v_ffin, medio_pago = v_medio, numero_cuenta = v_numcta,
      correo = case when p ? 'correo' then v_correo else web.nom_empleados.correo end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.nom_anotar(case when v_antes is null then 'crear' else 'editar' end, v.id, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;

-- ---------- Permisos ----------
revoke all on function web.nom_pago_congelado(), web.nom_excluido(text), web.nom_fechas(int, int, int),
  web.nom_calcular(web.nom_empleados, numeric, bigint, bigint, web.nomina_parametros), web.nom_fila_quincena(jsonb) from public, anon, authenticated;
revoke all on function web.nom_quincena(int, int, int), web.nom_guardar_dias(jsonb), web.nom_marcar_pagado(jsonb),
  web.nom_guardar_parametros(jsonb) from public, anon;
grant execute on function web.nom_quincena(int, int, int), web.nom_guardar_dias(jsonb), web.nom_marcar_pagado(jsonb),
  web.nom_guardar_parametros(jsonb) to authenticated;
-- La liquidación anterior (con recargos y provisiones) queda guardada pero ya no se puede usar desde la página
revoke execute on function web.nom_cargar_borrador_quincena(int, int, int, bigint, bigint), web.nom_guardar_liquidacion(jsonb),
  web.nom_cerrar_quincena(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- ---------- Verificación ----------
select
  (select count(*) from information_schema.columns where table_schema = 'web' and table_name = 'nomina_liquidaciones'
     and column_name in ('valor_diario', 'nota', 'dias_editados', 'fecha_pago', 'metodo_pago', 'pagado_en', 'pagado_por', 'snapshot')) as columnas_pago_8,
  (select count(*) from information_schema.columns where table_schema = 'web' and table_name = 'nom_empleados' and column_name = 'correo') as correo_1,
  (select count(*) from web.nomina_parametros) as parametros_1,
  (select relrowsecurity from pg_catalog.pg_class where oid = 'web.nomina_parametros'::regclass) as rls_activo_true,
  (select pago from web.nom_fechas(2027, 2, 2)) as febrero_2027_02_28,
  (select count(*) from web.nom_empleados e where e.activo and web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula)) as empleados_en_lista;

-- Para revisar a mano a quién deja por fuera (administradores y personal de Servi 10):
--   select nombre, cedula from web.nom_empleados where activo and web.nom_excluido(cedula);
