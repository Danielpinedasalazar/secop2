"""Incremental watermark and run audit log, stored in BigQuery.

Append-only: every advance is a new row, "current" is the most recent. Kept in
BigQuery rather than Airflow so it is queryable and auditable independently of
the orchestrator -- if Airflow is rebuilt, the pipeline state survives.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timezone

from google.api_core.exceptions import NotFound
from google.cloud import bigquery

from secop_elt.config import Settings, get_settings, get_credentials

log = logging.getLogger(__name__)

WATERMARK_SCHEMA = [
    # One table can serve several pipelines: "backfill", "incremental".
    bigquery.SchemaField("pipeline", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("watermark_date", "DATE", mode="REQUIRED"),
    bigquery.SchemaField("updated_at", "TIMESTAMP", mode="REQUIRED"),
    bigquery.SchemaField("run_id", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("source_fingerprint", "STRING"),
    bigquery.SchemaField("rows_loaded", "INT64"),
]

RUNS_SCHEMA = [
    bigquery.SchemaField("run_id", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("pipeline", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("started_at", "TIMESTAMP", mode="REQUIRED"),
    bigquery.SchemaField("finished_at", "TIMESTAMP"),
    bigquery.SchemaField("status", "STRING"),          # running | success | failed
    bigquery.SchemaField("windows_total", "INT64"),
    bigquery.SchemaField("windows_done", "INT64"),
    bigquery.SchemaField("rows_extracted", "INT64"),
    bigquery.SchemaField("rows_loaded", "INT64"),
    bigquery.SchemaField("fingerprint_start", "STRING"),
    bigquery.SchemaField("fingerprint_end", "STRING"),
    bigquery.SchemaField("error", "STRING"),
]


@dataclass
class RunContext:
    run_id: str
    pipeline: str
    started_at: datetime
    windows_total: int = 0


class MetaStore:
    def __init__(self, settings: Settings | None = None) -> None:
        self.s = settings or get_settings()
        self._client = bigquery.Client(
            project=self.s.gcp_project_id,
            credentials=get_credentials(),
        )

    # --- setup ---------------------------------------------------------------

    def ensure_tables(self) -> None:
        """Both meta tables. Tiny, so no partitioning or clustering: partition
        metadata would cost more than the data it organises."""
        for table_id, schema in (
            (self.s.watermark_table_id, WATERMARK_SCHEMA),
            (self.s.runs_table_id, RUNS_SCHEMA),
        ):
            try:
                self._client.get_table(table_id)
            except NotFound:
                self._client.create_table(bigquery.Table(table_id, schema=schema))
                log.info("created %s", table_id)

    def _run_dml(self, sql: str, params: list) -> None:
        """DML INSERT, not insert_rows_json. Streaming inserts land in a buffer
        that is not immediately consistent for reads -- unusable for state we
        read back on the next run."""
        job = self._client.query(
            sql, job_config=bigquery.QueryJobConfig(query_parameters=params)
        )
        job.result()

    # --- watermark -----------------------------------------------------------

    def read_watermark(self, pipeline: str) -> date | None:
        """Most recent watermark, or None if this pipeline has never run.

        None is meaningful: it means "no successful load yet", which the caller
        turns into a full backfill from settings.backfill_start.
        """
        self.ensure_tables()
        sql = f"""
            SELECT watermark_date
            FROM `{self.s.watermark_table_id}`
            WHERE pipeline = @p
            ORDER BY updated_at DESC
            LIMIT 1
        """
        params = [bigquery.ScalarQueryParameter("p", "STRING", pipeline)]
        job = self._client.query(
            sql, job_config=bigquery.QueryJobConfig(query_parameters=params)
        )
        rows = list(job.result())
        return rows[0].watermark_date if rows else None

    def write_watermark(
        self,
        pipeline: str,
        watermark_date: date,
        *,
        run_id: str,
        fingerprint: str,
        rows_loaded: int,
    ) -> None:
        """Advance the watermark. Call this ONLY after the load has succeeded.

        Writing it earlier means a failed load leaves the watermark ahead of
        the data -- the next run skips the gap and you lose rows permanently,
        silently. Order of operations is the whole correctness argument.
        """
        sql = f"""
            INSERT INTO `{self.s.watermark_table_id}`
              (pipeline, watermark_date, updated_at, run_id,
               source_fingerprint, rows_loaded)
            VALUES (@p, @w, CURRENT_TIMESTAMP(), @r, @f, @n)
        """
        self._run_dml(sql, [
            bigquery.ScalarQueryParameter("p", "STRING", pipeline),
            bigquery.ScalarQueryParameter("w", "DATE", watermark_date),
            bigquery.ScalarQueryParameter("r", "STRING", run_id),
            bigquery.ScalarQueryParameter("f", "STRING", fingerprint),
            bigquery.ScalarQueryParameter("n", "INT64", rows_loaded),
        ])
        log.info("watermark[%s] -> %s (%d rows)", pipeline, watermark_date, rows_loaded)

    # --- run log -------------------------------------------------------------

    def start_run(self, run_id: str, pipeline: str, *, windows_total: int,
                  fingerprint_start: str) -> RunContext:
        self.ensure_tables()
        started = datetime.now(timezone.utc)
        sql = f"""
            INSERT INTO `{self.s.runs_table_id}`
              (run_id, pipeline, started_at, status, windows_total, windows_done, fingerprint_start)
            VALUES (@r, @p, @t, 'running', @w, 0, @f)
        """
        self._run_dml(sql, [
            bigquery.ScalarQueryParameter("r", "STRING", run_id),
            bigquery.ScalarQueryParameter("p", "STRING", pipeline),
            bigquery.ScalarQueryParameter("t", "TIMESTAMP", started),
            bigquery.ScalarQueryParameter("w", "INT64", windows_total),
            bigquery.ScalarQueryParameter("f", "STRING", fingerprint_start),
        ])
        return RunContext(run_id=run_id, pipeline=pipeline, started_at=started)

    def finish_run(self, ctx: RunContext, *, status: str, windows_done: int,
                   rows_extracted: int, rows_loaded: int,
                   fingerprint_end: str | None = None,
                   error: str | None = None) -> None:
        """UPDATE rather than INSERT: one row per run, mutated on completion.
        Safe because a run row is never in the streaming buffer -- start_run
        used DML too."""
        sql = f"""
            UPDATE `{self.s.runs_table_id}`
            SET finished_at = CURRENT_TIMESTAMP(),
                status = @s, windows_done = @wd,
                rows_extracted = @re, rows_loaded = @rl,
                fingerprint_end = @fe, error = @e
            WHERE run_id = @r
        """
        self._run_dml(sql, [
            bigquery.ScalarQueryParameter("s", "STRING", status),
            bigquery.ScalarQueryParameter("wd", "INT64", windows_done),
            bigquery.ScalarQueryParameter("re", "INT64", rows_extracted),
            bigquery.ScalarQueryParameter("rl", "INT64", rows_loaded),
            bigquery.ScalarQueryParameter("fe", "STRING", fingerprint_end),
            bigquery.ScalarQueryParameter("e", "STRING", error[:1000] if error else None),
            bigquery.ScalarQueryParameter("r", "STRING", ctx.run_id),
        ])
        log.info("run %s finished: %s (%d/%d windows, %d rows)",
                 ctx.run_id, status, windows_done, ctx and windows_done, rows_loaded)