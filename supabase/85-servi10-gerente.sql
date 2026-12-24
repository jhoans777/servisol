-- ============================================================
-- Servisol Group · 85 · Servi 10: dos tipos de empleado, bombero y gerente
-- Ejecutar DESPUÉS del 84 (usa el 34, 35, 37, 40, 66 y 70), en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar más de una vez. Si vuelve a ejecutar el 34 o el 66, ejecute también este al final.
--
--   Bombero: como hasta hoy. Entra en el cuadro y se le pagan sueldo, recargos y horas extra.
--   Gerente: sueldo fijo en la nómina de Servi 10. No entra en el cuadro, ni en la asignación automática, ni tiene turno fijo.
--     Sus vacaciones, incapacidades y permisos se registran igual, en Personal.
--   El tipo es solo para el cuadro y la nómina: NO da permiso de entrar. El acceso sigue saliendo de Usuarios (puesto servi10).
--   La primera vez, quien ya es gerente de Servi 10 en Usuarios y tiene ficha aquí (misma cédula) pasa a gerente.
--     A esa persona se le quitan los días "no remunerado" pintados a mano en el cuadro para que no saliera en turnos,
--     porque dejarían su pago en cero. Quedan anotados en s10_auditoria. No se toca ninguna quincena cerrada.
--   Nómina general: no cambia. Quien tiene ficha en Servi 10 ya queda por fuera de ella por su cédula (43 y 46).
-- ============================================================

-- Todo o nada: si algo falla, no queda ningún cambio
begin;
set local lock_timeout = '4s';

-- ---------- Nadie pasa a gerente dejando turnos trabajados sin pagar ----------
create or replace function web.s10_pasa_a_gerente() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if new.tipo <> 'gerente' then return new; end if;
  new.turno_fijo := null;
  if tg_op = 'UPDATE' and old.tipo <> 'gerente' then
    -- Los turnos ya trabajados se pagan como bombero: primero se cierra esa quincena
    if exists (select 1 from web.s10_cuadro c where c.bombero_id = new.id and c.turno_id is not null and c.fecha < v_hoy and not web.s10_q_cerrada(c.fecha))
      then raise exception 'TURNOS_SIN_CERRAR'; end if;
    delete from web.s10_cuadro c where c.bombero_id = new.id and (c.turno_id is not null or c.novedad = 'DES')
      and c.fecha >= v_hoy and not web.s10_q_cerrada(c.fecha);
  end if;
  return new;
end $$;

-- ---------- El cuadro no recibe turnos ni descansos de un gerente (sí sus vacaciones y permisos) ----------
create or replace function web.s10_cuadro_sin_gerente() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.turno_id is not null or new.novedad = 'DES')
     and exists (select 1 from web.s10_bomberos b where b.id = new.bombero_id and b.tipo = 'gerente') then raise exception 'ES_GERENTE'; end if;
  return new;
end $$;
revoke all on function web.s10_pasa_a_gerente(), web.s10_cuadro_sin_gerente() from public, anon, authenticated;

