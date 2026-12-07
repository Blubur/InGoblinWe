#!/usr/bin/env bash
# Instalador de Goblins en un servidor propio con Docker (Fase 9).
# Pregunta el dominio y la cuenta propietaria, genera los secretos, crea deploy/.env, construye y
# arranca los servicios y crea la cuenta propietaria. Uso, desde la raíz del repositorio:
#   bash scripts/instalar.sh
# Sin preguntas (p. ej. para automatizarlo): define GOBLINS_DOMAIN, ACME_EMAIL, OWNER_EMAIL,
# OWNER_NAME y OWNER_PASSWORD en el entorno antes de lanzarlo.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

ENV_FILE=deploy/.env
compose() { docker compose -f deploy/docker-compose.yml --env-file "$ENV_FILE" "$@"; }
fail() { echo "ERROR: $*" >&2; exit 1; }

secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"
  else head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; fi
}

ask() { # ask VARIABLE "Pregunta" [valor por defecto]
  local name=$1 question=$2 default=${3:-} answer
  if [ -n "${!name:-}" ]; then return; fi
  if [ -n "$default" ]; then read -r -p "$question [$default]: " answer; answer=${answer:-$default}
  else read -r -p "$question: " answer; fi
  printf -v "$name" '%s' "$answer"
}

echo "==> Comprobando Docker"
command -v docker >/dev/null 2>&1 || fail "no encuentro Docker. Instálalo: https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || fail "falta Docker Compose v2 (el comando «docker compose»)."
docker info >/dev/null 2>&1 || fail "Docker está instalado pero no responde. ¿Está arrancado? ¿Tu usuario puede usarlo (grupo docker o sudo)?"

if [ -f "$ENV_FILE" ]; then
  echo "==> Ya existe $ENV_FILE: se reutiliza tal cual (bórralo si quieres empezar de cero)."
else
  echo "==> Configuración"
  ask GOBLINS_DOMAIN "Dominio de la plataforma (los foros serán <foro>.<dominio>; «localhost» para probar)" "localhost"
  GOBLINS_DOMAIN=$(printf '%s' "$GOBLINS_DOMAIN" | tr '[:upper:]' '[:lower:]' | sed -e 's#^https\?://##' -e 's#/.*$##')
  [[ "$GOBLINS_DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || fail "«$GOBLINS_DOMAIN» no parece un dominio."
  if [ "$GOBLINS_DOMAIN" = localhost ]; then
    CADDYFILE=Caddyfile.local
    ACME_EMAIL=${ACME_EMAIL:-}
  else
    CADDYFILE=Caddyfile
    ask ACME_EMAIL "Correo para Let's Encrypt (avisos de los certificados)"
  fi
  umask 077
  sed -e "s|^GOBLINS_DOMAIN=.*|GOBLINS_DOMAIN=$GOBLINS_DOMAIN|" \
      -e "s|^ACME_EMAIL=.*|ACME_EMAIL=$ACME_EMAIL|" \
      -e "s|^CADDYFILE=.*|CADDYFILE=$CADDYFILE|" \
      -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(secret 24)|" \
      -e "s|^PROXY_SHARED_SECRET=.*|PROXY_SHARED_SECRET=$(secret 32)|" \
      deploy/.env.example > "$ENV_FILE"
  echo "    Creado $ENV_FILE (guárdalo: tiene las contraseñas de la base de datos)."
fi

DOMAIN=$(sed -n 's/^GOBLINS_DOMAIN=//p' "$ENV_FILE")

echo "==> Construyendo las imágenes (la primera vez tarda varios minutos)"
compose build

echo "==> Arrancando los servicios"
compose up -d

echo "==> Esperando a que la API esté lista (aplica las migraciones al arrancar)"
for i in $(seq 1 90); do
  if compose exec -T api node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1; then
    READY=1; break
  fi
  sleep 2
done
[ "${READY:-0}" = 1 ] || { compose logs --tail 60 api; fail "la API no arranca. Arriba tienes sus últimos mensajes."; }

echo "==> Cuenta propietaria de la plataforma"
if [ -z "${OWNER_EMAIL:-}" ]; then
  read -r -p "¿Crear ahora la cuenta propietaria? [S/n]: " create
  case "${create:-s}" in [nN]*) SKIP_OWNER=1 ;; esac
fi
if [ "${SKIP_OWNER:-0}" != 1 ]; then
  # Si vienen por el entorno y no valen, se para (no hay a quién preguntar); si se preguntan, se repite.
  FROM_ENV_EMAIL=${OWNER_EMAIL:+1}; FROM_ENV_NAME=${OWNER_NAME:+1}; FROM_ENV_PASSWORD=${OWNER_PASSWORD:+1}
  while :; do
    ask OWNER_EMAIL "Email (con el que entrarás)"
    [[ "$OWNER_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] && break
    [ -n "$FROM_ENV_EMAIL" ] && fail "OWNER_EMAIL no es un email válido."
    echo "    Escribe un email válido, por ejemplo tu@correo.com"; OWNER_EMAIL=
  done
  while :; do
    ask OWNER_NAME "Nombre visible (el que verán los demás)"
    OWNER_NAME=$(printf '%s' "$OWNER_NAME" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
    [ -n "$OWNER_NAME" ] && break
    [ -n "$FROM_ENV_NAME" ] && fail "OWNER_NAME está vacío."
    echo "    El nombre no puede quedar vacío."
  done
  while :; do
    if [ -z "${OWNER_PASSWORD:-}" ]; then
      read -r -s -p "Contraseña (mínimo 10 caracteres; no se ve al escribir): " OWNER_PASSWORD; echo
    fi
    if [ "${#OWNER_PASSWORD}" -lt 10 ]; then
      [ -n "$FROM_ENV_PASSWORD" ] && fail "OWNER_PASSWORD tiene menos de 10 caracteres."
      echo "    Tiene que tener al menos 10 caracteres."; OWNER_PASSWORD=; continue
    fi
    [ -n "$FROM_ENV_PASSWORD" ] && break
    read -r -s -p "Repítela: " again; echo
    [ "$OWNER_PASSWORD" = "$again" ] && break
    echo "    No coinciden; vuelve a escribirla."; OWNER_PASSWORD=
  done
  # Se pasan por el entorno (no en la línea de órdenes) para que la contraseña no salga en la lista de procesos.
  OWNER_EMAIL=$OWNER_EMAIL OWNER_NAME=$OWNER_NAME OWNER_PASSWORD=$OWNER_PASSWORD \
    compose exec -T -e OWNER_EMAIL -e OWNER_NAME -e OWNER_PASSWORD api node apps/api/dist/cli/create-owner.js \
    || echo "    No se creó la cuenta (mira el mensaje de arriba). Puedes repetirlo con: bash scripts/crear-propietario.sh"
fi

echo
echo "Listo. Goblins está en https://$DOMAIN"
if [ "$DOMAIN" = localhost ]; then
  echo "  El navegador avisará del certificado (lo firma Caddy en tu ordenador): acepta el aviso."
else
  echo "  En tu DNS, «$DOMAIN» y «*.$DOMAIN» deben apuntar a la IP de este servidor, con los puertos 80 y 443 abiertos."
  echo "  La primera visita a cada dirección tarda unos segundos: es cuando se pide su certificado."
fi
echo "  Actualizar: bash scripts/actualizar.sh · Registros: docker compose -f deploy/docker-compose.yml logs -f"
