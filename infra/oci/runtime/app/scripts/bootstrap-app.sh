#!/usr/bin/env bash
# Idempotent bootstrap for the ILEAD 2027 onsite app runtime under /opt/ilead/app.
# Never overwrites existing env files.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
APP_ROOT="${APP_ROOT:-/opt/ilead/app}"
APP_NETWORK="${APP_NETWORK:-ilead-net}"

mkdir -p \
  "${APP_ROOT}/env" \
  "${APP_ROOT}/nginx" \
  "${APP_ROOT}/scripts" \
  "${APP_ROOT}/state/prod/nginx" \
  "${APP_ROOT}/state/prod/public" \
  "${APP_ROOT}/state/staging/nginx" \
  "${APP_ROOT}/state/staging/public"

chmod 0700 "${APP_ROOT}/env"

if [[ "$(realpath "${SRC_ROOT}")" != "$(realpath "${APP_ROOT}")" ]]; then
  cp -f "${SRC_ROOT}/compose.yml" "${APP_ROOT}/compose.yml"
  cp -f "${SRC_ROOT}/nginx/nginx.conf" "${APP_ROOT}/nginx/nginx.conf"
  # A new file, not the old one rewritten: the watcher of a running release may still be reading it.
  cp -f --remove-destination "${SRC_ROOT}/scripts/"*.sh "${APP_ROOT}/scripts/"
fi
chmod 0755 "${APP_ROOT}/scripts/"*.sh

write_env_if_missing() {
  local env_name="$1"
  local file="${APP_ROOT}/env/${env_name}.env"
  if [[ -f "${file}" ]]; then
    echo "[bootstrap-app] Keeping existing ${file}"
    return 0
  fi
  local db_host="db-${env_name}"
  local db_name="ilead"
  [[ "${env_name}" == "staging" ]] && db_name="ilead_staging"
  local site_url="https://api.aivconference.com"
  [[ "${env_name}" == "staging" ]] && site_url="https://api-staging.aivconference.com"
  cat > "${file}" <<EOF
# Populate secrets before first release (mode 600).
NODE_ENV=production
PORT=8090
WEB_DIR=/app/web/dist
SOURCE_SCHEMA=public
APP_DATABASE_URL=postgres://ilead_app:REPLACE_ME@${db_host}:5432/${db_name}
WEBSITE_API_URL=${site_url}
# Optional parts. Each group is all or nothing; the app says at start which ones are off.
# Sign-in codes by e-mail: MAIL_FROM with RESEND_API_KEY, or with SMTP_USER and SMTP_PASS.
#MAIL_FROM=
#RESEND_API_KEY=
#SMTP_USER=
#SMTP_PASS=
# Notifications on locked phones.
#VAPID_PUBLIC_KEY=
#VAPID_PRIVATE_KEY=
#VAPID_SUBJECT=
# The shared spreadsheet of the app (never the one of the website).
#APP_SHEET_ID=
#GOOGLE_SHEETS_SA_KEY_JSON=
# Bank account shown in the QR code of a transfer at the merchandise desk.
#MERCH_BANK_ID=
#MERCH_ACCOUNT_NO=
#MERCH_ACCOUNT_NAME=
EOF
  chmod 0600 "${file}"
  echo "[bootstrap-app] Created placeholder ${file} (populate password before starting)"
}

init_state_if_missing() {
  local env_name="$1"
  local state_dir="${APP_ROOT}/state/${env_name}"
  if [[ ! -f "${state_dir}/nginx/routing.conf" ]]; then
    cat > "${state_dir}/nginx/routing.conf" <<EOF
# Initial routing before first release.
split_clients "\${rel_key}ilead" \$split_slot {
  * stable;
}

map \$cookie_il_ring \$target_slot {
  "stable" stable;
  default  \$split_slot;
}

map \$target_slot \$target_upstream {
  default "app-${env_name}-blue:8090";
}

map \$target_slot \$fallback_upstream {
  default "app-${env_name}-green:8090";
}
EOF
    chmod 0644 "${state_dir}/nginx/routing.conf"
  fi
  if [[ ! -f "${state_dir}/public/release.json" ]]; then
    printf '{"env":"%s","state":"idle","percent":0,"version":"","stable":"","basis":"","reason":"","updatedAt":""}\n' \
      "${env_name}" > "${state_dir}/public/release.json"
    chmod 0644 "${state_dir}/public/release.json"
  fi
}

write_env_if_missing prod
write_env_if_missing staging
init_state_if_missing prod
init_state_if_missing staging

if ! docker network inspect "${APP_NETWORK}" >/dev/null 2>&1; then
  echo "[bootstrap-app] Creating Docker network ${APP_NETWORK}..."
  docker network create "${APP_NETWORK}" >/dev/null
fi

echo "[bootstrap-app] Ready under ${APP_ROOT}"
