# Conectar la página con Supabase

Se usa el mismo proyecto del llenadero (`rzgrzjzkhzyhqsweiofa`), pero todo lo de la
página va en un esquema aparte llamado **web**, así que no se mezcla con la tabla
`agua_servicom` del llenadero.

**Niveles y cómo entra cada quien**
- **Administradores:** con su **correo**. Todo: página web, todos los puestos, crean gerentes y administradores.
  Si olvidan la clave, piden un código al correo.
- **Gerentes:** con su **cédula**. Manejan sus puestos (ej. Llenadero, Parqueadero): ven resúmenes y reportes,
  cambian tarifas y crean, bloquean y cambian la clave de los empleados de esos puestos.
- **Empleados:** con su **cédula**. Trabajan en los puestos asignados y ven solo sus turnos.
  Si un gerente o empleado olvida la clave, se la cambia un administrador (o su gerente).

---

## Paso 1 · Crear las tablas de la página
1. supabase.com → su proyecto → **SQL Editor** → **New query**.
2. Pegue todo `01-pagina-web.sql` y dele **Run**.

## Paso 2 · Dejar que la página lea el esquema "web"
**Project Settings** → **Data API** → **Exposed schemas** → agregue `web` → **Save**.

## Paso 3 · Cerrar el registro público
**Authentication** → **Sign In / Providers** → apague **Allow new users to sign up** → **Save**.
Así nadie puede crearse una cuenta solo; las cuentas las crea un administrador.

## Paso 4 · Que los códigos lleguen al correo (SMTP)
Supabase, con su correo de prueba, solo envía a los miembros del proyecto y muy pocos
mensajes por hora. Para que el código llegue a cualquier administrador hay que conectar
un correo propio. Sus correos están en **Google Workspace**, así que:

1. En la cuenta que enviará los correos (ej. `gerencia@servicomindustriales.com`):
   active la **verificación en 2 pasos** y cree una **contraseña de aplicación**
   (myaccount.google.com → Seguridad → Contraseñas de aplicaciones). Son 16 letras.
2. En Supabase: **Authentication** → **Emails** → **SMTP Settings** → **Enable custom SMTP**:
   - Sender email: `gerencia@servicomindustriales.com`
   - Sender name: `Servisol Group`
   - Host: `smtp.gmail.com` · Port: `465`
   - Username: `gerencia@servicomindustriales.com`
   - Password: la contraseña de aplicación de 16 letras
3. Guarde.

La contraseña de aplicación no se le pasa a nadie ni se pone en la página: solo va en Supabase.

## Paso 5 · Que el correo traiga un CÓDIGO (no un enlace)
**Authentication** → **Emails** → **Templates** → **Reset Password**:
- Subject: `Su código para cambiar la contraseña · Servisol`
- Body (reemplace todo):

```html
<h2>Cambiar contraseña</h2>
<p>Su código de verificación es:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:4px">{{ .Token }}</p>
<p>Escríbalo en la página de Servisol. Vence en 1 hora.</p>
<p>Si usted no lo pidió, ignore este correo.</p>
```

## Paso 6 · La función que crea usuarios y cambia claves
1. **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Nombre: `usuarios` (exactamente así).
3. Borre el código de ejemplo, pegue todo `functions/usuarios/index.ts` y dele **Deploy**.

La función usa la clave secreta de Supabase desde adentro de Supabase; nunca viaja a la
página. Antes de hacer cualquier cosa, comprueba que quien la llama es administrador activo.

## Paso 7 · Crear su cuenta de administrador (solo esta vez)
1. **Authentication** → **Users** → **Add user** → **Create new user**:
   su correo real, la contraseña que quiera, y marque **Auto Confirm User**.
2. Abra `02-primer-administrador.sql`, cambie `SU_CORREO` (2 veces) y `SU NOMBRE`,
   péguelo en **SQL Editor** y dele **Run**.

## Paso 7b · Editor de la página (fotos y textos)
Pegue `03-editor-pagina.sql` en **SQL Editor** y dele **Run** (ya se ejecutó una vez).
Crea el almacenamiento `web` para las fotos (solo un administrador puede subir)
y las claves `textos` y `fotos` en `web.ajustes`.

## Paso 7c · Llenadero y niveles (ya ejecutados el 9 dic 2026)
En **SQL Editor**, en este orden:
1. `04-llenadero.sql`: tablas del llenadero con sus reglas.
2. `05-llenadero-migrar.sql`: copia los datos del llenadero viejo (no lo cambia). Se puede repetir sin duplicar.
3. `06-gerentes.sql`: agrega el nivel **gerente** y sus permisos.
4. `07-permisos-funcion.sql`: deja que la función "usuarios" lea los perfiles. Sin esto, crear usuarios responde "Solo un administrador o gerente puede hacer esto". (Ejecutado el 9 dic 2026.)

Después, en la página → **Usuarios**, cree a cada operador con su cédula y el puesto "Llenadero de agua".
Los usuarios y claves del llenadero viejo no se copian.

Cuando todos trabajen en el llenadero nuevo, hay que cerrar el acceso abierto de la tabla vieja
`public.agua_servicom` (quitar sus reglas públicas) y dejar de usar la app vieja.

## Paso 7d · Parqueadero (etapa 1)
En **SQL Editor**, pegue `08-parqueadero.sql` y dele **Run**. Se puede repetir sin borrar nada.
Después, en la página → **Parqueadero** → **Tarifas**, escriba el valor de la hora: mientras esté
vacío no se puede cobrar por horas. A los empleados se les asigna el puesto en **Usuarios**.

## Paso 7e · Parqueadero: turnos y cierre
En **SQL Editor**, pegue `09-parqueadero-turnos.sql` y dele **Run** (después del 08). Desde ahí,
para cobrar una salida hay que abrir turno en la pestaña **Turno**.

## Paso 7f · Parqueadero: hora de entrada, horarios y celadores
1. En **SQL Editor**, pegue `10-parqueadero-horarios.sql` y dele **Run**. Si alguna vez repite el
   08 o el 09, repita también el 10 al final.
2. En **Edge Functions → usuarios**, vuelva a pegar `functions/usuarios/index.ts` y dele **Deploy**:
   sin eso no se puede guardar el puesto **Celador**.

## Paso 8 · Probar
1. En la página toque **Ingresar**, escriba su correo y contraseña.
   Arriba aparece la barra oscura del administrador y la pantalla de Inicio.
2. Arriba toque **Editar página**: cambie un texto o una foto y dele **Publicar cambios**.
3. Toque **Usuarios** → cree otro administrador (con correo) o un empleado (con cédula).
4. Cierre sesión y pruebe **¿Olvidó su contraseña?** con su correo: debe llegarle el código.

---

## Qué protege qué
- La clave de `js/supabase.js` es la *publishable*: es pública por diseño.
- Las reglas (RLS) permiten que cualquiera **vea** el catálogo y el contacto, pero solo un
  administrador activo puede **cambiarlos** o ver la lista de usuarios.
- Crear cuentas y cambiar claves solo lo hace la función `usuarios`: el administrador con todos,
  el gerente solo con los empleados de sus puestos. La función comprueba la sesión y el nivel en cada llamada.
- Nunca ponga en la página la clave **secret / service_role** ni la contraseña de aplicación de Gmail.

### Parqueadero: salidas de días anteriores (11)

En **SQL Editor**, pegue `11-parqueadero-fechas.sql` y dele **Run** (después del 08, 09 y 10). Si
alguna vez repite uno de esos, repita también este al final. Solo gerente y administrador: en
Turno → Cierre del día agregan una salida que no se anotó o cambian las fechas de una ya cobrada.

## Llenadero: número de comprobante
En **SQL Editor**, pegue `12-llenadero-comprobantes.sql` y dele **Run** (después del 04). Le pone un
número único a cada despacho para el comprobante en PDF. Sin esto el PDF sale igual, pero sin número.

## Teléfono del personal, claves cortas y celadores de noche
1. En **SQL Editor**, pegue `13-usuarios-telefono-celadores.sql` y dele **Run** (después del 10).
   Si vuelve a ejecutar el 10, ejecute también este al final.
2. En **Edge Functions → usuarios**, pegue de nuevo `functions/usuarios/index.ts` y dele **Deploy**.
   Permite claves desde 4 caracteres para empleados y gerentes (el administrador sigue con 8) y guarda el celular.

## Parqueadero: turno obligatorio y próximo turno
En **SQL Editor**, pegue `14-parqueadero-registro.sql` y dele **Run** (después del 10). No deja registrar
carros sin turno abierto y le muestra a cada empleado su próximo turno al entrar.

## Parqueadero: celador de día y borrar horario
En **SQL Editor**, pegue `15-parqueadero-horario-libre.sql` y dele **Run** (después del 13 y del 14). Deja poner
al celador de día y activa el botón Borrar horario. Si repite el 10 o el 13, repita también este al final.

## Parqueadero: tipos de vehículo, objetos y tarjeta
En **SQL Editor**, pegue `16-parqueadero-vehiculos.sql` y dele **Run** (después del 14). Pone una tarifa por cada
tipo, los objetos a $5.000 el día y el pago con tarjeta. Si repite el 08, 09, 10 u 11, repita también este al final.

## Remisiones (conductores, vehículos y kilometraje)
Desde el 23 de diciembre de 2026 en la página se llama **Entregas**. La dirección es `entregas.html`; la vieja, `remisiones.html`, lleva a ella. Por dentro (puesto, tablas y archivos) sigue siendo `remisiones`.
1. En **SQL Editor**, pegue `17-remisiones.sql` y dele **Run** (después del 06).
2. En **Edge Functions → usuarios**, pegue de nuevo `functions/usuarios/index.ts` y dele **Deploy**:
   así se puede dar el puesto **Remisiones** desde Usuarios.
