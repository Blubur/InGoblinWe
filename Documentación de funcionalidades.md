# Goblins (InGoblinWe) · Documentación

*Repositorio: github.com/Blubur/InGoblinWe · Documentación generada a partir del código, el README y los ADR a fecha de 1 de diciembre de 2026.*

## 1. Qué es

Goblins es una **plataforma para crear y administrar múltiples foros y comunidades** con personalización avanzada. Es de uso privado (el propietario y amigos de confianza) y de momento gratuita. Cada comunidad vive en su propio subdominio (`<slug>.<dominio-base>`; en local, `<slug>.localhost:3000`) y tiene sus propios miembros, foros, permisos, personajes y diseño, pero comparte con las demás **una única cuenta global por persona**.

Pensada para foros de rol: incluye personajes, fichas con campos propios, prefijos de tema, encuestas y plantillas de diseño editables por los administradores.

## 2. Estado del proyecto

El README sigue diciendo «Fase 2 en curso», pero el código está bastante más avanzado. Por las migraciones (0001–0022), los controladores y las páginas web, el estado real es:

| Área | Estado |
| --- | --- |
| Infraestructura (Fase 1): monorepo, Docker, migraciones, health checks | Hecho |
| Identidad, comunidades y aislamiento por host (Fase 2) | Hecho |
| Motor de foros, permisos, perfil y cuenta (Fase 3) | Hecho; falta alguna pieza menor (ver §10) |
| Mensajes enriquecidos, leídos, avisos, prefijos, encuestas, snippets (Fases 4–7) | Implementado |
| Personajes y campos de perfil personalizados | Implementado |
| Mensajes privados (Fase 8) | Implementado |
| Personalización: CSS/JS, zonas, páginas, variables, plantillas Liquid (Fases 5–6) | Implementado |
| Búsqueda, moderación avanzada, recuperación de contraseña, verificación de email | Pendiente |

## 3. Arquitectura y stack

- **Monorepo pnpm** (sin Turborepo por ahora), Node 22.12+.
- `apps/api`: API **NestJS 12** (CommonJS), REST bajo `/api/v1`, puerto 4000.
- `apps/web`: **Next.js**, puerto 3000. Pinta los paneles y el foro.
- `packages/core`: configuración validada con zod, utilidades de host y errores.
- `packages/database`: pool de PostgreSQL, ejecutor de migraciones SQL propio y todas las consultas (SQL directo con `pg`, sin ORM).
- **PostgreSQL 17** y **Redis 7** en Docker, publicados solo en `127.0.0.1`.
- Pruebas con el ejecutor integrado `node:test`.
- Despliegue previsto: API en Railway y web en Vercel.

### Cómo se decide la comunidad

La web no habla con la API desde el navegador: reenvía todo `/api/v1/*` desde su servidor (`apps/web/app/api/v1/[...path]/route.ts`). Así hay un solo origen, no hace falta CORS y la cookie de sesión queda atada al host. Como la API solo vería el host de la web, esta le reenvía el host original en `X-Goblins-Host` junto con `X-Goblins-Proxy-Secret`. **La API solo hace caso a ese host si el secreto coincide** (si no, 403; sin secreto configurado, lo ignora). La comunidad sale siempre del host (`req.tenant`), nunca del cuerpo de la petición.

## 4. Funcionalidades

### 4.1 Multi-comunidad y panel central

El **panel central** (`/panel` en el host de la plataforma) lo usa el propietario:

- Crear comunidades con un identificador (*slug*), un nombre y, opcionalmente, el email del administrador. Si no se indica, el administrador es el propio propietario.
- Listar comunidades con su host principal y número de miembros.
- Suspender y reactivar comunidades.
- Gestionar cuentas y activar o retirar el permiso de **crear comunidades** a otras personas (retirarlo no afecta a las que ya administran).
- Cambiar el **correo** de una cuenta (a la dirección antigua le llega un aviso y el nuevo queda sin confirmar).
- **Seguridad**: inicios de sesión fallidos (por IP y por correo) y **lista negra** de IPs, rangos, correos y dominios que no pueden registrarse ni entrar (las cuentas propietarias siempre entran). Detalle en `docs/correo-y-limites.md`.
- **Copias de seguridad**: el propietario descarga desde el Escritorio del panel central una copia de toda la plataforma (`GET /platform/backup`, `.jsonl.gz`, queda en el registro). También `pnpm db:backup` desde un ordenador y `pnpm db:restore <archivo>` para restaurar en una base vacía. Guía: `docs/copias-de-seguridad.md`.

