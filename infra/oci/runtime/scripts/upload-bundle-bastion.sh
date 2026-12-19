#!/usr/bin/env bash
# Uploads /tmp/ilead-oci-bundle.tar.gz to the shared OCI VM over an OCI Managed SSH Bastion session.
set -euo pipefail
export SUPPRESS_LABEL_WARNING=True
export OCI_REGION=ap-singapore-1

BUNDLE="${1:-/tmp/ilead-oci-bundle.tar.gz}"
REMOTE_PATH="${2:-/tmp/$(basename "${BUNDLE}")}"
[[ -f "${BUNDLE}" ]] || { echo "File not found: ${BUNDLE}" >&2; exit 1; }

INSTANCE="ocid1.instance.oc1.ap-singapore-1.anzwsljrhxe6hcycccrv4vcav6q7rwb7xql4ejrifdavcucoz2pc7remn42a"
KEY="${HOME}/.ssh/lg-bastion"
[[ -f "${KEY}" && -f "${KEY}.pub" ]] || { echo "Missing ${KEY}; run ~/lg-bastion.sh once first." >&2; exit 1; }

COMP="$(oci compute instance get --instance-id "${INSTANCE}" --query 'data."compartment-id"' --raw-output)"
BASTION="$(oci bastion bastion list --compartment-id "${COMP}" --all --query 'data[?"lifecycle-state"==`ACTIVE`]|[0].id' --raw-output)"

# Reuse an existing ACTIVE managed SSH session for lgops if one exists, otherwise create one.
SESSION="$(oci bastion session list --bastion-id "${BASTION}" --session-lifecycle-state ACTIVE \
  --query 'data[?"target-resource-details"."session-type"==`MANAGED_SSH` && "target-resource-details"."target-resource-operating-system-user-name"==`lgops`]|[0].id' \
  --raw-output 2>/dev/null || true)"

if [[ -z "${SESSION}" || "${SESSION}" == "null" ]]; then
  echo "[upload] Creating Bastion Managed SSH session..."
  SESSION="$(oci bastion session create-managed-ssh --bastion-id "${BASTION}" \
    --target-resource-id "${INSTANCE}" --target-os-username lgops \
    --ssh-public-key-file "${KEY}.pub" --session-ttl 10800 \
    --query 'data.id' --raw-output)"
  for i in $(seq 1 30); do
    STATE="$(oci bastion session get --session-id "${SESSION}" --query 'data."lifecycle-state"' --raw-output)"
    [[ "${STATE}" == "ACTIVE" ]] && break
    [[ "${STATE}" == "FAILED" ]] && { echo "Bastion session FAILED" >&2; exit 1; }
    sleep 5
  done
else
  echo "[upload] Reusing ACTIVE Bastion session..."
fi

SSH_CMD="$(oci bastion session get --session-id "${SESSION}" --query 'data."ssh-metadata".command' --raw-output | sed "s|<privateKey>|${KEY}|g")"
# Extract ProxyCommand and target (lgops@<private_ip>) from the OCI-generated ssh command.
PROXY_CMD="$(echo "${SSH_CMD}" | sed -n 's/.*ProxyCommand="\([^"]*\)".*/\1/p')"
TARGET="$(echo "${SSH_CMD}" | awk '{print $NF}')"

echo "[upload] Uploading ${BUNDLE} -> ${TARGET}:${REMOTE_PATH} ..."
scp -i "${KEY}" -o "ProxyCommand=${PROXY_CMD}" -o StrictHostKeyChecking=accept-new \
  "${BUNDLE}" "${TARGET}:${REMOTE_PATH}"
echo "[upload] Upload complete!"
