output "data_lake_bucket" {
  description = "Set as GCS_BUCKET in the pipeline environment."
  value       = google_storage_bucket.data_lake.name
}

output "datasets" {
  description = "BigQuery dataset IDs, keyed by name."
  value       = { for k, v in google_bigquery_dataset.this : k => v.dataset_id }
}

output "service_accounts" {
  description = "SA emails, for impersonation and Cloud Run deploys."
  value = {
    pipeline  = google_service_account.pipeline.email
    dbt       = google_service_account.dbt.email
    dashboard = google_service_account.dashboard.email
  }
}

output "artifact_registry" {
  description = "Image prefix. Tag images as <this>/<name>:<tag>."
  value       = "${google_artifact_registry_repository.images.location}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}