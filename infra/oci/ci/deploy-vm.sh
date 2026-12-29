#!/usr/bin/env bash
# Deploys the backend on the OCI VM through OCI Run Command. Runs in GitHub Actions (deploy-oci.yml) only.
# Usage: deploy-vm.sh <staging|prod> <image ref, or "current" for the image that runs now>
# CONFIG_VAULT_ID: the VM first takes its settings from this vault (repository ilead-infra). Empty: it keeps the files it has.
set -euo pipefail

env_name="${1:?environment}"
image="${2:?image}"
script="$("$(dirname "${BASH_SOURCE[0]}")/vm-script.sh" "$env_name" "$image" "${CONFIG_VAULT_ID:-}")"

for v in OCI_CLI_USER OCI_CLI_TENANCY OCI_CLI_FINGERPRINT OCI_CLI_KEY_CONTENT OCI_CLI_REGION OCI_INSTANCE_ID; do
  [[ -n "${!v:-}" ]] || { echo "::error::Missing GitHub secret ${v}. Run infra/oci/github-oci-setup.sh first."; exit 1; }
done
python3 -m pip install --quiet oci-cli
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p ~/.oci && chmod 700 ~/.oci
(
  umask 077
  printf '%s\n' "$OCI_CLI_KEY_CONTENT" > ~/.oci/key.pem
  printf '[DEFAULT]\nuser=%s\nfingerprint=%s\ntenancy=%s\nregion=%s\nkey_file=%s\n' \
    "$OCI_CLI_USER" "$OCI_CLI_FINGERPRINT" "$OCI_CLI_TENANCY" "$OCI_CLI_REGION" "$HOME/.oci/key.pem" > ~/.oci/config
)
tenancy="$OCI_CLI_TENANCY"
unset OCI_CLI_KEY_CONTENT OCI_CLI_USER OCI_CLI_TENANCY OCI_CLI_FINGERPRINT OCI_CLI_REGION

jq -n --arg t "$script" '{source:{sourceType:"TEXT",text:$t},output:{outputType:"TEXT"}}' > "$work/content.json"
jq -n --arg i "$OCI_INSTANCE_ID" '{instanceId:$i}' > "$work/target.json"
command_id="$(oci instance-agent command create \
  --compartment-id "$tenancy" \
  --timeout-in-seconds 300 \
  --target "file://$work/target.json" \
  --content "file://$work/content.json" \
  --display-name "ilead-deploy-${env_name}-${image##*:}" \
  --query 'data.id' --raw-output)"
echo "OCI Run Command: ${command_id}"

for _ in $(seq 1 60); do
  result="$(oci instance-agent command-execution get --command-id "$command_id" --instance-id "$OCI_INSTANCE_ID" 2>/dev/null || true)"
  state="$(jq -r '(.data["lifecycle-state"] // "") | ascii_upcase' <<<"$result")"
  case "$state" in
    SUCCEEDED | FAILED | TIMED_OUT | CANCELED)
      jq -r '.data.content.text // .data.content.message // ""' <<<"$result"
      [[ "$state" == SUCCEEDED && "$(jq -r '.data.content["exit-code"] // 0' <<<"$result")" == 0 ]] || exit 1
      exit 0
      ;;
  esac
  sleep 5
done
echo "::error::Timed out waiting for OCI Run Command"
exit 1
