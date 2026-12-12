-- Parqueadero · Un pago que cubre varios carros de la misma empresa con un solo comprobante (instalar después del 19, 20 y 22)
-- Cada carro queda con su propio pago (para anular uno sin tocar los demás), y todos comparten el número de grupo y la foto.

alter table web.parq_mensualidades add column if not exists grupo uuid;
create index if not exists parq_mensualidades_grupo on web.parq_mensualidades (grupo) where grupo is not null;
-- La foto ya no es única por pago: los pagos de un mismo grupo la comparten. Sigue siendo única entre pagos sueltos.
drop index if exists web.parq_mensualidades_foto;
create unique index if not exists parq_mensualidades_foto_suelta on web.parq_mensualidades (foto) where grupo is null;

-- p_items: [{"id": uuid, "placa": "ABC123", "meses": 1, "vence": "2026-12-01" o null, "esperado": 300000}, ...]
-- p_pagado: lo que entregó el cliente; tiene que ser igual a la suma de lo que cubre.
create or replace function web.parq_pagar_grupo(p_grupo uuid, p_items jsonb, p_pagado bigint, p_medio text, p_foto text, p_gerencia boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare it jsonb; m web.parq_mensuales; v_total bigint := 0; v_empresa text; out jsonb := '[]'::jsonb; n int;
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
  if not web.parq_foto_valida(p_grupo, p_foto, false) then raise exception 'FOTO_NO_VALIDA'; end if;
  if p_pagado is null or p_pagado <> (select sum((e->>'esperado')::bigint) from jsonb_array_elements(p_items) e) then raise exception 'PAGO_NO_CUADRA'; end if;

  for it in select e from jsonb_array_elements(p_items) e order by web.parq_placa(e->>'placa') loop -- siempre en el mismo orden: sin bloqueos cruzados
    m := web.parq_pagar_mes((it->>'id')::uuid, it->>'placa', (it->>'meses')::int, nullif(it->>'vence', '')::date, (it->>'esperado')::bigint, p_medio, p_gerencia, null, '');
    if v_empresa is null then v_empresa := m.empresa; end if;
    update web.parq_mensualidades set grupo = p_grupo, foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = (it->>'id')::uuid;
    v_total := v_total + (it->>'esperado')::bigint;
    out := out || to_jsonb(m);
  end loop;
  perform web.parq_anotar('pago de varios carros', p_grupo::text, null, null,
    jsonb_build_object('empresa', v_empresa, 'carros', n, 'valor', v_total, 'placas', (select jsonb_agg(e->>'placa') from jsonb_array_elements(p_items) e)));
  return out;
end;
$$;

-- Cambiar la foto: en un pago de varios carros se cambia la de todos
create or replace function web.parq_foto_mes(p_id uuid, p_foto text) returns web.parq_mensualidades
language plpgsql security definer set search_path = '' as $$
declare x web.parq_mensualidades; antes text;
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into x from web.parq_mensualidades where id = p_id for update;
  if not found then raise exception 'PAGO_NO_EXISTE'; end if;
  if x.creado_por is distinct from auth.uid() and not web.es_jefe('parqueadero') then raise exception 'SIN_PERMISO'; end if;
  if x.foto = p_foto then return x; end if; -- repetido
  if p_foto is null or not web.parq_foto_valida(coalesce(x.grupo, p_id), p_foto, true) then raise exception 'FOTO_NO_VALIDA'; end if;
  antes := x.foto;
  if x.grupo is null then
    update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where id = p_id returning * into x;
  else
    update web.parq_mensualidades set foto = p_foto, foto_por = web.parq_yo(), foto_en = now() where grupo = x.grupo;
    select * into x from web.parq_mensualidades where id = p_id;
  end if;
  perform web.parq_anotar('foto de mensualidad', x.placa, null, jsonb_build_object('foto', antes), jsonb_build_object('foto', p_foto, 'grupo', x.grupo));
  return x;
end;
$$;

revoke all on function web.parq_pagar_grupo(uuid, jsonb, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function web.parq_pagar_grupo(uuid, jsonb, bigint, text, text, boolean) to authenticated;
revoke all on function web.parq_foto_mes(uuid, text) from public, anon, authenticated;
grant execute on function web.parq_foto_mes(uuid, text) to authenticated;

notify pgrst, 'reload schema';