Las comunidades suspendidas no aparecen en los perfiles. Las comunidades no tienen visibilidad propia: el acceso fino vive dentro de cada una.

### 4.2 Cuentas y autenticación

- **Una cuenta global** por persona, con un único perfil. Se registra en una comunidad (o en el panel) y entra con la misma cuenta en las demás; la pertenencia a cada comunidad es una membresía con su rol.
- Registro, inicio y cierre de sesión, y `GET /auth/me`.
- Contraseñas con **Argon2id**, de 10 a 128 caracteres.
- **Sesiones por host**: cookie sin atributo `Domain`, así que cada comunidad tiene su propia sesión. En base de datos solo se guarda el **hash** del token. Las sesiones con `community_id` nulo son del panel central.
- **Protección CSRF**: el login devuelve un token que debe enviarse en la cabecera `X-CSRF-Token` en toda petición que modifique datos.
- **No hay invitados**: todo exige sesión y ser miembro. «Público» significa «todos los miembros de la comunidad», nunca «cualquiera». Ni el propietario ni las cuentas del panel entran en una comunidad de la que no son miembros.

### 4.3 Estructura del foro

- **Categorías → foros → subforos** (profundidad sin límite en la base de datos; un disparador impide ciclos).
- Crear, renombrar, reordenar y borrar categorías y foros. Se reordenan (arrastrando o escribiendo el número) y se borran en Administración › Escritorio › Estructura; lo nuevo se crea al final de su lista; borrar algo que tiene contenido falla a propósito (409).
- Bloquear un foro (nadie puede crear temas ni responder).
- Portada con cifras (categorías, foros, temas), lista de foros y subforos.

- **Iconos** en categorías, foros y grupos: un icono de Lucide (por su nombre en español, como «dados» o «corona») o uno propio subido a `icons/` en Personalización. Se eligen al crear (portada) o al editar (Administración › Escritorio › Estructura › Editar; Administración › Grupos) y se ven en la portada, en el foro, en el Escritorio, en Grupos y en Permisos. En las plantillas: `{{ categoria.icono | icono }}`, `{{ foro.icono | icono }}` (vacío si no tiene). Migración 0047.

### 4.4 Temas y mensajes

- **Crear temas y responder.** Un tema tiene siempre un primer mensaje; `reply_count` no lo cuenta. Título de hasta 200 caracteres.
- **Mensajes en HTML limpiado en el servidor** (lista blanca de etiquetas, atributos y propiedades `style`), hasta 100.000 caracteres. Se admiten tablas, listas, citas, imágenes y enlaces solo por https. Cada mensaje se muestra dentro de `.post-html` (aislado con `contain: paint`), de modo que no puede salirse ni tapar la página.
- **Scripts y hojas de estilo externas** por enlace `https`: los scripts solo para quien tenga el permiso `post.scripts`; un mensaje con scripts o CSS externos se muestra en un **iframe aislado** (`sandbox="allow-scripts"`, sin el origen de la página). El código escrito dentro de `<script>` se descarta siempre.
- **Editar mensajes**: su autor (con el tema abierto) o el administrador. Cada edición guarda la versión anterior y hay **historial de ediciones** consultable.
- **Borrar mensajes**: deja un hueco «Mensaje borrado» para no romper el hilo. Si es el primero del tema, se borra el tema entero; el botón **Borrar tema**, arriba en la página del tema, hace lo mismo desde cualquier página (moderadores del foro, o el autor si nadie ha respondido y sigue abierto). Si una cuenta desaparece, sus mensajes se conservan con autor nulo («usuario eliminado»).
- **Citas y menciones** con `@nombre`.
- **Prefijos de tema** definidos por cada comunidad, con color (por ejemplo \[Abierta\], \[Trama\]). Un tema lleva uno o ninguno. Se administran en `/admin/prefijos`.
- **Encuestas**: una por tema, en el primer mensaje, con voto único o múltiple (un voto por persona y opción).
- **Biblioteca personal de códigos** (*snippets*): fragmentos de HTML guardados en la cuenta (globales) que se insertan en los mensajes; la API los limpia como cualquier otro HTML.
- **Moderación de temas**: fijar, bloquear, **mover** a otro foro, **dividir** un tema y **fusionar** temas.
- **Navegación**: paginación y salto a la posición de un mensaje concreto (`/posts/:id/position`).

