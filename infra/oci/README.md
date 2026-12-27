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

The VM is reached through an OCI Managed SSH Bastion session (see [Access the VM](#access-the-vm)), not public SSH. Package `infra/oci/runtime/` into `/tmp/ilead-oci-bundle.tar.gz`, upload it with `bash infra/oci/runtime/scripts/upload-bundle-bastion.sh [bundle] [remote-path]`, unpack it on the VM (e.g. into `/tmp/ilead-runtime`) and run:

```bash
bash /tmp/ilead-runtime/scripts/bootstrap-vm.sh
```

Populate the secret env files under `/opt/ilead/env/` (all `chmod 600`):
- `tunnel.env`: `TUNNEL_TOKEN=<terraform output -raw tunnel_token>`
- `db-prod.env`: `POSTGRES_USER=ilead`, `POSTGRES_DB=ilead`, `POSTGRES_PASSWORD=<terraform output -raw prod_db_password>`
- `db-staging.env`: `POSTGRES_USER=ilead_staging`, `POSTGRES_DB=ilead_staging`, `POSTGRES_PASSWORD=<terraform output -raw staging_db_password>`
- `prod.env` & `staging.env`: copy env vars/secrets from Cloud Run (`HOST=0.0.0.0`, `PORT=8080`, `GOOGLE_SHEETS_SA_KEY_B64=<base64 of SA JSON>`).

Fees, deadlines and fines live in `PRIVATE_CONFIG_JSON` inside `prod.env` and `staging.env`. To change them follow [PRIVATE_CONFIG_RUNBOOK.md](PRIVATE_CONFIG_RUNBOOK.md); do not edit the files by hand.

## Access the VM

The VM has no public SSH. `runtime/scripts/ilead-vm.sh` finds the ACTIVE OCI Bastion, then calls the vendored `runtime/scripts/oci-bastion-ssh.sh` (copied from smart-hospital-platform `tools/ops/oci-bastion-ssh.sh`; update it by copying, do not fork it). It creates a Managed SSH session or reuses an ACTIVE one. It needs the `oci` CLI configured and an SSH key (`~/.ssh/id_ed25519` or `id_rsa`). The OS user is `shpops`.

```bash
bash infra/oci/runtime/scripts/ilead-vm.sh                   # interactive login
bash infra/oci/runtime/scripts/ilead-vm.sh -- 'docker ps'    # run one command and return
```

- A session lives at most 10800 s (3 h). Running the script again reuses the ACTIVE session or makes a new one.
- Use `tmux` on the VM for long jobs, because an open connection drops when the session expires.
- Overrides (environment variables): `OCI_REGION` (default `ap-singapore-1`), `OCI_INSTANCE_OCID`, `OCI_BASTION_OCID` (skips the bastion lookup), `OCI_SSH_USER`, `OCI_SSH_KEY`. Example: `OCI_SSH_KEY=~/.ssh/other bash infra/oci/runtime/scripts/ilead-vm.sh`.
- The instance and bastion OCIDs are identifiers, not secrets; access is controlled by OCI IAM and your SSH key.
- To upload the bundle, use `upload-bundle-bastion.sh` (Step 2).

### Delete a registration (production)

Use this only for a registration that must disappear completely (test or duplicate data). Prefer cancelling a real one in the admin. Log in first with `ilead-vm.sh`; the commands below run on the VM (replace `ILD-XXXX`). Take a backup:

```bash
/opt/ilead/scripts/backup-db.sh
```

Preview what will be removed (replace `ILD-XXXX` everywhere):

```bash
docker exec -i ilead-db-prod psql -U ilead -d ilead <<'SQL'
SELECT code, email, status, amount FROM registrations WHERE code = 'ILD-XXXX';
SELECT 'registration_attachments', count(*) FROM registration_attachments WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_adjustments', count(*) FROM registration_adjustments WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_member_payments', count(*) FROM registration_member_payments WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_members', count(*) FROM registration_members WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_files', count(*) FROM registration_files WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_edits', count(*) FROM registration_edits WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_status_log', count(*) FROM registration_status_log WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'registration_forms', count(*) FROM registration_forms WHERE registration_code = 'ILD-XXXX'
UNION ALL SELECT 'payments', count(*) FROM payments WHERE registration_code = 'ILD-XXXX';
SELECT object_key FROM registration_files WHERE registration_code = 'ILD-XXXX';
SELECT storage_key FROM registration_attachments WHERE registration_code = 'ILD-XXXX' AND storage_key IS NOT NULL;
SQL
```

If the preview is the right registration, delete in one transaction, child tables first (`registration_attachments` references `registration_adjustments`, so it goes before it):

```bash
docker exec -i ilead-db-prod psql -U ilead -d ilead -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DELETE FROM registration_attachments      WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_adjustments      WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_member_payments  WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_members          WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_files            WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_edits            WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_status_log       WHERE registration_code = 'ILD-XXXX';
DELETE FROM registration_forms            WHERE registration_code = 'ILD-XXXX';
DELETE FROM payments                      WHERE registration_code = 'ILD-XXXX';
DELETE FROM registrations                 WHERE code = 'ILD-XXXX';
COMMIT;
SQL
```

`payments` has a `registration_code` column but no foreign key; it is deleted too so no bank transaction points at a missing registration (skip that line if you want to keep the bank record). Follow-up (not done by the SQL): delete the uploaded files in Cloudflare R2 (the `object_key` / `storage_key` values listed by the preview), and remove the registration's row from the Google Sheet, because the sheet sync is one-way and a delete only marks the sync log dirty.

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

Uses Terraform's native `oci` backend (Terraform >= 1.12) with built-in state locking — reads `~/.oci/config` directly, no Customer Secret Key or S3 workaround needed:

1. Apply once locally so Terraform creates the versioned private bucket `ilead-tfstate`.
2. Copy `backend.tf.example` to `backend.tf` and migrate local state to the cloud:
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

---

## Onsite App Runtime (`app.aivconference.com`)

The onsite PWA + API runs as a separate Compose stack (`infra/oci/runtime/app/`) on the same `ilead-net` network with its own blue/green containers, canary Nginx proxy (`app-prod-proxy` / `app-staging-proxy`), and least-privilege PostgreSQL role `ilead_app` (see `design/app/RELEASE.md`).

1. **Expose hostnames in Terraform**: set `app_enabled = true` in `infra/oci/terraform.tfvars` and apply to add Cloudflare Tunnel ingress and DNS for `app.aivconference.com` (and `app-staging.aivconference.com` when `staging_enabled = true`).
2. **Prepare the VM**: nothing by hand. Before every release the workflow runs `provision.sh` of the released commit on the VM. It installs the runtime files, makes the database password and web push keys on first use (they never leave the VM), and refreshes the rights of `ilead_app`. Staging also gets invented people while its app database is empty. Mail, spreadsheet and bank account are added by hand to `/opt/ilead/app/env/{prod,staging}.env`; existing values are never replaced.
3. **Canary releases & drills**:
   ```bash
   /opt/ilead/app/scripts/release.sh prod start <image@sha256:...> <version>
   /opt/ilead/app/scripts/release.sh prod status | promote | abort [reason] | rollback
   /opt/ilead/app/scripts/restore-drill.sh /opt/shp/ilead/backups/<file>.dump
   ```
   Automated deploys via `.github/workflows/deploy-app.yml` stay disabled until repository variable `APP_DEPLOY_ENABLED` is set to `true`. Production additionally waits for a reviewer of the `production` environment. Set `APP_PROD_LIVE` to `true` after the first production release to start the uptime check.
