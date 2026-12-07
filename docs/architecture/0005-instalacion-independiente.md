# 0005. Instalación independiente con Docker (Fase 9)

## Contexto

El documento maestro pide (Fase 9 y regla 6) una instalación independiente que comparta el núcleo
con la versión central: paquete de despliegue, instalador, configuración, migraciones, creación del
propietario, documentación y actualizaciones.

## Decisiones

- **Docker Compose** con un único `deploy/Dockerfile` multi-etapa (destinos `api` y `web`), fuera de la raíz para que Railway no lo use en el despliegue central. Las
  imágenes llevan el monorepo compilado entero (con `node_modules`): más grandes, pero sin
  `next build --standalone` ni `pnpm deploy`, que cambiarían cómo se construye en Vercel/Railway.
- **Migraciones al arrancar la API** (`MIGRATE_ON_START`, activado por defecto). El ejecutor ya es
  idempotente (checksum y una transacción por migración), así que `docker compose up` basta, sin un
  servicio aparte que tenga que terminar antes. Con varias réplicas de la API habría que
  desactivarlo y migrar aparte.
- **Caddy con certificados bajo demanda** en lugar de un comodín: un comodín de Let's Encrypt exige
  el reto DNS (credenciales del proveedor de DNS). Bajo demanda vale con abrir el 80/443, y el
  endpoint `GET /api/v1/health/tls` (bajo `/health`, sin resolución de comunidad ni mantenimiento)
  limita los certificados a la plataforma, `www.` y los dominios de comunidades existentes; también
  servirá para los dominios propios cuando lleguen.
- **HTTPS también en local** (`Caddyfile.local`, `tls internal`): la API en producción usa la cookie
  `__Host-goblins_session`, que exige conexión segura.
- **PostgreSQL y Redis sin puertos publicados**; solo Caddy expone 80/443.
- **Instalador en bash** (`scripts/instalar.sh`): funciona en Linux, macOS y Git Bash. Genera los
  secretos, crea `deploy/.env` con permisos 600, construye, arranca, espera a `/health/ready` y
  crea la cuenta propietaria con `create-owner` (credenciales por el entorno, no por argumentos).
  `scripts/actualizar.sh` hace `git pull --ff-only`, reconstruye y reinicia.

## Pendiente

- Copias de seguridad programadas y restauración desde el panel (bloque aparte).
- Imágenes publicadas en un registro, para instalar sin compilar.