3. Entre a `entregas.html` como administrador → **Ajustes**: agregue los vehículos y escriba el último
   número usado del talonario. Sin ese número no se pueden hacer remisiones.

### Remisiones: clientes nuevos (18)
En **SQL Editor**, pegue `18-remisiones-clientes.sql` y dele **Run** (después del 17). Guarda el cliente
nuevo apenas el conductor toma los datos. Sin esto se guarda igual, pero al hacer la remisión.

### Mensualidades del parqueadero
En **SQL Editor**, pegue `19-parqueadero-mensualidades.sql` y dele **Run** (después del 16). Pone el valor del mes en
cada tipo de vehículo ($ 350.000), la fecha del próximo pago de cada placa mensual y el registro de los pagos.

### Fotos de los comprobantes de las mensualidades (20)
En **SQL Editor**, pegue `20-parqueadero-comprobantes.sql` y dele **Run** (después del 19). Crea el almacenamiento
privado `parq-comprobantes` y desde ahí todo pago mensual pide la foto del recibo o el pantallazo de la transferencia.
Las fotos las ven gerentes y administradores, y cada empleado las de los pagos que cobró. Si vuelve a ejecutar
el 19, ejecute también el 20.

### Datos de cliente y conductor en los mensualizados (21)
En **SQL Editor**, pegue `21-parqueadero-mensuales-datos.sql` y dele **Run** (después del 20). Agrega a cada placa
mensual el NIT o cédula, teléfonos, conductor, fecha de ingreso y una nota.

### Quitar meses pagados a un mensualizado (22)
En **SQL Editor**, pegue `22-parqueadero-quitar-meses.sql` y dele **Run** (después del 21). Permite que un jefe deje
debiendo a una placa que sale al día sin haber pagado: la fecha de pago se devuelve 1 a 3 meses, con motivo. Si ese mes
tiene un pago registrado en la app, hay que anular el pago.

### Un pago para varios carros (23)

En **SQL Editor**, pegue `23-parqueadero-pago-varios.sql` y dele **Run** (después del 22). Supabase avisa que tiene una
operación destructiva: es un índice que se cambia, no borra datos. Con el botón **Realizar pago** de Mensuales, una empresa
paga varios carros con un solo comprobante; cada carro queda con su propio pago y se puede anular uno sin tocar los demás.

### Otro valor en un pago de varios carros (24)
En **SQL Editor**, pegue `24-parqueadero-pago-varios-valor.sql` y dele **Run** (después del 23). En **Realizar pago**, un jefe
puede cobrarle a un carro otro valor (por ejemplo $251.000 en vez de $300.000) escribiendo el motivo, que queda en el pago.

### Permisos para cobrar menos y tolerancia de 15 minutos (25)
En **SQL Editor**, pegue `25-parqueadero-permisos-tolerancia.sql` y dele **Run** (después del 24). Desde ahí, cobrar menos
de lo calculado y poner la hora de entrada más tarde solo lo hacen gerente y administrador (el empleado puede ponerla más
temprano). Además, los primeros 15 minutos de cada hora y de cada día no se cobran; no aparece en ninguna pantalla.

### Número de recibo y recibo perdido (26)
En **SQL Editor**, pegue `26-parqueadero-recibos.sql` y dele **Run** (después del 25). Cada carro diario que entra recibe
un número consecutivo para su recibo (los que ya están adentro también reciben uno). Al dar la salida, "Perdió el recibo"
pide la cédula y el nombre de quien retira el vehículo, y queda en "Para revisar" del cierre del día.

### Gerentes con varios puestos (41)
En **SQL Editor**, pegue `41-gerentes-varios-puestos.sql` y dele **Run** (después del 32), y en **Edge Functions → usuarios**
pegue de nuevo `functions/usuarios/index.ts` y dele **Deploy**. Así, al guardar la zona de un gerente (en Usuarios o en Nómina)
ya no se le quitan sus otros puestos; a un empleado la zona le sigue cambiando el puesto (traslado).

### Nómina solo con personas de Usuarios (42)
En **SQL Editor**, pegue `42-nomina-desde-usuarios.sql` y dele **Run** (después del 41). Avisa de "operaciones destructivas"
porque reemplaza dos triggers; no borra datos. Luego en **Edge Functions → usuarios** pegue `functions/usuarios/index.ts` y **Deploy**.
Desde ahí Nómina no crea fichas sueltas: "Agregar empleado" crea primero la cuenta en Usuarios (sin acceso a la app) y su ficha
nace de ella. Las fichas viejas sin cuenta salen con la marca "Sin usuario" y un botón "Crear su usuario" (o se unen poniendo la
misma cédula de su cuenta). La cédula de alguien con cuenta se cambia en Usuarios; su ficha la sigue sola.

### Nómina solo con registrados (43)
En **SQL Editor**, pegue `43-nomina-solo-registrados.sql` y dele **Run** (después del 42; avisa de "operaciones destructivas"
porque reemplaza triggers y la regla de lectura; no borra fichas). Nómina muestra solo fichas cuya cédula es la de una cuenta
de Usuarios; los bomberos de Servi 10 (`s10_bomberos`) y los administradores nunca entran. Las fichas sin cuenta quedan guardadas y ocultas, y
vuelven al registrar a la persona en Usuarios con la misma cédula (o con el mismo nombre exacto, si la ficha no tenía cédula).
Nómina ya no tiene "Agregar empleado": se agregan en Usuarios con su zona de trabajo.

### Llenadero: capacidad del tanque por placa (44)
En **SQL Editor**, pegue `44-llenadero-capacidad-tanques.sql` y dele **Run** (después del 43). No borra ni cambia despachos,
precios ni históricos. Agrega a las placas a **crédito** (`llen_placas`) las medidas del tanque (alto, ancho y largo en cm) y la
capacidad calculada y recomendada en m³: todos las ven, solo el administrador y el gerente del llenadero las registran o cambian.
Crea `llenadero_placas_contado` para las placas de **contado** (separadas de crédito): todo el equipo del llenadero las ve, crea y
edita; solo el jefe las desactiva (no se borran). El volumen lo calcula el servidor: π/4 × alto × ancho × largo (en metros).
La última consulta del archivo debe mostrar `columnas_credito_7 = 7`, `reglas_contado_3 = 3` y `prueba_redondo_18_8496 = 18.8496`.

### Llenadero: correo de los clientes (45)
En **SQL Editor**, pegue `45-llenadero-clientes-correo.sql` y dele **Run** (necesita el 44). No cambia despachos, valores ni saldos.
Crea `llen_clientes` (un correo por empresa de **crédito**, sirve para todas sus placas) y agrega `correo` a las placas de
**contado**. Todo el equipo del llenadero ve los correos; solo el administrador y el gerente del llenadero los guardan o cambian.
La última consulta debe mostrar `reglas_clientes_4 = 4`, `reglas_contado_3 = 3`, `correo_contado_1 = 1`, `rls_activo_true = true` y `formato_true = true`.

### Nómina quincenal: pagos del 15 y del 30 (46)
En **SQL Editor**, pegue `46-nomina-quincenal.sql` y dele **Run** (después del 45; avisa de "operaciones destructivas" porque
reemplaza reglas y un trigger; no borra datos). Publique la página el mismo día: la pestaña Quincenas anterior deja de funcionar.
Reutiliza `nomina_quincenas` y `nomina_liquidaciones`; agrega `nomina_parametros` (auxilio, tope, salud % y pensión %), el correo
del trabajador y, por quincena, días, valor diario, nota, fecha y método de pago y la foto del pago (`snapshot`).
Lo pagado queda congelado: desde la página no se cambia ni se borra. Si un pago se marcó por error, se corrige aquí, en SQL Editor.
Los certificados en PDF se arman en el navegador: no se guarda ninguno en Supabase. No vuelva a correr el 30, el 31 ni el 43 después de
este (devolverían funciones y reglas viejas); si lo hace, corra otra vez el 46.
La última consulta debe mostrar `columnas_pago_8 = 8`, `correo_1 = 1`, `parametros_1 = 1`, `rls_activo_true = true` y `febrero_2027_02_28 = 2027-02-28`.

### Nómina: bono junto o por separado (47)
En **SQL Editor**, pegue `47-nomina-bono.sql` y dele **Run** (después del 46). No cambia pagos hechos ni borra datos. Agrega a la ficha
`bono_junto`: si está activo, la mitad del bono mensual entra en cada quincena; si no, se paga por separado. Los bonos que ya había quedan
por separado. Si vuelve a correr el 46, corra otra vez el 47. La última consulta debe mostrar `bono_junto_1 = 1` y `calcular_1 = 1`.

### Solo puestos, sin zona ni proyecto (48)
En **SQL Editor**, pegue `48-solo-puestos.sql` y dele **Run** (después del 47). El puesto se asigna en Usuarios y Nómina lo copia sola.
No borra datos ni cambia pagos hechos. Si vuelve a correr el 32, 41, 46 o 47, corra otra vez el 48. `sin_copiar_0` debe dar 0;
`sin_puesto` dice cuántas personas de Nómina no tienen puesto en Usuarios.

### Nómina: parámetros con fecha y salario mínimo (49)
En **SQL Editor**, pegue `49-nomina-parametros.sql` y dele **Run** (después del 48). Los valores se cambian en Nómina → Parámetros y valen desde
una fecha; cada quincena usa los vigentes en su último día. Un fijo con salario 0 en la ficha gana el mínimo. No cambia pagos hechos.
Si vuelve a correr el 46, 47 o 48, corra otra vez el 49. La última consulta debe mostrar `valores` de 1 o más, `calcular_1 = 1` y `rls_activo_true = true`.

### Nómina: correo desde Usuarios y Daviplata (50)
En **SQL Editor**, pegue `50-nomina-correo-daviplata.sql` y dele **Run** (después del 49). El correo que se pone en Usuarios llega solo a la ficha de Nómina;
si en la ficha escribieron otro distinto, se respeta. También
permite Daviplata como medio de pago. Si vuelve a correr el 47, corra otra vez del 48 al 50. `por_copiar_0` debe dar 0.

