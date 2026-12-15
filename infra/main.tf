locals {
  apis = [
    "run.googleapis.com",
    "cloudbuild.googleapis.com",
    "artifactregistry.googleapis.com",
    "secretmanager.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "iam.googleapis.com",
  ]

  pages_origin = "https://${var.pages_project_name}.pages.dev"
  origins      = distinct(concat([local.pages_origin], var.custom_origins))
  site_url     = var.site_url != "" ? var.site_url : local.pages_origin

  generated = {
    ADMIN_TOKEN   = random_password.admin.result
    REGION_SECRET = random_password.region.result
  }
  all_secrets = merge(local.generated, { for k, v in merge(var.secrets, var.secrets_from_script) : k => v if v != "" })
  secret_keys = nonsensitive(toset(keys(local.all_secrets)))
}

resource "random_password" "admin" {
  length  = 40
  special = false
}

# Signs the audience header (vn | intl) between the Cloudflare Pages Function and the backend. Set the same value as the REGION_SECRET Pages secret.
resource "random_password" "region" {
  length  = 40
  special = false
}

# ---------- Supabase Postgres (free plan) ----------
resource "random_password" "db" {
  length  = 32
  special = false
}

resource "supabase_project" "db" {
  organization_id   = var.supabase_org_id
  name              = "ilead-2027"
  database_password = random_password.db.result
  region            = var.supabase_region
}

# ---------- Google Cloud project ----------
resource "google_project" "this" {
  project_id      = var.project_id
  name            = var.project_id
  billing_account = var.billing_account
  deletion_policy = "PREVENT"

  # The project already sits in an organisation that this config does not manage; never move it from here.
  lifecycle {
    ignore_changes = [org_id, folder_id]
  }
}

resource "google_project_service" "apis" {
  for_each           = toset(local.apis)
  project            = google_project.this.project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "backend" {
  project       = google_project.this.project_id
  location      = var.region
  repository_id = "ilead"
  format        = "DOCKER"
  depends_on    = [google_project_service.apis]
}

resource "google_service_account" "runtime" {
  project      = google_project.this.project_id
  account_id   = "ilead-backend"
  display_name = "ILEAD backend runtime"
  depends_on   = [google_project_service.apis]
}

resource "google_secret_manager_secret" "s" {
  for_each  = local.secret_keys
  project   = google_project.this.project_id
  secret_id = "ilead-${lower(replace(each.value, "_", "-"))}"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "s" {
  for_each    = local.secret_keys
  secret      = google_secret_manager_secret.s[each.value].id
  secret_data = local.all_secrets[each.value]
}

resource "google_secret_manager_secret_iam_member" "runtime" {
  for_each  = local.secret_keys
  project   = google_project.this.project_id
  secret_id = google_secret_manager_secret.s[each.value].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime.email}"
}

# The shared OC Google account (Gmail sending, later Drive). These three secrets are created by hand in Secret Manager so their
# values never pass through Terraform state; Terraform only reads their names, lets the runtime account read them, and maps them to env.
locals {
  google_secrets = {
    GOOGLE_CLIENT_ID     = "ilead-google-client-id"
    GOOGLE_CLIENT_SECRET = "ilead-google-client-secret"
    GOOGLE_REFRESH_TOKEN = "ilead-google-refresh-token"
  }
}

data "google_secret_manager_secret" "google" {
  for_each  = local.google_secrets
  project   = google_project.this.project_id
  secret_id = each.value
}

resource "google_secret_manager_secret_iam_member" "google" {
  for_each  = local.google_secrets
  project   = google_project.this.project_id
  secret_id = data.google_secret_manager_secret.google[each.key].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime.email}"
}

# ---------- Deployer used by the GitHub "Deploy" button ----------
resource "google_service_account" "deployer" {
  project      = google_project.this.project_id
  account_id   = "github-deployer"
  display_name = "GitHub deploy workflow"
  depends_on   = [google_project_service.apis]
}

resource "google_project_iam_member" "deployer" {
  for_each = toset([
    "roles/run.admin",
    "roles/cloudbuild.builds.editor",
    "roles/artifactregistry.writer",
    "roles/storage.admin",
    "roles/iam.serviceAccountUser",
    "roles/serviceusage.serviceUsageConsumer",
    "roles/logging.viewer", # gcloud builds submit streams the build log
  ])
  project = google_project.this.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.deployer.email}"
}

