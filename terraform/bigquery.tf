locals {
  # A map: key = dataset name, value = an object of settings.
  # This is the shape for_each wants for anything non-trivial.
  datasets = {
    secop_raw = {
      description          = "Landing zone. Append-only, partitioned by ingestion date."
      partition_expiration = 90
    }
    secop_staging = {
      description          = "dbt staging: casting, category normalisation, invalid-date handling."
      partition_expiration = null
    }
    secop_marts = {
      description          = "dbt marts: dimensional models consumed by the API."
      partition_expiration = null
    }
    secop_meta = {
      description          = "Watermarks, run fingerprints, load audit log."
      partition_expiration = null
    }
  }
}

resource "google_bigquery_dataset" "this" {
  for_each = local.datasets

  dataset_id  = each.key               # "secop_raw"
  description = each.value.description # the object's field

  # MUST match the bucket's region. BigQuery can only load from a colocated
  # bucket — a mismatch produces "Cannot read in location" at load time, not now.
  location = "us-central1"

  # Only the raw layer expires. It is a replay buffer; the marts are the source
  # of truth. Monthly full refreshes append ~5.9M rows, so without this it grows
  # without bound. Terraform has no "days" type, hence the conversion.
  default_partition_expiration_ms = (
    each.value.partition_expiration == null
    ? null
    : each.value.partition_expiration * 24 * 60 * 60 * 1000
  )

  # Lets `terraform destroy` remove a dataset that still has tables in it.
  # Correct for a dev project you may rebuild; false in production.
  delete_contents_on_destroy = true
}