### 4.4b Búsqueda

- Página `/buscar` (enlace «Buscar» en la navegación) y `GET /search`. Busca en **mensajes** (cada mensaje que coincide), en **temas** (uno por tema: coincide el título o alguno de sus mensajes) o **solo en los títulos**.
- Filtros: un foro (con todos sus subforos), autor (nombre de la cuenta o del personaje con el que escribió) y orden (más relevantes o más recientes). Paginación de 20 en 20. La dirección guarda la búsqueda (`/buscar?q=dragones&tipo=temas`).
- Búsqueda de texto de PostgreSQL en español: «dragones» encuentra «dragón» y da igual escribir con o sin tildes. Admite `"frase exacta"`, `-excluir` y `una OR otra`. Las palabras muy comunes («el», «de») no se buscan.
- Solo encuentra lo que quien busca puede leer: nada de foros sin acceso, temas privados o secretos que no le tocan, ni mensajes borrados u ocultos por moderación.
- Resultados con el extracto del mensaje y las coincidencias resaltadas. Plantilla `templates/busqueda.html` (variables `resultados`, `total`, `busqueda`…; componentes `formulario` y `paginacion`).
- Límite: 30 búsquedas por minuto y persona. Índices GIN en la migración 0046.

### 4.5 Leídos, suscripciones y avisos

- **Leído/no leído** por tema (hasta qué mensaje ha leído cada persona) y «marcar todo como leído».
- **Suscripciones**: se sigue un tema automáticamente al escribir en él y se puede dejar de seguir.
- **Avisos** (campana): respuesta en un tema que sigues, mención o cita. Hay un aviso por persona y mensaje (una mención pesa más que una respuesta). Contador de no leídos y página `/avisos`.

### 4.6 Personajes y fichas de rol

- Cada miembro crea **sus personajes en cada comunidad**: nombre, avatar por enlace, firma y descripción. Al escribir elige con cuál lo hace; el mensaje muestra el personaje y, más pequeño, la cuenta que lo lleva.
- Dos personajes no pueden llamarse igual en la misma comunidad (evita suplantaciones).
- Si la persona deja la comunidad, sus personajes desaparecen y sus mensajes quedan sin personaje.
- **Campos de perfil personalizados**, creados por el administrador (`/admin/campos`) para la **cuenta** o para los **personajes** (fichas de rol). Tipos: texto corto, texto largo (con BBCode), selección, número, enlace https y enlace con icono (Lucide). Se muestran en el miniperfil de los mensajes y en el perfil o ficha completos.
- **Perfiles configurables** (`/admin/campos`, pestaña Secciones; migración 0045): el administrador decide qué secciones tiene el perfil de los miembros de su comunidad, en qué orden y quién ve cada una. Tipos: biografía, firma, campos (varias, para agrupar los campos de la cuenta), actividad, puntos e inventario, comunidades, últimos temas y mensajes, personajes y texto libre (varias; cada miembro la escribe desde su perfil con el editor de mensajes, sin scripts). Visibilidad: todos los miembros, solo moderación, solo la persona o grupos concretos; la persona dueña y la administración ven siempre todo. Lo que alguien no puede ver no le llega: tampoco los campos de esa sección en el miniperfil, en `GET /users/:id/fields` ni en Miembros. Un campo sin sección va a la primera sección de campos; si no hay ninguna, se ve como antes. La cabecera del perfil (avatar, nombre, rango, mensaje privado y reportar) no es configurable. La plantilla `perfil.html` recorre `perfil.secciones` (`{{ seccion.contenido }}`); las comunidades que la personalizaron antes tienen que añadir el bucle o volver a la original.
- **Ruleta del día** (`/admin/economia`, pestaña Ruleta; migración 0048): un giro por persona cada 24 horas (desde su último giro) y el artículo va directo a su inventario, en la misma transacción. El azar y el límite están en el servidor. Hasta 60 casillas con un artículo apilable y una clase, de muy buena a muy mala; todas con la misma probabilidad. Necesita la economía activa y `economy.manage` para prepararla. Los últimos giros los ven todos los miembros; las entregas quedan en el registro con la nota «Ruleta del día».

