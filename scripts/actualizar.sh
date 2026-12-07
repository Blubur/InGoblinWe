#!/usr/bin/env bash
# Actualiza la instalación con Docker a la última versión del repositorio. Las migraciones se
# aplican solas al arrancar la API nueva; los datos (volúmenes) no se tocan.
#   bash scripts/actualizar.sh            (git pull + reconstruir + reiniciar)
#   bash scripts/actualizar.sh --sin-git  (solo reconstruir y reiniciar con el código que hay)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
compose() { docker compose -f deploy/docker-compose.yml --env-file deploy/.env "$@"; }
[ -f deploy/.env ] || { echo "ERROR: no hay deploy/.env. ¿Has instalado con scripts/instalar.sh?" >&2; exit 1; }

if [ "${1:-}" != "--sin-git" ]; then
  echo "==> Bajando la última versión"
  git pull --ff-only
fi
echo "==> Reconstruyendo las imágenes"
compose build --pull
echo "==> Reiniciando con la versión nueva"
compose up -d
for i in $(seq 1 90); do
  if compose exec -T api node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1; then
    echo "==> Listo: la API responde."
    docker image prune -f >/dev/null || true
    exit 0
  fi
  sleep 2
done
compose logs --tail 60 api
echo "ERROR: la API no arranca tras actualizar. Arriba tienes sus últimos mensajes." >&2
exit 1
