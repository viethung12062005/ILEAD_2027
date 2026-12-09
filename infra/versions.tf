terraform {
  required_version = ">= 1.6"
  required_providers {
    google     = { source = "hashicorp/google", version = "~> 6.0" }
    cloudflare = { source = "cloudflare/cloudflare", version = "~> 5.0" }
    random     = { source = "hashicorp/random", version = "~> 3.6" }
    supabase   = { source = "supabase/supabase", version = "~> 1.0" }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Budgets need a quota project, which only exists after the project is created.
provider "google" {
  alias                 = "quota"
  project               = var.project_id
  region                = var.region
  user_project_override = true
  billing_project       = var.project_id
}

# Reads CLOUDFLARE_API_TOKEN from the environment.
provider "cloudflare" {}

# Reads SUPABASE_ACCESS_TOKEN from the environment.
provider "supabase" {}
