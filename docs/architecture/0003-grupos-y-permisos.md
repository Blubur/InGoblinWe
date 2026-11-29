# 0003 · Grupos, permisos y acceso

Estado: aplicado en la migración 0008 y en `apps/api/src/forum` (Fase 3, paso 3).

## No hay invitados

Esto se desvía del documento maestro (§11 lista el rol "Invitado"). Todo exige sesión y ser miembro de
la comunidad. Por eso **público** significa "todos los miembros de la comunidad", nunca "cualquiera".

## Acceso y visibilidad

Categorías, foros y temas tienen dos columnas:

- `access`: `public` (todos los miembros) o `private` (solo quien tenga una regla que lo permita).
- `visibility`: `visible` (aparece en los listados aunque no se pueda entrar) o `secret` (no aparece en
  listados ni contadores y responde 404).

Una restricción de la base de datos obliga a que **lo secreto sea privado**.

| | no puede entrar | puede entrar |
|---|---|---|
| privado + visible | se lista, 403 al entrar | normal |
| privado + secreto | no se lista, 404 | normal |

Un tema dentro de un foro al que no se puede entrar no se lista y da 404, aunque el tema sea público:
así no se puede averiguar qué hay dentro. Los temas secretos tampoco cuentan en el número de temas
del foro (`topicCount`) para quien no tiene acceso.

## Grupos y reglas

Tablas `groups`, `group_members` y `permission_rules`, con las mismas claves foráneas compuestas que el
resto: un grupo, un miembro o un ámbito de otra comunidad es imposible. Una regla pertenece a **un grupo
o a un usuario** y concede (`allowed = true`) o niega una clave de permiso en un ámbito: toda la
comunidad, una categoría, un foro (y sus subforos) o un tema. Fijar de nuevo la misma regla la sustituye.

Claves: `forum.read`, `forum.create_topic`, `forum.reply`, `forum.lock`, `forum.delete`, `forum.create`,
`category.create`, `category.delete`, `groups.manage`, `access.manage`. Las tres últimas de gestión
(`category.create`, `groups.manage`, `access.manage`) solo se conceden para toda la comunidad.

## Cómo se resuelve (`packages/database/src/access.ts`, lógica pura)

1. El **administrador** de la comunidad lo puede todo.
2. Para **entrar** hay que pasar *todos* los niveles de la cadena categoría → foros padre → foro → tema.
   Un nivel público deja pasar salvo que una regla lo niegue; uno privado solo si una regla lo permite.
   Negar la lectura en una categoría bloquea todo lo de dentro, aunque un foro concreto lo permita.
3. En cada nivel, las reglas se miran del ámbito más cercano al más lejano y **gana la primera que decide**.
4. En un mismo ámbito, la regla de un **usuario** gana a las de sus grupos; entre grupos, **negar gana a permitir**.
5. Sin ninguna regla, un miembro puede leer, crear temas y responder; el resto de permisos no.
6. El **autor** de un tema siempre puede leerlo.

Los permisos que no son de lectura (`can`) no miran el acceso: la API comprueba primero que se puede entrar
(`requireEntry`) y luego el permiso, de modo que un 403 nunca delata un secreto.

## API

Quién puede qué lo decide `ForumService` y `AccessService`; los controladores solo identifican a la
persona (`Viewer`: comunidad del host, usuario de la sesión, si es administrador).

- Foro: igual que antes, pero crear categorías pide `category.create`, foros `forum.create`, borrar
  `forum.delete`/`category.delete`, bloquear `forum.lock`. Renombrar o reordenar sigue siendo solo de
  administradores. Crear temas y responder piden `forum.create_topic` y `forum.reply`.
- `GET/POST /groups`, `PATCH/DELETE /groups/:id`, `GET /groups/:id/members`,
  `PUT/DELETE /groups/:id/members/:userId` → `groups.manage`.
- `GET/PUT /permission-rules`, `DELETE /permission-rules/:id` y
  `PATCH /categories|forums|topics/:id/access` → `access.manage`.

## Pendiente

- Cargar las reglas y los nodos en cada petición son tres consultas pequeñas; si el volumen lo pide, se
  cachea por comunidad. `listUnlistedTopicIds` recorre los temas privados: hoy es barato; con muchos
  temas privados habrá que pasarlo a SQL.
- Mover foros entre categorías, permisos por foro para `forum.delete` desde la interfaz y la pantalla de
  administración llegan con el paso 5.
