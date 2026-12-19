mock_provider "oci" {}
mock_provider "cloudflare" {}
mock_provider "random" {}

variables {
  region                = "ap-singapore-1"
  tenancy_ocid          = "ocid1.tenancy.oc1..example"
  existing_instance_id  = "ocid1.instance.oc1.ap-singapore-1.example"
  cloudflare_account_id = "acc1234567890"
  cloudflare_zone_id    = "zone1234567890"
  prod_api_hostname     = "api.aivconference.com"
  staging_enabled       = true
  staging_api_hostname  = "api-staging.aivconference.com"
}

run "plan_prod_and_staging" {
  command = plan

  assert {
    condition     = length(oci_identity_compartment.ilead) == 1
    error_message = "Expected dedicated ilead compartment when existing_compartment_ocid is empty."
  }

  assert {
    condition     = length(cloudflare_dns_record.staging_api) == 1
    error_message = "Expected staging DNS record when staging_enabled is true."
  }

  assert {
    condition     = length(local.tunnel_ingress) == 3
    error_message = "Expected 3 ingress rules (prod, staging, catch-all 404)."
  }

  assert {
    condition     = local.tunnel_ingress[0].hostname == "api.aivconference.com" && local.tunnel_ingress[0].service == "http://proxy:8080"
    error_message = "Expected prod ingress rule to point to http://proxy:8080."
  }

  assert {
    condition     = local.tunnel_ingress[1].hostname == "api-staging.aivconference.com" && local.tunnel_ingress[1].service == "http://proxy:8081"
    error_message = "Expected staging ingress rule to point to http://proxy:8081."
  }
}

run "plan_prod_only_reused_compartment" {
  command = plan

  variables {
    existing_compartment_ocid = "ocid1.compartment.oc1..existing"
    staging_enabled           = false
  }

  assert {
    condition     = length(oci_identity_compartment.ilead) == 0
    error_message = "Expected no new compartment when existing_compartment_ocid is provided."
  }

  assert {
    condition     = length(cloudflare_dns_record.staging_api) == 0
    error_message = "Expected no staging DNS record when staging_enabled is false."
  }

  assert {
    condition     = length(local.tunnel_ingress) == 2
    error_message = "Expected 2 ingress rules (prod + catch-all 404)."
  }
}
