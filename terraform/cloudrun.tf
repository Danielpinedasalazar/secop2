# ---------------------------------------------------------------------------
# The read API
# ---------------------------------------------------------------------------
# First thing in this project that runs on GCP compute rather than on the
# laptop, which is why it is also the first image that has to be pushed to
# Artifact Registry: DockerOperator runs against the local daemon with
# force_pull=False, Cloud Run pulls from a registry.

resource "google_cloud_run_v2_service" "api" {
  name     = "secop-api"
  location = "us-central1"

  # This is a portfolio deployment and the marts are rebuilt daily from source.
  # Nothing here holds state worth protecting from a `terraform destroy`.
  deletion_protection = false

  ingress = "INGRESS_TRAFFIC_ALL"

  # Service-level scaling, distinct from template.scaling below. The API
  # populates this block with defaults whether or not it is declared, so
  # leaving it out produces a permanent one-resource diff on every plan --
  # declared here so `terraform plan` stays clean and real drift is visible.
  scaling {
    min_instance_count = 0
  }

  template {
    # The service identity. This is what replaces impersonation: no keyfile, no
    # ADC file, no GOOGLE_APPLICATION_CREDENTIALS. The metadata server hands
    # this SA's token to google.cloud.bigquery.Client() directly, so the same
    # line of Python resolves to local ADC on a laptop and to this account here.
    #
    # It holds dataViewer on secop_marts and jobUser at project level, and
    # nothing on secop_raw or secop_staging. Running a query needs BOTH: the
    # dataset role alone fails with an error that reads like a dataset
    # permissions problem but is a missing job-creation role.
    service_account = google_service_account.dashboard.email

    scaling {
      # Scale to zero. Every cold start reloads the three small marts, which is
      # the entire cache-invalidation design: the container's lifetime IS the
      # cache lifetime.
      min_instance_count = 0

      # The real spend guard on a public, unauthenticated endpoint. Q2 scans
      # ~163 MiB per call; maximum_bytes_billed caps ONE query, not the rate of
      # them. Two instances bounds sustained throughput to roughly 1 Q2/second,
      # which is still ~14 TiB/day if driven flat out -- see the README. Lower
      # this before sharing the URL widely, or set a BigQuery daily quota.
      max_instance_count = 2
    }

    # Q1/Q3/Q4 are CPU-bound pandas work on one worker under the GIL; Q2 is
    # 2-3s of waiting on BigQuery, which releases it. The default of 80 suits
    # the second and queues badly on the first.
    max_instance_request_concurrency = 20

    containers {
      image = "${local.artifact_registry}/secop-api:${var.api_image_tag}"

      ports {
        container_port = 8080
      }

      resources {
        # Measured, not guessed: 222 MiB after the startup load, 253 MiB peak
        # while serving. 512Mi is 2x headroom; 1Gi would be paying for nothing.
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      # TCP, deliberately, and NOT an HTTP probe against /health.
      #
      # /health answers 503 when the startup load failed, which is what it is
      # for -- but as a probe target that turns a BigQuery outage into a crash
      # loop with no diagnostics. uvicorn binds the port only after the lifespan
      # load completes, so an open port already means "marts loaded".
      startup_probe {
        tcp_socket {
          port = 8080
        }
        initial_delay_seconds = 5
        period_seconds        = 5
        # ~25s to read 64k rows from BigQuery on a cold start; 12 x 5s is
        # room for a slow day without being room for a hang.
        failure_threshold = 12
        timeout_seconds   = 3
      }
    }
  }

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  depends_on = [google_project_service.apis]
}

# Public and unauthenticated, per the project scope: this serves open
# procurement data that is already published by the Colombian government.
# There is no user data and nothing to authorise. The exposure is spend, not
# secrecy, and it is bounded by max_instance_count above plus
# maximum_bytes_billed inside the application.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.api.name
  location = google_cloud_run_v2_service.api.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}