### Nómina: quincenas que se deben (51)
En **SQL Editor**, pegue `51-nomina-quincenas-debidas.sql` y dele **Run** (después del 50). Solo lee. Se cuenta desde la quincena del 30 de diciembre
de 2026; las anteriores se pagaron sin la página. Si vuelve a correr el 49, corra otra vez el 50 y el 51. `debe_1` debe dar 1.

### Nómina: enlace al certificado (52)
En **SQL Editor**, pegue `52-nomina-enlace-certificado.sql` y dele **Run** (después del 51). El correo o WhatsApp lleva un enlace a `comprobante.html`;
el trabajador lo abre con su cédula. Vence a los 90 días y se bloquea a los 10 intentos fallidos; al reenviarlo se renueva. No guarda PDF.
La última consulta debe mostrar `true`, `false`, `false`.

### Nómina: borrar un empleado con su historial (53)
En **SQL Editor**, pegue `53-nomina-borrar-empleado.sql` y dele **Run** (después del 52). Solo administradores y con palabra clave; borra la ficha y todos
sus pagos, sin vuelta atrás. La palabra clave se pone aparte con la instrucción que está al comienzo del archivo (no se escribe en el repositorio,
que es público). Si vuelve a correr el 27 o el 46, corra otra vez el 53. La última consulta debe mostrar `true`, `0`, `false`.

### Firma de gerentes y administradores (54)
En **SQL Editor**, pegue `54-firmas.sql` y dele **Run** (después del 53). Cada uno dibuja su firma en "Mi firma" (menú de su cuenta, en Llenadero y
Nómina) y sale en la factura del Llenadero y en el certificado de Nómina que genere. Si vuelve a correr el 52, corra otra vez el 54.
La última consulta debe mostrar `true`, `false`, `false`, `true`.

### Llenadero: deuda y pagos de las empresas (55)
En **SQL Editor**, pegue `55-llenadero-empresas-pagos.sql` y dele **Run** (necesita el 45; avisa de "operaciones destructivas" porque reemplaza
reglas y un trigger; no borra datos). Crea `llen_pagos_credito` y marca en cada despacho a crédito el pago que lo cubrió. Solo administradores y
gerentes del llenadero. El valor lo suma el servidor; un pago no se borra: se anula con motivo y sus despachos vuelven a quedar pendientes.
Un despacho ya pagado no se puede corregir ni borrar hasta anular el pago. Al instalarlo, **todo el crédito histórico aparece pendiente**.
La última consulta debe mostrar `reglas_3 = 3`, `rls_activo_true = true`, `escribe_directo_false = false`, `columna_1 = 1`, `funciones_4 = 4` y
`mal_enlazados_0 = 0`; `deuda_total` es lo que deben todas las empresas.

### Llenadero: estadísticas de 15 días, 1 mes y 1 año (56)
En **SQL Editor**, pegue `56-llenadero-estadisticas.sql` y dele **Run** (después del 55). Solo lee: no crea tablas ni borra nada. Crea la función
`llen_estadisticas_periodo`, que usa Reportes → Mes y reportes para sumar ventas, pagos y gastos por día o por mes. Solo administradores y gerentes
del llenadero. Las ventas van por fecha de despacho y el recaudo por fecha de pago. Sin este archivo, esa pantalla avisa que falta; el Excel sigue igual.
La última consulta debe mostrar `funcion_1 = 1`, `sin_sesion_false = false` y las otras cuatro en `true`.

### Llenadero: empresa sin correo (57)
En **SQL Editor**, pegue `57-llenadero-empresa-sin-correo.sql` y dele **Run** (después del 56). Permite que una empresa quede
sin correo (al quitarlo, o si primero se le guarda el teléfono). No cambia datos ni permisos. La última consulta debe mostrar `YES`, `1` y `4`.

### Llenadero: teléfono de las empresas y "+ Nuevo cliente" (58)
En **SQL Editor**, pegue `58-llenadero-telefono-clientes.sql` y dele **Run** (después del 57; avisa de "operaciones destructivas" porque vuelve a crear
una función para que devuelva una columna más: no borra datos). Agrega `telefono` (opcional) a `llen_clientes` y la función `llen_nuevo_cliente`, que
crea la empresa, su precio opcional y su primera placa en un solo paso: se guarda todo o nada. Los permisos no cambian: el equipo del llenadero ve el
teléfono donde ya veía el correo; solo administradores y gerentes lo guardan. Después del 58 no vuelva a correr el 55 (daría error, sin dañar nada);
si vuelve a correr el 45, corra otra vez el 57 y el 58. La última consulta debe mostrar `telefono_opcional_1 = 1`, `reglas_4 = 4`, `con_telefono_2 = 2`,
`sin_sesion_false = false` y las otras tres en `true`.

### Parqueadero: blindaje de cobros, abonos, permisos y consumo (59)
En **SQL Editor**, pegue `59-parqueadero-blindaje.sql` y dele **Run** (después del 58; avisa de "operaciones destructivas" porque reemplaza reglas y
funciones: no borra cobros, abonos ni placas). **Publique la página apenas termine:** la página vieja con este archivo deja al empleado sin la lista de
mensuales y sin tarifas, y la página nueva sin este archivo no carga. Hágalo en una hora tranquila y pida recargar la página en cada celular.
- Cobrar menos de lo calculado, o $ 0, vuelve a ser solo de gerentes y administradores, con motivo.
- Abonos: no pasan del saldo, no se duplican, se elige Gerencia o Caja del turno y se anulan con motivo (no se borran). Los que ya existen quedan como
  recibidos por gerencia: ninguna caja cambia.
- Crédito: el empleado solo registra placas autorizadas. Se cargan solas las que ya entraron a crédito; las nuevas las pone un jefe en Créditos.
  **La pantalla no muestra Créditos por ahora** (solo diarios y mensuales); para volver a verlo, `CREDITOS = true` en `js/parqueadero/app.js`.
- Los nombres de empresa quedan sin espacios de más y, en Mensuales, escritos siempre igual (gana la forma más usada; queda en la auditoría).
- El empleado ya no puede leer NIT, teléfonos de mensuales, valores del mes, saldos ni pagos de gerencia.
- La foto de un comprobante que se reemplaza se borra del almacenamiento y no se recupera.

Se puede repetir. Si vuelve a correr el 08, 09, 10, 11, 14, 16, 33 o del 19 al 27 del parqueadero, corra otra vez el 59 al final.
La última consulta debe mostrar `true` en la columna `bien` de las nueve filas. Si la 5 sale en `false`, en `detalle` están las empresas a crédito
repetidas: no se unen solas porque tienen deuda; cámbiele el nombre a una y vuelva a correr el archivo.

### Parqueadero: fotos WebP y comprobantes archivados en Drive (60)
En **SQL Editor**, pegue `60-parqueadero-webp-archivo.sql` y dele **Run** (justo después del 59; avisa de "operaciones destructivas" porque reemplaza
reglas y funciones: no borra pagos ni fotos). **Corra el 59 y el 60 seguidos y publique la página apenas terminen:** la página nueva los necesita a los dos.
- El almacenamiento `parq-comprobantes` acepta WebP además de JPG; sigue privado y con máximo de 3 MB. Las fotos viejas `.jpg` se siguen viendo.
- Borrar fotos: solo gerente o administrador, y solo las ya reemplazadas o las de pagos de meses anteriores (hora de Colombia). Las del mes actual,
  nadie. Si un empleado cambia una foto, la anterior queda guardada, porque él no puede borrar.
- En Mensuales → **Respaldo de comprobantes** (Chrome o Edge en PC), el jefe guarda las fotos del mes en su carpeta de Google Drive para escritorio, en
  `AAAA-MM/Empresa - PLACA - AAAA-MM.webp`. El mes es el de la fecha en que se registró el pago.
- Con la carpeta ya escogida, las fotos se guardan solas mientras el Parqueadero esté abierto en ese computador: al abrir, lo que falte; después, cada 5 minutos.
- Después de guardar un mes anterior sin errores puede borrar esas fotos de Supabase. El pago queda igual y dice dónde está el archivo en Drive.
  **No se puede deshacer:** si después se borra el archivo de Drive, no hay otra copia.

Se puede repetir. Si vuelve a correr el 20, el 23 o el 59, corra otra vez el 60. La última consulta debe mostrar `true` en las siete filas.

### Parqueadero: abrir turno solo con horario (61)
**Antes de instalarlo, deje puestos en Horarios los turnos de hoy y mañana:** sin turno asignado el empleado no puede abrir caja, registrar carros ni cobrar.
En **SQL Editor**, pegue `61-parqueadero-turno-horario.sql` y dele **Run** (después del 60). No borra ni cambia datos.
- El empleado abre desde media hora antes de su turno y hasta que termina. Cierra cuando sea necesario. Gerente y administrador no necesitan horario.
- Sirven los turnos de empleado y el de celador del parqueadero (C1) si la persona también tiene el puesto Parqueadero; el de la bomba (C2), no.
- Cuando termina la hora y el turno sigue abierto, la página recuerda cerrarlo (a quien lo abrió y al gerente). No lo cierra sola.

Se puede repetir. Si vuelve a correr el 09, corra otra vez el 61. La última consulta debe mostrar `true` en las cuatro filas; la 4 dice quiénes tienen turno.

### Nómina por turno y reporte quincenal de Horarios (62)
En **SQL Editor**, pegue `62-nomina-por-turno.sql` y dele **Run** (después del 60; funciona con el 61 instalado o sin él). **Primero el 62 y apenas termine
publique la página:** la página nueva lo necesita. No borra datos ni cambia pagos hechos, y no hay que volver a desplegar la función `usuarios`.
- Modalidad nueva **Por turno** (Parqueadero y Celador) en Usuarios y en Nómina. El valor del turno empieza en $80.000 y se cambia por persona. A nadie se
  le cambia la modalidad solo: hay que ponérsela.
