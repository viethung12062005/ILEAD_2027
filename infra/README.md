# Deployment

Stack: Cloudflare Pages (web), Google Cloud Run (backend), Supabase Postgres, Cloudflare R2 (uploads), Resend (e-mail).

## One time: create the accounts and four values (cannot be automated)

1. Google Cloud billing account id: `gcloud billing accounts list`.
2. Cloudflare: account id (dashboard sidebar) and an API token with Account > Cloudflare Pages: Edit and Account > Workers R2 Storage: Edit.
   Also an R2 access key pair (R2 > Manage API tokens > Object Read and Write).
3. Supabase: create an account and a personal access token (Account > Access Tokens). The database itself is created by the script.
4. Resend: create an account and an API key (the first key can only be made in the dashboard). Sending from your own domain needs a DNS record at the domain registrar; until then e-mails cannot go out.

## One time: infrastructure and first deploy

```bash
cp infra/terraform.tfvars.example infra/terraform.tfvars   # fill it in
gcloud auth login && gcloud auth application-default login
gh auth login
export CLOUDFLARE_API_TOKEN=...      # the token from step 2
export SUPABASE_ACCESS_TOKEN=...     # the token from step 3   (jq must be installed)
./infra/deploy.sh
```

It creates the Supabase database (free plan, Singapore), the Google project, registry, secrets, service account, budget alert, R2 bucket and Pages project, builds and deploys the
backend and the web, and stores what the button needs in the GitHub repository secrets. Read the Terraform plan and type `yes`.
The admin token is generated: `cd infra && terraform output -raw admin_token`.

## Every later deploy: one button

GitHub > Actions > Deploy > Run workflow (branch `main`; choose both, backend or web). The click is the approval.

## Notes

- Terraform state stays on the machine that ran `deploy.sh` (`infra/terraform.tfstate`, gitignored). Keep that folder safe; do not delete it.
- `terraform.tfvars` and the state hold secrets. Never commit them.
- The deployer service account key is stored in GitHub secrets; rotate it by `terraform apply -replace=google_service_account_key.deployer` and rerunning the last part of `deploy.sh`.
