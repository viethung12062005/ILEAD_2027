# ILEAD 2027 runtime on the shared OCI Always-Free Ampere A1 VM (co-hosted with smart-hospital-platform).
#
# Design principles:
#   1. Shared VM is referenced read-only (`data.oci_core_instance.shared`): this stack never modifies, stops, or recreates it.
#   2. Zero host ports opened on the VM: ingress is exclusively through a Cloudflare Zero Trust Tunnel (`cloudflared`)
#      so SHP's k3d cluster on host ports 80/443 is completely untouched.
#   3. Dedicated OCI compartment + private Object Storage backup bucket with Instance Principal auth (no static OCI keys on the VM).

locals {
  create_compartment = var.existing_compartment_ocid == ""
  compartment_id     = local.create_compartment ? oci_identity_compartment.ilead[0].id : var.existing_compartment_ocid
  tags               = merge(var.tags, { project = "ilead-2027", managed_by = "terraform" })

  tunnel_secret_b64 = base64encode(random_password.tunnel_secret.result)
  tunnel_cname      = "${cloudflare_zero_trust_tunnel_cloudflared.ilead.id}.cfargotunnel.com"

  tunnel_ingress = concat(
    [
      {
        hostname = var.prod_api_hostname
        service  = "http://proxy:8080"
      }
    ],
    var.staging_enabled ? [
      {
        hostname = var.staging_api_hostname
        service  = "http://proxy:8081"
      }
    ] : [],
    var.app_enabled ? [
      {
        hostname = var.prod_app_hostname
        service  = "http://app-prod-proxy:8080"
      }
    ] : [],
    var.app_enabled && var.staging_enabled ? [
      {
        hostname = var.staging_app_hostname
        service  = "http://app-staging-proxy:8080"
      }
    ] : [],
    [
      {
        service = "http_status:404"
      }
    ]
  )
}

# ---------------------------------------------------------------- Shared OCI VM (read-only)

data "oci_core_instance" "shared" {
  instance_id = var.existing_instance_id
}

data "oci_objectstorage_namespace" "this" {
  compartment_id = var.tenancy_ocid
}

# ---------------------------------------------------------------- Isolated OCI Compartment

resource "oci_identity_compartment" "ilead" {
  count          = local.create_compartment ? 1 : 0
  compartment_id = var.tenancy_ocid
  name           = var.compartment_name
  description    = "ILEAD 2027 resources (isolated from SHP; shares Always-Free Ampere VM)"
  freeform_tags  = local.tags
}

# ---------------------------------------------------------------- Remote Terraform State Bucket (Always-Free Object Storage)

resource "oci_objectstorage_bucket" "tfstate" {
  compartment_id = local.compartment_id
  namespace      = data.oci_objectstorage_namespace.this.namespace
  name           = var.tfstate_bucket_name
  access_type    = "NoPublicAccess"
  versioning     = "Enabled"
  freeform_tags  = local.tags

  lifecycle {
    prevent_destroy = true
  }
}

# ---------------------------------------------------------------- Off-VM PostgreSQL Backups (Always-Free Object Storage)

resource "oci_objectstorage_bucket" "backups" {
  compartment_id = local.compartment_id
  namespace      = data.oci_objectstorage_namespace.this.namespace
  name           = var.backup_bucket_name
  access_type    = "NoPublicAccess"
  versioning     = "Enabled"
  freeform_tags  = local.tags
}

resource "oci_identity_policy" "objectstorage_lifecycle" {
  compartment_id = local.compartment_id
  name           = "ilead-objectstorage-lifecycle"
  description    = "Allow OCI Object Storage service to expire old ILEAD DB backups"
  freeform_tags  = local.tags

  statements = [
    "Allow service objectstorage-${var.region} to manage object-family in compartment id ${local.compartment_id}",
  ]
}

resource "oci_objectstorage_object_lifecycle_policy" "backups" {
  namespace  = data.oci_objectstorage_namespace.this.namespace
  bucket     = oci_objectstorage_bucket.backups.name
  depends_on = [oci_identity_policy.objectstorage_lifecycle]

  dynamic "rules" {
    for_each = toset(["objects", "previous-object-versions"])
    content {
      name        = "ilead-expire-${rules.key}"
      action      = "DELETE"
      is_enabled  = true
      time_amount = var.backup_retention_days
      time_unit   = "DAYS"
      target      = rules.key
    }
  }
}

# Instance Principal access so the shared VM can upload pg_dump archives with zero static OCI API keys.
resource "oci_identity_dynamic_group" "ilead_vm" {
  compartment_id = var.tenancy_ocid
  name           = "ilead-shared-vm"
  description    = "Shared OCI VM instance principal for ILEAD off-VM DB backups"
  matching_rule  = "instance.id = '${var.existing_instance_id}'"
  freeform_tags  = local.tags
}

resource "oci_identity_policy" "ilead_vm_backups" {
  compartment_id = local.compartment_id
  name           = "ilead-vm-backups"
  description    = "Allow the shared OCI VM to read/write ILEAD PostgreSQL backup objects only"
  freeform_tags  = local.tags

  statements = [
    "Allow dynamic-group ${oci_identity_dynamic_group.ilead_vm.name} to read buckets in compartment id ${local.compartment_id}",
    "Allow dynamic-group ${oci_identity_dynamic_group.ilead_vm.name} to manage objects in compartment id ${local.compartment_id} where target.bucket.name='${oci_objectstorage_bucket.backups.name}'",
  ]
}

# ---------------------------------------------------------------- Cloudflare Zero Trust Tunnel + DNS

resource "random_password" "tunnel_secret" {
  length  = 64
  special = false
}

resource "random_password" "prod_db" {
  length  = 32
  special = false
}

resource "random_password" "staging_db" {
  count   = var.staging_enabled ? 1 : 0
  length  = 32
  special = false
}

resource "cloudflare_zero_trust_tunnel_cloudflared" "ilead" {
  account_id    = var.cloudflare_account_id
  name          = var.tunnel_name
  config_src    = "cloudflare"
  tunnel_secret = local.tunnel_secret_b64
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "ilead" {
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.ilead.id

  config = {
    ingress = local.tunnel_ingress
  }
}

resource "cloudflare_dns_record" "prod_api" {
  zone_id = var.cloudflare_zone_id
  name    = var.prod_api_hostname
  type    = "CNAME"
  content = local.tunnel_cname
  proxied = true
  ttl     = 1
}

resource "cloudflare_dns_record" "staging_api" {
  count   = var.staging_enabled ? 1 : 0
  zone_id = var.cloudflare_zone_id
  name    = var.staging_api_hostname
  type    = "CNAME"
  content = local.tunnel_cname
  proxied = true
  ttl     = 1
}

resource "cloudflare_dns_record" "prod_app" {
  count   = var.app_enabled ? 1 : 0
  zone_id = var.cloudflare_zone_id
  name    = var.prod_app_hostname
  type    = "CNAME"
  content = local.tunnel_cname
  proxied = true
  ttl     = 1
}

resource "cloudflare_dns_record" "staging_app" {
  count   = var.app_enabled && var.staging_enabled ? 1 : 0
  zone_id = var.cloudflare_zone_id
  name    = var.staging_app_hostname
  type    = "CNAME"
  content = local.tunnel_cname
  proxied = true
  ttl     = 1
}
