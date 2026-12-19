# Deployment (Legacy GCP / Cloud Run)

> **Important:** Production and staging backends + PostgreSQL have been migrated to the shared OCI VM.
> See [`infra/oci/README.md`](oci/README.md) and `.github/workflows/deploy-oci.yml` for active operations.
>
> **Do not run `./infra/deploy.sh` or `terraform apply` in this directory**: Cloud Run, Artifact Registry, and legacy GCP Secret Manager resources have been destroyed. This directory's state only remains for Cloudflare Pages (`ilead-2027-web`), R2 buckets, and the GCP project/Service Account used by Google Sheets Sync.

Legacy stack: Cloudflare Pages (web), Google Cloud Run (backend), Supabase Postgres, Cloudflare R2 (uploads), Resend (e-mail).

The backend uses bank transfer and manual confirmation. Keep `BANK_ACCOUNT_NO`, `BANK_CODE` and the mail settings configured for payment emails. Gateway credentials and the generated `WEBHOOK_SECRET` are no longer used. Review the Terraform plan before removing existing managed secrets.

## One time: create the accounts and four values (cannot be automated)

1. Google Cloud billing account id: `gcloud billing accounts list`.
2. Cloudflare: account id (dashboard sidebar) and an API token with Account > Cloudflare Pages: Edit and Account > Workers R2 Storage: Edit.
   Also an R2 access key pair (R2 > Manage API tokens > Object Read and Write).
3. Supabase: create an account and a personal access token (Account > Access Tokens). The database itself is created by the script.
4. Resend: create an account and an API key (the first key can only be made in the dashboard). Sending from your own domain needs a DNS record at the domain registrar; until then e-mails cannot go out.
   Alternative without a domain: Gmail SMTP. Set `mail_transport = "smtp"`, `smtp_user` and `mail_from` to the same Gmail address, and put a Google App Password (2-step verification on, myaccount.google.com/apppasswords) in `secrets` as `SMTP_PASS` (staging: `staging_secrets`). Gmail sends about 500 mails a day. The Terraform variables are shared by staging and production.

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

## One time: set up approvals (staging, then production)

1. Run `./infra/github-setup.sh`. It creates the GitHub Environments `staging` and `production` with you as required reviewer and sets their variables.
   Required reviewers on a private repository need GitHub Pro (or a public repository); on Free the script stops with a clear message.
2. Each Pages project (`ilead-2027-staging`, `ilead-2027-web`) must hold the secrets `REGION_SECRET` and `BACKEND_ORIGIN` (they persist across deploys). The smoke test fails without them.
3. Run `terraform apply` once so `ignore_changes` on the Cloud Run image takes effect; later applies then never roll back an image deployed by CI.
4. `GCP_SA_KEY`, `GCP_PROJECT_ID`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` stay repository secrets; they can be moved to environment secrets if you want them per environment.

## Every later deploy: two approvals

Push to `main` (changes in `backend/` or `web/`), or Actions > Deploy > Run workflow:
tests run, then you approve `staging` on GitHub (button "Review deployments"), the image is built once and deployed, and a smoke test checks `/api/health` and `/api/registration/config` through the site.
After staging passes, approve `production`: the same image is promoted (no rebuild), the web is built and deployed, and the same smoke test runs.

Open registration in production: Settings > Environments > production > variable `REGISTRATION_OPEN` = `true`, then redeploy (re-run the workflow). Default is `false`.

Rollback: re-run an older successful workflow run (approve again), or send traffic back at once:
`gcloud run services update-traffic ilead-backend --to-revisions=<revision>=100 --region asia-southeast1` (list revisions with `gcloud run revisions list --service ilead-backend --region asia-southeast1`).

## Notes

- Terraform state stays on the machine that ran `deploy.sh` (`infra/terraform.tfstate`, gitignored). Keep that folder safe; do not delete it.
- `terraform.tfvars` and the state hold secrets. Never commit them.
- The deployer service account key is stored in GitHub secrets; rotate it by `terraform apply -replace=google_service_account_key.deployer` and rerunning the last part of `deploy.sh`.
