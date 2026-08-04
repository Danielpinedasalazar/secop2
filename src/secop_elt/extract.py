"""Pipeline orchestration: window planning, run lifecycle, watermark safety.

Two entry points:
  run_backfill()    -- all months from settings.backfill_start to today
  run_incremental() -- one window from (watermark - lookback_days) to today
"""
from __future__ import annotations

import argparse
import logging
import sys
import uuid
from datetime import date, timedelta

from secop_elt.config import Settings, get_settings
from secop_elt.loader import BigQueryLoader
from secop_elt.socrata import RefreshRaceError, SocrataClient
from secop_elt.storage import GcsWriter
from secop_elt.watermark import MetaStore

log = logging.getLogger(__name__)

PIPELINE_BACKFILL = "backfill"
PIPELINE_INCREMENTAL = "incremental"


def month_windows(start: date, end: date) -> list[tuple[date, date, str]]:
    """Half-open [w_start, w_end) month windows covering [start, end).

    Half-open so adjacent windows tile exactly: no gap, no double-count of the
    boundary day. The label doubles as the GCS filename.
    """
    windows: list[tuple[date, date, str]] = []
    cur = date(start.year, start.month, 1)
    while cur < end:
        nxt = date(cur.year + 1, 1, 1) if cur.month == 12 else date(cur.year, cur.month + 1, 1)
        windows.append((cur, min(nxt, end), f"{cur.year:04d}-{cur.month:02d}"))
        cur = nxt
    return windows