- Una persona puede tener dos turnos distintos el mismo día (por ejemplo D y C1): cuentan 2. Se pone en Horarios → Detalle.
- En Parqueadero → Horarios, el jefe envía la **quincena a Nómina** (1 al 15 y 16 a fin de mes). D, N, C1 y C2 valen 1; L, V, P y F, 0. La noche
  cuenta completa en el día en que empieza. Si el horario cambia después, se actualiza el reporte mientras no esté pagado.
- En Nómina el pago es turnos × valor ± un ajuste con nota. Al marcar pagado queda fijo, y esos días de esa persona ya no se pueden cambiar en Horarios.
- No hay recargos, dominicales, extras ni provisiones. Los préstamos de quien está Por turno no se descuentan solos: se pone el ajuste.

Se puede repetir. Si vuelve a correr el 10, 13, 15, 27, 30, 38, 46, 47, 48, 49, 50 o 51, corra otra vez el 62.
La última consulta debe mostrar `true` en las ocho filas.

### Servi 10: inventario de la bodega de lubricantes (63)
Archivo `63-servi10-inventario.sql`. Va después del 34. Se puede repetir sin borrar datos.
- Pestaña **Inventario** en Servi 10: solo el administrador y el gerente con el puesto `servi10`.
- Solo cantidades (sin precios). Productos con categoría, presentación y stock mínimo.
- El stock **no se escribe**: es la suma de entradas, salidas y ajustes no anulados. «Contar» guarda un ajuste por la diferencia.
- Los movimientos no se borran: se **anulan** con motivo. Todo queda en `s10_auditoria`.
- Primero instale el 63 y después publique la página.

### Servi 10: costo, precio y ganancias del inventario (64)
Archivo `64-servi10-inventario-precios.sql`. Va después del 63. Se puede repetir sin borrar datos.
- Cada producto tiene **costo de compra** y **precio de venta** por unidad (pesos enteros; pueden quedar en 0).
- Cada movimiento guarda una copia del costo y del precio de ese momento: cambiar un precio no cambia las ganancias pasadas.
- **Ingresar** = compra (se escribe el costo de esa compra). **Vender** = todo lo que sale de la bodega se cuenta como vendido, al precio que se escriba; también puede salir por Uso interno o Merma/dañado (pérdida a costo).
- Pestaña Inventario → **Mensual**: ventas, costo de lo vendido, ganancia bruta, margen, uso interno/merma, ganancia neta y compras.
- Primero instale el 64 y después publique la página.

### Consignaciones a caja fuerte y tirilla de cierre: Parqueadero y Llenadero (65)
Archivo `65-cierres-consignaciones.sql`. Va después del 61 y del 55. Se puede repetir sin borrar datos. **Primero el 65 y después publique la página.**
- **Consignar**: durante el turno se puede pasar efectivo a la caja fuerte las veces que haga falta. Cada consignación tiene su **número consecutivo** y una tirilla para graparla con la plata.
- Efectivo neto = efectivo cobrado − gastos. **Pendiente en mano** = efectivo neto − lo consignado. No se puede consignar más de lo que hay en mano.
- Al **cerrar** se cuenta solo lo que queda en mano. Si se consignó todo, el pendiente es $ 0 y se cuenta $ 0 ("Cuadra exacto · Todo consignado").
- Sale la **tirilla de cierre** con efectivo, transferencias, tarjeta o crédito, gastos, las consignaciones y la diferencia. Se puede reimprimir como copia.
- Las consignaciones **no se borran**: el gerente las anula con motivo, mientras el turno siga abierto.
- Llenadero: los abonos de empresas a crédito no entran a la caja del turno. Consignar y cerrar necesitan señal.
- Mientras llegan las impresoras térmicas, se imprime con el navegador en papel de 58 mm.
La última consulta debe mostrar `true` en las cuatro filas.

### Turnos que se cierran solos y m³ recomendados según el historial (67)
Archivo `67-cierre-automatico-recomendados.sql`. Va después del 65 y del 66. Funciona con el 61 instalado o sin él. Se puede repetir sin borrar datos. El servidor revisa cada 5 minutos, aunque nadie tenga la página abierta.
- **Llenadero**: desde las 12 de la noche se cierra el turno con ventas del día anterior, **solo si ya consignaron todo el efectivo** y no se ha despachado en los últimos 10 minutos. Si consignan más tarde, se cierra después de consignar.
- La lectura final se calcula con lo despachado, así queda **sin descuadre**. El turno nuevo empieza con la lectura verdadera del medidor. Si había diferencia, queda escrita en el cierre y el administrador la ve en Inicio.
- **Parqueadero**: se cierra 1 hora después de terminar el turno de Horarios de quien lo abrió, **solo si ya consignó todo**. Un turno abierto sin horario asignado no se cierra solo.
- **Recomendado**: a las placas a crédito sin medidas se les muestra lo que casi siempre cargan (3 viajes o más, y al menos 6 de cada 10 iguales). Si se registran las medidas del tanque, mandan las medidas.
- Para detener el cierre automático: `select cron.unschedule('servisol-cierre-turnos');`
La última consulta debe mostrar `true` en las cuatro filas.

### Llenadero: pagar solo los viajes escogidos (68)
Archivo `68-llenadero-pagar-viajes.sql`. Va después del 67. Se puede repetir; no cambia los pagos ya hechos. **Primero el 68 y después publique la página.**
- En Clientes → Empresas → **Registrar pago** se escoge qué se paga: por fechas (Hoy, Ayer, Esta semana o las que quiera), por placas o todo. De ahí se puede quitar cualquier viaje.
- Antes de guardar dice cuánto paga y cuánto queda debiendo. El comprobante y el historial muestran los viajes y sus fechas.
- El valor lo suma el servidor. Si un viaje cambió o ya lo pagaron, avisa y no guarda nada.
- **Abonos:** si pagan una parte, se escribe cuánto entregaron. Cubre primero los viajes más viejos; lo que falte del último queda pendiente. Lo abonado queda en `llen_despachos.abonado` y la deuda es `valor − abonado` en todas las pantallas y reportes.
- Al anular un pago se devuelve solo lo que ese pago cubrió; los demás abonos quedan. Un viaje con abono no se corrige ni se borra sin anular antes el pago.
- Si vuelve a correr el 55, 56, 58, 66 o 67, corra otra vez el 68. La última consulta debe mostrar `true` en las cuatro filas.

### Servi 10: borrar turnos aunque estén en un cuadro (69)
Archivo `69-servi10-borrar-turnos.sql`. Va después del 39. Se puede repetir; no borra datos del cuadro ni de la nómina.
- Un turno que nunca se usó se borra. Si ya está en algún cuadro, desaparece de la app y su código queda libre, pero los días que lo tienen lo conservan.
La última consulta debe mostrar `true` en las dos columnas.

### Servi 10: turno fijo de un empleado (70)
Archivo `70-servi10-turno-fijo.sql`. Va después del 69. Se puede repetir; no cambia el cuadro.
- En Personal, al tocar un nombre → **Poner turno fijo**. La asignación automática le pone siempre ese turno. Si el turno se borra, vuelve a rotar.
La última consulta debe mostrar `true` en las dos columnas.

### Turnos obligatorios, saldos y consignaciones por verificar (71)
Archivo `71-turnos-obligatorios-saldos.sql`. Va después del 70. Funciona con el 61 instalado o sin él. Se puede repetir; no borra datos.

**Cómo instalarlo**
1. Escoja una hora tranquila, ojalá con los turnos ya consignados y cerrados.
2. **Database → Extensions**: revise que `pg_cron` esté encendido (el 67 ya lo usa).
3. **SQL Editor → New query**: pegue todo el archivo y dele **Run**. La última consulta debe mostrar `true` en todas las filas.
4. **Publique la página enseguida.** Con el 71 puesto, la página vieja no puede abrir, consignar ni cerrar turnos; y la página nueva no trabaja sin el 71.
5. Pida a todos que recarguen la página.

Si había un turno abierto en el Llenadero, queda a nombre de quien hizo el último despacho. Los turnos vacíos que se abrieron solos se cierran.

**Qué cambia**
- **Sin turno no se registra.** Empleados y gerentes necesitan su turno abierto; lo revisa el servidor. El administrador registra sin turno: queda marcado como administración y no entra a la caja de nadie.
- **Llenadero:** una persona por turno. Se cierra solo a las 12 de la noche y ya no se abre otro solo.
- **Parqueadero:** Día (6 a. m. a 6 p. m.) y Noche (6 p. m. a 6 a. m.), con una o dos personas en el mismo turno. Al terminar, o cuando entra el siguiente, el turno viejo solo sirve para consignar y cerrar. El de Día se cierra solo a las 8 p. m. y el de Noche a las 8 a. m.
- **Se cierra aunque falte plata.** Esto reemplaza la regla del 67 de cerrar solo si ya habían consignado. Lo que falte queda como saldo de la persona, para revisar; nunca se descuenta del sueldo ni se suma a las ventas de otro turno.
- **Consignaciones:** `CON-LLEN-000001` y `CON-PARQ-000001` nacen por verificar. Solo un administrador las confirma, las marca con diferencia o las anula, y también ajusta saldos, fuerza cierres y cambia la base y el papel (58 u 80 mm), en **Turno → Consignaciones y saldos**.

**El reloj (`pg_cron`)**
- La tarea `servisol-cierre-turnos` revisa cada 5 minutos, aunque nadie tenga la página abierta. De respaldo, también se revisa al abrir un turno o consultar la caja.
- Ver si está puesta: `select jobname, schedule, active from cron.job where jobname = 'servisol-cierre-turnos';`
- Ver las últimas revisiones: `select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'servisol-cierre-turnos') order by start_time desc limit 10;`
- Detenerla: `select cron.unschedule('servisol-cierre-turnos');` Para volver a ponerla, corra otra vez el 71.

