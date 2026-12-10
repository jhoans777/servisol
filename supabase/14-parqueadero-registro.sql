-- ============================================================
-- Servisol Group · Registro con turno abierto y próximo turno.
-- Ejecutar DESPUÉS de 10. Se puede repetir sin borrar nada.
--
--   * Ningún carro entra si no hay un turno abierto, y queda anotado de quién era el turno.
--     El empleado registra en su propio turno; el gerente y el administrador, en el que esté abierto.
--   * Cada empleado puede ver cuál es su próximo turno del horario.
-- ============================================================

alter table web.parq_estadias add column if not exists entrada_turno_nombre text not null default '';

create or replace function web.parq_entrada_con_turno() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t web.parq_turnos;
begin
  if new.estado <> 'abierta' then return new; end if; -- una salida de otro día ya busca su propio turno
  select * into t from web.parq_turnos where cerrado_en is null for share;
  if not found then raise exception 'SIN_TURNO'; end if;
  if t.abierto_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'TURNO_DE_OTRO'; end if;
  new.entrada_turno_nombre := t.abierto_por_nombre;
  return new;
end;
$$;
revoke all on function web.parq_entrada_con_turno() from public, anon, authenticated;
drop trigger if exists parq_entrada_turno on web.parq_estadias;
create trigger parq_entrada_turno before insert on web.parq_estadias for each row
  execute function web.parq_entrada_con_turno();

-- El turno de ahora (si lo hay) y el que sigue, solo de quien pregunta. Hora de Colombia.
create or replace function web.mis_turnos() returns jsonb
language sql stable security definer set search_path = '' as $$
  with a as (
    select horario, dia, inicia, termina, dia + inicia as ini,
      dia + termina + case when termina <= inicia then interval '1 day' else interval '0' end as fin
    from web.parq_agenda
    where persona = auth.uid() and como = 'empleado' and tipo = 'turno' and not falto and dia >= web.parq_hoy() - 1
      and exists (select 1 from web.perfiles p where p.id = auth.uid() and p.activo and 'parqueadero' = any (p.apps))
  ), s as (
    select *, now() at time zone 'America/Bogota' as ya from a
    where fin > now() at time zone 'America/Bogota' order by ini limit 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('puesto', 'parqueadero', 'horario', horario, 'dia', dia,
    'inicia', to_char(inicia, 'HH24:MI'), 'termina', to_char(termina, 'HH24:MI'), 'ahora', ini <= ya) order by ini), '[]'::jsonb) from s;
$$;
revoke all on function web.mis_turnos() from public, anon, authenticated;
grant execute on function web.mis_turnos() to authenticated;

notify pgrst, 'reload schema';
