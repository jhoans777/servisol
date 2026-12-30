-- ============================================================
-- Servisol Group · 101 · El módulo «Entregas» ahora se llama «Servicios»
-- Va después del 100. Se puede repetir. No borra nada ni cambia reglas, valores o permisos: solo textos que se leen.
-- Por dentro sigue igual a propósito: la clave 'entregas', la página entregas.html y las tablas rem_*.
-- Si algún día vuelve a correr el 82, el 99 o el 100, corra otra vez este al final.
-- ============================================================
begin;

-- 1. El nombre que ven los clientes y el panel
update web.portal_modulos set nombre = 'Servicios' where modulo = 'entregas' and nombre <> 'Servicios';

-- 2. Los textos dentro de las funciones. Se cambia solo la frase; si no está, se detiene y no queda nada a medias
do $$
declare x record; v text; v_nuevo text;
begin
  for x in select * from (values
    ('web.rem_al_avisar_entrega()', '''Entrega urgente hecha''', '''Servicio urgente hecho'''),
    ('web.llen_despacho_entrega()', 'new.empresa := ''Entregas''', 'new.empresa := ''Servicios'''),
    ('web.portal_vincular(uuid,uuid,text,jsonb)', '(''particular'', ''entregas'')', '(''particular'', ''entregas'', ''servicios'')'),
    ('web.portal_buscar(text,text)', '''particular'', ''entregas'')', '''particular'', ''entregas'', ''servicios'')')
  ) t(f, a, b) loop
    if to_regprocedure(x.f) is null then raise exception 'Falta % : corra primero el 82, el 99 y el 100', x.f; end if;
    v := pg_get_functiondef(to_regprocedure(x.f));
    if position(x.b in v) > 0 then continue; end if;
    v_nuevo := replace(v, x.a, x.b);
    if v_nuevo = v then raise exception 'No se encontró el texto en %', x.f; end if;
    execute v_nuevo;
  end loop;
end $$;

commit;

select 'el módulo se llama Servicios' as que, (select nombre = 'Servicios' from web.portal_modulos where modulo = 'entregas') as bien
union all select 'el aviso al celular dice Servicio', (select prosrc like '%Servicio urgente hecho%' from pg_proc where oid = 'web.rem_al_avisar_entrega()'::regprocedure)
union all select 'el agua para un servicio se guarda como Servicios', (select prosrc like '%new.empresa := ''Servicios''%' from pg_proc where oid = 'web.llen_despacho_entrega()'::regprocedure)
union all select 'nadie puede llamar esas funciones desde la página', not has_function_privilege('authenticated', 'web.portal_vincular(uuid,uuid,text,jsonb)', 'EXECUTE') and not has_function_privilege('anon', 'web.portal_buscar(text,text)', 'EXECUTE');
