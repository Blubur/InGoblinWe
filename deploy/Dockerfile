# syntax=docker/dockerfile:1
#
# Imágenes de la instalación independiente (Fase 9). Un solo Dockerfile con dos destinos, que se
# construye desde la raíz del repositorio:
#   docker build -f deploy/Dockerfile --target api -t goblins-api .
#   docker build -f deploy/Dockerfile --target web -t goblins-web .
# Lo normal es no llamarlo a mano: deploy/docker-compose.yml lo usa (ver docs/instalacion.md).
# Está en deploy/ y no en la raíz a propósito: Railway usa automáticamente un Dockerfile de la raíz
# y cambiaría cómo se construye el despliegue central.

ARG NODE_VERSION=22
FROM node:${NODE_VERSION}-bookworm-slim AS base
# La misma serie de pnpm con la que se genera pnpm-lock.yaml.
ARG PNPM_VERSION=10.28.0
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app

# ---------- Compilación ----------
FROM base AS build
# Primero solo los manifiestos: si no cambian las dependencias, Docker reutiliza esta capa.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/database/package.json packages/database/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build:packages \
 && pnpm --filter @goblins/api run build \
 && pnpm --filter @goblins/web run build

# ---------- API ----------
# Al arrancar aplica las migraciones pendientes (cada una en su transacción; las ya aplicadas se
# saltan) y después levanta la API. MIGRATE_ON_START=false lo desactiva.
FROM base AS api
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=4000 MIGRATE_ON_START=true
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "if [ \"$MIGRATE_ON_START\" != false ]; then node packages/database/dist/cli.js || exit 1; fi; exec node apps/api/dist/main.js"]

# ---------- Web ----------
FROM base AS web
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/next", "start", "--port", "3000", "--hostname", "0.0.0.0"]
