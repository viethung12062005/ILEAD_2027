output "backend_url" {
  value = var.image == "" ? "" : google_cloud_run_v2_service.backend[0].uri
}

output "web_url" {
  value = local.pages_origin
}

output "image_repository" {
  value = "${var.region}-docker.pkg.dev/${var.project_id}/ilead/backend"
}

output "admin_token" {
  value     = random_password.admin.result
  sensitive = true
}

output "pages_project" {
  value = var.pages_project_name
}

output "cloudflare_account_id" {
  value = var.cloudflare_account_id
}

output "deployer_key" {
  value     = base64decode(google_service_account_key.deployer.private_key)
  sensitive = true
}

output "region" {
  value = var.region
}

output "supabase_ref" {
  value = supabase_project.db.id
}

output "db_password" {
  value     = random_password.db.result
  sensitive = true
}

output "region_secret" {
  value     = random_password.region.result
  sensitive = true
}
