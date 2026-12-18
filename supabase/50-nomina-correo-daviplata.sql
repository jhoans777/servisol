-- ============================================================
-- Servisol Group · Nómina: el correo puesto en Usuarios llega solo a la ficha, y Daviplata como medio de pago (instalar después del 49).
-- Se puede ejecutar más de una vez sin dañar nada ni borrar datos.
--
--   Al crear la persona, o al cambiarle el correo en Usuarios, la ficha de Nómina toma ese correo.
--   Si en la ficha escribieron otro correo distinto, ese se respeta.
-- ============================================================

create or replace function web.sync_correo_a_nomina() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_correo text := lower(trim(coalesce(new.correo, '')));
  v_antes  text := case when tg_op = 'UPDATE' then lower(trim(coalesce(old.correo, ''))) else '' end;
begin
  if new.cedula is null or new.rol = 'admin' then return new; end if;
  -- Un correo mal escrito no se copia (y no impide guardar el usuario)
  if length(v_correo) > 120 or (v_correo <> '' and v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then return new; end if;
  update web.nom_empleados e set correo = v_correo, actualizado_en = now()
  where e.cedula = new.cedula and e.correo is distinct from v_correo and e.correo in ('', v_antes);
  return new;
end $$;
revoke all on function web.sync_correo_a_nomina() from public, anon, authenticated;

-- Corre después de trg_sync_perfil_a_nomina (orden alfabético), que es el que crea la ficha
drop trigger if exists trg_sync_perfil_correo on web.perfiles;
create trigger trg_sync_perfil_correo
after insert or update of correo, cedula, apps, rol on web.perfiles
for each row execute function web.sync_correo_a_nomina();

-- ---------- Los que ya están: se llena solo a quien no tiene correo en la ficha ----------
update web.nom_empleados e set correo = lower(trim(p.correo)), actualizado_en = now()
from web.perfiles p
where p.cedula = e.cedula and p.rol <> 'admin' and e.correo = ''
  and length(trim(p.correo)) <= 120 and lower(trim(p.correo)) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$';

-- ---------- Daviplata como medio de pago de la ficha ----------
alter table web.nom_empleados drop constraint if exists nom_empleados_medio_pago_check;
alter table web.nom_empleados add constraint nom_empleados_medio_pago_check
  check (medio_pago in ('Bancolombia', 'Nequi', 'Daviplata', 'Efectivo'));

-- Igual que en el 47, con Daviplata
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
  if v_medio is not null and v_medio not in ('Bancolombia', 'Nequi', 'Daviplata', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_contrato = 'proyecto' and v_fini is not null and v_ffin is not null and v_ffin < v_fini then raise exception 'FECHAS_NO_VALIDAS'; end if;

  if v_id is null then
    insert into web.nom_empleados (nombre, cedula, cargo, telefono, fecha_ingreso, periodo, salario, bono, bono_salarial,
      forma_pago, banco, tipo_cuenta, cuenta, eps, pension, caja, arl_riesgo, nota, por_confirmar, activo, retiro,
      tipo_contrato, zona_trabajo, auxilio_transporte, aplica_seguridad_social, bono_fijo_mensual, tarifa_diaria,
      nombre_proyecto, fecha_inicio, fecha_fin, medio_pago, numero_cuenta, correo, bono_junto)
    values (v_nombre, v_ced, left(trim(coalesce(p->>'cargo', '')), 60), v_tel, nullif(p->>'fecha_ingreso', '')::date, v_per,
      web.nom_valor(p->>'salario'), web.nom_valor(p->>'bono'), (p->>'bono_salarial')::boolean,
      v_pago, left(trim(coalesce(p->>'banco', '')), 40), v_tipo, v_cuenta,
      left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60), left(trim(coalesce(p->>'caja', '')), 60),
      v_arl, left(trim(coalesce(p->>'nota', '')), 300), coalesce((p->>'por_confirmar')::boolean, false),
      v_activo, case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      v_contrato, v_zona, coalesce((p->>'auxilio_transporte')::boolean, false),
      coalesce((p->>'aplica_seguridad_social')::boolean, v_contrato <> 'diario'),
      coalesce(web.nom_valor(p->>'bono_fijo_mensual'), 0), coalesce(nullif(p->>'tarifa_diaria', '')::numeric, 0),
      left(trim(coalesce(p->>'nombre_proyecto', '')), 120), v_fini, v_ffin, v_medio, v_numcta, v_correo, coalesce((p->>'bono_junto')::boolean, false))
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
      bono_junto = coalesce((p->>'bono_junto')::boolean, web.nom_empleados.bono_junto),
      correo = case when p ? 'correo' then v_correo else web.nom_empleados.correo end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.nom_anotar(case when v_antes is null then 'crear' else 'editar' end, v.id, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;
revoke all on function web.nom_guardar_empleado(jsonb) from public, anon;
grant execute on function web.nom_guardar_empleado(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- Verificación: por_copiar debe ser 0
select
  (select count(*) from web.nom_empleados e join web.perfiles p on p.cedula = e.cedula and p.rol <> 'admin' where e.correo = '' and coalesce(p.correo, '') <> '') as por_copiar_0,
  (select count(*) from web.nom_empleados e where web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula) and e.correo <> '') as con_correo,
  (select count(*) from web.nom_empleados e where web.nom_registrado(e.cedula) and not web.nom_excluido(e.cedula) and e.correo = '') as sin_correo;
