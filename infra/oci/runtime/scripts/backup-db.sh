#!/usr/bin/env bash
# Daily PostgreSQL backup for ILEAD 2027 on OCI VM:
#   1. Dumps prod (and staging if running) with pg_dump -Fc
#   2. Writes SHA-256 checksum and prunes local dumps older than 14 days
#   3. Uploads to private OCI Object Storage bucket using Instance Principal auth (zero static keys)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "${ROOT_DIR}/.env" ]]; then
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
fi

DATA_DIR="${ILEAD_DATA_DIR:-/opt/shp/ilead}"
BACKUP_DIR="${DATA_DIR}/backups"
RETENTION_DAYS="${ILEAD_LOCAL_BACKUP_DAYS:-14}"
OCI_BUCKET="${ILEAD_OCI_BACKUP_BUCKET:-ilead-2027-db-backups}"
OCI_NAMESPACE="${ILEAD_OCI_NAMESPACE:-}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "${BACKUP_DIR}"
chmod 0700 "${BACKUP_DIR}"

dump_env() {
  local env_name="$1"
  local container="ilead-db-${env_name}"
  local db_user="$2"
  local db_name="$3"

  if ! docker ps -q -f "name=^/${container}$" | grep -q .; then
    echo "[backup] ${container} is not running; skipping."
    return 0
  fi

  local out="${BACKUP_DIR}/ilead_${env_name}_${STAMP}.dump"
  echo "[backup] Dumping ${container} -> ${out}"
  docker exec "${container}" pg_dump -U "${db_user}" -d "${db_name}" -Fc --no-owner --no-privileges > "${out}"
  chmod 0600 "${out}"
  sha256sum "${out}" > "${out}.sha256"

  if command -v oci >/dev/null 2>&1 && [[ -n "${OCI_BUCKET}" ]]; then
    local ns_args=()
    [[ -n "${OCI_NAMESPACE}" ]] && ns_args=(--namespace-name "${OCI_NAMESPACE}")
    echo "[backup] Uploading $(basename "${out}") to OCI bucket ${OCI_BUCKET}..."
    oci --auth instance_principal os object put \
      "${ns_args[@]}" \
      --bucket-name "${OCI_BUCKET}" \
      --name "${env_name}/$(basename "${out}")" \
      --file "${out}" \
      --force >/dev/null
    oci --auth instance_principal os object put \
      "${ns_args[@]}" \
      --bucket-name "${OCI_BUCKET}" \
      --name "${env_name}/$(basename "${out}.sha256")" \
      --file "${out}.sha256" \
      --force >/dev/null
  else
    echo "[backup] WARN: oci CLI not installed; kept local backup only." >&2
  fi
}

dump_env prod "ilead" "ilead"
dump_env staging "ilead_staging" "ilead_staging"

find "${BACKUP_DIR}" -type f \( -name '*.dump' -o -name '*.sha256' \) -mtime "+${RETENTION_DAYS}" -delete
echo "[backup] Done (${STAMP})."
