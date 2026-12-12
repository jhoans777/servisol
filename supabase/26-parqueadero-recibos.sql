-- ============================================================
-- Servisol Group · Parqueadero: número de recibo y recibo perdido (solo carros diarios).
-- Ejecutar DESPUÉS de 25. Se puede repetir sin borrar nada.
--
--   * Cada carro diario que entra recibe un número consecutivo (1, 2, 3…), el que va en el
--     recibo de entrada. Sin saltos: si el registro falla, el número no se gasta.
--     Los mensualizados y las salidas agregadas después ("Salida de otro día") no llevan número.
--   * Si el cliente perdió el recibo, quien da la salida anota la cédula y el nombre de quien
--     retira el carro. Queda en "Para revisar" del cierre del día.
-- ============================================================

alter table web.parq_estadias add column if not exists numero bigint;
alter table web.parq_estadias add column if not exists recibo_perdido boolean not null default false;
alter table web.parq_estadias add column if not exists retira_nombre text not null default '' check (length(retira_nombre) <= 60);
alter table web.parq_estadias add column if not exists retira_cedula text not null default '' check (length(retira_cedula) <= 20);
create unique index if not exists parq_estadias_numero on web.parq_estadias (numero) where numero is not null;

-- ---------- El contador (una sola fila) ----------
create table if not exists web.parq_contador (
  id boolean primary key default true check (id),
  n  bigint not null default 0
);
insert into web.parq_contador (id) values (true) on conflict (id) do nothing;
alter table web.parq_contador enable row level security;
revoke all on web.parq_contador from public, anon, authenticated;

-- Los diarios que ya están adentro reciben número, del que entró primero al último
with x as (
  select e.id, row_number() over (order by e.entrada_en, e.id) + (select c.n from web.parq_contador c) as r
  from web.parq_estadias e where e.numero is null and e.estado = 'abierta' and e.tipo = 'diario'
)
update web.parq_estadias e set numero = x.r from x where e.id = x.id;
update web.parq_contador set n = greatest(n, (select coalesce(max(numero), 0) from web.parq_estadias)) where id;

-- Al entrar un diario se le pone el siguiente número. Va en la misma operación que la entrada:
-- si la entrada falla, el contador vuelve atrás y no quedan huecos.
create or replace function web.parq_numero_recibo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.numero is null and new.estado = 'abierta' and new.tipo = 'diario' then
    -- "where id": Supabase no deja hacer UPDATE sin WHERE desde la app (la tabla tiene una sola fila)
    update web.parq_contador set n = n + 1 where id returning n into new.numero;
  end if;
  return new;
end;
$$;
revoke all on function web.parq_numero_recibo() from public, anon, authenticated;
drop trigger if exists parq_numero_recibo on web.parq_estadias;
create trigger parq_numero_recibo before insert on web.parq_estadias for each row
  execute function web.parq_numero_recibo();

-- ---------- Recibo perdido ----------
-- Se llama justo antes de cobrar la salida. p_perdido = false lo quita (si se equivocaron).
create or replace function web.parq_recibo_perdido(p_id uuid, p_perdido boolean, p_cedula text default '', p_nombre text default '')
returns web.parq_estadias
language plpgsql security definer set search_path = '' as $$
declare e web.parq_estadias; antes jsonb;
  v_ced text := upper(regexp_replace(coalesce(p_cedula, ''), '[\s.,-]', '', 'g')); v_nom text := left(trim(coalesce(p_nombre, '')), 60);
begin
  if not web.parq_puede() then raise exception 'SIN_PERMISO'; end if;
  select * into e from web.parq_estadias where id = p_id for update;
  if not found or e.estado <> 'abierta' then raise exception 'YA_SALIO'; end if;
  if e.tipo <> 'diario' then raise exception 'ES_MENSUAL'; end if;
  if coalesce(p_perdido, false) then
    if v_ced !~ '^[0-9A-Z]{5,15}$' then raise exception 'CEDULA_NO_VALIDA'; end if;
    if length(v_nom) < 3 then raise exception 'FALTA_RETIRA'; end if;
  else
    v_ced := ''; v_nom := '';
  end if;
  if e.recibo_perdido = coalesce(p_perdido, false) and e.retira_cedula = v_ced and e.retira_nombre = v_nom then return e; end if;
  antes := to_jsonb(e);
  update web.parq_estadias set recibo_perdido = coalesce(p_perdido, false), retira_cedula = v_ced, retira_nombre = v_nom
  where id = p_id returning * into e;
  perform web.parq_anotar(case when e.recibo_perdido then 'recibo perdido' else 'quitar recibo perdido' end, p_id::text, null, antes, to_jsonb(e));
  return e;
end;
$$;
revoke all on function web.parq_recibo_perdido(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function web.parq_recibo_perdido(uuid, boolean, text, text) to authenticated;

-- ---------- Cierre del día: también avisa los recibos perdidos ----------
create or replace function web.parq_especiales(p_turno uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('placa', e.placa, 'calculado', e.calculado, 'cobrado', e.cobrado,
      'corregido', e.corregido, 'anulado', e.cobro_anulado, 'hora_motivo', e.entrada_motivo, 'hora_por', e.entrada_editada_por,
      'agregada', e.agregada, 'fechas_por', e.fechas_por, 'fechas_motivo', e.fechas_motivo,
      'numero', e.numero, 'recibo_perdido', e.recibo_perdido, 'retira_nombre', e.retira_nombre, 'retira_cedula', e.retira_cedula,
      'salida_por', e.salida_por_nombre,
      'motivo', (select a.motivo from web.parq_auditoria a where a.referencia = e.id::text
        and a.accion in ('cobro con otro valor', 'corregir cobro', 'anular cobro') order by a.id desc limit 1))
    order by e.salida_en desc), '[]'::jsonb)
  from web.parq_estadias e
  where e.turno_id = p_turno and e.estado = 'cerrada'
    and (e.corregido or e.cobro_anulado or e.entrada_motivo <> '' or e.fechas_motivo <> '' or e.recibo_perdido);
$$;
revoke all on function web.parq_especiales(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
