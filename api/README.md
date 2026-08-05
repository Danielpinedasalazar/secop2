# SECOP II — read API

FastAPI over `secop_marts`, on Cloud Run. Four endpoints, one per question,
plus `/health`. Its own Python project with its own lockfile, like `dbt/`.

**Live:** <https://secop-api-ukfgdstu2q-uc.a.run.app> · [`/docs`](https://secop-api-ukfgdstu2q-uc.a.run.app/docs)

All figures below were measured against the live warehouse on **2026-08-05**
and drift daily — the DAG rebuilds the marts every morning. Nothing in the code
hardcodes a row count; `/health` reports what actually loaded.

## Query strategy

Split by table size, because the marts change once a day and a per-request
round trip to BigQuery buys nothing but 1–2 s of latency.

| Table | Rows | Where it is read |
|---|---|---|
| `dim_entidad` | 5,611 | memory, at startup |
| `agg_entidad_modalidad` | 55,150 | memory, at startup |
| `agg_entidad_ejecucion` | 3,497 | memory, at startup |
| `fct_contratos` | 5,485,670 | **live**, Q2 only |
| `dim_proveedor` | 1,203,981 | **live**, joined in Q2 |

~64k rows load in ~25 s on a cold start. Q1, Q3 and Q4 then serve with **zero**
BigQuery calls.

There is no TTL cache, no refresh endpoint and no invalidation logic. Cloud Run
scales to zero, so every cold start reloads naturally: **the container's
lifetime is the cache's lifetime, and the worst case is one dbt build stale.**

## What Q2 actually costs

Measured with `--nouse_cache`, read back from
`INFORMATION_SCHEMA.JOBS_BY_PROJECT`. The API reports its own figure per
request in `scope.bytes_facturados`.

| Query | Billed |
|---|---|
| **Q2 as served — 1 entity, 1 year, joined to `dim_proveedor`** | **163.0 MiB** |
| Q2 unbounded — 1 entity, all years | 449.0 MiB |
| `dim_proveedor` (2 columns, full scan) alone | 71.7 MiB |
| `fct_contratos` slice — 1 entity, 1 year | 78.4 MiB |

`maximum_bytes_billed` is **384 MiB**: 2.3× the served worst case, and
deliberately *below* the 449 MiB an unbounded scan costs, so dropping the year
filter fails the job instead of billing it. dbt's ceiling is 20 GiB, sized for
a full staging build.

### The clustering does not make Q2 cheap

Worth recording because the design assumed otherwise. `fct_contratos` is
clustered on `entidad_sk` specifically to make this drill-down cheap. Measured,
on identical columns:

| Query | Processed |
|---|---|
| 2024 bound, **no** entity filter | 52.5 MiB |
| 2024 bound, 1 entity — 82,432 contracts | 78.4 MiB |
| 2024 bound, 1 entity — 27 contracts | 78.4 MiB |

Adding the `entidad_sk` filter made the query **49 % more expensive**, and the
entity's size changed nothing. Cluster pruning skipped zero bytes; the extra
25.9 MiB is the cost of *reading* the 32-char hash column, which BigQuery does
not have to touch when nothing filters on it.

Monthly partitions here are 12–34 MiB — below the block granularity at which
clustering can skip anything. It earns its keep on multi-GB partitions.

So: **`entidad_sk` is filtered for correctness, and the date bound is the only
lever that reduces cost** (449 → 163 MiB). The clustering is not load-bearing
at this table size, and is left in place because removing it costs a rebuild
and buys nothing either.

### Spend exposure, and the three things that bound it

`maximum_bytes_billed` caps one query, not the rate of them. The endpoint is
public and unauthenticated, so without another control, Q2 driven flat out at
`max_instance_count = 2` is roughly 1 req/s × 163 MiB ≈ **14 TiB/day** against
a 1 TiB/month free tier — about 1.5 hours to spend the monthly allowance.

Three ceilings, at three levels:

