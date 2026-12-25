#!/usr/bin/env bash
# Restore drill: restores a pg_dump (-Fc) archive into a throwaway postgres:17-alpine
# container and compares row counts per table against the source DB (if specified/running).
# Usage:
#   restore-drill.sh <dump-file> [source-container] [source-user] [source-db]
set -euo pipefail

DUMP_FILE="${1:-}"
SRC_CONTAINER="${2:-ilead-db-prod}"
SRC_USER="${3:-ilead}"
SRC_DB="${4:-ilead}"
PG_IMAGE="${PG_IMAGE:-postgres:17-alpine}"

if [[ -z "${DUMP_FILE}" || ! -f "${DUMP_FILE}" ]]; then
  echo "Usage: $0 <dump-file> [source-container] [source-user] [source-db]" >&2
  exit 2
fi

DRILL_CTR="ilead-restore-drill-$$"
TMP_DIR="$(mktemp -d)"

# shellcheck disable=SC2317
cleanup() {
  docker rm -f "${DRILL_CTR}" >/dev/null 2>&1 || true
  rm -f "${TMP_DIR}/restored.txt" "${TMP_DIR}/source.txt"
  rmdir "${TMP_DIR}" 2>/dev/null || true
}
trap cleanup EXIT

echo "[restore-drill] Starting throwaway Postgres (${DRILL_CTR})..."
docker run -d \
  --name "${DRILL_CTR}" \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=drill \
  -e POSTGRES_DB=drill_db \
  "${PG_IMAGE}" >/dev/null

READY=0
for _ in $(seq 1 30); do
  if docker exec "${DRILL_CTR}" psql -U postgres -d drill_db -c 'SELECT 1' >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done
if [[ "${READY}" != "1" ]]; then
  echo "[restore-drill] ERROR: throwaway Postgres did not become ready." >&2
  exit 1
fi

echo "[restore-drill] Restoring ${DUMP_FILE}..."
docker exec -i "${DRILL_CTR}" pg_restore \
  --no-owner --no-privileges \
  -U postgres -d drill_db < "${DUMP_FILE}"

COUNT_SQL="
DO \$\$
DECLARE
  r record;
  cnt bigint;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _counts(tbl text, rows bigint);
  TRUNCATE _counts;
  FOR r IN
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname IN ('public', 'app')
    ORDER BY schemaname, tablename
  LOOP
    EXECUTE format('SELECT count(*) FROM %I.%I', r.schemaname, r.tablename) INTO cnt;
    INSERT INTO _counts VALUES (r.schemaname || '.' || r.tablename, cnt);
  END LOOP;
END
\$\$;
SELECT tbl || '=' || rows FROM _counts ORDER BY tbl;
"

table_counts() {
  local ctr="$1"
  local user="$2"
  local db="$3"
  docker exec -i "${ctr}" psql -q -U "${user}" -d "${db}" -At -v ON_ERROR_STOP=1 <<< "${COUNT_SQL}"
}

table_counts "${DRILL_CTR}" postgres drill_db > "${TMP_DIR}/restored.txt"
RESTORED_TABLES="$(wc -l < "${TMP_DIR}/restored.txt" | tr -d ' ')"
echo "[restore-drill] Restored ${RESTORED_TABLES} tables:"
cat "${TMP_DIR}/restored.txt"

if [[ "${RESTORED_TABLES}" == "0" ]]; then
  echo "[restore-drill] ERROR: restored database contains 0 tables." >&2
  exit 1
fi

if [[ -n "${SRC_CONTAINER}" ]] && docker ps -q -f "name=^/${SRC_CONTAINER}$" | grep -q .; then
  echo "[restore-drill] Comparing row counts against ${SRC_CONTAINER}/${SRC_DB}..."
  table_counts "${SRC_CONTAINER}" "${SRC_USER}" "${SRC_DB}" > "${TMP_DIR}/source.txt"
  if diff -u "${TMP_DIR}/source.txt" "${TMP_DIR}/restored.txt"; then
    echo "[restore-drill] PASS: all ${RESTORED_TABLES} table counts match."
  else
    echo "[restore-drill] FAIL: table row count mismatch between source and restored dump." >&2
    exit 1
  fi
else
  echo "[restore-drill] Source container ${SRC_CONTAINER} not running; verified restore only."
fi
