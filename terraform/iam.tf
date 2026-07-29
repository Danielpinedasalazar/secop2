# ---------------------------------------------------------------------------
# Identities
# ---------------------------------------------------------------------------
resource "google_service_account" "pipeline" {
  account_id   = "sa-secop-pipeline"
  display_name = "SECOP ELT - extraction and load"
  description  = "Writes NDJSON to GCS, loads it into the raw dataset."
}

resource "google_service_account" "dbt" {
  account_id   = "sa-secop-dbt"
  display_name = "SECOP ELT - transformations"
  description  = "Reads raw, writes staging and marts."
}

resource "google_service_account" "dashboard" {
  account_id   = "sa-secop-dashboard"
  display_name = "SECOP ELT - dashboard API"
  description  = "Read-only on marts. Internet-facing, so scoped tightly."
}

# ---------------------------------------------------------------------------
# GCS — bucket-scoped
# ---------------------------------------------------------------------------
# Only the pipeline writes files. dbt never touches GCS: BigQuery reads the
# loaded tables, not the objects. No binding for dbt is deliberate.
resource "google_storage_bucket_iam_member" "pipeline_writes" {
  bucket = google_storage_bucket.data_lake.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.pipeline.email}"
}

# ---------------------------------------------------------------------------
# BigQuery — dataset-scoped
# ---------------------------------------------------------------------------
resource "google_bigquery_dataset_iam_member" "pipeline_raw" {
  dataset_id = google_bigquery_dataset.this["secop_raw"].dataset_id
  role       = "roles/bigquery.dataEditor"
  member     = "serviceAccount:${google_service_account.pipeline.email}"
}

resource "google_bigquery_dataset_iam_member" "pipeline_meta" {
  dataset_id = google_bigquery_dataset.this["secop_meta"].dataset_id
  role       = "roles/bigquery.dataEditor"
  member     = "serviceAccount:${google_service_account.pipeline.email}"
}

# Viewer, not editor: a bad dbt model cannot drop the landing zone.
resource "google_bigquery_dataset_iam_member" "dbt_raw_read" {
  dataset_id = google_bigquery_dataset.this["secop_raw"].dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.dbt.email}"
}

resource "google_bigquery_dataset_iam_member" "dbt_writes" {
  for_each = toset(["secop_staging", "secop_marts", "secop_test_failures"])

  dataset_id = google_bigquery_dataset.this[each.value].dataset_id
  role       = "roles/bigquery.dataEditor"
  member     = "serviceAccount:${google_service_account.dbt.email}"
}

# dbt reads the watermark to build incremental models, never writes it.
resource "google_bigquery_dataset_iam_member" "dbt_meta_read" {
  dataset_id = google_bigquery_dataset.this["secop_meta"].dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.dbt.email}"
}

resource "google_bigquery_dataset_iam_member" "dashboard_marts_read" {
  dataset_id = google_bigquery_dataset.this["secop_marts"].dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.dashboard.email}"
}

# ---------------------------------------------------------------------------
# Job execution — the one binding that MUST be project-level
# ---------------------------------------------------------------------------
resource "google_project_iam_member" "job_users" {
  for_each = toset([
    google_service_account.pipeline.email,
    google_service_account.dbt.email,
    google_service_account.dashboard.email,
  ])

  project = var.project_id
  role    = "roles/bigquery.jobUser"
  member  = "serviceAccount:${each.value}"
}

# ---------------------------------------------------------------------------
# Impersonation — replaces the JSON key file
# ---------------------------------------------------------------------------
# Note this uses .name (the full resource path), not .email — different
# argument, different format. A common source of confusing errors.
resource "google_service_account_iam_member" "developer_impersonation" {
  for_each = {
    pipeline  = google_service_account.pipeline.name
    dbt       = google_service_account.dbt.name
    dashboard = google_service_account.dashboard.name
  }

  service_account_id = each.value
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "user:${var.developer_email}"
}