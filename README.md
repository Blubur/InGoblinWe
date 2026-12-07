# Goblins

Plataforma para crear y administrar múltiples foros y comunidades con personalización avanzada. Uso privado e inicialmente gratuito.

**Estado:** en desarrollo activo. Hechos: foros, permisos, perfiles, paneles, personalización y plantillas, extensiones, biblioteca comunitaria, economía, moderación y la instalación independiente con Docker. Detalle en `Documentación de funcionalidades.md`.

## Instalar en un servidor propio

Con Docker, en un solo comando (pregunta el dominio y la cuenta propietaria):

```bash
bash scripts/instalar.sh
```

Guía completa (DNS, HTTPS, actualizar, configuración): [docs/instalacion.md](docs/instalacion.md). Lo de abajo es para **desarrollar**.

## Requisitos

- Node.js 22.12 o superior (probado el diseño con Node 24)
- pnpm
- Docker Desktop (con WSL2 en Windows) para PostgreSQL y Redis
- Git Bash o cualquier shell tipo bash

## Arranque desde cero

```bash
# 1. Instala dependencias, crea .env y compila los paquetes compartidos
bash scripts/setup.sh

# 2. Levanta PostgreSQL y Redis (espera a que estén sanos)
pnpm docker:up

# 3. Aplica las migraciones
pnpm db:migrate

# 4. Ejecuta las pruebas
pnpm test

# 5. Arranca API y web en modo desarrollo
pnpm dev
```

Comprueba que funciona:

| Qué | Dirección | Esperado |
|---|---|---|
| Liveness de la API | http://127.0.0.1:4000/api/v1/health | `{"status":"ok",...}` |
| Readiness (PostgreSQL + Redis) | http://127.0.0.1:4000/api/v1/health/ready | `status: "ok"` con latencias |
| Web | http://localhost:3000 | Cuatro servicios en verde |

Si paras Docker (`pnpm docker:down`), `/health/ready` debe devolver HTTP 503 señalando qué servicio cayó, y la web debe mostrarlo en rojo.

## Comandos

| Comando | Qué hace |
|---|---|
| `pnpm dev` | Compila los paquetes y arranca API (puerto 4000) y web (puerto 3000) |
| `pnpm test` | Compila los paquetes y ejecuta todas las pruebas |
| `pnpm build` | Compila todo (paquetes, API y web) |
| `pnpm build:packages` | Recompila `core` y `database`. Hazlo si cambias algo en `packages/` |
| `pnpm docker:up` / `docker:down` | Levanta / detiene PostgreSQL y Redis |
| `pnpm db:migrate` | Aplica las migraciones pendientes |
| `pnpm --filter @goblins/api openapi` | Regenera `apps/api/openapi.json` (descripción OpenAPI; ver `docs/api.md`) |
| `pnpm owner:create` | Crea la cuenta del propietario de la plataforma (pregunta email, nombre y contraseña; o usa `OWNER_EMAIL`, `OWNER_NAME` y `OWNER_PASSWORD`) |

Para borrar los datos locales y empezar de cero: `docker compose down -v`.

## Estructura

```text
goblins/
├── apps/
│   ├── api/        API NestJS (REST, prefijo /api/v1)
│   └── web/        Next.js (paneles; hoy solo la página de estado)
├── packages/
│   ├── core/       Configuración validada (zod) y utilidades
│   └── database/   Pool de PostgreSQL y migraciones SQL
├── docs/
│   └── architecture/   Decisiones técnicas
├── scripts/setup.sh
└── docker-compose.yml
```

Los demás paquetes del documento maestro (`template-engine`, `forum-engine`, etc.) se crearán cuando su fase lo requiera.

## Migraciones

Son archivos SQL en `packages/database/migrations/` con el formato `NNNN_descripcion.sql`. El ejecutor las aplica en orden, cada una en su transacción, y guarda un checksum en la tabla `schema_migrations`. **Una migración ya aplicada no se edita**: si su contenido cambia, el ejecutor aborta. Para cambiar el esquema, crea una nueva.

## Configuración

Todo se configura con variables de entorno, validadas al arrancar (`packages/core/src/env.ts`). Parte de `.env.example`. Si falta algo o es inválido, la API se detiene con un mensaje que nombra la variable.

## Panel central en la web

La web (Next.js) no habla con la API desde el navegador: reenvía todo `/api/v1/*` a la API desde su propio servidor (`apps/web/app/api/v1/[...path]/route.ts`). Así el navegador solo usa un origen, no hace falta CORS y la cookie de sesión queda atada al host de la web.

Como la API decide la comunidad por el host, y detrás del proxy solo ve el host de la web, la web le reenvía el host original en la cabecera `X-Goblins-Host` junto con el secreto `X-Goblins-Proxy-Secret`. **La API solo hace caso a ese host si el secreto coincide**; si llega un host reenviado con un secreto incorrecto, responde 403, y si no hay secreto configurado, lo ignora.

