variable "region" {
  description = "OCI region where the shared VM lives."
  type        = string
  default     = "ap-singapore-1"
}

variable "tenancy_ocid" {
  description = "OCI tenancy OCID."
  type        = string
}

variable "existing_instance_id" {
  description = "OCID of the shared OCI VM (co-hosted with smart-hospital-platform). Read-only: Terraform never modifies or recreates this VM."
  type        = string

  validation {
    condition     = startswith(var.existing_instance_id, "ocid1.instance.")
    error_message = "existing_instance_id must be a valid OCI instance OCID (ocid1.instance.*)."
  }
}

variable "existing_compartment_ocid" {
  description = "Optional existing OCI compartment OCID for ILEAD resources. Leave empty to create a dedicated 'ilead' compartment."
  type        = string
  default     = ""
}

variable "compartment_name" {
  description = "Name of the dedicated OCI compartment when existing_compartment_ocid is empty."
  type        = string
  default     = "ilead"
}

variable "backup_bucket_name" {
  description = "Private OCI Object Storage bucket for off-VM PostgreSQL backups."
  type        = string
  default     = "ilead-2027-db-backups"
}

variable "backup_retention_days" {
  description = "Days before backup objects and old versions are expired."
  type        = number
  default     = 30

  validation {
    condition     = var.backup_retention_days >= 7 && var.backup_retention_days <= 365
    error_message = "backup_retention_days must be between 7 and 365."
  }
}

variable "cloudflare_account_id" {
  description = "Cloudflare Account ID."
  type        = string
}

variable "cloudflare_zone_id" {
  description = "Cloudflare Zone ID for the domain (e.g. aivconference.com)."
  type        = string
}

variable "tunnel_name" {
  description = "Name of the Cloudflare Zero Trust Tunnel for ILEAD on OCI."
  type        = string
  default     = "ilead-2027-oci"
}

variable "prod_api_hostname" {
  description = "Public hostname routed through the Cloudflare Tunnel to the production ILEAD proxy."
  type        = string
  default     = "api.aivconference.com"
}

variable "staging_enabled" {
  description = "Expose staging backend through the same Cloudflare Tunnel."
  type        = bool
  default     = true
}

variable "staging_api_hostname" {
  description = "Public hostname routed through the Cloudflare Tunnel to the staging ILEAD proxy."
  type        = string
  default     = "api-staging.aivconference.com"
}

variable "app_enabled" {
  description = "Expose the onsite app (prod and, if staging_enabled, staging) through the Cloudflare Tunnel."
  type        = bool
  default     = false
}

variable "prod_app_hostname" {
  description = "Public hostname routed through the Cloudflare Tunnel to the production onsite app proxy."
  type        = string
  default     = "app.aivconference.com"
}

variable "staging_app_hostname" {
  description = "Public hostname routed through the Cloudflare Tunnel to the staging onsite app proxy."
  type        = string
  default     = "app-staging.aivconference.com"
}

variable "tfstate_bucket_name" {
  description = "Private versioned OCI Object Storage bucket for remote Terraform state (S3-compatible API)."
  type        = string
  default     = "ilead-tfstate"
}

variable "manage_cloudflare_aux" {
  description = "Manage existing Cloudflare Pages and R2 upload buckets in this stack (import them before enabling)."
  type        = bool
  default     = false
}

variable "pages_project_name" {
  description = "Cloudflare Pages project name for the production web frontend."
  type        = string
  default     = "ilead-2027-web"
}

variable "r2_bucket_prod" {
  description = "Cloudflare R2 bucket name for production uploads."
  type        = string
  default     = "ilead-uploads-dev"
}

variable "r2_bucket_staging" {
  description = "Cloudflare R2 bucket name for staging uploads."
  type        = string
  default     = "ilead-2027-uploads-staging"
}

variable "tags" {
  description = "Extra freeform tags applied to OCI resources."
  type        = map(string)
  default     = {}
}
