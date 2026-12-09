# Instalación independiente con Docker

Goblins puede funcionar entero en un servidor propio (un VPS, un ordenador de casa…) con Docker. Es
la misma aplicación que la versión central (Vercel + Railway + Neon): mismo código, mismas
migraciones; solo cambia dónde corre.

## Qué hace falta

- Un servidor con Linux (o Windows/macOS con Docker Desktop, para probar) y **Docker con Compose v2**.
  Con 2 GB de RAM va bien; la primera construcción de las imágenes es lo que más pide.
- **Git**, para bajar el repositorio y actualizar.
- Para publicarlo en internet: un **dominio** y los puertos **80 y 443** abiertos hacia el servidor.

## Instalar

```bash
git clone https://github.com/Blubur/InGoblinWe.git goblins
cd goblins
bash scripts/instalar.sh
```

El instalador:

1. Comprueba que Docker responde.
2. Pregunta el dominio (o `localhost` para probar) y, si es real, un correo para Let's Encrypt.
3. Crea `deploy/.env` con contraseñas y secretos aleatorios. **Guárdalo**: tiene la contraseña de la
   base de datos. No se sube a git.
4. Construye las imágenes y arranca los servicios. La API aplica las migraciones al arrancar.
5. Crea la cuenta propietaria de la plataforma (email, nombre y contraseña).

Al terminar, la plataforma está en `https://<dominio>` y cada foro en `https://<foro>.<dominio>`.

### DNS

En el proveedor del dominio, apunta a la IP del servidor **el dominio y el comodín**:

| Tipo | Nombre | Valor |
|---|---|---|
| A | `ingoblin.com` (o `@`) | IP del servidor |
| A | `*.ingoblin.com` (o `*`) | IP del servidor |

(Y AAAA con la IPv6, si el servidor la tiene.)

### HTTPS

Lo pone **Caddy** solo, sin configurar nada: la primera vez que alguien entra en una dirección
(la plataforma, `www.` o un foro), pide su certificado a Let's Encrypt; por eso esa primera visita
tarda unos segundos. Antes de pedirlo pregunta a la API (`/api/v1/health/tls?domain=…`) si ese host
es de esta instalación, para que nadie pueda hacerle pedir certificados de dominios ajenos. No hace
falta certificado comodín ni dar acceso a la API del DNS.

### Probar en tu ordenador

Con el dominio `localhost` el instalador usa `deploy/Caddyfile.local`: `https://localhost` y
`https://<foro>.localhost` con un certificado que firma el propio Caddy. El navegador avisará de que
no lo conoce; acepta el aviso (o confía en la autoridad de Caddy, que está en el volumen
`caddy_data`, `pki/authorities/local/root.crt`). Hace falta HTTPS incluso en local porque la cookie
de sesión de producción solo viaja por conexiones seguras.

### Sin preguntas

Para automatizarlo, define antes las variables y no preguntará nada:

```bash
GOBLINS_DOMAIN=ingoblin.com ACME_EMAIL=yo@correo.com \
OWNER_EMAIL=yo@correo.com OWNER_NAME=Yo OWNER_PASSWORD='…' bash scripts/instalar.sh
```

## Servicios

`deploy/docker-compose.yml` levanta:

| Servicio | Qué es | Puertos |
|---|---|---|
| `postgres` | PostgreSQL 17 (datos en el volumen `goblins_postgres`) | ninguno hacia fuera |
| `redis` | Redis 7 (volumen `goblins_redis`) | ninguno hacia fuera |
| `api` | API NestJS; aplica las migraciones al arrancar | solo dentro de Docker |
| `web` | Web Next.js; habla con la API por la red interna | solo dentro de Docker |
| `caddy` | Proxy con HTTPS automático | 80 y 443 |

Las imágenes salen de `deploy/Dockerfile` (destinos `api` y `web`; se construye desde la raíz del repositorio).

## Día a día

```bash
# Ver los registros (todos, o de uno: … logs -f api)
docker compose -f deploy/docker-compose.yml logs -f

# Parar y volver a arrancar (los datos se quedan en los volúmenes)
docker compose -f deploy/docker-compose.yml stop
docker compose -f deploy/docker-compose.yml start

# Otra cuenta propietaria
bash scripts/crear-propietario.sh

# Consola de PostgreSQL
docker compose -f deploy/docker-compose.yml exec postgres psql -U goblins goblins
```

## Actualizar

```bash
bash scripts/actualizar.sh
```

Hace `git pull`, reconstruye las imágenes, reinicia y espera a que la API responda. Las migraciones
nuevas se aplican solas al arrancar la API (cada una en su transacción; si una falla, la API no
arranca y la versión anterior de los datos queda intacta). Los datos no se tocan.
`--sin-git` reconstruye con el código que ya tienes.

Antes de actualizar conviene hacer una copia de la base de datos (también se puede descargar desde el
panel central; ver `docs/copias-de-seguridad.md`):

```bash
docker compose -f deploy/docker-compose.yml exec -T postgres pg_dump -U goblins -Fc goblins > copia-$(date +%F).dump
```

## Configuración

Todo está en `deploy/.env` (plantilla comentada: `deploy/.env.example`). Tras cambiar algo:
`docker compose -f deploy/docker-compose.yml up -d`.

- **Correo** (verificación de cuentas y recuperar contraseña): `RESEND_API_KEY` y `MAIL_FROM`, igual
  que en la versión central (ver `docs/correo-y-limites.md`).
- **Puertos**: `HTTP_PORT` y `HTTPS_PORT`, si el 80/443 ya los usa otra cosa (Let's Encrypt necesita
  que lleguen el 80 o el 443 desde internet).
- **Ya tengo un proxy (nginx, Traefik…)**: quita el servicio `caddy`, publica el puerto 3000 de `web`
  y envía al proxy todos los hosts (`dominio` y `*.dominio`) conservando la cabecera `Host` y
  añadiendo `X-Forwarded-For`. Tiene que servir HTTPS.

## Desinstalar

```bash
docker compose -f deploy/docker-compose.yml down        # para y quita los contenedores
docker compose -f deploy/docker-compose.yml down -v     # …y BORRA los datos (volúmenes)
```