### 4.7 Cuenta y perfil

**Mi cuenta (`/account`)**, válida en el panel y en cualquier comunidad:

- Nombre público (≤ 64), biografía (≤ 1.000) y firma (≤ 300), globales.
- Avatar por enlace (la imagen se aloja fuera; el servidor nunca la descarga).
- Cambio de contraseña: exige la actual y **cierra todas las demás sesiones**.
- Cambio de email: exige la contraseña; el mensaje de error no distingue por qué falla.
- Gestión de la biblioteca de códigos.

**Perfil público (`/users/:id`, `/posts`, `/topics`)**, solo entre miembros de la comunidad (si no, 404, para no revelar la cuenta). Muestra rol, fecha de ingreso, número de temas y mensajes, y las comunidades creadas y de las que es miembro. El email nunca aparece. **Los contadores y listas respetan el acceso de quien mira**: no revelan temas privados o secretos.

### 4.8 Mensajes privados

- Conversaciones de **2 a 20 miembros** de una comunidad, siempre con la cuenta (sin personajes).
- Quien empieza puede añadir participantes.
- Mismo HTML limpiado que el foro, **sin scripts**.
- Marca de leído por conversación, contador de no leídos y avisos en la campana (un aviso por conversación, que se actualiza en vez de acumularse).
- Páginas `/mensajes`, `/mensajes/nueva` y `/mensajes/:id`.
- Si una persona deja la comunidad, sale de sus conversaciones.

### 4.9 Grupos, permisos y acceso

**Acceso y visibilidad** de categorías, foros y temas:

|  | No puede entrar | Puede entrar |
| --- | --- | --- |
| Privado + visible | Se lista, 403 al entrar | Normal |
| Privado + secreto | No se lista, 404 | Normal |

Lo secreto es siempre privado (restricción de base de datos). Un tema dentro de un foro al que no se puede entrar no se lista y da 404, y los secretos no cuentan en los contadores.

**Grupos y reglas**: un grupo agrupa miembros. Una regla pertenece a un grupo o a un usuario, y concede o niega un permiso en un ámbito (comunidad, categoría, foro con sus subforos, o tema).

| Permiso | Para qué |
| --- | --- |
| `forum.read` | Entrar y leer |
| `forum.create_topic` | Crear temas |
| `forum.reply` | Responder |
| `forum.lock` | Bloquear foros |
| `forum.delete` | Borrar foros |
| `forum.create` | Crear foros |
| `category.create` | Crear categorías (solo toda la comunidad) |
| `category.delete` | Borrar categorías |
| `groups.manage` | Gestionar grupos (solo toda la comunidad) |
| `access.manage` | Gestionar reglas y accesos (solo toda la comunidad) |
| `post.scripts` | Incluir scripts por enlace en mensajes |

**Cómo se resuelve:**

1. El administrador de la comunidad lo puede todo.
2. Para entrar hay que pasar todos los niveles: categoría → foros padre → foro → tema. Negar la lectura en un nivel bloquea todo lo de dentro.
3. En cada nivel gana la regla del ámbito más cercano que decide.
4. En un mismo ámbito, la regla de un usuario gana a las de sus grupos; entre grupos, negar gana a permitir.
5. Sin reglas, un miembro puede leer, crear temas y responder; el resto no.
6. El autor de un tema siempre puede leerlo.

La API comprueba primero que se puede entrar y luego el permiso, de modo que un 403 nunca delata un secreto. Se administra desde `/admin/groups` y `/admin/permissions`, y el acceso de categorías, foros y temas se fija desde su propia página.

