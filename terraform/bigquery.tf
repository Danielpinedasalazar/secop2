locals {
  datasets = {
    secop_raw = {
      description          = "Landing zone. Append-only, partitioned by ingestion date."
      partition_expiration = 90
      table_expiration     = null
    }
    secop_staging = {
      description          = "dbt staging: casting, category normalisation, invalid-date handling."
      partition_expiration = null
      table_expiration     = null
    }
    secop_marts = {
      description          = "dbt marts: dimensional models consumed by the API."
      partition_expiration = null
      table_expiration     = null
    }
    secop_meta = {
      description          = "Watermarks, run fingerprints, load audit log."
      partition_expiration = null
      table_expiration     = null
    }
    secop_test_failures = {
      description          = "dbt --store-failures output. Diagnostic artefacts, not data."
      partition_expiration = null
      # These tables are NOT partitioned, so partition expiry does nothing.
      # Table expiration is correct here and only here: a failure table is an
      # ephemeral diagnostic, and deleting the whole object after 7 days is
      # exactly what we want. On secop_marts the same setting would silently
      # delete the dashboard's source tables.
      table_expiration = 7
    }
  }
}

resource "google_bigquery_dataset" "this" {
  for_each = local.datasets

  dataset_id  = each.key
  description = each.value.description
  location    = "us-central1"

  default_partition_expiration_ms = (
    each.value.partition_expiration == null
    ? null
    : each.value.partition_expiration * 24 * 60 * 60 * 1000
  )

  default_table_expiration_ms = (
    each.value.table_expiration == null
    ? null
    : each.value.table_expiration * 24 * 60 * 60 * 1000
  )

  delete_contents_on_destroy = true
}