output "shared_instance_id" {
  description = "OCID of the shared OCI VM (read-only)."
  value       = data.oci_core_instance.shared.id
}

output "shared_instance_state" {
  description = "Current lifecycle state of the shared OCI VM."
  value       = data.oci_core_instance.shared.state
}

output "compartment_id" {
  description = "OCI compartment holding ILEAD resources."
  value       = local.compartment_id
}

output "objectstorage_namespace" {
  description = "OCI Object Storage namespace."
  value       = data.oci_objectstorage_namespace.this.namespace
}

output "tfstate_bucket_name" {
  description = "Private versioned OCI Object Storage bucket for remote Terraform state."
  value       = oci_objectstorage_bucket.tfstate.name
}

output "backup_bucket_name" {
  description = "Private OCI Object Storage bucket for off-VM DB backups."
  value       = oci_objectstorage_bucket.backups.name
}

output "tunnel_id" {
  description = "Cloudflare Tunnel UUID."
  value       = cloudflare_zero_trust_tunnel_cloudflared.ilead.id
}

output "prod_api_url" {
  description = "Production API origin to set as BACKEND_ORIGIN on Cloudflare Pages (ilead-2027-web)."
  value       = "https://${var.prod_api_hostname}"
}

output "staging_api_url" {
  description = "Staging API origin to set as BACKEND_ORIGIN on Cloudflare Pages (ilead-2027-staging)."
  value       = var.staging_enabled ? "https://${var.staging_api_hostname}" : null
}

output "prod_app_url" {
  description = "Production onsite app URL when app_enabled is true."
  value       = var.app_enabled ? "https://${var.prod_app_hostname}" : null
}

output "staging_app_url" {
  description = "Staging onsite app URL when app_enabled and staging_enabled are true."
  value       = var.app_enabled && var.staging_enabled ? "https://${var.staging_app_hostname}" : null
}

output "tunnel_token" {
  description = "TUNNEL_TOKEN for cloudflared (store in /opt/ilead/env/tunnel.env, mode 600)."
  sensitive   = true
  value = base64encode(jsonencode({
    a = var.cloudflare_account_id
    t = cloudflare_zero_trust_tunnel_cloudflared.ilead.id
    s = local.tunnel_secret_b64
  }))
}

output "prod_db_password" {
  description = "Generated PostgreSQL password for production on OCI."
  sensitive   = true
  value       = random_password.prod_db.result
}

output "staging_db_password" {
  description = "Generated PostgreSQL password for staging on OCI."
  sensitive   = true
  value       = var.staging_enabled ? random_password.staging_db[0].result : null
}