### 4.10 Personalización de cada comunidad

Los administradores abren `/admin/personalizacion`. La primera vez se crea una estructura de ejemplo:

| Carpeta | Contenido |
| --- | --- |
| `styles/` | `main.scss`, `variables.scss`, `custom.css` |
| `scripts/` | `custom.js` |
| `config/` | `theme.json` (librería CSS) y `variables.json` (variables propias) |
| `templates/` | `header.html`, `footer.html`, `home.html`, `sidebar.html` y las plantillas de página |
| `pages/` | Páginas propias en HTML o Markdown, que se abren en `/p/<nombre>` |

Formatos permitidos: HTML, CSS, SCSS, JS, JSON, Markdown y SVG.

- **Editor** con duplicar, borrar y «volver a la original».
- **Historial de versiones** de cada archivo, con comparación (diff) y restauración.
- **Publicar**: la API compila SCSS a CSS, valida el JavaScript y aplica la librería CSS elegida; el resultado se guarda como una publicación. Solo hay una activa a la vez, se conservan las **últimas 20** y se puede volver a una anterior o despublicar. Límites: 2.000.000 de caracteres de CSS y 1.000.000 de JS.
- **Vista previa** antes de publicar.
- **Librerías CSS** a elegir en `theme.json`: ninguna, tailwind, bootstrap, bulma, foundation, uikit, pure, milligram, skeleton, pico y spectre.
- **Zonas**: cabecera, pie, portada y barra lateral.
- **Plantillas de página** (`portada`, `foro`, `tema`, `mensaje`) que reproducen el aspecto original; se pueden editar y recuperar.
- **Plantillas en Liquid con etiquetas en español**: `{{ comunidad.nombre }}`, `{% si %}…{% sino %}…{% finsi %}`, `{% para x en lista limite:5 %}…{% finpara %}`, `{% asignar %}`, `{% capturar %}`, `{% comentario %}`; también valen las inglesas. Incluyen componentes interactivos (`{{ componentes.x }}`) que se pueden mover o quitar. Un panel «Variables» del editor lista lo disponible en cada página.
- **Variables propias** de la comunidad, que se usan como `{{ nombre }}`.
- **Exportar e importar** toda la personalización.
- El CSS y el JS se aplican a las páginas del foro, **nunca a Administración**.

### 4.11 Seguridad (resumen)

- Aislamiento entre comunidades con **dos barreras**: claves foráneas compuestas `(community_id, id)` en la base de datos, y `communityId` obligatorio en cada consulta. RLS de PostgreSQL aplazado.
- Consultas parametrizadas, Argon2id, cookies host-only, hash de tokens.
- Un id de otra comunidad da 404, igual que uno inexistente.
- HTML siempre limpiado en el servidor al guardar; código de usuario aislado en iframes.
- Los permisos se comprueban antes que los datos (un miembro que envía basura a una ruta de administrador recibe 403, no 400).
- Plantillas sin acceso al servidor.

## 5. Referencia de la API

Prefijo `/api/v1`. Todo lo que modifica datos exige `X-CSRF-Token`. Códigos habituales: 400 datos no válidos, 401 sin sesión, 403 sin permiso, 404 no existe o no visible, 409 conflicto.

