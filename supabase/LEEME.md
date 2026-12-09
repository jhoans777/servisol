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
