"""Serialize extracted pages to gzipped NDJSON and upload to GCS.

Writes to a deterministic path so that re-running a window overwrites rather
than duplicates. That is where idempotency comes from.
"""
from __future__ import annotations

import gzip
import json
import logging
import tempfile
from collections.abc import Iterator
from datetime import date, datetime, timezone
from pathlib import Path

from google.cloud import storage

from secop_elt.config import Settings, get_settings, get_credentials


log = logging.getLogger(__name__)


class GcsWriter:
    def __init__(self, settings: Settings | None = None) -> None:
        self.s = settings or get_settings()
        self._client = storage.Client(
            project=self.s.gcp_project_id,
            credentials=get_credentials(),
        )
        self._bucket = self._client.bucket(self.s.gcs_bucket)

    def object_path(self, ingestion_date: date, window_label: str) -> str:
        """Deterministic. Same inputs -> same object -> re-run overwrites."""
        return (
            f"raw/contratos/ingestion_date={ingestion_date.isoformat()}"
            f"/window={window_label}.jsonl.gz"
        )

    def write_window(
        self,
        pages: Iterator[list[dict]],
        *,
        ingestion_date: date,
        window_label: str,
        run_id: str,
        fingerprint: str,
    ) -> tuple[str, int]:
        """Consume pages, write one gzipped NDJSON object. Returns (path, rows).

        Written to a temp file first: a crash mid-window leaves NO object,
        rather than a truncated one that the next load job would happily read.
        """
        extracted_at = datetime.now(timezone.utc).isoformat()
        row_count = 0

        with tempfile.NamedTemporaryFile(suffix=".jsonl.gz", delete=False) as tmp:
            tmp_path = Path(tmp.name)

        try:
            # compresslevel=6 is the default; 9 costs ~3x CPU for ~2% size.
            with gzip.open(tmp_path, "wt", encoding="utf-8", compresslevel=6) as fh:
                for page in pages:
                    for row in page:
                        record = {
                            "ingestion_date": ingestion_date.isoformat(),
                            "extracted_at": extracted_at,
                            "run_id": run_id,
                            "source_fingerprint": fingerprint,
                            "window_label": window_label,
                            "id_contrato": row.get("id_contrato"),
                            # The untouched source record. ensure_ascii=False
                            # keeps accented text readable; BigQuery reads UTF-8
                            # natively so escaping it would only bloat the file.
                            "payload": row,
                        }
                        fh.write(json.dumps(record, ensure_ascii=False))
                        fh.write("\n")
                        row_count += 1

            if row_count == 0:
                log.info("window %s: 0 rows, nothing uploaded", window_label)
                return "", 0

            path = self.object_path(ingestion_date, window_label)
            blob = self._bucket.blob(path)
            blob.content_type = "application/x-ndjson"
            blob.upload_from_filename(str(tmp_path))

            size_mb = tmp_path.stat().st_size / 1_048_576
            log.info("window %s: %d rows -> gs://%s/%s (%.1f MB)",
                     window_label, row_count, self.s.gcs_bucket, path, size_mb)
            return path, row_count

        finally:
            tmp_path.unlink(missing_ok=True)