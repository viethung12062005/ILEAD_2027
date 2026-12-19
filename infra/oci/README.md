# ILEAD 2027 on Shared OCI VM (Co-hosted with Smart Hospital Platform)

This stack manages ILEAD 2027's OCI + Cloudflare Tunnel infrastructure using Terraform while **sharing** the Always-Free Ampere A1 VM (`VM.Standard.A1.Flex`, 4 OCPU / 24 GB RAM, `ap-singapore-1`) with `smart-hospital-platform` (SHP).

## Architecture

- **Shared VM (read-only)**: Referenced via `data.oci_core_instance.shared` (`existing_instance_id`), matching SHP's reuse pattern. Terraform never modifies or recreates the VM.
- **Zero port conflict with SHP**: SHP's k3d cluster owns host ports `80` and `443`. ILEAD opens **zero host ports** and exposes `api.aivconference.com` (prod) + `api-staging.aivconference.com` (staging) via a **Cloudflare Zero Trust Tunnel** (`cloudflared`).
- **Web & Uploads unchanged**: Cloudflare Pages (`aivconference.com`) + Cloudflare R2 (`ilead-uploads-dev`) remain on Cloudflare ($0, preserves `request.cf.country` VN/INTL routing).
- **Zero-downtime deploys**: Internal Nginx (`proxy`) routes `prod` and `staging` to blue/green containers (`api-prod-blue`/`green`, `api-staging-blue`/`green`). `deploy-blue-green.sh` starts the inactive slot, waits for `/api/health`, reloads Nginx with zero dropped connections, and drains the old slot (`SIGTERM` graceful shutdown).
- **Google Sheets Sync on OCI**: Uses a GCP Service Account JSON key (`GOOGLE_SHEETS_SA_KEY_B64`) via RS256 JWT assertion in `backend/src/sheets.js` (no GCP metadata server required).
- **Off-VM Backups**: Daily `systemd` timer dumps PostgreSQL (`pg_dump -Fc`) and uploads to private OCI Object Storage bucket `ilead-2027-db-backups` (30-day lifecycle) using **Instance Principal** auth (zero static OCI keys on the VM).

---

## Step 1: Provision OCI + Cloudflare Tunnel with Terraform

```bash
cd infra/oci
cp terraform.tfvars.example terraform.tfvars   # fill in cloudflare_zone_id
export CLOUDFLARE_API_TOKEN="..."              # needs Account:Cloudflare Tunnel:Edit + Zone:DNS:Edit
terraform init
terraform plan -out=tfplan
terraform apply tfplan
```

Offline check:
```bash
terraform init -backend=false && terraform validate && terraform test
```

## Step 2: Bootstrap `/opt/ilead` on the Shared OCI VM

Copy `infra/oci/runtime/` to the VM (e.g. `scp -r infra/oci/runtime shpops@161.118.219.146:/tmp/ilead-runtime`) and run:

```bash
bash /tmp/ilead-runtime/scripts/bootstrap-vm.sh
```

Populate the secret env files under `/opt/ilead/env/` (all `chmod 600`):
- `tunnel.env`: `TUNNEL_TOKEN=<terraform output -raw tunnel_token>`
- `db-prod.env`: `POSTGRES_USER=ilead`, `POSTGRES_DB=ilead`, `POSTGRES_PASSWORD=<terraform output -raw prod_db_password>`
- `db-staging.env`: `POSTGRES_USER=ilead_staging`, `POSTGRES_DB=ilead_staging`, `POSTGRES_PASSWORD=<terraform output -raw staging_db_password>`
- `prod.env` & `staging.env`: copy env vars/secrets from Cloud Run (`HOST=0.0.0.0`, `PORT=8080`, `GOOGLE_SHEETS_SA_KEY_B64=<base64 of SA JSON>`).

## Step 3: Zero-Downtime 2-Phase Migration Cutover

