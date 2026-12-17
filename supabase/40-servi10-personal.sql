-- Personal · EDS Servi 10. Aplicar después de 37. No reescribe el cuadro existente.
begin;
set local lock_timeout = '4s';
create table if not exists web.s10_ausencias (
 id uuid primary key default gen_random_uuid(),
 bombero_id uuid not null references web.s10_bomberos(id),
 tipo text not null check(tipo in ('VAC','INC','PER','NR')),
 desde date not null, hasta date not null check(hasta>=desde),
 nota text not null default '' check(length(nota)<=500),
 archivo text check(archivo in ('pdf','jpg','png')),
 soporte bytea check(octet_length(soporte)<=2097152),
 version integer not null default 1,
 cancelada boolean not null default false,
 autor uuid default auth.uid(), actualizado timestamptz default now(),
 check ((archivo is null)=(soporte is null))
);
create index if not exists s10_aus_periodo on web.s10_ausencias(bombero_id,desde,hasta) where not cancelada;
alter table web.s10_ausencias enable row level security;
revoke all on web.s10_ausencias from public,anon,authenticated;
grant select(id,bombero_id,tipo,desde,hasta,nota,archivo,version,cancelada) on web.s10_ausencias to authenticated;
drop policy if exists s10_personal_lectura on web.s10_ausencias;
create policy s10_personal_lectura on web.s10_ausencias for select to authenticated using(web.es_jefe('servi10'));

create or replace function web.s10_proteger_ausencia() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from web.s10_ausencias a where a.bombero_id=old.bombero_id and old.fecha between a.desde and a.hasta and not a.cancelada)
 then raise exception 'AUS_PROTEGIDA'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function web.s10_proteger_ausencia() from public,anon,authenticated;
drop trigger if exists s10_proteger_ausencia on web.s10_cuadro;
create trigger s10_proteger_ausencia before update or delete on web.s10_cuadro for each row execute function web.s10_proteger_ausencia();

create or replace function web.s10_leer_soporte(p_id uuid) returns text
language plpgsql security definer set search_path='' as $$
begin
 if web.es_jefe('servi10') is not true then raise exception 'SIN_PERMISO'; end if;
 return (select encode(soporte,'base64') from web.s10_ausencias where id=p_id);
end $$;
create or replace function web.s10_ausencia(p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 b uuid := (p->>'bombero_id')::uuid;
 a web.s10_ausencias;
 d date := (p->>'desde')::date;
 h date := (p->>'hasta')::date;
 t text := p->>'tipo';
 cancelar boolean := coalesce((p->>'cancelar')::boolean,false);
 lote jsonb;
begin
 if web.es_jefe('servi10') is not true then raise exception 'SIN_PERMISO'; end if;
 perform 1 from web.s10_bomberos where id=b for update;
 if not found then raise exception 'NO_EXISTE'; end if;
 if d is null or h is null or d<'2027-01-01' or h<d or h-d>=500 or t is null or t not in ('VAC','INC','PER','NR') then raise exception 'AUS_FECHAS'; end if;
 lock table web.s10_nom_cierres in share mode;
 lock table web.s10_cuadro in share row exclusive mode;
 if p->>'id' is not null then
  select * into a from web.s10_ausencias where id=(p->>'id')::uuid and bombero_id=b and version=(p->>'version')::integer and not cancelada for update;
  if not found then raise exception 'AUS_CAMBIO'; end if;
 elsif p->'anterior'->>'tipo' is not null then
  a.desde := (p->'anterior'->>'desde')::date;
  a.hasta := (p->'anterior'->>'hasta')::date;
  a.tipo := p->'anterior'->>'tipo';
  if a.tipo not in ('VAC','INC','PER','NR') or a.desde is null or a.hasta is null or a.hasta<a.desde or a.desde<'2027-01-01' then raise exception 'AUS_FECHAS'; end if;
  insert into web.s10_ausencias(bombero_id,desde,hasta,tipo,cancelada) values(b,a.desde,a.hasta,a.tipo,true) returning * into a;
 elsif cancelar then raise exception 'AUS_CAMBIO';
 end if;
 if a.id is not null then
  if (select count(*) from web.s10_cuadro where bombero_id=b and fecha between a.desde and a.hasta and novedad=a.tipo)<>a.hasta-a.desde+1 then raise exception 'AUS_CAMBIO'; end if;
  update web.s10_ausencias set cancelada=true,version=version+1,autor=auth.uid(),actualizado=now() where id=a.id;
  delete from web.s10_cuadro where bombero_id=b and fecha between a.desde and a.hasta and novedad=a.tipo;
 end if;
 if not cancelar then
  if exists(select 1 from web.s10_bomberos where id=b and (fecha_ingreso>d or retiro<h)) then raise exception 'AUS_FECHAS'; end if;
  if exists(select 1 from web.s10_cuadro where bombero_id=b and fecha between d and h and novedad in ('VAC','INC','PER','NR')) then raise exception 'AUS_CRUCE'; end if;
  if (select count(*) from web.s10_cuadro where bombero_id=b and fecha between d and h) is distinct from (p->>'reemplazos')::integer then raise exception 'AUS_CAMBIO'; end if;
  select jsonb_agg(jsonb_build_object('bombero_id',b,'fecha',d+i,'valor',t)) into lote from generate_series(0,h-d) i;
  perform web.s10_guardar_cuadro(lote);
  if a.id is null then
   insert into web.s10_ausencias(bombero_id,tipo,desde,hasta) values(b,t,d,h) returning * into a;
  end if;
  update web.s10_ausencias set tipo=t,desde=d,hasta=h,nota=coalesce(p->>'nota',''),cancelada=false,
   archivo=coalesce(p->>'archivo',archivo),soporte=coalesce(decode(p->>'datos','base64'),soporte)
   where id=a.id;
 end if;
 perform web.s10_anotar(case when cancelar then 'cancelar_ausencia' else 'guardar_ausencia' end,a.id::text,null,
  jsonb_build_object('desde',a.desde,'hasta',a.hasta,'tipo',a.tipo),p-'datos'-'nota');
 return a.id;
end $$;
revoke all on function web.s10_ausencia(jsonb),web.s10_leer_soporte(uuid) from public,anon;
grant execute on function web.s10_ausencia(jsonb),web.s10_leer_soporte(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