| Área | Rutas |
| --- | --- |
| Salud | `GET /health`, `GET /health/ready` (PostgreSQL y Redis; 503 si falla alguno) |
| Comunidad actual | `GET /tenant` |
| Autenticación | `POST /auth/register`, `/auth/login`, `/auth/logout`; `GET /auth/me` |
| Comunidades (panel) | `POST /communities`, `GET /communities`, `GET /communities/mine`, `PATCH /communities/:id/status` |
| Cuentas (panel) | `GET /platform/users`, `PATCH /platform/users/:id` |
| Cuenta | `GET /account`, `PATCH /account/profile`, `PUT /account/password`, `PUT /account/email` |
| Snippets | `GET/POST /account/snippets`, `PATCH/DELETE /account/snippets/:id` |
| Perfiles | `GET /users/:id`, `/users/:id/topics`, `/users/:id/posts`, `/users/:id/fields` |
| Estructura | `GET/POST /categories`, `PATCH/DELETE /categories/:id`; `GET/POST /forums`, `PATCH/DELETE /forums/:id` |
| Temas | `GET/POST /forums/:id/topics`, `GET/PATCH /topics/:id`, `POST /topics/:id/move`, `/split`, `/merge`, `/read`, `PUT /topics/:id/subscription`, `POST /read-all` |
| Mensajes | `GET/POST /topics/:id/posts`, `PATCH/DELETE /posts/:id`, `GET /posts/:id/position`, `/posts/:id/revisions` |
| Encuestas | `GET /topics/:id/poll`, `POST /topics/:id/poll/vote` |
| Prefijos | `GET/POST /prefixes`, `PATCH/DELETE /prefixes/:id` |
| Personajes | `GET/POST /characters`, `GET/PATCH/DELETE /characters/:id`, `GET/PUT /characters/:id/fields` |
| Campos de perfil | `GET/POST /profile-fields`, `PATCH/DELETE /profile-fields/:id`, `PUT /profile-fields/mine` |
| Secciones del perfil | `GET/POST /profile-sections`, `PATCH/DELETE /profile-sections/:id`, `PUT /profile-sections/order`, `PUT /profile-sections/:id/mine` (mi texto libre) |
| Búsqueda | `GET /search?q=&tipo=mensajes\|temas\|titulos&orden=relevancia\|recientes&foro=&autor=&limit=&offset=` |
| Menciones | `GET /mention-names` |
| Avisos | `GET /notifications`, `/notifications/unread-count`, `POST /notifications/:id/read`, `/notifications/read-all` |
| Mensajes privados | `GET/POST /conversations`, `GET /conversations/unread-count`, `/recipients`, `/:id`, `/:id/messages`; `POST /:id/messages`, `/:id/participants`, `/:id/read` |
| Miembros y grupos | `GET /members`; `GET/POST /groups`, `PATCH/DELETE /groups/:id`, `GET /groups/:id/members`, `PUT/DELETE /groups/:id/members/:userId` |
| Permisos | `GET/PUT /permission-rules`, `DELETE /permission-rules/:id`, `PATCH /categories\|forums\|topics/:id/access` |
| Personalización | `/customization/files` (y `/:id`, `/duplicate`, `/original`, `/versions`), `/export`, `/import`, `/preview`, `/publish`, `/unpublish`, `/publications`, `/published`, `/page`, `/context` |

## 6. Páginas de la web

| Ruta | Qué muestra |
| --- | --- |
| `/` | Estado de la plataforma en el host central; portada del foro en una comunidad |
| `/login`, `/register` | Acceso y alta |
| `/panel` | Panel central del propietario |
| `/forums/:id`, `/topics/:id` | Temas de un foro; mensajes de un tema |
| `/users/:id` (+ `/topics`, `/posts`), `/account` | Perfil y cuenta |
| `/personajes`, `/personajes/:id` | Personajes y fichas |
| `/mensajes`, `/mensajes/nueva`, `/mensajes/:id` | Mensajes privados |
| `/avisos` | Avisos |
| `/buscar` | Búsqueda en temas y mensajes |
| `/p/<nombre>` | Páginas propias de la comunidad |
| `/admin` (+ `/groups`, `/permissions`, `/prefijos`, `/campos`, `/personalizacion`) | Administración de la comunidad |

## 7. Modelo de datos

Son 22 migraciones SQL en `packages/database/migrations/`:

| Migración | Contenido |
| --- | --- |
| 0001–0005 | Comunidades, usuarios, membresías, sesiones, permiso de crear comunidades |
| 0006–0007 | Categorías, foros, subforos, temas y mensajes |
| 0008 | Grupos, miembros y reglas de permiso |
| 0009, 0011 | Perfil global y avatar por enlace |
| 0010, 0012, 0013 | Borrado de mensajes, mensajes en HTML, leídos e historial de ediciones |
| 0014, 0015 | Suscripciones y avisos; prefijos, snippets y encuestas |
| 0016, 0017 | Personajes y campos de perfil |
| 0018 | Mensajes privados |
| 0019–0022 | Personalización: archivos, publicaciones, zonas y páginas, variables |

