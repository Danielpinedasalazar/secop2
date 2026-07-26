#!/usr/bin/env python3
"""
introspect_socrata.py
Dump schema + free profiling stats for a Socrata dataset.

Usage:
    export SOCRATA_APP_TOKEN=jwybCknwvgtIkPRw7bS6c9AZY    
    python introspect_socrata.py --resource jbjy-vk9h

Writes:
    out/schema_<resource>.csv     one row per column, with profiling stats
    out/sample_<resource>.json    2 raw records exactly as the API emits them
    out/meta_<resource>.json      full raw metadata payload (keep it, it's the audit trail)

Prints a markdown table to stdout for pasting into a chat/PR.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

DOMAIN = "https://www.datos.gov.co"
OUT = Path("out")


def build_session(token: str | None) -> requests.Session:
    """Session with backoff on the status codes Socrata actually throws."""
    s = requests.Session()
    retry = Retry(
        total=5,
        backoff_factor=1.5,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset(["GET"]),
        respect_retry_after_header=True,
    )
    s.mount("https://", HTTPAdapter(max_retries=retry, pool_maxsize=10))
    s.headers.update({"Accept": "application/json", "User-Agent": "secop-elt/0.1"})
    if token:
        s.headers["X-App-Token"] = token
    return s


def get_json(s: requests.Session, url: str, params: dict | None = None, timeout: int = 60):
    r = s.get(url, params=params, timeout=timeout)
    r.raise_for_status()
    return r.json()


def pct(part, whole) -> str:
    try:
        return f"{(int(part) / int(whole)) * 100:.2f}"
    except (TypeError, ValueError, ZeroDivisionError):
        return ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--resource", required=True, help="Socrata 4x4 id, e.g. jbjy-vk9h")
    ap.add_argument("--domain", default=DOMAIN)
    args = ap.parse_args()

    rid, domain = args.resource, args.domain.rstrip("/")
    token = os.getenv("SOCRATA_APP_TOKEN")
    if not token:
        print("WARN: no SOCRATA_APP_TOKEN set — you are on the anonymous throttle pool.\n",
              file=sys.stderr)

    s = build_session(token)
    OUT.mkdir(exist_ok=True)

    # 1. Legacy metadata: the only endpoint carrying cachedContents profiling stats.
    meta = get_json(s, f"{domain}/api/views/{rid}.json")
    (OUT / f"meta_{rid}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))

    # 2. Actual emitted payload — metadata columns and payload keys do NOT always match.
    sample = get_json(s, f"{domain}/resource/{rid}.json", params={"$limit": 2})
    (OUT / f"sample_{rid}.json").write_text(json.dumps(sample, ensure_ascii=False, indent=2))
    sample_keys = set().union(*(r.keys() for r in sample)) if sample else set()

    # 3. Total row count. Cheap: aggregated server-side, never paginated.
    try:
        total = int(get_json(s, f"{domain}/resource/{rid}.json",
                             params={"$select": "count(1) as n"})[0]["n"])
    except Exception as e:  # noqa: BLE001
        print(f"WARN: count(1) failed: {e}", file=sys.stderr)
        total = None

    rows = []
    for c in meta.get("columns", []):
        cc = c.get("cachedContents") or {}
        non_null, null_ct = cc.get("non_null"), cc.get("null")
        rows.append({
            "field_name": c.get("fieldName"),
            "display_name": c.get("name"),
            "data_type": c.get("dataTypeName"),
            "render_type": c.get("renderTypeName"),
            "in_payload": c.get("fieldName") in sample_keys,
            "cardinality": cc.get("cardinality"),
            "non_null": non_null,
            "null": null_ct,
            "null_pct": pct(null_ct, (int(non_null) + int(null_ct))
                            if non_null is not None and null_ct is not None else 0),
            "min": str(cc.get("smallest", ""))[:40],
            "max": str(cc.get("largest", ""))[:40],
            "sample": str(sample[0].get(c.get("fieldName"), ""))[:60] if sample else "",
        })

    csv_path = OUT / f"schema_{rid}.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    # Columns the API emits but metadata never declared — these are the silent ones
    # that break a schema-on-write loader in production.
    undeclared = sample_keys - {r["field_name"] for r in rows}

    print(f"# {meta.get('name')}  ({rid})")
    print(f"rows: {total:,}" if total else "rows: unknown")
    print(f"columns declared: {len(rows)} | present in payload: {len(sample_keys)}")
    if undeclared:
        print(f"UNDECLARED IN METADATA: {sorted(undeclared)}")
    print()
    hdr = ["field_name", "data_type", "in_payload", "cardinality",
           "null_pct", "min", "max", "sample"]
    print("| " + " | ".join(hdr) + " |")
    print("|" + "---|" * len(hdr))
    for r in rows:
        print("| " + " | ".join(str(r[h]).replace("|", "\\|") for h in hdr) + " |")
    print(f"\nwrote {csv_path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())