Si vuelve a correr 04, 06, 09, 10, 11, 14, 16, 19, 59, 61, 65, 66, 67 o 68, corra otra vez el 71 al final. Si más adelante instala el 61, ponga primero los Horarios y después corra otra vez el 71.

### Remisiones: tres pasos, reportes, facturación y mantenimiento (72)
Archivo `72-remisiones-reportes.sql`. Va después del 17 y del 18; **no depende del 71**. Se puede repetir; no borra datos.

**Cómo instalarlo**
1. **SQL Editor → New query**: pegue todo el archivo y dele **Run**. La última consulta debe mostrar `true` en todas las filas.
2. **Publique la página enseguida.** La página nueva no trabaja sin el 72. La vieja sí sigue sirviendo con el 72, menos corregir el km de un vehículo.
3. Pida a los conductores que recarguen la página. Lo que tengan sin enviar en el celular no se pierde.
4. En **Ajustes → Vehículos**, abra cada carro y llene **Mantenimiento** (cada cuántos km y en qué km fue el último). Sin eso no hay avisos.

**Qué cambia**
- **Conductor:** Iniciar día (carro y km), Nueva remisión y Terminar día. Puede terminar sin entregas si escribe por qué. Ve solo sus remisiones recientes.
- **Sin señal:** la remisión muestra un código provisional, por ejemplo `PROV-7F3A`. Al enviarse recibe el número oficial y se puede buscar por cualquiera de los dos. Si dos códigos coinciden, la segunda guarda más letras (`PROV-7F3A12`) y al buscar `PROV-7F3A` salen las dos.
- **Remisión que llega tarde:** si un jefe ya cerró o anuló la salida, se guarda igual y queda en **Reportes → Por revisar**. También queda ahí el km del conductor si era distinto al que escribió el jefe.
- **Km del vehículo:** editar el vehículo ya no lo cambia. Se corrige aparte, con motivo.
- **Facturación:** pendiente, facturada (con número y fecha) o no facturable. Solo gerente o administrador. Una remisión facturada no se puede anular sin cambiar antes su facturación.
- **Auditoría:** también quedan los cambios de clientes, servicios, mantenimiento, km y facturación.
- **Reportes** (gerente y administrador): por día, semana, mes o rango, con Excel y PDF. Las cantidades se suman por unidad, nunca m³ con galones.

A las remisiones viejas se les enlaza el cliente si el nombre coincide. Para ver las que quedaron sin enlazar:
`select numero, cliente from web.rem_remisiones where cliente_id is null order by numero;`

Si vuelve a correr el 17 o el 18, corra otra vez el 72 al final.

### Parqueadero: turno fijo de una persona (73)
Archivo `73-parqueadero-turno-fijo.sql`. Va después del 62; no depende del 71 ni del 72. Se puede repetir; no cambia lo que ya está en el horario.
- En **Horarios → 📌 Turno fijo** se escoge la persona, el turno y el día que descansa. Se llenan 8 semanas y cada noche se agrega el día que sigue.
- Reemplaza los turnos y descansos que esa persona ya tenga desde la fecha escogida. Conserva vacaciones, permisos, turnos que ya empezaron y quincenas pagadas.
- Un cambio hecho a mano en un día se queda así. Si se borra una semana, los turnos fijos se vuelven a poner.
- Necesita `pg_cron` encendido (el 67 ya lo usa).
La última consulta debe mostrar `true` en las cuatro filas.

### Parqueadero: horario por quincena (74)
Archivo `74-parqueadero-quincena.sql`. Va después del 73. Se puede repetir; no cambia lo que ya está en el horario.
- En **Horarios → Quincena** se arma del 1 al 15 o del 16 a fin de mes. La asignación automática guarda todo de una vez.
- Instálelo antes de publicar la página: sin él, la asignación automática no guarda.
La última consulta debe mostrar `true` en las dos filas.

### Parqueadero: descansos del turno fijo (75)
Archivo `75-parqueadero-descansos-fijo.sql`. Va después del 74. Se puede repetir; los turnos fijos que ya existen siguen igual.
- En **Horarios → Turno fijo** se dice cuántos días descansa en la quincena y qué días puede descansar.
- Instálelo antes de publicar la página. La página anterior sigue funcionando con él.
La última consulta debe mostrar `true` en las tres filas.

### Llenadero: comprobantes, control de ventas, saldo a favor y cierre del mes (76)
Archivo `76-llenadero-control.sql`. Va después del 75. Se puede repetir; no borra ni cambia lo que ya está guardado.

**Cómo instalarlo**
1. **SQL Editor → New query**: pegue todo el archivo y dele **Run**. La última consulta debe mostrar `true` en las cinco filas.
2. **Publique la página enseguida.** La página nueva no trabaja sin el 76. La vieja sigue sirviendo, menos cobrar por debajo de la tarifa y autorizar crédito desde la cuenta de un operador, y pagar créditos en efectivo.
3. Pida a todos que recarguen la página. Lo que tengan sin enviar en el celular no se pierde.

**Qué cambia**
- **Fotos:** al consignar se pide la foto del comprobante; sin señal queda «Falta la foto» y se sube después. En los pagos de empresas es opcional. Quedan en la carpeta privada `llen-comprobantes`.
- **Reportes → Cuentas del mes:** efectivo, gastos, consignado y lo que falta, con quién lo tiene. El administrador confirma varias consignaciones a la vez. «Guardar mes en la carpeta» deja el Excel y las fotos en el computador (Chrome o Edge).
- **Anular:** una venta ya no se borra; queda tachada con motivo, quién y cuándo. Los cambios guardan el antes y el después.
- **Permisos:** solo gerente y administrador autorizan crédito y cobran menos de la tarifa (con motivo). Una venta hecha sin señal que llega tarde se recibe y queda en **Cambios y permisos**.
- **Clientes → Empresas:** «Cobros de hoy», «Compras y pagos» (saldo anterior + compras − pagos), WhatsApp, saldo a favor y nota de ajuste.
- **Cierre del mes:** solo un administrador, desde el mediodía del día 1 siguiente, sin turnos abiertos ni consignaciones por confirmar. En un mes cerrado no cambian ventas, gastos ni pagos. Se puede reabrir con motivo.

Si vuelve a correr el 55, 56, 66, 67, 68 o 71, corra otra vez el 76 al final.

### Remisiones: en vivo, operación, ventas y reportes (77, 78 y 79)
Archivos `77-remisiones-en-vivo.sql`, `78-remisiones-operacion.sql` y `79-remisiones-ventas.sql`. Van después del 72, **en ese orden**. Se pueden repetir; no borran remisiones, salidas ni facturas.

**Antes de instalar**
- Haga una copia de la base (Supabase → Database → Backups) o, si su plan no la tiene, exporte `rem_remisiones`, `rem_salidas` y `rem_clientes` a CSV.
- Escoja una hora sin carros en ruta y pida a los conductores que envíen lo pendiente.

**Cómo instalarlo**
1. **SQL Editor → New query**: pegue el 77 completo y dele **Run**. Haga lo mismo con el 78 y luego con el 79. En cada uno, la última consulta debe mostrar `true` en todas las filas. Si alguna sale `false`, no siga.
2. **Storage**: debe aparecer la carpeta `rem-evidencias`, **privada**. La crea el 78; no hay que hacerla a mano.
3. **Publique la página enseguida.** La página nueva no trabaja sin los tres archivos, y la vieja no puede facturar después del 79.
4. Pida a todos que abran la página **con internet** una vez. Desde ahí también abre sin señal.

**Qué revisar en Ajustes**
- **Topes de kilometraje** y días para decir que un cliente dejó de pedir. Un vehículo puede tener sus propios topes.
- **Comprobante de entrega:** foto y ubicación pueden ser obligatorias, opcionales o no pedirse, en general o por cliente.
- **Documentos y firma en la pantalla:** quitados de la página el 23 de diciembre de 2026. Se firma con esfero en el tiquete. Lo guardado en la base no se borró.
- **Impresora:** ancho del papel, 58 mm (PT-210) u 80 mm.
- **Ventas → Precios** (solo administrador): precio por servicio y precio especial por cliente. Luego «Poner precio a remisiones ya hechas», si quiere ver ganancia de meses anteriores.

**Quién ve qué** (lo hace cumplir la base, no la pantalla)

| Dato | Conductor | Gerente | Administrador |
|---|---|---|---|
| Sus salidas, remisiones y entregas asignadas | Las suyas | Todas | Todas |
| Teléfono del cliente | Solo si el jefe lo permite en esa entrega | Sí | Sí |
| `rem_facturas`, `rem_facturacion`, `rem_documentos` | No | Sí, sin valores | Sí |
| `rem_tarifas`, `rem_remisiones_finanzas`, `rem_gastos` | No | No | Sí |
| `rem_auditoria` | No | Sí, menos los cambios de plata | Sí |

- Todas las tablas tienen RLS y nadie escribe directo en ellas: solo por funciones que revisan el permiso.
- **`rem-evidencias`:** el conductor sube la firma y la foto de sus entregas y la foto de sus fallas, y solo ve las suyas. `documentos/` es de gerentes y administradores. `gastos/` es solo del administrador. Nadie puede cambiar ni borrar un archivo ya subido desde la página.
- La factura ya no se guarda en `rem_remisiones`, porque el conductor puede leer esa tabla. Las columnas viejas quedan vacías.

**Cómo se calcula**
- Cada remisión guarda el precio que estaba vigente el día de la entrega. Cambiar una tarifa no cambia lo ya hecho; recalcular pide motivo y queda en la auditoría.
- Un gasto de una salida se reparte por partes iguales entre las entregas de esa salida. Los demás gastos cuentan en el vehículo, no en los clientes.

