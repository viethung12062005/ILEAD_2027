#!/usr/bin/env bash
# Prepares one environment of the onsite app on the VM. Safe to run before every release.
# Called by app/scripts/ci/oci-run.sh from an unpacked copy of the repository at the released commit.
#   - installs the runtime files (compose, nginx, scripts); env files are never replaced
#   - first run only: makes the database password and the web push keys here, so they never leave the VM
#   - refreshes the rights of the database role (new website views need a new grant)
#   - staging only: fills an empty app database with invented people
# Usage: provision.sh <prod|staging> <image>
set -euo pipefail

ENV_NAME="${1:-}"
IMAGE="${2:-}"
if [[ "${ENV_NAME}" != "prod" && "${ENV_NAME}" != "staging" ]] || [[ ! "${IMAGE}" =~ ^[a-zA-Z0-9._/:@-]{1,256}$ ]]; then
  echo "Usage: $0 <prod|staging> <image>" >&2
  exit 2
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_ROOT="$(cd "${SCRIPT_DIR}/../../../../.." && pwd)"
export APP_ROOT="${APP_ROOT:-/opt/ilead/app}"
ENV_FILE="${APP_ROOT}/env/${ENV_NAME}.env"
MIN_FREE_MB="${MIN_FREE_MB:-700}"

say() { echo "[provision:${ENV_NAME}] $*"; }

FREE_MB="$(awk '/^MemAvailable:/{print int($2/1024)}' /proc/meminfo)"
say "Memory available: ${FREE_MB} MB; disk free: $(df -h --output=avail / | tail -1 | tr -d ' ')"
if (( FREE_MB < MIN_FREE_MB )); then
  echo "Less than ${MIN_FREE_MB} MB of memory is free. Not starting another service next to the live ones." >&2
  exit 1
fi

bash "${SCRIPT_DIR}/bootstrap-app.sh"

set_env() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp "${APP_ROOT}/env/.env.XXXXXX")"
  grep -Ev "^#?${key}=" "${ENV_FILE}" > "${tmp}" || true
  printf '%s=%s\n' "${key}" "${value}" >> "${tmp}"
  chmod 0600 "${tmp}"
  mv -f "${tmp}" "${ENV_FILE}"
}

DB_URL="$(sed -n 's/^APP_DATABASE_URL=//p' "${ENV_FILE}")"
if [[ "${DB_URL}" == *REPLACE_ME* ]]; then
  PASSWORD="$(openssl rand -hex 24)"
  DB_URL="${DB_URL/REPLACE_ME/${PASSWORD}}"
  set_env APP_DATABASE_URL "${DB_URL}"
  say "Made a database password"
else
  PASSWORD="$(sed -E 's#^[a-z]+://[^:]+:([^@]+)@.*#\1#' <<< "${DB_URL}")"
fi
printf '%s\n' "${PASSWORD}" | bash "${SCRIPT_DIR}/db-role.sh" "${ENV_NAME}"

if ! grep -q '^VAPID_PRIVATE_KEY=' "${ENV_FILE}"; then
  KEY="$(openssl ecparam -name prime256v1 -genkey -noout)"
  b64url() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
  # SEC1 DER: seven header bytes, then the 32 byte private value. SPKI DER: the last 65 bytes are the public point.
  set_env VAPID_PRIVATE_KEY "$(openssl ec -outform DER 2>/dev/null <<< "${KEY}" | tail -c +8 | head -c 32 | b64url)"
  set_env VAPID_PUBLIC_KEY "$(openssl ec -pubout -outform DER 2>/dev/null <<< "${KEY}" | tail -c 65 | b64url)"
  HOST="app.aivconference.com"
  [[ "${ENV_NAME}" == "staging" ]] && HOST="app-staging.aivconference.com"
  set_env VAPID_SUBJECT "https://${HOST}"
  say "Made web push keys"
fi

if [[ "${ENV_NAME}" == "staging" ]]; then
  [[ "${SKIP_PULL:-0}" == "1" ]] || docker pull -q "${IMAGE}" >/dev/null
  docker run --rm --network "${APP_NETWORK:-ilead-net}" --env-file "${ENV_FILE}" -e APP_DEMO_SEED=staging \
    -v "${SOURCE_ROOT}/app/api/scripts:/app/api/scripts:ro" "${IMAGE}" node api/scripts/seed.ts
fi
say "Ready"
