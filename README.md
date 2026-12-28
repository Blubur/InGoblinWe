# Goblins

Plataforma para crear y administrar muchos foros (comunidades) desde un solo sitio, pensada para foros de rol y con personalización avanzada. Uso privado y gratuito.

Cada comunidad vive en su propio subdominio (`<foro>.<dominio>`; en local, `<foro>.localhost:3000`) con sus miembros, foros, permisos, personajes y diseño, pero cada persona tiene **una sola cuenta** para todas.

**Estado:** en desarrollo activo, con casi todo lo grande ya hecho. El detalle de cada función está en [Documentación de funcionalidades.md](Documentación%20de%20funcionalidades.md).

## Qué tiene

- **Multi-comunidad y panel central**: crear, suspender y borrar comunidades; cuentas, registro de actividad, aviso global, crecimiento, modo mantenimiento y seguridad (verificación en dos pasos, lista negra de IPs y correos, avisos de inicios de sesión fallidos, restablecer contraseña y correo con Resend).
- **Foros**: categorías, foros y subforos; temas y mensajes con editor visual y HTML (TinyMCE + CodeMirror), scripts aislados, leídos y no leídos, suscripciones, menciones, avisos, borradores, prefijos, encuestas, historial de ediciones y moderación de temas (mover, dividir, unir).
- **Rol**: personajes con ficha y campos propios, publicar como personaje y dados que se tiran en el servidor (también dados propios).
- **Perfiles**: dirección corta (`/u23`, `/pj12`), campos de perfil y **secciones configurables** por comunidad, con orden y visibilidad (todos, moderación, la persona o grupos). Directorio de miembros.
- **Mensajes privados** de 2 a 20 personas.
- **Grupos y permisos**: grupos temporales y automáticos, reglas con herencia categoría → foro → subforo, y acceso público, privado o secreto.
- **Moderación**: reportes, sanciones, mensajes ocultos, filtro de palabras e historial.
- **Economía**: puntos, rangos, tienda, inventarios, ruleta del día y clasificación.
- **Personalización**: temas completos con vista previa y publicación; plantillas Liquid en español, CSS/SCSS, JavaScript (aislado o de confianza), páginas propias, iconos y diez librerías CSS preinstaladas.
- **Extensiones** y **biblioteca comunitaria** para compartir temas, plantillas, iconos y extensiones entre comunidades.
- **API REST** documentada con OpenAPI e **instalación independiente** con Docker.

## Documentación

| Documento | Para qué |
|---|---|
| [Documentación de funcionalidades.md](Documentación%20de%20funcionalidades.md) | Todo lo que hace la plataforma, la API y el modelo de datos |
| [Guía del administrador de un foro en Goblins.md](Guía%20del%20administrador%20de%20un%20foro%20en%20Goblins.md) | Para quien administra una comunidad |
| [Guía para crear componentes y JSON en Goblins.md](Guía%20para%20crear%20componentes%20y%20JSON%20en%20Goblins.md) | Plantillas, componentes y archivos de configuración |
| [docs/instalacion.md](docs/instalacion.md) | Instalar en un servidor propio con Docker |
| [docs/api.md](docs/api.md) | La API y su descripción OpenAPI (`apps/api/openapi.json`) |
| [docs/extensiones.md](docs/extensiones.md) · [docs/biblioteca.md](docs/biblioteca.md) | Crear extensiones y publicar en la biblioteca |
| [docs/correo-y-limites.md](docs/correo-y-limites.md) | Correo (Resend), verificación, límites y seguridad de acceso |
| [docs/architecture/](docs/architecture/) | Decisiones técnicas (ADR) |

## Stack

- Monorepo **pnpm**, Node 22.12 o superior, TypeScript.
- `apps/api`: **NestJS** (REST bajo `/api/v1`, puerto 4000).
- `apps/web`: **Next.js** (foro, Administración y panel central; puerto 3000).
- `packages/database`: **PostgreSQL** con SQL directo (`pg`, sin ORM) y migraciones SQL propias.
- `packages/core`: configuración validada con zod y utilidades.
- **Redis** para límites de intentos y caché. Pruebas con `node:test`.

## Poner en marcha

### En un servidor propio (Docker)

Un solo comando, que pregunta el dominio y la cuenta propietaria:

```bash
bash scripts/instalar.sh
```

Guía completa (DNS, HTTPS, actualizar, copias): [docs/instalacion.md](docs/instalacion.md).

### En servicios gratuitos

La versión central funciona con la web en **Vercel**, la API y Redis en **Railway** y PostgreSQL en **Neon**. Además de las variables de `.env.example`:

1. Genera un secreto: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Ponlo como `PROXY_SHARED_SECRET` en la API (Railway) y en la web (Vercel).
3. Pon en `PLATFORM_BASE_DOMAIN` de la API tu dominio, sin `https://` ni barra. Con un `*.vercel.app` funciona el panel central, pero no los subdominios de las comunidades: para eso hace falta un dominio propio con DNS comodín.
4. Aplica las migraciones contra Neon: `DATABASE_URL='<cadena de Neon>' pnpm db:migrate`.
5. Crea la cuenta propietaria: `pnpm owner:create`.

Para el correo (verificación, contraseña olvidada y avisos), configura Resend: [docs/correo-y-limites.md](docs/correo-y-limites.md).

## Desarrollo

### Requisitos

- Node.js 22.12 o superior
- pnpm
- Docker Desktop (con WSL2 en Windows) para PostgreSQL y Redis
- Git Bash o cualquier shell tipo bash

### Arranque desde cero

```bash
bash scripts/setup.sh   # dependencias, .env y paquetes compartidos
pnpm docker:up          # PostgreSQL y Redis (espera a que estén sanos)
pnpm db:migrate         # migraciones
pnpm owner:create       # cuenta propietaria de la plataforma
pnpm dev                # API (4000) y web (3000)
```

