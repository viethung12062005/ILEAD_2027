terraform {
  required_version = ">= 1.7.0"

  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

# OCI credentials come from ~/.oci/config or standard OCI_* environment variables.
provider "oci" {
  region = var.region
}

# Reads CLOUDFLARE_API_TOKEN from the environment (needs Account:Cloudflare Tunnel:Edit + Zone:DNS:Edit).
provider "cloudflare" {}
