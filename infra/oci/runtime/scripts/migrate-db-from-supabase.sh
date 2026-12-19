#!/usr/bin/env bash
# Migrates a PostgreSQL database (prod or staging) from Supabase into the local OCI Postgres container.
# Usage:
#   ./scripts/migrate-db-from-supabase.sh <prod|staging> <rehearsal|cutover>
#
# - rehearsal: dumps Supabase and restores into OCI Postgres while live API stays on Supabase (0s downtime).
# - cutover:   briefly stops API container (~15-30s), takes final consistent dump, restores into OCI Postgres,
#              verifies every table row count + schema_migrations, updates DATABASE_URL in env/<env>.env,
#              and starts the API via blue-green deploy.
set -euo pipefail

ENV_NAME="${1:-}"
MODE="${2:-rehearsal}"
if [[ "${ENV_NAME}" != "prod" && "${ENV_NAME}" != "staging" ]] || [[ "${MODE}" != "rehearsal" && "${MODE}" != "cutover" ]]; then
  echo "Usage: $0 <prod|staging> <rehearsal|cutover>" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

ENV_FILE="${ROOT_DIR}/env/${ENV_NAME}.env"
DB_ENV_FILE="${ROOT_DIR}/env/db-${ENV_NAME}.env"
DB_CONTAINER="ilead-db-${ENV_NAME}"
DB_HOST="db-${ENV_NAME}"

# Read DB credentials from db-<env>.env
# shellcheck disable=SC1090
source "${DB_ENV_FILE}"
# Read current Supabase DATABASE_URL from top-level DATABASE_URL= or inside APP_SECRETS_JSON
# (override via SUPABASE_DIRECT_URL if prod.env uses pooler port 6543)
CURRENT_URL="$(grep -E '^DATABASE_URL=' "${ENV_FILE}" 2>/dev/null | tail -n1 | cut -d= -f2- || true)"
if [[ -z "${CURRENT_URL}" ]]; then
  APP_JSON="$(grep -E '^APP_SECRETS_JSON=' "${ENV_FILE}" 2>/dev/null | tail -n1 | cut -d= -f2- || true)"
  if [[ -n "${APP_JSON}" ]]; then
    CURRENT_URL="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("DATABASE_URL",""))' "${APP_JSON}" 2>/dev/null || true)"
  fi
fi
SRC_URL="${SUPABASE_DIRECT_URL:-${CURRENT_URL}}"
if [[ -z "${SRC_URL}" ]]; then
  echo "ERROR: Could not read DATABASE_URL from ${ENV_FILE} (neither top-level nor APP_SECRETS_JSON). Pass SUPABASE_DIRECT_URL=..." >&2
  exit 1
fi
if [[ "${SRC_URL}" == *"@${DB_HOST}:"* ]]; then
  echo "ERROR: ${ENV_FILE} already points to local ${DB_HOST}. Pass SUPABASE_DIRECT_URL=... if re-running." >&2
  exit 1
fi

DUMP_DIR="/tmp/ilead-db-migrate-${ENV_NAME}"
mkdir -p "${DUMP_DIR}"
chmod 0700 "${DUMP_DIR}"
DUMP_FILE="${DUMP_DIR}/${MODE}_$(date -u +%Y%m%dT%H%M%SZ).dump"

ROW_COUNT_SQL="SELECT table_name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text AS rows FROM information_schema.tables WHERE table_schema='public' ORDER BY 1;"

log() { printf '[migrate-%s:%s] %s %s\n' "${ENV_NAME}" "${MODE}" "$(date -u +%H:%M:%S)" "$*"; }

# Ensure target Postgres container is up and healthy
docker compose --env-file "${ROOT_DIR}/.env" up -d "${DB_HOST}"

