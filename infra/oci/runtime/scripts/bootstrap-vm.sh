#!/usr/bin/env bash
# Idempotent bootstrap for /opt/ilead on the shared OCI VM (co-hosted with SHP).
# Run as shpops (or any user with sudo + docker).
set -euo pipefail

RUNTIME_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ILEAD_DIR="${ILEAD_DIR:-/opt/ilead}"
ILEAD_DATA_DIR="${ILEAD_DATA_DIR:-/opt/shp/ilead}"
OWNER_USER="${OWNER_USER:-$(id -un)}"

echo "[bootstrap] Preparing ${ILEAD_DIR} and data volume ${ILEAD_DATA_DIR}..."
sudo install -d -m 0755 -o "${OWNER_USER}" -g "${OWNER_USER}" \
  "${ILEAD_DIR}" \
  "${ILEAD_DIR}/env" \
  "${ILEAD_DIR}/nginx" \
  "${ILEAD_DIR}/nginx/upstreams" \
  "${ILEAD_DIR}/scripts" \
  "${ILEAD_DIR}/state" \
  "${ILEAD_DATA_DIR}" \
  "${ILEAD_DATA_DIR}/pg-prod" \
  "${ILEAD_DATA_DIR}/pg-staging" \
  "${ILEAD_DATA_DIR}/backups"

chmod 0700 "${ILEAD_DIR}/env" "${ILEAD_DATA_DIR}/backups"

cp -f "${RUNTIME_SRC}/compose.yml" "${ILEAD_DIR}/compose.yml"
cp -f "${RUNTIME_SRC}/nginx/nginx.conf" "${ILEAD_DIR}/nginx/nginx.conf"
cp -f "${RUNTIME_SRC}/scripts/deploy-blue-green.sh" "${ILEAD_DIR}/scripts/deploy-blue-green.sh"
cp -f "${RUNTIME_SRC}/scripts/backup-db.sh" "${ILEAD_DIR}/scripts/backup-db.sh"
chmod 0755 "${ILEAD_DIR}/scripts/deploy-blue-green.sh" "${ILEAD_DIR}/scripts/backup-db.sh"

# Seed initial upstream configs if absent so nginx can start cleanly.
[[ -f "${ILEAD_DIR}/nginx/upstreams/prod.conf" ]] || printf 'set $prod_backend "api-prod-blue:8080";\n' > "${ILEAD_DIR}/nginx/upstreams/prod.conf"
[[ -f "${ILEAD_DIR}/nginx/upstreams/staging.conf" ]] || printf 'set $staging_backend "api-staging-blue:8080";\n' > "${ILEAD_DIR}/nginx/upstreams/staging.conf"

if [[ ! -f "${ILEAD_DIR}/.env" ]]; then
  cat > "${ILEAD_DIR}/.env" <<EOF
ILEAD_DATA_DIR=${ILEAD_DATA_DIR}
ILEAD_OCI_BACKUP_BUCKET=ilead-2027-db-backups
ILEAD_LOCAL_BACKUP_DAYS=14
EOF
  chmod 0600 "${ILEAD_DIR}/.env"
fi

# Install daily backup systemd service + timer (03:15 UTC+7 = 20:15 UTC).
sudo tee /etc/systemd/system/ilead-db-backup.service >/dev/null <<EOF
[Unit]
Description=ILEAD 2027 PostgreSQL backup to local disk and OCI Object Storage
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=${OWNER_USER}
WorkingDirectory=${ILEAD_DIR}
ExecStart=${ILEAD_DIR}/scripts/backup-db.sh
EOF

sudo tee /etc/systemd/system/ilead-db-backup.timer >/dev/null <<EOF
[Unit]
Description=Daily ILEAD 2027 PostgreSQL backup

[Timer]
OnCalendar=*-*-* 20:15:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now ilead-db-backup.timer

echo "[bootstrap] Done. Next: populate ${ILEAD_DIR}/env/{tunnel,db-prod,db-staging,prod,staging}.env (chmod 600)."
