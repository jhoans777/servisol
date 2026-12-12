-- ============================================================
-- Servisol Group · Parqueadero: más datos en la ficha de cada placa mensual.
-- Ejecutar DESPUÉS de 20. Se puede repetir sin borrar nada.
--
--   * NIT o cédula del cliente, teléfono del cliente, conductor, teléfono del conductor,
--     fecha de ingreso y una nota.
--   * Los ve todo el que trabaja en el parqueadero; los cambia solo gerente o administrador.
-- ============================================================

alter table web.parq_mensuales add column if not exists nit text not null default '';
alter table web.parq_mensuales add column if not exists tel_cliente text not null default '';
alter table web.parq_mensuales add column if not exists conductor text not null default '';
alter table web.parq_mensuales add column if not exists tel_conductor text not null default '';
alter table web.parq_mensuales add column if not exists ingreso date;
alter table web.parq_mensuales add column if not exists nota text not null default '';

-- Guarda la placa con sus datos de pago (archivo 19) y además los datos de la ficha. Solo jefes.
create or replace function web.parq_guardar_mensual_ficha(p_placa text, p_empresa text, p_convertir boolean, p_vehiculo text, p_vence date,
  p_valor bigint, p_nit text, p_tel_cliente text, p_conductor text, p_tel_conductor text, p_ingreso date, p_nota text)
returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; antes jsonb;
begin
  if p_ingreso > web.parq_hoy() then raise exception 'FECHA_FUTURA'; end if;
  m := web.parq_guardar_mensual_pago(p_placa, p_empresa, p_convertir, p_vehiculo, p_vence, p_valor); -- revisa el permiso
  antes := to_jsonb(m);
  update web.parq_mensuales set
    nit = left(trim(coalesce(p_nit, '')), 40),
    tel_cliente = left(trim(coalesce(p_tel_cliente, '')), 40),
    conductor = left(trim(coalesce(p_conductor, '')), 80),
    tel_conductor = left(trim(coalesce(p_tel_conductor, '')), 40),
    ingreso = p_ingreso,
    nota = left(trim(coalesce(p_nota, '')), 300)
  where placa = m.placa returning * into m;
  if to_jsonb(m) is distinct from antes then perform web.parq_anotar('datos de la ficha mensual', m.placa, null, antes, to_jsonb(m)); end if;
  return m;
end;
$$;

revoke all on function web.parq_guardar_mensual_ficha(text, text, boolean, text, date, bigint, text, text, text, text, date, text) from public, anon, authenticated;
grant execute on function web.parq_guardar_mensual_ficha(text, text, boolean, text, date, bigint, text, text, text, text, date, text) to authenticated;

notify pgrst, 'reload schema';