### Phase 1 — Migrate Backend first (0 seconds downtime)
1. Set `DATABASE_URL` in `/opt/ilead/env/prod.env` temporarily to the **existing Supabase connection string**.
2. Deploy the backend image on OCI:
   ```bash
   /opt/ilead/scripts/deploy-blue-green.sh prod ghcr.io/viethung12062005/ilead-backend:<sha>
   ```
3. Verify `https://api.aivconference.com/api/health` returns `{"ok":true}` and test admin login + R2 upload + SMTP mail.
4. Switch Cloudflare Pages `BACKEND_ORIGIN` to `https://api.aivconference.com`:
   ```bash
   npx wrangler pages secret put BACKEND_ORIGIN --project-name ilead-2027-web
   ```
   Cloud Run and OCI share Supabase during propagation → **0 seconds downtime**!
5. Repeat for staging (`ilead-2027-staging` → `https://api-staging.aivconference.com`).

### Phase 2 — Migrate Database (Supabase → OCI Postgres, <30s write pause)
1. Rehearsal dump/restore from Supabase (port 5432 session mode) into `ilead-db-prod` and verify table row counts.
2. During a low-traffic minute:
   - Temporarily set Cloud Run public invoker off (already unused after Phase 1).
   - Stop `api-prod-*` for ~15–30 seconds (or use PostgreSQL Logical Replication + sequence sync for <5s pause).
   - Take final `pg_dump -Fc` from Supabase, restore cleanly into `ilead-db-prod`, verify row counts & `schema_migrations`.
   - Update `DATABASE_URL=postgres://ilead:<prod_db_password>@db-prod:5432/ilead` in `/opt/ilead/env/prod.env`.
   - Run `/opt/ilead/scripts/deploy-blue-green.sh prod <same_image>` to bring prod live on OCI Postgres.
3. Run `/opt/ilead/scripts/backup-db.sh` immediately to verify off-VM backup to `ilead-2027-db-backups`.

## Rollback

- **Phase 1 rollback**: Set `BACKEND_ORIGIN` back to the Cloud Run `run.app` URL (instant).
- **Phase 2 rollback (before new writes)**: Point `DATABASE_URL` in `prod.env` back to Supabase and run `deploy-blue-green.sh`.

---

## Remote Terraform State on OCI Object Storage ($0 Always-Free)

Matches `smart-hospital-platform`'s `shp-tfstate` setup using OCI's S3-compatible API:

1. Apply once locally so Terraform creates the versioned private bucket `ilead-tfstate`.
2. Create an OCI Customer Secret Key (OCI Console → Identity → My Profile → Customer Secret Keys) and export `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`.
3. Copy `backend.tf.example` to `backend.tf` and migrate local state to the cloud:
   ```bash
   cp backend.tf.example backend.tf
   terraform init -migrate-state
   ```
   After confirming `terraform plan` shows `No changes`, remove local `terraform.tfstate*` backups.

## Consolidating Cloudflare Pages & R2 into `infra/oci/`

To retire the legacy `infra/` Cloud Run stack completely while keeping Cloudflare Pages and R2 managed in Terraform:

1. Set `manage_cloudflare_aux = true` in `infra/oci/terraform.tfvars`.
2. Import the existing live resources (zero downtime, `prevent_destroy = true`):
   ```bash
   terraform import 'cloudflare_pages_project.web[0]' 'be0e9da6fa8c417ba2a0adbfe8aae94a/ilead-2027-web'
   terraform import 'cloudflare_r2_bucket.uploads_prod[0]' 'be0e9da6fa8c417ba2a0adbfe8aae94a/ilead-uploads-dev/default'
   terraform import 'cloudflare_r2_bucket.uploads_staging[0]' 'be0e9da6fa8c417ba2a0adbfe8aae94a/ilead-2027-uploads-staging/default'
   ```
3. Run `terraform plan` to confirm `No changes`, then remove those resources from the legacy `infra/` state (`terraform state rm ...`) before retiring `infra/`.

