# 0004 · Cuenta y perfil

Estado: aplicado en la migración 0009 y en `apps/api/src/account` (Fase 3, paso 4).

## Perfil global

Una persona tiene una sola cuenta (ADR 0001) y un solo perfil: nombre público (`users.display_name`),
biografía (≤ 1.000 caracteres) y firma (≤ 300) son los mismos en todas las comunidades. El texto se guarda
tal cual; quien lo muestre debe escaparlo. El **avatar** queda para cuando se elija dónde guardar archivos.
Los **mensajes privados** son de la Fase 8: el perfil no incluye todavía ningún botón en la API.

## Mi cuenta (`/account`)

Valen en el panel central y en cualquier comunidad, con cualquier rol, y siempre actúan sobre la sesión:
ningún id viene del cliente.

- `GET /account`: mi cuenta, con el email.
- `PATCH /account/profile`: nombre, biografía y firma (cadena vacía = vaciar).
- `PUT /account/password`: pide la actual (403 si falla, no 401, para que la interfaz no crea que la sesión
  caducó). Cierra **todas las demás sesiones** de la cuenta, en todos los foros y en el panel; la actual sigue.
- `PUT /account/email`: pide la contraseña. Un email ya usado responde con un mensaje que no distingue el motivo.

## Perfil público (`/users/:id`, `/users/:id/topics`, `/users/:id/posts`)

Solo dentro de una comunidad y solo entre miembros: quien mira y la persona consultada deben serlo, y si no,
404 (no se revela que la cuenta existe). Una cuenta desactivada no tiene perfil. El email **nunca** aparece.

Muestra: nombre, biografía, firma, rol y fecha de ingreso en la comunidad actual, número de temas y de
mensajes, y las listas de comunidades.

- **Contadores y listas respetan el acceso de quien mira** (`listBlockedTopicIds`): no cuentan ni aparecen los
  temas privados a los que no puede entrar, los secretos ni todo lo que hay dentro de un foro o categoría que no
  puede abrir. El administrador lo ve todo; el autor ve sus propios temas aunque sean privados o secretos.
  Así un secreto no se delata por un contador del perfil.
- **Comunidades** (decisión: siempre visibles): «creadas» y «de las que es miembro», sin las suspendidas. Las
  comunidades no tienen visibilidad propia: el acceso fino vive dentro de cada una.
- «Creadas» sale de `communities.created_by`, columna nueva. Se rellena al crear la comunidad (quien la crea, no
  necesariamente su administrador) y, para las ya existentes, con su administrador más antiguo. Queda `NULL` si la
  cuenta se elimina.

## Pendiente

- **Verificación del email** (no hay envío de correos todavía) y **límites de intentos** en el cambio de
  contraseña y de email, igual que en el login (ADR 0001: rate limiting estricto aplazado).
- `listBlockedTopicIds` recorre los foros y los temas privados de la comunidad: hoy es barato; con mucho
  volumen se pasará a SQL o se cacheará por comunidad.
- Avatar, recuperación de contraseña, y la pantalla de perfil y cuenta en la web (paso 5).