# Cloud Build runs as the default compute account in new projects.
resource "google_project_iam_member" "build" {
  for_each = toset(["roles/cloudbuild.builds.builder", "roles/artifactregistry.writer", "roles/logging.logWriter"])
  project  = google_project.this.project_id
  role     = each.value
  member   = "serviceAccount:${google_project.this.number}-compute@developer.gserviceaccount.com"
}

resource "google_service_account_key" "deployer" {
  service_account_id = google_service_account.deployer.name
}

# ---------- Cloud Run (only once an image exists) ----------
resource "google_cloud_run_v2_service" "backend" {
  count               = var.image == "" ? 0 : 1
  project             = google_project.this.project_id
  name                = "ilead-backend"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.runtime.email
    scaling {
      # One instance stays up with CPU always on: the Google Sheets worker runs on a timer
      # inside the backend and must not be frozen or scaled away between requests.
      min_instance_count = 1
      max_instance_count = 3
    }
    containers {
      image = var.image
      resources {
        limits   = { cpu = "1", memory = "512Mi" }
        cpu_idle = false
      }

      dynamic "env" {
        for_each = {
          NODE_ENV          = "production"
          HOST              = "0.0.0.0"
          TRUST_PROXY       = "true"
          BANK_CODE         = "TCB"
          BANK_ACCOUNT_NAME = var.bank_account_name
          SITE_URL          = local.site_url
          ALLOWED_ORIGINS   = join(",", local.origins)
          MAIL_FROM         = var.mail_from
          MAIL_DISABLED     = tostring(var.mail_disabled)
          MAIL_TRANSPORT    = var.mail_transport
          SMTP_USER         = var.smtp_user
          R2_ACCOUNT_ID     = var.cloudflare_account_id
          R2_BUCKET         = var.r2_bucket_name
          # One-way copy of registrations to the OC Google Sheet. The id is not a secret; the token comes from the runtime service account.
          SHEETS_SYNC           = "on"
          SHEETS_SPREADSHEET_ID = "16s6RH2t_nNsCy1iWQffw3vgsiLRTayWkWMCBWhJmr1c"
        }
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = setsubtract(local.secret_keys, toset(["BANK_ACCOUNT_NAME"]))
        content {
          name = env.value
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }

      dynamic "env" {
        for_each = local.google_secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = data.google_secret_manager_secret.google[env.key].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  # The deploy workflow rolls out new images with gcloud; Terraform must not roll them back.
  # `scaling` is the service-level block: Cloud Run returns it as zeros, so ignoring it keeps the plan clean.
  # The instance counts that matter are in template[0].scaling above.
  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version, scaling]
  }

  depends_on = [google_secret_manager_secret_version.s, google_secret_manager_secret_iam_member.runtime, google_secret_manager_secret_iam_member.google]
}

# The API is public (delegates call it from the browser); the app has its own admin token and rate limits.
resource "google_cloud_run_v2_service_iam_member" "public" {
  count    = var.image == "" ? 0 : 1
  project  = google_project.this.project_id
  location = var.region
  name     = google_cloud_run_v2_service.backend[0].name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ---------- Budget alert ----------
resource "google_billing_budget" "this" {
  provider        = google.quota
  count           = var.budget_units > 0 ? 1 : 0
  billing_account = var.billing_account
  display_name    = "ilead-monthly"
  amount {
    specified_amount {
      currency_code = var.budget_currency
      units         = tostring(var.budget_units)
    }
  }
  threshold_rules { threshold_percent = 0.5 }
  threshold_rules { threshold_percent = 0.9 }
  threshold_rules { threshold_percent = 1.0 }
  depends_on = [google_project_service.apis]
}

# ---------- Cloudflare: R2 bucket (private) and Pages project ----------
resource "cloudflare_r2_bucket" "uploads" {
  count      = var.create_r2_bucket ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = var.r2_bucket_name
  location   = "apac"
}

resource "cloudflare_pages_project" "web" {
  account_id        = var.cloudflare_account_id
  name              = var.pages_project_name
  production_branch = "main"
}
