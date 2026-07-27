"""Socrata SODA2 client: keyset pagination, retry, consistency fingerprint.

Knows nothing about GCS or BigQuery. Give it a date window, it yields pages
of dicts.
"""
from __future__ import annotations

import logging
from collections.abc import Iterator
from datetime import date

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from secop_elt.config import Settings, get_settings

log = logging.getLogger(__name__)


class SocrataError(RuntimeError):
    """API returned something we cannot proceed from."""


class RefreshRaceError(RuntimeError):
    """The source republished mid-run; this extraction is internally inconsistent."""


class SocrataClient:
    def __init__(self, settings: Settings | None = None) -> None:
        self.s = settings or get_settings()
        self._session = self._build_session()

    def _build_session(self) -> requests.Session:
        session = requests.Session()

        # backoff_factor=2 -> sleeps 0s, 4s, 8s, 16s, 32s between attempts.
        # respect_retry_after_header means a 429 carrying Retry-After wins over
        # our own schedule -- fighting the server's stated backoff is how you
        # get IP-banned rather than throttled.
        retry = Retry(
            total=self.s.max_retries,
            backoff_factor=self.s.backoff_factor,
            status_forcelist=(429, 500, 502, 503, 504),
            allowed_methods=frozenset(["GET"]),
            respect_retry_after_header=True,
            raise_on_status=False,
        )
        session.mount("https://", HTTPAdapter(max_retries=retry, pool_maxsize=4))
        session.headers.update({
            "Accept": "application/json",
            "User-Agent": "secop2-elt/0.1 (portfolio ELT pipeline)",
            "X-App-Token": self.s.resolve_token(),
        })
        return session

    def _get(self, params: dict) -> list[dict]:
        r = self._session.get(
            self.s.resource_url,
            params=params,
            # (connect, read). Connect should fail fast; a big page legitimately
            # takes a long time to read.
            timeout=(10, self.s.request_timeout_s),
        )
        if r.status_code != 200:
            # Socrata returns a JSON body explaining SoQL errors. Surfacing it
            # turns "400 Bad Request" into an actionable message.
            raise SocrataError(f"HTTP {r.status_code}: {r.text[:500]}")
        return r.json()

    # --- consistency ---------------------------------------------------------

    def fingerprint(self) -> str:
        """max(:updated_at). Identical for every row because the publisher
        truncates and re-uploads daily -- which makes it a snapshot ID."""
        rows = self._get({"$select": "max(:updated_at) as v"})
        if not rows or not rows[0].get("v"):
            raise SocrataError("could not read :updated_at fingerprint")
        return rows[0]["v"]

    def count(self, where: str | None = None) -> int:
        params: dict = {"$select": "count(1) as n"}
        if where:
            params["$where"] = where
        return int(self._get(params)[0]["n"])

    # --- predicates ----------------------------------------------------------

    @staticmethod
    def window_where(start: date, end: date) -> str:
        """Half-open [start, end). Half-open so adjacent windows tile with no
        overlap and no gap -- a closed range double-counts the boundary day."""
        return (
            f"fecha_de_firma >= '{start.isoformat()}T00:00:00.000' "
            f"AND fecha_de_firma < '{end.isoformat()}T00:00:00.000'"
        )

    @staticmethod
    def incremental_where(since: date) -> str:
        """Newly signed OR recently modified. The OR is the whole incremental
        strategy: fecha_de_firma catches new contracts, ultima_actualizacion
        catches edits to old ones (for the 58% of rows that have it)."""
        ts = f"{since.isoformat()}T00:00:00.000"
        return (
            f"(fecha_de_firma >= '{ts}' OR ultima_actualizacion >= '{ts}')"
        )

    # --- pagination ----------------------------------------------------------

    def paginate(self, where: str) -> Iterator[list[dict]]:
        """Yield pages of rows via keyset seek on id_contrato.

        A generator, not a list: the caller writes each page to disk and the
        memory ceiling stays at one page (~45 MB) regardless of window size.
        """
        last_id = ""
        page_no = 0

        while True:
            # Empty-string comparison is valid and matches all IDs, so the
            # first page needs no special case. Safe because we verified
            # count(id_contrato) == count(1) -- zero NULL ids, which would
            # otherwise be skipped silently by the > comparison.
            params = {
                "$where": f"{where} AND id_contrato > '{last_id}'",
                "$order": "id_contrato",
                "$limit": self.s.page_size,
            }
            page = self._get(params)
            if not page:
                return

            page_no += 1
            log.info("page %d: %d rows (after id=%s)", page_no, len(page), last_id or "-")
            yield page

            # Short page means we reached the end of the window.
            if len(page) < self.s.page_size:
                return

            last_id = page[-1]["id_contrato"]

    def extract_window(self, start: date, end: date) -> Iterator[list[dict]]:
        """Paginate one window, verifying the source did not republish mid-window.

        The check is cheap (two aggregate queries) and catches the one failure
        mode that produces silently mixed data from two different snapshots.
        """
        fp_before = self.fingerprint()
        yield from self.paginate(self.window_where(start, end))
        fp_after = self.fingerprint()

        if fp_before != fp_after:
            raise RefreshRaceError(
                f"source republished mid-window {start}..{end}: "
                f"{fp_before} -> {fp_after}"
            )