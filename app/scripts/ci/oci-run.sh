#!/usr/bin/env bash
# Runs /opt/ilead/app/scripts/release.sh on the shared OCI VM via OCI Instance Agent Run Command.
# Usage:
#   oci-run.sh <prod|staging> <start|status|promote|abort|rollback> [args...]
#   oci-run.sh <prod|staging> provision <commit> <image>   (runs provision.sh from that commit)
#
# Required env:
#   OCI_CLI_USER, OCI_CLI_TENANCY, OCI_CLI_FINGERPRINT, OCI_CLI_KEY_CONTENT, OCI_INSTANCE_ID
# Optional env:
#   OCI_CLI_REGION (default: ap-singapore-1)
#   APP_RELEASE_SCRIPT (default: /opt/ilead/app/scripts/release.sh)
#   OCI_RUN_TIMEOUT_SEC (default: 300)
set -euo pipefail

ENV_NAME="${1:-}"
ACTION="${2:-}"
shift 2 || true

if [[ "${ENV_NAME}" != "prod" && "${ENV_NAME}" != "staging" ]]; then
  echo "Usage: $0 <prod|staging> <start|status|promote|abort|rollback> [args...]" >&2
  exit 2
fi

case "${ACTION}" in
  start|status|promote|abort|rollback) ;;
  provision)
    if [[ ! "${1:-}" =~ ^[0-9a-f]{40}$ || -z "${2:-}" || ! "${GITHUB_REPOSITORY:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
      echo "provision needs a full commit id, an image and GITHUB_REPOSITORY" >&2
      exit 2
    fi
    ;;
  *)
    echo "Unsupported action: ${ACTION}" >&2
    exit 2
    ;;
esac

for v in OCI_CLI_USER OCI_CLI_TENANCY OCI_CLI_FINGERPRINT OCI_CLI_KEY_CONTENT OCI_INSTANCE_ID; do
  if [[ -z "${!v:-}" ]]; then
    echo "::error::Missing required environment variable ${v}" >&2
    exit 1
  fi
done

OCI_CLI_REGION="${OCI_CLI_REGION:-ap-singapore-1}"
APP_RELEASE_SCRIPT="${APP_RELEASE_SCRIPT:-/opt/ilead/app/scripts/release.sh}"
OCI_RUN_TIMEOUT_SEC="${OCI_RUN_TIMEOUT_SEC:-300}"

TMP_DIR="$(mktemp -d)"
# shellcheck disable=SC2317,SC2329
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT
chmod 0700 "${TMP_DIR}"

printf '%s\n' "${OCI_CLI_KEY_CONTENT}" > "${TMP_DIR}/key.pem"
chmod 0600 "${TMP_DIR}/key.pem"
cat > "${TMP_DIR}/config" <<EOF
[DEFAULT]
user=${OCI_CLI_USER}
fingerprint=${OCI_CLI_FINGERPRINT}
tenancy=${OCI_CLI_TENANCY}
region=${OCI_CLI_REGION}
key_file=${TMP_DIR}/key.pem
EOF
chmod 0600 "${TMP_DIR}/config"

TENANCY_ID="${OCI_CLI_TENANCY}"
INSTANCE_ID="${OCI_INSTANCE_ID}"
export OCI_CLI_CONFIG_FILE="${TMP_DIR}/config"
export OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING="True"
export SUPPRESS_LABEL_WARNING="True"
unset OCI_CLI_KEY_CONTENT OCI_CLI_USER OCI_CLI_TENANCY OCI_CLI_FINGERPRINT OCI_CLI_REGION

# Build safely shell-quoted remote command
REMOTE_ARGS=("${APP_RELEASE_SCRIPT}" "${ENV_NAME}" "${ACTION}")
for arg in "$@"; do
  REMOTE_ARGS+=("${arg}")
done

QUOTED_CMD=""
for part in "${REMOTE_ARGS[@]}"; do
  printf -v q '%q' "${part}"
  QUOTED_CMD="${QUOTED_CMD:+${QUOTED_CMD} }${q}"
done

if [[ "${ACTION}" == "provision" ]]; then
  # shellcheck disable=SC2016
  # The repository is public, so the VM reads the files of this exact commit itself. The container reads them as another user.
  printf -v QUOTED_CMD 'set -euo pipefail; D="$(mktemp -d)"; trap '"'"'rm -rf "$D"'"'"' EXIT; chmod 755 "$D"; curl -fsSL --retry 3 https://codeload.github.com/%s/tar.gz/%s | tar -xz -C "$D" --strip-components=1; bash "$D/infra/oci/runtime/app/scripts/provision.sh" %q %q' \
    "${GITHUB_REPOSITORY}" "$1" "${ENV_NAME}" "$2"
fi

# Matches /etc/sudoers.d/90-ocarun-shpops: ocarun ALL=(shpops) NOPASSWD: /bin/bash
REMOTE_SCRIPT="$(printf 'set -euo pipefail\nsudo -n -u shpops /bin/bash -c %q\n' "${QUOTED_CMD}")"

jq -n --arg t "${REMOTE_SCRIPT}" '{source:{sourceType:"TEXT",text:$t},output:{outputType:"TEXT"}}' > "${TMP_DIR}/content.json"
jq -n --arg id "${INSTANCE_ID}" '{instanceId:$id}' > "${TMP_DIR}/target.json"

DISPLAY_NAME="ilead-app-${ENV_NAME}-${ACTION}"
CMD_ID="$(oci instance-agent command create \
  --compartment-id "${TENANCY_ID}" \
  --timeout-in-seconds "${OCI_RUN_TIMEOUT_SEC}" \
  --target "file://${TMP_DIR}/target.json" \
  --content "file://${TMP_DIR}/content.json" \
  --display-name "${DISPLAY_NAME}" \
  --query 'data.id' --raw-output)"
echo "OCI Run Command (${DISPLAY_NAME}): ${CMD_ID}"

POLLS=$(( (OCI_RUN_TIMEOUT_SEC + 4) / 5 + 6 ))
for _ in $(seq 1 "${POLLS}"); do
  EXEC="$(oci instance-agent command-execution get --command-id "${CMD_ID}" --instance-id "${INSTANCE_ID}" 2>/dev/null || true)"
  STATE="$(jq -r '(.data["lifecycle-state"] // "") | ascii_upcase' <<< "${EXEC}")"
  if [[ "${STATE}" == "SUCCEEDED" || "${STATE}" == "FAILED" || "${STATE}" == "TIMED_OUT" || "${STATE}" == "CANCELED" ]]; then
    jq -r '.data.content.text // .data.content.message // ""' <<< "${EXEC}"
    EXIT_CODE="$(jq -r '.data.content["exit-code"] // 0' <<< "${EXEC}")"
    if [[ "${STATE}" == "SUCCEEDED" && "${EXIT_CODE}" == "0" ]]; then
      exit 0
    fi
    echo "::error::OCI Run Command ended with state=${STATE} exit_code=${EXIT_CODE}" >&2
    exit 1
  fi
  sleep 5
done

echo "::error::Timed out waiting for OCI Run Command ${CMD_ID}" >&2
exit 1