Comprueba que funciona:

| Qué | Dirección | Esperado |
|---|---|---|
| API viva | http://127.0.0.1:4000/api/v1/health | `{"status":"ok",...}` |
| API lista (PostgreSQL + Redis) | http://127.0.0.1:4000/api/v1/health/ready | `status: "ok"` con latencias (503 si cae algo) |
| Web | http://localhost:3000 | Estado de la plataforma, con los servicios en verde |

### Ver un foro en local

Cada comunidad vive en `<slug>.localhost:3000` (los navegadores resuelven `*.localhost` a tu máquina).

1. En `http://localhost:3000/login` entra con la cuenta propietaria y, en `/panel`, crea una comunidad (por ejemplo `pruebas`). Quedas como administrador.
2. Abre `http://pruebas.localhost:3000` y entra con **el mismo correo y contraseña** (la cuenta es global; las sesiones van por host).
3. Crea categorías y foros desde la portada; el resto se gestiona en **Administración** (`/admin`): grupos, permisos, perfil, prefijos, dados, puntos y tienda, extensiones, biblioteca, moderación y personalización.
4. Para verlo como otra persona, regístrate en `/register` desde una ventana privada.

### Comandos

| Comando | Qué hace |
|---|---|
| `pnpm dev` | Compila los paquetes y arranca API y web |
| `pnpm test` | Compila los paquetes y ejecuta todas las pruebas |
| `pnpm build` | Compila todo (paquetes, API y web) |
| `pnpm build:packages` | Recompila `core` y `database` (hazlo si cambias algo en `packages/`) |
| `pnpm docker:up` / `docker:down` | Levanta / detiene PostgreSQL y Redis |
| `pnpm db:migrate` | Aplica las migraciones pendientes |
| `pnpm db:clean-test` | Lista las bases temporales que hayan dejado pruebas interrumpidas (`--yes` las borra) |
| `pnpm owner:create` | Crea la cuenta propietaria (pregunta los datos o usa `OWNER_EMAIL`, `OWNER_NAME` y `OWNER_PASSWORD`) |
| `pnpm --filter @goblins/api openapi` | Regenera `apps/api/openapi.json` (hazlo al cambiar rutas o cuerpos de la API) |

Para borrar los datos locales y empezar de cero: `docker compose down -v`.

### Pruebas

`pnpm test` ejecuta las pruebas de todos los paquetes. Las que usan base de datos crean y borran una base temporal en el PostgreSQL local; si no hay ninguno arrancado se saltan, y **nunca se ejecutan contra una base remota** (si `DATABASE_URL` apunta a Neon, se saltan). Para ejecutarlas todas:

```bash
pnpm docker:up
DATABASE_URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2-) pnpm test
```

## Estructura

```text
goblins/
├── apps/
│   ├── api/        API NestJS (REST /api/v1) y openapi.json
│   └── web/        Next.js: foro, Administración y panel central
├── packages/
│   ├── core/       Configuración validada (zod) y utilidades
│   └── database/   Consultas SQL y migraciones (migrations/NNNN_*.sql)
├── deploy/         Instalación independiente: Dockerfile, docker-compose y Caddy
├── docs/           Guías y decisiones técnicas (architecture/)
├── scripts/        setup.sh, instalar.sh, actualizar.sh…
└── docker-compose.yml   PostgreSQL y Redis para desarrollo
```

## Cómo funciona por dentro

### Migraciones

Son archivos SQL en `packages/database/migrations/` con el formato `NNNN_descripcion.sql`. El ejecutor las aplica en orden, cada una en su transacción, y guarda un checksum en `schema_migrations`. **Una migración ya aplicada no se edita**: si su contenido cambia, el ejecutor aborta. Para cambiar el esquema, crea una nueva.

### Configuración

Todo se configura con variables de entorno, validadas al arrancar (`packages/core/src/env.ts`). Parte de `.env.example`: si falta algo o es inválido, la API se detiene con un mensaje que nombra la variable.

### La web hace de proxy de la API

El navegador no habla con la API directamente: la web reenvía todo `/api/v1/*` desde su servidor (`apps/web/app/api/v1/[...path]/route.ts`). Así hay un solo origen, no hace falta CORS y la cookie de sesión queda atada al host.

La API decide la comunidad por el host. Como detrás del proxy solo vería el de la web, esta le reenvía el original en `X-Goblins-Host` junto con `X-Goblins-Proxy-Secret`. **La API solo hace caso a ese host si el secreto coincide** (si no, 403; sin secreto configurado, lo ignora). La comunidad sale siempre del host, nunca del cuerpo de la petición. `PROXY_SHARED_SECRET` (32 caracteres o más) debe ser igual en la API y en la web.

## Solución de problemas

- **`pnpm` avisa de "Ignored build scripts"**: es una medida de seguridad de pnpm y aquí no afecta.
- **El puerto 5432 o 6379 ya está en uso**: cambia `POSTGRES_PORT` / `REDIS_PORT` en `.env` y ajusta `DATABASE_URL` / `REDIS_URL` al mismo puerto.
- **`docker` no se reconoce**: instala Docker Desktop y reabre la terminal.
- **Las pruebas de base de datos salen saltadas**: arranca `pnpm docker:up` y pasa la `DATABASE_URL` local (ver [Pruebas](#pruebas)).
- **Error de `require(esm)` al arrancar la API**: NestJS publica su núcleo como ESM y la API se ejecuta como CommonJS apoyándose en `require(esm)`, que exige Node 22.12+. Comprueba `node -v`.
- **Aviso de `sslmode=require` al migrar contra Neon**: es solo un aviso; para quitarlo, usa `sslmode=verify-full` en la cadena.
