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

locals {
  artifact_registry = join("", [
    "${google_artifact_registry_repository.images.location}-docker.pkg.dev/",
    "${var.project_id}/${google_artifact_registry_repository.images.repository_id}",
  ])
}

# Pull only. Images are pushed by you or by CI, never by the runtime identities.
#
# sa-secop-dashboard is absent from this list on purpose, and NOT because the
# API deploys from source — it deploys from this registry (see cloudrun.tf).
# Cloud Run pulls the image with the Cloud Run Service Agent, not with the
# service identity attached to the revision, so granting the dashboard SA
# artifactregistry.reader would be a binding that never gets used.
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