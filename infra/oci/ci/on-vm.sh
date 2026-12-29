# shellcheck shell=bash
# Runs on the VM as shpops, sent by deploy-vm.sh (keep it small: OCI Run Command takes at most 4 KB).
# Arguments: <staging|prod> <image or "current"> <vault id or "-"> <required variable names...>
set -euo pipefail
main() {
  local env=$1 image=$2 vault=$3 root=${ILEAD_ROOT:-/opt/ilead} changed=0 name color missing=""
  local file=$root/env/$env.env
  shift 3
  if [[ $image == current ]]; then
    read -r color <"$root/state/$env.color"
    image=$(docker inspect -f '{{.Config.Image}}' "ilead-api-$env-$color")
  fi
  if [[ $vault != - ]]; then
    umask 077
    new=$(mktemp "$file.XXXXXX")
    trap 'rm -f "$new"' EXIT
    oci --auth instance_principal secrets secret-bundle get-secret-bundle-by-name --vault-id "$vault" \
      --secret-name "ilead-$env-env" --query 'data."secret-bundle-content".content' --raw-output | base64 -d >"$new"
    for name in "$@"; do grep -q "^$name='[^']" "$new" || missing+=" $name"; done
    if [[ -n $missing ]]; then
      echo "STOPPED, nothing changed. Not in the vault for $env:$missing. Merge the ilead-infra change first."
      return 1
    fi
    if cmp -s "$new" "$file"; then
      echo "Settings: unchanged"
    else
      cp -p "$file" "$file.prev"
      mv "$new" "$file"
      changed=1
      echo "Settings: updated from the vault"
    fi
  fi
  if ! "$root/scripts/deploy-blue-green.sh" "$env" "$image"; then
    # The old container still runs. Put its file back so the file and the container agree.
    if [[ $changed == 1 ]]; then cp -p "$file.prev" "$file"; fi
    return 1
  fi
}
main "$@" </dev/null
