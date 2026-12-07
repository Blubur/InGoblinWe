#!/usr/bin/env bash
# Crea una cuenta propietaria de la plataforma en la instalación con Docker (los servicios deben
# estar arrancados). Pregunta email, nombre y contraseña.  Uso: bash scripts/crear-propietario.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec api node apps/api/dist/cli/create-owner.js
