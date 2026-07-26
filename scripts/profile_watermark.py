#!/usr/bin/env python3
"""
profile_watermark.py
Buy the profile that cachedContents didn't give us.

Answers, in order:
  1. Total row count.
  2. For every date column: non-null count, min, max  -> is it populated? is it alive?
  3. Are Socrata system fields (:id, :created_at, :updated_at, :version) exposed?
  4. Is id_contrato actually unique?
  5. Yearly histogram of the watermark candidates -> is the dataset full-replaced or upserted?
  6. Cardinality of partition/cluster candidates.

Usage:
    uv run scripts/profile_watermark.py --resource jbjy-vk9h
Writes out/profile_<resource>.json and prints a readable summary.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

DOMAIN = "https://www.datos.gov.co"
OUT = Path("out")

DATE_COLS = [
    "fecha_de_firma",
    "fecha_de_inicio_del_contrato",
    "fecha_de_fin_del_contrato",
    "ultima_actualizacion",
    "fecha_inicio_liquidacion",
    "fecha_fin_liquidacion",
    "fecha_de_notificaci_n_de_prorrogaci_n",
]

# Candidates for BigQuery clustering / dbt accepted_values tests.
LOW_CARD_COLS = [
    "estado_contrato",
    "tipo_de_contrato",
    "modalidad_de_contratacion",
    "orden",
    "sector",
    "rama",
    "departamento",
    "origen_de_los_recursos",
    "destino_gasto",
]

KEY_COLS = ["id_contrato", "referencia_del_contrato", "proceso_de_compra"]


def build_session(token: str | None) -> requests.Session:
    s = requests.Session()
    retry = Retry(total=5, backoff_factor=2.0,
                  status_forcelist=(429, 500, 502, 503, 504),
                  allowed_methods=frozenset(["GET"]),
                  respect_retry_after_header=True)
    s.mount("https://", HTTPAdapter(max_retries=retry))
    s.headers.update({"Accept": "application/json", "User-Agent": "secop-elt/0.1"})
    if token:
        s.headers["X-App-Token"] = token
    return s


def soql(s: requests.Session, base: str, params: dict, label: str):
    """Run one SoQL query. Never raise — a failed probe is itself a finding."""
    try:
        r = s.get(base, params=params, timeout=120)
        if r.status_code != 200:
            return {"_error": f"HTTP {r.status_code}", "_detail": r.text[:200]}
        return r.json()
    except Exception as e:  # noqa: BLE001
        return {"_error": type(e).__name__, "_detail": str(e)[:200]}
    finally:
        time.sleep(0.4)  # be polite; avoids tripping the burst limiter


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--resource", required=True)
    ap.add_argument("--domain", default=DOMAIN)
    args = ap.parse_args()

    base = f"{args.domain.rstrip('/')}/resource/{args.resource}.json"
    s = build_session(os.getenv("SOCRATA_APP_TOKEN"))
    if not os.getenv("SOCRATA_APP_TOKEN"):
        print("WARN: no SOCRATA_APP_TOKEN — expect throttling.\n", file=sys.stderr)
    OUT.mkdir(exist_ok=True)
    prof: dict = {"resource": args.resource}

    # --- 1. total rows -------------------------------------------------------
    res = soql(s, base, {"$select": "count(1) as n"}, "count")
    if isinstance(res, dict) and "_error" in res:
        res = soql(s, base, {"$select": "count(*) as n"}, "count*")
    total = int(res[0]["n"]) if isinstance(res, list) and res else None
    prof["total_rows"] = total
    print(f"total rows: {total:,}" if total else f"total rows: FAILED {res}")

    # --- 2. date column health ----------------------------------------------
    print("\n--- date columns ---")
    prof["date_cols"] = {}
    for c in DATE_COLS:
        r = soql(s, base, {"$select": f"count({c}) as non_null, min({c}) as min_v, max({c}) as max_v"}, c)
        if isinstance(r, list) and r:
            d = r[0]
            nn = int(d.get("non_null", 0) or 0)
            d["null_pct"] = round((1 - nn / total) * 100, 2) if total else None
        else:
            d = r
        prof["date_cols"][c] = d
        print(f"  {c:42} {json.dumps(d, ensure_ascii=False)}")

    # --- 3. Socrata system fields -------------------------------------------
    # If these come back, :updated_at is a platform-maintained mutation time and
    # is strictly better than any publisher-supplied column.
    print("\n--- system fields probe ---")
    r = soql(s, base, {"$select": ":id,:created_at,:updated_at,:version", "$limit": 3}, "sysfields")
    prof["system_fields"] = r
    print(f"  {json.dumps(r, ensure_ascii=False)[:400]}")

    r = soql(s, base, {"$select": "min(:updated_at) as min_v, max(:updated_at) as max_v"}, "sysminmax")
    prof["system_updated_at_range"] = r
    print(f"  range: {json.dumps(r, ensure_ascii=False)[:300]}")

    # --- 4. key uniqueness ---------------------------------------------------
    # If any row comes back, the column is NOT a valid merge key on its own.
    print("\n--- duplicate key probe ---")
    prof["dupes"] = {}
    for c in KEY_COLS:
        r = soql(s, base, {"$select": f"{c}, count(1) as n", "$group": c,
                           "$having": "count(1) > 1", "$limit": 5}, f"dup_{c}")
        prof["dupes"][c] = r
        n = len(r) if isinstance(r, list) else "ERR"
        print(f"  {c:28} dupes_found={n}  {json.dumps(r, ensure_ascii=False)[:200]}")

    # --- 5. watermark histogram ---------------------------------------------
    # A single huge bucket => dataset is full-replaced, the column is worthless
    # as a watermark. A spread => genuine per-row mutation times.
    print("\n--- yearly histogram ---")
    prof["histogram"] = {}
    for c in ["ultima_actualizacion", "fecha_de_firma"]:
        r = soql(s, base, {"$select": f"date_trunc_y({c}) as bucket, count(1) as n",
                           "$group": f"date_trunc_y({c})", "$order": "bucket"}, f"hist_{c}")
        prof["histogram"][c] = r
        print(f"  {c}: {json.dumps(r, ensure_ascii=False)[:600]}")

    # --- 6. clustering candidates -------------------------------------------
    print("\n--- cardinality (top 25 each) ---")
    prof["low_card"] = {}
    for c in LOW_CARD_COLS:
        r = soql(s, base, {"$select": f"{c} as v, count(1) as n", "$group": c,
                           "$order": "n DESC", "$limit": 25}, f"card_{c}")
        prof["low_card"][c] = r
        n = len(r) if isinstance(r, list) else "ERR"
        top = [x.get("v") for x in r[:5]] if isinstance(r, list) else r
        print(f"  {c:28} distinct>={n:>3}  top={json.dumps(top, ensure_ascii=False)[:120]}")

    p = OUT / f"profile_{args.resource}.json"
    p.write_text(json.dumps(prof, ensure_ascii=False, indent=2))
    print(f"\nwrote {p}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())