Si vuelve a correr el 17, 18 o 72, corra otra vez el 77, 78 y 79.

### Parqueadero: avisos de mensualidades (80 y función `avisos`)
Archivos `80-parqueadero-avisos.sql` y `functions/avisos/index.ts`. Va después del 59 y del 67; no depende del 77, 78 ni 79. Se puede repetir; no borra datos.

**Cómo instalarlo**
1. **SQL Editor → New query**: pegue todo el 80 y dele **Run**. La última consulta debe mostrar `true` en las cinco filas.
2. **Edge Functions → Deploy a new function → Via Editor**. Nombre: `avisos` (exactamente así). Borre el ejemplo, pegue todo `functions/avisos/index.ts` y dele **Deploy**.
3. En **Edge Functions → avisos → Details** (o Settings), apague **Verify JWT** y guarde. El reloj de la base no tiene sesión; la función revisa por su cuenta quién la llama. Si queda encendido, la prueba llega pero el aviso de la mañana no.
4. En GitHub → **Settings → Pages**, marque **Enforce HTTPS**. Sin candado el celular no recibe avisos.
5. Publique la página.
6. Cada jefe, en su celular: Parqueadero → campana → **Avisarme en este celular**. Debe llegar un aviso de prueba. En iPhone (16.4 o más nuevo), antes: Compartir → **Agregar a inicio**, y encenderlo desde ese ícono.

**Cómo funciona**
- A las 7:00 a. m. llega un solo aviso si hoy vence alguna placa, si a alguna le faltan 5 días o si a una que debe le toca su aviso de la semana (cada 7 días de vencida). Con plazo vigente no cuenta para el aviso semanal. Si falla, se intenta cada 10 minutos hasta las 7:50.
- El aviso solo dice cantidades. Las placas, los valores y el botón de WhatsApp están en la campana, que solo ven gerente del parqueadero y administrador.
- «Avisado hoy» queda al tocar **Avisar**. No comprueba que el mensaje se haya enviado en WhatsApp.
- Las llaves las crea la función sola y quedan en la base; no hay que copiar ninguna. No borre la fila de `web.parq_avisos_config`: habría que encender los avisos otra vez en cada celular.

**Si no llega el aviso de la mañana:** mire `select status_code, content, error_msg from net._http_response order by id desc limit 5;`. Un 401 es **Verify JWT** encendido; un 404, que falta la función.

### Remisiones más fácil y avisos al celular (81, 82 y función `avisos`)
Archivos `81-remisiones-facil.sql`, `82-remisiones-avisos.sql` y `functions/avisos/index.ts`. El 81 va después del 77, 78 y 79; el 82, después del 80 y del 81. Se pueden repetir; no borran datos.

**Cómo instalarlo**
1. **SQL Editor → New query**: pegue el 81 completo y dele **Run**; luego el 82. En cada uno, la última consulta debe mostrar `true` en todas las filas.
2. **Edge Functions → avisos → Code**: borre lo que hay, pegue todo `functions/avisos/index.ts` y dele **Deploy**. Si la función no existe, créela como dice el 80. **Verify JWT** debe quedar apagado.
3. Publique la página. También sirve si se publica antes: mientras falte el 81, los problemas en ruta llegan como una falla y no se puede corregir el km de una salida abierta.
4. En **Usuarios**, ponga el celular de cada conductor: sin él no sale el botón **Llamar** en En vivo.
5. En **Remisiones → Ajustes → Servicios**, escriba la cantidad normal por entrega. Vacía: se compara con lo asignado o con lo que ese conductor suele entregar.
6. Cada jefe, en su celular: **En vivo → Avisos → Avisarme en este celular**. Debe llegar uno de prueba. En iPhone, antes: Compartir → **Agregar a inicio**.

**Qué avisa**
- Una falla o un problema en ruta, una entrega urgente ya hecha y un carro que pasa las horas sin entregar de Ajustes (de 5 a. m. a 10 p. m.).
- El aviso solo dice la placa y qué pasó: sin clientes, conductores ni plata, porque se ve con la pantalla bloqueada.
- Si no sale, se intenta cada 10 minutos, hasta 3 veces y máximo 2 horas. Un aviso que falla nunca frena al conductor.

**La ubicación** solo se sabe cuando el conductor entrega o avisa un problema. La página no puede seguir un carro en movimiento; para eso se necesita un GPS en el carro.

Si vuelve a correr el 77, 78 o 79, corra otra vez el 81, el 83 y el 96 al final.

### Entregas: cliente nuevo y Google Maps al asignar (83)
Archivo `83-remisiones-asignar.sql`. Va después del 82. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.

### Los gerentes tampoco abren turno (84)
Archivo `84-gerentes-sin-turno.sql`. Va después del 83. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las seis filas.
- Solo los empleados abren turno. El gerente registra en su puesto como el administrador: queda como administración y no entra a la caja de ningún empleado. Esto reemplaza lo que dice el 71 sobre los gerentes. **En el Llenadero esto cambió con el 95:** el gerente sí abre turno; si repite el 84, corra después el 95.
- Si un gerente tenía un turno abierto, lo consigna y lo cierra normal.
- Llenadero: con un turno abierto, el despacho del gerente entra a ese turno (cuenta los m³, no la plata), aunque su página esté atrasada. Entre turnos ya no sale como diferencia del medidor.
- Los totales dicen cuánto recibió cada administrador o gerente, por nombre: Llenadero (Reportes y Excel), Parqueadero (cierre del día y Excel del mes) e Inicio.

Si vuelve a correr el 66, 67, 68, 71 o 76, corra otra vez el 84 al final.

### Servi 10: bombero y gerente (85)
Archivo `85-servi10-gerente.sql`. Va después del 84. Se puede repetir. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las seis filas.
- **Bombero**: entra en el cuadro; sueldo, recargos y horas extra. **Gerente**: sueldo fijo, sin horas; no entra en el cuadro ni en la asignación automática. Vacaciones, incapacidades y permisos se registran igual, en Personal.
- Se cambia en **Personal → Editar ficha → Tipo de empleado**. Para pasar a gerente no puede haber turnos trabajados en una quincena sin cerrar.
- El tipo no da permiso de entrar: el acceso sigue siendo el puesto Servi 10 en Usuarios.
- La primera vez, el gerente de Servi 10 de Usuarios que ya tiene ficha aquí (misma cédula) queda como gerente, y se le quitan los días «no remunerado» y descansos pintados a mano en el cuadro. Los días quitados quedan en `web.s10_auditoria` (`pasar_a_gerente`).
- **Nómina general**: quien tiene ficha en Servi 10 con su cédula no sale en ella. Sus pagos viejos no se borran, pero tampoco se ven en esa lista: si alguien ya tiene pagos en la general, revíselos antes de crearle la ficha en Servi 10.

Si vuelve a correr el 34 o el 66, corra otra vez el 85 al final.

### Llenadero y Parqueadero sin internet (86)
Archivo `86-sin-senal.sql`. Va después del 85. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las cinco filas.
- **Parqueadero**: las entradas y salidas de contado hechas sin señal suben con su hora real y al turno en que se hicieron. Si las hizo un administrador o gerente, quedan como administración (84). Repetir el envío no duplica nada.
- **Bandeja de revisión**: lo que no se puede guardar (el carro ya salió en otro equipo, el turno ya cerró, las horas se cruzan…) queda en `web.sin_senal`. El administrador o gerente lo ve arriba en Llenadero o Parqueadero y lo marca como revisado con una nota. **Lo que está ahí no suma en ninguna caja** hasta que alguien lo registre.
- Si un empleado cobró menos de lo que da la cuenta (por ejemplo, porque cambiaron las tarifas), la salida sí se guarda y suma, y además sale en la bandeja.
- El recibo hecho sin señal lleva un código `OFF-XXXX`, que se puede buscar en Adentro.
- Mientras falte el 86, la página no pierde nada: lo hecho sin señal en Parqueadero se queda guardado en ese equipo hasta que se instale.

Si vuelve a correr el 71, corra otra vez el 84 y el 86 al final.

### Parqueadero: el turno fijo descansa un sábado y el siguiente un domingo (87)
Archivo `87-parqueadero-descanso-alternado.sql`. Va después del 86. Se puede repetir; no cambia ni borra lo que ya está en el horario. Córralo **antes** de publicar la página, y publíquela enseguida (la página anterior ya no podrá guardar turnos fijos): péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.
- Quien tiene turno fijo descansa **un solo día por semana**: un fin de semana el sábado y el siguiente el domingo, sin importar la quincena ni el mes. Reemplaza los descansos del 73 y el 75.
- Los días ya puestos siguen con los descansos de antes. Para cambiarlos: **Horarios → 📌 Turno fijo**, abra a la persona y guárdelo otra vez. Después, **Asignación automática** con «Volver a repartir todo», para cubrir sus días de descanso.

Si vuelve a correr el 73 o el 75, corra otra vez el 87 al final.

### Parqueadero: quien ya no trabaja sale del horario (88)
Archivo `88-parqueadero-eliminados.sql`. Va después del 87. Se puede repetir. No importa si se publica la página antes o después: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.
- Al eliminar o bloquear una cuenta, o quitarle el puesto del parqueadero, se le quitan los turnos y descansos que no han empezado, para que no salgan en el horario ni cuenten en Nómina. También lo hace, al instalarlo, con quienes ya se habían ido.
- Lo que ya trabajó y lo ya pagado se queda. Lo que se quita queda guardado en `web.parq_auditoria`. Si después se desbloquea, hay que volver a ponerle turnos.