El ejecutor aplica las migraciones en orden, cada una en su transacción, y guarda un *checksum* en `schema_migrations`. **Una migración ya aplicada no se edita**: si cambia, el ejecutor aborta. Para cambiar el esquema se crea una nueva.

## 8. Puesta en marcha

Requisitos: Node 22.12+, pnpm, Docker Desktop (con WSL2 en Windows) y un shell tipo bash.

```bash
bash scripts/setup.sh   # instala dependencias, crea .env y compila los paquetes
pnpm docker:up          # PostgreSQL y Redis
pnpm db:migrate         # migraciones
pnpm owner:create       # cuenta del propietario
pnpm test
pnpm dev                # API (4000) y web (3000)
```

| Comando | Qué hace |
| --- | --- |
| `pnpm dev` | Compila los paquetes y arranca API y web |
| `pnpm test` | Compila y ejecuta todas las pruebas |
| `pnpm build` / `build:packages` | Compila todo / solo `core` y `database` |
| `pnpm docker:up` / `docker:down` | Levanta o detiene PostgreSQL y Redis |
| `pnpm db:migrate` | Aplica migraciones pendientes |
| `pnpm db:clean-test` | Limpia las bases de datos de prueba |
| `pnpm owner:create` | Crea la cuenta del propietario (o usa `OWNER_EMAIL`, `OWNER_NAME`, `OWNER_PASSWORD`) |

**Probar un foro en local:** entra en `http://localhost:3000/login` con el propietario, crea en `/panel` una comunidad (por ejemplo `pruebas`) y abre `http://pruebas.localhost:3000` con el mismo email y contraseña.

## 9. Configuración

Todo es por variables de entorno, validadas al arrancar con zod (`packages/core/src/env.ts`); si falta algo, la API se detiene nombrando la variable. Parte de `.env.example`.

| Variable | Para qué |
| --- | --- |
| `API_HOST`, `API_PORT` | Dirección de la API (por defecto `127.0.0.1:4000`) |
| `POSTGRES_*`, `DATABASE_URL` | PostgreSQL |
| `REDIS_PORT`, `REDIS_URL` | Redis |
| `PLATFORM_BASE_DOMAIN` | Dominio base (`localhost` en local). En producción, sin `https://` ni barra |
| `SESSION_TTL_HOURS` | Duración de la sesión (168 h = 7 días) |
| `PROXY_SHARED_SECRET` | Secreto de 32+ caracteres, igual en API y web |

**Producción:** genera el secreto con `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, ponlo en la API (Railway) y la web (Vercel) y define `PLATFORM_BASE_DOMAIN`. Con un `*.vercel.app` el panel central funciona, pero los subdominios de las comunidades no: hace falta dominio propio con DNS comodín.

## 10. Pendiente y limitaciones conocidas

- Verificación de email y envío de correos.
- Recuperación de contraseña.
- Límites estrictos de intentos (login, cambio de contraseña y email).
- Mover un foro con subforos a otra categoría (bloqueado por diseño hasta que exista una operación explícita).
- Rendimiento: `listUnlistedTopicIds` y `listBlockedTopicIds` recorren los temas privados; habrá que pasarlos a SQL o cachearlos por comunidad si crece el volumen.
- Aplazado por ser uso privado: dominio aparte y sandbox estricto para el JavaScript de usuario, RLS de PostgreSQL, análisis de recursos de la biblioteca y límites de uso.

## 11. Decisiones de arquitectura (ADR)

| ADR | Tema |
| --- | --- |
| 0001 | Monorepo pnpm, migraciones SQL propias sin ORM, NestJS como CommonJS, TypeScript 6, `node:test`, cookies por host, servicios solo en `127.0.0.1`, imágenes `postgres:17` y `redis:7` |
| 0002 | Modelo de datos del foro, claves foráneas compuestas, borrado y límites de contenido |
| 0003 | Grupos, permisos, acceso y visibilidad; no hay invitados |
| 0004 | Cuenta global, perfil público y contadores que respetan el acceso |

Los ADR están en `docs/architecture/`.
