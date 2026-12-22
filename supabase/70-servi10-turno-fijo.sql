-- EDS Servi 10: turno fijo de un empleado. La asignación automática siempre le pone ese turno. Repetible.
begin;
alter table web.s10_bomberos add column if not exists turno_fijo uuid references web.s10_turnos(id) on delete set null;

-- p_turno vacío: deja de tener turno fijo y vuelve a rotar
create or replace function web.s10_turno_fijo(p_bombero uuid, p_turno uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes uuid;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  select b.turno_fijo into v_antes from web.s10_bomberos b where b.id = p_bombero for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  if p_turno is not null and not exists (select 1 from web.s10_turnos t where t.id = p_turno and t.activo and not t.eliminado) then
    raise exception 'TURNO_NO_EXISTE';
  end if;
  update web.s10_bomberos set turno_fijo = p_turno, actualizado_en = now() where id = p_bombero;
  perform web.s10_anotar('turno_fijo', p_bombero::text, null, jsonb_build_object('turno', v_antes), jsonb_build_object('turno', p_turno));
end $$;

-- Al borrar un turno, quien lo tenía fijo vuelve a rotar
create or replace function web.s10_eliminar_turno(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  select to_jsonb(t) into v_antes from web.s10_turnos t where t.id = p_id and not t.eliminado for update;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  update web.s10_bomberos set turno_fijo = null where turno_fijo = p_id;
  begin
    delete from web.s10_turnos t where t.id = p_id;
  exception when foreign_key_violation or restrict_violation then
    update web.s10_turnos set eliminado = true, activo = false, actualizado_en = now() where id = p_id;
  end;
  perform web.s10_anotar('eliminar_turno', p_id::text, null, v_antes, null);
end $$;
revoke all on function web.s10_turno_fijo(uuid, uuid), web.s10_eliminar_turno(uuid) from public, anon;
grant execute on function web.s10_turno_fijo(uuid, uuid), web.s10_eliminar_turno(uuid) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Comprobación: las dos deben dar true
select exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 's10_bomberos' and column_name = 'turno_fijo') as columna,
  has_function_privilege('authenticated', 'web.s10_turno_fijo(uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'web.s10_turno_fijo(uuid, uuid)', 'execute') as permisos;