| Control | Value | Bounds |
|---|---|---|
| `maximum_bytes_billed` (app) | 384 MiB | one query |
| `max_instance_count` / concurrency (Cloud Run) | 2 / 20 | request rate |
| BigQuery `quota/query/usage` **per user, per day** | 50 GiB | one identity's daily scan |
| BigQuery `quota/query/usage` per project, per day | 150 GiB | backstop |

The per-user override is the one that matters, and it is per-user rather than
per-project on purpose: the API and the pipeline authenticate as different
service accounts, so exhausting `sa-secop-dashboard`'s budget leaves
`sa-secop-dbt`'s untouched. A project-wide cap alone would let a traffic spike
on a public URL break the next morning's dbt build — a worse failure than a
rejected query. 50 GiB/day is ~314 Q2 drill-downs against a daily dbt build of
~13 GiB.

**Units:** `override_value` for this metric is in **MiB, not bytes**. Google's
default reads `209715200`, which is 200 TiB expressed in MiB; read as bytes it
would be 200 MiB/day, which the daily build already breaches. Verified live
after apply: effective limits 51,200 and 153,600 MiB.

## The two rules the code enforces structurally

**No ratio is stored, anywhere.** Ratios are not additive: one entity is 1/1
direct in 2023 and 0/99 in 2024, so averaging the yearly rates gives 0.50 where
the pooled rate is 0.01 — a 50× error. The marts store numerators and
denominators; the API divides at the moment of aggregation, over the right
group. `test_tasa_plurianual_no_es_el_promedio_de_las_tasas_anuales`.

**A median is never published without its coverage and its n.**
`contratos_finalizados` and `cobertura_reporte` are *required* fields on the
same Pydantic model as `ejecucion_mediana`, so a bare median raises
`ValidationError` at construction rather than shipping. Live, the top three
entities by median all score 1.00 while reporting payment on 96.4 %, 70.4 % and
**37.6 %** of their finished contracts — indistinguishable without the
coverage.

Two more that are the same class of error:

**`contratos_sin_valor` travels with every `valor_total`.** 40,990 contracts
have a nulled zero value and `SUM()` skips NULLs silently. pandas compounds it:
`groupby().sum()` returns 0.0 for an all-NaN group, turning "did not report"
into "spent nothing". Every value aggregation uses `min_count=1`.

**`COUNT(DISTINCT)` does not add up either.**
`agg_entidad_modalidad.proveedores` looks like free supplier-count context for
Q2, but summing it across modality groups double-counts any supplier used under
two. Q2's supplier count comes from the live query.

## The window-column trap

`contratos_anio` and `valor_anio` are window-produced —
`sum(...) over (partition by entidad_sk, anio)` — so the same total repeats on
every modality row of that entity-year. Summing them across the raw table
double-counts.

55,150 rows collapse to 23,288 entity-years, 2.368 modality rows each, but the
naive sum inflates the national total by **3.586× on value and 3.925× on
count** — well above 2.368, because it weights each entity-year by its modality
count and the entity-years using more modalities are the larger ones. The bias
is size-correlated: it over-weights exactly the entities that dominate the
total.

`store.totales_por_entidad_anio()` is the only sanctioned reader of those two
columns. Everything else re-derives denominators from the additive base
measures.

## The endpoints

| | Route | Source |
|---|---|---|
| Q1 | `GET /entidades/contratacion-directa` | memory |
| Q2 | `GET /entidades/{entidad_sk}/proveedores` | **live** |
| Q3 | `GET /entidades/cierre-anual` | memory |
| Q4 | `GET /entidades/ejecucion` | memory |
| | `GET /health` | — |

Three deliberate refusals:

- **Q2 requires `anio`**, no default. Concentration is a year-scoped question:
  an entity's top supplier in 2019 and in 2024 are facts about different
  administrations, and pooling them says less, not more. A default would return
  one year to a caller who asked for everything without it showing in the URL.
