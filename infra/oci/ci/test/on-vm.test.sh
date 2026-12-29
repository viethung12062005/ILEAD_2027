#!/usr/bin/env bash
# Tests the script that is sent to the VM, with stand-ins for oci, docker and the blue-green script.
# Usage: bash infra/oci/ci/test/on-vm.test.sh
# shellcheck disable=SC2016 # the stand-ins expand their own variables
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export ILEAD_ROOT="$work/ilead" STAND_IN="$work"
mkdir -p "$work/bin" "$ILEAD_ROOT"/{env,state,scripts}
echo green > "$ILEAD_ROOT/state/prod.color"

stand_in() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$1"; chmod +x "$1"; }
stand_in "$work/bin/oci" '[[ "$*" == *"--secret-name ilead-prod-env"* && -f "$STAND_IN/vault" ]] && base64 -w0 "$STAND_IN/vault"'
stand_in "$work/bin/docker" '[[ "${!#}" == ilead-api-prod-green ]] && echo ghcr.io/x/running:1'
# Reads stdin on purpose: on the VM the script itself arrives on stdin, so a child must get an empty stdin.
stand_in "$ILEAD_ROOT/scripts/deploy-blue-green.sh" '[[ -z "$(cat)" ]] || exit 9; echo "$*" >> "$STAND_IN/deployed"; [[ ! -f "$STAND_IN/unhealthy" ]]'
export PATH="$work/bin:$PATH"

live="$ILEAD_ROOT/env/prod.env"
settings() { grep -E '^[A-Z_]+$' infra/oci/ci/required-env.txt | sed "s/\$/='$1'/"; }
reset() { rm -f "$work"/{vault,deployed,unhealthy} "$live"*; echo "OLD=1" > "$live"; }
names="$(grep -E '^[A-Z_]+$' infra/oci/ci/required-env.txt | tr '\n' ' ')"
# shellcheck disable=SC2086 # one argument per name, as vm-script.sh sends them
deploy() { bash infra/oci/ci/on-vm.sh prod "$1" "${2:-ocid1.vault.test}" $names; }
passed=0
check() { if "${@:2}"; then passed=$((passed + 1)); else echo "FAILED: $1"; exit 1; fi; }
left_over() { [[ "$(find "$ILEAD_ROOT/env" -name 'prod.env.*' ! -name '*.prev' | wc -l)" == 0 ]]; }

reset; settings a > "$work/vault"; deploy ghcr.io/x/new:2 >/dev/null
check "the vault file is live" cmp -s "$work/vault" "$live"
check "the old file is kept" grep -qx 'OLD=1' "$live.prev"
check "the image is deployed" grep -qx 'prod ghcr.io/x/new:2' "$work/deployed"
check "only the owner can read it" test "$(stat -c %a "$live")" = 600
check "no temporary file is left" left_over

deploy current >/dev/null
check "current means the running image" grep -qx 'prod ghcr.io/x/running:1' "$work/deployed"

reset; settings a | sed "s/^APP_SECRETS_JSON=.*/APP_SECRETS_JSON=''/" > "$work/vault"
if out="$(deploy ghcr.io/x/new:2)"; then echo "FAILED: a missing variable must stop"; exit 1; fi
check "the missing name is shown" grep -q 'for prod: APP_SECRETS_JSON\.' <<<"$out"
check "nothing changed" grep -qx 'OLD=1' "$live"
check "nothing was deployed" test ! -e "$work/deployed"
check "no temporary file is left after a stop" left_over

reset
if deploy ghcr.io/x/new:2 >/dev/null 2>&1; then echo "FAILED: an unreadable vault must stop"; exit 1; fi
check "an unreadable vault changes nothing" grep -qx 'OLD=1' "$live"
check "an unreadable vault deploys nothing" test ! -e "$work/deployed"

reset; settings a > "$work/vault"; touch "$work/unhealthy"
if deploy ghcr.io/x/new:2 >/dev/null; then echo "FAILED: an unhealthy release must fail"; exit 1; fi
check "the old file is back after an unhealthy release" grep -qx 'OLD=1' "$live"

reset; deploy ghcr.io/x/new:2 - >/dev/null
check "without a vault the file stays" grep -qx 'OLD=1' "$live"
check "without a vault the image is deployed" grep -qx 'prod ghcr.io/x/new:2' "$work/deployed"

if infra/oci/ci/vm-script.sh prod current >/dev/null 2>&1; then echo "FAILED: settings-only needs a vault"; exit 1; fi
if infra/oci/ci/vm-script.sh prod 'x; id' >/dev/null 2>&1; then echo "FAILED: an unsafe image name must stop"; exit 1; fi

vault_id="ocid1.vault.oc1.ap-singapore-1.$(printf 'a%.0s' {1..90})"
size="$(infra/oci/ci/vm-script.sh staging "ghcr.io/viethung12062005/ilead-backend:$(printf 'b%.0s' {1..40})" "$vault_id" | wc -c)"
check "it fits in a run command" test "$size" -le 4096
echo "$passed checks passed, $size of 4096 bytes used"