-- ---------- La columna, y el paso a gerente (solo la primera vez) ----------
do $$
declare v_primera boolean; v_ids uuid[]; v_antes jsonb;
begin
  v_primera := not exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 's10_bomberos' and column_name = 'tipo');
  alter table web.s10_bomberos add column if not exists tipo text not null default 'bombero'
    constraint s10_bomberos_tipo check (tipo in ('bombero', 'gerente'));

  drop trigger if exists s10_pasa_a_gerente on web.s10_bomberos;
  create trigger s10_pasa_a_gerente before insert or update on web.s10_bomberos
    for each row execute function web.s10_pasa_a_gerente();
  drop trigger if exists s10_cuadro_sin_gerente on web.s10_cuadro;
  create trigger s10_cuadro_sin_gerente before insert or update on web.s10_cuadro
    for each row execute function web.s10_cuadro_sin_gerente();

  if not v_primera then return; end if;
  select array_agg(b.id) into v_ids from web.s10_bomberos b join web.perfiles p on p.cedula = b.cedula
    where b.activo and p.activo and p.rol = 'gerente' and 'servi10' = any (p.apps);
  if cardinality(v_ids) > 1 then raise exception 'Hay más de un gerente de Servi 10 en Usuarios con ficha aquí. No quedó ningún cambio.'; end if;
  if v_ids is null then return; end if;

  update web.s10_bomberos set tipo = 'gerente', actualizado_en = now() where id = any (v_ids);
  with quitados as (
    delete from web.s10_cuadro c where c.bombero_id = any (v_ids) and c.novedad = 'NR' and not web.s10_q_cerrada(c.fecha)
      and not exists (select 1 from web.s10_ausencias a where a.bombero_id = c.bombero_id and not a.cancelada and c.fecha between a.desde and a.hasta)
    returning c.fecha
  ) select jsonb_agg(fecha order by fecha) into v_antes from quitados;
  perform web.s10_anotar('pasar_a_gerente', v_ids[1]::text, 'Instalación del 85',
    jsonb_build_object('tipo', 'bombero', 'dias_nr', coalesce(v_antes, '[]'::jsonb)), jsonb_build_object('tipo', 'gerente'));
end $$;

-- ---------- Guardar la ficha: igual que en el 34, ahora con el tipo ----------
-- Sin el dato (página atrasada, retirar o reactivar), el tipo queda como estaba
create or replace function web.s10_guardar_bombero(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid := nullif(p->>'id', '')::uuid;
  v_antes  jsonb;
  v        web.s10_bomberos;
  v_nombre text := trim(regexp_replace(coalesce(p->>'nombre', ''), '\s+', ' ', 'g'));
  v_ced    text := nullif(regexp_replace(coalesce(p->>'cedula', ''), '[^0-9]', '', 'g'), '');
  v_tel    text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9]', '', 'g');
  v_medio  text := coalesce(nullif(p->>'medio_pago', ''), 'Efectivo');
  v_cuenta text := regexp_replace(coalesce(p->>'numero_cuenta', ''), '[^0-9-]', '', 'g');
  v_activo boolean := coalesce((p->>'activo')::boolean, true);
  v_tipo   text := nullif(p->>'tipo', '');
  v_cargo  text := nullif(left(trim(coalesce(p->>'cargo', '')), 60), '');
  v_hoy    date := (now() at time zone 'America/Bogota')::date;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  if length(v_nombre) < 2 then raise exception 'FALTA_NOMBRE'; end if;
  if v_ced is not null and v_ced !~ '^[0-9]{5,12}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
  if length(v_tel) > 15 then raise exception 'TELEFONO_NO_VALIDO'; end if;
  if v_medio not in ('Bancolombia', 'Nequi', 'Daviplata', 'Efectivo') then raise exception 'PAGO_NO_VALIDO'; end if;
  if v_tipo is not null and v_tipo not in ('bombero', 'gerente') then raise exception 'TIPO_NO_VALIDO'; end if;
  if v_medio = 'Efectivo' then v_cuenta := ''; end if;
  if length(v_cuenta) > 24 then raise exception 'CUENTA_NO_VALIDA'; end if;

  if v_id is null then
    v_tipo := coalesce(v_tipo, 'bombero');
    insert into web.s10_bomberos (nombre, cedula, telefono, tipo, cargo, fecha_ingreso, salario, auxilio_transporte, medio_pago,
      numero_cuenta, eps, pension, nota, activo, retiro)
    values (v_nombre, v_ced, v_tel, v_tipo, coalesce(v_cargo, initcap(v_tipo)),
      nullif(p->>'fecha_ingreso', '')::date, web.s10_valor(p->>'salario'), coalesce((p->>'auxilio_transporte')::boolean, true),
      v_medio, v_cuenta, left(trim(coalesce(p->>'eps', '')), 60), left(trim(coalesce(p->>'pension', '')), 60),
      left(trim(coalesce(p->>'nota', '')), 300), v_activo,
      case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end)
    returning * into v;
  else
    select to_jsonb(b) into v_antes from web.s10_bomberos b where b.id = v_id;
    if v_antes is null then raise exception 'NO_EXISTE'; end if;
    v_tipo := coalesce(v_tipo, v_antes->>'tipo');
    update web.s10_bomberos set
      nombre = v_nombre, cedula = v_ced, telefono = v_tel, tipo = v_tipo, cargo = coalesce(v_cargo, initcap(v_tipo)),
      fecha_ingreso = nullif(p->>'fecha_ingreso', '')::date, salario = web.s10_valor(p->>'salario'),
      auxilio_transporte = coalesce((p->>'auxilio_transporte')::boolean, true),
      medio_pago = v_medio, numero_cuenta = v_cuenta,
      eps = left(trim(coalesce(p->>'eps', '')), 60), pension = left(trim(coalesce(p->>'pension', '')), 60),
      nota = left(trim(coalesce(p->>'nota', '')), 300), activo = v_activo,
      retiro = case when v_activo then null else coalesce(nullif(p->>'retiro', '')::date, v_hoy) end,
      actualizado_en = now()
    where id = v_id
    returning * into v;
  end if;
  perform web.s10_anotar(case when v_antes is null then 'crear_bombero' else 'editar_bombero' end, v.id::text, null, v_antes, to_jsonb(v));
  return v.id;
