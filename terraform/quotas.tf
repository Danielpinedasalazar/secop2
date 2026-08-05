# ---------------------------------------------------------------------------
# BigQuery daily scan ceilings
# ---------------------------------------------------------------------------
# maximum_bytes_billed, set in dbt's profiles.yml and in the API's
# QueryJobConfig, caps ONE query. It does nothing about the rate of them, and
# the API is a public unauthenticated endpoint whose Q2 drill-down scans
# ~163 MiB per call. These two overrides are the ceiling that traffic cannot
# argue with: BigQuery rejects the job rather than billing it.
#
# UNITS: override_value for this metric is in MiB, not bytes. The Google
# default reads 209715200, which is 200 TiB expressed in MiB -- read as bytes
# it would be 200 MiB/day, which the daily dbt build (~1.06 GiB for
# fct_contratos alone) would already breach. Getting this wrong in the other
# direction breaks the pipeline silently at whatever hour it next runs.

# The real guard. Per-identity, so each principal gets its own daily budget.
#
# This is deliberately per-user rather than per-project: the API and the
# pipeline authenticate as different service accounts, so a hammered endpoint
# exhausts sa-secop-dashboard's budget and leaves sa-secop-dbt's untouched.
# A project-wide cap alone would let a traffic spike on a public URL break
# the next morning's dbt build, which is a worse failure than a 429.
#
# 50 GiB/day is ~314 Q2 drill-downs for the API, against a daily dbt build
# that measures ~13 GiB across staging and the five marts.
resource "google_service_usage_consumer_quota_override" "bigquery_query_per_user_per_day" {
  provider       = google-beta
  project        = var.project_id
  service        = "bigquery.googleapis.com"
  metric         = urlencode("bigquery.googleapis.com/quota/query/usage")
  limit          = urlencode("/d/project/user")
  override_value = "51200" # MiB = 50 GiB

  # Required for any reduction of more than 10% below the current effective
  # limit. This one is a reduction from effectively unbounded.
  force = true

  depends_on = [google_project_service.apis]
}

# Backstop, not the primary control. Catches the case where the per-user
# dimension is not enforced the way it is documented, and bounds the whole
# project regardless of how many identities exist.
#
# 150 GiB/day is ~11x the daily dbt build, so the pipeline cannot reach it
# even on a full refresh of staging over the raw JSON payload (~10 GiB).
resource "google_service_usage_consumer_quota_override" "bigquery_query_per_project_per_day" {
  provider       = google-beta
  project        = var.project_id
  service        = "bigquery.googleapis.com"
  metric         = urlencode("bigquery.googleapis.com/quota/query/usage")
  limit          = urlencode("/d/project")
  override_value = "153600" # MiB = 150 GiB

  force = true

  depends_on = [google_project_service.apis]
}
