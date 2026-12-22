-- EDS Servi 10: borrar un turno aunque ya esté puesto en algún cuadro. Repetible.
-- Si nunca se usó, se borra. Si ya está en un cuadro, se marca como eliminado: desaparece de la app y de la
-- asignación automática y su código queda libre, pero los días y la nómina que ya lo tienen no se dañan.
begin;
alter table web.s10_turnos add column if not exists eliminado boolean not null default false;

-- El código solo se repite si el otro turno está eliminado
drop index if exists web.s10_turnos_codigo;
create unique index s10_turnos_codigo on web.s10_turnos (upper(codigo)) where not eliminado;

create or replace function web.s10_eliminar_turno(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  if not web.es_jefe('servi10') then raise exception 'SIN_PERMISO'; end if;
  select to_jsonb(t) into v_antes from web.s10_turnos t where t.id = p_id and not t.eliminado for update;
  if v_antes is null then raise exception 'NO_EXISTE'; end if;
  begin
    delete from web.s10_turnos t where t.id = p_id;
  exception when foreign_key_violation or restrict_violation then
    update web.s10_turnos set eliminado = true, activo = false, actualizado_en = now() where id = p_id;
  end;
  perform web.s10_anotar('eliminar_turno', p_id::text, null, v_antes, null);
end $$;
revoke all on function web.s10_eliminar_turno(uuid) from public, anon;
grant execute on function web.s10_eliminar_turno(uuid) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Comprobación: las dos deben dar true
select exists (select 1 from information_schema.columns where table_schema = 'web' and table_name = 's10_turnos' and column_name = 'eliminado') as columna,
  (select indexdef like '%WHERE (NOT eliminado)%' from pg_indexes where schemaname = 'web' and indexname = 's10_turnos_codigo') as codigo_libre;
