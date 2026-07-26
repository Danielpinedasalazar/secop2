terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google",
      version = "~> 6.0"
    }
  }

  backend "gcs" {
    bucket = "secop2-project-tfstate"
    prefix = "secopr2-elt/dev"
  }
}

provider "google" {
  project = "secop2-project"
  region  = "us-central1"
}