-- ============================================================
-- Servisol Group · Teléfono del personal y celadores solo de noche.
-- Ejecutar DESPUÉS de 10. Se puede repetir sin borrar nada.
-- Si vuelve a ejecutar 10, ejecute también este al final.
--
--   * Teléfono de contacto en la ficha de cada usuario (opcional).
--   * El celador solo se puede agendar en turnos que pasan la medianoche (6 p. m. a 6 a. m.).
-- ============================================================

-- ---------- Teléfono ----------
alter table web.perfiles add column if not exists telefono text;
do $$ begin
  alter table web.perfiles add constraint perfiles_telefono check (telefono ~ '^[0-9]{7,15}$');
exception when duplicate_object then null; end $$;

-- ---------- Celadores: solo la noche ----------
-- p_tipo null = quitar lo agendado ese día
create or replace function web.parq_agendar(p_persona uuid, p_dia date, p_tipo text, p_horario uuid default null,
  p_como text default 'empleado', p_nota text default '', p_falto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p web.perfiles; h web.parq_horarios;
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if p_tipo is null then
    delete from web.parq_agenda where persona = p_persona and dia = p_dia;
    return web.parq_semana(p_dia);
  end if;
  select * into p from web.perfiles where id = p_persona and activo and rol = 'empleado'
    and case p_como when 'celador' then 'celador' when 'empleado' then 'parqueadero' end = any (apps);
  if not found then raise exception 'PERSONA_NO_VALIDA'; end if;
  if p_tipo = 'turno' then
    select * into h from web.parq_horarios where id = p_horario;
    if not found then raise exception 'FALTA_HORARIO'; end if;
    -- El celador solo trabaja de noche (un turno que pasa la medianoche)
    if p_como = 'celador' and h.termina > h.inicia then raise exception 'CELADOR_NOCHE'; end if;
  end if;
  insert into web.parq_agenda as a (persona, persona_nombre, dia, como, tipo, horario_id, horario, inicia, termina, falto, nota, actualizado_por)
  values (p.id, p.nombre, p_dia, p_como, p_tipo, h.id, coalesce(h.nombre, ''), h.inicia, h.termina,
    p_tipo = 'turno' and coalesce(p_falto, false) and p_dia <= web.parq_hoy(), left(trim(coalesce(p_nota, '')), 80), auth.uid())
  on conflict (persona, dia) do update set persona_nombre = excluded.persona_nombre, como = excluded.como, tipo = excluded.tipo,
    horario_id = excluded.horario_id,
    -- mismo turno: se conservan las horas que tenía ese día
    horario = case when a.horario_id = excluded.horario_id then a.horario else excluded.horario end,
    inicia  = case when a.horario_id = excluded.horario_id then a.inicia else excluded.inicia end,
    termina = case when a.horario_id = excluded.horario_id then a.termina else excluded.termina end,
    falto = excluded.falto, nota = excluded.nota, actualizado_por = excluded.actualizado_por;
  return web.parq_semana(p_dia);
end;
$$;

-- Quién puede llamarla (igual que en 10)
revoke all on function web.parq_agendar(uuid, date, text, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function web.parq_agendar(uuid, date, text, uuid, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
