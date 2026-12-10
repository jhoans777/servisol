-- ============================================================
-- Servisol Group · Llenadero: número de comprobante
-- Ejecutar DESPUÉS de 04. Se puede repetir sin borrar nada.
--
-- Cada despacho recibe un número único que pone el servidor (nadie lo puede escribir ni cambiar).
-- Si se elimina un despacho, su número no se vuelve a usar. A los que ya existen se les asigna uno.
-- Es para el comprobante interno: NO es numeración de factura de la DIAN.
-- ============================================================
alter table web.llen_despachos add column if not exists numero bigint generated always as identity;
create unique index if not exists llen_despachos_numero on web.llen_despachos (numero);

notify pgrst, 'reload schema';
