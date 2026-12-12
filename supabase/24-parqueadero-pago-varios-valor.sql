-- Parqueadero · En un pago de varios carros, un jefe puede cobrarle a un carro otro valor con su motivo (instalar después del 23)
-- p_items: [{"id", "placa", "meses", "vence", "esperado", "valor"?: 251000, "motivo"?: "..."}, ...]
-- "esperado" es lo calculado (meses × valor del mes); "valor" solo va cuando se cobra distinto. Lo pagado = suma de lo que se cobra.

create or replace function web.parq_pagar_grupo(p_grupo uuid, p_items jsonb, p_pagado bigint, p_medio text, p_foto text, p_gerencia boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare it jsonb; m web.parq_mensuales; v_total bigint := 0; v_empresa text; out jsonb := '[]'::jsonb; n int; v_valor bigint;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  if p_foto is null or p_foto = '' then raise exception 'FALTA_FOTO'; end if;
  -- El celular repitió el envío: se devuelve lo que ya quedó guardado
  if exists (select 1 from web.parq_mensualidades where grupo = p_grupo) then
    if exists (select 1 from web.parq_mensualidades where grupo = p_grupo and (creado_por is distinct from auth.uid() or foto is distinct from p_foto)) then
      raise exception 'REPETIDO';
    end if;
    select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into out from web.parq_mensuales x where x.placa in (select placa from web.parq_mensualidades where grupo = p_grupo);
    return out;
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'FALTAN_CARROS'; end if;
  n := jsonb_array_length(p_items);
  if n < 1 then raise exception 'FALTAN_CARROS'; end if;
  if n > 40 then raise exception 'DEMASIADOS_CARROS'; end if;
  if (select count(distinct web.parq_placa(e->>'placa')) from jsonb_array_elements(p_items) e) <> n then raise exception 'PLACA_REPETIDA'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where e ? 'valor' and jsonb_typeof(e->'valor') <> 'null') and not web.es_jefe('parqueadero') then
    raise exception 'SIN_PERMISO';
  end if;
  if not web.parq_foto_valida(p_grupo, p_foto, false) then raise exception 'FOTO_NO_VALIDA'; end if;
  if p_pagado is null or p_pagado <> (select sum(coalesce((e->>'valor')::bigint, (e->>'esperado')::bigint)) from jsonb_array_elements(p_items) e) then
    raise exception 'PAGO_NO_CUADRA';
  end if;

  for it in select e from jsonb_array_elements(p_items) e order by web.parq_placa(e->>'placa') loop -- siempre en el mismo orden: sin bloqueos cruzados
    v_valor := (it->>'valor')::bigint;
    -- con otro valor, parq_pagar_mes revisa que sea jefe, que el valor no sea negativo y que haya motivo
    m := web.parq_pagar_mes((it->>'id')::uuid, it->>'placa', (it->>'meses')::int, nullif(it->>'vence', '')::date, (it->>'esperado')::bigint,
      p_medio, p_gerencia, v_valor, coalesce(it->>'motivo', ''));
    if v_empresa is null then v_empresa := m.empresa; end if;
    update web.parq_mensualidades set grupo = p_grupo, foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = (it->>'id')::uuid;
    v_total := v_total + coalesce(v_valor, (it->>'esperado')::bigint);
    out := out || to_jsonb(m);
  end loop;
  perform web.parq_anotar('pago de varios carros', p_grupo::text, null, null,
    jsonb_build_object('empresa', v_empresa, 'carros', n, 'valor', v_total, 'placas', (select jsonb_agg(e->>'placa') from jsonb_array_elements(p_items) e),
      'otro_valor', (select jsonb_agg(jsonb_build_object('placa', e->>'placa', 'valor', (e->>'valor')::bigint, 'motivo', e->>'motivo'))
                     from jsonb_array_elements(p_items) e where e ? 'valor' and jsonb_typeof(e->'valor') <> 'null')));
  return out;
end;
$$;

revoke all on function web.parq_pagar_grupo(uuid, jsonb, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function web.parq_pagar_grupo(uuid, jsonb, bigint, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
