resource "google_project_service" "apis" {
  # toset() converts the list to a set. for_each requires a set or a map —
  # a plain list is rejected, because lists have order and order implies index.
  for_each = toset([
    "storage.googleapis.com",
    "bigquery.googleapis.com",
    "artifactregistry.googleapis.com",
    "secretmanager.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com", # required for SA impersonation
    "run.googleapis.com",            # the read API
    "serviceusage.googleapis.com",   # required to set the quota overrides
  ])

  service = each.value # for a set, each.key == each.value

  # Leave the API enabled if this resource is destroyed. Disabling an API can
  # break unrelated things in the same project, and re-enabling is slow.
  disable_on_destroy = false
}