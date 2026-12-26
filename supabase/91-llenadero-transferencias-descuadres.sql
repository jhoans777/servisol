-- ============================================================
-- Servisol Group · 91 · Llenadero: transferencias por comprobar y descuadres del medidor
-- Ejecutar DESPUÉS del 90, en Supabase > SQL Editor > New query > Run. Se puede ejecutar más de una vez.
-- No borra datos ni cambia ventas, cajas o cierres. Córralo ANTES de publicar la página.
--   1 · El gerente marca si cada transferencia llegó al banco. El comprobante se sigue mandando por el grupo: aquí no se guarda foto.
--   2 · Reportes → Cuentas del mes muestra las transferencias y los turnos con descuadre, con el motivo que escribió quien cerró.
-- El motivo viaja en el resumen del turno (resumen->>'motivoMedidor'): cerrar un turno sigue igual.
-- ============================================================
begin;

do $$ begin
  if to_regprocedure('web.llen_hoja_mes(date)') is null or to_regprocedure('web.turnos_anotar(text, text, text, text, jsonb, jsonb)') is null then
    raise exception 'Primero instale los archivos 71 y 76';
  end if;
end $$;

-- Va en tabla aparte: revisar no toca la venta, y así también se puede revisar una de un mes ya cerrado
create table if not exists web.llen_transferencias (
  despacho_id text primary key,
  estado text not null check (estado in ('llego', 'no_llego')),
  revisado_por uuid,
  revisado_nombre text not null default '',
  revisado_en timestamptz not null default now()
);
alter table web.llen_transferencias enable row level security;
revoke all on web.llen_transferencias from public, anon, authenticated;

-- Si la venta se anula, o cambia el valor o la forma de pago, lo revisado ya no vale
create or replace function web.llen_transferencia_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from web.llen_transferencias where despacho_id = old.id;
  return null;
end;
$$;
drop trigger if exists trg_llen_transferencia_cambio on web.llen_despachos;
create trigger trg_llen_transferencia_cambio after update on web.llen_despachos for each row
  when ((old.valor, old.modo, old.medio) is distinct from (new.valor, new.modo, new.medio)) execute function web.llen_transferencia_cambio();
drop trigger if exists trg_llen_transferencia_borrada on web.llen_despachos;
create trigger trg_llen_transferencia_borrada after delete on web.llen_despachos for each row execute function web.llen_transferencia_cambio();

