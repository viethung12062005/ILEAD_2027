#!/usr/bin/env bash
# Runs LOCALLY on the operator workstation to assemble /tmp/ilead-oci-bundle.tar.gz (mode 600)
# containing runtime/ + env/{tunnel,db-prod,db-staging,prod,staging}.env for Phase 1 (zero-downtime cutover).
# Never prints secret values to stdout.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
OCI_TF_DIR="${REPO_ROOT}/infra/oci"
RUNTIME_DIR="${OCI_TF_DIR}/runtime"
SA_KEY_FILE="${1:-/mnt/c/Users/vieth/Downloads/ilead-2027-ea0b14-00b782ae71f8.json}"
GCP_PROJECT="${GCP_PROJECT:-ilead-2027-ea0b14}"
GCP_REGION="${GCP_REGION:-asia-southeast1}"
OUT_TAR="${OUT_TAR:-/tmp/ilead-oci-bundle.tar.gz}"

[[ -f "${SA_KEY_FILE}" ]] || { echo "Missing GCP SA key file: ${SA_KEY_FILE}" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
chmod 0700 "${WORK}"
mkdir -p "${WORK}/runtime" "${WORK}/env"
chmod 0700 "${WORK}/env"

cp -r "${RUNTIME_DIR}/." "${WORK}/runtime/"

echo "[1/4] Reading Terraform outputs from infra/oci..."
TUNNEL_TOKEN="$(terraform -chdir="${OCI_TF_DIR}" output -raw tunnel_token)"
PROD_DB_PASS="$(terraform -chdir="${OCI_TF_DIR}" output -raw prod_db_password)"
STAGING_DB_PASS="$(terraform -chdir="${OCI_TF_DIR}" output -raw staging_db_password)"
OCI_NS="$(terraform -chdir="${OCI_TF_DIR}" output -raw objectstorage_namespace)"
OCI_BUCKET="$(terraform -chdir="${OCI_TF_DIR}" output -raw backup_bucket_name)"

printf 'TUNNEL_TOKEN=%s\n' "${TUNNEL_TOKEN}" > "${WORK}/env/tunnel.env"
cat > "${WORK}/env/db-prod.env" <<EOF
POSTGRES_USER=ilead
POSTGRES_DB=ilead
POSTGRES_PASSWORD=${PROD_DB_PASS}
EOF
cat > "${WORK}/env/db-staging.env" <<EOF
POSTGRES_USER=ilead_staging
POSTGRES_DB=ilead_staging
POSTGRES_PASSWORD=${STAGING_DB_PASS}
EOF

cat > "${WORK}/env/runtime.env" <<EOF
ILEAD_DATA_DIR=/opt/shp/ilead
ILEAD_OCI_BACKUP_BUCKET=${OCI_BUCKET}
ILEAD_OCI_NAMESPACE=${OCI_NS}
ILEAD_LOCAL_BACKUP_DAYS=14
EOF

SA_B64="$(base64 -w0 "${SA_KEY_FILE}")"

export_cloud_run_env() {
  local svc="$1"
  local out_file="$2"
  echo "[2/4] Exporting env & secrets from Cloud Run service ${svc}..."
  local json
  json="$(gcloud run services describe "${svc}" --project "${GCP_PROJECT}" --region "${GCP_REGION}" --format=json)"

  : > "${out_file}"
  chmod 0600 "${out_file}"

  # Plain env vars
  jq -r '.spec.template.spec.containers[0].env[] | select(.value != null) | "\(.name)=\(.value)"' <<<"${json}" \
    | grep -v -E '^(HOST|PORT)=' >> "${out_file}" || true

  # Secret Manager env vars
  while IFS=$'\t' read -r env_name secret_name version; do
    [[ -n "${env_name}" ]] || continue
    val="$(gcloud secrets versions access "${version:-latest}" --project "${GCP_PROJECT}" --secret="${secret_name}" | tr -d '\r\n')"
    printf '%s=%s\n' "${env_name}" "${val}" >> "${out_file}"
  done < <(jq -r '.spec.template.spec.containers[0].env[] | select(.valueFrom.secretKeyRef != null) | [.name, .valueFrom.secretKeyRef.name, (.valueFrom.secretKeyRef.key // "latest")] | @tsv' <<<"${json}")

  # OCI overrides
  cat >> "${out_file}" <<EOF
HOST=0.0.0.0
PORT=8080
GOOGLE_SHEETS_SA_KEY_B64=${SA_B64}
EOF
}

export_cloud_run_env "ilead-backend" "${WORK}/env/prod.env"
export_cloud_run_env "ilead-backend-staging" "${WORK}/env/staging.env"

echo "[3/4] Packaging backend source (without node_modules/.env) for native ARM64 build on VM..."
tar -czf "${WORK}/backend-src.tar.gz" \
  --exclude='node_modules' \
  --exclude='.env' \
  --exclude='private-config.json' \
  --exclude='test' \
  -C "${REPO_ROOT}" backend

echo "[4/4] Writing ${OUT_TAR} (chmod 600)..."
chmod 0600 "${WORK}"/env/*.env
tar -czf "${OUT_TAR}" -C "${WORK}" runtime env backend-src.tar.gz
chmod 0600 "${OUT_TAR}"

echo "DONE: ${OUT_TAR} created safely (no secrets printed)."
echo "Next: upload to VM and run bootstrap + Phase 1 deploy."
