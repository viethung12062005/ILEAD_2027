#!/usr/bin/env bash
# One command: infrastructure, backend image, backend service and web. Run from anywhere: ./infra/deploy.sh
# Needs: terraform, gcloud (logged in: gcloud auth login && gcloud auth application-default login),
# node, and CLOUDFLARE_API_TOKEN in the environment. Review `terraform plan` output before typing yes.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"

terraform init -input=false
# Phase 1: project, APIs, registry, secrets, bucket (no backend service yet).
terraform apply -target=google_artifact_registry_repository.backend -target=google_secret_manager_secret_version.s \
  -target=google_secret_manager_secret_iam_member.runtime -target=cloudflare_r2_bucket.uploads -target=cloudflare_pages_project.web
REPO="$(terraform output -raw image_repository)"
PROJECT="$(terraform output -raw image_repository | cut -d/ -f2)"
TAG="$(git -C "$ROOT" rev-parse --short HEAD)-$(date +%s)"
IMAGE="$REPO:$TAG"

# Phase 2: build the backend image in Google Cloud Build, then deploy the service.
gcloud builds submit "$ROOT/backend" --project "$PROJECT" --tag "$IMAGE"
echo "image = \"$IMAGE\"" > image.auto.tfvars   # remembered, so later runs keep the service
terraform apply
API="$(terraform output -raw backend_url)"

# Phase 3: build and upload the web with the API address baked in.
export CLOUDFLARE_ACCOUNT_ID="$(terraform output -raw cloudflare_account_id)"
PAGES="$(terraform output -raw pages_project)"
( cd "$ROOT/web" && npm ci && VITE_API_URL="$API" npm run build && npx --yes wrangler pages deploy dist --project-name "$PAGES" --branch main )

# Hand the GitHub "Deploy" button what it needs (needs `gh auth login` once).
if command -v gh >/dev/null; then
  REPO_SLUG="$(git -C "$ROOT" remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')"
  terraform output -raw deployer_key | gh secret set GCP_SA_KEY --repo "$REPO_SLUG"
  gh secret set GCP_PROJECT_ID --repo "$REPO_SLUG" --body "$PROJECT"
  gh secret set CLOUDFLARE_API_TOKEN --repo "$REPO_SLUG" --body "$CLOUDFLARE_API_TOKEN"
  gh secret set CLOUDFLARE_ACCOUNT_ID --repo "$REPO_SLUG" --body "$CLOUDFLARE_ACCOUNT_ID"
  gh variable set GCP_REGION --repo "$REPO_SLUG" --body "$(terraform output -raw region)"
  gh variable set PAGES_PROJECT --repo "$REPO_SLUG" --body "$PAGES"
fi

echo "Backend: $API"
echo "Web:     $(terraform output -raw web_url)"
echo "Admin token: terraform output -raw admin_token   (use it at /#/admin)"
