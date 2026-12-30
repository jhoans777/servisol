# Portal de Clientes · Fase 0: dejar la casa cerrada antes de invitar clientes

**Los SQL y el apagado del registro se hicieron el 30 de diciembre de 2026.** Esta guía queda por si hay que repetirlos.

Haga estos pasos **en orden** y **antes** del archivo 100. Ninguno borra datos.
Haga los pasos 1 a 3 **antes de publicar** estos archivos en la página: mencionan la tabla vieja, que estaba abierta.

## 1. Averiguar si alguien usa la app vieja del llenadero
La tabla `public.agua_servicom` es de la app anterior. Se podía leer desde internet sin iniciar sesión.
- [ ] Pregunte en el llenadero si alguien abre todavía la app vieja. Si la usan, pásenlos primero a `llenadero.html`.

## 2. Respaldo
- [ ] **SQL Editor → New query**, pegue `1-respaldo-agua-servicom.sql`, dele **Run** y mire que salga la copia con sus filas.
- [ ] Además, en **Table Editor → public → agua_servicom → Export → CSV**, guarde una copia en su computador.

## 3. Cerrar la tabla vieja
- [ ] Pegue `2-cerrar-agua-servicom.sql` y dele **Run**. No borra la tabla: solo le quita el acceso desde internet.
- [ ] Si dice «La tabla cambió después del respaldo», alguien usa la app vieja. No siga: averigüe quién, y repita los pasos 2 y 3.
- [ ] Abra `llenadero.html` y revise que todo sigue igual.

**Si hay que devolverse:** pegue `devolver-agua-servicom.sql` y dele **Run**. La tabla vuelve a quedar abierta como estaba.

## 4. Cerrar el registro público
El 30 de diciembre de 2026 estaba **encendido**: cualquiera podía crear una cuenta. Esa cuenta no ve nada, pero no debe poder existir.
- [ ] **Authentication → Users**: revise que todas las cuentas sean de su gente. Si hay una que no conoce, no la borre todavía: anótela y revísela.
- [ ] **Authentication → Sign In / Providers**: apague **Allow new users to sign up** → **Save**.
- [ ] En esa misma pantalla, deje **Email** encendido. Si lo apaga, nadie puede entrar.
- [ ] Deje apagado **Allow anonymous sign-ins**.
- [ ] Pruebe: entre con su cuenta y con la de un empleado, y cree un empleado de prueba en **Usuarios** (debe funcionar igual).
- [ ] Pruebe **¿Olvidó su contraseña?** con su correo de administrador.
- [ ] Compruebe que quedó cerrado: abra `https://rzgrzjzkhzyhqsweiofa.supabase.co/auth/v1/settings?apikey=` seguido de la clave pública (está en `js/supabase.js`). Debe decir `"disable_signup":true`.

## 5. Cerrar `nom_registrado`
**Decisión: se endurece.** Hoy cualquier cuenta con sesión puede preguntar si una cédula es de un empleado. Con clientes entrando, eso ya no va.
- [ ] Pegue `3-nom-registrado.sql` y dele **Run**. Todas las filas deben decir `true`.
- [ ] Entre a **Nómina** y revise que la lista de personas sale igual.

Si algún día vuelve a correr el 43, corra otra vez este al final.

## 6. Revisión final
- [ ] Pegue `5-perfiles-sin-sesion.sql` y dele **Run**: quita un permiso sobrante de la tabla del personal. Debe decir `true`.
- [ ] Pegue `4-revision.sql` y dele **Run**. Solo lee. Las 9 filas deben decir `true`; si una dice `false`, la última columna muestra qué revisar.
- [ ] Repítalo después de instalar el 100.

Lo que sigue está en `supabase/LEEME.md`, en **Portal de Clientes: perfiles e ingreso (100)**.
