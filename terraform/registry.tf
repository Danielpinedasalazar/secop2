resource "google_artifact_registry_repository" "images" {
  location      = "us-central1" # same region as everything else
  repository_id = "secop"
  format        = "DOCKER"
  description   = "Container images for the SECOP II ELT pipeline."

  # Every rebuild orphans the previous image's layers as untagged blobs.
  # Without a cleanup policy the repo grows without bound — same class of
  # problem as the raw partition expiry.
  cleanup_policies {
    id     = "delete-untagged"
    action = "DELETE"
    condition {
      tag_state  = "UNTAGGED"
      older_than = "2592000s" # 30 days
    }
  }
}

# Pull only. Images are pushed by you or by CI, never by the runtime identities.
# The dashboard is excluded — it deploys from source, not from this registry.
resource "google_artifact_registry_repository_iam_member" "pullers" {
  for_each = toset([
    google_service_account.pipeline.email,
    google_service_account.dbt.email,
  ])

  location   = google_artifact_registry_repository.images.location
  repository = google_artifact_registry_repository.images.name
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${each.value}"
}