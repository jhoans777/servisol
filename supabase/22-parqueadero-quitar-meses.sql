-- Parqueadero · Quitar meses pagados a un mensualizado (instalar después del 19, 20 y 21)
-- Para cuando una placa sale "al día" pero en realidad no ha pagado (por ejemplo, datos cargados de un Excel).
-- La fecha de pago se devuelve uno o más meses y la placa queda debiendo. Solo jefes, con motivo, y queda en el registro de cambios.
-- Si el mes que se quiere quitar tiene un pago registrado en la app, hay que anular ese pago (así también se resta del turno).

create or replace function web.parq_quitar_meses(p_placa text, p_meses int, p_vence date, p_motivo text) returns web.parq_mensuales
language plpgsql security definer set search_path = '' as $$
declare m web.parq_mensuales; antes jsonb; v text := left(trim(coalesce(p_motivo, '')), 200);
begin
  if not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if length(v) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_meses is null or p_meses not between 1 and 12 then raise exception 'MESES_NO_VALIDOS'; end if;
  select * into m from web.parq_mensuales where placa = web.parq_placa(p_placa) for update;
  if not found then raise exception 'YA_NO_ES_MENSUAL'; end if;
  if m.vence is null then raise exception 'SIN_FECHA'; end if;
  if m.vence is distinct from p_vence then raise exception 'PAGO_CAMBIO'; end if; -- alguien pagó o cambió la fecha mientras tanto
  if exists (select 1 from web.parq_mensualidades x where x.placa = m.placa and not x.anulado and x.hasta = m.vence) then
    raise exception 'TIENE_PAGO';
  end if;
  antes := to_jsonb(m);
  update web.parq_mensuales set vence = web.parq_mas_meses(m.vence, -p_meses, m.dia_pago), plazo = null, actualizado_en = now()
  where placa = m.placa returning * into m;
  perform web.parq_anotar('quitar meses pagados', m.placa, v, antes, to_jsonb(m));
  return m;
end;
$$;

revoke all on function web.parq_quitar_meses(text, int, date, text) from public, anon, authenticated;
grant execute on function web.parq_quitar_meses(text, int, date, text) to authenticated;

notify pgrst, 'reload schema';
