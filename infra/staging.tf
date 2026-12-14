# Optional STAGING backend, fully separate from production. Everything here is gated by var.staging_enabled
# (default false: no resources, no plan changes).
#
# Apply order
#   (a) Set staging_enabled=true with staging_secrets EMPTY and apply. This creates the staging Supabase project,
#       the staging R2 bucket, the service account ilead-backend-staging and the generated staging
#       ADMIN_TOKEN / WEBHOOK_SECRET secrets. No Cloud Run service is created yet.
#   (b) Build DATABASE_URL from the new project (Supabase dashboard, connection string; the database password is
#       the staging db password output by Terraform state) and put it in staging_secrets in terraform.tfvars,
#       together with BANK_ACCOUNT_NO, BANK_ACCOUNT_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and optional
#       PAY2S_* demo keys.
#   (c) Apply again. The staging secrets are stored under the ilead-staging- prefix, readable only by the staging
#       service account, and the Cloud Run service ilead-backend-staging is created (needs var.image and
#       DATABASE_URL in staging_secrets).

variable "staging_enabled" {
  type        = bool
  default     = false
  description = "Create the separate staging backend (Supabase project, R2 bucket, service account, secrets, Cloud Run)."
}

variable "staging_secrets" {
  type        = map(string)
  sensitive   = true
  default     = {}
  description = <<-EOT
    Staging secret values (Secret Manager, prefix ilead-staging-). Empty values are skipped.
    Needed: DATABASE_URL, PRIVATE_CONFIG_JSON (same JSON text as production), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
    Optional: PAY2S_* demo keys. ADMIN_TOKEN, WEBHOOK_SECRET and REGION_SECRET are generated.
    Mail (when staging_mail_disabled = false): RESEND_API_KEY when mail_transport = resend; SMTP_PASS (Google App Password) when mail_transport = smtp.
  EOT
}

variable "staging_mail_disabled" {
  type        = bool
  default     = true
  description = "false = staging sends real e-mail (needs RESEND_API_KEY or, with mail_transport = smtp, SMTP_PASS in staging_secrets, plus mail_from). Keep true unless you are testing mail."
}

variable "staging_origins" {
  type    = list(string)
  default = ["https://ilead-2027-staging.pages.dev"]
}

variable "staging_site_url" {
  type    = string
  default = "https://ilead-2027-staging.pages.dev"
}

variable "staging_r2_bucket_name" {
  type    = string
  default = "ilead-2027-uploads-staging"
}

variable "staging_supabase_name" {
  type    = string
  default = "ilead-2027-staging"
}

variable "staging_image" {
  description = "Backend image for the staging service only. Production keeps var.image until it is promoted on purpose."
  type        = string
  default     = ""
}

locals {
  staging_generated = var.staging_enabled ? {
    ADMIN_TOKEN    = random_password.staging_admin[0].result
    WEBHOOK_SECRET = random_password.staging_webhook[0].result
    REGION_SECRET  = random_password.staging_region[0].result
  } : {}
  staging_all_secrets = merge(local.staging_generated, { for k, v in var.staging_secrets : k => v if v != "" })
  staging_secret_keys = var.staging_enabled ? nonsensitive(toset(keys(local.staging_all_secrets))) : toset([])
  staging_service_on  = var.staging_enabled && var.staging_image != "" && contains(nonsensitive(keys(var.staging_secrets)), "DATABASE_URL")
}

resource "random_password" "staging_admin" {
  count   = var.staging_enabled ? 1 : 0
  length  = 40
  special = false
}

resource "random_password" "staging_webhook" {
  count   = var.staging_enabled ? 1 : 0
  length  = 40
  special = false
}

resource "random_password" "staging_region" {
  count   = var.staging_enabled ? 1 : 0
  length  = 40
  special = false
}

resource "random_password" "staging_db" {
  count   = var.staging_enabled ? 1 : 0
  length  = 32
  special = false
}

resource "supabase_project" "staging" {
  count             = var.staging_enabled ? 1 : 0
  organization_id   = var.supabase_org_id
  name              = var.staging_supabase_name
  database_password = random_password.staging_db[0].result
  region            = var.supabase_region
}

resource "cloudflare_r2_bucket" "staging" {
  count      = var.staging_enabled ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = var.staging_r2_bucket_name
  location   = "apac"
}

resource "google_service_account" "staging" {
  count        = var.staging_enabled ? 1 : 0
  project      = google_project.this.project_id
  account_id   = "ilead-backend-staging"
  display_name = "ILEAD backend runtime (staging)"
  depends_on   = [google_project_service.apis]
}

resource "google_secret_manager_secret" "staging" {
  for_each  = local.staging_secret_keys
  project   = google_project.this.project_id
  secret_id = "ilead-staging-${lower(replace(each.value, "_", "-"))}"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "staging" {
  for_each    = local.staging_secret_keys
  secret      = google_secret_manager_secret.staging[each.value].id
  secret_data = local.staging_all_secrets[each.value]
}

resource "google_secret_manager_secret_iam_member" "staging" {
  for_each  = local.staging_secret_keys
  project   = google_project.this.project_id
  secret_id = google_secret_manager_secret.staging[each.value].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.staging[0].email}"
}

resource "google_cloud_run_v2_service" "staging" {
  count               = local.staging_service_on ? 1 : 0
  project             = google_project.this.project_id
  name                = "ilead-backend-staging"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.staging[0].email
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
    containers {
      image = var.staging_image
      resources {
        limits = { cpu = "1", memory = "512Mi" }
      }

      dynamic "env" {
        for_each = {
          NODE_ENV           = "production"
          HOST               = "0.0.0.0"
          TRUST_PROXY        = "true"
          PAY2S_REDIRECT_URL = "${var.staging_site_url}/register"
          MAIL_DISABLED      = tostring(var.staging_mail_disabled)
          MAIL_FROM          = var.mail_from
          MAIL_TRANSPORT     = var.mail_transport
          SMTP_USER          = var.smtp_user
          BANK_CODE          = "TCB"
          SITE_URL           = var.staging_site_url
          ALLOWED_ORIGINS    = join(",", var.staging_origins)
          R2_ACCOUNT_ID      = var.cloudflare_account_id
          R2_BUCKET          = var.staging_r2_bucket_name
          # A separate Sheet for staging so test orders never mix with real ones; the id is not a secret.
          SHEETS_SYNC           = "on"
          SHEETS_SPREADSHEET_ID = "1gV5FhDRAiJlGLAOhrITVSe6YmCFxD6BekYqd1ChwkDY"
        }
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = local.staging_secret_keys
        content {
          name = env.value
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.staging[env.value].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  # Image rollouts are done with gcloud, as for production.
  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_version.staging, google_secret_manager_secret_iam_member.staging]
}

resource "google_cloud_run_v2_service_iam_member" "staging_public" {
  count    = local.staging_service_on ? 1 : 0
  project  = google_project.this.project_id
  location = var.region
  name     = google_cloud_run_v2_service.staging[0].name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

output "staging_backend_url" {
  value = local.staging_service_on ? google_cloud_run_v2_service.staging[0].uri : null
}

output "staging_supabase_ref" {
  value = var.staging_enabled ? supabase_project.staging[0].id : null
}

output "staging_region_secret" {
  value     = var.staging_enabled ? random_password.staging_region[0].result : null
  sensitive = true
}
