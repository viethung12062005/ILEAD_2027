# Auxiliary Cloudflare resources still used by ILEAD 2027 on OCI (Pages frontend + R2 upload buckets).
# Enabled once imported from the legacy infra/ stack (set manage_cloudflare_aux = true in terraform.tfvars).
# All resources set prevent_destroy = true to protect live production traffic and delegate uploads.

resource "cloudflare_pages_project" "web" {
  count             = var.manage_cloudflare_aux ? 1 : 0
  account_id        = var.cloudflare_account_id
  name              = var.pages_project_name
  production_branch = "main"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket" "uploads_prod" {
  count      = var.manage_cloudflare_aux ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = var.r2_bucket_prod
  location   = "apac"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket" "uploads_staging" {
  count      = var.manage_cloudflare_aux && var.staging_enabled ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = var.r2_bucket_staging
  location   = "apac"

  lifecycle {
    prevent_destroy = true
  }
}
