#!/usr/bin/env bash
# Log in to (or run one command on) the shared OCI VM through a Managed SSH Bastion session.
# Usage: ilead-vm.sh                 interactive shell
#        ilead-vm.sh -- 'docker ps'  one command
# Env overrides: OCI_REGION, OCI_INSTANCE_OCID, OCI_BASTION_OCID, OCI_SSH_USER, OCI_SSH_KEY.
set -euo pipefail

export OCI_REGION="${OCI_REGION:-ap-singapore-1}"
export OCI_INSTANCE_OCID="${OCI_INSTANCE_OCID:-ocid1.instance.oc1.ap-singapore-1.anzwsljrhxe6hcycccrv4vcav6q7rwb7xql4ejrifdavcucoz2pc7remn42a}"

if [[ -z "${OCI_BASTION_OCID:-}" ]]; then
  compartment="$(oci compute instance get --region "${OCI_REGION}" --instance-id "${OCI_INSTANCE_OCID}" \
    --query 'data."compartment-id"' --raw-output)"
  # shellcheck disable=SC2016  # backticks are JMESPath literals, not shell
  OCI_BASTION_OCID="$(oci bastion bastion list --region "${OCI_REGION}" --compartment-id "${compartment}" \
    --query 'data[?"lifecycle-state"==`ACTIVE`]|[0].id' --raw-output || true)"
  if [[ -z "${OCI_BASTION_OCID}" || "${OCI_BASTION_OCID}" == "null" ]]; then
    echo "ilead-vm: no ACTIVE bastion found in compartment ${compartment}; set OCI_BASTION_OCID" >&2
    exit 1
  fi
  export OCI_BASTION_OCID
fi

exec "$(dirname "${BASH_SOURCE[0]}")/oci-bastion-ssh.sh" "$@"