-- p_estado null: vuelve a quedar por revisar. No cambia la caja ni lo cobrado
create or replace function web.llen_transferencia_revisar(p_id text, p_estado text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_antes text;
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if p_estado is not null and p_estado not in ('llego', 'no_llego') then raise exception 'VALOR_NO_VALIDO'; end if;
  perform 1 from web.llen_despachos where id = p_id and modo = 'Contado' and medio = 'Transferencia' for update;
  if not found then raise exception 'NO_ES_TRANSFERENCIA'; end if;
  select estado into v_antes from web.llen_transferencias where despacho_id = p_id;
  if v_antes is not distinct from p_estado then return; end if;
  if p_estado is null then delete from web.llen_transferencias where despacho_id = p_id;
  else
    insert into web.llen_transferencias (despacho_id, estado, revisado_por, revisado_nombre)
      values (p_id, p_estado, auth.uid(), coalesce((select nombre from web.perfiles where id = auth.uid()), ''))
      on conflict (despacho_id) do update set estado = excluded.estado, revisado_por = excluded.revisado_por, revisado_nombre = excluded.revisado_nombre, revisado_en = now();
  end if;
  -- La primera revisión ya dice quién y cuándo. Cambiar de opinión sí queda anotado
  if v_antes is not null then
    perform web.turnos_anotar('llenadero', 'cambió la revisión de una transferencia', p_id, null, jsonb_build_object('estado', v_antes), jsonb_build_object('estado', p_estado));
  end if;
end;
$$;

-- Lo que el gerente revisa en el mes. Las transferencias se exigen desde el día en que empezó la revisión; las de antes se ven, pero no quedan debiendo.
-- El descuadre es lo que marcó el medidor menos lo anotado. En los turnos que se cerraron solos es lo que marcaba el medidor contra lo despachado
create or replace function web.llen_revision_mes(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a date := date_trunc('month', p_mes::timestamp)::date; b date; v_inicio constant date := '2026-12-27';
begin
  if not web.es_jefe('llenadero') then raise exception 'SIN_PERMISO'; end if;
  if a is null or a < date '2020-01-01' or a > web.llen_hoy() then raise exception 'FECHA_NO_VALIDA'; end if;
  b := (a + interval '1 month')::date - 1;
  return jsonb_build_object(
    'transferencias', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'fecha', d.fecha, 'en', d.creado_en, 'placa', d.placa, 'empresa', coalesce(nullif(d.conductor, ''), d.empresa),
        'm3', d.m3, 'valor', d.valor, 'por', d.operador, 'estado', r.estado, 'reviso', r.revisado_nombre, 'exige', d.fecha >= v_inicio) order by d.fecha desc, d.creado_en desc, d.id), '[]'::jsonb)
      from web.llen_despachos d left join web.llen_transferencias r on r.despacho_id = d.id
      where d.fecha between a and b and d.modo = 'Contado' and d.medio = 'Transferencia' and d.valor > 0 and d.id not like 'hd%'),
    'atrasadas', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(d.valor), 0), 'desde', min(d.fecha))
      from web.llen_despachos d where d.fecha >= v_inicio and d.fecha < a and d.modo = 'Contado' and d.medio = 'Transferencia' and d.valor > 0 and d.id not like 'hd%'
        and not exists (select 1 from web.llen_transferencias r where r.despacho_id = d.id)),
    'descuadres', (select coalesce(jsonb_agg(jsonb_build_object('turno', x.id, 'numero', x.numero, 'fecha', x.fecha, 'cerrado', x.cerrado_en, 'nombre', x.operador, 'ini', x.v_ini, 'fin', case when x.solo then x.v_real else x.fin end,
        'm3', x.v_m3, 'dif', x.dif, 'solo', x.solo, 'motivo', left(coalesce(x.resumen->>'motivoMedidor', ''), 200)) order by x.cerrado_en desc), '[]'::jsonb)
      from (select t.*, s.v_m3, coalesce(t.ini, s.v_primera) v_ini, t.resumen ? 'automatico' solo, (t.resumen->'automatico'->>'lectura_medidor')::bigint v_real,
          case when t.resumen ? 'automatico' then coalesce((t.resumen->'automatico'->>'diferencia')::bigint, 0) else t.fin - coalesce(t.ini, s.v_primera) - s.v_m3 end dif
        from web.llen_turnos t
        cross join lateral (select coalesce(sum(d.m3), 0)::bigint v_m3, (array_agg(d.ini order by d.creado_en, d.id))[1] v_primera from web.llen_despachos d where d.turno_id = t.id and not (d.ini = 0 and d.fin = 0)) s
        where t.fecha between a and b and t.cerrado_en is not null and t.id not like 'hist-%') x
      where x.dif <> 0));
end;
$$;

revoke all on function web.llen_transferencia_cambio(), web.llen_transferencia_revisar(text, text), web.llen_revision_mes(date) from public, anon, authenticated;
grant execute on function web.llen_transferencia_revisar(text, text), web.llen_revision_mes(date) to authenticated;
commit;
notify pgrst, 'reload schema';

-- Revisión: debe mostrar true en todas las filas
select 'el gerente revisa las transferencias' as que, has_function_privilege('authenticated', 'web.llen_transferencia_revisar(text, text)', 'EXECUTE') and has_function_privilege('authenticated', 'web.llen_revision_mes(date)', 'EXECUTE') as bien
union all select 'si la venta cambia se vuelve a revisar', (select count(*) = 2 from pg_trigger where tgname in ('trg_llen_transferencia_cambio', 'trg_llen_transferencia_borrada'))
union all select 'nadie cambia lo revisado por fuera', not has_table_privilege('authenticated', 'web.llen_transferencias', 'SELECT') and not has_table_privilege('authenticated', 'web.llen_transferencias', 'INSERT')
union all select 'el público no entra', not has_function_privilege('anon', 'web.llen_revision_mes(date)', 'EXECUTE') and not has_function_privilege('anon', 'web.llen_transferencia_revisar(text, text)', 'EXECUTE');
