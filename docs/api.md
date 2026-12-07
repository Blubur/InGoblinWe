# API y OpenAPI

La descripción completa de la API está en **`apps/api/openapi.json`** (OpenAPI 3.1) y la propia API
la sirve en **`/api/v1/openapi.json`** (por ejemplo `https://ingoblin.com/api/v1/openapi.json`).
Se puede abrir en cualquier visor de OpenAPI, como https://editor.swagger.io (File › Import URL o
pegando el JSON), o usarla para generar un cliente.

## Lo básico

- Todas las rutas cuelgan de `/api/v1`.
- **La comunidad sale del host**: `https://<foro>.<dominio>/api/v1/…` actúa sobre ese foro;
  el panel central y la plataforma van a `https://<dominio>/api/v1/…`.
- **Sesión** por cookie (`__Host-goblins_session`), que da `POST /api/v1/auth/login` en ese mismo
  host. Lo que modifica datos lleva además la cabecera `x-csrf-token` (el token que devuelven el
  login y `GET /api/v1/auth/me`) y un `Origin` del mismo host.
- Los errores responden `{ statusCode, message }`; los 400 de validación añaden `errors` con un
  elemento por campo.
- Cada operación dice en su descripción qué acceso exige (miembro de la comunidad, cuenta
  propietaria, sesión iniciada o nada).

## Qué describe y qué no

- Describe todas las rutas, sus parámetros de ruta y de consulta y el formato de los cuerpos
  (sacado de los esquemas zod con los que se validan).
- **No describe las respuestas en detalle** (los servicios devuelven tipos de TypeScript, no
  esquemas); solo el código de estado.

## Regenerarla

Se genera desde el código, sin escribir nada a mano:

```bash
pnpm --filter @goblins/api openapi
```

Lee los controladores con el compilador de TypeScript (rutas, verbos, `@HttpCode`, parámetros,
comentarios JSDoc y qué esquema valida cada cuerpo con `parse(esquema, body)`) y convierte los
esquemas con `z.toJSONSchema`. El código está en `apps/api/src/openapi/generate.ts`.

Hay una prueba (`openapi.test.ts`) que falla si se añade, quita o cambia una ruta sin regenerar el
archivo, o si un cuerpo no se valida con un esquema. Los pocos cuerpos que el controlador pasa tal
cual al servicio (paquetes de extensiones) están en `BODY_OVERRIDES`.
