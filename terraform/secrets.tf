resource "google_secret_manager_secret" "socrata_token" {
  secret_id = "socrata-app-token"

  # Let Google pick the storage regions. The alternative, user_managed,
  # pins specific regions and only matters under data-residency rules.
  replication {
    auto {}
  }
}

# Only the pipeline calls the Socrata API. dbt and the dashboard never do.
resource "google_secret_manager_secret_iam_member" "pipeline_reads_token" {
  secret_id = google_secret_manager_secret.socrata_token.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.pipeline.email}"
}