class Pipeline:
    def __init__(self, settings: Settings | None = None) -> None:
        self.s = settings or get_settings()
        self.socrata = SocrataClient(self.s)
        self.gcs = GcsWriter(self.s)
        self.bq = BigQueryLoader(self.s)
        self.meta = MetaStore(self.s)

    def _run(
        self,
        pipeline: str,
        windows: list[tuple[str, str]],
        new_watermark: date,
    ) -> int:
        """Extract -> GCS -> BigQuery -> watermark. Returns rows loaded.

        The ordering is the correctness argument: the watermark moves only
        after the BigQuery load has succeeded. Advancing it earlier means a
        failure leaves the watermark ahead of the data, and the next run skips
        the gap silently.
        """
        run_id = uuid.uuid4().hex[:12]
        ingestion_date = date.today()
        fp_start = self.socrata.fingerprint()

        ctx = self.meta.start_run(
            run_id, pipeline, windows_total=len(windows), fingerprint_start=fp_start
        )
        log.info("run %s: %d windows, fingerprint %s", run_id, len(windows), fp_start)

        rows_extracted = 0
        windows_done = 0

        try:
            # --- extract every window to GCS ---------------------------------
            for label, where in windows:
                expected = self.socrata.count(where)
                if expected == 0:
                    log.info("window %s: empty, skipped", label)
                    windows_done += 1
                    continue

                _, written = self.gcs.write_window(
                    self.socrata.paginate(where),
                    ingestion_date=ingestion_date,
                    window_label=label,
                    run_id=run_id,
                    fingerprint=fp_start,
                )

                # Row-count reconciliation. Catches the keyset edge case where a
                # duplicate ID sits exactly on a page boundary and its twin is
                # skipped. Tolerance is the known 0.005% source duplication rate.
                drift = expected - written
                if drift < 0 or drift > max(5, expected // 10_000):
                    raise RuntimeError(
                        f"window {label}: expected {expected}, wrote {written} (drift {drift})"
                    )
                if drift:
                    log.warning("window %s: %d rows short (duplicate-pair boundary)", label, drift)

                rows_extracted += written
                windows_done += 1
                log.info("window %s: %d/%d done", label, windows_done, len(windows))

            # --- consistency across the whole run ----------------------------
            # A backfill takes ~40 min and can straddle the source's daily
            # republish, mixing two snapshots. Per-window checks do not catch
            # that; this does.
            fp_end = self.socrata.fingerprint()
            if fp_start != fp_end:
                raise RefreshRaceError(f"source republished mid-run: {fp_start} -> {fp_end}")

            # --- load ---------------------------------------------------------
            rows_loaded = self.bq.load_partition(ingestion_date)
            in_table = self.bq.partition_row_count(ingestion_date)
            if in_table != rows_loaded:
                raise RuntimeError(f"load reported {rows_loaded}, table holds {in_table}")

            # --- only now is it safe to advance the watermark -----------------
            self.meta.write_watermark(
                pipeline, new_watermark,
                run_id=run_id, fingerprint=fp_end, rows_loaded=rows_loaded,
            )
            self.meta.finish_run(
                ctx, status="success", windows_done=windows_done,
                rows_extracted=rows_extracted, rows_loaded=rows_loaded,
                fingerprint_end=fp_end,
            )
            log.info("run %s SUCCESS: %d rows loaded", run_id, rows_loaded)
            return rows_loaded

        except Exception as exc:
            # Record the failure, then re-raise. The watermark is untouched, so
            # the next run redoes this work rather than skipping it.
            self.meta.finish_run(
                ctx, status="failed", windows_done=windows_done,
                rows_extracted=rows_extracted, rows_loaded=0,
                error=f"{type(exc).__name__}: {exc}",
            )
            log.error("run %s FAILED after %d/%d windows: %s",
                      run_id, windows_done, len(windows), exc)
            raise

    # --- entry points --------------------------------------------------------

    def run_backfill(self, start: date | None = None, end: date | None = None) -> int:
        start = start or self.s.backfill_start
        end = end or (date.today() + timedelta(days=1))
        windows = [
            (label, self.socrata.window_where(s, e))
            for s, e, label in month_windows(start, end)
        ]
        log.info("backfill %s -> %s (%d months)", start, end, len(windows))
        # Never advance past today: `end` is a requested bound, not evidence of
        # loaded data. A future watermark makes the next incremental run compute
        # an empty window and silently skip everything in between.
        watermark = min(end - timedelta(days=1), date.today())
        return self._run(PIPELINE_BACKFILL, windows, new_watermark=watermark)

    def run_incremental(self) -> int:
        wm = self.meta.read_watermark(PIPELINE_INCREMENTAL) or \
             self.meta.read_watermark(PIPELINE_BACKFILL)
        if wm is None:
            raise RuntimeError("no watermark found -- run a backfill first")

        # Re-scan the lookback window. Overlap is free because the load is
        # idempotent; a gap loses data permanently.
        start = wm - timedelta(days=self.s.lookback_days)
        end = date.today() + timedelta(days=1)
        windows = [
            (label, self.socrata.window_where(s, e))
            for s, e, label in month_windows(start, end)
        ]

        # Edits to contracts signed before the month windows begin. Without
        # this, a 2020 contract edited yesterday is never re-fetched and the
        # raw table keeps a stale copy forever. Measured: ~35k rows/week.
        first_month = date(start.year, start.month, 1)
        windows.append(("edits", self.socrata.edits_where(start, first_month)))
        log.info("incremental from %s (watermark %s - %dd lookback)",
                 start, wm, self.s.lookback_days)
        return self._run(PIPELINE_INCREMENTAL, windows, new_watermark=end - timedelta(days=1))


def main() -> int:
    ap = argparse.ArgumentParser(description="SECOP II extraction pipeline")
    ap.add_argument("mode", choices=["backfill", "incremental"])
    ap.add_argument("--start", type=date.fromisoformat, help="override backfill start (YYYY-MM-DD)")
    ap.add_argument("--end", type=date.fromisoformat, help="override backfill end, exclusive")
    args = ap.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )

    p = Pipeline()
    try:
        if args.mode == "backfill":
            p.run_backfill(start=args.start, end=args.end)
        else:
            p.run_incremental()
    except Exception:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())