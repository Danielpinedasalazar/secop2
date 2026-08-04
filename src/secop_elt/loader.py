"""Load gzipped NDJSON from GCS into the BigQuery raw table.

Idempotent by construction: writes are scoped to a single date partition via
a partition decorator, so re-running a day replaces exactly that day.
"""
from __future__ import annotations

import logging
from datetime import date

from google.api_core.exceptions import NotFound
from google.cloud import bigquery

from secop_elt.config import Settings, get_settings, get_credentials

log = logging.getLogger(__name__)

# Explicit, never autodetect. Autodetect samples rows and can infer different
# types on different runs, producing a mismatch failure you did not cause.
RAW_SCHEMA = [
    bigquery.SchemaField("ingestion_date", "DATE", mode="REQUIRED"),
    bigquery.SchemaField("extracted_at", "TIMESTAMP", mode="REQUIRED"),
    bigquery.SchemaField("run_id", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("source_fingerprint", "STRING"),
    bigquery.SchemaField("window_label", "STRING"),
    # Promoted out of the payload: dbt filters and joins on it constantly,
    # and you cannot cluster on a JSON extraction.
    bigquery.SchemaField("id_contrato", "STRING"),
    # The untouched source record. A new source column lands here silently
    # instead of breaking the load.
    bigquery.SchemaField("payload", "JSON"),
]


class BigQueryLoader:
    def __init__(self, settings: Settings | None = None) -> None:
        self.s = settings or get_settings()
        self._client = bigquery.Client(
            project=self.s.gcp_project_id,
            credentials=get_credentials(),
        )

    def ensure_raw_table(self) -> None:
        """Create the raw table if absent. Must exist before a partition
        decorator can be used against it."""
        try:
            self._client.get_table(self.s.raw_table_id)
            return
        except NotFound:
            pass

        table = bigquery.Table(self.s.raw_table_id, schema=RAW_SCHEMA)

        # DAY partitioning on LOAD date, not on any business date. A business
        # date here would place a 2015 contract in a partition already past the
        # 90-day expiry -- deleted on arrival, no error.
        table.time_partitioning = bigquery.TimePartitioning(
            type_=bigquery.TimePartitioningType.DAY,
            field="ingestion_date",
        )
        # Refuse unfiltered queries. This table is ~10GB of JSON; an accidental
        # full scan is the single most expensive mistake available here.
        table.require_partition_filter = True

        # dbt deduplicates and joins on id_contrato; clustering makes those
        # cheaper and is free to set at creation.
        table.clustering_fields = ["id_contrato"]

        self._client.create_table(table)
        log.info("created %s (partitioned on ingestion_date, clustered on id_contrato)",
                 self.s.raw_table_id)

    def load_partition(self, ingestion_date: date, *, window_label: str | None = None) -> int:
        """Load one day's objects into that day's partition.

        window_label=None loads every window for the day (the wildcard case,
        used after a backfill). Passing one loads a single file.
        """
        self.ensure_raw_table()

        prefix = f"gs://{self.s.gcs_bucket}/raw/contratos/ingestion_date={ingestion_date.isoformat()}"
        uri = f"{prefix}/window={window_label}.jsonl.gz" if window_label else f"{prefix}/*.jsonl.gz"

        # The decorator is what scopes the truncate. Without it, WRITE_TRUNCATE
        # would wipe the entire table.
        destination = f"{self.s.raw_table_id}${ingestion_date.strftime('%Y%m%d')}"

        job_config = bigquery.LoadJobConfig(
            source_format=bigquery.SourceFormat.NEWLINE_DELIMITED_JSON,
            schema=RAW_SCHEMA,
            write_disposition=bigquery.WriteDisposition.WRITE_TRUNCATE,
            # Fail loudly. A "successful" load that silently dropped rows is
            # worse than no load at all.
            max_bad_records=0,
            ignore_unknown_values=False,
        )

        log.info("loading %s -> %s", uri, destination)
        job = self._client.load_table_from_uri(uri, destination, job_config=job_config)
        job.result()  # blocks; raises on failure

        log.info("loaded %d rows (%d bytes processed)",
                 job.output_rows, job.input_file_bytes or 0)
        return job.output_rows

    def partition_row_count(self, ingestion_date: date) -> int:
        """Verification read. Cheap: prunes to one partition."""
        sql = f"""
            SELECT COUNT(*) AS n
            FROM `{self.s.raw_table_id}`
            WHERE ingestion_date = @d
        """
        params = [bigquery.ScalarQueryParameter("d", "DATE", ingestion_date)]
        job = self._client.query(
            sql, job_config=bigquery.QueryJobConfig(query_parameters=params)
        )
        return next(iter(job.result())).n