exception when unique_violation then raise exception 'CEDULA_REPETIDA';
end $$;
revoke all on function web.s10_guardar_bombero(jsonb) from public, anon;
grant execute on function web.s10_guardar_bombero(jsonb) to authenticated;

-- ---------- Inicio: "Bomberos activos" no cuenta al gerente ----------
do $$
declare d text := pg_get_functiondef('web.inicio_servi10()'::regprocedure);
begin
  if d not like '%where activo and tipo = ''bombero''%' then
    if d not like '%from web.s10_bomberos where activo)%' then raise exception 'inicio_servi10 no es la esperada (66). No quedó ningún cambio.'; end if;
    execute replace(d, 'from web.s10_bomberos where activo)', 'from web.s10_bomberos where activo and tipo = ''bombero'')');
  end if;
end $$;

commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'cada empleado tiene su tipo' as que, (select count(*) = 1 from information_schema.columns where table_schema = 'web' and table_name = 's10_bomberos' and column_name = 'tipo' and is_nullable = 'NO') as bien
union all select 'el gerente de Usuarios quedó como gerente aquí', exists (select 1 from web.s10_bomberos b join web.perfiles p on p.cedula = b.cedula
  where b.tipo = 'gerente' and p.rol = 'gerente' and 'servi10' = any (p.apps))
union all select 'ningún gerente sale en la nómina general', not exists (select 1 from web.s10_bomberos b join web.nom_empleados e on e.cedula = b.cedula
  where b.tipo = 'gerente' and (web.nom_registrado(e.cedula) or not web.nom_excluido(e.cedula)))
union all select 'ningún gerente tiene días sin pagar pintados en el cuadro', not exists (select 1 from web.s10_cuadro c join web.s10_bomberos b on b.id = c.bombero_id
  where b.tipo = 'gerente' and c.novedad = 'NR' and not web.s10_q_cerrada(c.fecha)
    and not exists (select 1 from web.s10_ausencias a where a.bombero_id = b.id and not a.cancelada and c.fecha between a.desde and a.hasta))
union all select 'el cuadro no recibe turnos de un gerente', (select count(*) = 2 from pg_trigger where tgname in ('s10_cuadro_sin_gerente', 's10_pasa_a_gerente') and tgenabled <> 'D')
union all select 'el público no entra', not has_function_privilege('anon', 'web.s10_guardar_bombero(jsonb)', 'execute') and not has_table_privilege('anon', 'web.s10_bomberos', 'select');
