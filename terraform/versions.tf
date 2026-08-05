terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google",
      version = "~> 6.0"
    }
    # Only for google_service_usage_consumer_quota_override (quotas.tf), which
    # the GA provider does not carry. Everything else stays on `google`.
    google-beta = {
      source  = "hashicorp/google-beta",
      version = "~> 6.0"
    }
  }

  backend "gcs" {
    bucket = "secop2-project-tfstate"
    prefix = "secopr2-elt/dev"
  }
}

provider "google" {
  project = var.project_id
  region  = "us-central1"
}

provider "google-beta" {
  project = var.project_id
  region  = "us-central1"
}