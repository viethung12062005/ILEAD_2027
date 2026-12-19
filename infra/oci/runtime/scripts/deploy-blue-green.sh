#!/usr/bin/env bash
# Zero-downtime blue-green deployment for ILEAD 2027 on the shared OCI VM.
# Usage: ./scripts/deploy-blue-green.sh <prod|staging> <image_ref>
set -euo pipefail

ENV_NAME="${1:-}"
IMAGE_REF="${2:-}"
if [[ "${ENV_NAME}" != "prod" && "${ENV_NAME}" != "staging" ]] || [[ -z "${IMAGE_REF}" ]]; then
  echo "Usage: $0 <prod|staging> <image_ref>" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

STATE_DIR="${ROOT_DIR}/state"
UPSTREAM_DIR="${ROOT_DIR}/nginx/upstreams"
IMAGES_ENV="${STATE_DIR}/images.env"
COLOR_FILE="${STATE_DIR}/${ENV_NAME}.color"
mkdir -p "${STATE_DIR}" "${UPSTREAM_DIR}"
touch "${IMAGES_ENV}"

# Ensure base .env exists for docker compose variable interpolation.
[[ -f "${ROOT_DIR}/.env" ]] || touch "${ROOT_DIR}/.env"

CURRENT_COLOR="blue"
if [[ -f "${COLOR_FILE}" ]]; then
  CURRENT_COLOR="$(tr -d '[:space:]' < "${COLOR_FILE}")"
fi
if [[ "${CURRENT_COLOR}" == "blue" ]]; then
  TARGET_COLOR="green"
else
  CURRENT_COLOR="green"
  TARGET_COLOR="blue"
fi

ENV_UPPER="$(echo "${ENV_NAME}" | tr '[:lower:]' '[:upper:]')"
TARGET_UPPER="$(echo "${TARGET_COLOR}" | tr '[:lower:]' '[:upper:]')"
VAR_KEY="${ENV_UPPER}_${TARGET_UPPER}_IMAGE"
TARGET_SERVICE="api-${ENV_NAME}-${TARGET_COLOR}"
OLD_SERVICE="api-${ENV_NAME}-${CURRENT_COLOR}"
TARGET_CONTAINER="ilead-${TARGET_SERVICE}"
OLD_CONTAINER="ilead-${OLD_SERVICE}"
TARGET_PROFILE="${ENV_NAME}-${TARGET_COLOR}"
OLD_PROFILE="${ENV_NAME}-${CURRENT_COLOR}"

log() { printf '[deploy-%s] %s %s\n' "${ENV_NAME}" "$(date -u +%H:%M:%S)" "$*"; }

# Pull remote image if it looks like a registry ref; local builds (ilead-backend:sha) skip pull.
if [[ "${IMAGE_REF}" == */* ]]; then
  log "Pulling ${IMAGE_REF}..."
  docker pull "${IMAGE_REF}"
else
  docker image inspect "${IMAGE_REF}" >/dev/null 2>&1 || {
    echo "Local image ${IMAGE_REF} not found." >&2
    exit 1
  }
fi

# Persist image variable for docker compose.
TMP_ENV="$(mktemp)"
grep -v "^${VAR_KEY}=" "${IMAGES_ENV}" > "${TMP_ENV}" || true
printf '%s=%s\n' "${VAR_KEY}" "${IMAGE_REF}" >> "${TMP_ENV}"
mv "${TMP_ENV}" "${IMAGES_ENV}"

dc() {
  docker compose --env-file "${ROOT_DIR}/.env" --env-file "${IMAGES_ENV}" "$@"
}

log "Ensuring db-${ENV_NAME}, proxy, and tunnel are running..."
dc up -d "db-${ENV_NAME}" proxy tunnel

log "Starting inactive slot ${TARGET_SERVICE} (${IMAGE_REF})..."
dc --profile "${TARGET_PROFILE}" up -d --force-recreate --no-deps "${TARGET_SERVICE}"

log "Waiting for ${TARGET_CONTAINER} to become healthy..."
HEALTHY=0
for i in $(seq 1 30); do
  STATUS="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${TARGET_CONTAINER}" 2>/dev/null || echo missing)"
  if [[ "${STATUS}" == "healthy" ]]; then
    HEALTHY=1
    break
  fi
  if [[ "${STATUS}" == "exited" || "${STATUS}" == "dead" ]]; then
    log "ERROR: ${TARGET_CONTAINER} exited during startup:"
    docker logs --tail 50 "${TARGET_CONTAINER}" >&2 || true
    exit 1
  fi
  sleep 2
done

if [[ "${HEALTHY}" != "1" ]]; then
  log "ERROR: ${TARGET_CONTAINER} did not become healthy in time. Rolling back inactive slot."
  docker logs --tail 50 "${TARGET_CONTAINER}" >&2 || true
  dc --profile "${TARGET_PROFILE}" stop "${TARGET_SERVICE}" || true
  exit 1
fi

log "Switching Nginx upstream for ${ENV_NAME} -> ${TARGET_SERVICE}:8080..."
TMP_UPSTREAM="$(mktemp "${UPSTREAM_DIR}/.${ENV_NAME}.conf.XXXXXX")"
printf 'set $%s_backend "%s:8080";\n' "${ENV_NAME}" "${TARGET_SERVICE}" > "${TMP_UPSTREAM}"
chmod 0644 "${TMP_UPSTREAM}"
mv -f "${TMP_UPSTREAM}" "${UPSTREAM_DIR}/${ENV_NAME}.conf"

dc exec -T proxy nginx -t
dc exec -T proxy nginx -s reload
printf '%s\n' "${TARGET_COLOR}" > "${COLOR_FILE}"

log "Traffic switched to ${TARGET_SERVICE}. Draining old slot ${OLD_SERVICE}..."
sleep 3
if docker ps -q -f "name=^/${OLD_CONTAINER}$" | grep -q .; then
  dc --profile "${OLD_PROFILE}" stop "${OLD_SERVICE}"
fi

log "Zero-downtime deploy complete: ${ENV_NAME} active=${TARGET_COLOR} image=${IMAGE_REF}"
