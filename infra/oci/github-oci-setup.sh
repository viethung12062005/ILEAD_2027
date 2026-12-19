#!/usr/bin/env bash
# Configures GitHub Actions repository secrets required by .github/workflows/deploy-oci.yml
# from the local ~/.oci/config and infra/oci Terraform output. Never prints secret values.
set -euo pipefail

OCI_CONFIG="${OCI_CONFIG:-$HOME/.oci/config}"
OCI_PROFILE="${OCI_PROFILE:-DEFAULT}"
OCI_TF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[[ -f "${OCI_CONFIG}" ]] || { echo "Missing ${OCI_CONFIG}" >&2; exit 1; }
command -v gh >/dev/null 2>&1 || { echo "gh CLI is required" >&2; exit 1; }

read_oci_key() {
  local key="$1"
  awk -v prof="[${OCI_PROFILE}]" -v k="${key}" '
    $0 == prof { in_prof=1; next }
    /^\[/ { in_prof=0 }
    in_prof && $0 ~ "^" k "[[:space:]]*=" {
      sub("^" k "[[:space:]]*=[[:space:]]*", "")
      gsub(/\r/, "")
      print
      exit
    }
  ' "${OCI_CONFIG}"
}

OCI_USER="$(read_oci_key user)"
OCI_TENANCY="$(read_oci_key tenancy)"
OCI_FINGERPRINT="$(read_oci_key fingerprint)"
OCI_KEY_FILE="$(read_oci_key key_file)"
OCI_KEY_FILE="${OCI_KEY_FILE/#\~/$HOME}"
OCI_INSTANCE_ID="$(terraform -chdir="${OCI_TF_DIR}" output -raw shared_instance_id)"

[[ -n "${OCI_USER}" && -n "${OCI_TENANCY}" && -n "${OCI_FINGERPRINT}" && -f "${OCI_KEY_FILE}" && -n "${OCI_INSTANCE_ID}" ]] || {
  echo "Incomplete OCI config or Terraform output." >&2
  exit 1
}

echo "[github-oci-setup] Setting 5 OCI secrets on GitHub repository..."
printf '%s' "${OCI_USER}"        | gh secret set OCI_CLI_USER
printf '%s' "${OCI_TENANCY}"     | gh secret set OCI_CLI_TENANCY
printf '%s' "${OCI_FINGERPRINT}" | gh secret set OCI_CLI_FINGERPRINT
printf '%s' "${OCI_INSTANCE_ID}" | gh secret set OCI_INSTANCE_ID
gh secret set OCI_CLI_KEY_CONTENT < "${OCI_KEY_FILE}"

echo "[github-oci-setup] Done! Verify with: gh secret list"
