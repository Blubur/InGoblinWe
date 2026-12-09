# Copias de seguridad

Una copia guarda **toda la plataforma**: comunidades, cuentas, foros, temas y mensajes,
personajes, personalización, biblioteca, economía, moderación y ajustes. No entran las sesiones
abiertas, los enlaces de un solo uso (restablecer contraseña, verificar el correo) ni los intentos
fallidos de inicio de sesión: tras restaurar, todo el mundo vuelve a iniciar sesión.

> La copia contiene los correos y las contraseñas cifradas de todas las cuentas. Guárdala en un
> sitio seguro y no la compartas.

## Hacer una copia

**Desde el panel central** (solo la cuenta propietaria): Escritorio › Copia de seguridad ›
**Descargar copia**. Baja un archivo `goblins-copia-AAAAMMDD-HHMM.jsonl.gz` y queda anotado en el
Registro.

**Desde tu ordenador** (para plataformas grandes, si la descarga del panel se corta):

```bash
DATABASE_URL='<cadena de Neon>' pnpm db:backup
# o con nombre propio:
DATABASE_URL='<cadena de Neon>' pnpm db:backup mi-copia.jsonl.gz
```

(Los scripts de la base de datos usan el código compilado: si es la primera vez, `pnpm build`.)

La copia se hace dentro de una sola transacción de lectura: lo que se escriba mientras tanto no
entra a medias.

## Restaurar

Siempre en una base de datos **vacía** (el script se niega si ya hay cuentas o comunidades):

1. Crea una base nueva. En Neon: *Branches › New branch* (o una base nueva en el mismo proyecto)
   y copia su cadena de conexión.
2. Restaura:

   ```bash
   DATABASE_URL='<cadena de la base nueva>' pnpm db:restore goblins-copia-20261209-1200.jsonl.gz
   ```

   El script aplica las migraciones que tenía la copia, mete los datos, pone los contadores en su
   sitio y después aplica las migraciones más nuevas del código. Si algo falla (por ejemplo, el
   archivo está cortado) no deja nada a medias.
3. Cambia `DATABASE_URL` en Railway (servicio de la API) a la base nueva y vuelve a desplegar.

Si la copia es de una versión de Goblins más nueva que el código que tienes, el script avisa:
actualiza el código (`git pull`) antes de restaurar.

## Formato

Texto JSON Lines comprimido con gzip: una línea de cabecera (formato, versión, fecha y
migraciones aplicadas), luego cada tabla (una línea con su nombre y columnas y una línea por
fila) y una línea final con el número de filas de cada tabla, que sirve para detectar archivos
cortados. Se puede mirar con `zcat archivo.jsonl.gz | less`.

## Instalación con Docker

Funciona igual. Además sigue valiendo el `pg_dump` de `docs/instalacion.md`, que es más rápido
para bases muy grandes.