- `PROXY_SHARED_SECRET` (mínimo 32 caracteres) debe tener el mismo valor en la API y en la web. En local viene en `.env.example`; si tu `.env` es anterior, añade la línea. La web lo lee del `.env` de la raíz junto con `API_URL`, y solo esas dos variables.
- Páginas: `/login` (cuenta del propietario) y `/panel` (crear, listar, suspender y reactivar comunidades).
- Para entrar necesitas la cuenta del propietario: `pnpm owner:create`.

En producción, para que el panel central funcione:

1. Genera un secreto: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Ponlo como `PROXY_SHARED_SECRET` en la API (Railway) y en la web (Vercel).
3. Pon en `PLATFORM_BASE_DOMAIN` de la API el host público de la web, sin `https://` ni barra (por ejemplo, el de Vercel). Con un `*.vercel.app` el panel central funciona, pero los subdominios de las comunidades no: para eso hace falta un dominio propio con DNS comodín.

## API de comunidades (panel central)

Solo funciona desde el host de la plataforma (no desde el de una comunidad) y con la sesión del propietario. Cada petición que modifica datos necesita la cabecera `X-CSRF-Token` que devuelve el login.

| Método y ruta | Qué hace |
|---|---|
| `POST /api/v1/communities` | Crea una comunidad. Cuerpo: `{ "slug", "name", "adminEmail"? }`. Su host será `<slug>.<PLATFORM_BASE_DOMAIN>`. Si no se indica `adminEmail`, el administrador es la cuenta del propietario. |
| `GET /api/v1/communities` | Lista las comunidades con su host principal y número de miembros. |
| `PATCH /api/v1/communities/:id/status` | Suspende o reactiva: `{ "status": "active" \| "suspended" }`. |

Errores habituales: 401 sin sesión, 403 si no es el propietario o se llama desde una comunidad, 400 por datos no válidos (slug reservado, email de administrador sin cuenta activa), 409 si el identificador ya existe.

## Solución de problemas

- **`pnpm` avisa de "Ignored build scripts"**: es una medida de seguridad de pnpm y aquí no afecta al funcionamiento.
- **El puerto 5432 o 6379 ya está en uso**: cambia `POSTGRES_PORT` / `REDIS_PORT` en `.env` y ajusta `DATABASE_URL` / `REDIS_URL` al mismo puerto.
- **`docker` no se reconoce**: instala Docker Desktop y reabre la terminal.
- **Error de `require(esm)` al arrancar la API**: NestJS 12 publica su núcleo como ESM y esta API se ejecuta como CommonJS apoyándose en `require(esm)`, que exige Node 22.12+ (o 20.19+). Comprueba `node -v`.
- **`nest` se queja de la versión de Node**: la CLI de Nest 12 pide Node 22.22.3+ o 24.15+ para `new`, `generate` y `upgrade`. Aquí solo se usan `build` y `start`, pero si ves ese aviso, actualiza Node.

## Criterios de cierre de la Fase 1

La fase está terminada cuando, en una máquina limpia, se cumple todo esto:

- [ ] `bash scripts/setup.sh` termina sin errores
- [ ] `pnpm docker:up` deja PostgreSQL y Redis en estado *healthy*
- [ ] `pnpm db:migrate` aplica `0001_communities.sql`, y una segunda ejecución la omite
- [ ] `pnpm test` pasa completo
- [ ] `pnpm dev` arranca API y web
- [ ] `/api/v1/health/ready` devuelve 200 con Docker arriba y 503 con Docker parado
- [ ] La web muestra el estado real de los cuatro servicios
- [ ] Se hace el primer commit con `pnpm-lock.yaml` incluido

## Siguiente fase

Fase 2: identidad, comunidades y aislamiento multi-comunidad (resolución de subdominios `*.localhost`, sesiones con cookies por host, `community_id` en todo).

## Ver un foro en local

En desarrollo cada comunidad vive en `<slug>.localhost:3000` (los navegadores resuelven `*.localhost` a tu máquina; no hace falta tocar nada). `PLATFORM_BASE_DOMAIN=localhost` ya viene en `.env.example`.

1. `pnpm dev`, y en `http://localhost:3000/login` entra con la cuenta del propietario (`pnpm owner:create` si aún no existe).
2. En `/panel` crea una comunidad, por ejemplo con identificador `pruebas`. El propietario queda como administrador.
3. Abre `http://pruebas.localhost:3000` y entra con **el mismo email y contraseña** (la cuenta es global; las sesiones son por host).
4. Como administrador, en la portada crea una categoría y un foro. Entra en el foro, crea un tema y responde.
5. Para ver cómo lo ve otra persona: en una ventana privada abre `http://pruebas.localhost:3000/register`, crea otra cuenta y participa.

La misma dirección `/` es el estado de la plataforma en `localhost:3000` y la portada del foro en el host de una comunidad: la web le pregunta a la API (`GET /api/v1/tenant`). Páginas del foro: `/` (categorías y foros), `/forums/:id` (temas y nuevo tema) y `/topics/:id` (mensajes y responder). Perfil (`/users/:id`) y cuenta (`/account`). Los administradores gestionan grupos en `/admin/groups` y reglas de permiso en `/admin/permissions`, y fijan el acceso (público, privado, secreto) de categorías, foros y temas desde su propia página. Pendiente: editar y borrar mensajes.

