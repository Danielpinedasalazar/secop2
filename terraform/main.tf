resource "google_storage_bucket" "data_lake" {
  name     = "secop2-project-secop-lake"
  location = "us-central1"

  force_destroy = true

  uniform_bucket_level_access = true

  public_access_prevention = "enforced"

  versioning {
    enabled = "false"
  }
}