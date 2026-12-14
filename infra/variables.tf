variable "project_id" {
  type        = string
  description = "Google Cloud project id to create (globally unique), for example ilead-2027-prod."
}

variable "billing_account" {
  type        = string
  description = "Billing account id, format XXXXXX-XXXXXX-XXXXXX (see `gcloud billing accounts list`)."
}

variable "region" {
  type    = string
  default = "asia-southeast1"
}

variable "image" {
  type        = string
  default     = ""
  description = "Backend image. Empty on the first run; deploy.sh fills it after building."
}

variable "cloudflare_account_id" {
  type = string
}

variable "pages_project_name" {
  type    = string
  default = "ilead-2027"
}

variable "r2_bucket_name" {
  type    = string
  default = "ilead-2027-uploads"
}

variable "custom_origins" {
  type        = list(string)
  default     = []
  description = "Extra web origins allowed by CORS, for example [\"https://ileadvietnam.com\"]."
}

variable "site_url" {
  type        = string
  default     = ""
  description = "Public site URL used in e-mails. Empty = the pages.dev address."
}

variable "mail_from" {
  type    = string
  default = ""
}

variable "bank_account_name" {
  type        = string
  default     = "CONG TY TNHH XA HOI AIESEC VIET NAM"
  description = "Optional payment account holder displayed in payment e-mails (not secret)."
}

variable "staging_bank_account_name" {
  type        = string
  default     = "CONG TY TNHH XA HOI AIESEC VIET NAM"
  description = "Optional staging payment account holder displayed in payment e-mails (not secret)."
}

variable "mail_disabled" {
  type        = bool
  default     = false
  description = "true = the backend sends no e-mail at all (MAIL_DISABLED); the mail provider secret (RESEND_API_KEY or SMTP_PASS) and MAIL_FROM are then not required."
}

# Shared by staging and production (one root module: a variable can be declared only once).
variable "mail_transport" {
  type        = string
  default     = "resend"
  description = "E-mail provider for the backend: resend (needs RESEND_API_KEY in secrets / staging_secrets) or smtp (Gmail SMTP: needs smtp_user, SMTP_PASS in secrets / staging_secrets and MAIL_FROM equal to smtp_user)."

  validation {
    condition     = contains(["resend", "smtp"], var.mail_transport)
    error_message = "mail_transport must be \"resend\" or \"smtp\"."
  }
}

variable "smtp_user" {
  type        = string
  default     = ""
  description = "Gmail address used to log in to SMTP when mail_transport = smtp. Plain env var (SMTP_USER), not a secret. Must equal mail_from."
}

variable "budget_units" {
  type        = number
  default     = 130000
  description = "Monthly alert threshold in the billing account currency (0 disables). 130000 is about 5 USD when the account is in VND."
}

variable "budget_currency" {
  type        = string
  default     = "VND"
  description = "Must equal the billing account currency (VND for Vietnam accounts)."
}

variable "secrets" {
  type        = map(string)
  sensitive   = true
  default     = {}
  description = <<-EOT
    Secret values stored in Secret Manager and mounted as environment variables. Empty values are skipped.
    Needed: DATABASE_URL, PRIVATE_CONFIG_JSON (the fees and fee policy as one JSON text, see backend/private-config.example.json; production refuses to start without it), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
    Needed only when e-mail is on: RESEND_API_KEY when mail_transport = resend; SMTP_PASS (Google App Password) when mail_transport = smtp. BANK_ACCOUNT_NO is optional.
    Optional: IDG_BANK_ACCOUNT_NO, IDG_BANK_BENEFICIARY, IDG_BANK_REFERENCE.
    ADMIN_TOKEN, WEBHOOK_SECRET and REGION_SECRET are generated when you do not set them (read REGION_SECRET with `terraform output -raw region_secret` and set the same value as the Pages secret).
  EOT
}

variable "supabase_org_id" {
  type        = string
  default     = ""
  description = "Supabase organization slug. deploy.sh fills it in from the API when empty."
}

variable "supabase_region" {
  type    = string
  default = "ap-southeast-1"
}

variable "secrets_from_script" {
  type        = map(string)
  sensitive   = true
  default     = {}
  description = "Filled by deploy.sh (DATABASE_URL). Do not set by hand."
}

variable "create_r2_bucket" {
  type        = bool
  default     = true
  description = "Set false to reuse an existing R2 bucket named r2_bucket_name."
}