ACTIVE_IMAGE=""
if [[ "${MODE}" == "cutover" ]]; then
  COLOR_FILE="${ROOT_DIR}/state/${ENV_NAME}.color"
  ACTIVE_COLOR="$(tr -d '[:space:]' < "${COLOR_FILE}" 2>/dev/null || echo blue)"
  ACTIVE_CONTAINER="ilead-api-${ENV_NAME}-${ACTIVE_COLOR}"
  ACTIVE_IMAGE="$(docker inspect -f '{{.Config.Image}}' "${ACTIVE_CONTAINER}" 2>/dev/null || echo "ilead-backend:oci-v1")"
  log "Pausing ${ACTIVE_CONTAINER} for consistent final dump..."
  docker stop "${ACTIVE_CONTAINER}" >/dev/null 2>&1 || true
fi

log "Dumping Supabase database to ${DUMP_FILE}..."
docker run --rm -e "SRC_URL=${SRC_URL}" -v "${DUMP_DIR}:/dump" postgres:17-alpine \
  sh -c 'pg_dump "$SRC_URL" -Fc --schema=public --no-owner --no-privileges -f "/dump/'"$(basename "${DUMP_FILE}")"'"'

log "Recording source row counts from Supabase..."
docker run --rm -e "SRC_URL=${SRC_URL}" postgres:17-alpine \
  sh -c 'psql "$SRC_URL" -Atc "'"${ROW_COUNT_SQL}"'"' > "${DUMP_DIR}/src_counts.txt"

log "Recreating target database ${POSTGRES_DB} in ${DB_CONTAINER} and restoring..."
docker exec -i "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d postgres \
  -c "DROP DATABASE IF EXISTS \"${POSTGRES_DB}\" WITH (FORCE);" \
  -c "CREATE DATABASE \"${POSTGRES_DB}\" OWNER \"${POSTGRES_USER}\";"
docker cp "${DUMP_FILE}" "${DB_CONTAINER}:/tmp/migrate.dump"
docker exec -i "${DB_CONTAINER}" pg_restore -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
  --clean --if-exists --no-owner --no-privileges /tmp/migrate.dump || true
docker exec -i "${DB_CONTAINER}" rm -f /tmp/migrate.dump

log "Recording target row counts from ${DB_CONTAINER}..."
docker exec -i "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
  -Atc "${ROW_COUNT_SQL}" > "${DUMP_DIR}/dst_counts.txt"

log "Comparing source vs target row counts:"
if diff -u "${DUMP_DIR}/src_counts.txt" "${DUMP_DIR}/dst_counts.txt"; then
  log "MATCH: Every table row count matches 100%!"
else
  log "ERROR: Row count mismatch! Aborting cutover (DATABASE_URL not changed)."
  if [[ "${MODE}" == "cutover" ]]; then
    "${ROOT_DIR}/scripts/deploy-blue-green.sh" "${ENV_NAME}" "${ACTIVE_IMAGE}"
  fi
  exit 1
fi

if [[ "${MODE}" == "cutover" ]]; then
  NEW_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${DB_HOST}:5432/${POSTGRES_DB}"
  cp -p "${ENV_FILE}" "${ENV_FILE}.pre-oci-db.bak"
  chmod 0600 "${ENV_FILE}.pre-oci-db.bak"
  TMP_ENV="$(mktemp)"
  grep -v '^DATABASE_URL=' "${ENV_FILE}" > "${TMP_ENV}"
  printf 'DATABASE_URL=%s\n' "${NEW_URL}" >> "${TMP_ENV}"
  chmod 0600 "${TMP_ENV}"
  mv -f "${TMP_ENV}" "${ENV_FILE}"
  log "Updated DATABASE_URL in ${ENV_FILE} (backup saved at ${ENV_FILE}.pre-oci-db.bak)."

  log "Starting ${ENV_NAME} backend on OCI Postgres via blue-green deploy..."
  "${ROOT_DIR}/scripts/deploy-blue-green.sh" "${ENV_NAME}" "${ACTIVE_IMAGE}"
  log "CUTOVER COMPLETE! ${ENV_NAME} is now live on OCI Postgres (${DB_CONTAINER})."
else
  log "REHEARSAL COMPLETE! Live ${ENV_NAME} API was never interrupted."
fi