### Parqueadero: pestaña Reportes (89)
Archivo `89-parqueadero-reportes.sql`. Va después del 88. Solo lee: no crea tablas ni cambia o borra datos, y se puede repetir. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las dos filas.
- Solo lo ven el administrador y el gerente del parqueadero.
- La plata y los carros que pagaron cuentan **el día en que se cobró**. Un turno de noche pasa de un día al otro, así que el total puede no coincidir con el cierre del día, que va por turnos.
- Las mensualidades suman en el total vendido (las de caja y las que recibe gerencia), pero el mejor día se mide solo con los carros diarios. Los gastos van aparte, sin restarlos.
- El pico (cuántos hubo adentro al mismo tiempo) depende de que se registren todas las salidas, también las de los mensuales.

### Parqueadero: transferencias, saldos que se corrigen y ayudas (90)
Archivo `90-parqueadero-transferencias.sql`. Va después del 89. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las cinco filas.
- **Transferencias**: al cobrar se pide el número del comprobante. En **Turno → Cierre del día** el gerente ve cada una con su número y marca «Llegó» o «No llegó». Es solo un control: no cambia la caja. Las de antes del 27 de diciembre de 2026 no se cuentan como atrasadas.
- **Saldos**: corregir, anular o agregar un cobro en efectivo de un turno ya cerrado cambia también lo que debe el empleado. Lo corregido antes de instalarlo no se recalcula.
- **Mensual que se deja inactivo estando adentro**: paga como diario desde el día siguiente al último pagado.
- **Turnos**: en la última media hora, quien llega abre el turno siguiente. Si el relevo no llega, el que sale puede cobrar 30 minutos más.
- **Correcciones del empleado**: 10 minutos para corregir la placa, el vehículo o el medio de pago de lo que él registró. Queda en `web.parq_auditoria`.
- **Nómina**: el reporte quincenal avisa si quien estaba en el horario no abrió turno, y permite pasarle ese turno a quien lo cubrió.

Si vuelve a correr el 33, el 71, el 84 o el 86, corra otra vez el 90 al final.

### Llenadero: los empleados también firman (92)
Archivo `92-firma-empleados.sql`. Va después del 91. Se puede repetir; no cambia las firmas que ya están. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.
- Los empleados con el puesto Llenadero registran su firma en **Mi firma** (menú de la cuenta) y sale en las remisiones que impriman con su usuario. Los de otros puestos, no.
- Cada quien usa solo la suya.

Si vuelve a correr el 54, corra otra vez el 92 al final.

### Llenadero: la caja después de cerrar (93)
Archivo `93-llenadero-caja-despues-del-cierre.sql`. Va después del 92. Se puede repetir; no borra datos ni cambia cierres. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las cuatro filas.
- **Mis consignaciones** (pestaña Turno): el empleado ve las suyas de los últimos 31 días aunque ya haya cerrado. Ahí sube la foto que faltó y reimprime.
- **Gastos que pasaron el efectivo**: quedan en **Turno → Consignaciones y saldos** hasta que el administrador toque «Ya se arregló» y escriba cómo.
- **Inicio → Cierres por revisar**: cuenta solo los turnos cerrados que todavía deben, y dice cuánto.

Si vuelve a correr el 66, el 67, el 68 o el 71, corra otra vez el 93 al final.

### Llenadero: el cierre del día (94)
Archivo `94-llenadero-cierre-del-dia.sql`. Va después del 93. Se puede repetir; no borra datos ni cambia cierres. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.
- **Turno → Cierre del día** (administradores y gerentes): efectivo, gastos, lo consignado y lo que falta de cada día. Queda en $ 0 cuando todo está consignado. Las transferencias y los créditos no entran.
- **Efectivo que recibió un administrador o gerente**: lo consigna ahí mismo cuando lo mete en la caja fuerte. No entra a la caja de ningún turno.
- **Consignar** y **Hacer cierre** son dos botones aparte, también en el Parqueadero. Si al cerrar falta plata, avisa y pide la razón. Esto es solo de la página.

### Llenadero: el gerente también abre turno (95)
Archivo `95-llenadero-gerente-con-turno.sql`. Va después del 94. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.
- **El gerente del llenadero** abre su turno, consigna el efectivo y hace el cierre como cualquier empleado. Conserva reportes, créditos, precios y clientes.
- **Si el turno abierto es de otra persona**, puede registrar en él; ese efectivo no entra a la caja de esa persona y lo consigna en **Turno → Cierre del día**.
- El administrador sigue sin turno. En el Parqueadero no cambia nada.

### Entregas: el gerente decide y el conductor hace lo asignado (96)
Archivo `96-remisiones-solo-asignadas.sql`. Va después del 95. Se puede repetir; no borra datos. Córralo **antes** de publicar la página, y publique enseguida: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las cuatro filas.
- **Asignar**: hay que poner el conductor y el carro. A las que estaban sin uno de los dos les sale «Falta conductor» o «Falta carro» en la lista.
- **El conductor** sale con el carro que le asignaron y solo hace esas entregas: confirma la cantidad, no cambia cliente, dirección ni servicio.
- **Ya no puede** crear clientes, pedir correcciones ni anular su salida. Eso lo hace el gerente.
- **Sigue pudiendo** imprimir, corregir el km de salida, decir en cuánto dejó el carro y trabajar sin señal. Lo que entregó sin señal nunca se pierde: si no cuadra con lo asignado, llega y queda «por revisar».

Si vuelve a correr el 72, 77, 78 u 83, corra otra vez el 96 y después el 98.

### Entregas: clientes a crédito y de contado (97)
Archivo `97-remisiones-clientes.sql`. Va después del 96. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las cuatro filas.
- **Clientes** (gerente y administrador, los dos ven y hacen lo mismo): lista a crédito y de contado, lo que debe cada uno, lo vencido, pagos, precio acordado y estado de cuenta por WhatsApp. El conductor no ve nada de esto.
- **A crédito**: días para pagar, cupo y lo que ya debía de antes. Los abonos van a lo más viejo primero. Si paga de más, queda a favor.
- **De contado**: en cada entrega se marca si ya pagó y cómo. El cliente que se crea al asignar queda de contado.
- **Entregas sin valor**: no suman en la deuda hasta que se les ponga. Al guardar el precio acordado de un cliente, sus entregas sin valor quedan con ese precio.
- **Cupo o pagos vencidos**: avisa al asignar y deja seguir.
- **Ajustes → Servicios**: se pueden editar y eliminar. No deja eliminar uno que tenga entregas pendientes; las hechas no cambian.

### Entregas: el kilometraje se pone en cada servicio (98)
Archivo `98-remisiones-km-por-servicio.sql`. Va después del 97. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las tres filas.
- **Ya no hay «Iniciar día» ni «Terminar día»**. El conductor escoge el servicio, y el kilometraje del carro ya viene puesto. Si lo cambia, tiene que escribir la razón.
- **El gerente ve la razón** en la salida, en la alerta de kilómetros y en la auditoría.
- **Con el mismo carro** puede hacer varios servicios seguidos sin volver a poner el km. Si el siguiente va en otro carro, primero escribe en cuánto dejó el que lleva.
- **Al volver a la base** escribe en cuánto dejó el carro.

### El agua potable de Entregas sale del Llenadero (99)
Archivo `99-agua-entregas-llenadero.sql`. Va después del 98. Se puede repetir; no borra datos. Córralo **antes** de publicar la página: péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en las cuatro filas.
- **Qué servicio**: «agua potable» queda marcado solo. Se cambia en **Entregas → Ajustes → Servicios** («Se carga en el Llenadero»). Tiene que medirse en m³.
- **En el Llenadero**, Despacho muestra **Entregas por cargar**. El empleado toca el viaje, carga el carro y guarda: descuenta los m³ con el medidor y queda en $ 0 como «Entrega». Se cobra solo en Entregas.
- **Un viaje se carga una sola vez**. Si se equivocó, anula el despacho y el viaje vuelve a salir.
- **Al gerente de Entregas** le sale en **En vivo** si el carro salió sin anotar la carga, si entregó otra cantidad (1 m³ o más) o si cargó para una entrega cancelada.

Si vuelve a correr el 76, corra otra vez el 99 al final.

### Portal de Clientes: perfiles e ingreso (100)
Primero haga la **fase 0**: `portal-fase-0/LEEME.md` (cierra la tabla vieja, el registro público y `nom_registrado`). Después, en este orden y **antes** de publicar la página:
1. `100-portal-clientes.sql` (va después del 99; se puede repetir; no borra datos): péguelo completo en **SQL Editor → New query**, dele **Run** y revise que la última consulta muestre `true` en todas las filas.
2. **Edge Functions → Deploy a new function → Via Editor**. Nombre: `portal` (exactamente así). Pegue todo `functions/portal/index.ts` y dele **Deploy**. Después, en su pestaña **Settings**, apague **Verify JWT with legacy secret** (queda encendido solo; así rechaza a todos) y guarde: debe quedar igual que `usuarios`.
3. **Edge Functions → usuarios**: pegue de nuevo `functions/usuarios/index.ts` y dele **Deploy**. Sin eso no se puede dar el permiso **Portal de clientes**.
4. Repita `portal-fase-0/4-revision.sql`: todo en `true`.

- **Quién maneja los perfiles**: el administrador, y los gerentes a los que él les dé **Portal de clientes** en Usuarios. Un gerente solo activa los módulos que maneja; los datos, las personas y la suspensión de un cliente las toca quien maneja todos los módulos de ese cliente.
- **Módulos**: casillas Entregas y Llenadero, al menos una. Cada una se conecta con la ficha que ya existe allá, y esa ficha no puede ser de dos clientes. Parqueadero queda listo, sin encender.
- **Usuario**: es de cada persona (su cédula, o el NIT si entra una sola). No se cambia: se crea otro acceso y se suspende el viejo.
- **Contraseña temporal**: se muestra una sola vez, vence en 72 horas y al entrar el cliente pone la suya.
- **Suspender**: no borra nada. Desde ese momento no recibe datos, se bloquea la cuenta y se cierran sus sesiones. Al reactivar entra con su misma contraseña.
- **El cliente entra** por `clientes.html` o por **Ingresar → Soy cliente**. Por ahora ve su empresa y sus módulos; las cuentas llegan en la fase 2.

