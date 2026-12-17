-- EDS Servi 10. Actualización de instalaciones existentes. Repetible.
begin;
lock table web.s10_turnos in share row exclusive mode;
do $$
declare
  anterior web.s10_turnos%rowtype;
  horario constant jsonb := '[{"desde":"12:00","hasta":"22:00"}]';
begin
  select * into anterior from web.s10_turnos where codigo = '8';
  if found and anterior.tramos <> horario then
    if anterior.tramos <> '[{"desde":"07:00","hasta":"16:00"}]'::jsonb
       or exists (select 1 from web.s10_turnos where upper(codigo) = '8D') then
      raise exception 'Revise los códigos 8 y 8D antes de instalar la contingencia';
    end if;
    -- Mantener el UUID y los tramos de todas las asignaciones históricas.
    update web.s10_turnos set codigo = '8D', activo = false, actualizado_en = now()
    where id = anterior.id;
  end if;
  if not exists (select 1 from web.s10_turnos where codigo = '8') then
    insert into web.s10_turnos (codigo,nombre,tramos,horas,color,orden,activo)
    values ('8','Medio Día Extendido',horario,web.s10_horas_tramos(horario),'#0066a6',8,true);
  else
    update web.s10_turnos set nombre = 'Medio Día Extendido', color = '#0066a6',
      horas = web.s10_horas_tramos(horario), activo = true
    where codigo = '8' and tramos = horario;
  end if;
end $$;
commit;
