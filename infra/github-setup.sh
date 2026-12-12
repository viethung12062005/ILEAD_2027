#!/usr/bin/env bash
# One time, run by you in your terminal: ./infra/github-setup.sh   (needs `gh auth login`). Safe to run again.
# Creates the GitHub Environments "staging" and "production" with you as the required reviewer,
# and sets their variables. Secrets are NOT handled here (deploy.sh stores them as repository secrets).
set -euo pipefail
cd "$(dirname "$0")"

command -v gh >/dev/null || { echo "install the GitHub CLI (gh) first"; exit 1; }
command -v jq >/dev/null || { echo "install jq first"; exit 1; }

REPO="$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')"
[ -n "$REPO" ] || { echo "could not read the repository from git remote origin"; exit 1; }
USER_ID="$(gh api user --jq .id)"
echo "Repository: $REPO (reviewer id $USER_ID)"

refused() {
  echo "ERROR: GitHub refused to create the environment '$1' with required reviewers." >&2
  echo "Private repositories on GitHub Free cannot use required reviewers." >&2
  echo "Upgrade to GitHub Pro (or make the repository public), then run this script again." >&2
  echo "Nothing was deleted." >&2
  exit 1
}

# $1 name, $2 extra JSON object merged into the body
put_env() {
  local name="$1" extra="$2" body out
  body="$(jq -n --argjson id "$USER_ID" --argjson extra "$extra" \
    '{prevent_self_review: false, reviewers: [{type: "User", id: $id}]} + $extra')"
  if ! out="$(echo "$body" | gh api -X PUT "repos/$REPO/environments/$name" --input - 2>&1)"; then
    echo "$out" >&2
    refused "$name"
  fi
  # Verify the reviewers really were stored (some plans accept the call and ignore them).
  if [ "$(echo "$out" | jq '[.protection_rules[]? | select(.type=="required_reviewers")] | length')" = "0" ]; then
    refused "$name"
  fi
  echo "environment $name: ok"
}

set_var() { # $1 environment, $2 name, $3 value
  gh variable set "$2" --env "$1" --repo "$REPO" --body "$3" >/dev/null
  echo "  $1: $2 set"
}

put_env staging '{}'
set_var staging CLOUD_RUN_SERVICE ilead-backend-staging
set_var staging PAGES_PROJECT ilead-2027-staging
set_var staging SITE_URL https://ilead-2027-staging.pages.dev
set_var staging GCP_REGION asia-southeast1

put_env production '{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}'
# Only main may deploy to production (add the branch policy once).
if ! gh api "repos/$REPO/environments/production/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main; then
  gh api -X POST "repos/$REPO/environments/production/deployment-branch-policies" -f name=main -f type=branch >/dev/null
fi
echo "  production: deployments limited to branch main"
set_var production CLOUD_RUN_SERVICE ilead-backend
set_var production PAGES_PROJECT ilead-2027-web
set_var production SITE_URL https://aivconference.com
set_var production GCP_REGION asia-southeast1
# Keep an existing value so re-running does not close registration you opened on purpose.
if ! gh variable list --env production --repo "$REPO" --json name --jq '.[].name' | grep -qx REGISTRATION_OPEN; then
  set_var production REGISTRATION_OPEN false
fi

echo "Done. Secrets GCP_SA_KEY, GCP_PROJECT_ID, CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID stay repository secrets."