**Pendiente para la fase 2:** antes de activarle la cuenta a un cliente, el panel debe avisar si tiene **entregas sin precio**, porque no suman en lo que debe y vería un saldo que no es. La cuenta se le muestra solo después de revisarla.

### «Entregas» ahora se llama «Servicios» (101)
Pegue `101-entregas-se-llama-servicios.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 100, se puede repetir y no toca registros.
Después pegue de nuevo `functions/portal/index.ts` en **Edge Functions → portal** y dele **Deploy**.
- Cambia solo lo que se lee. Por dentro sigue igual: la página `entregas.html` (la usan la app instalada y los QR ya impresos), la clave `entregas` y las tablas `rem_*`.
- Si vuelve a correr el 82, el 99 o el 100, corra otra vez el 101.

### El cliente ve su cuenta: portal, fase 2 (102)
Pegue `102-portal-cuentas.sql` en **SQL Editor → New query**, dele **Run** y revise que las 5 filas digan `true`. Va después del 101 y **antes** de publicar la página. Se puede repetir y no borra nada.
- El cliente ve sus servicios y sus viajes a crédito de una vez, pero **sin precios ni deuda** hasta que un encargado de ese módulo toque **Portal → el cliente → Revisar cuenta → Mostrar**.
- La aprobación se pierde si cambian la ficha, si quitan y vuelven a poner el módulo, o si le cambian el nombre a la empresa en el Llenadero.
- Un servicio sin precio sale como «Precio por confirmar» y no suma en la deuda.
- La fila «con sesión solo se llaman las 8 previstas» del 100 ya no aplica: ahora son 13 y las revisa el 102.
- Si vuelve a correr el 100, corra otra vez el 101 y el 102.

### El cliente reporta sus pagos: portal, fase 3 (103)
Pegue `103-portal-pagos.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 102 y **antes** de publicar la página. Se puede repetir y no borra nada.
- Reportar **no baja la deuda**: baja cuando un encargado de ese módulo lo aprueba en **Portal → Pagos por revisar**. Ahí queda anotado en Servicios o en el Llenadero, de lo más viejo a lo más nuevo, y lo que sobre queda a favor.
- Para deshacer un pago aprobado, anúlelo en Servicios o en el Llenadero, como siempre. El cliente lo ve «Anulado».
- El efectivo no se reporta en el portal. La foto del comprobante es obligatoria y queda en la carpeta privada `portal-comprobantes`.
- Después del 103, la fila «con sesión solo se llaman las 13 previstas» del 102 dice `false`: es normal, ahora son 21 y las revisa el 103.
- Si vuelve a correr el 100, corra otra vez el 101, el 102 y el 103.

### Todo el personal registra su firma (104)
Pegue `104-firma-todos.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 92 y **antes** de publicar la página. Se puede repetir y no toca las firmas guardadas.
- «Mi firma» sale en el menú de la cuenta de todas las páginas. Cada quien usa solo la suya.
- Sale sola en los recibos del Llenadero, Servicios y Parqueadero que imprima esa persona. Si no la ha registrado, queda la raya para firmar a mano.
- Si vuelve a correr el 54 o el 92, corra otra vez el 104.

### Nómina cuenta desde el 1 de enero de 2027 (105)
Pegue `105-nomina-desde-enero.sql` en **SQL Editor → New query**, dele **Run** y revise que las 3 filas digan `true`. Va después del 62. Se puede repetir y no borra nada.
- La primera quincena que sale pendiente es la del 1 al 15 de enero. Diciembre de 2026 se pagó por fuera de la página.
- Si vuelve a correr el 51 o el 62, corra otra vez el 105.

### Servicios: recibos en una carpeta y fotos viejas (106)
Pegue `106-servicios-fotos-viejas.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 98. Se puede repetir y al instalarlo no borra nada.
- **Servicios → Historial → Recibos en este computador** (Chrome o Edge; gerente y administrador): escoja la carpeta y cada servicio queda como imagen en `AA-MM/DD-MM Empresa - No. 5.jpg`, con la foto del conductor al lado. Se guarda solo mientras Servicios esté abierto. Esto funciona sin el 106.
- La imagen de la carpeta no lleva la firma registrada de nadie, porque se hace sola.
- **Borrar de Supabase las fotos viejas** (solo administrador, necesita el 106): servicios de hace más de 3 meses, y solo las fotos que están iguales en la carpeta. **No se puede deshacer:** desde ahí la única copia es la de la carpeta, y el cliente ya no la ve en su portal.

### Google Drive automático (107 y función `drive`)
1. En **Edge Functions → Secrets** deben estar `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` (Google Cloud → Clientes → «Servisol pagina»). No se escriben en ningún archivo.
2. Pegue `107-drive-automatico.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 60 y del 106. Se puede repetir y al instalarlo no sube ni borra nada.
3. En **Edge Functions → Deploy a new function → Via Editor**, póngale `drive`, pegue `functions/drive/index.ts`, dele **Deploy** y apague **Verify JWT**.
4. Publique la página, entre a `servisol.com.co/drive.html` como administrador, toque **Conectar Google Drive** y acepte el permiso. En Google la app debe estar **En producción**: si está en «Prueba», el permiso se vence cada 7 días.
- Cada 15 minutos sube lo nuevo o corregido a la carpeta **Comprobantes Servisol** del Drive, sin ninguna página abierta. Desde ahí el computador deja de guardar en su carpeta.
- Borra **solo fotos** de Supabase: a los 30 días de la entrega en Servicios y al mes del pago en Parqueadero, si Drive confirma que las tiene iguales y llevan más de un día allá. **No se puede deshacer:** desde ahí la única copia es la del Drive, y el cliente ya no la ve en su portal. Queda anotado en la auditoría.
- Si alguien bota un archivo del Drive **antes** de que se borre de Supabase, se sube otra vez. Después ya no hay de dónde.
- `functions/drive/index.ts` no se edita a mano: lo arma `node supabase/functions/drive/armar.mjs`. Hágalo, y vuelva a poner la función, si cambian `js/empresa.js`, `js/tiquete-termico.js` o `js/qr.js`.

### Llenadero: fotos de transferencias y pagos de crédito (108)
1. Pegue `108-llenadero-fotos.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 107. Se puede repetir y no cambia ventas, cajas ni pagos.
2. En **Edge Functions → drive → Code**, reemplace todo por `functions/drive/index.ts` y dele **Deploy**. **Verify JWT** sigue apagado.
3. Publique la página.
- En Despacho, una venta de contado por transferencia puede llevar la foto. Sin foto se guarda igual y queda «Falta la foto». Cuenta desde que se instala el 108: lo anterior no sale marcado.
- La pone quien hizo la venta, el gerente o el administrador. La de los pagos de crédito, solo gerente y administrador. En Reportes sale cuántas faltan.
- En Drive quedan en `Llenadero/AA-MM/Transferencias` y `Llenadero/AA-MM/Pagos de crédito`. Al mes se borra solo la foto de Supabase, si Drive la tiene igual. Las que mandó el cliente por el portal van a Drive, pero no se borran.
- Si vuelve a correr el 76 o el 107, corra otra vez el 108.

### Servi 10: dominical y festivo nocturno (109)
1. Pegue `109-servi10-dominical-nocturno.sql` en **SQL Editor → New query**, dele **Run** y revise que las 2 filas digan `true`. Se puede repetir y no cambia turnos ni quincenas cerradas.
2. Publique la página.
- El valor es el **total** de la hora (215 % = el 100 % del sueldo más 115 % de recargo). Se cambia en Servi 10 → Parámetros.
- La hora extra nocturna ya no se usa: toda hora extra se paga con el mismo porcentaje y, si es de noche, con su recargo nocturno.
- Si vuelve a correr el 34, corra otra vez el 109.

### Servi 10: pagos por persona, préstamos y comprobante (110)
1. Pegue `110-servi10-pagos.sql` en **SQL Editor → New query**, dele **Run** y revise que las 4 filas digan `true`. Va después del 109. Se puede repetir y no borra nada.
2. Publique la página **después** de instalarlo: sin el 110 la Nómina de Servi 10 no carga.
- **Pagar** guarda la liquidación tal como quedó y bloquea los turnos y descuentos de esa persona en esa quincena. Solo el administrador anula un pago, con motivo.
- La cuota del préstamo se descuenta al marcar el pago. Anularlo la devuelve.
- Los bomberos ganan el salario mínimo de Parámetros; el gerente, el de su ficha.
- El trabajador abre su comprobante en `comprobante.html?servi10` con su cédula. El enlace vence a los 90 días.
- Si vuelve a correr el 34 o el 37, corra otra vez el 110.

### Servi 10: captura del pago (111)
1. Pegue `111-servi10-capturas.sql` en **SQL Editor → New query**, dele **Run** y revise que las 3 filas digan `true`. Va después del 110. Se puede repetir y no borra nada.
2. Publique la página.
- La captura (Nequi, Bancolombia…) se achica antes de guardarla y queda con el pago. El trabajador la ve en su enlace, con la cédula. Si el pago se anula, se borra.
- Si vuelve a correr el 110, corra otra vez el 111.

### Servi 10: candado del horario (112)
1. Pegue `112-servi10-candado.sql` en **SQL Editor → New query**, dele **Run** y revise que las 3 filas digan `true`. Va después del 111. Se puede repetir y no borra nada.
2. Publique la página. Sin el 112 todo sigue igual, pero no sale el botón del candado.
- En Cuadro, **Bloquear horario** pone el candado a esa quincena: nadie cambia turnos, descansos ni novedades de esos días hasta tocar **Desbloquear**. Aplica en todos los equipos.
