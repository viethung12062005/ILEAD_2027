#!/usr/bin/env bash
# Prints the script that deploy-vm.sh sends to the VM. Calls nothing outside this folder.
# Usage: vm-script.sh <staging|prod> <image ref or "current"> [vault id]
set -euo pipefail

env_name="${1:?environment}"
image="${2:?image}"
vault="${3:-}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fail() { echo "::error::$*" >&2; exit 1; }

[[ "$env_name" == staging || "$env_name" == prod ]] || fail "Unknown environment ${env_name}"
[[ "$image" =~ ^[A-Za-z0-9._:/@-]+$ && "$vault" =~ ^[A-Za-z0-9._-]*$ ]] || fail "Unexpected image or vault id"
[[ "$image" != current || -n "$vault" ]] ||
  fail "A settings-only deployment needs the repository variable CONFIG_VAULT_ID (see infra/oci/PRIVATE_CONFIG_RUNBOOK.md)."

names="$(grep -E '^[A-Z][A-Z0-9_]*$' "$here/required-env.txt" | tr '\n' ' ')"
body="$(grep -vE '^[[:space:]]*#' "$here/on-vm.sh")"
# Matches /etc/sudoers.d/90-ocarun-shpops: ocarun ALL=(shpops) NOPASSWD: /bin/bash
script="set -euo pipefail
sudo -n -u shpops /bin/bash -s -- ${env_name} ${image} ${vault:--} ${names}<<'ON_VM'
${body}
ON_VM"
(( $(printf '%s' "$script" | wc -c) <= 4096 )) || fail "The script for the VM is larger than 4 KB."
printf '%s\n' "$script"
