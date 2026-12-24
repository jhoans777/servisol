-- Servisol Group · Parqueadero: a quien ya no trabaja ahí (cuenta eliminada, bloqueada o sin ese puesto) se le quitan los turnos y descansos que no han empezado.
-- Va después del 87. Se puede repetir. Lo ya trabajado y lo ya pagado no se toca, y lo que se quita queda guardado en web.parq_auditoria.
begin;

create or replace function web.parq_quitar_futuros(p_persona uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare quitado jsonb;
begin
  if exists (select 1 from web.perfiles where id = p_persona and activo and rol = 'empleado' and apps && array['parqueadero', 'celador']) then return 0; end if;
  with d as (delete from web.parq_agenda a where a.persona = p_persona and a.dia >= web.parq_hoy() and not web.parq_dia_pagado(a.persona, a.dia)
      and not exists (select 1 from web.parq_agenda b where b.persona = a.persona and b.dia = a.dia and b.tipo = 'turno'
        and b.dia + b.inicia <= now() at time zone 'America/Bogota')
    returning a.*) select jsonb_agg(to_jsonb(d)) into quitado from d;
  if quitado is null then return 0; end if;
  perform web.parq_anotar('quitar turnos de quien ya no trabaja', p_persona::text, '', quitado, null);
  return jsonb_array_length(quitado);
end $$;

create or replace function web.parq_perfil_salio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform web.parq_quitar_futuros(old.id);
  return null;
end $$;
drop trigger if exists trg_parq_perfil_salio on web.perfiles;
create trigger trg_parq_perfil_salio after delete or update of activo, rol, apps on web.perfiles
for each row execute function web.parq_perfil_salio();

revoke all on function web.parq_quitar_futuros(uuid), web.parq_perfil_salio() from public, anon, authenticated;

-- Los que ya se habían ido antes de instalar este archivo
select web.parq_quitar_futuros(x.persona) from (select distinct persona from web.parq_agenda where dia >= web.parq_hoy()) x;
commit;

-- Comprobación: todas las filas deben decir true
select 'nadie que ya no trabaja tiene turnos por hacer' as que, not exists (select 1 from web.parq_agenda a where a.dia > web.parq_hoy() and not web.parq_dia_pagado(a.persona, a.dia)
  and not exists (select 1 from web.perfiles p where p.id = a.persona and p.activo and p.rol = 'empleado' and p.apps && array['parqueadero', 'celador'])) as bien
union all select 'se quitan solos al eliminar o bloquear', exists (select 1 from pg_trigger where tgname = 'trg_parq_perfil_salio' and tgenabled <> 'D')
union all select 'nadie lo corre por fuera', not has_function_privilege('authenticated', 'web.parq_quitar_futuros(uuid)', 'EXECUTE');