- **Q3 requires `anio`**, because its national baseline must be per-year.
  Pooling drags in the current year, whose Nov–Dec numerator is structurally
  zero against a full year-to-date denominator — on 2026-08-05 that alone pulled
  the pooled national figure to 0.111 against 0.117 for 2024. Q1's `anio` stays
  optional: its ratio takes numerator and denominator from the same rows, so a
  partial year does not bias it.
- **Q4 rejects `anio` with a 400.** Medians do not roll up; per-year medians
  cannot be combined into a multi-year one. The parameter exists only to
  explain why it will not be answered.

### Q3's national baseline

`scope` carries the **observed** national Nov–Dec share for the requested year —
not a norm, and not an expectation. Two months is 16.7 % of the year by time,
but procurement is not uniform across months, so time-share is not the null
hypothesis either.

Nationally in 2024: **11.65 % of contracts, 28.25 % of value.** The year-end
effect is in contract *size*, not contract volume — which is why both shares
are published and neither substitutes for the other. `anio_incompleto` is
derived from the data (no Nov–Dec contract anywhere that year), never from a
check against the clock.

Recorded and not corrected for: 2025's national value share is 4.1 % against
26–32 % in 2022–24, almost certainly late value reporting rather than a real
change. The per-year baseline keeps the comparison internally valid, which is
why no "mature years" window is hardcoded anywhere.

### The unknown supplier

`dim_proveedor` carries one fixed unknown member, `md5('UNKNOWN_SUPPLIER')` =
`cfede631d77795605037010264097e97`, covering 15,487 contracts whose supplier ID
was a placeholder sentinel. It is **not** detectable as a NULL — the
`proveedor_sk` macro coalesces onto it, so the column is never null.

It ranked **8th by value with a 2.2 % share** in the 2024 drill-down for the
largest entity. So: excluded from the ranked list by default, always disclosed
in `concentracion`, and **always kept in the denominator** — removing it there
would inflate every real supplier's share.

Known upstream bug, not papered over here: the unknown member hardcodes
`nombres_por_documento = 0`; the true value is 13,693. That is a dbt fix.

## Auth

No keyfile, no ADC file, no impersonation:

```python
client = bigquery.Client(project="secop2-project")
```

Cloud Run attaches `sa-secop-dashboard` as the service identity and the
metadata server supplies credentials. The same line resolves to local ADC on a
developer machine — one code path, no `if RUNNING_IN_CLOUD` branch. `project=`
stays explicit because attached and impersonated credentials carry no quota
project.

The SA holds `dataViewer` on `secop_marts` and `roles/bigquery.jobUser` at
project level — running a query needs both, and the dataset role alone fails
with an error that reads like a permissions problem on the dataset. It holds
nothing on `secop_raw` or `secop_staging`; a test asserts no query text ever
names them.

## Build and deploy

Local builds are `linux/arm64`. **Cloud Run is amd64** — without the flag the
deploy fails with `exec format error`, which reads like a corrupt image.

```bash
docker build --platform linux/amd64 -t us-central1-docker.pkg.dev/secop2-project/secop/secop-api:0.1.0 api/
```

Image: **281 MiB**. pandas + pyarrow are roughly half of that — the honest
price of doing 55k-row groupby-and-rank in a library rather than by hand.
Runtime: **222 MiB** resident after the startup load, **253 MiB** peak while
serving, which is what sizes the 512Mi limit.

Cloud Run reads `$PORT`; `secop_api.__main__` reads it from the environment so
the `ENTRYPOINT` can stay in exec form and uvicorn receives `SIGTERM` at PID 1.

```bash
cd terraform && terraform apply
```

The image tag is a Terraform variable rather than `:latest`, so an apply cannot
quietly ship whatever was pushed last.

## Tests

```bash
cd api && uv run pytest
```

46 tests, no network. BigQuery is faked at the client boundary — `warehouse.py`
is the only module that imports it, which is what makes the arithmetic testable
as arithmetic. Fixtures encode the shapes that break things: an all-NaN value
column, a 3-contract entity at 100 %, a NULL median, the unknown member.
